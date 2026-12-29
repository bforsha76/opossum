"use strict";
// Real local isolated PostgreSQL rehearsal; no provider calls, no primary connection.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const {parseEnv} = require("node:util");
const DATABASE = "opossum_dev_migration_test";
const ROLE = "opossum_dev_user";
const MIGRATION = "086_ai_orchestration_persistence.sql";
const TABLES = ["ai_conversations","ai_messages","ai_message_contents","ai_runs","ai_run_steps","ai_context_sources","ai_run_events"];
const CORE = ["workspaces","users","workspace_members","user_sessions","schema_migrations","schema_migration_reconciliations"];
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function assert(ok,message){if(!ok)throw new Error(message);}
function same(a,b,message){assert(JSON.stringify(a)===JSON.stringify(b),message);}
function pass(label){console.log("PASS: "+label);}
function errorInfo(e){
  return ["code="+(e.code||"n/a"),e.constraint?"constraint="+e.constraint:"",e.position?"position="+e.position:"",!e.code?String(e.message):""].filter(Boolean).join(" ");
}
function readInventory(){
  const folder=path.resolve("database/migrations");
  const entries=fs.readdirSync(folder,{withFileTypes:true}).filter(e=>/\.sql$/i.test(e.name));
  const expected={...HISTORICAL,[MIGRATION]:MIGRATION_HASH};
  same(entries.map(e=>e.name).sort(),Object.keys(expected).sort(),"Migration inventory diverged from audited baseline plus 086.");
  for(const e of entries){
    assert(e.isFile()&&!e.isSymbolicLink(),"Unexpected migration file type: "+e.name);
    assert(sha(fs.readFileSync(path.join(folder,e.name)))===expected[e.name],"Migration SHA256 mismatch: "+e.name);
  }
  assert(sha(fs.readFileSync("scripts/run-migrations.mjs"))===RUNNER_HASH,"Migration runner changed since audit; stop and review.");
  pass("Exact 001–085 audited migration bytes, new 086 bytes, and audited runner hash verified.");
  return fs.readFileSync(path.join(folder,MIGRATION),"utf8");
}
function connection(){
  // Parse this specific file rather than let ambient DATABASE_URL override it.
  const env=parseEnv(fs.readFileSync(".env.local","utf8"));
  let url;
  try{url=new URL(env.DATABASE_URL);}catch{throw new Error("Missing/malformed .env.local DATABASE_URL.");}
  assert(["postgres:","postgresql:"].includes(url.protocol)&&["127.0.0.1","localhost"].includes(url.hostname)&&
     (url.port||"5432")==="5432"&&url.pathname==="/opossum_dev"&&!url.search&&!url.hash&&decodeURIComponent(url.username)===ROLE&&url.password,
    "Unexpected audited base URL/role. No database connection opened.");
  return {host:"127.0.0.1",port:5432,database:DATABASE,user:ROLE,password:decodeURIComponent(url.password),ssl:false,
    connectionTimeoutMillis:5000,application_name:"opossum_aio_5b_rollback_rehearsal"};
}
async function verifyTarget(client,readOnly){
  const r=(await client.query(`SELECT current_database() AS db,current_user AS role,session_user AS session_role,
    host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('server_version_num')::int AS version,
    current_setting('transaction_read_only') AS readonly,pg_get_userbyid(d.datdba) AS database_owner,
    a.rolsuper,a.rolbypassrls,a.rolcreaterole
    FROM pg_database d JOIN pg_roles a ON a.rolname=current_user WHERE d.datname=current_database()`)).rows[0];
  assert(r&&r.db===DATABASE&&r.host==="127.0.0.1"&&r.port===5432&&r.role===ROLE&&r.session_role===ROLE&&
    r.database_owner===ROLE&&r.version>=160000&&r.version<170000&&!r.rolsuper&&!r.rolbypassrls&&!r.rolcreaterole&&
    r.readonly===(readOnly?"on":"off"),"Unexpected isolated database identity, PostgreSQL version, privileges or transaction mode.");
  pass("Verified "+DATABASE+" at 127.0.0.1:5432, PostgreSQL 16, audited non-superuser owner role, "+(readOnly?"read-only":"transactional")+" mode.");
}
async function snapshot(client){
  const rows=async(sql,params=[]) => (await client.query(sql,params)).rows;
  return {
    history:await rows("SELECT version,description,applied_at::text FROM public.schema_migrations ORDER BY version"),
    reconciliations:await rows("SELECT to_jsonb(r)::text AS data FROM public.schema_migration_reconciliations r ORDER BY 1"),
    relations:await rows("SELECT c.relname AS name,c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname ~ '^(ai_|opossum_ai_)' ORDER BY 1,2"),
    routines:await rows("SELECT p.proname AS name,pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^(ai_|opossum_ai_)' ORDER BY 1,2"),
    types:await rows("SELECT t.typname AS name,t.typtype AS kind FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname ~ '^_?(ai_|opossum_ai_)' ORDER BY 1,2")
  };
}
function checkBaseline(before){
  const expected=Object.keys(HISTORICAL).sort().map(description=>({version:description.match(/^\d+/)[0],description}));
  same(before.history.map(({version,description})=>({version,description})),expected,"Isolated history differs from all 83 audited files through 085. No migration run.");
  assert(before.reconciliations.length===0,"Unexpected isolated history reconciliation records.");
  assert(before.relations.length===0&&before.routines.length===0&&before.types.length===0,"AI object collision or already installed migration. No migration run.");
  pass("Isolated history matches 83 exact migration identities; 086 absent; no AI relation/routine/type collisions.");
}
async function catalogChecks(client){
  const list = (await client.query(`SELECT c.relname AS name,c.relrowsecurity AS rls,c.relforcerowsecurity AS forced,
     pg_get_userbyid(c.relowner) AS owner, EXISTS(SELECT 1 FROM aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee=0) AS public_acl
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname=ANY($1::text[]) ORDER BY 1`,[TABLES])).rows;
  same(list.map(x=>x.name),[...TABLES].sort(),"Expected seven AI tables.");
  assert(list.every(x=>x.rls&&x.forced&&!x.public_acl),"RLS, FORCE RLS, or PUBLIC table ACL mismatch.");
  pass("All seven tables have enabled and forced RLS; no PUBLIC table grants.");
  const policies=(await client.query(`SELECT tablename,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY 1`,[TABLES])).rows;
  assert(policies.length===7&&policies.every(p=>p.cmd==="ALL"&&p.qual&&p.with_check),"Missing USING/WITH CHECK creator policy.");
  const pk=(await client.query(`SELECT c.relname AS name,pg_get_constraintdef(k.oid) AS def FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND k.contype='p' ORDER BY 1`,[TABLES])).rows;
  assert(pk.length===7&&pk.every(x=>x.def.startsWith("PRIMARY KEY (workspace_id, ")),"Tenant primary key missing.");
  const fk=(await client.query(`SELECT c.relname AS name,rc.relname AS target,k.confdeltype AS del,pg_get_constraintdef(k.oid) AS def,k.convalidated AS validated
      FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class rc ON rc.oid=k.confrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND k.contype='f' ORDER BY 1,2,4`,[TABLES])).rows;
  assert(fk.length===13&&fk.every(x=>x.del==='r'&&x.validated),"Missing validated RESTRICT foreign keys.");
  const aiFks=fk.filter(x=>TABLES.includes(x.target));
  assert(aiFks.length===8&&aiFks.every(x=>x.def.startsWith("FOREIGN KEY (workspace_id, ")&&x.def.includes("REFERENCES "+x.target+"(workspace_id, ")),"Tenant-qualified referenced and referencing FK missing.");
  assert(fk.filter(x=>x.name==='ai_runs'&&x.target==='ai_messages').length===2&&fk.filter(x=>x.name==='ai_runs'&&x.target==='ai_messages').every(x=>x.def.includes("(workspace_id, conversation_id,")),"Same-conversation input/output FK missing.");
  const noUnsafe=(await client.query(`SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname ~ '^ai_' AND (p.prosecdef OR EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0))`)).rows[0].n;
  assert(noUnsafe===0,"Unsafe SECURITY DEFINER function or PUBLIC function execute grant.");
  pass("Composite keys, validated non-cascading FKs, USING/WITH CHECK policies, and invoker-only non-PUBLIC functions.");
}

// Same behavioral suite is usable with a disposable PostgreSQL-compatible test harness.
async function exercise(client,ids){
  const q=(sql,params=[])=>client.query(sql,params);
  const count=async(sql,params=[])=>Number((await q(sql,params)).rows[0].n);
  const flush=async()=>{await q("SET CONSTRAINTS ALL IMMEDIATE"); await q("SET CONSTRAINTS ALL DEFERRED");};
  let tests=0;
  async function ok(label,fn){await fn();tests++;pass(label);}
  async function denied(label,code,fn){
    await q("SAVEPOINT aio5b_expected_failure");let err;
    try{await fn();}catch(e){err=e;}
    await q("ROLLBACK TO SAVEPOINT aio5b_expected_failure");await q("RELEASE SAVEPOINT aio5b_expected_failure");
    assert(err&&err.code===code,label+": expected SQLSTATE "+code+", received "+(err?errorInfo(err):"success"));
    tests++;pass(label+" ("+code+")");
  }
  const {w1,w2,u1,u2,s1,s2,c1,c2,c3,m1,m2,m3,m4,r1,req,step,source}=ids;
  const key=crypto.randomUUID;
  const context=async(w,u,s)=>{await q("SELECT set_config('opossum.ai_workspace_id',$1,true),set_config('opossum.ai_user_id',$2,true),set_config('opossum.ai_session_id',$3,true)",[w,u,s]);};
  const conv=(w,c,u)=>q("INSERT INTO public.ai_conversations(workspace_id,id,owner_user_id,retention_policy_version) VALUES($1,$2,$3,'synthetic-aio5b-v1')",[w,c,u]);
  const message=(w,c,m,seq,role,actor,requestKey=null)=>q("INSERT INTO public.ai_messages(workspace_id,conversation_id,id,sequence_no,role,actor_user_id,request_key) VALUES($1,$2,$3,$4,$5,$6,$7)",[w,c,m,seq,role,actor,requestKey]);
  const body=(w,c,m,value="synthetic message",format="plain_text")=>q("INSERT INTO public.ai_message_contents(workspace_id,conversation_id,message_id,body,content_format) VALUES($1,$2,$3,$4,$5)",[w,c,m,value,format]);
  const append=async(w,c,m,seq,role,actor,requestKey=null)=>{await message(w,c,m,seq,role,actor,requestKey);await body(w,c,m);await flush();};
  const run=(w,c,r,request,m,u,task="advisory_question",mode="advisor")=>q("INSERT INTO public.ai_runs(workspace_id,conversation_id,id,request_id,input_message_id,actor_user_id,task_kind,request_mode,policy_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'synthetic-policy-v1')",[w,c,r,request,m,u,task,mode]);
  const state=(next,version,output=null,routing=false)=>q(`UPDATE public.ai_runs SET state=$1,state_version=$2,output_message_id=$3${routing?",registry_version='synthetic-registry-v1',provider_id='fake',model_id='fake-test'":""} WHERE workspace_id=$4 AND id=$5`,[next,version,output,w1,r1]);
  const shared=(id,sequence,sourceId="synthetic-reference",revision=null)=>q(`INSERT INTO public.ai_context_sources(workspace_id,run_id,id,source_sequence,source_scope,source_kind,source_id,observed_revision,sensitivity,retrieved_at,content_status) VALUES($1,$2,$3,$4,'shared','industry_reference',$5,$6,'public',clock_timestamp(),'initial_foundation_requires_domain_review')`,[w1,r1,id,sequence,sourceId,revision]);
  const workspaceSource=(runId,workspace,scope,sensitivity)=>q(`INSERT INTO public.ai_context_sources(workspace_id,run_id,id,source_sequence,source_scope,source_workspace_id,source_kind,source_id,sensitivity,retrieved_at,content_status) VALUES($1,$2,$3,3,'workspace',$4,'knowledge_record',$5,$6,clock_timestamp(),'active_workspace_record_unreviewed')`,[workspace,runId,key(),scope,key(),sensitivity]);
  const assertRows=async(table,n)=>assert(await count(`SELECT count(*)::int AS n FROM public.${table}`)===n,"Unexpected visible row count in "+table);
  await ok("Synthetic fixture creation (two users, two workspaces, three memberships, two sessions)",async()=>{
    for(const [w,n] of [[w1,"A"],[w2,"B"]])await q("INSERT INTO public.workspaces(id,name,slug) VALUES($1,$2,$3)",[w,"AIO5b synthetic "+n,"aio5b-"+w]);
    for(const [u,n] of [[u1,"A"],[u2,"B"]])await q("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,$3,clock_timestamp())",[u,u+"@aio5b.invalid","AIO5b synthetic "+n]);
    for(const [w,u] of [[w1,u1],[w1,u2],[w2,u1]])await q("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')",[w,u]);
    for(const [s,u] of [[s1,u1],[s2,u2]])await q("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[s,u,crypto.randomBytes(32).toString("hex")]);
    await flush();
  });
  await ok("Missing context sees no rows in all seven AI tables",async()=>{await context("","","");for(const t of TABLES)await assertRows(t,0);});
  await denied("Missing-context conversation insert denied","42501",()=>conv(w1,c1,u1));
  await ok("Malformed UUID context denies safely without cast error",async()=>{await context("not-a-uuid",u1,s1);await assertRows("ai_conversations",0);});
  await context(w1,u1,s1);
  await denied("Creator cannot create another user's private conversation","42501",()=>conv(w1,c1,u2));
  await denied("Cannot create conversation for a different workspace","42501",()=>conv(w2,c1,u1));
  await ok("Create two private conversations and establish initial versions",async()=>{
    await conv(w1,c1,u1);await conv(w1,c2,u1);await assertRows("ai_conversations",2);
    assert(await count("SELECT count(*)::int AS n FROM public.ai_conversations WHERE row_version=1 AND next_message_sequence=1 AND lifecycle_status='active'")===2,"Bad initial metadata.");
  });
  await denied("Conversation identity is immutable","23514",()=>q("UPDATE public.ai_conversations SET id=$1,row_version=2 WHERE id=$2",[key(),c1]));
  await denied("Counter cannot advance without an appended message","23514",()=>q("UPDATE public.ai_conversations SET next_message_sequence=2,row_version=2 WHERE id=$1",[c1]));
  await denied("Conversation retention expiry not enabled","23514",()=>q("INSERT INTO public.ai_conversations(workspace_id,id,owner_user_id,retention_policy_version,content_purge_after) VALUES($1,$2,$3,'synthetic',clock_timestamp()+interval '1 day')",[w1,key(),u1]));
  await denied("Message without body rejected by deferred constraint","23514",async()=>{await message(w1,c1,m1,1,"user",u1);await flush();});
  await denied("Deferred body integrity fails closed if actor context changes before validation","23514",async()=>{await message(w1,c1,m1,1,"user",u1);await body(w1,c1,m1);await context(w1,u2,s2);await flush();});
  await denied("Message sequence gap rejected","23514",()=>message(w1,c1,m1,2,"user",u1));
  await denied("User message actor must be private conversation creator","23514",()=>message(w1,c1,m1,1,"user",u2));
  const messageReq=key();
  await ok("Atomic message body append increments sequence and optimistic version",async()=>{
    await append(w1,c1,m1,1,"user",u1,messageReq);await append(w1,c2,m2,1,"user",u1);
    assert(await count("SELECT count(*)::int AS n FROM public.ai_conversations WHERE id=$1 AND next_message_sequence=2 AND row_version=2",[c1])===1,"Counter/version did not advance.");
    await assertRows("ai_messages",2);await assertRows("ai_message_contents",2);
  });
  await denied("Duplicate message request key within conversation","23505",()=>message(w1,c1,key(),2,"user",u1,messageReq));
  await denied("Cross-conversation message content binding rejected","23503",()=>body(w1,c2,m1));
  await denied("Message body byte bound enforced","23514",async()=>{await message(w1,c1,key(),2,"user",u1);const n=(await q("SELECT id FROM public.ai_messages WHERE conversation_id=$1 AND sequence_no=2",[c1])).rows[0].id;await body(w1,c1,n,"x".repeat(64001));});
  await denied("Invalid bounded JSON content rejected","22P02",async()=>{const n=key();await message(w1,c1,n,2,"user",u1);await body(w1,c1,n,"{","bounded_json");});
  await denied("Message identity cannot be rewritten","23514",()=>q("UPDATE public.ai_messages SET role='assistant',actor_user_id=NULL WHERE id=$1",[m1]));
  await denied("Existing message body cannot be edited","23514",()=>q("UPDATE public.ai_message_contents SET body='changed' WHERE message_id=$1",[m1]));
  await denied("Content deletion without metadata redaction denied","23514",()=>q("DELETE FROM public.ai_message_contents WHERE message_id=$1",[m1]));
  await denied("Cross-conversation run input rejected","23503",()=>run(w1,c1,r1,req,m2,u1));
  await denied("Draft action run persistence disabled","23514",()=>run(w1,c1,r1,req,m1,u1,"draft_action_proposal","draft"));
  await ok("Create accepted run and automatic event version 1",async()=>{await run(w1,c1,r1,req,m1,u1);await assertRows("ai_runs",1);await assertRows("ai_run_events",1);
    assert(await count("SELECT count(*)::int AS n FROM public.ai_run_events WHERE run_id=$1 AND state_version=1 AND new_state='accepted' AND previous_state IS NULL",[r1])===1,"Missing acceptance receipt.");});
  await denied("Duplicate workspace request identity","23505",()=>run(w1,c1,key(),req,m1,u1));
  await denied("Archive blocked while run active","23514",()=>q("UPDATE public.ai_conversations SET lifecycle_status='archived',row_version=row_version+1 WHERE id=$1",[c1]));
  await denied("Input redaction blocked while run active","23514",()=>q("UPDATE public.ai_messages SET content_state='redacted' WHERE id=$1",[m1]));
  await denied("Run cannot skip accepted to validating","23514",()=>state("validating",2));
  await denied("Run version must increment exactly once","23514",()=>state("planning",3));
  await ok("Run advances to planning; automatic ordered receipt",async()=>{await state("planning",2);await assertRows("ai_run_events",2);});
  await denied("Run request identity is immutable","23514",()=>q("UPDATE public.ai_runs SET request_id=$1,state='failed',state_version=3 WHERE id=$2",[key(),r1]));
  await ok("Create pending step and move to running",async()=>{await q("INSERT INTO public.ai_run_steps(workspace_id,run_id,id,step_sequence,step_kind) VALUES($1,$2,$3,1,'planning')",[w1,r1,step]);await q("UPDATE public.ai_run_steps SET status='running' WHERE id=$1",[step]);});
  await denied("Run cannot terminate with unfinished steps","23514",()=>state("failed",3));
  await denied("Step cannot record arbitrary raw diagnostic code","23514",()=>q("UPDATE public.ai_run_steps SET status='failed',reason_code='raw diagnostic text' WHERE id=$1",[step]));
  await ok("Step succeeds with bounded receipt and server timestamps",async()=>{await q("UPDATE public.ai_run_steps SET status='succeeded',reason_code='success' WHERE id=$1",[step]);assert(await count("SELECT count(*)::int AS n FROM public.ai_run_steps WHERE id=$1 AND started_at IS NOT NULL AND finished_at>=started_at",[step])===1,"Step timestamps missing.");});
  await denied("Step terminal state immutable","23514",()=>q("UPDATE public.ai_run_steps SET status='running',reason_code=NULL WHERE id=$1",[step]));
  await ok("Shared and workspace provenance are reference-only",async()=>{await shared(source,1);await workspaceSource(r1,w1,w1,"workspace_private");await assertRows("ai_context_sources",2);});
  await denied("Null-revision source deduplication","23505",()=>shared(key(),2));
  await denied("Provenance cannot claim another workspace","23514",()=>workspaceSource(r1,w1,w2,"workspace_private"));
  await denied("Restricted provenance not enabled","23514",()=>workspaceSource(r1,w1,w1,"restricted"));
  await denied("Source metadata is immutable","23514",()=>q("UPDATE public.ai_context_sources SET source_id='different' WHERE id=$1",[source]));
  await denied("Routing binding required at awaiting_model","23514",()=>state("awaiting_model",3));
  await ok("Route binding and validation advance run",async()=>{await state("awaiting_model",3,null,true);await state("validating",4);await assertRows("ai_run_events",4);});
  await denied("Action awaiting_approval state remains disabled","23514",()=>state("awaiting_approval",5));
  await denied("Completed output cannot be user message","23514",()=>state("completed",5,m1));
  await ok("Append synthetic assistant outputs to each conversation",async()=>{await append(w1,c1,m3,2,"assistant",null);await append(w1,c2,m4,2,"assistant",null);});
  await denied("Assistant message cannot start a user run","23514",()=>run(w1,c1,key(),key(),m3,u1));
  await denied("Cross-conversation run output rejected","23503",()=>state("completed",5,m4));
  await ok("Completed run binds its own assistant output and five ordered receipts",async()=>{
    await state("completed",5,m3);await assertRows("ai_run_events",5);
    same((await q("SELECT new_state FROM public.ai_run_events WHERE run_id=$1 ORDER BY event_sequence",[r1])).rows.map(x=>x.new_state),["accepted","planning","awaiting_model","validating","completed"],"Receipt sequence mismatch.");
    assert(await count("SELECT count(*)::int AS n FROM public.ai_runs WHERE id=$1 AND state='completed' AND terminal_at IS NOT NULL AND output_message_id=$2",[r1,m3])===1,"Completion binding missing.");
  });
  await denied("Terminal run cannot be advanced","23514",()=>state("failed",6));
  await denied("Duplicate transition receipt rejected","23505",()=>q("INSERT INTO public.ai_run_events(workspace_id,run_id,id,event_sequence,event_kind,previous_state,new_state,state_version,actor_user_id,policy_version,reason_code,occurred_at) SELECT workspace_id,run_id,$1,event_sequence,event_kind,previous_state,new_state,state_version,actor_user_id,policy_version,reason_code,occurred_at FROM public.ai_run_events WHERE run_id=$2 AND state_version=5",[key(),r1]));
  await denied("Run event rewrite blocked","23514",()=>q("UPDATE public.ai_run_events SET reason_code='run_accepted' WHERE run_id=$1",[r1]));
  await denied("Run event deletion blocked","23514",()=>q("DELETE FROM public.ai_run_events WHERE run_id=$1",[r1]));
  await denied("Run event truncate blocked","23514",()=>q("TRUNCATE public.ai_run_events"));
  await denied("Cannot append step to terminal run","23514",()=>q("INSERT INTO public.ai_run_steps(workspace_id,run_id,id,step_sequence,step_kind) VALUES($1,$2,$3,2,'completion')",[w1,r1,key()]));
  await denied("Cannot append provenance to terminal run","23514",()=>shared(key(),2,"new-reference"));
  await denied("Half-redaction rejected by deferred pair constraint","23514",async()=>{await q("UPDATE public.ai_messages SET content_state='redacted' WHERE id=$1",[m1]);await flush();});
  await ok("Atomic redaction removes body and retains minimal immutable message metadata",async()=>{await q("UPDATE public.ai_messages SET content_state='redacted' WHERE id=$1",[m1]);await q("DELETE FROM public.ai_message_contents WHERE message_id=$1",[m1]);await flush();assert(await count("SELECT count(*)::int AS n FROM public.ai_messages WHERE id=$1 AND content_state='redacted' AND redacted_at IS NOT NULL",[m1])===1,"Missing redaction metadata.");assert(await count("SELECT count(*)::int AS n FROM public.ai_message_contents WHERE message_id=$1",[m1])===0,"Body retained.");});
  await denied("Redacted content cannot be reinserted","23514",()=>body(w1,c1,m1));
  await denied("Redacted metadata cannot return to present","23514",()=>q("UPDATE public.ai_messages SET content_state='present' WHERE id=$1",[m1]));
  await denied("Redacted message cannot start new run","23514",()=>run(w1,c1,key(),key(),m1,u1));
  await ok("Archive inactive conversation",async()=>{await q("UPDATE public.ai_conversations SET lifecycle_status='archived',row_version=row_version+1 WHERE id=$1",[c1]);assert(await count("SELECT count(*)::int AS n FROM public.ai_conversations WHERE id=$1 AND lifecycle_status='archived' AND archived_at IS NOT NULL",[c1])===1,"Archive missing.");});
  await denied("Archived conversation rejects appends","23514",()=>message(w1,c1,key(),3,"user",u1));
  await denied("Archived conversation rejects run creation","23514",()=>run(w1,c1,key(),key(),m1,u1));
  await ok("Explicit restoration retains sequence and history",async()=>{await q("UPDATE public.ai_conversations SET lifecycle_status='active',row_version=row_version+1 WHERE id=$1",[c1]);assert(await count("SELECT count(*)::int AS n FROM public.ai_conversations WHERE id=$1 AND lifecycle_status='active' AND archived_at IS NULL AND next_message_sequence=3",[c1])===1,"Restore failed.");await assertRows("ai_run_events",5);});
  await denied("Permanent conversation deletion disabled","23514",()=>q("DELETE FROM public.ai_conversations WHERE id=$1",[c1]));
  await denied("Permanent message deletion disabled","23514",()=>q("DELETE FROM public.ai_messages WHERE id=$1",[m1]));
  await flush();
  await ok("Wrong user/session combination denies all seven tables",async()=>{await context(w1,u1,s2);for(const t of TABLES)await assertRows(t,0);});
  await denied("FORCE RLS prevents row_security=off from silently reading private data","42501",async()=>{await q("SET LOCAL row_security=off");await assertRows("ai_conversations",0);});
  await ok("Other owner in same workspace cannot read creator's records",async()=>{await context(w1,u2,s2);await conv(w1,c3,u2);await assertRows("ai_conversations",1);for(const t of TABLES.slice(1))await assertRows(t,0);});
  await denied("Other workspace owner cannot append to private conversation","23503",()=>message(w1,c1,key(),3,"user",u2));
  await ok("Invisible private row update has no effect",async()=>{const r=await q("UPDATE public.ai_conversations SET lifecycle_status='archived',row_version=row_version+1 WHERE id=$1 RETURNING id",[c1]);assert(r.rows.length===0,"Other owner modified private conversation.");});
  await ok("Same user in another workspace sees only that workspace, even with coincident UUID",async()=>{await context(w2,u1,s1);await conv(w2,c1,u1);await append(w2,c1,m1,1,"user",u1);await assertRows("ai_conversations",1);await assertRows("ai_messages",1);await assertRows("ai_message_contents",1);for(const t of ["ai_runs","ai_run_steps","ai_context_sources","ai_run_events"])await assertRows(t,0);});
  await denied("Cross-workspace attempt to attach run to another tenant's input","23503",()=>run(w2,c1,key(),key(),m3,u1));
  await ok("Same request ID allowed in a different workspace without sharing history",async()=>{await run(w2,c1,r1,req,m1,u1);await assertRows("ai_runs",1);await assertRows("ai_run_events",1);await flush();});
  await ok("Return to original workspace restores only its records",async()=>{await context(w1,u1,s1);await assertRows("ai_conversations",2);await assertRows("ai_messages",4);await assertRows("ai_message_contents",3);await assertRows("ai_runs",1);await assertRows("ai_run_steps",1);await assertRows("ai_context_sources",2);await assertRows("ai_run_events",5);});
  await ok("Suspended synthetic membership denies every AI table",async()=>{await q("UPDATE public.workspace_members SET status='suspended' WHERE workspace_id=$1 AND user_id=$2",[w1,u1]);for(const t of TABLES)await assertRows(t,0);await q("UPDATE public.workspace_members SET status='active' WHERE workspace_id=$1 AND user_id=$2",[w1,u1]);await assertRows("ai_conversations",2);});
  await ok("Revoked synthetic session denies every AI table",async()=>{await q("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[s1]);for(const t of TABLES)await assertRows(t,0);await q("UPDATE public.user_sessions SET revoked_at=NULL WHERE id=$1",[s1]);await assertRows("ai_conversations",2);});
  await ok("Expired synthetic session denies every AI table",async()=>{await q("UPDATE public.user_sessions SET expires_at=created_at+interval '1 microsecond' WHERE id=$1",[s1]);for(const t of TABLES)await assertRows(t,0);await q("UPDATE public.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[s1]);await assertRows("ai_conversations",2);});
  await ok("Disabled synthetic user denies every AI table",async()=>{await q("UPDATE public.users SET status='disabled' WHERE id=$1",[u1]);for(const t of TABLES)await assertRows(t,0);await q("UPDATE public.users SET status='active' WHERE id=$1",[u1]);await assertRows("ai_conversations",2);});
  await ok("Suspended synthetic workspace denies every AI table",async()=>{await q("UPDATE public.workspaces SET status='suspended' WHERE id=$1",[w1]);for(const t of TABLES)await assertRows(t,0);await q("UPDATE public.workspaces SET status='active' WHERE id=$1",[w1]);await assertRows("ai_conversations",2);});
  await flush();await context("","","");
  await ok("Cleared actor context denies all seven tables after successful writes",async()=>{for(const t of TABLES)await assertRows(t,0);});
  console.log("PASS: "+tests+" isolated behavioral checks.");
  return tests;
}
function fixtureIds(){return Object.fromEntries("w1 w2 u1 u2 s1 s2 c1 c2 c3 m1 m2 m3 m4 r1 req step source".split(" ").map(k=>[k,crypto.randomUUID()]));}
async function verifyFixtureAbsence(client,ids){
  for(const [table,sql,values] of [
    ["workspaces","id=ANY($1::uuid[])",[ids.w1,ids.w2]],
    ["users","id=ANY($1::uuid[])",[ids.u1,ids.u2]],
    ["workspace_members","workspace_id=ANY($1::uuid[])",[ids.w1,ids.w2]],
    ["user_sessions","id=ANY($1::uuid[])",[ids.s1,ids.s2]]]){
    const result=await client.query(`SELECT count(*)::int AS n FROM public.${table} WHERE ${sql}`,[values]);
    assert(result.rows[0].n===0,"Synthetic fixture survived rollback in "+table);
  }
}
async function main(){
  let client,connected=false,inTx=false,before=null,stage="file/connection preflight",failure=null;
  const ids=fixtureIds();
  try{
    assert(process.argv.length===2,"This rehearsal accepts no arguments; no commit/install mode exists.");
    const sql=readInventory(), config=connection();
    const {Client}=require("pg");client=new Client(config);await client.connect();connected=true;
    stage="verified isolated transaction";await client.query("BEGIN");inTx=true;
    await client.query("SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='5s'; SET LOCAL idle_in_transaction_session_timeout='90s'; SET LOCAL search_path=pg_catalog,public; SET LOCAL row_security=on");
    await verifyTarget(client,false);
    // Same advisory transaction lock and history identity convention as audited official runner.
    await client.query("SELECT pg_advisory_xact_lock(20261029,1)");
    const core=(await client.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND c.relkind='r'",[CORE])).rows;
    assert(core.length===CORE.length,"Core relation missing.");
    const defaults=(await client.query("SELECT count(*)::int AS n FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace WHERE d.defaclnamespace=0 OR n.nspname='public'")).rows[0].n;
    assert(defaults===0,"Default ACL baseline changed; review before rehearsal.");
    before=await snapshot(client);checkBaseline(before);
    stage="transactional migration SQL";await client.query(sql);pass("Migration 086 executed inside uncommitted isolated transaction.");
    await client.query("INSERT INTO public.schema_migrations(version,description) VALUES('086',$1)",[MIGRATION]);
    await client.query("SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED");
    stage="catalog verification";await catalogChecks(client);
    stage="synthetic structural/behavioral tests";await exercise(client,ids);
    stage="history identity within rehearsal";
    const history=(await snapshot(client)).history;
    same(history.slice(0,-1),before.history,"Previous migration history changed within rehearsal.");
    assert(history.length===before.history.length+1&&history.at(-1).version==="086"&&history.at(-1).description===MIGRATION,"Rehearsal history row missing.");
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");pass("Deferred constraints validated; uncommitted history contains only new 086.");
  }catch(e){failure=new Error(stage+": "+errorInfo(e));}
  finally{
    if(connected&&inTx){try{await client.query("ROLLBACK");inTx=false;pass("Explicit ROLLBACK completed; no COMMIT path exists.");}catch(e){failure=new Error((failure?failure.message+"; ":"")+"rollback failed: "+errorInfo(e));}}
    if(connected&&before&&!inTx){
      try{
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");inTx=true;
        await client.query("SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='5s'; SET LOCAL search_path=pg_catalog,public; SET LOCAL row_security=on");
        await verifyTarget(client,true);
        same(await snapshot(client),before,"Post-rollback schema/history metadata mismatch.");
        await verifyFixtureAbsence(client,ids);
        await client.query("ROLLBACK");inTx=false;pass("Post-rollback history (including applied timestamps/reconciliations), AI objects and synthetic fixture absence verified.");
      }catch(e){failure=new Error((failure?failure.message+"; ":"")+"post-rollback verification: "+errorInfo(e));}
    }
    if(connected){if(inTx){try{await client.query("ROLLBACK");}catch{/* disconnect aborts open transaction */}}await client.end();}
  }
  if(failure)throw failure;
  console.log("AIO.5b ISOLATED TRANSACTIONAL REHEARSAL PASS (NOT INSTALLED)");
}

// Audited migration identities/hashes, generated from AIO.5a report.
const HISTORICAL = {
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
  "085_vendor_catalog_projection.sql": "3fc541ba6b0ad3a5a610cb30b0b9e8a087be61f837b645c70dd85c3f0c42c7f0"
};
const RUNNER_HASH = "84d3943e6a28fa8b9c7804889ce59f56fd3403434e18a7acc412e2407a22716f";
const MIGRATION_HASH = "ecabd9fbc4ab1a6f695712621b32a6d5d45b1c7e5678c252b140c6263bb3d3b7";
module.exports={catalogChecks,exercise,fixtureIds};
if(require.main===module)main().catch(e=>{console.error("FAIL: "+e.message);process.exitCode=1;});
