"use strict";
const fs=require("node:fs"),crypto=require("node:crypto"),{parseEnv}=require("node:util");
const DB="opossum_dev_migration_test",ROLE="opossum_dev_user",MIG="088_ai_durable_metering_foundation.sql";
const TABLES=["ai_meter_accounts","ai_meter_periods","ai_meter_rates","ai_meter_requests","ai_meter_attempts","ai_meter_events"];
const assert=(x,m)=>{if(!x)throw Error(m);},equal=(a,b,m)=>assert(JSON.stringify(a)===JSON.stringify(b),m),pass=s=>console.log("PASS: "+s);
const id=()=>crypto.randomUUID(),delay=ms=>new Promise(r=>setTimeout(r,ms));
function config(){
 const stat=fs.lstatSync(".env.local");assert(stat.isFile()&&!stat.isSymbolicLink(),"Expected regular .env.local");
 let u;try{u=new URL(parseEnv(fs.readFileSync(".env.local","utf8")).DATABASE_URL);}catch{throw Error("Invalid local database configuration");}
 assert(["postgres:","postgresql:"].includes(u.protocol)&&["localhost","127.0.0.1"].includes(u.hostname)&&(u.port||"5432")==="5432"&&u.pathname==="/opossum_dev"&&!u.search&&!u.hash&&decodeURIComponent(u.username)===ROLE&&u.password,"Unexpected base DB URL. No connection.");
 return {host:"127.0.0.1",port:5432,database:DB,user:ROLE,password:decodeURIComponent(u.password),ssl:false,connectionTimeoutMillis:5000,application_name:"opossum_aio9b_rollback"};
}
async function target(c,readonly){
 const r=(await c.query("SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port,current_setting('server_version_num')::int version,current_setting('transaction_read_only') ro,pg_get_userbyid(d.datdba) owner,a.rolsuper,a.rolbypassrls,a.rolcreaterole FROM pg_database d JOIN pg_roles a ON a.rolname=current_user WHERE d.datname=current_database()")).rows[0];
 assert(r.db===DB&&r.role===ROLE&&r.login===ROLE&&r.host==="127.0.0.1"&&r.port===5432&&r.version>=160000&&r.version<170000&&r.ro===(readonly?"on":"off")&&r.owner===ROLE&&!r.rolsuper&&!r.rolbypassrls&&!r.rolcreaterole,"Isolated target verification failed.");
}
// All snapshot reads occur inside an explicit transaction. Normalize the
// presentation of timestamptz (and any JSON date values) in every phase, not
// just the write rehearsal. No server or persistent session setting changes.
async function snapshot(c){
 await c.query("SET LOCAL TIME ZONE 'UTC'; SET LOCAL DateStyle TO 'ISO, YMD'");
 const q=async s=>(await c.query(s)).rows;
 return {history:await q("SELECT version,description,applied_at::text applied_at FROM public.schema_migrations ORDER BY version"),
 reconciliation:await q("SELECT to_jsonb(r)::text data FROM public.schema_migration_reconciliations r ORDER BY 1"),
 relations:await q("SELECT relname,relkind,relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname LIKE 'ai_%' ORDER BY 1,2"),
 routines:await q("SELECT proname,pg_get_function_identity_arguments(p.oid) args,prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname LIKE 'ai_%' ORDER BY 1,2"),
 types:await q("SELECT typname,typtype FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND typname~'^_?ai_' ORDER BY 1,2")};
}
function compareSnapshot(actual,expected,label){
 const changed=Object.keys(expected).filter(k=>JSON.stringify(actual[k])!==JSON.stringify(expected[k]));
 assert(changed.length===0,label+"; changed sections: "+changed.join(", "));
}
async function catalog(c){
 const rows=(await c.query("SELECT relname,relrowsecurity,relforcerowsecurity,EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>c.relowner) unsafe_acl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relkind='r' AND relname=ANY($1::text[]) ORDER BY 1",[TABLES])).rows;
 assert(rows.length===6&&rows.every(r=>r.relrowsecurity&&r.relforcerowsecurity&&!r.unsafe_acl),"Meter RLS/ACL mismatch");
 const bad=(await c.query("SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname~'^ai_meter_' AND (prosecdef OR EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee<>p.proowner))")).rows[0].n;
 assert(bad===0,"Unsafe routine ACL");pass("Six forced-RLS owner-only tables and invoker-only routines.");
}
async function exercise(c){
 const q=(sql,p=[])=>c.query(sql,p),one=async(sql,p=[]) => (await q(sql,p)).rows[0];
 const w=id(),x=id(),z=id(),y=id(),u=id(),v=id(),s=id(),r=id(),p=id(),px=id(),pz=id(),py=id(),later=id();
 let checks=0;
 const check=(ok,label)=>{assert(ok,label);checks++;pass(label);};
 const deny=async(label,fn,code)=>{
  await q("SAVEPOINT expected_denial");let error;try{await fn();}catch(e){error=e;}
  await q("ROLLBACK TO SAVEPOINT expected_denial");await q("RELEASE SAVEPOINT expected_denial");
  check(error&&(!code||error.code===code),label);
 };
 for(const wid of [w,x,z,y])await q("INSERT INTO public.workspaces(id,name,slug) VALUES($1,$2,$3)",[wid,"AIO9B synthetic","aio9b-"+wid]);
 for(const uid of [u,v])await q("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,$3,clock_timestamp())",[uid,uid+"@aio9b.invalid","AIO9B synthetic"]);
 for(const [wid,uid] of [[w,u],[w,v],[x,v],[z,u],[z,v],[y,u],[y,v]])await q("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')",[wid,uid]);
 for(const [sid,uid] of [[s,u],[r,v]])await q("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[sid,uid,crypto.randomBytes(32).toString("hex")]);
 for(const wid of [w,x,z,y])await q("INSERT INTO public.ai_meter_accounts VALUES($1)",[wid]);
 // w = ordinary budget, x = tight budget, z = large overrun, y = short period rollover.
 for(const [wid,pid,limit] of [[w,p,1000],[x,px,120],[z,pz,9007199254740991]])
  await q("INSERT INTO public.ai_meter_periods VALUES($1,$2,'USD',clock_timestamp()-interval '1 minute',clock_timestamp()+($3::int*interval '1 second'),$4)",[wid,pid,wid===y?4:3600,limit]);
 for(const wid of [w,x,z,y])for(const model of ["first","second","third","fourth"])
  await q("INSERT INTO public.ai_meter_rates VALUES($1,'reg-v1','fake',$2,'price-v1','USD',$3,$3)",[wid,model,wid===z?"9007199254740991":"1000000"]);
 await q("INSERT INTO public.ai_meter_rates VALUES($1,'reg-v2','fake','second','price-v2','USD',2000000,2000000)",[w]);
 await q("INSERT INTO public.ai_meter_rates VALUES($1,'reg-v1','other','foreign','price-v1','USD',1000000,1000000)",[w]);
 const period=(wid)=>wid===w?p:wid===x?px:wid===z?pz:py;
 const args=(wid=w,uid=u,sid=s,opts={})=>[wid,uid,sid,opts.period||period(wid),opts.request||id(),opts.run||id(),opts.attempt||id(),
  opts.registry||"reg-v1",opts.provider||"fake",opts.model||"first",opts.price||"price-v1",opts.currency||"USD","routing-v1",opts.fingerprint||"a".repeat(64),
  opts.input??100,opts.output??20,opts.limit??1000,opts.fallbacks??3];
 const reserve=(a)=>one("SELECT * FROM public.ai_meter_reserve("+a.map((_,i)=>"$"+(i+1)).join(",")+")",a);
 const step=(a,action,uid=u,sid=s,revision=a.revision)=>one("SELECT * FROM public.ai_meter_transition($1,$2,$3,$4,$5,$6)",[a.workspace_id,uid,sid,a.attempt_id,revision,action]);
 const receipt=(a,opts={})=>one("SELECT * FROM public.ai_meter_receipt($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
  [a.workspace_id,opts.uid||u,opts.sid||s,a.attempt_id,opts.revision??a.revision,opts.receipt||id(),opts.action||"observe",opts.usage||"reported",
   opts.input===undefined?50:opts.input,opts.output===undefined?10:opts.output,opts.disposition===undefined?"confirmed_no_inflight":opts.disposition,
   opts.outcome===undefined?"success":opts.outcome,opts.failure??null]);
 const report=(wid=w,uid=u,sid=s,pid=period(wid))=>one("SELECT * FROM public.ai_meter_report($1,$2,$3,$4)",[wid,uid,sid,pid]);
 const get=a=>one("SELECT * FROM public.ai_meter_attempts WHERE workspace_id=$1 AND attempt_id=$2",[a.workspace_id,a.attempt_id]);
 const num=x=>BigInt(String(x));
 const change=(a,index,value)=>a.map((x,i)=>i===index?value:x);
 check(num((await one("SELECT public.ai_meter_cost(1,1,1,1) n")).n)===2n,"Separate conservative round-up");
 check(num((await one("SELECT public.ai_meter_cost(100000000,100000000,9007199254740991,9007199254740991) n")).n)===1801439850948198200n,"Exact cost beyond JS safe integer range");
 await deny("Overlapping budget period denied",()=>q("INSERT INTO public.ai_meter_periods VALUES($1,$2,'USD',clock_timestamp(),clock_timestamp()+interval '1 hour',100)",[w,id()]),"23514");
 await deny("Immutable price version",()=>q("UPDATE public.ai_meter_rates SET input_rate=1 WHERE workspace_id=$1",[w]),"23514");
 await deny("One price per registry model",()=>q("INSERT INTO public.ai_meter_rates VALUES($1,'reg-v1','fake','first','extra','USD',1,1)",[w]),"23505");
 await deny("Price version cannot drift across registry revisions",()=>q("INSERT INTO public.ai_meter_rates VALUES($1,'reg-drift','fake','first','price-v1','USD',1,1)",[w]),"23514");
 await deny("Immutable budget limit",()=>q("UPDATE public.ai_meter_periods SET limit_microunits=9999 WHERE workspace_id=$1",[w]),"23514");
 const a0=args(),a=await reserve(a0);
 check(a.status==="reserved"&&num(a.reserved_microunits)===120n,"Persistent cost reservation and bound rate");
 check((await reserve(a0)).attempt_id===a.attempt_id&&num((await report()).held_microunits)===120n,"Exact reserve replay no duplicate exposure");
 await deny("Attempt rebinding rejected",()=>reserve(change(a0,9,"second")),"23505");
 await deny("Request metadata rebinding rejected",()=>reserve(change(change(a0,6,id()),14,101)),"23505");
 await deny("Run identity cannot be reused for another request",()=>reserve(args(w,u,s,{run:a0[5]})),"23505");
 await deny("Unknown rate cannot be free",()=>reserve(args(w,u,s,{model:"missing"})),"23514");
 await deny("Currency mismatch rejected",()=>reserve(args(w,u,s,{currency:"EUR"})),"42501");
 await deny("Foreign workspace actor cannot reserve",()=>reserve(args(x)),"42501");
 await deny("Foreign workspace report denied",()=>report(x),"42501");
 await deny("Foreign creator cannot begin",()=>step(a,"begin",v,r),"42501");
 await deny("Stale version cannot begin",()=>step(a,"begin",u,s,99),"42501");
 const running=await step(a,"begin");check(running.status==="inflight"&&num(running.held_microunits)===120n,"Begin persists hold");
 const rid=id(),done=await receipt(running,{receipt:rid});check(done.status==="settled"&&num(done.settled_microunits)===60n&&num(done.held_microunits)===0n,"Reliable settlement restores unused hold");
 check((await receipt(running,{receipt:rid})).revision===done.revision,"Exact receipt replay returns state without charge duplication");
 await deny("Conflicting receipt replay rejected",()=>receipt(running,{receipt:rid,input:51}),"23505");
 await deny("Duplicate new receipt cannot reopen settled attempt",()=>receipt(running),"42501");
 const dup=await step(await reserve(args()),"begin");
 await deny("One receipt cannot bind different attempt",()=>receipt(dup,{receipt:rid}),"23505");
 await deny("Invalid usage counts denied",()=>receipt(dup,{input:-1}),"23514");
 await receipt(dup,{disposition:"not_dispatched",outcome:"failure",failure:"unavailable",usage:"unknown",input:null,output:null});
 await deny("Successful prior attempt cannot fallback",()=>reserve(args(w,u,s,{request:a0[4],run:a0[5],model:"second"})),"23514");
 let b=await reserve(args(x,v,r));check(num((await report(x,v,r)).available_microunits)===0n,"Tight workspace budget exactly exhausted");
 await deny("Another reservation cannot overspend tight budget",()=>reserve(args(x,v,r)),"23514");
 check((await step(b,"release",v,r)).status==="released"&&num((await report(x,v,r)).held_microunits)===0n,"Pre-dispatch release restores budget");
 let f0=args(w,u,s,{limit:400}),f=await reserve(f0);f=await step(f,"begin");
 let unknown=await receipt(f,{usage:"unknown",input:null,output:null,outcome:"failure",failure:"rate_limited"});
 check(unknown.status==="reconciliation_required"&&num(unknown.held_microunits)===120n,"Unknown usage retains full hold");
 await deny("Unresolved usage blocks fallback",()=>reserve(args(w,u,s,{request:f0[4],run:f0[5],model:"second",limit:400})),"23514");
 await deny("Creator cannot reconcile own receipt",()=>receipt(unknown,{action:"reported",disposition:null,outcome:null}),"42501");
 const settled=await receipt(unknown,{uid:v,sid:r,action:"reported",disposition:null,outcome:null,input:40,output:10});
 check(settled.status==="settled"&&settled.reviewer_id===v&&num(settled.settled_microunits)===50n,"Separate owner settles frozen price");
 const fallback=await reserve(args(w,u,s,{request:f0[4],run:f0[5],model:"second",registry:"reg-v2",price:"price-v2",limit:400}));
 check(fallback.attempt_no===2&&num(fallback.reserved_microunits)===240n,"Fallback uses fresh rate and charges previous cost");
 let ff=await receipt(await step(fallback,"begin"),{outcome:"failure",failure:"unavailable",input:40,output:10});
 check(num(ff.settled_microunits)===100n,"Failed fallback still bills actual usage");
 await deny("Cross-provider fallback prohibited in rehearsal",()=>reserve(args(w,u,s,{request:f0[4],run:f0[5],provider:"other",model:"foreign",limit:400})),"23514");
 await deny("Repeat prior model denied",()=>reserve(args(w,u,s,{request:f0[4],run:f0[5],model:"first",limit:400})),"23505");
 let h0=args(w,u,s,{limit:150}),h=await receipt(await step(await reserve(h0),"begin"),{outcome:"failure",failure:"rate_limited"});
 await deny("Cumulative request cost limit includes earlier charge",()=>reserve(args(w,u,s,{request:h0[4],run:h0[5],model:"second",limit:150})),"23514");
 let est=await receipt(await step(await reserve(args()),"begin"),{usage:"estimated",input:1,output:1,outcome:"failure",failure:"unavailable"});
 check(est.status==="reconciliation_required"&&num(est.held_microunits)===120n,"Estimated usage never treated as settled");
 let zero=await receipt(est,{uid:v,sid:r,action:"confirmed_no_charge",usage:"unknown",input:null,output:null,disposition:null,outcome:null});
 check(zero.status==="released"&&num(zero.held_microunits)===0n,"Independent confirmed no charge releases hold");
 let ambiguous=await receipt(await step(await reserve(args()),"begin"),{disposition:"ambiguous",outcome:"failure",failure:"timeout"});
 check(ambiguous.status==="reconciliation_required"&&num(ambiguous.held_microunits)===120n,"Ambiguous reported usage remains held");
 await deny("Positive reported usage cannot be erased as no charge",()=>receipt(ambiguous,{uid:v,sid:r,action:"confirmed_no_charge",usage:"unknown",input:null,output:null,disposition:null,outcome:null}),"23514");
 await receipt(ambiguous,{uid:v,sid:r,action:"reported",disposition:null,outcome:null});
 let noDispatch=await receipt(await step(await reserve(args()),"begin"),{disposition:"not_dispatched",outcome:"failure",failure:"unavailable",usage:"unknown",input:null,output:null});
 check(noDispatch.status==="released"&&num(noDispatch.held_microunits)===0n,"Confirmed no-dispatch releases");
 await deny("Audit event cannot update",()=>q("UPDATE public.ai_meter_events SET overrun=true WHERE workspace_id=$1",[w]),"23514");
 await deny("Attempt cannot delete",()=>q("DELETE FROM public.ai_meter_attempts WHERE workspace_id=$1",[w]),"23514");
 await deny("Terminal cannot reopen",()=>q("UPDATE public.ai_meter_attempts SET status='reserved',held_microunits=reserved_microunits,settled_microunits=0,revision=revision+1 WHERE workspace_id=$1 AND attempt_id=$2",[w,a.attempt_id]),"23514");
 const over0=args(z,u,s,{input:1,output:1,limit:9007199254740991}),over=await reserve(over0),held=await reserve(args(z,u,s,{input:1,output:1,limit:9007199254740991}));
 const breach=await receipt(await step(over,"begin"),{input:100000000,output:100000000});
 check(breach.overrun&&num(breach.settled_microunits)===1801439850948198200n,"Overrun posts full exact amount");
 check((await report(z)).blocked&&num((await report(z)).overage_microunits)>0n,"Budget block and debt persisted");
 await deny("Overrun blocks already reserved begin",()=>step(held,"begin"),"23514");
 check((await step(held,"release")).status==="released","Blocked budget may still release unused hold");
 await deny("Overrun blocks new reservations",()=>reserve(args(z,u,s,{input:1,output:1,limit:9007199254740991})),"23514");
 // Short period tests use its own workspace. Create next period adjacent to first.
 await q("INSERT INTO public.ai_meter_periods VALUES($1,$2,'USD',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '4 seconds',1000)",[y,py]);
 const times=await one("SELECT ends_at::text t FROM public.ai_meter_periods WHERE workspace_id=$1 AND period_id=$2",[y,py]);
 await q("INSERT INTO public.ai_meter_periods VALUES($1,$2,'USD',$3,$3::timestamptz+interval '1 hour',1000)",[y,later,times.t]);
 await q("INSERT INTO public.ai_meter_rates VALUES($1,'reg-zero','fake','first','price-zero','USD',0,0)",[y]);
 const j1=await reserve(args(y)),j2=await step(await reserve(args(y)),"begin");
 const j0=await step(await reserve(args(y,u,s,{registry:"reg-zero",price:"price-zero"})),"begin");
 await delay(4200);check(Number((await one("SELECT public.ai_meter_maintain($1,$2,$3) n",[y,u,s]) ).n)===3,"Expired attempts swept");
 check((await get(j1)).status==="released"&&(await get(j2)).status==="reconciliation_required","Unstarted expiry release vs inflight hold");
 await deny("Previous-period hold blocks rollover",()=>reserve(args(y,u,s,{period:later})),"23514");
 const pending=await get(j2);
 await receipt(pending,{uid:v,sid:r,action:"reported",disposition:null,outcome:null});
 await deny("Zero-rate unresolved attempt still blocks period rollover",()=>reserve(args(y,u,s,{period:later})),"23514");
 const zeroPending=await get(j0);await receipt(zeroPending,{uid:v,sid:r,action:"confirmed_no_charge",usage:"unknown",input:null,output:null,disposition:null,outcome:null});
 check((await reserve(args(y,u,s,{period:later}))).period_id===later,"New period allowed only after prior hold settles");
 await deny("Previous request cannot be rebound into next period",()=>reserve(args(y,u,s,{period:later,request:j2.request_id})),"23505");
 // The last committed request has no fallback allowance; release its hold through known no-dispatch.
 const lim0=args(w,u,s,{fallbacks:0}),lim1=await receipt(await step(await reserve(lim0),"begin"),{outcome:"failure",failure:"unavailable",input:0,output:0});
 await deny("Zero fallback policy cannot be bypassed",()=>reserve(args(w,u,s,{request:lim0[4],run:lim0[5],model:"second",fallbacks:0})),"23514");
 await q("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[s]);
 await deny("Revoked session denies reservations",()=>reserve(args()),"42501");
 const mismatch=(await one("SELECT count(*) n FROM public.ai_meter_attempts a WHERE a.revision<>(SELECT count(*) FROM public.ai_meter_events e WHERE e.workspace_id=a.workspace_id AND e.attempt_id=a.attempt_id)")).n;
 check(Number(mismatch)===0,"Exactly one immutable event per durable revision");
 return {checks,fixtureIds:[w,x,z,y,u,v,s,r]};
}
async function main(){
 assert(process.argv.includes("--rollback-only"),"Explicit rollback-only rehearsal approval required");
 const {Client}=require("pg"),c=new Client(config());let stage="connection",opened=false,tx=false,before,summary;
 try{
  await c.connect();opened=true;
  stage="read-only baseline";await c.query("BEGIN READ ONLY");tx=true;await target(c,true);before=await snapshot(c);
  const names=fs.readdirSync("database/migrations").filter(x=>x.endsWith(".sql")&&x!==MIG).sort();
  equal(before.history.map(x=>x.description),names,"Isolated history mismatch");
  equal(before.history.map(x=>String(x.version)),names.map(x=>x.slice(0,3)),"Version history mismatch");
  assert(names.length===85&&!before.reconciliation.length&&!before.relations.some(x=>/^ai_meter/.test(x.relname))&&!before.routines.some(x=>/^ai_meter/.test(x.proname))&&!before.types.some(x=>/^_?ai_meter/.test(x.typname)),"088 collision or baseline mismatch");
  assert(before.relations.filter(x=>x.relkind==="r"&&["ai_job_queues","ai_job_workers","ai_jobs","ai_job_events"].includes(x.relname)).length===4,"087 tables missing");
  for(const t of ["ai_job_queues","ai_job_workers","ai_jobs","ai_job_events"])assert(Number((await c.query("SELECT count(*) n FROM public."+t)).rows[0].n)===0,"Installed 087 job tables not empty");
  await c.query("ROLLBACK");tx=false;pass("Read-only isolated history exactly through 087; 088 absent.");
  stage="transactional rehearsal";await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");tx=true;await target(c,false);
  await c.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; SET LOCAL idle_in_transaction_session_timeout='60s'; SET LOCAL timezone='UTC'");
  compareSnapshot(await snapshot(c),before,"Baseline changed before rehearsal");
  pass("Normalized UTC pre-rehearsal snapshot matches read-only baseline.");
  await c.query(fs.readFileSync("database/migrations/"+MIG,"utf8"));await catalog(c);summary=await exercise(c);
  await c.query("SET CONSTRAINTS ALL IMMEDIATE");
  stage="rollback";await c.query("ROLLBACK");tx=false;
  stage="read-only post-check";await c.query("BEGIN READ ONLY");tx=true;await target(c,true);
  compareSnapshot(await snapshot(c),before,"Rollback schema/history mismatch");
  for(const t of ["ai_job_queues","ai_job_workers","ai_jobs","ai_job_events"])assert(Number((await c.query("SELECT count(*) n FROM public."+t)).rows[0].n)===0,"Installed 087 job table changed");
  const count=(await c.query("SELECT (SELECT count(*) FROM public.workspaces WHERE id=ANY($1::uuid[]))+(SELECT count(*) FROM public.users WHERE id=ANY($1::uuid[]))+(SELECT count(*) FROM public.user_sessions WHERE id=ANY($1::uuid[])) n",[summary.fixtureIds])).rows[0].n;
  assert(Number(count)===0,"Synthetic fixtures survived rollback");await c.query("ROLLBACK");tx=false;
  pass("Rollback confirmed: migration history, AI catalog and synthetic fixture absence unchanged.");
  console.log("AIO9B_REHEARSAL_TESTS="+summary.checks);
 }catch(e){if(tx){try{await c.query("ROLLBACK");console.log("Rollback issued.");}catch{console.log("Rollback response unavailable; connection will close.");}}
  console.error("STOP: "+stage+"; code="+(e.code||"n/a")+(e.code?"":"; "+e.message));process.exitCode=1;
 }finally{if(opened)await c.end();}
}
module.exports={exercise,catalog,snapshot,compareSnapshot};
if(require.main===module)main().catch(()=>{console.error("STOP: rehearsal initialization failed.");process.exitCode=1;});
