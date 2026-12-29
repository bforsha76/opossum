"use strict";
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
"use strict";
const os=require("node:os"),path=require("node:path"),cp=require("node:child_process"),net=require("node:net");
const fs=require("node:fs"),crypto=require("node:crypto"),assert=require("node:assert/strict");
const {parseEnv}=require("node:util"),{Client}=require("pg");
const {normalizeMigration}=require("./aio5c-install-authorization-concurrency.cjs");
const {catalog}=require("./aio9b-rehearsal.cjs");
const TARGET="opossum_dev_migration_test",ROLE="opossum_dev_user";
const {CANDIDATE,roleId,rolePattern,dbPattern:DBPAT,roleSpecs,renderCandidate,grantLogins,seed,checkCatalog,exercise,verifier}=require("./aio13b-runtime-checks.cjs");
const {CANDIDATE090,grant090Logins,checkCatalog090,seed090,exercise090}=require("./aio13c-integrated-checks.cjs");
const {ORIGIN,ROUTE,mintCookies,post,restrictedUrl,childWorker,exerciseHttp}=require("./aio13d-http-checks.cjs");
const ROOT=process.cwd(),PORT=3018;
let child,childLog="",copy,copyJunction=false,childState;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function deadline(p,ms){let timer;try{return await Promise.race([p,new Promise(r=>{timer=setTimeout(()=>r(-1),ms);})]);}finally{clearTimeout(timer);}}
const hash=b=>crypto.createHash("sha256").update(b).digest("hex");
let stage="preflight",checks=0;
const pass=m=>console.log("PASS: "+m);
async function check(label,fn){stage=label;await fn();checks++;pass(label);}
function source(){
 const next=fs.lstatSync(CANDIDATE090);assert(next.isFile()&&!next.isSymbolicLink()&&hash(fs.readFileSync(CANDIDATE090))==="c0cd5b618a7dfe5073b06d9277219598dff93193a4728f9ec9926fe02c11bd89","090 candidate checksum mismatch");
 const candidate=fs.lstatSync(CANDIDATE);assert(candidate.isFile()&&!candidate.isSymbolicLink()&&hash(fs.readFileSync(CANDIDATE))==="ae6a5ece567545ead7b1b1cd5ea7a84264d70320d313011caafac48148d0674a","Candidate checksum mismatch");
 const names=fs.readdirSync("database/migrations",{withFileTypes:true}).filter(x=>/\.sql$/i.test(x.name));
 assert.deepEqual(names.map(x=>x.name).sort(),Object.keys(MIGRATIONS).sort());
 for(const e of names)assert(e.isFile()&&!e.isSymbolicLink()&&hash(fs.readFileSync("database/migrations/"+e.name))===MIGRATIONS[e.name],"Migration checksum mismatch");
}
function config(){
 const file=fs.lstatSync(".env.local");assert(file.isFile()&&!file.isSymbolicLink());
 const u=new URL(parseEnv(fs.readFileSync(".env.local","utf8")).DATABASE_URL??"");
 assert(["postgres:","postgresql:"].includes(u.protocol)&&["127.0.0.1","localhost"].includes(u.hostname)&&(u.port||"5432")==="5432"&&u.pathname==="/opossum_dev"&&!u.search&&!u.hash&&decodeURIComponent(u.username)===ROLE&&u.password);
 return {host:"127.0.0.1",port:5432,user:ROLE,password:decodeURIComponent(u.password),ssl:false,connectionTimeoutMillis:5000,application_name:"opossum_aio13d",statement_timeout:30000,lock_timeout:8000};
}
async function open(base,db){
 assert(db===TARGET||DBPAT.test(db),"Forbidden database target");
 const c=new Client({...base,database:db});await c.connect();
 try{const row=(await c.query("SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port,current_setting('server_version_num')::int version")).rows[0];
 assert(row.db===db&&row.role===base.user&&row.login===base.user&&row.host==="127.0.0.1"&&row.port===5432&&row.version>=160000&&row.version<170000);return c;
 }catch(e){await c.end();throw e;}
}
function expectedHistory(s){assert.deepEqual(s.history.map(x=>[String(x.version),x.description]),Object.keys(MIGRATIONS).sort().map(n=>[n.slice(0,3),n]));assert.equal(s.reconciliation.length,0);}
async function aiCounts(c){
 const rows=(await c.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename ~ '^ai_' ORDER BY tablename")).rows;
 const result={};for(const {tablename:n} of rows){assert(/^ai_[a-z0-9_]+$/.test(n));result[n]=String((await c.query('SELECT count(*) n FROM public."'+n+'"')).rows[0].n);}
 return result;
}
async function snapshot(c){
 const q=async s=>(await c.query(s)).rows;
 return {history:await q("SELECT version,description,applied_at::text applied_at FROM public.schema_migrations ORDER BY version"),
 reconciliation:await q("SELECT to_jsonb(r)::text data FROM public.schema_migration_reconciliations r ORDER BY 1"),
 relations:await q("SELECT relname,relkind,relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname LIKE 'ai_%' ORDER BY 1,2"),
 routines:await q("SELECT proname,pg_get_function_identity_arguments(p.oid) args,prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname LIKE 'ai_%' ORDER BY 1,2"),
 types:await q("SELECT typname,typtype FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND typname~'^_?ai_' ORDER BY 1,2")};
}
async function baseline(c){
 await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 try{const s=await snapshot(c);expectedHistory(s);await catalog(c);const counts=await aiCounts(c);await c.query("ROLLBACK");return {s,counts};}
 catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function install(c){
 await c.query("BEGIN");
 try{await c.query("SET LOCAL search_path=public,pg_catalog; SET LOCAL statement_timeout='90s'; SET LOCAL lock_timeout='10s'");
 await c.query("CREATE TABLE public.schema_migrations(version varchar(50) PRIMARY KEY,description text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())");
 for(const n of Object.keys(MIGRATIONS).sort()){stage="disposable migration "+n;await c.query(normalizeMigration(n,fs.readFileSync("database/migrations/"+n,"utf8")));await c.query("INSERT INTO public.schema_migrations(version,description) VALUES($1,$2)",[n.slice(0,3),n]);}
 await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");
 stage="disposable schema verification";await c.query("BEGIN READ ONLY");try{expectedHistory(await snapshot(c));await catalog(c);await c.query("ROLLBACK");}catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
 pass("Disposable database clean-installed through 088.");
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function retainedIdentity(admin){
 const rows=(await admin.query("SELECT datname,oid::text oid,pg_get_userbyid(datdba) owner,datacl::text acl FROM pg_database WHERE datname=$1",["opossum_aio12e_db_19ba5180937a"])).rows;
 assert(rows.length===1&&rows[0].oid==="156967"&&rows[0].owner===ROLE);return rows[0];
}
async function createRoles(admin,roles,created,passwords){
 for(const [k,n] of Object.entries(roles)){
  assert(rolePattern.test(n));
  let sql="CREATE ROLE "+roleId(n)+" NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS";
  if(k==="d")sql+=" NOLOGIN";
  else{passwords[k]=crypto.randomBytes(32).toString("hex");sql+=" LOGIN CONNECTION LIMIT 3 PASSWORD '"+verifier(passwords[k])+"' VALID UNTIL '"+new Date(Date.now()+2*3600000).toISOString()+"'";}
  await admin.query(sql);
  const rows=(await admin.query("SELECT oid::text oid,rolname FROM pg_roles WHERE rolname=$1",[n])).rows;
  assert(rows.length===1);created.push(rows[0]);
 }
}
async function catalogSnapshot(c){
 const s=await snapshot(c);
 const r=(await c.query("SELECT nspacl::text acl FROM pg_namespace WHERE nspname='public'")).rows[0];
 const tables=(await c.query("SELECT c.relname,c.relacl::text acl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND (c.relname~'^ai_(job|meter)_' OR c.relname IN ('users','user_sessions','workspaces','workspace_members')) AND relkind='r' ORDER BY 1")).rows;
 const columns=(await c.query("SELECT c.relname,a.attname,a.attacl::text acl FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND (c.relname~'^ai_(job|meter)_' OR c.relname IN ('users','user_sessions','workspaces','workspace_members')) AND a.attnum>0 AND NOT a.attisdropped ORDER BY 1,2")).rows;
 const routines=(await c.query("SELECT p.proname,pg_get_function_identity_arguments(p.oid) args,p.proacl::text acl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname~'^ai_(job|meter)_' ORDER BY 1,2")).rows;
 const policies=(await c.query("SELECT tablename,policyname,roles::text roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND tablename~'^ai_(job|meter)_' ORDER BY 1,2")).rows;
 assert(r);return {s,publicSchema:r.acl,tables,columns,routines,policies};
}
async function installCandidate(c,roles,rollback){
 const st=fs.lstatSync(CANDIDATE);assert(st.isFile()&&!st.isSymbolicLink());
 const sql=renderCandidate(fs.readFileSync(CANDIDATE,"utf8"),roles.d);
 await c.query("BEGIN");
 try{await c.query("SET LOCAL statement_timeout='60s'; SET LOCAL lock_timeout='5s'");await c.query(sql);
  assert.equal((await c.query("SELECT to_regnamespace('ai_runtime') IS NOT NULL ok")).rows[0].ok,true);
  await grantLogins(c,roles);await checkCatalog(c,roles);
  await c.query(rollback?"ROLLBACK":"COMMIT");
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function install090(c,roles,rollback){
 await c.query("BEGIN");
 try{
  await c.query("SET LOCAL statement_timeout='60s'; SET LOCAL lock_timeout='5s'");
  await c.query(renderCandidate(fs.readFileSync(CANDIDATE090,"utf8"),roles.d));
  await grant090Logins(c,roles);await checkCatalog090(c,roles);
  await c.query(rollback?"ROLLBACK":"COMMIT");
 }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
function childEnv(){
 const e={};for(const [k,v] of Object.entries(process.env))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|PROGRAMDATA|SYSTEMDRIVE|NUMBER_OF_PROCESSORS|OS|HOMEDRIVE|HOMEPATH)$/i.test(k))e[k]=v;
 return {...e,CI:"1",NEXT_TELEMETRY_DISABLED:"1"};
}
async function freePort(){
 await new Promise((resolve,reject)=>{const s=net.createServer();s.once("error",reject);s.listen(PORT,"127.0.0.1",()=>s.close(err=>err?reject(err):resolve()));});
}
function copySource(){
 assert(!copy&&!copyJunction&&!child,"Previous application must be cleaned up first");
 copy=fs.mkdtempSync(path.join(os.tmpdir(),"opossum-aio13d-"));
 const r=cp.spawnSync("git",["--no-optional-locks","--literal-pathspecs","-c","core.fsmonitor=false","ls-files","--cached","--others","--exclude-standard","-z"],{cwd:ROOT,encoding:"utf8",maxBuffer:16*1024*1024,windowsHide:true});
 assert.equal(r.status,0);
 const roots=new Set(["package.json","package-lock.json","tsconfig.json","next.config.ts","next-env.d.ts","postcss.config.mjs","postcss.config.js","postcss.config.cjs","tailwind.config.ts","tailwind.config.js","AGENTS.md","middleware.ts","proxy.ts"]);
 for(const rel of new Set(r.stdout.split("\0").filter(Boolean))){
  if(!(rel.startsWith("src/")||rel.startsWith("public/")||roots.has(rel)))continue;
  assert(!path.isAbsolute(rel)&&!/[\\:\x00-\x1f]/.test(rel)&&!rel.split("/").some(x=>["",".",".."].includes(x)||/^\.env(?:\.|$)|^\.npmrc$|^\.git$/i.test(x)));
  let source=ROOT;for(const [i,p] of rel.split("/").entries()){source=path.join(source,p);const st=fs.lstatSync(source);assert(!st.isSymbolicLink()&&(i===rel.split("/").length-1?st.isFile():st.isDirectory()));}
  const dest=path.join(copy,...rel.split("/"));fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest);assert.equal(hash(fs.readFileSync(source)),hash(fs.readFileSync(dest)));
 }
 const d=path.join(copy,"node_modules");fs.symlinkSync(path.join(ROOT,"node_modules"),d,process.platform==="win32"?"junction":"dir");copyJunction=true;
 assert(fs.existsSync(path.join(copy,"src/app/api/ai/orchestration/integrated-execution/route.ts"))&&!fs.existsSync(path.join(copy,".env.local")));
 pass("Exact source copied to isolated temporary application; no environment files copied.");
}
function lifecycleError(code){return Object.assign(Error(code),{code});}
function removeCopy(){
 if(!copy)return;
 assert(!child,"Refusing to remove an active app directory");
 if(copyJunction){fs.unlinkSync(path.join(copy,"node_modules"));copyJunction=false;}
 fs.rmSync(copy,{recursive:true,force:false,maxRetries:8,retryDelay:500});copy=undefined;
 pass("Temporary app copy removed.");
}
async function stopApp(){
 if(!child)return;
 const p=child,state=childState;
 if(!state.closed&&p.exitCode===null&&p.signalCode===null&&p.pid){
  if(process.platform==="win32"){
   const kill=cp.spawnSync("taskkill",["/PID",String(p.pid),"/T","/F"],{windowsHide:true,stdio:"ignore",timeout:15000});
   if(kill.error)throw lifecycleError("APP_STOP_COMMAND_FAILED");
  }else {try{process.kill(-p.pid,"SIGTERM");}catch{}}
 }
 if(!state.closed&&await deadline(state.done,30000)===-1)throw lifecycleError("APP_STOP_TIMEOUT");
 for(let i=0;i<60;i++){try{await freePort();child=undefined;childState=undefined;pass("Owned application process closed and loopback port released.");return;}catch{await pause(500);}}
 throw lifecycleError("APP_PORT_RELEASE_FAILED");
}
async function startApp(roles,passwords,db,period,enabled){
 assert(!child&&copy&&DBPAT.test(db));await freePort();childLog="";
 const env={...childEnv(),NODE_ENV:"development",APP_URL:ORIGIN,OPOSSUM_TEST_MODE:"aio13d-integrated-fixture",
  OPOSSUM_AIO13D_DISPOSABLE_DB:db,OPOSSUM_AIO13D_APP_DATABASE_URL:restrictedUrl(roles.a,passwords.a,db),OPOSSUM_AIO13D_PERIOD:period};
 if(enabled)env.OPOSSUM_AI_INTEGRATED_EXECUTION="1";
 // Never pass the owner connection string, normal DATABASE_URL, or provider credentials.
 const p=cp.spawn(process.execPath,[path.join(ROOT,"node_modules/next/dist/bin/next"),"dev","--webpack","--hostname","127.0.0.1","--port",String(PORT)],{cwd:copy,env,stdio:["ignore","pipe","pipe"],windowsHide:true,detached:process.platform!=="win32"});
 let close;const state={closed:false,exited:false,spawnError:false,done:new Promise(r=>close=r)};
 child=p;childState=state;
 const capture=b=>{if(child===p)childLog=(childLog+b.toString()).slice(-16000);};
 p.stdout.on("data",capture);p.stderr.on("data",capture);
 p.once("exit",(code,signal)=>{state.exited=true;state.exitCode=code;state.signalled=!!signal;});
 p.once("error",()=>{state.spawnError=true;state.exited=true;});
 p.once("close",(code,signal)=>{state.closed=true;state.exited=true;state.exitCode=code;state.signalled=!!signal;close(0);});
 const until=Date.now()+180000;let lastHttp=null;
 while(Date.now()<until&&!state.exited){
  try{const response=await fetch(ORIGIN+ROUTE,{method:"POST",headers:{Origin:ORIGIN,"Content-Type":"application/json"},body:JSON.stringify({version:1,action:"meter"}),redirect:"manual",signal:AbortSignal.timeout(Math.min(90000,Math.max(1,until-Date.now())))});lastHttp=response.status;await response.body?.cancel();if(lastHttp===(enabled?401:404)&&!state.exited){pass((enabled?"Enabled":"Disabled")+" isolated application listening on loopback; default-deny response verified.");return;}}catch{}
  if(!state.exited)await pause(750);
 }
 console.log("Application startup status: "+JSON.stringify({phase:enabled?"enabled":"disabled",exited:state.exited,spawn_error:state.spawnError,exit_code:Number.isInteger(state.exitCode)?state.exitCode:null,signalled:state.signalled===true,last_http_status:lastHttp}));
 throw lifecycleError(state.spawnError?"APP_SPAWN_FAILED":state.exited?"APP_EXIT_EARLY":"APP_START_TIMEOUT");
}
async function main(){
 let admin,target,owner,disposableAdmin,lockClient,db,oid,failure,baselineBefore,retainedBefore,cleaned=false;
 let roles={},created=[],passwords={},logins={};
 try{
  assert(process.argv.length===3&&process.argv[2]==="--approved-disposable-http-worker-rehearsal");source();
  const base=config(),cred=JSON.parse(Buffer.from(fs.readFileSync(0,"utf8").trim(),"base64").toString("utf8"));
  assert(/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(cred.role)&&typeof cred.password==="string"&&cred.password.length>0);
  const adminConfig={...base,user:cred.role,password:cred.password};
  stage="loopback port preflight";await freePort();
  stage="temporary app copy";copySource();
  stage="existing isolated read-only preflight";admin=await open(adminConfig,TARGET);assert((await admin.query("SELECT rolsuper FROM pg_roles WHERE rolname=current_user")).rows[0].rolsuper);
  target=await open(base,TARGET);baselineBefore=await baseline(admin);retainedBefore=await retainedIdentity(admin);expectedHistory(baselineBefore.s);
  const roleCheck=(await target.query("SELECT pg_get_userbyid(d.datdba) owner,r.rolsuper,r.rolbypassrls,r.rolcreaterole FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()")).rows[0];assert(roleCheck.owner===ROLE&&!roleCheck.rolsuper&&!roleCheck.rolbypassrls&&!roleCheck.rolcreaterole);
  pass("Existing isolated catalog/history and retained identity recorded without connecting to retained or primary DB.");
  stage="ephemeral identities";const suffix=crypto.randomBytes(6).toString("hex");
  db="opossum_aio13b_db_"+suffix;assert(DBPAT.test(db));
  roles=Object.fromEntries(["d",...Object.keys(roleSpecs)].map(k=>[k,"opossum_aio13b_"+suffix+"_"+k]));
  assert.equal((await admin.query("SELECT count(*)::int n FROM pg_roles WHERE rolname=ANY($1::text[])",[Object.values(roles)])).rows[0].n,0);
  assert.equal((await admin.query("SELECT count(*)::int n FROM pg_database WHERE datname=$1",[db])).rows[0].n,0);
  console.log("Disposable database: "+db);console.log("Ephemeral role run suffix: "+suffix);
  await admin.query('CREATE DATABASE "'+db+'" OWNER "'+ROLE+'" TEMPLATE template0');
  oid=(await admin.query("SELECT oid::text oid FROM pg_database WHERE datname=$1",[db])).rows[0].oid;
  await admin.query('REVOKE ALL ON DATABASE "'+db+'" FROM PUBLIC');
  await createRoles(admin,roles,created,passwords);
  await admin.query('GRANT CONNECT ON DATABASE "'+db+'" TO '+Object.keys(roleSpecs).map(k=>roleId(roles[k])).join(","));
  owner=await open(base,db);disposableAdmin=await open(adminConfig,db);lockClient=await open(base,db);
  stage="isolated migration baseline";await install(owner);
  // Candidate DDL and grants roll back completely, even with pre-provisioned cluster roles.
  const pristine=await catalogSnapshot(disposableAdmin);
  await check("Candidate 089 DDL, schema grants, functions and RLS policies roll back",async()=>{
   await installCandidate(disposableAdmin,roles,true);
   assert.equal((await disposableAdmin.query("SELECT to_regnamespace('ai_runtime') IS NULL ok")).rows[0].ok,true);
   assert.deepEqual(await catalogSnapshot(disposableAdmin),pristine);await catalog(disposableAdmin);
   for(const n of Object.values(roles))assert.equal((await disposableAdmin.query("SELECT count(*)::int n FROM pg_policies WHERE schemaname='public' AND $1=ANY(roles::text[])",[n])).rows[0].n,0);
  });
  await check("Candidate installs only in disposable DB; exact role, schema, RLS and function grants verified",async()=>{
   await installCandidate(disposableAdmin,roles,false);await checkCatalog(disposableAdmin,roles);expectedHistory(await snapshot(disposableAdmin));
  });
  const prior=await catalogSnapshot(disposableAdmin);
  await check("Candidate 090 and integrated grants roll back completely to exact 089 baseline",async()=>{
   await install090(disposableAdmin,roles,true);
   assert.equal((await disposableAdmin.query("SELECT to_regclass('ai_runtime.execution_proposals') IS NULL ok")).rows[0].ok,true);
   assert.deepEqual(await catalogSnapshot(disposableAdmin),prior);await checkCatalog(disposableAdmin,roles);
  });
  await check("Candidate 090 installed with exact new privilege allowlist; no legacy job bypass remains",async()=>{
   await install090(disposableAdmin,roles,false);await checkCatalog090(disposableAdmin,roles);expectedHistory(await snapshot(disposableAdmin));
  });
  stage="synthetic fixture setup";const fixture=await seed090(owner,roles);
  await check("Six actual login connections are non-owner, non-superuser, not members of executor or each other",async()=>{
   for(const [k,role] of Object.entries(roles)){
    if(k==="d")continue;
    logins[k]=await open({...base,user:role,password:passwords[k]},db);
    const r=(await logins[k].query("SELECT current_user role,session_user login,current_database() db,pg_has_role(current_user,$1,'MEMBER') executor_member,pg_has_role(current_user,$2,'MEMBER') owner_member",[roles.d,ROLE])).rows[0];
    assert(r.role===role&&r.login===role&&r.db===db&&!r.executor_member&&!r.owner_member);
    await assert.rejects(logins[k].query('SET SESSION AUTHORIZATION "'+roles.d+'"'),e=>e.code==="42501");
   }
  });
  // The HTTP and worker processes must own independent actual restricted
  // connections; release preflight connections before execution.
  for(const [k,c] of Object.entries(logins)){await c.end();delete logins[k];}
  stage="mint synthetic session cookies";const actors=await mintCookies(owner,fixture);
  stage="disabled isolated Next.js application";await startApp(roles,passwords,db,fixture.p,false);
  await check("Actual HTTP route defaults disabled even for valid fixture session",async()=>{
   assert.equal(await post(404,{actor:actors.admin,workspace:fixture.w}),"disabled");
   assert.equal((await owner.query("SELECT count(*)::int n FROM ai_runtime.execution_proposals")).rows[0].n,0);
  });
  stage="stop disabled isolated app";await stopApp();removeCopy();
  stage="fresh enabled isolated copy";copySource();
  stage="enabled isolated Next.js application";await startApp(roles,passwords,db,fixture.p,true);
  await exerciseHttp({owner,f:fixture,actors,check,runWorker:(key,mode)=>childWorker({root:ROOT,env:childEnv(),roles,passwords,db,key,mode})});
  stage="stop enabled isolated app";await stopApp();removeCopy();
  await check("Existing migration inventory stays at 088; existing isolated/retained identities and accounting untouched",async()=>{
   assert.deepEqual(await baseline(admin),baselineBefore);assert.deepEqual(await retainedIdentity(admin),retainedBefore);source();
   expectedHistory(await snapshot(disposableAdmin));await checkCatalog090(disposableAdmin,roles);
  });
 }catch(e){failure=stage+"; "+(e&&typeof e.code==="string"&&/^[0-9A-Z_]{3,30}$/.test(e.code)?"code="+e.code:e?.name==="AssertionError"?"verification assertion failed":"verification failed");}
 finally{
  try{await stopApp();}catch{failure=(failure?failure+"; ":"")+"application cleanup failed";}
  for(const c of [...Object.values(logins),lockClient,owner,disposableAdmin,target])if(c)await c.end().catch(()=>{});
  if(admin){
   try{
    if(oid){const rows=(await admin.query("SELECT oid::text oid,pg_get_userbyid(datdba) owner FROM pg_database WHERE datname=$1",[db])).rows;
     assert(rows.length===1&&rows[0].oid===oid&&rows[0].owner===ROLE&&DBPAT.test(db));
     await admin.query('DROP DATABASE "'+db+'" WITH (FORCE)');
    }
    if(db)assert.equal((await admin.query("SELECT count(*)::int n FROM pg_database WHERE datname=$1",[db])).rows[0].n,0);
    // No DROP OWNED/REASSIGN OWNED: never touch a role or dependency outside
    // this run. A dependency or changed identity is a stop requiring review.
    for(const r of created.reverse()){
     const rows=(await admin.query("SELECT oid::text oid FROM pg_roles WHERE rolname=$1",[r.rolname])).rows;
     assert(rows.length===1&&rows[0].oid===r.oid&&rolePattern.test(r.rolname));
     assert.equal((await admin.query("SELECT count(*)::int n FROM pg_auth_members WHERE member=$1::oid OR roleid=$1::oid",[r.oid])).rows[0].n,0);
     await admin.query("DROP ROLE "+roleId(r.rolname));
    }
    if(Object.keys(roles).length)assert.equal((await admin.query("SELECT count(*)::int n FROM pg_roles WHERE rolname=ANY($1::text[])",[Object.values(roles)])).rows[0].n,0);
    if(baselineBefore)assert.deepEqual(await baseline(admin),baselineBefore);if(retainedBefore)assert.deepEqual(await retainedIdentity(admin),retainedBefore);
    cleaned=true;pass("Owned disposable database and all seven ephemeral roles absent; existing isolated database and retained identity unchanged.");
   }catch{failure=(failure?failure+"; ":"")+"database/role cleanup or final baseline verification failed; preserve evidence";}
   await admin.end().catch(()=>{});
  }
  if(copy)try{removeCopy();}catch{failure=(failure?failure+"; ":"")+"temporary app cleanup failed";}
  for(const k of Object.keys(passwords))passwords[k]="";passwords={};
 }
 if(failure||!cleaned){console.log("STOP: "+(failure??"cleanup unverified"));process.exitCode=1;return;}
 assert.equal(checks,21);
 console.log("AIO13D_HTTP_WORKER_PASS "+JSON.stringify({checks,disposable_cleanup:true,ephemeral_roles_removed:7,actual_login_roles:6,candidate_089_rollback:true,candidate_090_rollback:true,existing_isolated_unchanged:true,retained_identity_unchanged:true,retained_connected:false,primary_connected:false,active_migration_history:"088",live_provider_calls:0,synthetic_meter_writes:true,unresolved_holds:0,app_cleanup:true,worker_processes_isolated:true,http_verified:true,synthetic_settled_microunits:200,production_activation:false}));
}
if(require.main===module)main().catch(()=>{console.log("STOP: Rehearsal closeout failed; review transcript.");process.exitCode=1;});
