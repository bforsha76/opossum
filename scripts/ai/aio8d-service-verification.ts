import fs from "node:fs";
import {createHash,randomBytes,randomUUID as uuid} from "node:crypto";
import {parseEnv} from "node:util";
import {createRequire} from "node:module";
import path from "node:path";
import assert from "node:assert/strict";
import {Client,Pool} from "pg";
import type {ClientConfig} from "pg";
import {SyntheticDurableHumanService,SyntheticDurableWorkerService,DurableJobError} from "../../src/lib/ai/orchestration/jobs/durableService";
import type {DurableSnapshot} from "../../src/lib/ai/orchestration/jobs/durableService";
import {JOB_KIND,JOB_POLICY_VERSION} from "../../src/lib/ai/orchestration/jobs/contracts";
import {AIO7_POLICY_VERSION} from "../../src/lib/ai/orchestration/policy/engine";
const requireLocal=createRequire(path.resolve("package.json"));
const {normalizeMigration}=requireLocal("./scripts/ai/aio5c-install-authorization-concurrency.cjs") as {normalizeMigration:(name:string,sql:string)=>string};
const {catalog}=requireLocal("./scripts/ai/aio8b-rehearsal.cjs") as {catalog:(c:Client)=>Promise<void>};
const TARGET="opossum_dev_migration_test",ROLE="opossum_dev_user";
const TABLES=["ai_job_queues","ai_job_workers","ai_jobs","ai_job_events"];
const pass=(m:string)=>console.log("PASS: "+m);
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const hash=(file:string)=>createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const names=()=>Object.keys(MIGRATIONS).sort();
let stage="configuration";
function source(){
 const entries=fs.readdirSync("database/migrations",{withFileTypes:true}).filter(x=>/\.sql$/i.test(x.name));
 assert.deepEqual(entries.map(x=>x.name).sort(),names());
 for(const e of entries)assert(e.isFile()&&!e.isSymbolicLink()&&hash("database/migrations/"+e.name)===MIGRATIONS[e.name]);
 for(const [file,h] of Object.entries(PINS))assert(hash(file)===h,"Pinned source differs: "+file);
}
function config():ClientConfig{
 const st=fs.lstatSync(".env.local");assert(st.isFile()&&!st.isSymbolicLink());
 let u:URL;try{u=new URL(parseEnv(fs.readFileSync(".env.local","utf8")).DATABASE_URL??"");}catch{throw Error("Invalid database URL");}
 assert(["postgres:","postgresql:"].includes(u.protocol)&&["127.0.0.1","localhost"].includes(u.hostname)&&(u.port||"5432")==="5432"&&u.pathname==="/opossum_dev"&&!u.search&&!u.hash&&decodeURIComponent(u.username)===ROLE&&u.password,"Unexpected local DB URL");
 return {host:"127.0.0.1",port:5432,user:ROLE,password:decodeURIComponent(u.password),ssl:false,connectionTimeoutMillis:5000,application_name:"opossum_aio8d",statement_timeout:30000,lock_timeout:8000};
}
async function open(base:ClientConfig,db:string){
 assert(db===TARGET||/^opossum_aio8d_db_[0-9a-f]{12}$/.test(db),"Forbidden database");
 const c=new Client({...base,database:db});await c.connect();
 try{
  const r=(await c.query("SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port,current_setting('server_version_num')::int version")).rows[0];
  assert(r.db===db&&r.role===base.user&&r.login===r.role&&r.host==="127.0.0.1"&&r.port===5432&&r.version>=160000&&r.version<170000,"Database identity mismatch");return c;
 }catch(e){await c.end();throw e;}
}
async function snapshot(c:Client){
 const q=async(s:string)=>(await c.query(s)).rows;
 return {history:await q("SELECT version,description,applied_at::text applied_at FROM public.schema_migrations ORDER BY version"),
 reconciliation:await q("SELECT to_jsonb(r)::text data FROM public.schema_migration_reconciliations r ORDER BY 1"),
 relations:await q("SELECT relname,relkind,relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname LIKE 'ai_%' ORDER BY 1,2"),
 routines:await q("SELECT proname,pg_get_function_identity_arguments(p.oid) args,prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname LIKE 'ai_%' ORDER BY 1,2")};
}
function history(s:Awaited<ReturnType<typeof snapshot>>){
 assert.deepEqual(s.history.map(x=>[String(x.version),x.description]),names().map(n=>[n.slice(0,3),n]));assert.equal(s.reconciliation.length,0);
}
async function baseline(c:Client){
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 try{
  const g=(await c.query("SELECT current_database() db,current_user role,pg_get_userbyid(d.datdba) owner,r.rolsuper,r.rolbypassrls,r.rolcreaterole FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()")).rows[0];
  assert(g.db===TARGET&&g.role===ROLE&&g.owner===ROLE&&!g.rolsuper&&!g.rolbypassrls&&!g.rolcreaterole);
  const s=await snapshot(c);history(s);await catalog(c);
  for(const t of TABLES)assert.equal(Number((await c.query("SELECT count(*) n FROM public."+t)).rows[0].n),0,"Installed isolated job tables must remain empty");
  await c.query("ROLLBACK");return s;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function install(c:Client){
 await c.query("BEGIN");
 try{
  await c.query("SET LOCAL search_path=public,pg_catalog; SET LOCAL statement_timeout='90s'; SET LOCAL lock_timeout='10s'");
  await c.query("CREATE TABLE public.schema_migrations(version varchar(50) PRIMARY KEY,description text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())");
  for(const n of names()){
   stage="disposable migration "+n;await c.query(normalizeMigration(n,fs.readFileSync("database/migrations/"+n,"utf8")));
   await c.query("INSERT INTO public.schema_migrations(version,description) VALUES($1,$2)",[n.slice(0,3),n]);
  }
  await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");history(await snapshot(c));await catalog(c);pass("Disposable database clean-installed through 087.");
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function fixtures(c:Client){
 const w=uuid(),x=uuid(),u=uuid(),v=uuid(),s=uuid(),r=uuid(),a=uuid(),b=uuid(),f=uuid();
 await c.query("BEGIN");
 try{
  for(const wid of [w,x])await c.query("INSERT INTO public.workspaces(id,name,slug) VALUES($1,$2,$3)",[wid,"AIO8D synthetic","aio8d-synthetic-"+wid]);
  for(const uid of [u,v])await c.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,$3,clock_timestamp())",[uid,uid+"@aio8d.invalid","AIO8D synthetic"]);
  for(const [wid,uid] of [[w,u],[w,v],[x,v]])await c.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')",[wid,uid]);
  for(const [sid,uid] of [[s,u],[r,v]])await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[sid,uid,randomBytes(32).toString("hex")]);
  for(const wid of [w,x])await c.query("INSERT INTO public.ai_job_queues VALUES($1)",[wid]);
  for(const [wid,worker] of [[w,a],[w,b],[x,f]])await c.query("INSERT INTO public.ai_job_workers(workspace_id,worker_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[wid,worker]);
  await c.query("COMMIT");return {w,x,u,v,s,r,a,b,f};
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function exercise(pool:Pool,c:Client,db:string){
 const {w,x,u,v,s,r,a,b,f}=await fixtures(c);let checks=0;
 const dep={pool,database:db,workspaceId:w};
 const human=new SyntheticDurableHumanService(dep,{userId:u,sessionId:s}),reviewer=new SyntheticDurableHumanService(dep,{userId:v,sessionId:r});
 const other=new SyntheticDurableHumanService({...dep,workspaceId:x},{userId:v,sessionId:r});
 const wa=new SyntheticDurableWorkerService(dep,a),wb=new SyntheticDurableWorkerService(dep,b),wx=new SyntheticDurableWorkerService({...dep,workspaceId:x},f);
 const window=()=>({checkedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+45000).toISOString()});
 const ctx=(uid:string=u,sid:string=s,wid:string=w)=>({version:1,principal:{kind:"user",workspaceId:wid,userId:uid,role:"owner"},sessionId:sid,selectedWorkspaceId:wid,
  policyVersion:AIO7_POLICY_VERSION,authorityCeiling:2,workspaceActive:true,membershipActive:true,sessionActive:true,syntheticOnly:true,...window()});
 const worker=(id:string=a,wid:string=w)=>({version:1,workspaceId:wid,workerId:id,policyVersion:JOB_POLICY_VERSION,syntheticOnly:true,active:true,...window()});
 const cmd=(fixture="success",requestId=uuid())=>({version:1,requestId,kind:JOB_KIND,fixture,notBefore:new Date(Date.now()+750).toISOString(),deadlineAt:new Date(Date.now()+120000).toISOString()});
 const check=async(label:string,fn:()=>Promise<void>)=>{stage=label;await fn();checks++;pass(label);};
 const deny=async(p:Promise<unknown>,code:string)=>assert.rejects(p,(e:unknown)=>e instanceof DurableJobError&&e.code===code);
 const ref=(j:DurableSnapshot)=>({jobId:j.jobId,revision:j.revision});
 const due=()=>wait(850);
 let m=cmd(), job:DurableSnapshot;
 await check("Concurrent exact enqueue, one durable job and event",async()=>{
  const [a1,b1]=await Promise.all([human.enqueue(m,ctx()),human.enqueue(m,ctx())]);assert.deepEqual(a1,b1);job=a1;
  assert.equal(Number((await c.query("SELECT count(*) n FROM public.ai_job_events WHERE workspace_id=$1 AND job_id=$2",[w,job.jobId])).rows[0].n),1);
 });
 await check("Replay conflict and private inspection",async()=>{
  await deny(human.enqueue({...m,fixture:"ambiguous"},ctx()),"conflict");
  await deny(reviewer.inspect(job!.jobId,ctx(v,r)),"denied");
  assert.equal((await human.inspect(job!.jobId,ctx())).status,"queued");
 });
 await check("Actual cross-workspace and stale authorization denial",async()=>{
  await deny(human.enqueue(cmd(),ctx(v,r,x)),"denied");
  await deny(human.enqueue(cmd(),{...ctx(),expiresAt:new Date(Date.now()-1).toISOString()}),"denied");
 });
 await check("Two worker services contend; one durable fenced claim",async()=>{
  await due();const results=await Promise.all([wa.claim(worker()),wb.claim(worker(b))]);
  const present=results.filter(x=>x!==null);assert.equal(present.length,1);const cl=present[0]!;
  assert.equal(cl.job.jobId,job!.jobId);assert.equal(cl.token.fence,1);
  const owner=cl.token.workerId===a?wa:wb,ev=worker(cl.token.workerId);
  await deny((owner===wa?wb:wa).start(cl.token,worker(owner===wa?b:a)),"denied");
  const running=await owner.start(cl.token,ev);assert.equal(running.status,"running");
  const done=await owner.runFixture(cl.token,ev);assert.equal(done.status,"completed");
  await deny(owner.runFixture(cl.token,ev),"denied");
 });
 await check("Single bounded worker tick, fixed result and idle",async()=>{
  job=await human.enqueue(cmd(),ctx());await due();const tick=await wa.runOne(worker());
  assert.equal(tick.outcome,"settled");assert.equal(tick.liveExecutionAllowed,false);assert.equal((await human.inspect(job.jobId,ctx())).result,"fixture_verified");
  assert.equal((await wa.runOne(worker())).outcome,"idle");
 });
 await check("Persistent retry backoff, new fence and no duplicate completion",async()=>{
  job=await human.enqueue(cmd("transient_once"),ctx());await due();
  const cl=await wa.claim(worker());assert(cl);await wa.start(cl.token,worker());const retry=await wa.runFixture(cl.token,worker());
  assert.equal(retry.status,"retry_wait");assert.equal(await wb.claim(worker(b)),null);await wait(1100);
  const newer=await wb.claim(worker(b));assert(newer);assert.equal(newer.token.fence,2);
  await deny(wa.start(cl.token,worker()),"denied");await wb.start(newer.token,worker(b));assert.equal((await wb.runFixture(newer.token,worker(b))).status,"completed");
 });
 await check("Ambiguous outcome requires independent owner reconciliation",async()=>{
  job=await human.enqueue(cmd("ambiguous"),ctx());await due();const tick=await wa.runOne(worker());assert.equal(tick.outcome,"settled");
  const j=await human.inspect(job.jobId,ctx());assert.equal(j.status,"reconciliation_required");
  await deny(human.review(ref(j),"confirm_completed",ctx()),"denied");
  const done=await reviewer.review(ref(j),"confirm_no_effect",ctx(v,r));assert.equal(done.status,"failed");assert.equal(done.reviewerId,v);
 });
 await check("Cancelled leased job invalidates token and stale revision",async()=>{
  job=await human.enqueue(cmd(),ctx());await due();const cl=await wa.claim(worker());assert(cl);
  await deny(human.review(ref(job),"cancel",ctx()),"denied");assert.equal((await human.review(ref(cl.job),"cancel",ctx())).status,"cancelled");
  await deny(wa.start(cl.token,worker()),"denied");
 });
 await check("Running cancel preserves known success",async()=>{
  job=await human.enqueue(cmd(),ctx());await due();const cl=await wa.claim(worker());assert(cl);
  const running=await wa.start(cl.token,worker());assert.equal((await human.review(ref(running),"cancel",ctx())).status,"running");
  const done=await wa.runFixture(cl.token,worker());assert.equal(done.status,"completed");assert.equal(done.cancelRequested,true);
 });
 await check("Durable revocation blocks running settlement and leaves reconciliation",async()=>{
  job=await human.enqueue(cmd(),ctx());await due();const cl=await wa.claim(worker());assert(cl);
  const j=await wa.start(cl.token,worker());const revoked=await human.review(ref(j),"revoke",ctx());assert.equal(revoked.status,"reconciliation_required");
  assert(revoked.delegationRevokedAt);await deny(wa.runFixture(cl.token,worker()),"denied");
 });
 await check("Same request UUID in another workspace does not expose first workspace",async()=>{
  const key=uuid();const one=await human.enqueue(cmd("success",key),ctx());const two=await other.enqueue(cmd("success",key),ctx(v,r,x));assert.equal(one.jobId,two.jobId);assert.notEqual(one.workspaceId,two.workspaceId);
  await due();assert.equal((await wx.runOne(worker(f,x))).outcome,"settled");assert.equal((await human.inspect(key,ctx())).status,"queued");
  assert.equal((await wa.runOne(worker())).outcome,"settled");
 });
 await check("Expired lease recovery persists retry vs quarantine across fresh service instances",async()=>{
  const j1=await human.enqueue(cmd(),ctx()),j2=await human.enqueue(cmd(),ctx());await due();
  const l=await wa.claim(worker()),rj=await wb.claim(worker(b));assert(l&&rj);await wb.start(rj.token,worker(b));
  assert.deepEqual(new Set([l.job.jobId,rj.job.jobId]),new Set([j1.jobId,j2.jobId]));
  await wait(10300);
  const fresh=new SyntheticDurableWorkerService(dep,a);assert.equal(await fresh.maintain(worker()),2);
  assert.equal((await human.inspect(l.job.jobId,ctx())).status,"retry_wait");
  assert.equal((await human.inspect(rj.job.jobId,ctx())).status,"reconciliation_required");
  await deny(wb.runFixture(rj.token,worker(b)),"denied");await wait(1100);
  const cl=await fresh.claim(worker());assert(cl);assert.equal(cl.token.fence,2);await fresh.start(cl.token,worker());await fresh.runFixture(cl.token,worker());
 });
 await check("Actual session revocation overrides current-looking human evidence",async()=>{
  job=await human.enqueue(cmd(),ctx());
  await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[s]);
  await deny(human.inspect(job.jobId,ctx()),"denied");
  assert.equal(await wa.maintain(worker()),1);
  assert.equal((await c.query("SELECT status FROM public.ai_jobs WHERE workspace_id=$1 AND job_id=$2",[w,job.jobId])).rows[0].status,"cancelled");
 });
 await check("Revoked worker registry denies claims and maintenance",async()=>{
  await c.query("BEGIN");try{await c.query("SELECT public.ai_job_lock($1)",[w]);await c.query("UPDATE public.ai_job_workers SET revoked_at=clock_timestamp() WHERE workspace_id=$1 AND worker_id=$2",[w,a]);await c.query("COMMIT");}catch(e){await c.query("ROLLBACK");throw e;}
  await deny(wa.claim(worker()),"denied");await deny(wa.maintain(worker()),"denied");
  assert.equal((await wb.runOne(worker(b))).outcome,"idle");
 });
 await check("No persistent runtime GUC and every job revision has one event",async()=>{
  const p=await pool.connect();try{const row=(await p.query("SELECT current_setting('opossum.ai_workspace_id',true) w,current_setting('opossum.ai_user_id',true) u,current_setting('opossum.ai_session_id',true) s")).rows[0];assert([row.w,row.u,row.s].every(x=>x===null||x===""));}finally{p.release();}
  const q=(await c.query("SELECT count(*) n FROM public.ai_jobs j WHERE j.revision<>(SELECT count(*) FROM public.ai_job_events e WHERE e.workspace_id=j.workspace_id AND e.job_id=j.job_id)")).rows[0];assert.equal(Number(q.n),0);
 });
 return checks;
}
async function main(){
 let admin:Client|undefined,target:Client|undefined,owner:Client|undefined,pool:Pool|undefined,oid:string|undefined,failure:string|undefined,checks=0;
 source();const base=config();
 let cred:{role:string;password:string};
 try{cred=JSON.parse(Buffer.from(fs.readFileSync(0,"utf8").trim(),"base64").toString("utf8"));assert(/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(cred.role)&&typeof cred.password==="string"&&cred.password.length>0);}catch{throw Error("Admin credentials missing");}
 const db="opossum_aio8d_db_"+randomBytes(6).toString("hex");
 try{
  stage="isolated preflight";admin=await open({...base,user:cred.role,password:cred.password},TARGET);assert((await admin.query("SELECT rolsuper FROM pg_roles WHERE rolname=current_user")).rows[0].rolsuper);
  target=await open(base,TARGET);const before=await baseline(target);pass("Existing isolated DB read-only verification at 087; no job rows.");
  stage="create disposable DB";assert.equal((await admin.query("SELECT count(*)::int n FROM pg_database WHERE datname=$1",[db])).rows[0].n,0);
  console.log("Disposable database: "+db);await admin.query('CREATE DATABASE "'+db+'" OWNER "'+ROLE+'" TEMPLATE template0');
  oid=(await admin.query("SELECT oid::text oid FROM pg_database WHERE datname=$1",[db])).rows[0].oid;
  await admin.query('REVOKE ALL ON DATABASE "'+db+'" FROM PUBLIC');
  owner=await open(base,db);await install(owner);
  pool=new Pool({...base,database:db,max:4,idleTimeoutMillis:30000});pool.on("error",()=>{});
  checks=await exercise(pool,owner,db);assert.equal(checks,15);
  stage="isolated post-check";assert.deepEqual(await baseline(target),before);source();pass("Isolated 087 history and AI catalog unchanged; all job tables still empty.");
 }catch(e){const x=e as {code?:string;message?:string};failure=stage+"; "+(x.code?"code="+x.code:x.message??"unknown");}
 finally{
  if(pool)await pool.end().catch(()=>{});if(owner)await owner.end().catch(()=>{});if(target)await target.end().catch(()=>{});
  if(admin){
   try{
    if(oid){const q=(await admin.query("SELECT oid::text oid,pg_get_userbyid(datdba) owner FROM pg_database WHERE datname=$1",[db])).rows[0];assert(q&&q.oid===oid&&q.owner===ROLE,"Disposable DB identity changed; refuse DROP");await admin.query('DROP DATABASE "'+db+'" WITH (FORCE)');}
    assert.equal((await admin.query("SELECT count(*)::int n FROM pg_database WHERE datname=$1",[db])).rows[0].n,0);pass("Generated disposable database removed and absence verified; no role changes.");
   }catch{failure=(failure?failure+"; ":"")+"Disposable cleanup incomplete; inspect named DB.";}
   await admin.end().catch(()=>{});
  }
  cred.password="";
 }
 if(failure)throw Error(failure);
 console.log("AIO8D_DATABASE_PASS "+JSON.stringify({isolated_history:"087",isolated_job_rows:0,service_checks:checks,disposable_cleanup:true,primary_connected:false,production_workers_enabled:false}));
}
const MIGRATIONS:Record<string,string>={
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
  "087_ai_durable_job_foundation.sql": "7b066d2ba321d416e29a833f07123341f8ad5e4fbf6ba46d54c3d76cbbfa43fb"
};
const PINS:Record<string,string>={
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
  "scripts/ai/aio8c-install-concurrency.cjs": "e6df92de06be4d3a180c3631c2e4508d3fa558b6830076387e8778f6c930c952"
};
main().catch((e:unknown)=>{const x=e as {message?:string};console.error("STOP: "+(x.message??"verification failed"));process.exitCode=1;});
