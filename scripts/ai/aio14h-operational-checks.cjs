"use strict";
const assert=require("node:assert/strict"),crypto=require("node:crypto");
const uuid=()=>crypto.randomUUID();
const rolePattern=/^opossum_aio14h_[a-f0-9]{12}_[dawbx]$/;
const dbPattern=/^opossum_aio14h_db_[a-f0-9]{12}$/;
const app=["propose(uuid,uuid,text,uuid)","decide(uuid,uuid,text,uuid,boolean)"];
const worker=["begin_probe()","dispatch_permit(uuid,uuid)","finish_probe(uuid,uuid,boolean,integer,integer)","recover_probe()"];
const safeRole=n=>{assert(rolePattern.test(n));return '"'+n+'"';};
function render(sql,db,role){
 assert(dbPattern.test(db));assert(rolePattern.test(role)&&role.endsWith("_d"));
 const out=sql.replaceAll("@DATABASE@",db).replaceAll("@EXECUTOR@",role);
 assert(!out.includes("@DATABASE@")&&!out.includes("@EXECUTOR@"));return out;
}
async function one(c,sql,args=[]){const r=await c.query(sql,args);assert.equal(r.rows.length,1);return r.rows[0];}
async function call(c,signature,args=[]){
 assert([...app,...worker].some(n=>n.split("(")[0]===signature));
 return (await one(c,"SELECT ai_operational."+signature+"("+args.map((_,i)=>"$"+(i+1)).join(",")+") result",args)).result;
}
async function grant(c,roles){
 for(const k of ["a","w","b","x"]){
  await c.query("GRANT USAGE ON SCHEMA ai_operational TO "+safeRole(roles[k]));
  await c.query("GRANT EXECUTE ON FUNCTION "+(["a","b"].includes(k)?app:worker).map(x=>"ai_operational."+x).join(",")+" TO "+safeRole(roles[k]));
 }
}
async function catalog(c,roles){
 const names=Object.values(roles);
 const r=(await c.query("SELECT rolname,rolcanlogin,rolinherit,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=ANY($1::text[])",[names])).rows;
 assert.equal(r.length,5);
 for(const x of r)assert(x.rolcanlogin===(x.rolname!==roles.d)&&!x.rolinherit&&!x.rolsuper&&!x.rolcreaterole&&!x.rolcreatedb&&!x.rolreplication&&!x.rolbypassrls);
 assert.equal((await one(c,"SELECT count(*)::int n FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname=ANY($1::text[])",[names])).n,0);
 const wrappers=(await c.query("SELECT p.proname,p.prosecdef,pg_get_userbyid(p.proowner) owner,p.proconfig,EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) public_execute FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ai_operational'")).rows;
 assert.equal(wrappers.filter(x=>x.prosecdef).length,6);
 for(const x of wrappers){assert(!x.public_execute&&x.proconfig.includes("search_path=pg_catalog, pg_temp"));if(x.prosecdef)assert.equal(x.owner,roles.d);}
 for(const k of ["a","w","b","x"]){
  const role=roles[k],which=["a","b"].includes(k)?app:worker;
  const actual=(await c.query("SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ai_operational' AND has_function_privilege($1,p.oid,'EXECUTE') ORDER BY 1",[role])).rows.map(x=>x.proname);
  assert.deepEqual(actual,which.map(n=>n.split("(")[0]).sort());
  // Includes inherited PUBLIC privileges, not simply explicit role ACLs.
  const bad=await one(c,`SELECT count(*)::int n FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'
   AND ((t.relkind IN ('r','p','v','m','f') AND (has_table_privilege($1,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege($1,t.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
   OR (t.relkind='S' AND has_sequence_privilege($1,t.oid,'USAGE,SELECT,UPDATE')))`,[role]);
  assert.equal(bad.n,0,"effective data or sequence ACL");
  const sec=await one(c,`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema','ai_operational') AND n.nspname NOT LIKE 'pg_%'
   AND p.prosecdef AND has_schema_privilege($1,n.oid,'USAGE') AND has_function_privilege($1,p.oid,'EXECUTE')`,[role]);
  assert.equal(sec.n,0,"unexpected executable security definer");
  const attrs=await one(c,"SELECT has_database_privilege($1,current_database(),'TEMP') temp,has_schema_privilege($1,'public','CREATE') public_create,has_schema_privilege($1,'ai_operational','CREATE') runtime_create",[role]);
  assert.deepEqual(attrs,{temp:false,public_create:false,runtime_create:false});
 }
}
async function seed(c,roles){
 const f=[];
 for(const [ak,wk] of [["a","w"],["b","x"]]){
  const w=uuid(),period=uuid(),probe=uuid();
  await c.query("INSERT INTO public.workspaces(id,name,slug) VALUES($1,'AIO14H synthetic',$2)",[w,"aio14h-"+w]);
  await c.query("INSERT INTO public.ai_meter_accounts VALUES($1)",[w]);
  await c.query("INSERT INTO public.ai_meter_periods(workspace_id,period_id,currency,starts_at,ends_at,limit_microunits) VALUES($1,$2,'USD',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour',0)",[w,period]);
  await c.query("INSERT INTO public.ai_meter_rates VALUES($1,'aio14-local-v1','ollama','qwen2.5-coder:7b','local-provider-token-charge-zero','USD',0,0)",[w]);
  const actors=[];
  for(const r of ["admin","owner","viewer"]){
   const id=uuid(),session=uuid(),digest=crypto.randomBytes(32).toString("hex");
   await c.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,'AIO14H synthetic',clock_timestamp())",[id,id+"@aio14h.invalid"]);
   await c.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,$3,'active')",[w,id,r]);
   await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES($1,$2,$3,clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour')",[session,id,digest]);
   actors.push({id,auth:[w,session,digest]});
  }
  await c.query("INSERT INTO ai_operational.lanes(workspace_id,period_id,app_role,app_oid,worker_role,worker_oid,expires_at) VALUES($1,$2,$3::text::name,to_regrole($3::text)::oid,$4::text::name,to_regrole($4::text)::oid,clock_timestamp()+interval '10 minutes')",[w,period,roles[ak],roles[wk]]);
  f.push({w,period,probe,admin:actors[0],owner:actors[1],viewer:actors[2]});
 }
 return f;
}
const deny=(p)=>assert.rejects(p,e=>e.code==="42501");
async function exercise(c,l,f,check,{concurrent=false,runWorker,restartWorker}={}){
 const [a,b]=f;
 await check("Disabled by default and wrong-lane access denied",async()=>{
  await deny(call(l.a,"propose",[...a.admin.auth,a.probe]));
  await deny(call(l.w,"begin_probe"));
  for(const role of [l.a,l.w])await deny(role.query("SELECT * FROM ai_operational.probes"));
  await deny(call(l.a,"begin_probe"));await deny(call(l.w,"propose",[...a.admin.auth,a.probe]));
 });
 await c.query("UPDATE ai_operational.lanes SET enabled=true WHERE workspace_id=ANY($1::uuid[])",[[a.w,b.w]]);
 await check("Current session, workspace and independent owner approval",async()=>{
  await deny(call(l.a,"propose",[...b.admin.auth,b.probe]));
  await deny(call(l.a,"propose",[...a.viewer.auth,a.probe]));
  await deny(call(l.a,"propose",[a.w,a.admin.auth[1],"0".repeat(64),a.probe]));
  assert.equal((await call(l.a,"propose",[...a.admin.auth,a.probe])).state,"proposed");
  assert.equal((await call(l.a,"propose",[...a.admin.auth,a.probe])).state,"proposed");
  await deny(call(l.a,"decide",[...a.admin.auth,a.probe,true]));
  assert.equal(await call(l.w,"begin_probe"),null);
  assert.equal((await call(l.a,"decide",[...a.owner.auth,a.probe,true])).state,"approved");
 });
 await check("One durable claim, one permit, committed accounting",async()=>{
  const tickets=concurrent?await Promise.all([call(l.w,"begin_probe"),call(l.w2,"begin_probe")]):[await call(l.w,"begin_probe"),await call(l.w,"begin_probe")];
  assert.equal(tickets.filter(Boolean).length,1);const t=tickets.find(Boolean);
  await deny(call(l.x,"finish_probe",[t.probeId,t.ticket,true,12,4]));
  if(runWorker)await runWorker(l.w,t);else{
   assert.equal(await call(l.w,"dispatch_permit",[t.probeId,t.ticket]),true);
   assert.equal(await call(l.w,"dispatch_permit",[t.probeId,t.ticket]),false);
   assert.equal((await call(l.w,"finish_probe",[t.probeId,t.ticket,true,12,4])).state,"settled");
  }
  assert.equal(await call(l.w,"begin_probe"),null);
  await deny(call(l.w,"finish_probe",[t.probeId,t.ticket,true,12,4]));
  const r=await one(c,"SELECT status,usage_state,settled_microunits::text cost FROM public.ai_meter_attempts WHERE workspace_id=$1",[a.w]);
  assert.deepEqual(r,{status:"settled",usage_state:"reported",cost:"0"});
  assert.equal((await one(c,"SELECT count(*)::int n FROM public.ai_meter_events WHERE workspace_id=$1",[a.w])).n,3);
 });
 await check("Interrupted committed dispatch becomes reconciliation, never replay",async()=>{
  await call(l.b,"propose",[...b.admin.auth,b.probe]);await call(l.b,"decide",[...b.owner.auth,b.probe,true]);
  const t=await call(l.x,"begin_probe");assert(t);assert.equal(await call(l.x,"dispatch_permit",[t.probeId,t.ticket]),true);
  await c.query("UPDATE ai_operational.lanes SET enabled=false WHERE workspace_id=$1",[b.w]);
  if(restartWorker)l.x=await restartWorker();
  assert.equal(await call(l.x,"recover_probe"),true);assert.equal(await call(l.x,"recover_probe"),false);
  await deny(call(l.x,"begin_probe"));await deny(call(l.x,"finish_probe",[t.probeId,t.ticket,true,1,1]));
  const r=await one(c,"SELECT status,disposition,revision::text revision FROM public.ai_meter_attempts WHERE workspace_id=$1",[b.w]);
  assert.deepEqual(r,{status:"reconciliation_required",disposition:"ambiguous",revision:"3"});
 });
}
module.exports={rolePattern,dbPattern,safeRole,render,grant,catalog,seed,exercise,call,one};
