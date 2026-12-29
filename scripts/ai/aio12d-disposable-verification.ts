import fs from "node:fs";
import {createHash,randomBytes,randomUUID as uuid} from "node:crypto";
import {parseEnv} from "node:util";
import {createRequire} from "node:module";
import path from "node:path";
import assert from "node:assert/strict";
import {Client,Pool} from "pg";
import type {ClientConfig} from "pg";
import {AIO7_POLICY_VERSION} from "../../src/lib/ai/orchestration/policy/engine";
import {ControlledExecutionCoordinator,previewControlledExecution,FIXTURE_RATES,METER_REGISTRY_VERSION} from "../../src/lib/ai/orchestration/execution/controlled";
import type {ExecutionEvidence,ExecutionResult} from "../../src/lib/ai/orchestration/execution/controlled";
import {GROQ_MODEL,PRICE_VERSION} from "../../src/lib/ai/orchestration/providers/groq/qualification";
import {QUALIFIED_OLLAMA_MODEL,QUALIFIED_OLLAMA_DIGEST} from "../../src/lib/ai/orchestration/routing/controlled";
const requireLocal=createRequire(path.resolve("package.json"));
const {normalizeMigration}=requireLocal("./scripts/ai/aio5c-install-authorization-concurrency.cjs") as {normalizeMigration:(name:string,sql:string)=>string};
const {catalog,snapshot}=requireLocal("./scripts/ai/aio9b-rehearsal.cjs") as {catalog:(c:Client)=>Promise<void>;snapshot:(c:Client)=>Promise<{history:{version:string;description:string;applied_at:string}[];reconciliation:unknown[];relations:unknown[];routines:unknown[];types:unknown[]}>};
const TARGET="opossum_dev_migration_test",ROLE="opossum_dev_user";
const TABLES=["ai_job_queues","ai_job_workers","ai_jobs","ai_job_events","ai_meter_accounts","ai_meter_periods","ai_meter_rates","ai_meter_requests","ai_meter_attempts","ai_meter_events"];
const pass=(m:string)=>console.log("PASS: "+m);
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const hash=(file:string)=>createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const names=()=>Object.keys(MIGRATIONS).sort();
let stage="configuration";
function source(){
 const entries=fs.readdirSync("database/migrations",{withFileTypes:true}).filter(x=>/\.sql$/i.test(x.name));
 assert.deepEqual(entries.map(x=>x.name).sort(),names());
 for(const e of entries)assert(e.isFile()&&!e.isSymbolicLink()&&hash("database/migrations/"+e.name)===MIGRATIONS[e.name]);
 for(const [file,h] of Object.entries(PINS))assert(fs.lstatSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink()&&hash(file)===h,"Pinned source differs: "+file);
}
function config():ClientConfig{
 const st=fs.lstatSync(".env.local");assert(st.isFile()&&!st.isSymbolicLink());
 let u:URL;try{u=new URL(parseEnv(fs.readFileSync(".env.local","utf8")).DATABASE_URL??"");}catch{throw Error("Invalid database URL");}
 assert(["postgres:","postgresql:"].includes(u.protocol)&&["127.0.0.1","localhost"].includes(u.hostname)&&(u.port||"5432")==="5432"&&u.pathname==="/opossum_dev"&&!u.search&&!u.hash&&decodeURIComponent(u.username)===ROLE&&u.password,"Unexpected local DB URL");
 return {host:"127.0.0.1",port:5432,user:ROLE,password:decodeURIComponent(u.password),ssl:false,connectionTimeoutMillis:5000,application_name:"opossum_aio12d",statement_timeout:30000,lock_timeout:8000};
}
async function open(base:ClientConfig,db:string){
 assert(db===TARGET||/^opossum_aio9d_db_[0-9a-f]{12}$/.test(db),"Forbidden database");
 const c=new Client({...base,database:db});await c.connect();
 try{
  const r=(await c.query("SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port,current_setting('server_version_num')::int version")).rows[0];
  assert(r.db===db&&r.role===base.user&&r.login===r.role&&r.host==="127.0.0.1"&&r.port===5432&&r.version>=160000&&r.version<170000,"Database identity mismatch");return c;
 }catch(e){await c.end();throw e;}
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
  const owners=(await c.query("SELECT pg_get_userbyid(relowner) owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relkind='r' AND relname=ANY($1::text[])",[TABLES])).rows;
  assert(owners.length===TABLES.length&&owners.every(x=>x.owner===ROLE),"Isolated table owner mismatch");
  for(const t of TABLES)assert.equal(Number((await c.query("SELECT count(*) n FROM public."+t)).rows[0].n),0,"Installed isolated job and metering tables must remain empty");
  await c.query("ROLLBACK");return s;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function install(c:Client){
 await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
 try{
  await c.query("SET LOCAL search_path=public,pg_catalog; SET LOCAL statement_timeout='90s'; SET LOCAL lock_timeout='10s'");
  await c.query("CREATE TABLE public.schema_migrations(version varchar(50) PRIMARY KEY,description text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())");
  for(const n of names()){
   stage="disposable migration "+n;await c.query(normalizeMigration(n,fs.readFileSync("database/migrations/"+n,"utf8")));
   await c.query("INSERT INTO public.schema_migrations(version,description) VALUES($1,$2)",[n.slice(0,3),n]);
  }
  await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");await c.query("BEGIN READ ONLY");try{history(await snapshot(c));await catalog(c);await c.query("ROLLBACK");}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}pass("Disposable database clean-installed through 088.");
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function exercise(pool:Pool,c:Client,db:string){
 let checks=0;
 async function check(name:string,fn:()=>Promise<void>){stage="AIO12D check "+name;await fn();checks++;pass(name);}
 async function fixture(limit=1000,prefer:"groq"|"ollama"="groq"){
  const w=uuid(),u=uuid(),s=uuid(),p=uuid();
  await c.query("BEGIN");
  try{
   await c.query("INSERT INTO public.workspaces(id,name,slug) VALUES($1,'AIO12D synthetic',$2)",[w,"aio9d-synthetic-"+w]);
   await c.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,'AIO12D synthetic',clock_timestamp())",[u,u+"@aio9d.invalid"]);
   await c.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')",[w,u]);
   await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[s,u,randomBytes(32).toString("hex")]);
   await c.query("INSERT INTO public.ai_meter_accounts VALUES($1)",[w]);
   await c.query("INSERT INTO public.ai_meter_periods VALUES($1,$2,'USD',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour',$3)",[w,p,limit]);
   for(const f of Object.values(FIXTURE_RATES))await c.query("INSERT INTO public.ai_meter_rates VALUES($1,$2,'fake',$3,$4,'USD',$5,$6)",
    [w,METER_REGISTRY_VERSION,f.modelId,f.price.priceVersion,f.price.inputMicrounitsPerMillionTokens,f.price.outputMicrounitsPerMillionTokens]);
   await c.query("COMMIT");
  }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
  const checkedAt=new Date(Date.now()-500).toISOString(),expiresAt=new Date(Date.now()+55000).toISOString();
  const obs=[{version:1,providerId:"groq",modelId:GROQ_MODEL,availability:"available",checkedAt,expiresAt,priceVersion:PRICE_VERSION,localModelDigest:null,estimatedLatencyMs:null},
   {version:1,providerId:"ollama",modelId:QUALIFIED_OLLAMA_MODEL,availability:"available",checkedAt,expiresAt,priceVersion:FIXTURE_RATES.ollama.price.priceVersion,localModelDigest:QUALIFIED_OLLAMA_DIGEST,estimatedLatencyMs:null}];
  const evidence=():ExecutionEvidence=>({context:{version:1,principal:{kind:"user",workspaceId:w,userId:u,role:"owner"},sessionId:s,selectedWorkspaceId:w,
   policyVersion:AIO7_POLICY_VERSION,authorityCeiling:2,workspaceActive:true,membershipActive:true,sessionActive:true,syntheticOnly:true,checkedAt,expiresAt},
   config:{version:1,workspaceId:w,enabled:true,syntheticOnly:true,allowHostedPublic:true,allowLocalPrivate:false,allowPublicCrossProviderFallback:true,
   allowedTasks:["advisory_question"],preferences:{advisory_question:prefer==="groq"?"hosted_first":"local_first",operational_summary:"local_first",industry_guidance:"lowest_provider_token_cost"},
   maxTotalCostMicrounits:360,maxEstimatedLatencyMs:null},observations:obs});
  const command=(scenario="reported_success")=>({version:1,workspaceId:w,periodId:p,requestId:uuid(),runId:uuid(),attemptId:uuid(),receiptId:uuid(),scenario});
  const approve=(cmd:ReturnType<typeof command>)=>{const challenge=previewControlledExecution(cmd,evidence(),new Date().toISOString());assert(challenge,"Fixture authorization challenge denied");
   return {version:1,syntheticOnly:true,decision:"approved",binding:challenge.binding,workspaceId:w,ownerId:u,sessionId:s,checkedAt,expiresAt};};
  const coordinator=(reader=async()=>evidence())=>new ControlledExecutionCoordinator({pool,database:db,readEvidence:reader});
  const row=async(a:string)=>(await c.query("SELECT status,revision,provider_id,model_id,held_microunits::text held,settled_microunits::text settled,overrun FROM public.ai_meter_attempts WHERE workspace_id=$1 AND attempt_id=$2",[w,a])).rows[0];
  const events=async(a:string)=>(await c.query("SELECT status,receipt_id FROM public.ai_meter_events WHERE workspace_id=$1 AND attempt_id=$2 ORDER BY revision",[w,a])).rows;
  return {w,u,s,p,evidence,command,approve,coordinator,row,events};
 }
 const safe=(r:ExecutionResult)=>{assert.equal(r.syntheticOnly,true);assert.equal(r.liveDispatchAllowed,false);assert.equal(r.externalEgressAllowed,false);assert.equal(r.productionBillingEnabled,false);};
 await check("Groq fixture durable reserve, begin and exact settlement",async()=>{
  const f=await fixture(),cmd=f.command(),a=f.approve(cmd),r=await f.coordinator().execute(cmd,a);safe(r);
  assert.equal(r.outcome,"settled",r.reason);assert.equal(r.fixtureInvocations,1);assert.equal(r.settledMicrounits,"12");
  const row=await f.row(cmd.attemptId);assert(row&&row.provider_id==="fake"&&row.model_id===FIXTURE_RATES.groq.modelId&&row.held==="0"&&row.settled==="12");
  const ev=await f.events(cmd.attemptId);assert.deepEqual(ev.map(e=>e.status),["reserved","inflight","settled"]);assert.equal(ev[2].receipt_id,cmd.receiptId);
  const replay=await f.coordinator().execute(cmd,a);assert.equal(replay.fixtureInvocations,0);assert.equal(replay.reason,"attempt_already_recorded");
 });
 await check("Ollama fixture durable zero token charge remains a real attempt",async()=>{
  const f=await fixture(1000,"ollama"),cmd=f.command(),r=await f.coordinator().execute(cmd,f.approve(cmd));safe(r);
  assert.equal(r.outcome,"settled",r.reason);assert.equal(r.provider,"ollama");assert.equal(r.settledMicrounits,"0");
  assert.equal((await f.row(cmd.attemptId)).model_id,FIXTURE_RATES.ollama.modelId);assert.equal((await f.events(cmd.attemptId)).length,3);
 });
 await check("Actual budget transaction rejects insufficient reservation",async()=>{
  const f=await fixture(359),cmd=f.command(),r=await f.coordinator().execute(cmd,f.approve(cmd));assert.equal(r.reason,"budget_exceeded");assert.equal(r.fixtureInvocations,0);assert.equal(await f.row(cmd.attemptId),undefined);
 });
 await check("Actual concurrent duplicate command admits at most one fixture execution",async()=>{
  const f=await fixture(),cmd=f.command(),a=f.approve(cmd);
  const results=await Promise.all([f.coordinator().execute(cmd,a),f.coordinator().execute(cmd,a)]);
  assert.equal(results.reduce((n,r)=>n+r.fixtureInvocations,0),1);assert.equal(results.filter(r=>r.outcome==="settled").length,1);
  assert.equal((await f.events(cmd.attemptId)).length,3);
 });
 await check("Actual concurrent budget reservations fence a second independent request",async()=>{
  const f=await fixture(360),a=f.command("ambiguous_timeout"),b=f.command("ambiguous_timeout");
  const results=await Promise.all([f.coordinator().execute(a,f.approve(a)),f.coordinator().execute(b,f.approve(b))]);
  assert.equal(results.reduce((n,r)=>n+r.fixtureInvocations,0),1);assert.equal(results.filter(r=>r.reason==="budget_exceeded").length,1);
  const held=(await c.query("SELECT sum(held_microunits)::text held FROM public.ai_meter_attempts WHERE workspace_id=$1",[f.w])).rows[0].held;assert.equal(held,"360");
 });
 await check("Ambiguous timeout and unknown usage retain durable hold and never fallback",async()=>{
  for(const scenario of ["ambiguous_timeout","unknown_usage"]){const f=await fixture(),cmd=f.command(scenario),r=await f.coordinator().execute(cmd,f.approve(cmd));
   assert.equal(r.outcome,"reconciliation_required",r.reason);assert.equal(r.heldMicrounits,"360");assert.equal(r.fixtureInvocations,1);
   assert.equal((await f.row(cmd.attemptId)).status,"reconciliation_required");assert.equal((await f.events(cmd.attemptId)).length,3);}
 });
 await check("Known undispatched fixture releases durable hold",async()=>{
  const f=await fixture(),cmd=f.command("not_dispatched"),r=await f.coordinator().execute(cmd,f.approve(cmd));assert.equal(r.outcome,"released",r.reason);assert.equal(r.fixtureInvocations,0);assert.equal((await f.row(cmd.attemptId)).held,"0");
 });
 await check("Reported overrun persists exact exposure and blocks new reservation",async()=>{
  const f=await fixture(),cmd=f.command("reported_overrun"),r=await f.coordinator().execute(cmd,f.approve(cmd));assert.equal(r.outcome,"overrun",r.reason);assert.equal((await f.row(cmd.attemptId)).overrun,true);
  const next=f.command(),blocked=await f.coordinator().execute(next,f.approve(next));assert.equal(blocked.fixtureInvocations,0);assert.equal(blocked.reason,"budget_exceeded");
 });
 await check("Actual revoked session prevents begin despite stale positive fixture metadata",async()=>{
  const f=await fixture(),cmd=f.command(),a=f.approve(cmd);let n=0;
  const r=await f.coordinator(async()=>{if(++n===3)await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[f.s]);return f.evidence();}).execute(cmd,a);
  assert.equal(r.outcome,"reconciliation_required");assert.equal(r.fixtureInvocations,0);assert.equal((await f.row(cmd.attemptId)).status,"reserved");assert.equal((await f.events(cmd.attemptId)).length,1);
 });
 await check("Changed current evidence after begin cannot run fixture; durable exposure retained",async()=>{
  const f=await fixture(),cmd=f.command(),a=f.approve(cmd);let n=0;
  const r=await f.coordinator(async()=>{const e=f.evidence();return ++n===4?{...e,observations:[]}:e;}).execute(cmd,a);
  assert.equal(r.outcome,"reconciliation_required");assert.equal(r.fixtureInvocations,0);assert.equal((await f.row(cmd.attemptId)).status,"inflight");assert.equal((await f.events(cmd.attemptId)).length,2);
 });
 await check("No provider payload or raw text is persisted; all durable revision events correlate",async()=>{
  assert.equal(Number((await c.query("SELECT count(*) n FROM public.ai_meter_attempts a WHERE a.revision<>(SELECT count(*) FROM public.ai_meter_events e WHERE e.workspace_id=a.workspace_id AND e.attempt_id=a.attempt_id)")).rows[0].n),0);
  assert.equal(Number((await c.query("SELECT count(*) n FROM public.ai_jobs")).rows[0].n),0);
  assert.equal(Number((await c.query("SELECT count(*) n FROM public.ai_meter_events WHERE receipt_payload::text LIKE '%fictional shop%' OR receipt_payload::text LIKE '%Synthetic arithmetic%'")).rows[0].n),0);
 });
 return checks;
}
async function main(){
 let admin:Client|undefined,target:Client|undefined,owner:Client|undefined,pool:Pool|undefined,oid:string|undefined,failure:string|undefined,checks=0;
 assert(process.argv.includes("--approved-aio12d-disposable-verification"),"Explicit disposable verification approval required");source();const base=config();
 let cred:{role:string;password:string};
 try{cred=JSON.parse(Buffer.from(fs.readFileSync(0,"utf8").trim(),"base64").toString("utf8"));assert(/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(cred.role)&&typeof cred.password==="string"&&cred.password.length>0);}catch{throw Error("Admin credentials missing");}
 const db="opossum_aio9d_db_"+randomBytes(6).toString("hex");
 try{
  stage="isolated preflight";admin=await open({...base,user:cred.role,password:cred.password},TARGET);assert((await admin.query("SELECT rolsuper FROM pg_roles WHERE rolname=current_user")).rows[0].rolsuper);
  target=await open(base,TARGET);const before=await baseline(target);pass("Existing isolated DB read-only verification at 088; no job or metering rows.");
  stage="create disposable DB";assert.equal((await admin.query("SELECT count(*)::int n FROM pg_database WHERE datname=$1",[db])).rows[0].n,0);
  console.log("Disposable database: "+db);await admin.query('CREATE DATABASE "'+db+'" OWNER "'+ROLE+'" TEMPLATE template0');
  oid=(await admin.query("SELECT oid::text oid FROM pg_database WHERE datname=$1",[db])).rows[0].oid;
  await admin.query('REVOKE ALL ON DATABASE "'+db+'" FROM PUBLIC');
  owner=await open(base,db);await install(owner);
  pool=new Pool({...base,database:db,max:4,idleTimeoutMillis:30000});pool.on("error",()=>{});
  checks=await exercise(pool,owner,db);assert.equal(checks,11);
  stage="isolated post-check";assert.deepEqual(await baseline(target),before);source();pass("Isolated 088 history and AI catalog unchanged; all job and metering tables still empty.");
 }catch(e){const x=e as {code?:string;message?:string};failure=stage+"; "+(x.code&&/^[A-Z0-9_]{1,40}$/.test(x.code)?"code="+x.code:x.message&&/^[a-z_]+$/.test(x.message)?x.message:"verification_failed");}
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
 console.log("AIO12D_DATABASE_PASS "+JSON.stringify({isolated_history:"088",isolated_job_rows:0,isolated_meter_rows:0,service_checks:checks,disposable_cleanup:true,primary_connected:false,live_provider_enabled:false,production_billing_enabled:false,live_provider_calls:0}));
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
  "087_ai_durable_job_foundation.sql": "7b066d2ba321d416e29a833f07123341f8ad5e4fbf6ba46d54c3d76cbbfa43fb",
  "088_ai_durable_metering_foundation.sql": "f958f3b1a3f81dddc405b0e453dcfe176e17a42e5f68b9276613c766f84cde78"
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
  "src/components/AICommandCenter.tsx": "5a5a4e848bf8dcfc2f5efcd74596f09d359f3e536e83546cbb8cea38f495ab53",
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
  "scripts/ai/aio9b-rehearsal.cjs": "33275380d6b5a25ad076d1fe16e07545cee4340fa2f049eefb96466f1127a3c2",
  "scripts/ai/aio9c-install-concurrency.cjs": "3f5a236f0cdeeaca522e5d3a6c269ff2a510cb302c36d725c58c4d51fa923103",
  "docs/OPSM-AIO-9C-controlled-isolated-installation-concurrency-recovery.md": "480bc8545dd18ce081bc82650f716596e6dac49979e2bf0c42224d34b54fbaee",
  "docs/OPSM-AIO-9D-durable-accounting-services-formal-closeout.md": "fd63b9c1d55bcd7cebb01fa11dee27a5e70ff60970da54e8cbd96ea0ba260d3a",
  "scripts/ai/aio9d-service-verification.ts": "c404fa2ed20af6e23353d67e5493c627b6aaf458124a77f2d5e6659789dd51f8",
  "src/lib/ai/orchestration/metering/durableService.ts": "16ceb00319413609b90ae288fd67c120dfac4409d004e9e4b8347e9e99a47c99",
  "tests/ai/orchestration/durable-metering-service.test.ts": "5b129555c8482008206277962a79ed1b2e6e6840b813314c0a561dd09865d629",
  "docs/OPSM-AIO-10-evaluation-quality-assurance-suite.md": "a975d0be1fe19dee4966fcf671cbcf610c9f58390b6be5ff0ff0e5fd95057cee",
  "scripts/ai/aio10-evaluation.ts": "83f161a5070a9b7789adcd26d63550ad3b337b02e9819bc94b14fe52fa68245c",
  "src/lib/ai/orchestration/evaluation/fixtures.ts": "8c9f7f165f7373043f7c12af65ea90038aa7c42612e4e9ebe019b0a1b3599e6a",
  "src/lib/ai/orchestration/evaluation/grounding.ts": "66f872d0df16bcc83bc67b04e24c4b3951d2d9fbe7403b548c2495201ed42169",
  "src/lib/ai/orchestration/evaluation/suite.ts": "5478073df3af8528071679b19aca843bfce0d2d5ca7f13ac169d483c5e544fc4",
  "tests/ai/orchestration/evaluation-suite.test.ts": "e8c256d37a4a7d1485a0406d46d556d6214103dc529023e135e8c42bbf9583a0",
  "AGENTS.md": "8d06d4130d4c6928a3dcc4c3280c7aef62897ab9da459bbae025094d0af42970",
  "next.config.ts": "3d392ce17a14d0504369c050d8443c5a674f20cbeae6520bc5992573f48d0650",
  "src/app/page.tsx": "053629e6b819c0def3b68a0cdd1eb3d3957731bff9e0a9f41a1de0cfbb703853",
  "src/app/layout.tsx": "424a6abc781b5e66fea3fed89b18c8c8030bba6a793df8415c0f76bca18b2605",
  "src/components/CoreDashboard.tsx": "f888d11a174b97a8dff14a2d0649f978da970927bcd84ac7856a41539890c2cd",
  "src/app/api/ai/business-context/route.ts": "4583680ef427cadcad49e5ba6e1543ab5452de7b219f11fcc98cfa1bbee5474d",
  "src/app/api/auth/me/route.ts": "a71a124d10621bcd1272e73055fa7d1f3b165b9391693f35000b1a15c63c0027",
  "src/app/api/workspaces/route.ts": "6dc0f6826e5e5b5c52e48cf256765b616c0a0da74a782f87ecae46d7716070c3",
  "src/app/api/knowledge/route.ts": "7a6b74ab41e3316a00c89bae70b9367cfb75a43613fbe362ca7f2a59e89d9d97",
  "src/app/api/projects/route.ts": "f3235d6577045c40d04360576367538f143b95d9f3a71ae61afc72ed178aa0b0",
  "src/lib/auth/session.ts": "2b778ccaa38050cb1df193399b46c1198869347437509483efacea5669065ae1",
  "src/lib/auth/sessionCookies.ts": "7b838520f4b7d590af12d3624d9a5c9821051eb5cb05b11cb420cdef830f7e41",
  "src/lib/auth/sessionService.ts": "bda5d6f799720638a69c558d5accb3f7e7e6b445127d1c2840f261fa49bd4fd9",
  "src/lib/authorization/currentWorkspace.ts": "c0b93830afd7540f279fc1c51233beb2a6b64b8a501b99bf616301fc02b9a28b",
  "src/lib/authorization/selectedWorkspaceAccess.ts": "5484318ef0e1e5eac3903787bde98fa2bc92168344635ec47c11c3a8d3678271",
  "src/lib/authorization/workspaceAccess.ts": "2ba1cc870a5cb7d084c1e6306bac87003f2ea88c0489010c40dfac3e4440fc20",
  "src/lib/authorization/workspaceSelection.ts": "6e5082e5cd342c24ced76d2e79cd5e028d7082b00c27a2f131f5762987bd88fa",
  "src/lib/authorization/transactionAccess.ts": "829193bb5c7d83c17dfdeda70da5ccce0fd096034e671e5e5841a72e3145dc4e",
  "src/lib/localRequestOrigin.ts": "57d29d0b9de0bcb8650fec7793e4fd8fc3151ae2ba33aaba6ceb3d1e650e5636",
  "src/lib/db.ts": "02fe7e17f7c82c1ec15f6029135bcfc61a2645d09442db23edee67160cc7ff22",
  "src/components/OpossumWorkspace.tsx": "60e1b3fe397d083937e76d77851fc7d0e094a03d57ae9e9af19eebd003ca8726",
  "src/components/WorkspaceControls.tsx": "99f33b43aecc04b46e84f1c7b91801f0adaaa2ff1e96879bc2d519fede9a5b05",
  "src/lib/workspaceStorage.ts": "33c46badd42e2ede021ba7e23afa8a99d1bfbfae9ae87af1306301cb171e5268",
  "src/lib/database.ts": "25dce444e0033b6931c8371202bf55708946cbb7259475d1c48e2637dc0804ca",
  "docs/OPSM-AIO-11B-authenticated-command-center-context-api.md": "97978e37764ee2bd3b7c04195d5aff12a3bcf99acb098e1c59353172df93ef6d",
  "src/app/api/ai/orchestration/context/route.ts": "18c319c54cee16fc4b1e18f0fd1e84e7956c244211b6da7505a0687718268e85",
  "src/lib/ai/orchestration/commandCenter/contracts.ts": "0eb17db846efb26acbbf8b87209ba3cfff7b35cc876af7f8dfa79130cd9888d2",
  "src/lib/ai/orchestration/commandCenter/gate.ts": "cd6ca1e6f2ae4c3128b30a31eeaadf8350df79ae8ea3b28e165fa4b22dbea6a3",
  "src/lib/ai/orchestration/commandCenter/handler.ts": "e098cf22181e42a1ca647fe22ade82646128911f363804888781f2b6ca756d8d",
  "src/lib/ai/orchestration/commandCenter/runtime.ts": "7cd5e87133ed9354fdd7db49fcf00f220c73427531a8409b5701e08351694b5a",
  "src/lib/ai/orchestration/commandCenter/scope.ts": "c70660ca98fdc29346aad4081466f507cd4d976f70bd66305ecdcea2b8e5db26",
  "src/lib/ai/orchestration/commandCenter/service.ts": "23ba2462f074d338bb6b5d99ccfb7a0ae58aee4decafa16bc50781c315421f9c",
  "tests/ai/orchestration/command-center-context.test.ts": "ab16d06cf72269152c50950edb37e370bf8a366c7a45d663c4ace6b6fdbfc619",
  "tests/ai/orchestration/tsconfig.command-center.json": "b7569c65fc924e72a96a3a411cd9af93b97ea2345ec01f7de2915b6f7a98816c",
  "docs/OPSM-AIO-11C-command-center-interface-integration.md": "4609f79e9e2c5cde58512a9c1ce348d52d68bd7fc55e5f65eec57bbbb68a78a3",
  "src/app/api/ai/orchestration/record-options/route.ts": "3dd3121343cdc82fa1e27b27f0e86ec9ab5d3f01da2d2963e420e8d0cb819238",
  "src/components/ai/CommandCenterEvidencePanel.tsx": "3721476c034c15fccddeefb139a4afa0c83a3e691e4be24ed6780e1138723cdb",
  "src/lib/ai/orchestration/commandCenter/previewClient.ts": "e93b50952cb77ffb470425549b2c26f97ff75d87939355b0a76a90737366a8c7",
  "src/lib/ai/orchestration/commandCenter/recordOptions.ts": "8f59efb934c55416a5c5236a141a33cb41cd4f866c0386fc738a09d40a302039",
  "src/lib/ai/orchestration/commandCenter/recordOptionsContract.ts": "c333d51ec4536544b03e42d9950afb05b001b5d9fe8df94e51a5cd26866b0f1c",
  "src/lib/ai/orchestration/commandCenter/recordOptionsRuntime.ts": "b8d597d60b55b03b21dc2c13c92be5f6e6e7b5474e14b68a368f6f899cf684f8",
  "tests/ai/orchestration/command-center-preview-client.test.tsx": "0f1e0622146ab44f5a0d18775d40da35b450418d04e37df15332da116ea2805c",
  "tests/ai/orchestration/command-center-record-options.test.ts": "0225709260885bced4d357eaca27aafc568f35b9bab1f95a49203b5618592993",
  "tests/ai/orchestration/tsconfig.command-center-interface.json": "ac685ea3127796fc72b29ce32e191fb9f9baf1729667812c7bb1a6ad7b4bd5f5",
  "docs/OPSM-AIO-11D-integrated-authentication-browser-closeout.md": "0ac8f3394a4239444457f86412ef97b98c6028e72a8c9af25e1a30e486d8374d",
  "scripts/ai/aio11d-integrated-verification.cjs": "e3b93fdcfd1771483bc182949471a81515b80527811c95800524c93cadafe5fa",
  "src/lib/ai/orchestration/commandCenter/previewTarget.ts": "3c66692b7d00e3d369c15574ae7c421a42880a9c30f4caaa74fedd9fedf41243",
  "tests/ai/orchestration/command-center-disposable-gate.test.ts": "e79d4cb130203504653df3d30d01babd618ec699efb3a6719efdb3463de8960f",
  "tests/ai/orchestration/tsconfig.command-center-disposable.json": "0d983c0d47de43febc4c2299f548471ef94611c4d0831829a9b2c661ca9299b8",
  "src/lib/ai/orchestration/providers/groq/qualification.ts": "13ae500d629a8bd0a3e26efbd221355c94e200fed5238109d4278ed482c0927e",
  "tests/ai/orchestration/groq-qualification.test.ts": "c133fd9194a05ad265f9264dd9e68e6f6ea12145f25a165dc4e88bacacb91c28",
  "tests/ai/orchestration/tsconfig.groq-qualification.json": "1b69bc68999a813cf9138b1f2b48fc4b3193caa4be6e0b27d45cada85cf8fd05",
  "docs/OPSM-AIO-12A-controlled-groq-provider-qualification.md": "8ce4c345a985a2893799ad4da97b808b6a84f03f7e67142cb2442e46f751eb01",
  "scripts/ai/aio12a-groq-qualification.cjs": "4119c351538d8b70fd93388c4b1255b3ff798fda68c41a508662d3149955ceb9",
  "scripts/ai/aio12a-groq-qualification.ts": "18b7ca6523e23b9b143f1285701bb177ee39fc0e4f743453cef49f67747686b6",
  "src/lib/ai/orchestration/providers/ollama/qualification.ts": "ff8edbfdced5210fe3c93dd7643b234b343058bdf43898b8f0fe28ee6bd81ebe",
  "tests/ai/orchestration/ollama-qualification.test.ts": "07897100ddf452cdc5bb2117a5c5c3ae3c01a9b61223be1d71a7cdd1ba4e3f9a",
  "tests/ai/orchestration/tsconfig.ollama-qualification.json": "797e0bee23a92f8bed5bb3196a2727b65430760411d6b7e3da43ecdb78530b05",
  "docs/OPSM-AIO-12B-controlled-ollama-provider-qualification.md": "75b4cbdd7b961a8ac9ef9d121b678573bb16569f68baf4b9ee2a42bc7685bb79",
  "scripts/ai/aio12b-ollama-qualification.cjs": "3b0909d1b847486f9cfaaf722f23634e965323d070854818ceaf9678ce1e0bf6",
  "scripts/ai/aio12b-ollama-qualification.ts": "03fdc38345c4d8892a607bc356b39525f6533da43404c36f4bbb3ea34f266242",
  "src/lib/ai/orchestration/routing/controlled.ts": "ab53a435ea66323f50bb7d2671880d65d26d9d7e8591eef6141e1338e4ad3059",
  "tests/ai/orchestration/controlled-model-routing.test.ts": "ce603f4a6793a254ea13e1333b8ca6f3b9b29eca0ac36c1aeda6d902faee509c",
  "tests/ai/orchestration/tsconfig.controlled-model-routing.json": "2ec9c89c657890ccebbdc59cfef94f3f54926bba2cdfe69a2119dc685b8f880f",
  "docs/OPSM-AIO-12C-controlled-multi-model-routing.md": "c92706c9dc9c2bd84e9c4194789a62ab2df6502ce2249bb775a42d31f871f5e5"
};
main().catch(e=>{const x=e as {message?:string}; console.error("STOP: "+(x.message??"verification_failed"));process.exitCode=1;});
