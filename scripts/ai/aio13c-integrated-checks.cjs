"use strict";
const assert=require("node:assert/strict"),crypto=require("node:crypto");
const {APP,WORKER,roleSpecs,roleId,seed}=require("./aio13b-runtime-checks.cjs");
const CANDIDATE090="database/migration-candidates/090_ai_durable_approval_execution_accounting.sql";
const APP090=["app_propose(uuid,uuid,text,uuid,uuid,text)","app_decide(uuid,uuid,text,uuid,text)","app_execution_status(uuid,uuid,text,uuid)","app_revoke_execution(uuid,uuid,text,uuid)","app_reconcile_execution(uuid,uuid,text,uuid,text)","app_meter_report(uuid,uuid,text,uuid)"];
const WORKER090=["worker_integrated_claim()","worker_integrated_begin(uuid,uuid,integer)","worker_integrated_finish(uuid,uuid,integer)","worker_integrated_recover()"];
const TABLES=["execution_proposals","execution_decisions","execution_revocations","execution_resolutions"];
const uuid=()=>crypto.randomUUID();
const q=async(c,s,p=[]) => (await c.query(s,p)).rows;
const one=async(c,s,p=[])=>{const rows=await q(c,s,p);assert.equal(rows.length,1);return rows[0];};
const val=async(c,s,p=[]) => (await one(c,s,p)).result;
const deny=(c,s,p=[],code="42501")=>assert.rejects(c.query(s,p),e=>e.code===code);
const call=(c,name,args=[])=>val(c,"SELECT ai_runtime."+name+"("+args.map((_,i)=>"$"+(i+1)).join(",")+") result",args);
const reject=(c,name,args=[],code="42501")=>deny(c,"SELECT ai_runtime."+name+"("+args.map((_,i)=>"$"+(i+1)).join(",")+")",args,code);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function grant090Logins(c,roles){
 for(const [k,kind] of Object.entries(roleSpecs)){
  const login=roleId(roles[k]);
  await c.query("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ai_runtime FROM "+login);
  await c.query("GRANT EXECUTE ON FUNCTION "+(kind==="application"?APP090:WORKER090).map(s=>"ai_runtime."+s).join(",")+" TO "+login);
 }
}
async function checkCatalog090(c,roles){
 const routines=await q(c,"SELECT p.proname,p.prosecdef,p.proconfig,pg_get_userbyid(p.proowner) owner,EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public_execute FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ai_runtime'");
 assert.equal(routines.length,26);
 const allowed=[...APP090,...WORKER090];
 for(const r of routines){assert(!r.public_execute);if(allowed.some(s=>s.startsWith(r.proname+"(")))assert(r.prosecdef&&r.owner===roles.d&&r.proconfig.includes("search_path=pg_catalog, pg_temp"));}
 for(const t of TABLES){
  const r=await one(c,"SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=$1::regclass",["ai_runtime."+t]);assert(r.relrowsecurity&&r.relforcerowsecurity);
  for(const pr of ["UPDATE","DELETE","TRUNCATE"])assert(!await val(c,"SELECT has_table_privilege($1,$2,$3) result",[roles.d,"ai_runtime."+t,pr]));
 }
 for(const [k,kind] of Object.entries(roleSpecs)){
  const r=roles[k];const permitted=kind==="application"?APP090:WORKER090;
  for(const sig of new Set([...APP,...WORKER,...allowed]))assert.equal(await val(c,"SELECT has_function_privilege($1,$2,'EXECUTE') result",[r,"ai_runtime."+sig]),permitted.includes(sig),r+" "+sig);
  assert(!await val(c,"SELECT has_schema_privilege($1,'public','USAGE') OR has_schema_privilege($1,'ai_runtime','CREATE') OR has_database_privilege($1,current_database(),'TEMP') result",[r]));
  for(const t of [...TABLES.map(t=>"ai_runtime."+t),"ai_runtime.bindings","public.ai_jobs","public.ai_meter_attempts","public.user_sessions"])
   for(const p of ["SELECT","INSERT","UPDATE","DELETE","TRUNCATE"])assert(!await val(c,"SELECT has_table_privilege($1,$2,$3) result",[r,t,p]));
  for(const rfn of routines.filter(x=>!allowed.some(s=>s.startsWith(x.proname+"(")))){
   const rset=await q(c,"SELECT has_function_privilege($1,p.oid,'EXECUTE') ok FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ai_runtime' AND p.proname=$2",[r,rfn.proname]);assert(rset.every(x=>!x.ok));
  }
 }
 for(const t of ["ai_meter_rates","ai_meter_periods"])for(const p of ["INSERT","UPDATE","DELETE","TRUNCATE"])assert(!await val(c,"SELECT has_table_privilege($1,$2,$3) result",[roles.d,"public."+t,p]));
}
async function seed090(c,roles){
 const f=await seed(c,roles);
 for(const [key,w,role] of [["reviewer",f.w,"owner"],["foreignProposer",f.z,"admin"]]){
  const a={id:uuid(),session:uuid(),digest:crypto.randomBytes(32).toString("hex")};f.actors[key]=a;
  await c.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,'AIO13C synthetic',clock_timestamp())",[a.id,a.id+"@aio13b.invalid"]);
  await c.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,$3,'active')",[w,a.id,role]);
  await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES($1,$2,$3,clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour')",[a.session,a.id,a.digest]);
 }
 for(const w of [f.w,f.z])await c.query("INSERT INTO public.ai_meter_rates(workspace_id,registry_version,provider_id,model_id,price_version,currency,input_rate,output_rate) VALUES($1,'aio13c-synthetic-v1','synthetic-fixture','synthetic-v1','aio13c-fixed-v1','USD',7000000,11000000)",[w]);
 return f;
}
async function exercise090(c,l,f,roles,check,{concurrent=true,lockClient,restartWorker}={}){
 const {a,b,v,x,e}=l;let w=l.w;
 const auth=(wid,actor)=>[wid,actor.session,actor.digest];
 const admin=auth(f.w,f.actors.admin),owner=auth(f.w,f.actors.owner),reviewer=auth(f.w,f.actors.reviewer),foreign=auth(f.z,f.actors.foreign);
 const propose=(id,fixture="success")=>call(a,"app_propose",[...admin,id,f.p,fixture]);
 const decide=(id,d="approve")=>call(a,"app_decide",[...owner,id,d]);
 const status=id=>call(a,"app_execution_status",[...admin,id]);
 const report=()=>call(a,"app_meter_report",[...admin,f.p]);
 const approve=async(fixture="success")=>{const id=uuid();await propose(id,fixture);await decide(id);return id;};
 const args=t=>[t.executionId,t.leaseId,t.fence];
 const claim=client=>call(client,"worker_integrated_claim");
 const begin=(client,t)=>call(client,"worker_integrated_begin",args(t));
 const finish=(client,t)=>call(client,"worker_integrated_finish",args(t));
 const revoke=id=>call(a,"app_revoke_execution",[...owner,id]);
 const resolve=(id,outcome)=>call(a,"app_reconcile_execution",[...reviewer,id,outcome]);
 const pair=(p,j,m,h,s)=>{assert.equal(p.jobStatus,j);assert.equal(p.meterStatus,m);assert.equal(p.heldMicrounits,h===null?null:String(h));assert.equal(p.settledMicrounits,s===null?null:String(s));assert.equal(p.liveDispatchAllowed,false);};
 let good,bad,crash;
 await check("Legacy direct execution and raw table bypass denied to actual login roles",async()=>{
  await reject(w,"worker_claim");await reject(w,"worker_maintain");await reject(a,"app_enqueue",[...admin,uuid(),"success",new Date().toISOString(),new Date(Date.now()+60000).toISOString()]);
  await reject(a,"worker_integrated_claim");await reject(w,"app_propose",[...admin,uuid(),f.p,"success"]);await reject(e,"worker_integrated_claim");
  for(const client of [a,w])for(const t of ["ai_runtime.execution_proposals","ai_runtime.execution_decisions","public.ai_meter_attempts","public.ai_jobs"])await deny(client,"SELECT * FROM "+t);
 });
 await check("Proposal identity is immutable, scoped, replay-safe and makes no reservation",async()=>{
  good=uuid();const p=await propose(good);pair(p,null,null,null,null);assert.equal(p.decision,"pending");assert.equal(p.modelId,"synthetic-v1");assert.deepEqual(await propose(good),p);
  await reject(a,"app_propose",[...admin,good,f.p,"ambiguous"],"23505");
  await reject(a,"app_propose",[...admin,uuid(),f.p,"real-provider"]);await reject(a,"app_propose",[...admin,uuid(),f.pz,"success"]);
  await reject(a,"app_propose",[...auth(f.w,f.actors.viewer),uuid(),f.p,"success"]);
  await reject(a,"app_propose",[f.w,f.actors.admin.session,"0".repeat(64),uuid(),f.p,"success"]);
  await reject(b,"app_execution_status",[...foreign,good]);await reject(a,"app_execution_status",[...foreign,good]);
  assert.equal((await report()).attemptCount,"0");
 });
 await check("Independent owner only, denial durable and no charge",async()=>{
  await reject(a,"app_decide",[...admin,good,"approve"]);
  const self=uuid();await call(a,"app_propose",[...owner,self,f.p,"success"]);await reject(a,"app_decide",[...owner,self,"approve"]);
  const id=uuid();await propose(id);const d=await decide(id,"deny");assert.equal(d.decision,"deny");pair(d,null,null,null,null);
  assert.deepEqual(await decide(id,"deny"),d);await reject(a,"app_decide",[...owner,id,"approve"],"23505");assert.equal((await report()).attemptCount,"0");
 });
 await check("Approval and reservation roll back atomically under transaction abort",async()=>{
  const id=uuid();await a.query("BEGIN");try{await propose(id);pair(await decide(id),"queued","reserved",125,0);}finally{await a.query("ROLLBACK");}
  await reject(a,"app_execution_status",[...admin,id]);assert.equal((await report()).attemptCount,"0");
 });
 await check("Approver session row lock serializes concurrent revocation",async()=>{
  if(!lockClient)return;
  const id=uuid();await a.query("BEGIN");try{await propose(id);await decide(id);await lockClient.query("BEGIN");try{
   await lockClient.query("SET LOCAL lock_timeout='250ms'");await deny(lockClient,"UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[f.actors.owner.session],"55P03");
  }finally{await lockClient.query("ROLLBACK");}}finally{await a.query("ROLLBACK");}
  await reject(a,"app_execution_status",[...admin,id]);
 });
 await check("Approval binds exactly one job, request, attempt and price snapshot; replay reserves nothing extra",async()=>{
  const p=await decide(good);pair(p,"queued","reserved",125,0);assert.deepEqual(await decide(good),p);
  bad=await approve("ambiguous");assert.equal((await report()).heldMicrounits,"250");
  const rows=await q(c,"SELECT p.fingerprint=d.fingerprint AND p.fingerprint=r.request_fingerprint AND p.request_id=r.request_id AND p.run_id=r.run_id AND a.attempt_id=p.attempt_id AND a.price_version=p.price_version AND d.approver_id<>p.creator_id ok FROM ai_runtime.execution_proposals p JOIN ai_runtime.execution_decisions d USING(workspace_id,execution_id) JOIN public.ai_meter_requests r ON r.workspace_id=p.workspace_id AND r.request_id=p.request_id JOIN public.ai_meter_attempts a ON a.workspace_id=p.workspace_id AND a.attempt_id=p.attempt_id");
  assert.equal(rows.length,2);assert(rows.every(r=>r.ok));
 });
 await check("Independent tenant worker cannot claim another workspace; concurrent same-tenant workers claim distinct leases",async()=>{
  await sleep(1300);assert.equal(await claim(x),null);
  const tickets=concurrent?await Promise.all([claim(w),claim(v)]):[await claim(w),await claim(v)];
  assert.deepEqual(tickets.map(t=>t.executionId).sort(),[good,bad].sort());
  for(let i=0;i<2;i++){
   const t=tickets[i],client=[w,v][i],other=[v,w][i];
   await reject(other,"worker_integrated_begin",args(t));await reject(client,"worker_integrated_begin",[t.executionId,t.leaseId,t.fence+1]);await reject(client,"worker_integrated_finish",args(t));
   if(t.executionId===good){
    await client.query("BEGIN");try{pair(await begin(client,t),"running","inflight",125,0);pair(await finish(client,t),"completed","settled",0,50);}finally{await client.query("ROLLBACK");}
    pair(await status(good),"leased","reserved",125,0);
   }
   pair(await begin(client,t),"running","inflight",125,0);await reject(client,"worker_integrated_begin",args(t));
   if(t.executionId===good)pair(await finish(client,t),"completed","settled",0,50);
   else pair(await finish(client,t),"reconciliation_required","reconciliation_required",125,0);
   await reject(client,"worker_integrated_finish",args(t));
  }
  assert.equal((await report()).settledMicrounits,"50");assert.equal((await report()).heldMicrounits,"125");
 });
 await check("Unknown fixture cannot retry, and only independent third owner can resolve",async()=>{
  assert.equal(await claim(w),null);await reject(a,"app_reconcile_execution",[...owner,bad,"confirmed_no_charge"]);await reject(a,"app_reconcile_execution",[...admin,bad,"confirmed_no_charge"]);
  const p=await resolve(bad,"confirmed_no_charge");pair(p,"failed","released",0,0);
  assert.deepEqual(await resolve(bad,"confirmed_no_charge"),p);await reject(a,"app_reconcile_execution",[...reviewer,bad,"reported_completed"],"23505");
 });
 await check("Revocation before begin releases hold without dispatch; exact revocation replays",async()=>{
  const id=await approve();const p=await revoke(id);pair(p,"cancelled","released",0,0);assert.equal(p.revoked,true);assert.deepEqual(await revoke(id),p);
 });
 await check("Revocation after begin preserves uncertain charge, then third owner settles fixed observation",async()=>{
  const id=await approve();await sleep(1300);const t=await claim(w);assert.equal(t.executionId,id);await begin(w,t);
  pair(await revoke(id),"reconciliation_required","reconciliation_required",125,0);await reject(w,"worker_integrated_finish",args(t));
  pair(await resolve(id,"reported_completed"),"completed","settled",0,50);
 });
 await check("Loss of approver membership before dispatch invalidates approval and releases hold",async()=>{
  const id=await approve();await c.query("UPDATE public.workspace_members SET role='admin' WHERE workspace_id=$1 AND user_id=$2",[f.w,f.actors.owner.id]);
  try{await sleep(1300);await call(w,"worker_integrated_recover");pair(await status(id),"cancelled","released",0,0);assert.equal(await claim(w),null);}
  finally{await c.query("UPDATE public.workspace_members SET role='owner' WHERE workspace_id=$1 AND user_id=$2",[f.w,f.actors.owner.id]);}
 });
 await check("Lost running lease recovered by different worker without re-execution or releasing uncertain hold",async()=>{
  crash=await approve();await sleep(1300);const t=await claim(w);assert.equal(t.executionId,crash);await begin(w,t);
  if(restartWorker)w=await restartWorker();
  await sleep(10500);await call(v,"worker_integrated_recover");pair(await status(crash),"reconciliation_required","reconciliation_required",125,0);
  await reject(w,"worker_integrated_finish",args(t));assert.equal(await claim(v),null);
  pair(await resolve(crash,"confirmed_no_charge"),"failed","released",0,0);
 });
 await check("Budget exhaustion rolls back decision, job and meter creation; accepted reservations can be revoked",async()=>{
  const ids=[];for(let i=0;i<7;i++)ids.push(await approve());
  assert.equal((await report()).heldMicrounits,"875");
  const blocked=uuid();await propose(blocked);await reject(a,"app_decide",[...owner,blocked,"approve"],"23514");pair(await status(blocked),null,null,null,null);assert.equal((await status(blocked)).decision,"pending");
  for(const id of ids)pair(await revoke(id),"cancelled","released",0,0);
 });
 await check("Other tenant operates independently without cross-tenant reads or accounting",async()=>{
  const id=uuid();await call(b,"app_propose",[...auth(f.z,f.actors.foreignProposer),id,f.pz,"success"]);await call(b,"app_decide",[...foreign,id,"approve"]);
  await sleep(1300);assert.equal(await claim(w),null);const t=await claim(x);assert.equal(t.executionId,id);await begin(x,t);pair(await finish(x,t),"completed","settled",0,50);
  await reject(a,"app_execution_status",[...admin,id]);assert.equal((await report()).settledMicrounits,"100");
 });
 await check("All approved executions retain paired immutable evidence; exact final totals and zero unresolved holds",async()=>{
  const totals=await report();assert.equal(totals.heldMicrounits,"0");assert.equal(totals.settledMicrounits,"100");assert.equal(totals.unresolvedCount,"0");assert.equal(totals.availableMicrounits,"900");
  const other=await call(b,"app_meter_report",[...foreign,f.pz]);assert.equal(other.heldMicrounits,"0");assert.equal(other.settledMicrounits,"50");
  const rows=await q(c,"SELECT j.status js,a.status ms,j.revision::int jr,a.revision::int ar,(SELECT count(*)::int FROM public.ai_job_events e WHERE e.workspace_id=j.workspace_id AND e.job_id=j.job_id) jc,(SELECT count(*)::int FROM public.ai_meter_events e WHERE e.workspace_id=a.workspace_id AND e.attempt_id=a.attempt_id) ac FROM ai_runtime.execution_proposals p JOIN ai_runtime.execution_decisions d USING(workspace_id,execution_id) JOIN public.ai_jobs j ON j.workspace_id=p.workspace_id AND j.job_id=p.execution_id JOIN public.ai_meter_attempts a ON a.workspace_id=p.workspace_id AND a.attempt_id=p.attempt_id WHERE d.decision='approve'");
  assert.equal(rows.length,14);for(const r of rows){assert(r.jr===r.jc&&r.ar===r.ac);assert((r.js==="completed"&&r.ms==="settled")||(["cancelled","failed"].includes(r.js)&&r.ms==="released"));}
  await deny(c,"UPDATE ai_runtime.execution_proposals SET fixture='ambiguous' WHERE execution_id=$1",[good],"23514");
 });
}
module.exports={CANDIDATE090,APP090,WORKER090,TABLES,grant090Logins,checkCatalog090,seed090,exercise090};
