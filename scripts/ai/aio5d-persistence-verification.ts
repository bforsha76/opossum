import fs from "node:fs";
import path from "node:path";
import {createHash,randomBytes,randomUUID as uuid} from "node:crypto";
import {parseEnv} from "node:util";
import assert from "node:assert/strict";
import {Client,Pool} from "pg";
import type {ClientConfig,PoolClient} from "pg";
import {AiPersistenceService,AiPersistenceError} from "../../src/lib/ai/orchestration/persistence/service";
import type {PersistenceDependencies} from "../../src/lib/ai/orchestration/persistence/service";
const TARGET="opossum_dev_migration_test",ROLE="opossum_dev_user",MIGRATION="086_ai_orchestration_persistence.sql";
const TABLES=["ai_conversations","ai_messages","ai_message_contents","ai_runs","ai_run_steps","ai_context_sources","ai_run_events"];
const expected=()=>Object.keys(MIGRATIONS).sort().map(description=>({version:description.slice(0,3),description}));
const hash=(file:string)=>createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const pass=(label:string)=>console.log("PASS: "+label);
let stage="preflight";
function verifySource(){const entries=fs.readdirSync("database/migrations",{withFileTypes:true}).filter(x=>/\.sql$/i.test(x.name));assert.deepEqual(entries.map(x=>x.name).sort(),Object.keys(MIGRATIONS).sort());for(const e of entries)assert(e.isFile()&&!e.isSymbolicLink()&&hash(path.join("database/migrations",e.name))===MIGRATIONS[e.name as keyof typeof MIGRATIONS],"Migration source drift: "+e.name);for(const [name,h] of Object.entries(PINS))assert.equal(hash(name),h,"Baseline source drift: "+name);pass("Exact 84 migration bytes, previous AIO.5 artifacts and runner verified.");}
function config(){const env=parseEnv(fs.readFileSync(".env.local","utf8"));const u=new URL(env.DATABASE_URL??"");assert(["postgres:","postgresql:"].includes(u.protocol)&&["127.0.0.1","localhost"].includes(u.hostname)&&(u.port||"5432")==="5432"&&u.pathname==="/opossum_dev"&&!u.search&&!u.hash&&decodeURIComponent(u.username)===ROLE&&u.password,"Unexpected audited base URL.");return {host:"127.0.0.1",port:5432,user:ROLE,password:decodeURIComponent(u.password),ssl:false,connectionTimeoutMillis:5000,application_name:"opossum_aio5d"};}
async function open(base:ClientConfig,database:string){assert(database===TARGET||/^opossum_aio5d_db_[0-9a-f]{12}$/.test(database),"Unexpected database target.");const c=new Client({...base,database});await c.connect();try{const g=(await c.query("SELECT current_database() AS db,current_user AS role,session_user AS login,host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('server_version_num')::int AS v")).rows[0];assert(g.db===database&&g.role===base.user&&g.login===base.user&&g.host==="127.0.0.1"&&g.port===5432&&g.v>=160000&&g.v<170000,"Unexpected DB identity.");return c;}catch(e){await c.end();throw e;}}
async function history(c:Client){return (await c.query("SELECT version,description,applied_at::text AS applied_at FROM public.schema_migrations ORDER BY version")).rows;}
async function baseline(c:Client){await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");try{await c.query("SET LOCAL timezone='UTC'; SET LOCAL statement_timeout='20s'");const h=await history(c);assert.deepEqual(h.map(({version,description})=>({version,description})),expected());const r=(await c.query("SELECT to_jsonb(r)::text AS data FROM public.schema_migration_reconciliations r ORDER BY 1")).rows;assert.equal(r.length,0);const tables=(await c.query("SELECT c.relname AS name,c.relrowsecurity AS rls,c.relforcerowsecurity AS forced FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY 1",[TABLES])).rows;assert.equal(tables.length,7);assert(tables.every(t=>t.rls&&t.forced));for(const t of TABLES)assert.equal((await c.query(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0].n,0,"Isolated installed AI tables must be empty.");return {h,r,tables};}finally{await c.query("ROLLBACK");}}
async function install(c:Client){await c.query("BEGIN");try{await c.query("SET LOCAL search_path=public,pg_catalog; SET LOCAL statement_timeout='90s'; SET LOCAL lock_timeout='10s'");await c.query("SELECT pg_advisory_xact_lock(20261029,1)");await c.query("CREATE TABLE public.schema_migrations(version varchar(50) PRIMARY KEY,description text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())");for(const m of expected()){stage="scratch clean installation "+m.description;let sql=fs.readFileSync(path.join("database/migrations",m.description),"utf8");const lines=sql.split(/\r?\n/),tx=lines.map((line,i)=>({i,s:line.trim().toUpperCase()})).filter(x=>/^(BEGIN|COMMIT|ROLLBACK)\s*;$/.test(x.s));if(tx.length){assert(m.description==="010_project_milestones.sql"&&tx.length===2&&tx[0].s==="BEGIN;"&&tx[1].s==="COMMIT;");sql=lines.filter((_,i)=>!tx.some(t=>t.i===i)).join("\n");}await c.query(sql);await c.query("INSERT INTO public.schema_migrations(version,description) VALUES($1,$2)",[m.version,m.description]);}await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");assert.deepEqual((await history(c)).map(({version,description})=>({version,description})),expected());pass("Fresh synthetic DB clean installed all 84 migrations.");}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}}
async function fixtures(c:Client){const w=uuid(),w2=uuid(),u=uuid(),u2=uuid(),s=uuid(),s2=uuid();await c.query("BEGIN");try{for(const x of [w,w2])await c.query("INSERT INTO public.workspaces(id,name,slug) VALUES($1,'AIO5d synthetic',$2)",[x,"aio5d-synthetic-"+x]);for(const x of [u,u2])await c.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,'Synthetic',clock_timestamp())",[x,x+"@aio5d.invalid"]);for(const [a,b] of [[w,u],[w,u2],[w2,u]])await c.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')",[a,b]);for(const [a,b] of [[s,u],[s2,u2]])await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[a,b,randomBytes(32).toString("hex")]);await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");return {w,w2,u,u2,s,s2};}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}}
async function exercise(pool:Pool,c:Client){const {w,w2,u,u2,s,s2}=await fixtures(c);let checks=0;
 const runCheck=async(label:string,fn:()=>Promise<void>)=>{stage=label;await fn();checks++;pass(label);};
 const reject=async(p:Promise<unknown>,code:string)=>assert.rejects(p,(e:unknown)=>e instanceof AiPersistenceError&&e.code===code);
 const dep:PersistenceDependencies={pool,workspaceId:w,identity:{userId:u,sessionId:s},selectedWorkspace:async()=>w,authorizeSources:async(_c,workspace,sources)=>workspace===w&&sources.every(x=>x.scope==="shared"&&x.sourceId==="synthetic-reference")};
 const svc=new AiPersistenceService(dep),other=new AiPersistenceService({...dep,identity:{userId:u2,sessionId:s2}}),second=new AiPersistenceService({...dep,workspaceId:w2,selectedWorkspace:async()=>w2});const conv=uuid(),conv2=uuid();
 const request={version:1,requestId:uuid(),task:"advisory_question",mode:"advisor",input:"synthetic input"};const command={conversationId:conv,request,policyVersion:"synthetic-policy-v1"};
 await runCheck("Create and exact conversation replay",async()=>{assert.equal((await svc.createConversation({conversationId:conv})).replayed,false);assert.equal((await svc.createConversation({conversationId:conv})).replayed,true);await svc.createConversation({conversationId:conv2});});
 await runCheck("Private same-workspace creator boundary and selected workspace denial",async()=>{await reject(other.readConversation({conversationId:conv,afterSequence:0,limit:10}),"denied");await reject(new AiPersistenceService({...dep,selectedWorkspace:async()=>w2}).createConversation({conversationId:uuid()}),"denied");await reject(new AiPersistenceService({...dep,identity:{userId:u,sessionId:s2}}).createConversation({conversationId:uuid()}),"denied");});
 await runCheck("Cross-workspace coincident conversation identifier isolated",async()=>{await second.createConversation({conversationId:conv});assert.equal((await second.readConversation({conversationId:conv,afterSequence:0,limit:10})).messages.length,0);});
 let accepted:Awaited<ReturnType<typeof svc.acceptRequest>>;
 await runCheck("Concurrent exact acceptance commits one run and one message; one replay",async()=>{const result=await Promise.all([svc.acceptRequest(command),svc.acceptRequest(command)]);assert.equal(result[0].runId,result[1].runId);assert.equal(result[0].messageId,result[1].messageId);assert.equal(result.filter(r=>r.replayed).length,1);accepted=result[0];assert.equal((await svc.readConversation({conversationId:conv,afterSequence:0,limit:10})).messages.length,1);});
 const runId=accepted!.runId,messageId=accepted!.messageId;const advance=(expectedVersion:number,state:string,routing:unknown=null)=>svc.advanceRun({runId,expectedVersion,state,routing});
 await runCheck("Changed payload, policy, task and conversation replay denied",async()=>{for(const cmd of [{...command,request:{...request,input:"changed"}},{...command,policyVersion:"v2"},{...command,request:{...request,task:"industry_guidance"}},{...command,conversationId:conv2}])await reject(svc.acceptRequest(cmd),"conflict");});
 await runCheck("Concurrent transition CAS and one transition receipt",async()=>{const results=await Promise.allSettled([advance(1,"planning"),advance(1,"planning")]);assert.equal(results.filter(x=>x.status==="fulfilled").length,1);const f=results.find(x=>x.status==="rejected") as PromiseRejectedResult;assert(f.reason instanceof AiPersistenceError&&f.reason.code==="conflict");assert.equal((await svc.readRun({runId,afterSequence:0,limit:10})).events.length,2);});
 let stepId="";await runCheck("Step lifecycle and stale status rejection",async()=>{stepId=(await svc.addStep({runId,kind:"planning"})).stepId;await svc.advanceStep({runId,stepId,expectedStatus:"pending",status:"running",reasonCode:null});await reject(svc.advanceStep({runId,stepId,expectedStatus:"pending",status:"running",reasonCode:null}),"conflict");await reject(advance(2,"failed"),"conflict");await svc.advanceStep({runId,stepId,expectedStatus:"running",status:"succeeded",reasonCode:"success"});});
 const now=new Date().toISOString(),envelope={version:1,workspaceId:w,retrievedAt:now,completeness:"complete_for_scope",selection:"synthetic test",sources:[{scope:"shared",kind:"industry_reference",sourceId:"synthetic-reference",sensitivity:"public",retrievedAt:now}]};
 await runCheck("Provenance authorization, exact reference replay and conflicting timestamp denied",async()=>{await reject(new AiPersistenceService({...dep,authorizeSources:undefined}).recordSources({runId,envelope}),"denied");assert.equal((await svc.recordSources({runId,envelope})).inserted,1);assert.equal((await svc.recordSources({runId,envelope})).inserted,0);await reject(svc.recordSources({runId,envelope:{...envelope,sources:[{...envelope.sources[0],retrievedAt:new Date(Date.now()+10000).toISOString()}]}}),"conflict");});
 await runCheck("Archive and redaction blocked during active run",async()=>{const cv=await svc.readConversation({conversationId:conv,afterSequence:0,limit:10});await reject(svc.setConversationLifecycle({conversationId:conv,expectedVersion:cv.version,status:"archived"}),"conflict");await reject(svc.redactMessage({conversationId:conv,messageId}),"conflict");});
 await runCheck("Run routing and validation, atomic completion and output pair",async()=>{await advance(2,"awaiting_model",{registryVersion:"synthetic",providerId:"fake",modelId:"fake-test"});await advance(3,"validating");await reject(svc.completeRun({runId,expectedVersion:3,output:"synthetic result"}),"conflict");await svc.completeRun({runId,expectedVersion:4,output:"synthetic result"});const cv=await svc.readConversation({conversationId:conv,afterSequence:0,limit:1});assert.equal(cv.messages.length,1);assert(cv.hasMore);const next=await svc.readConversation({conversationId:conv,afterSequence:1,limit:10});assert.equal(next.messages[0].body,"synthetic result");assert.equal(next.messages[0].role,"assistant");const rr=await svc.readRun({runId,afterSequence:0,limit:3});assert(rr.hasMore);assert.deepEqual(rr.events.map(e=>e.state),["accepted","planning","awaiting_model"]);assert.deepEqual((await svc.readRun({runId,afterSequence:3,limit:10})).events.map(e=>e.state),["validating","completed"]);});
 await runCheck("Redaction commits; repeated redaction safe; redacted request replay fails closed",async()=>{assert.equal((await svc.redactMessage({conversationId:conv,messageId})).replayed,false);assert.equal((await svc.redactMessage({conversationId:conv,messageId})).replayed,true);const cv=await svc.readConversation({conversationId:conv,afterSequence:0,limit:10});assert.equal(cv.messages[0].body,null);assert.equal(cv.messages[0].contentState,"redacted");await reject(svc.acceptRequest(command),"conflict");});
 await runCheck("Archive/restore CAS and archived append denied",async()=>{const cv=await svc.readConversation({conversationId:conv,afterSequence:0,limit:10});const archived=await svc.setConversationLifecycle({conversationId:conv,expectedVersion:cv.version,status:"archived"});await reject(svc.acceptRequest({...command,request:{...request,requestId:uuid()}}),"conflict");await reject(svc.setConversationLifecycle({conversationId:conv,expectedVersion:cv.version,status:"active"}),"conflict");await svc.setConversationLifecycle({conversationId:conv,expectedVersion:archived.version,status:"active"});});
 await runCheck("Final selected workspace recheck rolls back newly inserted conversation",async()=>{let calls=0;const unstable=new AiPersistenceService({...dep,selectedWorkspace:async()=>++calls===1?w:null});const newId=uuid();await reject(unstable.createConversation({conversationId:newId}),"denied");await reject(svc.readConversation({conversationId:newId,afterSequence:0,limit:10}),"denied");});
 await runCheck("Committed revocation, membership suspension and nonsynthetic workspace denied",async()=>{await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[s]);await reject(svc.readConversation({conversationId:conv,afterSequence:0,limit:10}),"denied");await c.query("UPDATE public.user_sessions SET revoked_at=NULL WHERE id=$1",[s]);await c.query("UPDATE public.workspace_members SET status='suspended' WHERE workspace_id=$1 AND user_id=$2",[w,u]);await reject(svc.readConversation({conversationId:conv,afterSequence:0,limit:10}),"denied");await c.query("UPDATE public.workspace_members SET status='active' WHERE workspace_id=$1 AND user_id=$2",[w,u]);await c.query("UPDATE public.workspaces SET slug=$2 WHERE id=$1",[w,"not-synthetic-"+w]);await reject(svc.readConversation({conversationId:conv,afterSequence:0,limit:10}),"denied");await c.query("UPDATE public.workspaces SET slug=$2 WHERE id=$1",[w,"aio5d-synthetic-"+w]);assert.equal((await svc.readConversation({conversationId:conv,afterSequence:0,limit:10})).messages.length,2);});
 await runCheck("Pool checkout after committed and rolled-back operations contains no AI context",async()=>{const clients:PoolClient[]=[];try{for(let i=0;i<4;i++)clients.push(await pool.connect());for(const x of clients){const g=(await x.query("SELECT current_setting('opossum.ai_workspace_id',true) AS w,current_setting('opossum.ai_user_id',true) AS u,current_setting('opossum.ai_session_id',true) AS s")).rows[0];assert(Object.values(g).every(v=>v===null||v===""));assert.equal((await x.query("SELECT count(*)::int AS n FROM public.ai_conversations")).rows[0].n,0);}}finally{for(const x of clients)x.release();}});
 console.log(`PASS: ${checks} committed service-level verification groups.`);
}
async function main(){verifySource();const base=config();const adminCred=JSON.parse(Buffer.from(fs.readFileSync(0,"utf8").trim(),"base64").toString("utf8"));assert(typeof adminCred.role==="string"&&/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(adminCred.role)&&typeof adminCred.password==="string"&&adminCred.password.length>0,"Local administrator credential required.");const db="opossum_aio5d_db_"+randomBytes(6).toString("hex");let admin:Client|undefined,owner:Client|undefined,pool:Pool|undefined,created=false,oid:string|undefined,failure:Error|undefined;try{
 stage="isolated DB and local admin preflight";admin=await open({...base,user:adminCred.role,password:adminCred.password},TARGET);assert((await admin.query("SELECT rolsuper FROM pg_roles WHERE rolname=current_user")).rows[0].rolsuper,"Local superuser required for disposable DB provisioning.");const before=await baseline(admin);pass("Installed isolated DB verified at 086; all seven AI tables empty.");
 stage="scratch database creation";assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_database WHERE datname=$1",[db])).rows[0].n,0);console.log("Disposable database: "+db);await admin.query(`CREATE DATABASE "${db}" OWNER "${ROLE}" TEMPLATE template0`);created=true;oid=(await admin.query("SELECT oid::text AS oid FROM pg_database WHERE datname=$1",[db])).rows[0].oid;await admin.query(`REVOKE ALL ON DATABASE "${db}" FROM PUBLIC`);owner=await open(base,db);await install(owner);pool=new Pool({...base,database:db,max:4,idleTimeoutMillis:30000});pool.on("error",()=>{});await exercise(pool,owner);await pool.end();pool=undefined;await owner.end();owner=undefined;stage="existing isolated post-verification";assert.deepEqual(await baseline(admin),before,"Existing isolated database metadata changed.");pass("Existing isolated database history, forced RLS and empty AI tables preserved.");
 }catch(e){const x=e as {code?:string;message?:string;constraint?:string};failure=new Error(stage+": "+(x.code?"code="+x.code+(x.constraint?" constraint="+x.constraint:""):x.message??"unknown"));}
 finally{if(pool)await pool.end().catch(()=>{});if(owner)await owner.end().catch(()=>{});if(admin){try{if(created){const r=(await admin.query("SELECT oid::text AS oid,pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=$1",[db])).rows[0];assert(r&&oid&&r.oid===oid&&r.owner===ROLE,"Disposable database identity mismatch; refusing drop.");await admin.query(`DROP DATABASE "${db}" WITH (FORCE)`);}assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_database WHERE datname=$1",[db])).rows[0].n,0);pass("Disposable DB and all committed synthetic records removed; no role changes.");}catch(e){failure=new Error((failure?failure.message+"; ":"")+"Disposable cleanup incomplete: inspect named DB before retry.");}await admin.end().catch(()=>{});}adminCred.password="";}
 if(failure)throw failure;console.log("AIO.5d PERSISTENCE SERVICE VERIFICATION PASS");}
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
  "086_ai_orchestration_persistence.sql": "ecabd9fbc4ab1a6f695712621b32a6d5d45b1c7e5678c252b140c6263bb3d3b7"
};
const PINS={
  "scripts/run-migrations.mjs": "84d3943e6a28fa8b9c7804889ce59f56fd3403434e18a7acc412e2407a22716f",
  "scripts/ai/aio5b-rehearsal.cjs": "a283f2442a89ca8d43971677013058668cbe23b55c06dea66fb9fbe77f3ec160",
  "docs/OPSM-AIO-5b-persistence-migration-rehearsal.md": "e5289e2671c8ccedc97a3cc1e2ef3e4ac247a5d20159d96ac9042f133206d5f4",
  "scripts/ai/aio5c-install-authorization-concurrency.cjs": "a43daaa1f4d2806b688b622b6268ba00ce932a6de6fae71448ff6169fc21e093",
  "docs/OPSM-AIO-5c-isolated-installation-authorization-concurrency.md": "ea64163ecf3e6614d97882666449a2c27684d4ef923ba80a47a3a2b1c1331abe"
};
main().catch(e=>{console.error("FAIL: "+e.message);process.exitCode=1;});
