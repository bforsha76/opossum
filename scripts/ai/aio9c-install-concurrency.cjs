"use strict";
// Only localhost, isolated target and generated disposable database. Never connect primary.
const fs=require("node:fs"),crypto=require("node:crypto"),{parseEnv}=require("node:util"),{spawnSync}=require("node:child_process"),{Client}=require("pg");
const {catalog,snapshot,compareSnapshot}=require("./aio9b-rehearsal.cjs");
const {normalizeMigration}=require("./aio5c-install-authorization-concurrency.cjs");
const TARGET="opossum_dev_migration_test",OWNER="opossum_dev_user",MIG="088_ai_durable_metering_foundation.sql";
const JOB_TABLES=["ai_job_queues","ai_job_workers","ai_jobs","ai_job_events"];
const TABLES=["ai_meter_accounts","ai_meter_periods","ai_meter_rates","ai_meter_requests","ai_meter_attempts","ai_meter_events"];
const assert=(ok,m)=>{if(!ok)throw Error(m);},same=(a,b,m)=>assert(JSON.stringify(a)===JSON.stringify(b),m),pass=m=>console.log("PASS: "+m);
const pause=ms=>new Promise(r=>setTimeout(r,ms)),id=crypto.randomUUID;
const ident=s=>{assert(/^[a-z][a-z0-9_]{0,62}$/.test(s),"Invalid generated identifier");return '"'+s+'"';};
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
let stage="configuration";
function source(){
 for(const [file,h] of Object.entries(PINS))assert(fs.lstatSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink()&&sha(fs.readFileSync(file))===h,"Pinned source changed: "+file);
 const files=fs.readdirSync("database/migrations",{withFileTypes:true}).filter(x=>/\.sql$/i.test(x.name));
 same(files.map(x=>x.name).sort(),Object.keys(MIGRATIONS).sort(),"Migration names changed");
 for(const f of files)assert(f.isFile()&&!f.isSymbolicLink()&&sha(fs.readFileSync("database/migrations/"+f.name))===MIGRATIONS[f.name],"Migration hash changed: "+f.name);
}
function config(){
 const stat=fs.lstatSync(".env.local");assert(stat.isFile()&&!stat.isSymbolicLink(),"Expected regular env file");
 let url;try{url=new URL(parseEnv(fs.readFileSync(".env.local","utf8")).DATABASE_URL);}catch{throw Error("Invalid local DB URL");}
 assert(["postgres:","postgresql:"].includes(url.protocol)&&["127.0.0.1","localhost"].includes(url.hostname)&&(url.port||"5432")==="5432"&&url.pathname==="/opossum_dev"&&!url.search&&!url.hash&&decodeURIComponent(url.username)===OWNER&&url.password,"Unexpected local DB URL");
 url.hostname="127.0.0.1";url.port="5432";url.pathname="/"+TARGET;
 return {url:url.toString(),password:decodeURIComponent(url.password)};
}
function input(){
 let a;try{a=JSON.parse(Buffer.from(fs.readFileSync(0,"utf8").trim(),"base64").toString("utf8"));}catch{throw Error("Credential input missing");}
 assert(a&&typeof a.role==="string"&&/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(a.role)&&typeof a.password==="string"&&a.password.length>0,"Invalid credential input");
 return a;
}
function scram(password){
 const salt=crypto.randomBytes(16),n=4096,salted=crypto.pbkdf2Sync(password,salt,n,32,"sha256"),h=k=>crypto.createHmac("sha256",salted).update(k).digest();
 return "SCRAM-SHA-256$"+n+":"+salt.toString("base64")+"$"+crypto.createHash("sha256").update(h("Client Key")).digest("base64")+":"+h("Server Key").toString("base64");
}
async function connect(db,user,password){
 assert(db===TARGET||/^opossum_aio9c_db_[0-9a-f]{12}$/.test(db),"Forbidden DB target");
 const c=new Client({host:"127.0.0.1",port:5432,database:db,user,password,ssl:false,connectionTimeoutMillis:5000,application_name:"opossum_aio9c",statement_timeout:30000,lock_timeout:8000});
 await c.connect();
 try{
  const r=(await c.query("SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port,current_setting('server_version_num')::int version,pg_backend_pid() pid")).rows[0];
  assert(r.db===db&&r.role===user&&r.login===user&&r.host==="127.0.0.1"&&r.port===5432&&r.version>=160000&&r.version<170000,"Database identity mismatch");c.fixturePid=r.pid;await c.query("SET TIME ZONE 'UTC'; SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL READ COMMITTED");return c;
 }catch(e){await c.end();throw e;}
}
async function close(c){if(c&&!c.fixtureClosed){c.fixtureClosed=true;await c.end();}}
const one=async(c,s,p=[]) => (await c.query(s,p)).rows[0];
const names=()=>Object.keys(MIGRATIONS).sort();
function history(s,list){same(s.history.map(r=>[String(r.version),r.description]),list.map(n=>[n.slice(0,3),n]),"Unexpected migration history");assert(!s.reconciliation.length,"Unexpected reconciliation records");}
async function targetBaseline(c){
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 try{
  const r=await one(c,"SELECT current_database() db,current_user role,pg_get_userbyid(d.datdba) owner,a.rolsuper,a.rolbypassrls,a.rolcreaterole,current_setting('transaction_read_only') ro FROM pg_database d JOIN pg_roles a ON a.rolname=current_user WHERE d.datname=current_database()");
  assert(r.db===TARGET&&r.role===OWNER&&r.owner===OWNER&&!r.rolsuper&&!r.rolbypassrls&&!r.rolcreaterole&&r.ro==="on","Isolated base role changed");
  const s=await snapshot(c);history(s,names().slice(0,-1));
  assert(!s.relations.some(r=>/^ai_meter/.test(r.relname))&&!s.routines.some(r=>/^ai_meter/.test(r.proname))&&!s.types.some(r=>/^_?ai_meter/.test(r.typname)),"088 already installed or collision; stop");
  for(const t of JOB_TABLES)assert(Number((await one(c,"SELECT count(*) n FROM public."+t)).n)===0,"Installed 087 job tables not empty");
  await c.query("ROLLBACK");return s;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function cleanInstall(c){
 await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
 try{
  await c.query("SET LOCAL search_path=public,pg_catalog; SET LOCAL statement_timeout='90s'; SET LOCAL lock_timeout='10s'");
  await c.query("CREATE TABLE public.schema_migrations(version varchar(50) PRIMARY KEY,description text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())");
  for(const file of names()){
   stage="disposable clean installation "+file;
   await c.query(normalizeMigration(file,fs.readFileSync("database/migrations/"+file,"utf8")));
   await c.query("INSERT INTO public.schema_migrations(version,description) VALUES($1,$2)",[file.slice(0,3),file]);
  }
  await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");
  await c.query("BEGIN READ ONLY");try{history(await snapshot(c),names());await catalog(c);await c.query("ROLLBACK");}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
  pass("All 86 migration sources clean-installed and committed in disposable DB.");
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
const reserve=(c,p)=>one(c,"SELECT * FROM public.ai_meter_reserve("+p.map((_,i)=>"$"+(i+1)).join(",")+")",p);
const transition=(c,a,action,u,s,revision=a.revision)=>one(c,"SELECT * FROM public.ai_meter_transition($1,$2,$3,$4,$5,$6)",[a.workspace_id,u,s,a.attempt_id,revision,action]);
const observeArgs=(a,u,s,opts={})=>[a.workspace_id,u,s,a.attempt_id,opts.revision??a.revision,opts.receipt||id(),opts.action||"observe",opts.usage||"reported",
 opts.input===undefined?50:opts.input,opts.output===undefined?10:opts.output,opts.disposition===undefined?"confirmed_no_inflight":opts.disposition,opts.outcome===undefined?"success":opts.outcome,opts.failure??null];
const receipt=(c,p)=>one(c,"SELECT * FROM public.ai_meter_receipt("+p.map((_,i)=>"$"+(i+1)).join(",")+")",p);
const report=(c,w,u,s,p)=>one(c,"SELECT * FROM public.ai_meter_report($1,$2,$3,$4)",[w,u,s,p]);
const get=(c,a)=>one(c,"SELECT * FROM public.ai_meter_attempts WHERE workspace_id=$1 AND attempt_id=$2",[a.workspace_id,a.attempt_id]);
const maintain=async(c,w,u,s)=>Number((await one(c,"SELECT public.ai_meter_maintain($1,$2,$3) n",[w,u,s])).n);
const events=async(c,a)=>Number((await one(c,"SELECT count(*) n FROM public.ai_meter_events WHERE workspace_id=$1 AND attempt_id=$2",[a.workspace_id,a.attempt_id])).n);
const num=x=>BigInt(String(x));
const change=(a,i,v)=>a.map((x,j)=>i===j?v:x);
function args(w,u,s,p,opts={}){
 return [w,u,s,p,opts.request||id(),opts.run||id(),opts.attempt||id(),"reg-v1","fake",opts.model||"first","price-v1","USD","routing-v1","a".repeat(64),opts.input??100,opts.output??20,opts.limit??1000,opts.fallbacks??3];
}
async function addPeriod(c,w,p,seconds,limit){
 return one(c,"INSERT INTO public.ai_meter_periods VALUES($1,$2,'USD',clock_timestamp()-interval '1 minute',clock_timestamp()+($3::int*interval '1 second'),$4) RETURNING ends_at::text ends_at",[w,p,seconds,limit]);
}
async function fixture(c){
 const w=id(),x=id(),z=id(),u=id(),v=id(),s=id(),r=id(),p=id(),q=id(),short=id(),next=id();
 await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
 try{
  for(const wid of [w,x,z])await c.query("INSERT INTO public.workspaces(id,name,slug) VALUES($1,$2,$3)",[wid,"AIO9C synthetic","aio9c-"+wid]);
  for(const uid of [u,v])await c.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,$3,clock_timestamp())",[uid,uid+"@aio9c.invalid","AIO9C synthetic"]);
  for(const [wid,uid] of [[w,u],[w,v],[x,v],[z,u],[z,v]])await c.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')",[wid,uid]);
  for(const [sid,uid] of [[s,u],[r,v]])await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[sid,uid,crypto.randomBytes(32).toString("hex")]);
  for(const wid of [w,x,z]){
   await c.query("INSERT INTO public.ai_meter_accounts VALUES($1)",[wid]);
   for(const m of ["first","second","third"])await c.query("INSERT INTO public.ai_meter_rates VALUES($1,'reg-v1','fake',$2,'price-v1','USD',1000000,1000000)",[wid,m]);
  }
  await addPeriod(c,w,p,3600,120);await addPeriod(c,x,q,3600,5000);
  await c.query("COMMIT");return {w,x,z,u,v,s,r,p,q,short,next};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function denied(label,fn,code="42501"){
 let e;try{await fn();}catch(error){e=error;}
 assert(e&&e.code===code,label+"; expected SQLSTATE "+code+" got "+(e?.code||"none"));pass(label);
}
async function blocked(admin,waiting,holding){
 const until=Date.now()+3500;
 while(Date.now()<until){
  const r=await one(admin,"SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked",[holding.fixturePid,waiting.fixturePid]);
  if(r.blocked)return;await pause(50);
 }
 throw Error("Expected cross-backend lock wait not observed");
}
async function race(admin,a,b,first,second,commit=true){
 await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");let pending;
 try{
  const x=await first();pending=second().then(value=>({value}),error=>({error}));
  await blocked(admin,b,a);await a.query(commit?"COMMIT":"ROLLBACK");
  return [x,await pending];
 }catch(e){await a.query("ROLLBACK").catch(()=>{});if(pending)await pending;throw e;}
}
async function independent(a,b,first,second){
 await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");let pending,timer;
 try{
  const x=await first();pending=second().then(value=>({value}),error=>({error}));
  const result=await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(()=>resolve({timedOut:true}),3000);})]);
  assert(!result.timedOut&&!result.error,"Independent workspace unexpectedly blocked or denied");
  await a.query("COMMIT");return [x,result.value];
 }catch(e){await a.query("ROLLBACK").catch(()=>{});if(pending)await pending;throw e;}finally{clearTimeout(timer);}
}
async function tests(admin,a,b,noaccess,ids){
 const {w,x,u,v,s,r,p,q}=ids;
 let checks=0,denials=0;
 const check=(ok,label)=>{assert(ok,label);checks++;pass(label);};
 const reject=async(label,fn,code)=>{await denied(label,fn,code);denials++;};
 check(a.fixturePid!==b.fixturePid,"Two independently authenticated fixture-owner backends");
 for(const t of TABLES)await reject("Unprovisioned login cannot SELECT "+t,()=>noaccess.query("SELECT * FROM public."+t));
 await reject("Unprovisioned login cannot INSERT account",()=>noaccess.query("INSERT INTO public.ai_meter_accounts VALUES($1)",[id()]));
 await reject("Unprovisioned login cannot UPDATE attempts",()=>noaccess.query("UPDATE public.ai_meter_attempts SET status='released'"));
 await reject("Unprovisioned login cannot DELETE events",()=>noaccess.query("DELETE FROM public.ai_meter_events"));
 const arbitrary={workspace_id:w,attempt_id:id(),revision:1};
 await reject("Unprovisioned login cannot invoke reserve",()=>reserve(noaccess,args(w,u,s,p)));
 await reject("Unprovisioned login cannot invoke transition",()=>transition(noaccess,arbitrary,"begin",u,s));
 await reject("Unprovisioned login cannot invoke receipt",()=>receipt(noaccess,observeArgs(arbitrary,u,s)));
 await reject("Unprovisioned login cannot invoke maintain",()=>maintain(noaccess,w,u,s));
 await reject("Unprovisioned login cannot invoke report",()=>report(noaccess,w,u,s,p));
 await reject("Foreign workspace actor denied",()=>reserve(a,args(x,u,s,q)));
 await reject("Foreign workspace report denied",()=>report(a,x,u,s,q));
 // Explicitly reject stale-snapshot isolation for both reserve and report.
 for(const level of ["REPEATABLE READ","SERIALIZABLE"]){
  await a.query("BEGIN ISOLATION LEVEL "+level);
  try{await reject(level+" cannot reserve",()=>reserve(a,args(w,u,s,p)),"25001");}finally{await a.query("ROLLBACK");}
 }
 const firstArgs=args(w,u,s,p),secondArgs=args(w,u,s,p);
 const [winner,loser]=await race(admin,a,b,()=>reserve(a,firstArgs),()=>reserve(b,secondArgs));
 check(winner.status==="reserved"&&loser.error?.code==="23514","Concurrent reservations cannot exceed workspace budget");
 let exposure=await report(b,w,u,s,p);
 check(num(exposure.held_microunits)===120n&&num(exposure.available_microunits)===0n&&num(exposure.attempt_count)===1n,"One committed reservation and exact exhausted exposure");
 check((await transition(b,winner,"release",u,s)).status==="released","Winner releases unused hold");
 // A rolled-back winner must leave no reservation, request, or event.
 const abandoned=args(w,u,s,p),replacement=args(w,u,s,p);
 const [rolled,recovered]=await race(admin,a,b,()=>reserve(a,abandoned),()=>reserve(b,replacement),false);
 check(!recovered.error&&recovered.value.attempt_id===replacement[6],"Rollback lets waiting reservation acquire original headroom");
 const absent=await one(b,"SELECT (SELECT count(*) FROM public.ai_meter_requests WHERE workspace_id=$1 AND request_id=$2)+(SELECT count(*) FROM public.ai_meter_attempts WHERE workspace_id=$1 AND attempt_id=$3)+(SELECT count(*) FROM public.ai_meter_events WHERE workspace_id=$1 AND attempt_id=$3) n",[w,abandoned[4],rolled.attempt_id]);
 check(num(absent.n)===0n,"Rolled-back request, attempt and events absent");
 await transition(b,recovered.value,"release",u,s);
 // Identical replay and conflicting identities serialize.
 const exact=args(w,u,s,p);
 const [a1,a2]=await race(admin,a,b,()=>reserve(a,exact),()=>reserve(b,exact));
 check(!a2.error&&a2.value.attempt_id===a1.attempt_id&&Number(a2.value.revision)===1,"Concurrent identical reserve is idempotent");
 check(await events(b,a1)===1&&num((await report(b,w,u,s,p)).held_microunits)===120n,"Reservation replay creates no second event or hold");
 const [releasing,lateBegin]=await race(admin,a,b,()=>transition(a,a1,"release",u,s),()=>transition(b,a1,"begin",u,s));
 check(releasing.status==="released"&&lateBegin.error?.code==="42501","Concurrent release fences stale begin");
 const ia=args(w,u,s,p),ib=args(x,v,r,q);
 const [ind1,ind2]=await independent(a,b,()=>reserve(a,ia),()=>reserve(b,ib));
 check(ind1.workspace_id===w&&ind2.workspace_id===x,"Different workspace budget operations proceed independently");
 await transition(a,ind1,"release",u,s);await transition(b,ind2,"release",v,r);
 // Use independent workspace with larger budget for subsequent receipts.
 const begin=async()=>transition(a,await reserve(a,args(x,v,r,q)),"begin",v,r);
 let j=await begin(),rp=observeArgs(j,v,r);
 const [done,replay]=await race(admin,a,b,()=>receipt(a,rp),()=>receipt(b,rp));
 check(done.status==="settled"&&num(done.settled_microunits)===60n&&!replay.error&&replay.value.revision===done.revision,"Concurrent exact receipts settle exactly once");
 check(await events(b,done)===3&&num((await report(b,x,v,r,q)).settled_microunits)===60n,"Duplicate receipt preserves one revision and exactly one charge");
 j=await begin();rp=observeArgs(j,v,r);
 const [valid,conflict]=await race(admin,a,b,()=>receipt(a,rp),()=>receipt(b,change(rp,8,51)));
 check(valid.status==="settled"&&conflict.error?.code==="23505"&&await events(b,valid)===3,"Same receipt with changed payload rejected after commit");
 j=await begin();rp=observeArgs(j,v,r);
 const [once,stale]=await race(admin,a,b,()=>receipt(a,rp),()=>receipt(b,change(rp,5,id())));
 check(once.status==="settled"&&stale.error?.code==="42501"&&await events(b,once)===3,"Distinct receipt cannot reopen a settled attempt");
 const j1=await begin(),j2=await begin(),receiptId=id();
 const [settled,duplicate]=await race(admin,a,b,()=>receipt(a,observeArgs(j1,v,r,{receipt:receiptId})),()=>receipt(b,observeArgs(j2,v,r,{receipt:receiptId})));
 check(settled.status==="settled"&&duplicate.error?.code==="23505"&&(await get(b,j2)).status==="inflight","Receipt ID cannot settle two attempts in same workspace");
 await receipt(b,observeArgs(j2,v,r,{outcome:"failure",failure:"unavailable",disposition:"not_dispatched",usage:"unknown",input:null,output:null}));
 const original=args(x,v,r,q,{limit:300});
 const fail=await receipt(a,observeArgs(await transition(a,await reserve(a,original),"begin",v,r),v,r,{outcome:"failure",failure:"unavailable",input:20,output:10}));
 check(fail.status==="settled"&&num(fail.settled_microunits)===30n,"Reported failed attempt still charges actual usage");
 const fa=args(x,v,r,q,{request:original[4],run:original[5],model:"second",limit:300});
 const fb=args(x,v,r,q,{request:original[4],run:original[5],model:"third",limit:300});
 const [fallback,rival]=await race(admin,a,b,()=>reserve(a,fa),()=>reserve(b,fb));
 check(fallback.attempt_no===2&&rival.error?.code==="23514","Concurrent fallback contenders cannot reserve twice for same request");
 check(num((await report(b,x,v,r,q)).held_microunits)===120n,"Only winning fallback cost remains held");
 await transition(a,fallback,"release",v,r);
 // A committed overrun must fence a concurrent new reservation after lock wait.
 const over=await transition(a,await reserve(a,args(x,v,r,q)),"begin",v,r);
 const [breach,fenced]=await race(admin,a,b,()=>receipt(a,observeArgs(over,v,r,{input:101,output:20})),()=>reserve(b,args(x,v,r,q)));
 check(breach.overrun&&num(breach.settled_microunits)===121n&&fenced.error?.code==="23514","Committed overrun blocks concurrent admission even below total period limit");
 exposure=await report(b,x,v,r,q);
 check(exposure.blocked&&num(exposure.settled_microunits)===391n&&num(exposure.held_microunits)===0n,"Exact settled total survives all losing and released races");
 // Revoke initiating session; owner v may still access w, initiating actor u may not.
 await b.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[s]);
 await reject("Revoked session cannot reserve",()=>reserve(a,args(w,u,s,p)));
 await reject("Revoked session cannot report",()=>report(a,w,u,s,p));
 check((await report(b,w,v,r,p)).blocked===false,"Independent authorized owner remains able to report");
 const invariant=await one(a,"SELECT count(*) n FROM public.ai_meter_attempts a WHERE a.revision<>(SELECT count(*) FROM public.ai_meter_events e WHERE e.workspace_id=a.workspace_id AND e.attempt_id=a.attempt_id)");
 check(num(invariant.n)===0n,"Every committed attempt revision has exactly one durable event");
 return {concurrency_assertions:checks,authorization_denials:denials};
}
function subprocess(db,role,password,p,mode){
 const payload=Buffer.from(JSON.stringify({db,role,password,p,mode}),"utf8").toString("base64");
 const child=spawnSync(process.execPath,[__filename,"--fixture-meter"],{input:payload,encoding:"utf8",timeout:25000,maxBuffer:128*1024,windowsHide:true,env:cleanEnv()});
 assert(!child.error&&child.status===0,"Disposable meter subprocess failed");
 let out;try{out=JSON.parse(child.stdout);}catch{throw Error("Malformed meter subprocess result");}
 assert(out&&out.workspace_id===p[0]&&out.attempt_id===p[6]&&out.status===(mode==="inflight"?"inflight":"reserved"),"Wrong meter subprocess result");
 return out;
}
async function workerProcess(){
 const p=JSON.parse(Buffer.from(fs.readFileSync(0,"utf8").trim(),"base64").toString("utf8"));
 assert(/^opossum_aio9c_db_[0-9a-f]{12}$/.test(p.db)&&/^opossum_aio9c_owner_[0-9a-f]{12}$/.test(p.role)&&["reserved","inflight","disconnect"].includes(p.mode)&&Array.isArray(p.p)&&p.p.length===18,"Worker target forbidden");
 const c=await connect(p.db,p.role,p.password);
 try{
  if(p.mode==="disconnect")await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  let a=await reserve(c,p.p);
  if(p.mode==="inflight")a=await transition(c,a,"begin",p.p[1],p.p[2]);
  console.log(JSON.stringify(a));
 }finally{await c.end();p.password="";}
}
async function restartTests(db,role,password,a,b,ids){
 const {z,u,v,r,short,next}=ids;
 const newSession=id();
 await a.query("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[newSession,u,crypto.randomBytes(32).toString("hex")]);
 const {ends_at}=await addPeriod(a,z,short,25,1000);
 await a.query("INSERT INTO public.ai_meter_periods VALUES($1,$2,'USD',$3,$3::timestamptz+interval '1 hour',1000)",[z,next,ends_at]);
 let checks=0;
 const check=(ok,label)=>{assert(ok,label);checks++;pass(label);};
 const p1=args(z,u,newSession,short),p2=args(z,u,newSession,short),p3=args(z,u,newSession,short);
 const held=subprocess(db,role,password,p1,"reserved"),running=subprocess(db,role,password,p2,"inflight");
 check(held.attempt_id!==running.attempt_id&&held.status==="reserved"&&running.status==="inflight","Separate Node processes commit reservation and inflight states then exit");
 const abandoned=subprocess(db,role,password,p3,"disconnect");
 const lost=await one(a,"SELECT (SELECT count(*) FROM public.ai_meter_requests WHERE workspace_id=$1 AND request_id=$2)+(SELECT count(*) FROM public.ai_meter_attempts WHERE workspace_id=$1 AND attempt_id=$3)+(SELECT count(*) FROM public.ai_meter_events WHERE workspace_id=$1 AND attempt_id=$3) n",[z,p3[4],abandoned.attempt_id]);
 check(num(lost.n)===0n,"Connection closed before commit leaves no durable request, attempt or event");
 await close(a);await close(b);
 const c=await connect(db,role,password);
 try{
  const fresh=await report(c,z,u,newSession,short);
  check((await get(c,held)).status==="reserved"&&(await get(c,running)).status==="inflight"&&num(fresh.held_microunits)===240n&&num(fresh.attempt_count)===2n,"New authenticated connection reads exact committed cost holds after process exit");
  const remain=Number((await one(c,"SELECT greatest(0,ceil(extract(epoch FROM ends_at-clock_timestamp())*1000))::int ms FROM public.ai_meter_periods WHERE workspace_id=$1 AND period_id=$2",[z,short])).ms);
  assert(remain>=0&&remain<=26000,"Unexpected fixture period expiry");
  await pause(remain+200);
  check(await maintain(c,z,v,r)===2,"Recovery maintenance classifies two expired reservations");
  const released=await get(c,held),unknown=await get(c,running);
  check(released.status==="released"&&num(released.held_microunits)===0n&&unknown.status==="reconciliation_required"&&num(unknown.held_microunits)===120n,"Unstarted hold released; inflight hold retained without assuming zero charge");
  check(await maintain(c,z,v,r)===0&&await events(c,released)===2&&await events(c,unknown)===3,"Repeated recovery does not duplicate events");
  await denied("Recovered released attempt cannot restart via stale revision",()=>transition(c,held,"begin",u,newSession));checks++;
  await denied("Expired inflight original receipt cannot bypass independent reconciliation",()=>receipt(c,observeArgs(running,u,newSession)));checks++;
  await denied("New period blocked while prior inflight hold remains",()=>reserve(c,args(z,u,newSession,next)),"23514");checks++;
  await denied("Initiating actor cannot reconcile own expired inflight receipt",()=>receipt(c,observeArgs(unknown,u,newSession,{action:"reported",disposition:null,outcome:null})));checks++;
  const rr=observeArgs(unknown,v,r,{action:"reported",input:40,output:10,disposition:null,outcome:null});
  const final=await receipt(c,rr);
  check(final.status==="settled"&&final.reviewer_id===v&&num(final.settled_microunits)===50n&&num(final.held_microunits)===0n,"Independent owner settles recovered unknown usage in original period");
  check((await receipt(c,rr)).revision===final.revision&&await events(c,final)===4,"Recovered receipt replay does not duplicate charge or event");
  const historical=await report(c,z,v,r,short),newBudget=await report(c,z,v,r,next);
  check(!historical.blocked&&num(historical.settled_microunits)===50n&&num(historical.held_microunits)===0n&&!newBudget.blocked&&num(newBudget.settled_microunits)===0n,"Historical charge retained; next-period budget not charged");
  const admitted=await reserve(c,args(z,u,newSession,next));
  check(admitted.period_id===next&&num(admitted.held_microunits)===120n,"New period only admits reservations after original hold resolved");
  await transition(c,admitted,"release",u,newSession);
  return checks;
 }finally{await c.end();}
}
function cleanEnv(){
 const env={};for(const [k,v] of Object.entries(process.env))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|SYSTEMDRIVE|OS)$/i.test(k))env[k]=v;
 return {...env,NODE_ENV:"test",CI:"1"};
}
async function disposable(admin,credential){
 const tag=crypto.randomBytes(6).toString("hex"),db="opossum_aio9c_db_"+tag,owner="opossum_aio9c_owner_"+tag,untrusted="opossum_aio9c_denied_"+tag;
 const password=crypto.randomBytes(36).toString("base64url"),deniedPassword=crypto.randomBytes(36).toString("base64url");
 const expiry=new Date(Date.now()+45*60000).toISOString();
 let dbOid,ownerOid,untrustedOid,a,b,d,scratchAdmin,failure,counts;
 const absent=async()=>{const q=await one(admin,"SELECT (SELECT count(*)::int FROM pg_database WHERE datname=$1) db,(SELECT count(*)::int FROM pg_roles WHERE rolname=ANY($2::text[])) roles",[db,[owner,untrusted]]);assert(q.db===0&&q.roles===0,"Disposable names exist");};
 try{
  stage="create disposable resources";await absent();console.log("Disposable DB: "+db+"; temporary roles: "+owner+", "+untrusted);
  for(const [name,pw] of [[owner,password],[untrusted,deniedPassword]]){
   await admin.query("CREATE ROLE "+ident(name)+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 6 PASSWORD '"+scram(pw)+"' VALID UNTIL '"+expiry+"'");
   const oid=(await one(admin,"SELECT oid::text oid FROM pg_roles WHERE rolname=$1",[name])).oid;
   if(name===owner)ownerOid=oid;else untrustedOid=oid;
  }
  await admin.query("CREATE DATABASE "+ident(db)+" OWNER "+ident(owner)+" TEMPLATE template0");
  dbOid=(await one(admin,"SELECT oid::text oid FROM pg_database WHERE datname=$1",[db])).oid;
  await admin.query("REVOKE ALL ON DATABASE "+ident(db)+" FROM PUBLIC; GRANT CONNECT ON DATABASE "+ident(db)+" TO "+ident(untrusted));
  scratchAdmin=await connect(db,credential.role,credential.password);
  a=await connect(db,owner,password);b=await connect(db,owner,password);
  for(const role of [owner,untrusted]){
   const info=await one(admin,"SELECT rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls,rolinherit,rolcanlogin FROM pg_roles WHERE rolname=$1",[role]);
   assert(info&&info.rolcanlogin&&!info.rolsuper&&!info.rolcreaterole&&!info.rolcreatedb&&!info.rolreplication&&!info.rolbypassrls&&!info.rolinherit,"Temporary role privilege drift");
  }
  await cleanInstall(a);
  await scratchAdmin.query("REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO "+ident(untrusted));
  d=await connect(db,untrusted,deniedPassword);
  stage="committed multi-connection verification";const ids=await fixture(a);const races=await tests(admin,a,b,d,ids);
  stage="independent metering process restart verification";const recovery=await restartTests(db,owner,password,a,b,ids);a=b=null;
  assert(races.concurrency_assertions===22&&races.authorization_denials===20&&recovery===14,"Unexpected verification counts");
  counts={...races,process_recovery_assertions:recovery};pass("Committed disposable runtime tests complete.");
 }catch(e){failure=stage+"; "+(e.code?"SQLSTATE="+e.code:e.message);}
 finally{
  for(const c of [a,b,d,scratchAdmin])if(c&&!c.fixtureClosed){await c.query("ROLLBACK").catch(()=>{});await close(c).catch(()=>{});}
  try{
   stage="disposable cleanup";
   if(dbOid){const q=await one(admin,"SELECT oid::text oid,pg_get_userbyid(datdba) owner FROM pg_database WHERE datname=$1",[db]);assert(q&&q.oid===dbOid&&q.owner===owner,"Disposable identity mismatch; refuse DROP");await admin.query("DROP DATABASE "+ident(db)+" WITH (FORCE)");}
   for(const [name,oid] of [[untrusted,untrustedOid],[owner,ownerOid]])if(oid){const q=await one(admin,"SELECT oid::text oid FROM pg_roles WHERE rolname=$1",[name]);assert(q&&q.oid===oid,"Role identity mismatch; refuse DROP");await admin.query("DROP ROLE "+ident(name));}
   await absent();pass("Disposable database and both generated login roles removed; absence verified.");
  }catch(e){failure=(failure?failure+"; ":"")+"cleanup incomplete; "+(e.code?"SQLSTATE="+e.code:e.message);}
 }
 if(failure)throw Error(failure);return counts;
}
function official(url,dry){
 const args=["scripts/run-migrations.mjs","--migration-test",...(dry?["--dry-run"]:[])];
 const r=spawnSync(process.execPath,args,{cwd:process.cwd(),env:{...cleanEnv(),DATABASE_URL:url},encoding:"utf8",timeout:180000,maxBuffer:4*1024*1024,windowsHide:true});
 const output=(String(r.stdout||"")+"\n"+String(r.stderr||"")).replace(/postgres(?:ql)?:\/\/[^\s'"<>]+/gi,"[redacted DB URL]");
 console.log(output.trim());assert(!r.error&&r.status===0&&output.includes("Connected database: "+TARGET)&&output.includes(dry?"DRY RUN SUCCESS":"SUCCESS: All migrations committed."),"Official isolated runner failed");
}
async function main(){
 let admin,base,cred;
 try{
  assert(process.argv.includes("--approved-isolated-install"),"Explicit isolated-install approval required");source();const settings=config();cred=input();
  stage="isolated admin preflight";admin=await connect(TARGET,cred.role,cred.password);
  const ar=await one(admin,"SELECT rolsuper,rolcanlogin FROM pg_roles WHERE rolname=current_user");assert(ar.rolsuper&&ar.rolcanlogin,"Local PostgreSQL administrator required for temporary resources");
  base=await connect(TARGET,OWNER,settings.password);const before=await targetBaseline(base);pass("Isolated DB verified at 087 with exact history; 088 absent.");
  stage="official isolated dry run";official(settings.url,true);same(await targetBaseline(base),before,"Dry run altered target");
  const counts=await disposable(admin,cred);
  stage="reconfirm source and isolated history";source();same(await targetBaseline(base),before,"Isolated baseline drifted");
  stage="official isolated installation";official(settings.url,false);
  stage="isolated post-install read-only check";await base.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try{
   const after=await snapshot(base);history(after,names());same(after.history.slice(0,-1),before.history,"Historical timestamps changed");same(after.reconciliation,before.reconciliation,"Reconciliation changed");
   await catalog(base);
   const preserved={...after,history:after.history.slice(0,-1),relations:after.relations.filter(x=>!/^ai_meter/.test(x.relname)),routines:after.routines.filter(x=>!/^ai_meter/.test(x.proname)),types:after.types.filter(x=>!/^_?ai_meter/.test(x.typname))};
   compareSnapshot(preserved,before,"Prior isolated AI catalog or history changed");
   for(const t of [...TABLES,...JOB_TABLES]){const q=await one(base,"SELECT count(*) n FROM public."+t);assert(Number(q.n)===0,"Unexpected committed metering or job fixtures");}
   const owners=(await base.query("SELECT pg_get_userbyid(relowner) owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])",[TABLES])).rows;
   assert(owners.length===6&&owners.every(q=>q.owner===OWNER),"Meter table owner mismatch");
   await base.query("ROLLBACK");
  }catch(e){await base.query("ROLLBACK").catch(()=>{});throw e;}
  pass("Isolated database 088 recorded; all 85 prior rows unchanged; six empty owner-only metering tables.");
  console.log("AIO9C_DATABASE_PASS "+JSON.stringify({isolated_migration:"088",primary_connected:false,disposable_cleanup:true,...counts,live_provider_enabled:false,production_billing_enabled:false}));
 }catch(e){console.error("STOP: "+stage+"; "+(e.code?"SQLSTATE="+e.code:e.message));process.exitCode=1;}
 finally{if(base)await base.end().catch(()=>{});if(admin)await admin.end().catch(()=>{});if(cred)cred.password="";}
}
const MIGRATIONS={
  "001_initial_core.sql": "ac770909b4e99cecf0792473d3a8358821552f3ff1cf9228be0f5ea694636246",
  "002_projects_tasks.sql": "bd982cc78f177bec1f08d475e9d7599ff9512c55b3ccf35ea789b093d3f5184f",
  "003_notifications.sql": "d510c15e5b8f454b2cf64c4c986f81d888dc01fa27295a362dc94903a887fb1b",
  "004_authentication.sql": "b70b676cf59ef182aeb8770c012a59689268b1818374b5fed15a71fb2a5f8635",
  "005_email_verification.sql": "daebcb76354f3976f12d67631851b25080a2d1a85ad962f953b8ed9315bbd8ae",
  "006_login_rate_limiting.sql": "15c3a44d6bd6d77e0464741f733da80eb6524796d97008be246599baceeff2e2",
  "007_registration_rate_limiting.sql": "62508c3a0858633fcf76960f9631583fab5ab4fd5f6f64c963fb17eba428a94e",
  "008_legacy_record_mapping.sql": "775860aa316125e6fbce7a50074fda3e4b5709f5dab943e063e6a1b850a4f1b3",
  "009_knowledge_records.sql": "7d082469ac9254388c75bbf96ac0fe6f65f308554d6ef0c98d30e753a29f770c",
  "010_project_milestones.sql": "3da75c9456a3aafc93dbef1331bd9208329178a063df8fa3e6e66deda59c98b4",
  "011_project_workflow_stages.sql": "bbab306cb8847a9014e4d47a122feb6499af194ce13d71c2ac4fb5e98f776114",
  "012_project_financial_value.sql": "fc41d83f6fc16fb468ec7f6815ccdc481ad6caab7a8614244e7536e22cd04f68",
  "013_project_lifecycle_write_guards.sql": "6331e73d161ac083c58a596cf32541d0a86d47375a051e9097a1c43834353c50",
  "014_project_permanent_deletion.sql": "3af8201ee65339b584c495a0f3cc455a712f61deeb96906912ede0393e2e1708",
  "015_inventory_foundation.sql": "91c1ed069e7d0d3c4c801bdf05dedb4ceb1d94d4e53c56362d1fec69c24464a7",
  "016_inventory_stock_posting.sql": "8261a73da9b57321c45ffda355c1b4c720507a98131088e505ad29b8e2761272",
  "017_inventory_transfers_and_reversals.sql": "51f1846abcacffd74b1d0a301991e1e46b83f4d531adc4ea511905f0a0afaa5e",
  "018_inventory_workspace_initialization.sql": "e868ab29767080812273d10e289d19f3c885b1153ff9a5b6dabe4d34e0a77e1d",
  "019_inventory_request_registry.sql": "cfe15d9aa79f2374c9100be2f2ae2f0a57e9765ec075071cb6ae34dde5a3edd0",
  "020_inventory_item_registration.sql": "bf741dd8da2ff07cd233a45a43e903279b9ffb1028f155d88411cd94e75e95de",
  "021_inventory_formula_precision.sql": "fe05522f635ede15389f20f168ce54d004802cb401e75fd3130753569816ca9f",
  "022_inventory_material_profile_management.sql": "fd3c65aa4f4562b4a7cf8071300b972b026bdde01685c39c936640554370aead",
  "023_inventory_lifecycle_management.sql": "6b0b53198615418849965fb4e093c466e0dc9e643904825e62638a55d8b7d2c3",
  "024_inventory_reference_integrity.sql": "7dffd0644da1b01a2d6f620ef5d6ca2a6be4af82ba1cc921584fec1684067ff7",
  "025_inventory_permanent_identity_integrity.sql": "e0b312c608f81604c0fe59ecde0ec4f979e09d9114ce2d34636ab7928d68d54d",
  "026_core_permanent_identity_registry.sql": "c42fb9b00dac819b2560df0cc40cdadb0f60fac83652825727d780708947d901",
  "027_core_truncation_protection.sql": "0ce7a926b163067b8b1cf3b05c0cfd4a3f8c042b1cc07dffaf267347d4c063c0",
  "028_inventory_configuration_management.sql": "4a305bce575effe2ac0913b6cc74f73d5c49db0b3e7b5f808d51b8eb420a2733",
  "029_estimates.sql": "0f8b84dcd43f76bbd881b59d0f8eccbe9d8cd5dce9c2ac3679feb8dd6d9d21ce",
  "030_estimate_revision_history.sql": "624d9c4cf6484680fc95843090b8566bf4894f7886aeb605b5b29097246db16f",
  "031_estimate_shop_labor.sql": "d5fd2098171744e6b9b9d1ee3a8bf95baa37313e53f4cb9bbaf448cd1bcb252f",
  "032_workspace_labor_rates.sql": "d314350c5735fedcbc3b9a448a5869a36db89329b29b09417c50d16637773aea",
  "033_standalone_estimates.sql": "53e31e1f21dafe926e52f80207954927a336353e7845715d7af146cbc2ec8ad8",
  "034_custom_labor_processes.sql": "93bb6e97a83814fcca139e32f14a13ba56d2a3eadfc88f1ab4281181bf60e16a",
  "035_estimate_groups.sql": "c18a39c679fdd61703d7824e71513ae38b395a110416441b14bd502775041979",
  "036_estimate_actual_labor.sql": "9e657eb820ceb05335795cced973a67d2d0ea41f7f503ebc5e9a550b7fcb98e0",
  "037_estimate_awards.sql": "c24b739dc7e73c1c0bb673fd20e427b25e10b1a89835ad268abf0ccc9bc94466",
  "038_estimate_award_project_value.sql": "78b18930595ec578192122d4316f7a4c847b6088d78890b8c8eb723bb3779d24",
  "039_project_material_matches.sql": "0604afe72f235df26ed318ab56ac31fdfecfb3cc3bdd9b9bf696e8368f1b63a4",
  "040_inventory_item_stock_locations.sql": "bce12c6428a24aeb2284b1c8deebfbe23d42274b20a57a1e2e396fd0829287c0",
  "041_project_material_reservations.sql": "1f54161f1741c2ac7605cc308b140f71dc072a1ed1ff35803714e250f40a35bc",
  "042_issue_project_materials.sql": "5ea6550a3f56f6d857e2f1447ee5b4be004570ca07f53aab1cd265a90671f9b2",
  "043_return_project_materials.sql": "a6be8d10bef5c94b11e4e70d4fdcf480ba19780a63c225242a1e0b01d2fffa37",
  "044_project_preproduction.sql": "b220195501093d2f68ef8634629fb35c150202f48758473a6149809df8dca5f9",
  "045_release_projects_to_maker.sql": "df6ca1a1827c681719e97f454131958bd2cc95d3eab37a4cb9ade13fe552d681",
  "046_supplier_purchase_orders.sql": "d2cf85f996f321687a09158078c2b263f8ce32e97eaed1a9f9a2cb4d16a28dea",
  "047_project_material_issue_cost.sql": "aa40f62aa9a78b463b29267e5522fc7b1ca4e21b3a30447fb1df58f378547358",
  "048_people_shift_clock.sql": "2803f6af6fb5c34751d7dba2ca152a752255061988c1b5f99ad69691c3999f78",
  "049_people_project_labor.sql": "297dec50c21c46191cbb6e98e76c0fcd47e3d066ea0f446e92c146ebfd157c99",
  "050_people_live_process.sql": "ab5f58f9f72fa75a4fb804c4f0bd0eeb4272f7337720f8b0927d8e5ff38c6d5d",
  "051_maker_task_assignments.sql": "2aeb27904e3b64b94e4b40c31c46a615fd1111ec1b1e53b2e1dce9f097318e15",
  "052_project_internal_labor_cost.sql": "8d536c4f929a14763845484f5b2dcf496708f9e574d9ec8562cf1aebfc9ed290",
  "053_knowledge_job_closeouts.sql": "d658bdae89e8ca9eabb148481f596260b06ef757bf2b69325ce79226cfb8334a",
  "054_project_po_receiving.sql": "f41afb9ca00fe46a302520f4f7f63a7aff3c318e6d4cd4dd091407445ee390d9",
  "055_maker_material_return_locations.sql": "a9f5e3ddd351497a1663fe4c7f8762bedcce9fd38d9ece7b4501ce7a24530f41",
  "056_knowledge_material_closeouts.sql": "6fb7a1b8f637c48a81902eb525c06bcb4fc22676a65b7c6602dc3f41d941bc57",
  "057_supplier_price_history.sql": "1a58f8403e89ac28916f1369c2872e5e3f9136296867b37f8d51f0624e47312a",
  "058_project_checklists.sql": "3cd2816946e17b1297daf7aafe876117f0a1edf9e52c860086f40e39227a4d75",
  "059_maker_component_work.sql": "ea5b81354b534f3b28ff9a22af8f0a1142656c31cd6fd49b5b5b1778983f50cc",
  "060_review_handoff.sql": "6d138ed62679e608c7b75e3b74ed0eee05213a9b83adbcd29463d48edf41a924",
  "061_purchase_materials_stage.sql": "043ad076f8cf9982afd4994adb77564f2cbfe528824cb331f13a7074c8dfb9da",
  "062_engineering_match.sql": "393704dc0888d6ad5bc35cc6e8f3fd4b34c2fe351bb7a28b43a579f05658f7bc",
  "063_shared_material_catalog.sql": "5e2996d46c90c20ce9d813474f10bc4800e41c397d2dfdabc23dc8b4eb3e7881",
  "064_supplier_quote_corrections.sql": "c579e46bd6a3533a51a3fb72b95de60c3bcb578b575b5b6039aaf2619c2122d4",
  "065_award_material_revisions.sql": "a8cdfe267cdac9b2e91f268d24a66175c57ec6e15f1da8abd4374225cc24a85f",
  "066_production_closeout.sql": "4472482adc53d99538d5ef22e8de0130eedcf9dd0fb60a6116853da775a74db2",
  "068_customer_change_orders.sql": "dae4adc96b7dd726c18b71254294cd2e1db7d43aeb7f961c413d67d908294f18",
  "069_customer_change_handoffs.sql": "dd4d1595db5c625d618a56ad2daa138e550e9e7d2fe761751b1bb69dc05d827e",
  "070_customer_work_plan.sql": "f0cdce6c85d4e857dc69b6d549cbbcb49f717c778c5c5fbfddbe33b268548729",
  "071_password_recovery.sql": "d8c151d86213ddd6d2587fb9adaa4a13d46022871cfe035ec3137a7d24a77da7",
  "072_estimate_labor_knowledge_basis.sql": "ae65c435236c24c176f99bca40271c8d38d7266b899a6e60c1a8f2c9a5cde5a8",
  "073_migration_history_reconciliations.sql": "7ce16c1725cfd750bdb2c5ce6393e54efb95044b6114c7510332bf21ce6130b4",
  "074_market_crm.sql": "9169e6514a796a49963cf8b9c5531bc6fc98f5ca7ca2ab590ab3635a3330e0a3",
  "075_closeout_knowledge_records.sql": "50ca8f6716e9e0d21115e92d5199e510f6beaca768f8021eae72180468ddb5b5",
  "077_material_identity_links.sql": "80820f0af99e934db169801b98abf508280f7c24d8bd07b61c7a87c5d61e420e",
  "078_award_material_registration.sql": "e1ac488f9132a30dcbc3fe473caf64f1b11905796afd1370d42d35e6e7531fe6",
  "079_engineering_drawings.sql": "6177819953554ca52c4c6d7279b90b3f5ea1887b275b4cf53d3829e507f8b570",
  "080_engineering_components.sql": "a1c7fd62a7735138f97cea0f439dddd817a16c7b9b70af6fa4b1ce9a0b31991a",
  "081_engineering_imports.sql": "9b821e1b038e053b04e0eb61e9f8ccc891f1fd69330c1f1512782257e791a422",
  "082_vendor_connections.sql": "449ef6ceda514077b59461d1641743256168494329b0e6a578b0febeb8436508",
  "083_vendor_credential_references.sql": "d214b739a0a6dfdea9c34251e0884b66bafba42da724972b6d4550446f833717",
  "084_vendor_observation_replay.sql": "88637f56a4a7cdc70945dcfbe5148a983d1779c2bcbe305d849a291964b57e4c",
  "085_vendor_catalog_projection.sql": "3fc541ba6b0ad3a5a610cb30b0b9e8a087be61f837b645c70dd85c3f0c42c7f0",
  "086_ai_orchestration_persistence.sql": "ecabd9fbc4ab1a6f695712621b32a6d5d45b1c7e5678c252b140c6263bb3d3b7",
  "087_ai_durable_job_foundation.sql": "7b066d2ba321d416e29a833f07123341f8ad5e4fbf6ba46d54c3d76cbbfa43fb",
  "088_ai_durable_metering_foundation.sql": "f958f3b1a3f81dddc405b0e453dcfe176e17a42e5f68b9276613c766f84cde78"
};
const PINS={
  "docs/OPSM-AIO-1-core-contracts.md": "58a0e4eac32014cad1cab992285779dd58db6007e1877ffa8b47a607aad068c7",
  "src/lib/ai/orchestration/contracts/core.ts": "87d7e624680075aa0ad9ef8871324b5fae62dc1d1e1f85dec859771b0bce17de",
  "src/lib/ai/orchestration/contracts/validation.ts": "563c84a9492eb83e30a271ed2d2a614116f52d3f8065fb9de1ccfa399e88083c",
  "tests/ai/orchestration/core-contracts.test.ts": "2ee78e94072a08d8a796a6c18c75bcea717e1798f6541dd453efe69cbf4adaef",
  "docs/OPSM-AIO-2-provider-registry-routing.md": "b91d09f17b81dccff31a88c43415fa7800ba7b625fae60ee53afc6554515e1be",
  "src/lib/ai/orchestration/registry/metadata.ts": "5e9cec519e3189791d1cb32d8c56713ea84d3583f7f543acba733f5c9c9afb80",
  "src/lib/ai/orchestration/registry/registry.ts": "2a82b70a0230e4bb58c8ab3bbc5bae01bf5a4aced7a2ed59d66c4aed508404d3",
  "src/lib/ai/orchestration/routing/route.ts": "debfcb8796802b69a9e52d53c4af9296867539a7b88f5f961224c6a3f3bf7872",
  "tests/ai/orchestration/registry-routing.test.ts": "84866309be6bfe66ce605779d723aaed2c85d059dc2cd6d8c40b999295b59051",
  "docs/OPSM-AIO-3-ai-gateway-provider-adapters.md": "9f6c2b54c7583d2a95fafe72faf1b95554a7e74507d25558dece7d6f759001a6",
  "src/lib/ai/orchestration/gateway/contracts.ts": "a22a504dcc25a74edc30211a0724c41cd1f95bf99c0762f0e311c3318f6a6fd6",
  "src/lib/ai/orchestration/gateway/gateway.ts": "1c986351c232f1753a7717fc9cc7cd6c988993f7ef154e8c99e3b4bfd1992e1b",
  "src/lib/ai/orchestration/providers/fake.ts": "2c26c431587df0fe50434889961353f464bf2948d953cc0d5ca371e0bb5429ae",
  "src/lib/ai/orchestration/providers/openai/adapter.ts": "440280f31e30728a374ffe747a70463ac84f79f0529517f5454a07e179fc1d54",
  "src/lib/ai/orchestration/providers/openai/sdkTransport.ts": "42f24abd003b74123ea9161d7a0c3d1ef82aa1e5bca3ed3fe0c983fd3f5504fc",
  "tests/ai/orchestration/gateway-adapters.test.ts": "9c2c220332450ab47c9b109779b00af24f956a76c2b064d1b3ab2128515e2bf3",
  "docs/OPSM-AIO-4-workspace-context-knowledge-retrieval.md": "c659c5e87873fa8a08310f97c7da30b834d83ef7dad54e924d814de08381c31c",
  "scripts/ai/aio4-read-only-postgres-preflight.ts": "b803b1d0acb0b945a40e2499063fd092ef49cfbbd5ba3b41ffe0b2df00ba4d09",
  "src/lib/ai/orchestration/context/contracts.ts": "62a369245cb967fb75675025f40d19aea514c53301b6637d56363e780e2e5f2f",
  "src/lib/ai/orchestration/context/postgres.ts": "956d66e57b1a08971c22645258018721f68bec784d7699a00d843ca6c76d9b0f",
  "src/lib/ai/orchestration/context/retrieval.ts": "20ad59a4e66714b0563b0ea365d5e9e7277faaa3b2dfb81eb67c9a9300be63f3",
  "src/lib/ai/orchestration/context/server.ts": "db54d5e22ccecc87a60f4503510ca6ee5a48f4afc2140a5f1fd45294c6293d54",
  "tests/ai/orchestration/context-retrieval.test.ts": "d0b230c3c966a94a3fe2e448d7687ce084ab683e6c8e46e3fb95a29f482f448b",
  "tests/ai/orchestration/tsconfig.context.json": "e7251501c2a6e7c3fce595aa1696f999f4acb17bf81c52f7ea9c56275603a1a8",
  "scripts/run-migrations.mjs": "84d3943e6a28fa8b9c7804889ce59f56fd3403434e18a7acc412e2407a22716f",
  "scripts/ai/aio5b-rehearsal.cjs": "a283f2442a89ca8d43971677013058668cbe23b55c06dea66fb9fbe77f3ec160",
  "docs/OPSM-AIO-5b-persistence-migration-rehearsal.md": "e5289e2671c8ccedc97a3cc1e2ef3e4ac247a5d20159d96ac9042f133206d5f4",
  "scripts/ai/aio5c-install-authorization-concurrency.cjs": "a43daaa1f4d2806b688b622b6268ba00ce932a6de6fae71448ff6169fc21e093",
  "docs/OPSM-AIO-5c-isolated-installation-authorization-concurrency.md": "ea64163ecf3e6614d97882666449a2c27684d4ef923ba80a47a3a2b1c1331abe",
  "src/lib/ai/orchestration/persistence/service.ts": "0bd237ed676bf17aa1aa9078db70be8078c9d864257f456e0fbb12072a827f6e",
  "tests/ai/orchestration/persistence-service.test.ts": "c3f7f355be99e2e0535c8abb4de28bdb4fce61d847abbe525b51b432f6c7e985",
  "scripts/ai/aio5d-persistence-verification.ts": "80a41f07976fcf813b3abe4eaf4a287cf5b95d1483371dbb2b933039a881ae56",
  "docs/OPSM-AIO-5d-persistence-services-closeout.md": "f4f76cb6c14f771136eb6d0f1047d9943b185967f983a82d7a8c902a91e726b3",
  "database/migrations/001_initial_core.sql": "ac770909b4e99cecf0792473d3a8358821552f3ff1cf9228be0f5ea694636246",
  "database/migrations/002_projects_tasks.sql": "bd982cc78f177bec1f08d475e9d7599ff9512c55b3ccf35ea789b093d3f5184f",
  "database/migrations/003_notifications.sql": "d510c15e5b8f454b2cf64c4c986f81d888dc01fa27295a362dc94903a887fb1b",
  "database/migrations/004_authentication.sql": "b70b676cf59ef182aeb8770c012a59689268b1818374b5fed15a71fb2a5f8635",
  "database/migrations/005_email_verification.sql": "daebcb76354f3976f12d67631851b25080a2d1a85ad962f953b8ed9315bbd8ae",
  "database/migrations/006_login_rate_limiting.sql": "15c3a44d6bd6d77e0464741f733da80eb6524796d97008be246599baceeff2e2",
  "database/migrations/007_registration_rate_limiting.sql": "62508c3a0858633fcf76960f9631583fab5ab4fd5f6f64c963fb17eba428a94e",
  "database/migrations/008_legacy_record_mapping.sql": "775860aa316125e6fbce7a50074fda3e4b5709f5dab943e063e6a1b850a4f1b3",
  "database/migrations/009_knowledge_records.sql": "7d082469ac9254388c75bbf96ac0fe6f65f308554d6ef0c98d30e753a29f770c",
  "database/migrations/010_project_milestones.sql": "3da75c9456a3aafc93dbef1331bd9208329178a063df8fa3e6e66deda59c98b4",
  "database/migrations/011_project_workflow_stages.sql": "bbab306cb8847a9014e4d47a122feb6499af194ce13d71c2ac4fb5e98f776114",
  "database/migrations/012_project_financial_value.sql": "fc41d83f6fc16fb468ec7f6815ccdc481ad6caab7a8614244e7536e22cd04f68",
  "database/migrations/013_project_lifecycle_write_guards.sql": "6331e73d161ac083c58a596cf32541d0a86d47375a051e9097a1c43834353c50",
  "database/migrations/014_project_permanent_deletion.sql": "3af8201ee65339b584c495a0f3cc455a712f61deeb96906912ede0393e2e1708",
  "database/migrations/015_inventory_foundation.sql": "91c1ed069e7d0d3c4c801bdf05dedb4ceb1d94d4e53c56362d1fec69c24464a7",
  "database/migrations/016_inventory_stock_posting.sql": "8261a73da9b57321c45ffda355c1b4c720507a98131088e505ad29b8e2761272",
  "database/migrations/017_inventory_transfers_and_reversals.sql": "51f1846abcacffd74b1d0a301991e1e46b83f4d531adc4ea511905f0a0afaa5e",
  "database/migrations/018_inventory_workspace_initialization.sql": "e868ab29767080812273d10e289d19f3c885b1153ff9a5b6dabe4d34e0a77e1d",
  "database/migrations/019_inventory_request_registry.sql": "cfe15d9aa79f2374c9100be2f2ae2f0a57e9765ec075071cb6ae34dde5a3edd0",
  "database/migrations/020_inventory_item_registration.sql": "bf741dd8da2ff07cd233a45a43e903279b9ffb1028f155d88411cd94e75e95de",
  "database/migrations/021_inventory_formula_precision.sql": "fe05522f635ede15389f20f168ce54d004802cb401e75fd3130753569816ca9f",
  "database/migrations/022_inventory_material_profile_management.sql": "fd3c65aa4f4562b4a7cf8071300b972b026bdde01685c39c936640554370aead",
  "database/migrations/023_inventory_lifecycle_management.sql": "6b0b53198615418849965fb4e093c466e0dc9e643904825e62638a55d8b7d2c3",
  "database/migrations/024_inventory_reference_integrity.sql": "7dffd0644da1b01a2d6f620ef5d6ca2a6be4af82ba1cc921584fec1684067ff7",
  "database/migrations/025_inventory_permanent_identity_integrity.sql": "e0b312c608f81604c0fe59ecde0ec4f979e09d9114ce2d34636ab7928d68d54d",
  "database/migrations/026_core_permanent_identity_registry.sql": "c42fb9b00dac819b2560df0cc40cdadb0f60fac83652825727d780708947d901",
  "database/migrations/027_core_truncation_protection.sql": "0ce7a926b163067b8b1cf3b05c0cfd4a3f8c042b1cc07dffaf267347d4c063c0",
  "database/migrations/028_inventory_configuration_management.sql": "4a305bce575effe2ac0913b6cc74f73d5c49db0b3e7b5f808d51b8eb420a2733",
  "database/migrations/029_estimates.sql": "0f8b84dcd43f76bbd881b59d0f8eccbe9d8cd5dce9c2ac3679feb8dd6d9d21ce",
  "database/migrations/030_estimate_revision_history.sql": "624d9c4cf6484680fc95843090b8566bf4894f7886aeb605b5b29097246db16f",
  "database/migrations/031_estimate_shop_labor.sql": "d5fd2098171744e6b9b9d1ee3a8bf95baa37313e53f4cb9bbaf448cd1bcb252f",
  "database/migrations/032_workspace_labor_rates.sql": "d314350c5735fedcbc3b9a448a5869a36db89329b29b09417c50d16637773aea",
  "database/migrations/033_standalone_estimates.sql": "53e31e1f21dafe926e52f80207954927a336353e7845715d7af146cbc2ec8ad8",
  "database/migrations/034_custom_labor_processes.sql": "93bb6e97a83814fcca139e32f14a13ba56d2a3eadfc88f1ab4281181bf60e16a",
  "database/migrations/035_estimate_groups.sql": "c18a39c679fdd61703d7824e71513ae38b395a110416441b14bd502775041979",
  "database/migrations/036_estimate_actual_labor.sql": "9e657eb820ceb05335795cced973a67d2d0ea41f7f503ebc5e9a550b7fcb98e0",
  "database/migrations/037_estimate_awards.sql": "c24b739dc7e73c1c0bb673fd20e427b25e10b1a89835ad268abf0ccc9bc94466",
  "database/migrations/038_estimate_award_project_value.sql": "78b18930595ec578192122d4316f7a4c847b6088d78890b8c8eb723bb3779d24",
  "database/migrations/039_project_material_matches.sql": "0604afe72f235df26ed318ab56ac31fdfecfb3cc3bdd9b9bf696e8368f1b63a4",
  "database/migrations/040_inventory_item_stock_locations.sql": "bce12c6428a24aeb2284b1c8deebfbe23d42274b20a57a1e2e396fd0829287c0",
  "database/migrations/041_project_material_reservations.sql": "1f54161f1741c2ac7605cc308b140f71dc072a1ed1ff35803714e250f40a35bc",
  "database/migrations/042_issue_project_materials.sql": "5ea6550a3f56f6d857e2f1447ee5b4be004570ca07f53aab1cd265a90671f9b2",
  "database/migrations/043_return_project_materials.sql": "a6be8d10bef5c94b11e4e70d4fdcf480ba19780a63c225242a1e0b01d2fffa37",
  "database/migrations/044_project_preproduction.sql": "b220195501093d2f68ef8634629fb35c150202f48758473a6149809df8dca5f9",
  "database/migrations/045_release_projects_to_maker.sql": "df6ca1a1827c681719e97f454131958bd2cc95d3eab37a4cb9ade13fe552d681",
  "database/migrations/046_supplier_purchase_orders.sql": "d2cf85f996f321687a09158078c2b263f8ce32e97eaed1a9f9a2cb4d16a28dea",
  "database/migrations/047_project_material_issue_cost.sql": "aa40f62aa9a78b463b29267e5522fc7b1ca4e21b3a30447fb1df58f378547358",
  "database/migrations/048_people_shift_clock.sql": "2803f6af6fb5c34751d7dba2ca152a752255061988c1b5f99ad69691c3999f78",
  "database/migrations/049_people_project_labor.sql": "297dec50c21c46191cbb6e98e76c0fcd47e3d066ea0f446e92c146ebfd157c99",
  "database/migrations/050_people_live_process.sql": "ab5f58f9f72fa75a4fb804c4f0bd0eeb4272f7337720f8b0927d8e5ff38c6d5d",
  "database/migrations/051_maker_task_assignments.sql": "2aeb27904e3b64b94e4b40c31c46a615fd1111ec1b1e53b2e1dce9f097318e15",
  "database/migrations/052_project_internal_labor_cost.sql": "8d536c4f929a14763845484f5b2dcf496708f9e574d9ec8562cf1aebfc9ed290",
  "database/migrations/053_knowledge_job_closeouts.sql": "d658bdae89e8ca9eabb148481f596260b06ef757bf2b69325ce79226cfb8334a",
  "database/migrations/054_project_po_receiving.sql": "f41afb9ca00fe46a302520f4f7f63a7aff3c318e6d4cd4dd091407445ee390d9",
  "database/migrations/055_maker_material_return_locations.sql": "a9f5e3ddd351497a1663fe4c7f8762bedcce9fd38d9ece7b4501ce7a24530f41",
  "database/migrations/056_knowledge_material_closeouts.sql": "6fb7a1b8f637c48a81902eb525c06bcb4fc22676a65b7c6602dc3f41d941bc57",
  "database/migrations/057_supplier_price_history.sql": "1a58f8403e89ac28916f1369c2872e5e3f9136296867b37f8d51f0624e47312a",
  "database/migrations/058_project_checklists.sql": "3cd2816946e17b1297daf7aafe876117f0a1edf9e52c860086f40e39227a4d75",
  "database/migrations/059_maker_component_work.sql": "ea5b81354b534f3b28ff9a22af8f0a1142656c31cd6fd49b5b5b1778983f50cc",
  "database/migrations/060_review_handoff.sql": "6d138ed62679e608c7b75e3b74ed0eee05213a9b83adbcd29463d48edf41a924",
  "database/migrations/061_purchase_materials_stage.sql": "043ad076f8cf9982afd4994adb77564f2cbfe528824cb331f13a7074c8dfb9da",
  "database/migrations/062_engineering_match.sql": "393704dc0888d6ad5bc35cc6e8f3fd4b34c2fe351bb7a28b43a579f05658f7bc",
  "database/migrations/063_shared_material_catalog.sql": "5e2996d46c90c20ce9d813474f10bc4800e41c397d2dfdabc23dc8b4eb3e7881",
  "database/migrations/064_supplier_quote_corrections.sql": "c579e46bd6a3533a51a3fb72b95de60c3bcb578b575b5b6039aaf2619c2122d4",
  "database/migrations/065_award_material_revisions.sql": "a8cdfe267cdac9b2e91f268d24a66175c57ec6e15f1da8abd4374225cc24a85f",
  "database/migrations/066_production_closeout.sql": "4472482adc53d99538d5ef22e8de0130eedcf9dd0fb60a6116853da775a74db2",
  "database/migrations/068_customer_change_orders.sql": "dae4adc96b7dd726c18b71254294cd2e1db7d43aeb7f961c413d67d908294f18",
  "database/migrations/069_customer_change_handoffs.sql": "dd4d1595db5c625d618a56ad2daa138e550e9e7d2fe761751b1bb69dc05d827e",
  "database/migrations/070_customer_work_plan.sql": "f0cdce6c85d4e857dc69b6d549cbbcb49f717c778c5c5fbfddbe33b268548729",
  "database/migrations/071_password_recovery.sql": "d8c151d86213ddd6d2587fb9adaa4a13d46022871cfe035ec3137a7d24a77da7",
  "database/migrations/072_estimate_labor_knowledge_basis.sql": "ae65c435236c24c176f99bca40271c8d38d7266b899a6e60c1a8f2c9a5cde5a8",
  "database/migrations/073_migration_history_reconciliations.sql": "7ce16c1725cfd750bdb2c5ce6393e54efb95044b6114c7510332bf21ce6130b4",
  "database/migrations/074_market_crm.sql": "9169e6514a796a49963cf8b9c5531bc6fc98f5ca7ca2ab590ab3635a3330e0a3",
  "database/migrations/075_closeout_knowledge_records.sql": "50ca8f6716e9e0d21115e92d5199e510f6beaca768f8021eae72180468ddb5b5",
  "database/migrations/077_material_identity_links.sql": "80820f0af99e934db169801b98abf508280f7c24d8bd07b61c7a87c5d61e420e",
  "database/migrations/078_award_material_registration.sql": "e1ac488f9132a30dcbc3fe473caf64f1b11905796afd1370d42d35e6e7531fe6",
  "database/migrations/079_engineering_drawings.sql": "6177819953554ca52c4c6d7279b90b3f5ea1887b275b4cf53d3829e507f8b570",
  "database/migrations/080_engineering_components.sql": "a1c7fd62a7735138f97cea0f439dddd817a16c7b9b70af6fa4b1ce9a0b31991a",
  "database/migrations/081_engineering_imports.sql": "9b821e1b038e053b04e0eb61e9f8ccc891f1fd69330c1f1512782257e791a422",
  "database/migrations/082_vendor_connections.sql": "449ef6ceda514077b59461d1641743256168494329b0e6a578b0febeb8436508",
  "database/migrations/083_vendor_credential_references.sql": "d214b739a0a6dfdea9c34251e0884b66bafba42da724972b6d4550446f833717",
  "database/migrations/084_vendor_observation_replay.sql": "88637f56a4a7cdc70945dcfbe5148a983d1779c2bcbe305d849a291964b57e4c",
  "database/migrations/085_vendor_catalog_projection.sql": "3fc541ba6b0ad3a5a610cb30b0b9e8a087be61f837b645c70dd85c3f0c42c7f0",
  "database/migrations/086_ai_orchestration_persistence.sql": "ecabd9fbc4ab1a6f695712621b32a6d5d45b1c7e5678c252b140c6263bb3d3b7",
  "package.json": "aab0bfa1ddc299646c184065be3332522d086f3ddd6bf4fe1139d844818ab951",
  "package-lock.json": "02274a06da15d8187f879324098dc0dbf3a75a7e299b9f4bf773e74a7422d203",
  "eslint.config.mjs": "d329788e5706e2843da932784c21b876d3767158328492dcf1413c7217eb6c5f",
  "tsconfig.json": "be120a14e2898200399bb7ddc0b7137399ad10aef1d0524214b9d4bfd194d90d",
  "docs/AI-INDUSTRY-FOUNDATION.md": "4fda20733a7d7d6b860fc4388d80c8144ebfdab72588b3add1bbafe703b1cad4",
  "docs/INT-OPS.2B.1b-import-command-contract.md": "74d3eef7b1ee674b685afb5fb83bbf63c1f211e8c01fb3351151f2677a23c34a",
  "docs/INT-OPS.2C.2-import-api-contract.md": "14b67a5c3ee93f327496d7bc334bc7045a7b031ab8d2f6ee482073fc2dbb4431",
  "docs/INT-OPS.2C.3-import-transactional-write.md": "a6d13e3920211cd43d072bcfeba15aae2d46e747480e5704236b7249ec409a7f",
  "docs/INT-OPS.2C.4-import-read-register.md": "b35f31a066baeea1089545f58c4564f03a2c6245fbba3aa0fd6907a6bc495ac9",
  "docs/INT-OPS.2C.5-authenticated-import-api-route.md": "5b2045b996d04df12db2f92dfd3251e47c764feb8a2e93b89a3c0baf9cd817d1",
  "docs/OPSM_P0_Verification_Closeout.md": "be899c1a8b311b8bbe9233e0965b28c199e435451a028862a7dc9b885cab0d40",
  "docs/OPSM-AIO-0A-3-Architecture-Specification.md": "11564f018d4e81c6808799c9491142e98fcfe41e043d1e0c66d2dc69f261eef2",
  "docs/OPSM-AUDIT-2D-repository-checkpoint.md": "4bec310f78a50cc2360d26417588bfe2215ad637880f521785dcd99d25a91ecb",
  "scripts/integrations/open-pdf-studio/client.cjs": "bcbb22aaac51d731fee0ab233d358a26f66682776a7035fb17c73d0aa4eace51",
  "scripts/integrations/open-pdf-studio/normalize.cjs": "d7d599f7be3c637d606ef988af155c1779aa2b56d0095d73fe3352cc4ed0e7ca",
  "scripts/integrations/open-pdf-studio/provenance.cjs": "2ea3b0ce999ea3d19eb708d056ab5ba64a37ed1fa2ee11ce9fa045efbcc3ebf2",
  "scripts/test-component-client.cjs": "e912e45de528cb93a2ac131c5a7e2074a7c8f0b454cfc5a2551c1972643c8214",
  "scripts/test-component-register-browser.cjs": "b11b6fbf48d9d9dc425fdfb62aa6484c186b36a0b12732ea6bdadcbcfd73a321",
  "scripts/test-engineering-import-command.cjs": "87483f6de9ae978876c5be76ae4307fc9cf4071ad32318d209d9b22c98467585",
  "scripts/test-engineering-import-register.cjs": "f2ddbad84a44c99dd9629a9fca22ac60260591e82049ffdb74b7f6a2e21925e2",
  "scripts/test-engineering-import-route.cjs": "de056978b65acf6babf05bd3e13c03b4fa8322eee56cb3a6057f2af0656af4c5",
  "scripts/test-engineering-import-write.cjs": "0d01d6ecb9f9874cb6227385a4e07bc3df8315c899be3bdbc7060aaf8556c6bf",
  "scripts/test-open-pdf-studio-normalization.cjs": "94e3dd40ef358df68d071f26ab0619669bf6587a150c90f6e21eb22da83437f3",
  "scripts/test-open-pdf-studio-provenance.cjs": "5bb658789be3d7a8229a7c0ca93c7f430b1f358028653b5c5312fc9c85738ad9",
  "scripts/test-open-pdf-studio.cjs": "e2eb75955534adc6a36d94278ac8c49ae813509785c5932c22087b5ab939fc58",
  "src/app/api/ai/industry-knowledge/route.ts": "17e39a1e077ecfc805394d8d7262926058de151d0db7d6485565048099e056f8",
  "src/app/api/engineering/imports/route.ts": "8dbc99563a9355ff529671e9e3612ecb0c548ae63691ec01f8c44c01b7803321",
  "src/app/engineering/EngineeringQueue.tsx": "69d874c9333e60198612b02c86a4edc0d88c3a90fda9cf58912ecca3650b323e",
  "src/app/knowledge/IndustryFoundation.tsx": "fa27a1ccc7f231552f5dac616b0401372118e0755f3e3d72184234ec3b69d9cb",
  "src/app/knowledge/KnowledgeClient.tsx": "b8053b99c181e46b10114d255fa1fe62d482563c4423766374a89d416e5e948c",
  "src/app/projects/[projectId]/ProjectWorkspaceClient.tsx": "b0b9a4d2832caea3d6e5fb25672e42f0adf06f95452034f9e71bfbe469e74705",
  "src/components/AICommandCenter.tsx": "be0eba7e66b37ae5c681a6c98df935d9bd7ccc4425b183d9d567b7a3eb25d808",
  "src/components/engineering/ComponentRegister.tsx": "7f748342a4b15f70186105f035b22663248b18514beb6922317e9a1621354cf0",
  "src/lib/ai/industryFoundation.ts": "6486c9057ea9d1cb668f6fe4dc8d0216a577477a10f45f9536b022d84c7865e7",
  "src/lib/ai/industryFoundationScenarios.ts": "5e110f4f9d148032bd17de7e6bdc8e7aa17a9c7ca32ca2f5ad654c2dc4f3a003",
  "src/lib/config/modules.ts": "aa8a454d4d9c7e14e156ce200f7274a0a4353e0fda33b7aef975b04c2a8194e9",
  "src/lib/engineering/componentClient.ts": "6b2d4b7ab9e2f44685513c2077f11e1d4e112904d4ef7cfa5d6f57055b5f3e2a",
  "src/lib/engineering/componentClientTypes.ts": "fd5fdbb2290f881fd13f3a11b8f1b4e090dbc697a9709edfdb68b4ed5c9ea6e3",
  "src/lib/engineering/importAccess.ts": "1632b5d1b2e84f5d5abb93432f82cc6be4845c8382186cb7f7127b3ac04920cf",
  "src/lib/engineering/importCommand.ts": "a9020ec9277f67b0238e0095a4620f690d36aa2e766cd74cf5c48eec87a2c714",
  "src/lib/engineering/importContract.ts": "b1c97232f2e4a4f160e8c8d5b31beb1fb57c3a044063f15b0c6f5012417c4fd9",
  "src/lib/engineering/importQuery.ts": "20e368aaaa9d7c242f28297e0dfae4e19dd6889b027a98763e516c978959277c",
  "src/lib/engineering/importRegister.ts": "fb51e3fd6c7bfcb73c13a71839df0d834abb4b225dceff7d1c5424d3beb06ba3",
  "src/lib/engineering/importWrite.ts": "a2b7c86e79d930abc9f3622d9466fc879f6d429ab9f4cf7bfbde926a0f364934",
  "src/lib/integrations/vendors/adapters/demonstration.ts": "2435d18a6082f2c81b87315b9564f4c1d838f418559573ed427b2402a6268248",
  "src/lib/integrations/vendors/adapters/mapping.ts": "d1feba9ea7a1bc05c3cd8b3ebd2e30c31716ac265bfa7b4f7a7319396b371c70",
  "src/lib/integrations/vendors/connections/configuration.ts": "d3b957aa8be7bb7d35e25f4c8405ca0a8c3630321441d4dd9f2234f5786bf987",
  "src/lib/integrations/vendors/connections/credentials.ts": "689db1e8b96a1847464c092bf261a0c2da0469098db807a51ef36a988b02ff17",
  "src/lib/integrations/vendors/contracts/availability.ts": "9d35109ca11ca5063a7402fce5e67cb30212f52d29aa4a1f0580d619c3ce29e6",
  "src/lib/integrations/vendors/contracts/capabilities.ts": "3034f1fbc7ada0d6e6ab65d8409b8ddce7b9ccbeb0d8e9f204108693b567712c",
  "src/lib/integrations/vendors/contracts/connector.ts": "ae39025cd991073f4232f4ef711f7a1ad60d9140ad52f3df3c314467165096b7",
  "src/lib/integrations/vendors/contracts/documentation.ts": "f258b9f9a3b59b0bec84314b8b276dec86a9ea390d79859826d7fbadff7544aa",
  "src/lib/integrations/vendors/contracts/pricing.ts": "fdea8918a5fd9ade940eda3c0c32d5d7daae02339be60efd37e3ec32c808c5e8",
  "src/lib/integrations/vendors/contracts/product.ts": "9a1f8a62a5bf0b351a7745ec7f736257c50ef29fea6d02d0f7365865b84fcafc",
  "src/lib/integrations/vendors/contracts/provenance.ts": "2850d82d0e2214e3aed69c87bec95f7081dbec5f9fbfd9b8470ddda877b43799",
  "src/lib/integrations/vendors/contracts/specifications.ts": "0c5a7da8ffe4257c53b0c9ee168a9f62cfbd2fe40125b699f56c2daf2699b792",
  "src/lib/integrations/vendors/execution/executor.ts": "9ee18f669e3ac29e01bbd602a9bed0bd3e1cf1b09705147512b755add8e53604",
  "src/lib/integrations/vendors/provenance/fingerprint.ts": "1264ec6e7af20b3fc368b5c8387bc184ed479baac9c462b9e0be0acad1ec14e7",
  "src/lib/integrations/vendors/provenance/identity.ts": "c428ac9c6d5b1ce6414ea87f09d3c5ab10db97883bedac03ed4664959c57be06",
  "src/lib/integrations/vendors/provenance/replay.ts": "3923d95dffbca7c1fb0b3c6311d949d88a2b7265c3d6061f409d04bfaa709fbc",
  "src/lib/integrations/vendors/registry.ts": "5fdb74675847e787afc2cf2799b685c09d17a36ed6a223c8e8a9f0390a322893",
  "src/lib/integrations/vendors/validation/availability.ts": "8b57c03ff036f36797a4ed78fec136eaf65dc33daf911f8ab0cde06a87be7356",
  "src/lib/integrations/vendors/validation/core.ts": "74ad7a27664d2dea7c2bb693af52176b7e1acbb9ef9973c6ea85cbfef6d8fa62",
  "src/lib/integrations/vendors/validation/documentation.ts": "a36d160987f3581edb3048a8f5caa13284fd00f5600b9037a583e51b1f77a4ec",
  "src/lib/integrations/vendors/validation/pricing.ts": "48c382146c56ca7594a3a549121b05652c16cf6720ed15a45c131294e38945c5",
  "src/lib/integrations/vendors/validation/product.ts": "805c40b5460bf50a887df91385457a37db7d833e321b28f9709c45af5f11698c",
  "src/lib/integrations/vendors/validation/provenance.ts": "a23eee7db1e853d144cddabca50840110f635c8e9562675506c2ff61accd4cee",
  "src/lib/integrations/vendors/validation/specifications.ts": "2dc485bcfe1f343912aca0367aee4cedba50b8d40d4feb35ab6e3415beefd452",
  "tests/integrations/open-pdf-studio-client.test.cjs": "54bee78be05a449759a336fd8a56010a1215afec0be7b48ab386232202c853ce",
  "tests/integrations/open-pdf-studio-normalize.test.cjs": "adfbc8439e97448b344fe2fecb964507bb2a11cf39f53fde55226c5dd29963e0",
  "tests/integrations/open-pdf-studio-provenance.test.cjs": "7a39be8351ff53f8be34cadaab44c97c78ce32e3d536ddfd949287d47b560e85",
  "tests/integrations/vendors/canonical-contracts.test.ts": "f7d6e97ce6ce89c79ce82f48e4fa08b64ac70ba0e55dd2fb11d60e16e68033d0",
  "tests/integrations/vendors/canonical-contracts.typecheck.ts": "eb77e78f7a964ad5a46ffb7d7606d860f5942b178d4c34ddea2310fa0424c43b",
  "tests/integrations/vendors/connection-adapter-consolidated.test.ts": "2ec3a2e7756fad60d119207cdf2b2cc3c9db8bebcb587faf38baf8c8a3f329c2",
  "tests/integrations/vendors/connection-configuration.test.ts": "dcd259dc43ee1b6f89f8c9c018d3e26f192dd378b648358245553890965cee97",
  "tests/integrations/vendors/connector-registry.test.ts": "7475aae8d5e1bf171e133f949dc49e951e1dfdeb3dfba4836e22a38b981518db",
  "tests/integrations/vendors/credential-resolution.test.ts": "c2f520109e67c122b7796f7227ee83a780b7474477491f19a644b26c91f72ad2",
  "tests/integrations/vendors/demo-vendor.test.ts": "9dba52f6b655e9b442aa041434c1ee0600f08aef1e0c74258961c39b00da4ad5",
  "tests/integrations/vendors/provenance.test.ts": "2bab5211c2f627d09eca2b5e110f46ace8ea81e131cb0fa330ee1cd5e57439b5",
  "tests/integrations/vendors/replay.test.ts": "57b7e662b540ef9e9cd1ad685279bc8fd8531fb62561b3aea61bd9e857f0ddbe",
  "tests/integrations/vendors/validation-availability.test.ts": "9020a37539185d3b2fa994a193a9452c8fdf5c9508f5cd632aa3e22b9778a3ac",
  "tests/integrations/vendors/validation-consolidated.test.ts": "c7628a243bed73df8b2bc6e5b3cc92d576faf4ae9d66b1cb87d945c7e3d94218",
  "tests/integrations/vendors/validation-core.test.ts": "27c878cbb9ff532c5bf7acecca06e48ecb982beb9add0f4d7f3d3cdd4c5c3b0c",
  "tests/integrations/vendors/validation-documentation.test.ts": "e312759bc1be45efddca576e3209ace70e38e1c5f0f98de0bb248aafef172b60",
  "tests/integrations/vendors/validation-pricing.test.ts": "5637754016b705a82e94af91753c7a282d8e739ae6a846b634e0794ec52bf845",
  "tests/integrations/vendors/validation-product.test.ts": "b8e690bfb3d13cdeb94bf0c4864cb40fdf68b57a4cb071401da0475a163a5d37",
  "tests/integrations/vendors/validation-provenance.test.ts": "50af95aa560cd4352327ade94fe071da37363c809b3a4e116a552a1881671a27",
  "tests/integrations/vendors/validation-specifications.test.ts": "95fcb368ae72cc903ed85fcdae464022808dde0e40aecf27724968082a857fa0",
  "tests/integrations/vendors/vendor-adapter.test.ts": "d34c2ebc04183b0e263469b938950efb0493a49685d5b9287ed978bf0582266f",
  "tests/integrations/vendors/vendor-execution.test.ts": "da09514cf16afef4a6534f20154c1b55247ca518864b07eb836bc04ae43d7926",
  "docs/OPSM-AIO-6-tool-catalog-module-adapters.md": "ebb1d1a4a6857f5efa9094814b13fabf96f0e9f9b956a1c4d12c97552a8907a4",
  "src/lib/ai/orchestration/tools/adapters.ts": "ea39296716e6d0baf8930dc88ccf3a341063e494d0e8dcc67f3895b700fcfb26",
  "src/lib/ai/orchestration/tools/catalog.ts": "616efd0e64eda95a980b053de423426cba4b253a1c43799c88f82586635401a3",
  "src/lib/ai/orchestration/tools/executor.ts": "6f88eb7cca33c670c11bf73156cbf68c612ea9584b57ab6be4a5faeaccd4231b",
  "tests/ai/orchestration/tool-catalog-adapters.test.ts": "89215badb9bb8be9bdc842e5d0446144e6718b0ad9a07d92a3a842885b834a1e",
  "docs/OPSM-AIO-7-policy-authorization-approval-engine.md": "86b46fc0d34636c4d618bc2c281fc3ef9afe86973708cd91fd06714a934c7065",
  "src/lib/ai/orchestration/approvals/engine.ts": "f5e6c0cea8e2090513642e1936848b1bd98b56c5db6a8db3fa2e9da338a55d61",
  "src/lib/ai/orchestration/policy/engine.ts": "a8a1bd9295e1035991aedeb09aeb736b68ee90aa5348193e4309ecc627664644",
  "tests/ai/orchestration/policy-approval.test.ts": "e775f8589833bc93d05730625171178039d4d7d76b019614b1422e38ed42d547",
  "docs/OPSM-AIO-8-controlled-execution-background-processing.md": "e30cef0e9aa4e08dd1ae321d5b354b163e99d4c217e4e802339596b95b051f01",
  "src/lib/ai/orchestration/jobs/contracts.ts": "775f34772623bcd5b0807ae3d97ccb236f801f9c86c309fc0055296421241069",
  "src/lib/ai/orchestration/jobs/queue.ts": "e1eeb0dd501da1290a99e8d30aae225930cce3a571cd549c1eee734821068e0e",
  "tests/ai/orchestration/controlled-execution.test.ts": "1c11a398bc20808f748b63aff61834bdfc3ec9cef83cf3b159866e67044720b6",
  "database/migrations/087_ai_durable_job_foundation.sql": "7b066d2ba321d416e29a833f07123341f8ad5e4fbf6ba46d54c3d76cbbfa43fb",
  "scripts/ai/aio8b-rehearsal.cjs": "fe480d3bc6f033bb85ff1aac6b34449b47c6b4fe7aed7daaa717253b1bfa5945",
  "docs/OPSM-AIO-8B-durable-job-persistence-worker-architecture.md": "6c744acf2bb6d6381efe38e101541ad8640a11d12cab2d6747f374fbaa342707",
  "docs/OPSM-AIO-8C-controlled-isolated-installation-concurrency-recovery.md": "d99ff753aba946c89160d5e953a4187e8e78e9745143b940fceb4e415d7356b7",
  "scripts/ai/aio8c-install-concurrency.cjs": "e6df92de06be4d3a180c3631c2e4508d3fa558b6830076387e8778f6c930c952",
  "docs/OPSM-AIO-8D-durable-execution-services-closeout.md": "343e20a51c4f64d388661c9a6ea8a615fbd21588af2c16e788599826f195b8b7",
  "scripts/ai/aio8d-service-verification.ts": "95a1e2715fd4d560118d673408e011863bf5204612cf65b5049edd29cbde9841",
  "src/lib/ai/orchestration/jobs/durableService.ts": "7433c3bce538a1d4e1492f11c7b7d8d8fce89d60b825959cf0aed724bc38b34e",
  "tests/ai/orchestration/durable-execution-service.test.ts": "83580457add74e75f02198f2165aaa7fd9b1f07134ef899d3c842d0645e0210d",
  "docs/OPSM-AIO-9-cost-accounting-budget-management.md": "d4ef830eba943031bb42552f3266a253a8b97b2e0169a032c5cbf9bd1d86ab45",
  "src/lib/ai/orchestration/metering/contracts.ts": "e5fe7d848e16aa4d5be0db965b43050d228b8ab5ebe6146ba3613ead7514738f",
  "src/lib/ai/orchestration/metering/ledger.ts": "d78167085b896423ce53e32a1c76b176181d1ebd648098f51206c6c12641366c",
  "tests/ai/orchestration/cost-budget-metering.test.ts": "c6e252a6b3cc4e78adf8ce9150599703707ca6e3707257d722420fdcc0796772",
  "database/migrations/088_ai_durable_metering_foundation.sql": "f958f3b1a3f81dddc405b0e453dcfe176e17a42e5f68b9276613c766f84cde78",
  "docs/OPSM-AIO-9B-durable-cost-accounting-budget-persistence-rehearsal.md": "bf4c0e1f36a4c51e2debbdf40c85c1cc136e9219ae3a30a4f66bb79e01ad5d5b",
  "scripts/ai/aio9b-rehearsal.cjs": "33275380d6b5a25ad076d1fe16e07545cee4340fa2f049eefb96466f1127a3c2"
};
module.exports={fixture,tests,restartTests,reserve,transition,receipt,report,args,observeArgs,get};
if(require.main===module){if(process.argv[2]==="--fixture-meter")workerProcess().catch(()=>{process.exitCode=1;});else main().catch(()=>{console.error("STOP: initialization");process.exitCode=1;});}
