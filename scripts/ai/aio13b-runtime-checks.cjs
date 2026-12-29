"use strict";
const assert=require("node:assert/strict"),crypto=require("node:crypto");
const CANDIDATE="database/migration-candidates/089_ai_runtime_privilege_boundary.sql";
const APP=["app_enqueue(uuid,uuid,text,uuid,text,timestamp with time zone,timestamp with time zone)","app_cancel(uuid,uuid,text,uuid,bigint,text)","app_meter_report(uuid,uuid,text,uuid)"];
const WORKER=["worker_claim()","worker_advance(uuid,uuid,integer,text)","worker_maintain()"];
const names=[...APP,...WORKER];
const rolePattern=/^opossum_aio13b_[0-9a-f]{12}_[dabwvxe]$/;
const roleId=n=>{assert(rolePattern.test(n),"Invalid isolated role identity");return '"'+n+'"';};
const dbPattern=/^opossum_aio13b_db_[0-9a-f]{12}$/;
const uuid=()=>crypto.randomUUID(),hash=s=>crypto.createHash("sha256").update(s).digest("hex");
const q=async(c,s,p=[])=> (await c.query(s,p)).rows;
const one=async(c,s,p=[])=>{const rows=await q(c,s,p);assert.equal(rows.length,1);return rows[0];};
const value=async(c,s,p=[])=> (await one(c,s,p)).result;
const roleSpecs={a:"application",b:"application",w:"worker",v:"worker",x:"worker",e:"worker"};
function renderCandidate(source,definer){
 assert(rolePattern.test(definer)&&definer.endsWith("_d")&&typeof source==="string"&&source.includes("@DEFINER@"));
 const rendered=source.replaceAll("@DEFINER@",definer);assert(!rendered.includes("@DEFINER@"));return rendered;
}
async function grantLogins(c,roles){
 for(const [key,kind] of Object.entries(roleSpecs)){
  const login=roleId(roles[key]);
  await c.query("GRANT USAGE ON SCHEMA ai_runtime TO "+login);
  await c.query("GRANT EXECUTE ON FUNCTION "+(kind==="application"?APP:WORKER).map(x=>"ai_runtime."+x).join(",")+" TO "+login);
 }
}
async function seed(c,roles){
 const w=uuid(),z=uuid(),p=uuid(),pz=uuid();
 const actor=(synthetic=true)=>({id:uuid(),session:uuid(),digest:hash(crypto.randomBytes(32)),synthetic});
 const actors={owner:actor(),admin:actor(),viewer:actor(),foreign:actor(),other:actor(false)};
 const workers={w:uuid(),v:uuid(),x:uuid(),e:uuid()};
 const revoked={...actors.owner,session:uuid(),digest:hash(crypto.randomBytes(32))};
 const expired={...actors.owner,session:uuid(),digest:hash(crypto.randomBytes(32))};
 await c.query("BEGIN");
 try{
  for(const id of [w,z]){
   await c.query("INSERT INTO public.workspaces(id,name,slug) VALUES($1,'AIO13B synthetic',$2)",[id,"aio13b-"+id]);
   await c.query("INSERT INTO public.ai_job_queues VALUES($1)",[id]);
   await c.query("INSERT INTO public.ai_meter_accounts VALUES($1)",[id]);
  }
  for(const a of Object.values(actors))await c.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,'AIO13B synthetic',clock_timestamp())",[a.id,a.id+(a.synthetic?"@aio13b.invalid":"@nonqualifying.invalid")]);
  for(const [wid,a,role] of [[w,actors.owner,"owner"],[w,actors.admin,"admin"],[w,actors.viewer,"viewer"],[z,actors.foreign,"owner"],[w,actors.other,"admin"]])
   await c.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,$3,'active')",[wid,a.id,role]);
  for(const a of [...Object.values(actors),revoked,expired])await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,created_at,expires_at,revoked_at) VALUES($1,$2,$3,clock_timestamp()-interval '3 hours',clock_timestamp()+$4::interval,CASE WHEN $5::boolean THEN clock_timestamp() ELSE NULL END)",[a.session,a.id,a.digest,a===expired?"-1 hour":"2 hours",a===revoked]);
  for(const [k,id] of Object.entries(workers))await c.query("INSERT INTO public.ai_job_workers(workspace_id,worker_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[k==="x"?z:w,id]);
  for(const [wid,period] of [[w,p],[z,pz]])await c.query("INSERT INTO public.ai_meter_periods(workspace_id,period_id,currency,starts_at,ends_at,limit_microunits) VALUES($1,$2,'USD',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour',1000)",[wid,period]);
  for(const [k,kind] of Object.entries(roleSpecs)){
   await c.query("INSERT INTO ai_runtime.bindings(role_oid,role_name,workspace_id,kind,worker_id,created_at,expires_at) SELECT oid,rolname,$2,$3,$4,clock_timestamp()-interval '2 hours',clock_timestamp()+$5::interval FROM pg_roles WHERE rolname=$1",
    [roles[k],["b","x"].includes(k)?z:w,kind,workers[k]??null,k==="e"?"-1 hour":"1 hour"]);
  }
  await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");
  return {w,z,p,pz,actors,workers,revoked,expired};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function checkCatalog(c,roles){
 const roleList=Object.values(roles);
 const roleRows=await q(c,"SELECT oid::text oid,rolname,rolcanlogin,rolinherit,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname",[roleList]);
 assert.equal(roleRows.length,roleList.length);
 for(const r of roleRows)assert(r.rolcanlogin===(r.rolname!==roles.d)&&!r.rolinherit&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolreplication&&!r.rolbypassrls);
 assert.equal(Number((await one(c,"SELECT count(*) n FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname=ANY($1::text[])",[roleList])).n),0);
 const routines=await q(c,"SELECT p.proname,p.prosecdef,p.proconfig,pg_get_userbyid(p.proowner) owner,EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) public_execute FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ai_runtime'");
 assert.equal(routines.length,11);
 const wrappers=names.map(n=>n.split("(")[0]);
 for(const f of routines){assert(!f.public_execute&&f.proconfig?.includes("search_path=pg_catalog, pg_temp"));assert.equal(f.prosecdef,wrappers.includes(f.proname));assert.equal(f.owner,f.prosecdef?roles.d:"opossum_dev_user");}
 const rls=await q(c,"SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname='public' AND c.relname=ANY($1::text[])) OR (n.nspname='ai_runtime' AND c.relname='bindings')",
  [["ai_job_queues","ai_job_workers","ai_jobs","ai_job_events","ai_meter_accounts","ai_meter_periods","ai_meter_rates","ai_meter_requests","ai_meter_attempts","ai_meter_events"]]);
 assert.equal(rls.length,11);assert(rls.every(r=>r.relrowsecurity&&r.relforcerowsecurity));
 assert.equal(Number((await one(c,"SELECT count(*) n FROM pg_policies WHERE schemaname='public' AND policyname='runtime_executor_scope'")).n),7);
 assert.equal(Number((await one(c,"SELECT count(*) n FROM pg_policies WHERE schemaname='public' AND policyname='owner_rehearsal' AND (tablename LIKE 'ai_job_%' OR tablename LIKE 'ai_meter_%')")).n),10);
 for(const [k,kind] of Object.entries(roleSpecs)){
  const login=roles[k];
  for(const sql of ["SELECT has_schema_privilege($1,'public','USAGE') result","SELECT has_schema_privilege($1,'ai_runtime','CREATE') result","SELECT has_database_privilege($1,current_database(),'TEMP') result","SELECT has_table_privilege($1,'ai_runtime.bindings','SELECT') result","SELECT has_table_privilege($1,'public.ai_jobs','SELECT') result","SELECT has_any_column_privilege($1,'public.user_sessions','SELECT') result","SELECT has_any_column_privilege($1,'public.ai_jobs','UPDATE') result","SELECT has_function_privilege($1,'public.ai_job_enqueue(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz)','EXECUTE') result",
   "SELECT has_function_privilege($1,'ai_runtime.require_binding(text)','EXECUTE') result"]){assert.equal(await value(c,sql,[login]),false);}
  assert.equal(await value(c,"SELECT has_schema_privilege($1,'ai_runtime','USAGE') result",[login]),true);
  assert.equal(await value(c,"SELECT has_database_privilege($1,current_database(),'CONNECT') result",[login]),true);
  for(const sig of names)assert.equal(await value(c,"SELECT has_function_privilege($1,$2,'EXECUTE') result",[login,"ai_runtime."+sig]),(kind==="application"?APP:WORKER).includes(sig));
  const other=await q(c,"SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname NOT IN ('ai_runtime','information_schema') AND has_schema_privilege($1,oid,'USAGE')",[login]);
  assert.deepEqual(other,[]);
 }
 // Executor may lock the restricted columns but cannot mutate meter attempts or events.
 for(const table of ["ai_meter_attempts","ai_meter_periods","ai_meter_rates","ai_meter_requests","ai_meter_events"])
  for(const privilege of ["INSERT","UPDATE","DELETE","TRUNCATE"]){
   assert.equal(await value(c,"SELECT has_table_privilege($1,$2,$3) result",[roles.d,"public."+table,privilege]),false);
   if(["INSERT","UPDATE"].includes(privilege))assert.equal(await value(c,"SELECT has_any_column_privilege($1,$2,$3) result",[roles.d,"public."+table,privilege]),false);
  }
 assert(!await value(c,"SELECT has_schema_privilege($1,'ai_runtime','CREATE') result",[roles.d]));
 return roleRows;
}
async function deny(c,sql,args=[],code="42501"){await assert.rejects(c.query(sql,args),e=>e.code===code);}
const enqueueSql="SELECT ai_runtime.app_enqueue($1,$2,$3,$4,$5,$6,$7) result";
const cancelSql="SELECT ai_runtime.app_cancel($1,$2,$3,$4,$5,$6) result";
const reportSql="SELECT ai_runtime.app_meter_report($1,$2,$3,$4) result";
const claimSql="SELECT ai_runtime.worker_claim() result";
const advanceSql="SELECT ai_runtime.worker_advance($1,$2,$3,$4) result";
const maintainSql="SELECT ai_runtime.worker_maintain() result";
const credentials=(w,a)=>[w,a.session,a.digest];
async function schedule(c){
 const r=await one(c,"SELECT (clock_timestamp()+interval '3 seconds')::text start,(clock_timestamp()+interval '2 minutes')::text finish");
 return [r.start,r.finish];
}
async function exercise(c,logins,f,roles,check,{concurrent=true,lockClient}={}){
 const {a,b,w,v,x,e}=logins,{actors,workers}=f;
 const auth=credentials(f.w,actors.owner),foreign=credentials(f.z,actors.foreign);
 const next=async()=>[uuid(),"success",...await schedule(c)];
 const report=(client,credentials,period)=>value(client,reportSql,[...credentials,period]);
 await check("Application and worker logins cannot read or write raw job, meter, session, domain or binding tables",async()=>{
  for(const client of [a,w]){
   for(const t of ["public.ai_jobs","public.ai_meter_attempts","public.user_sessions","public.workspaces","ai_runtime.bindings"])await deny(client,"SELECT * FROM "+t);
   await deny(client,"UPDATE public.ai_jobs SET status='completed'");await deny(client,"INSERT INTO ai_runtime.bindings(role_oid) VALUES(1)");
   await deny(client,"CREATE TABLE ai_runtime.escalation_probe(id integer)");await deny(client,"CREATE TEMP TABLE escalation_probe(id integer)");
  }
 });
 await check("Login roles cannot assume executor, owner or another login, nor call private authorization helpers",async()=>{
  for(const client of [a,w]){
   for(const name of [roles.d,"opossum_dev_user",roles.b,roles.x])await deny(client,'SET ROLE "'+name+'"');
   await deny(client,"SELECT ai_runtime.require_binding('application')");
   await deny(client,"SELECT public.ai_job_actor($1,$2,$3,false)",[f.w,actors.owner.id,actors.owner.session]);
  }
 });
 await check("Runtime function privilege matrix denies worker app actions and app worker actions",async()=>{
  await deny(a,claimSql);await deny(a,advanceSql,[uuid(),uuid(),1,"start"]);await deny(w,enqueueSql,[...auth,...await next()]);await deny(w,reportSql,[...auth,f.p]);await deny(w,cancelSql,[...auth,uuid(),1,"cancel"]);
 });
 await check("Application aggregate metering report is scoped and has zero holds and no provider execution",async()=>{
  const summary=await report(a,auth,f.p);
  assert.deepEqual(summary,{currency:"USD",limitMicrounits:"1000",heldMicrounits:"0",settledMicrounits:"0",availableMicrounits:"1000",overageMicrounits:"0",blocked:false,attemptCount:"0",unresolvedCount:"0"});
  assert.deepEqual(await report(b,foreign,f.pz),summary);
  await deny(a,reportSql,[...auth,f.pz]);await deny(b,reportSql,[...auth,f.p]);await deny(a,reportSql,[...foreign,f.pz]);
 });
 await check("Digest, session, selected workspace, owner/admin, fixture markers and active membership are revalidated",async()=>{
  for(const args of [credentials(f.w,actors.viewer),credentials(f.w,actors.other),credentials(f.w,f.expired),credentials(f.w,f.revoked),
    [f.w,actors.owner.session,"0".repeat(64)],[f.w,uuid(),actors.owner.digest],[f.w,actors.foreign.session,actors.foreign.digest],foreign])
    await deny(a,reportSql,[...args,f.p]);
  assert.equal((await report(a,credentials(f.w,actors.admin),f.p)).limitMicrounits,"1000");
  await c.query("UPDATE public.workspace_members SET status='suspended' WHERE workspace_id=$1 AND user_id=$2",[f.w,actors.owner.id]);
  try{await deny(a,reportSql,[...auth,f.p]);}finally{await c.query("UPDATE public.workspace_members SET status='active' WHERE workspace_id=$1 AND user_id=$2",[f.w,actors.owner.id]);}
 });
 await check("Session and binding revocation serialize with authorized transaction row locks",async()=>{
  if(!lockClient)return;
  await a.query("BEGIN");
  try{
   await report(a,auth,f.p);
   for(const [sql,params] of [["UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[actors.owner.session]],["UPDATE ai_runtime.bindings SET revoked_at=clock_timestamp() WHERE role_name=$1",[roles.a]]]){
    await lockClient.query("BEGIN");try{await lockClient.query("SET LOCAL lock_timeout='250ms'");await deny(lockClient,sql,params,"55P03");}finally{await lockClient.query("ROLLBACK");}
   }
  }finally{await a.query("ROLLBACK");}
 });
 let args1,args2,args3,bargs;
 await check("Application can enqueue fixed synthetic jobs idempotently and cannot enqueue another tenant",async()=>{
  args1=await next();args2=await next();args3=await next();bargs=await next();
  const first=await value(a,enqueueSql,[...auth,...args1]);
  assert.deepEqual(first,{jobId:args1[0],status:"queued",revision:"1"});
  assert.deepEqual(await value(a,enqueueSql,[...auth,...args1]),first);
  await value(a,enqueueSql,[...auth,...args2]);await value(a,enqueueSql,[...auth,...args3]);await value(b,enqueueSql,[...foreign,...bargs]);
  await deny(a,enqueueSql,[...foreign,...await next()]);await deny(b,enqueueSql,[...auth,...await next()]);
 });
 await check("Application cancellation is constrained and independent settlement/reconciliation is not exposed",async()=>{
  await deny(a,cancelSql,[...credentials(f.w,actors.admin),args3[0],1,"cancel"]);
  await deny(a,cancelSql,[...auth,args3[0],1,"confirm_completed"]);
  await deny(a,cancelSql,[...auth,args3[0],2,"cancel"]);
  assert.deepEqual(await value(a,cancelSql,[...auth,args3[0],1,"cancel"]),{jobId:args3[0],status:"cancelled",revision:"2"});
 });
 let first,second,third;
 await check("Two worker logins claim distinct jobs; the foreign worker receives only its workspace",async()=>{
  const delay=Math.max(0,...[args1,args2,bargs].map(x=>Date.parse(x[2])-Date.now()))+400;
  await new Promise(r=>setTimeout(r,delay));
  if(concurrent)[first,second,third]=await Promise.all([value(w,claimSql),value(v,claimSql),value(x,claimSql)]);
  else {first=await value(w,claimSql);second=await value(v,claimSql);third=await value(x,claimSql);}
  assert(first&&second&&third&&first.status==="leased"&&second.status==="leased"&&third.status==="leased");
  assert.deepEqual([first.jobId,second.jobId].sort(),[args1[0],args2[0]].sort());assert.equal(third.jobId,bargs[0]);assert.equal(first.fence,1);assert.equal(second.fence,1);assert.equal(third.fence,1);
 });
 await check("Wrong worker, foreign job, incorrect fence and lease are rejected",async()=>{
  await deny(v,advanceSql,[first.jobId,first.leaseId,first.fence,"start"]);await deny(x,advanceSql,[first.jobId,first.leaseId,first.fence,"start"]);
  await deny(w,advanceSql,[first.jobId,first.leaseId,first.fence+1,"start"]);await deny(w,advanceSql,[first.jobId,uuid(),first.fence,"start"]);
 });
 await check("Scoped workers start and finish only their leased synthetic fixture",async()=>{
  for(const [client,j] of [[w,first],[v,second],[x,third]]){
   const started=await value(client,advanceSql,[j.jobId,j.leaseId,j.fence,"start"]);assert.equal(started.status,"running");
   const completed=await value(client,advanceSql,[j.jobId,j.leaseId,j.fence,"run_fixture"]);assert.equal(completed.status,"completed");assert.equal(completed.leaseId,null);
  }
  assert.equal(await value(w,claimSql),null);assert.equal(await value(w,maintainSql),0);
 });
 await check("Immutable history records exact completed and cancelled revisions; no metering mutation",async()=>{
  const jobs=await q(c,"SELECT job_id::text job,status,revision::text revision FROM public.ai_jobs ORDER BY job_id");assert.equal(jobs.length,4);
  for(const j of jobs)assert(j.job===args3[0]?j.status==="cancelled"&&j.revision==="2":j.status==="completed"&&j.revision==="4");
  const events=await q(c,"SELECT job_id::text job,count(*)::int n FROM public.ai_job_events GROUP BY job_id ORDER BY job_id");assert.equal(events.length,4);
  for(const j of events)assert.equal(j.n,j.job===args3[0]?2:4);
  assert.equal(Number((await one(c,"SELECT count(*) n FROM public.ai_meter_attempts")).n),0);
  await deny(a,"DELETE FROM public.ai_job_events");
 });
 await check("Expired and revoked worker bindings, and revoked worker registration, fail closed",async()=>{
  await deny(e,claimSql);
  await c.query("UPDATE ai_runtime.bindings SET revoked_at=clock_timestamp() WHERE role_name=$1",[roles.v]);await deny(v,claimSql);await deny(v,maintainSql);
  await c.query("UPDATE public.ai_job_workers SET revoked_at=clock_timestamp() WHERE workspace_id=$1 AND worker_id=$2",[f.w,workers.w]);await deny(w,claimSql);
 });
 await check("Revoked app login binding and session are rejected; bindings cannot be revived or reassigned",async()=>{
  await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[actors.owner.session]);await deny(a,reportSql,[...auth,f.p]);
  await c.query("UPDATE ai_runtime.bindings SET revoked_at=clock_timestamp() WHERE role_name=$1",[roles.a]);await deny(a,reportSql,[...credentials(f.w,actors.admin),f.p]);
  await deny(c,"UPDATE ai_runtime.bindings SET revoked_at=NULL WHERE role_name=$1",[roles.a],"23514");await deny(c,"UPDATE ai_runtime.bindings SET workspace_id=$1 WHERE role_name=$2",[f.w,roles.b],"23514");
  await deny(c,"DELETE FROM ai_runtime.bindings WHERE role_name=$1",[roles.a],"23514");
  assert.equal((await report(b,foreign,f.pz)).availableMicrounits,"1000");
 });
}
// PostgreSQL accepts an already-derived SCRAM verifier in CREATE ROLE. Plain
// temporary credentials remain only in this process/connection config, not SQL.
function verifier(password){
 const salt=crypto.randomBytes(16),salted=crypto.pbkdf2Sync(password,salt,4096,32,"sha256");
 const client=crypto.createHmac("sha256",salted).update("Client Key").digest();
 const stored=crypto.createHash("sha256").update(client).digest("base64");
 const server=crypto.createHmac("sha256",salted).update("Server Key").digest("base64");
 salted.fill(0);client.fill(0);
 return "SCRAM-SHA-256$4096:"+salt.toString("base64")+"$"+stored+":"+server;
}
module.exports={verifier,CANDIDATE,APP,WORKER,names,rolePattern,roleId,dbPattern,roleSpecs,renderCandidate,grantLogins,seed,checkCatalog,exercise};
