"use strict";
// AIO.5c: disposable clean-install/real-login concurrency tests, then official isolated install.
// Admin credentials arrive via stdin (base64-encoded JSON, NOT encryption); never log or persist them.
const fs=require("node:fs"), path=require("node:path"), crypto=require("node:crypto");
const {parseEnv}=require("node:util");
const {spawnSync}=require("node:child_process");
const {Client,Pool}=require("pg");
let catalogChecks,exercise,fixtureIds;
const TARGET="opossum_dev_migration_test", BASE_ROLE="opossum_dev_user", MIGRATION="086_ai_orchestration_persistence.sql";
const TABLES=["ai_conversations","ai_messages","ai_message_contents","ai_runs","ai_run_steps","ai_context_sources","ai_run_events"];
const sha=b=>crypto.createHash("sha256").update(b).digest("hex"), uuid=crypto.randomUUID;
const assert=(v,m)=>{if(!v)throw Error(m);};
const same=(a,b,m)=>assert(JSON.stringify(a)===JSON.stringify(b),m);
const pass=m=>console.log("PASS: "+m);
const ident=s=>{assert(/^[a-z][a-z0-9_]{0,62}$/.test(s),"Unsafe generated identifier.");return '"'+s+'"';};
const brief=e=>[e.code?"SQLSTATE="+e.code:"",e.constraint?"constraint="+e.constraint:"",e.position?"position="+e.position:"",!e.code?String(e.message):""].filter(Boolean).join(" ");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const expectedHistory=()=>Object.keys(MIGRATIONS).sort().map(description=>({version:description.match(/^\d+/)[0],description}));
let stage="preflight";
function sourcePreflight(){
  for(const [file,hash] of Object.entries(PINNED))assert(sha(fs.readFileSync(file))===hash,"Baseline source hash mismatch: "+file);
  const files=fs.readdirSync("database/migrations",{withFileTypes:true}).filter(x=>/\.sql$/i.test(x.name));
  same(files.map(x=>x.name).sort(),Object.keys(MIGRATIONS).sort(),"Migration inventory changed; stop before DB work.");
  for(const f of files)assert(f.isFile()&&!f.isSymbolicLink()&&sha(fs.readFileSync(path.join("database/migrations",f.name)))===MIGRATIONS[f.name],"Migration changed: "+f.name);
  pass("All 84 migration files, AIO.5b sources and official runner exact-byte pins verified.");
}
function settings(){
  const env=parseEnv(fs.readFileSync(".env.local","utf8"));let url;
  try{url=new URL(env.DATABASE_URL);}catch{throw Error("Invalid .env.local DATABASE_URL.");}
  assert(["postgres:","postgresql:"].includes(url.protocol)&&["127.0.0.1","localhost"].includes(url.hostname)&&(url.port||"5432")==="5432"&&url.pathname==="/opossum_dev"&&!url.search&&!url.hash&&decodeURIComponent(url.username)===BASE_ROLE&&url.password,"Unexpected audited base URL. No connection opened.");
  url.hostname="127.0.0.1";url.port="5432";url.pathname="/"+TARGET;
  return{url:url.toString(),base:{host:"127.0.0.1",port:5432,ssl:false,connectionTimeoutMillis:5000,application_name:"opossum_aio5c"},password:decodeURIComponent(url.password)};
}
function consumeAdmin(){
  let a;try{a=JSON.parse(Buffer.from(fs.readFileSync(0,"utf8").trim(),"base64").toString("utf8"));}catch{throw Error("Missing administrator credential on protected stdin.");}
  assert(a&&typeof a.role==="string"&&/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(a.role)&&typeof a.password==="string"&&a.password.length>0,"Administrator role/password required.");return a;
}
async function connect(base,database,user,password,label){
  assert(database===TARGET||/^opossum_aio5c_db_[0-9a-f]{12}$/.test(database),"Forbidden database target.");
  const c=new Client({...base,database,user,password,application_name:"opossum_aio5c_"+label});
  await c.connect();
  try{
    const r=(await c.query(`SELECT current_database() AS db,current_user AS role,session_user AS session_role,host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('server_version_num')::int AS ver,pg_backend_pid() AS pid`)).rows[0];
    assert(r.db===database&&r.role===user&&r.session_role===user&&r.host==="127.0.0.1"&&r.port===5432&&r.ver>=160000&&r.ver<170000,"Database/role/server identity mismatch.");
    c.aioPid=r.pid;return c;
  }catch(e){await c.end().catch(()=>{});throw e;}
}
async function roleInfo(c,role){return (await c.query("SELECT rolname,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls,rolcanlogin,rolinherit FROM pg_roles WHERE rolname=$1",[role])).rows[0];}
async function snapshot(c){
  const q=async sql=>(await c.query(sql)).rows;
  return{history:await q("SELECT version,description,applied_at::text AS applied_at FROM public.schema_migrations ORDER BY version"),
    reconciliations:await q("SELECT to_jsonb(r)::text AS data FROM public.schema_migration_reconciliations r ORDER BY 1"),
    rels:await q("SELECT c.relname AS name,c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname ~ '^(ai_|opossum_ai_)' ORDER BY 1,2"),
    routines:await q("SELECT p.proname AS name,pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^(ai_|opossum_ai_)' ORDER BY 1,2"),
    types:await q("SELECT t.typname AS name,t.typtype AS kind FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname ~ '^_?(ai_|opossum_ai_)' ORDER BY 1,2")};
}
async function targetBaseline(c){
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try{
    await c.query("SET LOCAL statement_timeout='20s'; SET LOCAL lock_timeout='5s'; SET LOCAL search_path=pg_catalog,public; SET LOCAL timezone='UTC'");
    const r=await roleInfo(c,BASE_ROLE);assert(r&&!r.rolsuper&&!r.rolbypassrls&&!r.rolcreaterole,"Audited base role privileges changed.");
    const owner=(await c.query("SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=current_database()")).rows[0].owner;
    assert(owner===BASE_ROLE,"Isolated database ownership changed.");
    const b=await snapshot(c), ids=b.history.map(({version,description})=>({version,description}));
    same(ids,expectedHistory().slice(0,-1),"Existing isolated DB must be exactly at 085; 086 not yet installed.");
    assert(!b.reconciliations.length&&!b.rels.length&&!b.routines.length&&!b.types.length,"Unexpected reconciliation or AI object collision.");
    await c.query("ROLLBACK");pass("Existing isolated DB verified at 085, all 83 migration identities intact; no 086 collision.");return b;
  }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
function normalizeMigration(file,sql){
  const lines=sql.split(/\r?\n/),tx=lines.map((line,i)=>({i,s:line.trim().toUpperCase()})).filter(x=>/^(BEGIN|COMMIT|ROLLBACK)\s*;$/.test(x.s));
  if(!tx.length)return sql;
  assert(file==="010_project_milestones.sql"&&tx.length===2&&tx[0].s==="BEGIN;"&&tx[1].s==="COMMIT;","Unexpected standalone transaction wrapper: "+file);
  const remove=new Set(tx.map(x=>x.i));return lines.filter((_,i)=>!remove.has(i)).join("\n");
}
async function cleanInstall(c,owner){
  await c.query("SET ROLE "+ident(owner));
  const who=(await c.query("SELECT current_user AS role,session_user AS login")).rows[0];assert(who.role===owner,"Clean migration owner role not active.");
  await c.query("BEGIN");
  try{
    await c.query("SET LOCAL search_path=public,pg_catalog; SET LOCAL statement_timeout='90s'; SET LOCAL lock_timeout='10s'");
    await c.query("SELECT pg_advisory_xact_lock(20261029,1)");
    await c.query("CREATE TABLE public.schema_migrations(version varchar(50) PRIMARY KEY,description text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())");
    for(const m of expectedHistory()){
      stage="disposable clean installation "+m.description;
      const sql=normalizeMigration(m.description,fs.readFileSync(path.join("database/migrations",m.description),"utf8"));
      await c.query(sql);await c.query("INSERT INTO public.schema_migrations(version,description) VALUES($1,$2)",[m.version,m.description]);
    }
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");
    const h=await snapshot(c);same(h.history.map(({version,description})=>({version,description})),expectedHistory(),"Clean installation history mismatch.");assert(h.reconciliations.length===0,"Unexpected clean-install reconciliation.");
    pass("Clean installation: all 84 audited migration identities through 086 committed in disposable database.");
    await c.query("BEGIN");await c.query("SET LOCAL search_path=pg_catalog,public");await catalogChecks(c);await c.query("ROLLBACK");
    stage="clean-install regression (owner role rollback)";await c.query("BEGIN");await c.query("SET LOCAL search_path=pg_catalog,public; SET LOCAL row_security=on; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='5s'");
    const ids=fixtureIds();await exercise(c,ids);await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("ROLLBACK");
    // Owner cannot see arbitrary AI rows under FORCE RLS; use verified superuser later to prove empty.
    pass("83 AIO.5b owner-role behavioral checks repeated on clean installed schema, all fixtures rolled back.");
  }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
  finally{await c.query("RESET ROLE");}
}
function scram(password){
  const salt=crypto.randomBytes(16),iterations=4096,salted=crypto.pbkdf2Sync(password,salt,iterations,32,"sha256");
  const h=key=>crypto.createHmac("sha256",salted).update(key).digest();
  const stored=crypto.createHash("sha256").update(h("Client Key")).digest("base64"),server=h("Server Key").toString("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${server}`;
}
const AUTH_COLUMNS={workspaces:["id","status"],users:["id","status"],workspace_members:["workspace_id","user_id","status"],user_sessions:["id","user_id","revoked_at","expires_at"]};
const INSERT_COLUMNS={
 ai_conversations:["workspace_id","id","owner_user_id","retention_policy_version"],
 ai_messages:["workspace_id","conversation_id","id","sequence_no","role","actor_user_id","request_key"],
 ai_message_contents:["workspace_id","conversation_id","message_id","body","content_format"],
 ai_runs:["workspace_id","conversation_id","id","request_id","input_message_id","actor_user_id","task_kind","request_mode","policy_version"],
 ai_run_steps:["workspace_id","run_id","id","step_sequence","step_kind"],
 ai_context_sources:["workspace_id","run_id","id","source_sequence","source_scope","source_workspace_id","source_kind","source_id","observed_revision","sensitivity","retrieved_at","content_status"],
 ai_run_events:["workspace_id","run_id","event_sequence","event_kind","previous_state","new_state","state_version","actor_user_id","policy_version","reason_code","occurred_at"]};
const UPDATE_COLUMNS={ai_conversations:["lifecycle_status","row_version","next_message_sequence"],ai_messages:["content_state"],ai_runs:["state","state_version","output_message_id","registry_version","provider_id","model_id"],ai_run_steps:["status","reason_code"]};
async function provisionGrants(c,db,owner,runtime){
  // Scratch database only. Existing application's ACLs are not changed. No production grants.
  await c.query("BEGIN");
  try{
    await c.query(`REVOKE ALL ON DATABASE ${ident(db)} FROM PUBLIC; GRANT CONNECT ON DATABASE ${ident(db)} TO ${ident(runtime)}; REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO ${ident(runtime)}`);
    // Historical routines may have default PUBLIC execute. Deny those in scratch before granting narrowly.
    await c.query("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC; REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC; REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM PUBLIC");
    for(const [table,cols] of Object.entries(AUTH_COLUMNS))await c.query(`GRANT SELECT (${cols.join(",")}) ON public.${table} TO ${ident(runtime)}`);
    for(const table of TABLES){
      await c.query(`GRANT SELECT ON public.${table} TO ${ident(runtime)}`);
      await c.query(`GRANT INSERT (${INSERT_COLUMNS[table].join(",")}) ON public.${table} TO ${ident(runtime)}`);
      if(UPDATE_COLUMNS[table])await c.query(`GRANT UPDATE (${UPDATE_COLUMNS[table].join(",")}) ON public.${table} TO ${ident(runtime)}`);
    }
    await c.query(`GRANT DELETE ON public.ai_message_contents TO ${ident(runtime)}`);
    for(const sig of ["ai_actor_can_access(uuid,uuid)","ai_run_transition_allowed(text,text)","ai_lock_nonterminal_run(uuid,uuid)"])await c.query(`GRANT EXECUTE ON FUNCTION public.${sig} TO ${ident(runtime)}`);
    await c.query("COMMIT");
  }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
  const roles=[await roleInfo(c,owner),await roleInfo(c,runtime)];
  assert(roles.every(r=>r&&!r.rolsuper&&!r.rolcreatedb&&!r.rolcreaterole&&!r.rolreplication&&!r.rolbypassrls&&!r.rolinherit)&&!roles[0].rolcanlogin&&roles[1].rolcanlogin,"Temporary roles have unexpected privilege attributes.");
  const own=(await c.query(`SELECT c.relname AS name,pg_get_userbyid(c.relowner) AS owner,c.relrowsecurity AS rls,c.relforcerowsecurity AS forced FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY 1`,[TABLES])).rows;
  assert(own.length===7&&own.every(x=>x.owner===owner&&x.rls&&x.forced),"AI ownership/RLS mismatch.");
  const info=(await c.query("SELECT pg_has_role($1,$2,'MEMBER') AS member,has_schema_privilege($1,'public','CREATE') AS schema_create,has_database_privilege($1,current_database(),'CREATE') AS db_create,has_database_privilege($1,current_database(),'TEMP') AS temp",[runtime,owner])).rows[0];
  assert(!info.member&&!info.schema_create&&!info.db_create&&!info.temp,"Runtime can assume owner or create objects.");
  const memberships=(await c.query("SELECT count(*)::int AS n FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=$1",[runtime])).rows[0].n;assert(memberships===0,"Runtime has role memberships.");
  // Check every public application column, not just selected negative samples.
  const cols=(await c.query(`SELECT c.relname AS t,a.attname AS col,has_column_privilege($1,c.oid,a.attnum,'SELECT') AS sel,has_column_privilege($1,c.oid,a.attnum,'INSERT') AS ins,has_column_privilege($1,c.oid,a.attnum,'UPDATE') AS upd FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND a.attnum>0 AND NOT a.attisdropped`,[runtime])).rows;
  for(const x of cols){
    const sel=TABLES.includes(x.t)||Boolean(AUTH_COLUMNS[x.t]?.includes(x.col)),ins=Boolean(INSERT_COLUMNS[x.t]?.includes(x.col)),upd=Boolean(UPDATE_COLUMNS[x.t]?.includes(x.col));
    assert(x.sel===sel&&x.ins===ins&&x.upd===upd,"Unexpected effective column grant: "+x.t+"."+x.col);
  }
  const bad=(await c.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege($1,c.oid,'TRUNCATE') OR has_table_privilege($1,c.oid,'TRIGGER') OR has_table_privilege($1,c.oid,'REFERENCES') OR (has_table_privilege($1,c.oid,'DELETE') AND c.relname<>'ai_message_contents'))`,[runtime])).rows;
  assert(bad.length===0,"Runtime has dangerous table privilege.");
  const exec=(await c.query(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND has_function_privilege($1,p.oid,'EXECUTE') ORDER BY 1`,[runtime])).rows.map(x=>x.proname);
  same(exec,["ai_actor_can_access","ai_lock_nonterminal_run","ai_run_transition_allowed"],"Unexpected executable public functions.");
  pass("Separate NOLOGIN owner and real restricted LOGIN; all effective public column/function grants checked; no owner membership, DDL, TEMP, TRUNCATE or business write privilege.");
}
async function fixtures(c){
  const ids={w1:uuid(),w2:uuid(),u1:uuid(),u2:uuid(),s1:uuid(),s2:uuid(),c:uuid(),other:uuid(),rA:uuid(),rB:uuid(),archive:uuid(),reverse:uuid(),rollback:uuid(),m1:uuid(),m2:uuid(),r:uuid(),request:uuid()};
  await c.query("BEGIN");
  try{
    for(const w of [ids.w1,ids.w2])await c.query("INSERT INTO public.workspaces(id,name,slug) VALUES($1,'AIO5c synthetic',$2)",[w,"aio5c-"+w]);
    for(const u of [ids.u1,ids.u2])await c.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,'AIO5c synthetic',clock_timestamp())",[u,u+"@aio5c.invalid"]);
    for(const [w,u] of [[ids.w1,ids.u1],[ids.w1,ids.u2],[ids.w2,ids.u1]])await c.query("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')",[w,u]);
    for(const [s,u] of [[ids.s1,ids.u1],[ids.s2,ids.u2]])await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[s,u,crypto.randomBytes(32).toString("hex")]);
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");return ids;
  }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}
}
async function setContext(c,w,u,s){await c.query("SELECT set_config('opossum.ai_workspace_id',$1,true),set_config('opossum.ai_user_id',$2,true),set_config('opossum.ai_session_id',$3,true)",[w||"",u||"",s||""]);}
async function begin(c,w,u,s){await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");await c.query("SET LOCAL search_path=pg_catalog,public; SET LOCAL row_security=on; SET LOCAL statement_timeout='20s'; SET LOCAL lock_timeout='12s'; SET LOCAL idle_in_transaction_session_timeout='60s'");await setContext(c,w,u,s);}
async function commit(c){await c.query("SET CONSTRAINTS ALL IMMEDIATE");await c.query("COMMIT");}
async function rollback(c){await c.query("ROLLBACK");}
async function tx(c,w,u,s,fn){await begin(c,w,u,s);try{const r=await fn();await commit(c);return r;}catch(e){await rollback(c).catch(()=>{});throw e;}}
async function count(c,t,where="",params=[]){return Number((await c.query(`SELECT count(*)::int AS n FROM public.${t}${where?" WHERE "+where:""}`,params)).rows[0].n);}
async function conv(c,w,id,u){await c.query("INSERT INTO public.ai_conversations(workspace_id,id,owner_user_id,retention_policy_version) VALUES($1,$2,$3,'aio5c-synthetic-v1')",[w,id,u]);}
async function append(c,w,conversation,m,seq,u,role="user"){
  await c.query("INSERT INTO public.ai_messages(workspace_id,conversation_id,id,sequence_no,role,actor_user_id) VALUES($1,$2,$3,$4,$5,$6)",[w,conversation,m,seq,role,role==="user"?u:null]);
  await c.query("INSERT INTO public.ai_message_contents(workspace_id,conversation_id,message_id,body,content_format) VALUES($1,$2,$3,'synthetic body','plain_text')",[w,conversation,m]);
}
async function run(c,w,conversation,r,req,m,u){await c.query("INSERT INTO public.ai_runs(workspace_id,conversation_id,id,request_id,input_message_id,actor_user_id,task_kind,request_mode,policy_version) VALUES($1,$2,$3,$4,$5,$6,'advisory_question','advisor','aio5c-synthetic-policy')",[w,conversation,r,req,m,u]);}
async function denied(c,label,code,fn){
  await c.query("SAVEPOINT aio5c_expected_denial");let error;try{await fn();}catch(e){error=e;}
  await c.query("ROLLBACK TO SAVEPOINT aio5c_expected_denial");await c.query("RELEASE SAVEPOINT aio5c_expected_denial");
  assert(error&&error.code===code,label+": expected "+code+", got "+(error?brief(error):"success"));pass(label+" ("+code+")");
}
async function restrictionTests(c,admin,ids,owner,runtime){
  const {w1,w2,u1,u2,s1,s2}=ids;
  const role=(await c.query("SELECT current_user AS role,session_user AS login")).rows[0];assert(role.role===runtime&&role.login===runtime,"Not a genuine runtime login.");
  await tx(c,"","","",async()=>{
    for(const t of TABLES)assert(await count(c,t)===0,"Missing context did not deny "+t);
    await denied(c,"Actual runtime missing-context insert denied","42501",()=>conv(c,w1,uuid(),u1));
    await denied(c,"Runtime cannot assume migration owner","42501",()=>c.query("SET ROLE "+ident(owner)));
    await denied(c,"Runtime cannot alter AI RLS","42501",()=>c.query("ALTER TABLE public.ai_conversations DISABLE ROW LEVEL SECURITY"));
    await denied(c,"Runtime cannot create public objects","42501",()=>c.query("CREATE TABLE public.ai5c_forbidden(id int)"));
    await denied(c,"Runtime cannot create schema","42501",()=>c.query("CREATE SCHEMA ai5c_forbidden"));
    await denied(c,"Runtime cannot create temp table","42501",()=>c.query("CREATE TEMP TABLE ai5c_forbidden(id int)"));
    await denied(c,"Runtime cannot read session token hashes","42501",()=>c.query("SELECT token_hash FROM public.user_sessions LIMIT 1"));
    await denied(c,"Runtime cannot read user email","42501",()=>c.query("SELECT email FROM public.users LIMIT 1"));
    await denied(c,"Runtime cannot read projects","42501",()=>c.query("SELECT * FROM public.projects LIMIT 1"));
    await denied(c,"Runtime cannot read migration history","42501",()=>c.query("SELECT * FROM public.schema_migrations"));
    await denied(c,"Runtime cannot mutate membership","42501",()=>c.query("UPDATE public.workspace_members SET status='suspended' WHERE workspace_id=$1",[w1]));
    await denied(c,"Runtime cannot truncate AI receipts","42501",()=>c.query("TRUNCATE public.ai_run_events"));
  });
  await tx(c,w1,u1,s1,async()=>{
    for(const id of [ids.c,ids.rA,ids.rB,ids.archive,ids.reverse,ids.rollback])await conv(c,w1,id,u1);
    await append(c,w1,ids.rA,ids.m1,1,u1);await append(c,w1,ids.rB,ids.m2,1,u1);
    await denied(c,"Runtime cannot create another owner's conversation","42501",()=>conv(c,w1,uuid(),u2));
    await denied(c,"Runtime cannot create another workspace conversation","42501",()=>conv(c,w2,uuid(),u1));
    await denied(c,"Runtime cannot edit immutable owner column","42501",()=>c.query("UPDATE public.ai_conversations SET owner_user_id=$1 WHERE id=$2",[u2,ids.c]));
    await denied(c,"Runtime cannot edit raw message body","42501",()=>c.query("UPDATE public.ai_message_contents SET body='changed' WHERE message_id=$1",[ids.m1]));
    await denied(c,"Runtime cannot permanently delete messages","42501",()=>c.query("DELETE FROM public.ai_messages WHERE id=$1",[ids.m1]));
    await denied(c,"Runtime cannot delete body without redaction","23514",()=>c.query("DELETE FROM public.ai_message_contents WHERE message_id=$1",[ids.m1]));
    await denied(c,"Runtime cannot skip message sequence","23514",()=>append(c,w1,ids.c,uuid(),2,u1));
    assert(await count(c,"ai_conversations")===6,"Creator should see six conversations.");
  });pass("Restricted runtime can commit valid private conversations and atomic message pairs using only column grants.");
  await tx(c,w1,u2,s2,async()=>{
    await conv(c,w1,ids.other,u2);await append(c,w1,ids.other,uuid(),1,u2);
    assert(await count(c,"ai_conversations")===1&&await count(c,"ai_messages")===1,"Other owner leaked private rows.");
    await denied(c,"Other workspace owner cannot append to private conversation","23503",()=>append(c,w1,ids.c,uuid(),1,u2));
    const r=await c.query("UPDATE public.ai_conversations SET lifecycle_status='archived',row_version=row_version+1 WHERE id=$1 RETURNING id",[ids.c]);assert(r.rows.length===0,"Other owner updated private conversation.");
  });pass("Same-workspace administrator/owner cannot view or update another creator's rows.");
  await tx(c,w2,u1,s1,async()=>{await conv(c,w2,ids.c,u1);await append(c,w2,ids.c,uuid(),1,u1);assert(await count(c,"ai_conversations")===1&&await count(c,"ai_messages")===1,"Cross-workspace coincident identifier leaked.");});pass("Same user and conversation UUID in second workspace remain isolated.");
  for(const ctx of [[w1,u1,s2],["bad",u1,s1],[w1,u1,""]])await tx(c,...ctx,async()=>{for(const t of TABLES)assert(await count(c,t)===0,"Wrong/malformed actor context leaked rows.");});pass("Wrong session and malformed/missing UUID context deny all seven tables.");
  await tx(c,w1,u1,s1,async()=>{await denied(c,"Runtime row_security=off cannot bypass forced RLS","42501",async()=>{await c.query("SET LOCAL row_security=off");await count(c,"ai_conversations");});});
  // Actual committed authorization-row changes, observed on a real runtime connection.
  for(const check of [
    {off:"UPDATE public.workspace_members SET status='suspended' WHERE workspace_id=$1 AND user_id=$2",on:"UPDATE public.workspace_members SET status='active' WHERE workspace_id=$1 AND user_id=$2",p:[w1,u1],label:"Suspended committed membership"},
    {off:"UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",on:"UPDATE public.user_sessions SET revoked_at=NULL WHERE id=$1",p:[s1],label:"Revoked committed session"},
    {off:"UPDATE public.user_sessions SET expires_at=created_at+interval '1 microsecond' WHERE id=$1",on:"UPDATE public.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",p:[s1],label:"Expired committed session"},
    {off:"UPDATE public.users SET status='disabled' WHERE id=$1",on:"UPDATE public.users SET status='active' WHERE id=$1",p:[u1],label:"Disabled committed user"},
    {off:"UPDATE public.workspaces SET status='suspended' WHERE id=$1",on:"UPDATE public.workspaces SET status='active' WHERE id=$1",p:[w1],label:"Suspended committed workspace"}
  ]){
    await admin.query(check.off,check.p);try{await tx(c,w1,u1,s1,async()=>{for(const t of TABLES)assert(await count(c,t)===0,check.label+" leaked rows.");});}finally{await admin.query(check.on,check.p);}
    await tx(c,w1,u1,s1,async()=>assert(await count(c,"ai_conversations")===6,"Reactivated scope not restored."));pass(check.label+" denies all seven tables, reactivation restores private scope.");
  }
}
async function restrictedLifecycle(c,ids){
  const {w1,u1,s1}=ids,r=uuid(),step=uuid(),source=uuid(),assistant=uuid();
  await tx(c,w1,u1,s1,async()=>{
    await run(c,w1,ids.rB,r,uuid(),ids.m2,u1);
    await c.query("UPDATE public.ai_runs SET state='planning',state_version=2 WHERE id=$1",[r]);
    await c.query("INSERT INTO public.ai_run_steps(workspace_id,run_id,id,step_sequence,step_kind) VALUES($1,$2,$3,1,'planning')",[w1,r,step]);
    await c.query("UPDATE public.ai_run_steps SET status='running' WHERE id=$1",[step]);
    await c.query("UPDATE public.ai_run_steps SET status='succeeded',reason_code='success' WHERE id=$1",[step]);
    await c.query("INSERT INTO public.ai_context_sources(workspace_id,run_id,id,source_sequence,source_scope,source_kind,source_id,sensitivity,retrieved_at,content_status) VALUES($1,$2,$3,1,'shared','industry_reference','synthetic-reference','public',clock_timestamp(),'initial_foundation_requires_domain_review')",[w1,r,source]);
    await c.query("INSERT INTO public.ai_context_sources(workspace_id,run_id,id,source_sequence,source_scope,source_workspace_id,source_kind,source_id,sensitivity,retrieved_at,content_status) VALUES($1,$2,$3,2,'workspace',$1,'knowledge_record',$4,'workspace_private',clock_timestamp(),'active_workspace_record_unreviewed')",[w1,r,uuid(),uuid()]);
    await denied(c,"Runtime cannot alter recorded provenance","42501",()=>c.query("UPDATE public.ai_context_sources SET source_id='changed' WHERE id=$1",[source]));
    await denied(c,"Runtime cannot forge duplicate transition receipt","23505",()=>c.query("INSERT INTO public.ai_run_events(workspace_id,run_id,event_sequence,event_kind,previous_state,new_state,state_version,actor_user_id,policy_version,reason_code,occurred_at) SELECT workspace_id,run_id,event_sequence,event_kind,previous_state,new_state,state_version,actor_user_id,policy_version,reason_code,occurred_at FROM public.ai_run_events WHERE run_id=$1 AND state_version=2",[r]));
    await c.query("UPDATE public.ai_runs SET state='awaiting_model',state_version=3,registry_version='synthetic',provider_id='fake',model_id='fake-test' WHERE id=$1",[r]);
    await c.query("UPDATE public.ai_runs SET state='validating',state_version=4 WHERE id=$1",[r]);
    await append(c,w1,ids.rB,assistant,2,u1,"assistant");
    await c.query("UPDATE public.ai_runs SET state='completed',state_version=5,output_message_id=$1 WHERE id=$2",[assistant,r]);
    await c.query("UPDATE public.ai_messages SET content_state='redacted' WHERE id=$1",[assistant]);
    await c.query("DELETE FROM public.ai_message_contents WHERE message_id=$1",[assistant]);
  });
  await tx(c,w1,u1,s1,async()=>{
    assert(await count(c,"ai_run_steps","run_id=$1 AND status='succeeded'",[r])===1,"Restricted step commit failed.");
    assert(await count(c,"ai_context_sources","run_id=$1",[r])===2,"Restricted provenance commit failed.");
    assert(await count(c,"ai_run_events","run_id=$1",[r])===5,"Restricted receipt count mismatch.");
    assert(await count(c,"ai_message_contents","message_id=$1",[assistant])===0,"Restricted redaction failed.");
  });
  pass("Restricted role successfully commits valid operations across all seven AI tables, with immutable provenance and automatic receipts.");
}

// A query must actually be blocked by the intended backend. No timing-only assertion.
async function waitBlocked(observer,blocker,waiter,pending){
  for(let i=0;i<100;i++){
    if(pending.done)throw Error("Contending operation finished before an observed lock wait.");
    const r=(await observer.query("SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked",[blocker.aioPid,waiter.aioPid])).rows[0];
    if(r.blocked)return;await sleep(40);
  }throw Error("Expected backend lock wait was not observed.");
}
function pending(fn){const p={done:false,result:null};p.promise=Promise.resolve().then(fn).then(value=>{p.result={value};},error=>{p.result={error};}).finally(()=>{p.done=true;});return p;}
async function awaitResult(p,expected){await p.promise;const e=p.result.error;if(expected){assert(e&&e.code===expected,"Expected concurrent SQLSTATE "+expected+", got "+(e?brief(e):"success"));return;}if(e)throw e;return p.result.value;}
async function race(a,b,observer,ids,label,first,second,finish,expected,after){
  const {w1,u1,s1}=ids;let p;
  try{
    await begin(a,w1,u1,s1);await begin(b,w1,u1,s1);
    await first();p=pending(second);await waitBlocked(observer,a,b,p);
    if(finish==="rollback")await rollback(a);else await commit(a);
    const r=await awaitResult(p,expected);
    if(expected)await rollback(b);else await commit(b);
    if(after)await after(r);
    pass(label+" (observed exact backend lock wait; "+(expected||"committed/CAS")+")");
  }catch(e){await rollback(a).catch(()=>{});if(p)await p.promise;await rollback(b).catch(()=>{});throw e;}
}
async function concurrency(a,b,observer,ids){
 const {w1,u1,s1,c}=ids;
 assert(a.aioPid!==b.aioPid,"Concurrency requires two backend connections.");
 await race(a,b,observer,ids,"Concurrent stale message sequence rejected",()=>append(a,w1,c,uuid(),1,u1),()=>append(b,w1,c,uuid(),1,u1),"commit","23514",async()=>{
   await tx(a,w1,u1,s1,async()=>{assert(await count(a,"ai_messages","conversation_id=$1",[c])===1,"Duplicate message committed.");await append(a,w1,c,uuid(),2,u1);});
 });
 await race(a,b,observer,ids,"Locked fresh sequence allocation succeeds after competing append",()=>append(a,w1,c,uuid(),3,u1),async()=>{
   const n=(await b.query("SELECT next_message_sequence FROM public.ai_conversations WHERE workspace_id=$1 AND id=$2 FOR UPDATE",[w1,c])).rows[0].next_message_sequence;
   assert(Number(n)===4,"Fresh sequence not observed.");await append(b,w1,c,uuid(),Number(n),u1);
 },"commit",null,async()=>await tx(a,w1,u1,s1,async()=>{
   const r=(await a.query("SELECT sequence_no::int AS n FROM public.ai_messages WHERE conversation_id=$1 ORDER BY sequence_no",[c])).rows.map(x=>x.n);same(r,[1,2,3,4],"Committed sequences not gap-free.");
 }));
 await race(a,b,observer,ids,"Duplicate request ID across concurrent conversations commits once",()=>run(a,w1,ids.rA,ids.r,ids.request,ids.m1,u1),()=>run(b,w1,ids.rB,uuid(),ids.request,ids.m2,u1),"commit","23505",async()=>await tx(a,w1,u1,s1,async()=>{
   assert(await count(a,"ai_runs","request_id=$1",[ids.request])===1&&await count(a,"ai_run_events","run_id=$1",[ids.r])===1,"Replay produced duplicate run/events.");
 }));
 const cas=x=>x.query("UPDATE public.ai_runs SET state='planning',state_version=2 WHERE workspace_id=$1 AND id=$2 AND state_version=1 RETURNING id",[w1,ids.r]);
 await race(a,b,observer,ids,"Concurrent run state CAS commits one transition",async()=>assert((await cas(a)).rows.length===1,"First CAS failed."),()=>cas(b),"commit",null,async r=>{
   assert(r.rows.length===0,"Stale CAS unexpectedly updated a run.");await tx(a,w1,u1,s1,async()=>assert(await count(a,"ai_run_events","run_id=$1",[ids.r])===2,"CAS duplicate events."));
 });
 await race(a,b,observer,ids,"Direct stale run version rejected after concurrent transition",()=>a.query("UPDATE public.ai_runs SET state='awaiting_model',state_version=3,registry_version='synthetic',provider_id='fake',model_id='fake-test' WHERE id=$1",[ids.r]),()=>b.query("UPDATE public.ai_runs SET state='failed',state_version=3 WHERE id=$1",[ids.r]),"commit","23514",async()=>await tx(a,w1,u1,s1,async()=>assert(await count(a,"ai_run_events","run_id=$1",[ids.r])===3,"Stale version event leak.")));
 await race(a,b,observer,ids,"Archive wins against a concurrent append",()=>a.query("UPDATE public.ai_conversations SET lifecycle_status='archived',row_version=row_version+1 WHERE id=$1",[ids.archive]),()=>append(b,w1,ids.archive,uuid(),1,u1),"commit","23514",async()=>await tx(a,w1,u1,s1,async()=>assert(await count(a,"ai_messages","conversation_id=$1",[ids.archive])===0,"Append survived archive.")));
 const reverseMessage=uuid(),reverseRun=uuid();await tx(a,w1,u1,s1,()=>append(a,w1,ids.reverse,reverseMessage,1,u1));
 await race(a,b,observer,ids,"Run-start wins against concurrent conversation archive",()=>run(a,w1,ids.reverse,reverseRun,uuid(),reverseMessage,u1),()=>b.query("UPDATE public.ai_conversations SET lifecycle_status='archived',row_version=row_version+1 WHERE id=$1",[ids.reverse]),"commit","23514",async()=>await tx(a,w1,u1,s1,async()=>assert(await count(a,"ai_conversations","id=$1 AND lifecycle_status='active'",[ids.reverse])===1,"Active run archived.")));
 await race(a,b,observer,ids,"Rolled-back append releases lock without consuming sequence",()=>append(a,w1,ids.rollback,uuid(),1,u1),()=>append(b,w1,ids.rollback,uuid(),1,u1),"rollback",null,async()=>await tx(a,w1,u1,s1,async()=>{
   assert(await count(a,"ai_messages","conversation_id=$1 AND sequence_no=1",[ids.rollback])===1,"Rollback left duplicate/gap.");
   assert(await count(a,"ai_conversations","id=$1 AND next_message_sequence=2",[ids.rollback])===1,"Rollback sequence not restored.");
 }));
 const assistant=uuid();await tx(a,w1,u1,s1,async()=>{
   await a.query("UPDATE public.ai_runs SET state='validating',state_version=4 WHERE id=$1",[ids.r]);await append(a,w1,ids.rA,assistant,2,u1,"assistant");
   await a.query("UPDATE public.ai_runs SET state='completed',state_version=5,output_message_id=$1 WHERE id=$2",[assistant,ids.r]);
   assert(await count(a,"ai_run_events","run_id=$1",[ids.r])===5,"Runtime did not emit five events.");
   await denied(a,"Runtime cannot directly rewrite event receipt","42501",()=>a.query("UPDATE public.ai_run_events SET reason_code='run_accepted' WHERE run_id=$1",[ids.r]));
   await denied(a,"Runtime cannot directly delete event receipt","42501",()=>a.query("DELETE FROM public.ai_run_events WHERE run_id=$1",[ids.r]));
   await a.query("UPDATE public.ai_messages SET content_state='redacted' WHERE id=$1",[ids.m1]);await a.query("DELETE FROM public.ai_message_contents WHERE message_id=$1",[ids.m1]);
 });
 await tx(a,w1,u1,s1,async()=>{assert(await count(a,"ai_messages","id=$1 AND content_state='redacted'",[ids.m1])===1&&await count(a,"ai_message_contents","message_id=$1",[ids.m1])===0,"Committed runtime redaction failed.");});
 pass("Restricted runtime completes run with automatic receipts and commits controlled redaction.");
}
async function poolTest(config,ids){
 const pool=new Pool({...config,max:1,idleTimeoutMillis:30000,connectionTimeoutMillis:5000});pool.on("error",()=>{});let c;
 try{
   c=await pool.connect();const pid=(await c.query("SELECT pg_backend_pid() AS pid,current_database() AS db,current_user AS role,session_user AS login")).rows[0];assert(pid.db===config.database&&pid.role===config.user&&pid.login===config.user,"Pool connection identity mismatch.");
   await tx(c,ids.w1,ids.u1,ids.s1,async()=>assert(await count(c,"ai_conversations")===6,"Pool creator scope missing."));c.release();c=null;
   c=await pool.connect();assert((await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid===pid.pid,"Pool did not reuse the same backend.");
   for(const t of TABLES)assert(await count(c,t)===0,"Committed transaction leaked pool context into "+t);
   await begin(c,ids.w1,ids.u2,ids.s2);assert(await count(c,"ai_conversations")===1,"Pool next user scope leaked.");await rollback(c);c.release();c=null;
   c=await pool.connect();assert((await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid===pid.pid,"Pool backend changed.");for(const t of TABLES)assert(await count(c,t)===0,"Rolled-back transaction leaked pool context into "+t);
   await tx(c,ids.w2,ids.u1,ids.s1,async()=>assert(await count(c,"ai_conversations")===1,"Pool second workspace scope leaked."));
   pass("Same pg.Pool backend reused across COMMIT, ROLLBACK, users and workspaces; transaction-local context did not leak.");
 }finally{if(c){await rollback(c).catch(()=>{});c.release();}await pool.end();}
}
async function verifyScratchEmpty(c){for(const t of TABLES)assert(await count(c,t)===0,"AIO.5b repeat rehearsal fixture remained: "+t);}
async function disposable(base,admin,adminCred){
 const tag=crypto.randomBytes(6).toString("hex"),db="opossum_aio5c_db_"+tag,owner="opossum_aio5c_owner_"+tag,runtime="opossum_aio5c_runtime_"+tag;
 const password=crypto.randomBytes(36).toString("base64url"),passwordVerifier=scram(password),expiry=new Date(Date.now()+45*60*1000).toISOString();
 let dbCreated=false,ownerCreated=false,runtimeCreated=false,dbOid=null,ownerOid=null,runtimeOid=null,scratch,a,b,failed=null;
 const absent=async()=>{
   const r=(await admin.query("SELECT (SELECT count(*)::int FROM pg_database WHERE datname=$1) AS db,(SELECT count(*)::int FROM pg_roles WHERE rolname=ANY($2::text[])) AS roles",[db,[owner,runtime]])).rows[0];assert(r.db===0&&r.roles===0,"Disposable name collision or cleanup incomplete.");
 };
 try{
   stage="temporary scratch role/database creation";await absent();console.log("Disposable database: "+db);console.log("Temporary NOLOGIN owner: "+owner);console.log("Temporary runtime login: "+runtime);
   await admin.query(`CREATE ROLE ${ident(owner)} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);ownerCreated=true;
   ownerOid=(await admin.query("SELECT oid::text AS oid FROM pg_roles WHERE rolname=$1",[owner])).rows[0].oid;
   await admin.query(`CREATE ROLE ${ident(runtime)} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 6 PASSWORD '${passwordVerifier}' VALID UNTIL '${expiry}'`);runtimeCreated=true;
   runtimeOid=(await admin.query("SELECT oid::text AS oid FROM pg_roles WHERE rolname=$1",[runtime])).rows[0].oid;
   await admin.query(`CREATE DATABASE ${ident(db)} OWNER ${ident(owner)} TEMPLATE template0`);dbCreated=true;
   dbOid=(await admin.query("SELECT oid::text AS oid FROM pg_database WHERE datname=$1",[db])).rows[0].oid;
   // Revoke scratch DB public connect/temp immediately; do not alter any other database or global auth config.
   await admin.query(`REVOKE ALL ON DATABASE ${ident(db)} FROM PUBLIC`);
   scratch=await connect(base,db,adminCred.role,adminCred.password,"scratch_admin");
   pass("Fresh template0 database and temporary roles verified on loopback; no customer database copied.");
   await cleanInstall(scratch,owner);await verifyScratchEmpty(scratch);
   stage="restricted role grant and verification";await provisionGrants(scratch,db,owner,runtime);
   const ids=await fixtures(scratch);
   // Real independent LOGIN credentials, never SET ROLE from an administrator session.
   a=await connect(base,db,runtime,password,"runtime_a");b=await connect(base,db,runtime,password,"runtime_b");
   stage="real restricted runtime authorization";await restrictionTests(a,scratch,ids,owner,runtime);await restrictedLifecycle(a,ids);
   stage="restricted multi-connection concurrency";await concurrency(a,b,scratch,ids);
   stage="pg.Pool context cleanup";await poolTest({...base,database:db,user:runtime,password,application_name:"opossum_aio5c_pool"},ids);
   pass("Disposable clean-install, authorization, concurrency and pool verification finished.");
 }catch(e){failed=new Error(stage+": "+brief(e));}
 finally{
   for(const c of [a,b,scratch])if(c){await c.query("ROLLBACK").catch(()=>{});await c.end().catch(()=>{});}
   try{
     stage="verified disposable cleanup";
     if(dbCreated){const r=(await admin.query("SELECT oid::text AS oid,pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=$1",[db])).rows[0];assert(r&&dbOid&&r.oid===dbOid&&r.owner===owner,"Disposable database identity changed; refusing DROP.");await admin.query(`DROP DATABASE ${ident(db)} WITH (FORCE)`);}
     for(const [created,name,oid] of [[runtimeCreated,runtime,runtimeOid],[ownerCreated,owner,ownerOid]])if(created){const r=(await admin.query("SELECT oid::text AS oid FROM pg_roles WHERE rolname=$1",[name])).rows[0];assert(r&&oid&&r.oid===oid,"Temporary role identity changed; refusing DROP.");await admin.query("DROP ROLE "+ident(name));}
     await absent();pass("Only generated disposable database and roles removed; absence confirmed.");
   }catch(e){failed=new Error((failed?failed.message+"; ":"")+"cleanup incomplete: "+brief(e)+". Inspect named scratch objects; do not rerun blindly.");}
 }
 if(failed)throw failed;
}
function officialRunner(url,dry){
 // URL passed to child process is already isolated; --migration-test is mandatory. No primary URL or fallback.
 const env={...process.env,DATABASE_URL:url};delete env.NODE_OPTIONS;
 const args=["scripts/run-migrations.mjs","--migration-test",...(dry?["--dry-run"]:[])];
 const result=spawnSync(process.execPath,args,{env,cwd:process.cwd(),encoding:"utf8",timeout:180000,maxBuffer:4*1024*1024,windowsHide:true});
 const output=(String(result.stdout||"")+"\n"+String(result.stderr||"")).replace(/postgres(?:ql)?:\/\/[^\s'"<>]+/gi,"[redacted DB URL]");
 console.log(output.trim());
 assert(!result.error&&result.status===0,"Official runner failed ("+(dry?"dry run":"install")+"). Inspect target history before retry.");
 assert(output.includes("Connected database: "+TARGET)&&output.includes(dry?"DRY RUN SUCCESS":"SUCCESS: All migrations committed."),"Official runner did not report expected isolated target/success.");
}
async function main(){
 let admin,baseClient,adminCred;
 try{
   assert(process.argv.length===2,"Unexpected argument.");sourcePreflight();({catalogChecks,exercise,fixtureIds}=require("./aio5b-rehearsal.cjs"));const s=settings();adminCred=consumeAdmin();
   stage="isolated admin authentication/preflight";
   admin=await connect(s.base,TARGET,adminCred.role,adminCred.password,"admin");
   const ar=await roleInfo(admin,adminCred.role);assert(ar&&ar.rolsuper&&ar.rolcanlogin,"Local PostgreSQL administrator superuser required only for temporary database/role setup and cleanup.");
   baseClient=await connect(s.base,TARGET,BASE_ROLE,s.password,"migration_owner");const before=await targetBaseline(baseClient);
   stage="official isolated dry run";officialRunner(s.url,true);same(await targetBaseline(baseClient),before,"Official dry run changed isolated history/schema.");
   await disposable(s.base,admin,adminCred);
   // Reconfirm source and exact history after scratch work and immediately before the official runner.
   stage="post-scratch isolated baseline reconfirmation";sourcePreflight();same(await targetBaseline(baseClient),before,"Existing isolated DB changed during scratch verification.");
   stage="official isolated installation";sourcePreflight();officialRunner(s.url,false);
   stage="installed isolated database post-check";
   await admin.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   try{
     await admin.query("SET LOCAL search_path=pg_catalog,public; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='5s'; SET LOCAL timezone='UTC'");
     const after=await snapshot(admin);same(after.history.slice(0,-1),before.history,"Historical applied rows changed.");
     same(after.history.map(({version,description})=>({version,description})),expectedHistory(),"Installed history is not exactly through 086.");same(after.reconciliations,before.reconciliations,"Reconciliation history changed.");
     await catalogChecks(admin);
     const own=(await admin.query(`SELECT relname AS name,pg_get_userbyid(relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])`,[TABLES])).rows;
     assert(own.length===7&&own.every(x=>x.owner===BASE_ROLE),"Installed isolated migration ownership unexpected.");
     for(const t of TABLES)assert(await count(admin,t)===0,"Unexpected committed rows in installed AI table "+t);
     await admin.query("ROLLBACK");
   }catch(e){await admin.query("ROLLBACK").catch(()=>{});throw e;}
   pass("Isolated DB now at 086 (84 applied); prior history and timestamps unchanged; all seven installed AI tables empty and FORCE RLS present.");
   console.log("AIO.5c CONTROLLED ISOLATED INSTALLATION, AUTHORIZATION AND CONCURRENCY PASS");
   console.log("Production/API/runtime provisioning remains disabled; actual non-owner role was temporary and tested in disposable database only.");
 }catch(e){throw Error(stage+": "+brief(e));}
 finally{if(baseClient)await baseClient.end().catch(()=>{});if(admin)await admin.end().catch(()=>{});if(adminCred)adminCred.password="";}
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
  "086_ai_orchestration_persistence.sql": "ecabd9fbc4ab1a6f695712621b32a6d5d45b1c7e5678c252b140c6263bb3d3b7"
};
const PINNED={
  "scripts/run-migrations.mjs": "84d3943e6a28fa8b9c7804889ce59f56fd3403434e18a7acc412e2407a22716f",
  "scripts/ai/aio5b-rehearsal.cjs": "a283f2442a89ca8d43971677013058668cbe23b55c06dea66fb9fbe77f3ec160",
  "docs/OPSM-AIO-5b-persistence-migration-rehearsal.md": "e5289e2671c8ccedc97a3cc1e2ef3e4ac247a5d20159d96ac9042f133206d5f4"
};
module.exports={restrictionTests,restrictedLifecycle,provisionGrants,fixtures,cleanInstall,normalizeMigration,concurrency,poolTest};
if(require.main===module)main().catch(e=>{console.error("FAIL: "+e.message);process.exitCode=1;});
