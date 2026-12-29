"use strict";
const fs=require("node:fs"),crypto=require("node:crypto"),{parseEnv}=require("node:util");
const DB="opossum_dev_migration_test",ROLE="opossum_dev_user",MIG="087_ai_durable_job_foundation.sql";
const assert=(x,m)=>{if(!x)throw Error(m);};
const equal=(a,b,m)=>assert(JSON.stringify(a)===JSON.stringify(b),m);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const id=()=>crypto.randomUUID();
const pass=s=>console.log("PASS: "+s);
function config(){
 const stat=fs.lstatSync(".env.local");
 assert(stat.isFile()&&!stat.isSymbolicLink(),"Expected regular .env.local");
 let url;try{url=new URL(parseEnv(fs.readFileSync(".env.local","utf8")).DATABASE_URL);}catch{throw Error("Invalid local database configuration");}
 assert(["postgres:","postgresql:"].includes(url.protocol)&&["localhost","127.0.0.1"].includes(url.hostname)&&
 (url.port||"5432")==="5432"&&url.pathname==="/opossum_dev"&&!url.search&&!url.hash&&decodeURIComponent(url.username)===ROLE&&url.password,
 "Unexpected base DB URL; no connection.");
 return {host:"127.0.0.1",port:5432,database:DB,user:ROLE,password:decodeURIComponent(url.password),ssl:false,connectionTimeoutMillis:5000,application_name:"opossum_aio8b_rollback"};
}
async function target(c,readOnly){
 const r=(await c.query("SELECT current_database() db,current_user role,session_user session_role,host(inet_server_addr()) host,inet_server_port() port,current_setting('server_version_num')::int version,current_setting('transaction_read_only') readonly,pg_get_userbyid(d.datdba) owner,a.rolsuper,a.rolbypassrls,a.rolcreaterole FROM pg_database d JOIN pg_roles a ON a.rolname=current_user WHERE d.datname=current_database()")).rows[0];
 assert(r.db===DB&&r.role===ROLE&&r.session_role===ROLE&&r.host==="127.0.0.1"&&r.port===5432&&r.version>=160000&&r.version<170000&&r.readonly===(readOnly?"on":"off")&&r.owner===ROLE&&!r.rolsuper&&!r.rolbypassrls&&!r.rolcreaterole,"Isolated target/owner/version verification failed.");
}
async function snapshot(c){
 const q=async s=>(await c.query(s)).rows;
 return {history:await q("SELECT version,description,applied_at::text FROM public.schema_migrations ORDER BY version"),
 reconciliations:await q("SELECT to_jsonb(r)::text data FROM public.schema_migration_reconciliations r ORDER BY 1"),
 relations:await q("SELECT relname,relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname LIKE 'ai_%' ORDER BY 1,2"),
 functions:await q("SELECT proname,pg_get_function_identity_arguments(p.oid) args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname LIKE 'ai_%' ORDER BY 1,2"),
 types:await q("SELECT typname,typtype FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND typname ~ '^_?ai_' ORDER BY 1,2")};
}
async function catalog(c){
 const rows=(await c.query("SELECT relname,relrowsecurity,relforcerowsecurity,EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee=0) public_acl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relkind='r' AND relname=ANY($1::text[]) ORDER BY 1",[["ai_job_queues","ai_job_workers","ai_jobs","ai_job_events"]])).rows;
 assert(rows.length===4&&rows.every(r=>r.relrowsecurity&&r.relforcerowsecurity&&!r.public_acl),"RLS/ACL mismatch");
 const bad=(await c.query("SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname LIKE 'ai_job_%' AND (prosecdef OR EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0))")).rows[0].n;
 assert(bad===0,"Unsafe routine privileges");pass("Four forced-RLS tables; no PUBLIC grants or SECURITY DEFINER routines.");
}
async function exercise(c){
 const q=(text,params=[])=>c.query(text,params),row=async(text,params=[]) => (await q(text,params)).rows[0];
 const w=id(),x=id(),u=id(),v=id(),s=id(),r=id(),a=id(),b=id(),foreign=id(),fixtureIds=[w,x,u,v,s,r,a,b,foreign];
 let tests=0;
 const check=(ok,label)=>{assert(ok,label);tests++;pass(label);};
 async function denied(label,fn,code){
  await q("SAVEPOINT expected_denial");let error;
  try{await fn();}catch(e){error=e;}
  await q("ROLLBACK TO SAVEPOINT expected_denial");await q("RELEASE SAVEPOINT expected_denial");
  check(error&&(!code||error.code===code),label);
 }
 for(const wid of [w,x])await q("INSERT INTO public.workspaces(id,name,slug) VALUES($1,$2,$3)",[wid,"AIO8B synthetic","aio8b-"+wid]);
 for(const uid of [u,v])await q("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES($1,$2,$3,clock_timestamp())",[uid,uid+"@aio8b.invalid","AIO8B synthetic"]);
 for(const [wid,uid] of [[w,u],[w,v],[x,v]])await q("INSERT INTO public.workspace_members(workspace_id,user_id,role,status) VALUES($1,$2,'owner','active')",[wid,uid]);
 for(const [sid,uid] of [[s,u],[r,v]])await q("INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",[sid,uid,crypto.randomBytes(32).toString("hex")]);
 for(const wid of [w,x])await q("INSERT INTO public.ai_job_queues VALUES($1)",[wid]);
 for(const [wid,worker] of [[w,a],[w,b],[x,foreign]])await q("INSERT INTO public.ai_job_workers(workspace_id,worker_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[wid,worker]);
 const enqueue=async(fixture="success",wid=w,uid=u,sid=s,jid=id(),wait=250,deadline=60000)=>{
  const times=await row("SELECT (clock_timestamp()+($1::int*interval '1 millisecond'))::text start,(clock_timestamp()+($2::int*interval '1 millisecond'))::text finish",[wait,deadline]);
  const args=[wid,uid,sid,jid,fixture,times.start,times.finish];
  const job=await row("SELECT * FROM public.ai_job_enqueue($1,$2,$3,$4,$5,$6,$7)",args);
  return {job,args};
 };
 const claim=(worker=a,wid=w)=>row("SELECT * FROM public.ai_job_claim($1,$2)",[wid,worker]);
 const advance=(j,action,worker=j.worker_id,wid=j.workspace_id,fence=j.fence,lease=j.lease_id)=>row("SELECT * FROM public.ai_job_advance($1,$2,$3,$4,$5,$6)",[wid,worker,j.job_id,lease,fence,action]);
 const review=(j,action,uid=u,sid=s,rev=j.revision)=>row("SELECT * FROM public.ai_job_review($1,$2,$3,$4,$5,$6)",[j.workspace_id,uid,sid,j.job_id,rev,action]);
 const maintain=(worker=a)=>q("SELECT public.ai_job_maintain($1,$2)",[w,worker]);
 const get=j=>row("SELECT * FROM public.ai_jobs WHERE workspace_id=$1 AND job_id=$2",[j.workspace_id,j.job_id]);
 const waitDue=()=>delay(350);
 let e=await enqueue();
 check(e.job.status==="queued"&&e.job.attempts===0,"Durable queue insert");
 const replay=await row("SELECT * FROM public.ai_job_enqueue($1,$2,$3,$4,$5,$6,$7)",e.args);
 check(replay.job_id===e.job.job_id&&replay.revision===e.job.revision,"Exact persisted replay");
 await denied("Conflicting payload replay denied",()=>q("SELECT * FROM public.ai_job_enqueue($1,$2,$3,$4,$5,$6,$7)",e.args.map((x,i)=>i===4?"ambiguous":x)),"23505");
 await denied("Foreign workspace actor denied",()=>enqueue("success",x),"42501");
 await denied("Foreign registered worker denied",()=>claim(foreign),"42501");
 await waitDue();let j=await claim();
 check(j.job_id===e.job.job_id&&j.fence===1&&j.status==="leased","Due claim with persisted lease and fence");
 check(!(await claim()).job_id,"One active lease per worker");
 await denied("Wrong fence denied",()=>advance(j,"start",a,w,2),"42501");
 await denied("Wrong worker denied",()=>advance(j,"start",b),"42501");
 await denied("Out-of-order settlement denied",()=>advance(j,"run_fixture"),"42501");
 let running=await advance(j,"start");check(running.status==="running","Persist start before synthetic settlement");
 let done=await advance(running,"run_fixture");
 check(done.status==="completed"&&done.result==="fixture_verified"&&!done.lease_id,"Known outcome atomically settles");
 await denied("Duplicate settlement denied",()=>advance(running,"run_fixture"),"42501");
 const events=await q("SELECT revision,new_status FROM public.ai_job_events WHERE workspace_id=$1 AND job_id=$2 ORDER BY revision",[w,j.job_id]);
 check(events.rows.map(z=>z.new_status).join(",")==="queued,leased,running,completed","Append-only durable transition evidence");
 await denied("Event update denied",()=>q("UPDATE public.ai_job_events SET reason='x' WHERE workspace_id=$1",[w]),"23514");
 await denied("Terminal state cannot reopen",()=>q("UPDATE public.ai_jobs SET status='queued',result=NULL,revision=revision+1 WHERE workspace_id=$1 AND job_id=$2",[w,j.job_id]),"23514");
 await denied("Job deletion denied",()=>q("DELETE FROM public.ai_jobs WHERE workspace_id=$1 AND job_id=$2",[w,j.job_id]),"23514");
 e=await enqueue("transient_once");await waitDue();j=await claim();running=await advance(j,"start");let retry=await advance(running,"run_fixture");
 check(retry.status==="retry_wait"&&retry.fence===1,"Confirmed-no-effect transient retry");
 check(!(await claim()).job_id,"Retry backoff prevents immediate claim");
 await delay(1100);let fresh=await claim(b);
 check(fresh.job_id===j.job_id&&fresh.fence===2&&fresh.lease_id!==j.lease_id,"New worker, attempt and fence");
 await denied("Prior token cannot start after reassignment",()=>advance(j,"start"),"42501");
 done=await advance(await advance(fresh,"start"),"run_fixture");check(done.status==="completed","Retried fixture completes");
 e=await enqueue("ambiguous");await waitDue();j=await claim();running=await advance(j,"start");
 let unknown=await advance(running,"run_fixture");check(unknown.status==="reconciliation_required","Ambiguity not requeued");
 check(!(await claim()).job_id,"Unknown job excluded from claims");
 await denied("Creator cannot reconcile",()=>review(unknown,"confirm_completed"),"42501");
 await denied("Stale review revision denied",()=>review(unknown,"confirm_completed",v,r,1),"42501");
 const reconciled=await review(unknown,"confirm_no_effect",v,r);
 check(reconciled.status==="failed"&&reconciled.reviewer_id===v,"Separate owner reconciliation terminal and reviewer persisted");
 e=await enqueue("success");await waitDue();j=await claim();running=await advance(j,"start");
 const cancelled=await review(running,"cancel");check(cancelled.status==="running"&&cancelled.cancel_requested,"Running cancellation requests, does not rollback");
 done=await advance(cancelled,"run_fixture");check(done.status==="completed"&&done.cancel_requested,"Known success retained after cancellation");
 e=await enqueue();await waitDue();j=await claim();check((await review(j,"revoke")).status==="cancelled","Delegation revoked before start");
 await denied("Revoked lease cannot start",()=>advance(j,"start"),"42501");
 e=await enqueue();await waitDue();j=await claim();running=await advance(j,"start");
 check((await review(running,"revoke")).status==="reconciliation_required","Running revocation is ambiguous");
 await denied("Revoked execution denied",()=>advance(running,"run_fixture"),"42501");
 e=await enqueue("success",w,u,s,id(),250,1500);await waitDue();j=await claim();
 await delay(1500);await denied("Deadline caps lease",()=>advance(j,"start"),"42501");await maintain();
 check((await get(j)).status==="expired","Unstarted expired lease terminal at deadline");
 // Two leases simultaneously: one never started and one running. A single wait tests both loss cases.
 await enqueue("success");await enqueue("success");
 await waitDue();const leased=await claim(a),begun=await advance(await claim(b),"start");
 await delay(10200);await maintain(a);
 check((await get(leased)).status==="retry_wait","Lost lease before start goes to retry");
 check((await get(begun)).status==="reconciliation_required","Lost running lease requires reconciliation");
 await denied("Late worker cannot settle lost running lease",()=>advance(begun,"run_fixture"),"42501");
 await delay(1100);fresh=await claim(b);check(fresh.job_id===leased.job_id&&fresh.fence===2,"Recovery claim uses next fence");
 await advance(await advance(fresh,"start"),"run_fixture");
 e=await enqueue();await q("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[s]);await waitDue();await maintain();
 check((await get(e.job)).status==="cancelled","Revoked initiator session prevents background start");
 await denied("Revoked initiator cannot enqueue",()=>enqueue(),"42501");
 // Different workspace still works under independent authorized identity.
 e=await enqueue("success",x,v,r);await waitDue();
 j=await claim(foreign,x);check(j.job_id===e.job.job_id&&j.workspace_id===x,"Independent workspace scope");
 await advance(await advance(j,"start"),"run_fixture");
 // Registry limit and durable revocation; never revive revoked worker.
 for(let i=0;i<6;i++)await q("INSERT INTO public.ai_job_workers(workspace_id,worker_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[w,id()]);
 await denied("Worker registry capped at eight",()=>q("INSERT INTO public.ai_job_workers(workspace_id,worker_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[w,id()]),"23514");
 await q("UPDATE public.ai_job_workers SET revoked_at=clock_timestamp() WHERE workspace_id=$1 AND worker_id=$2",[w,a]);
 await denied("Revoked worker cannot claim",()=>claim(a),"42501");
 await denied("Revoked worker cannot be revived",()=>q("UPDATE public.ai_job_workers SET revoked_at=NULL WHERE workspace_id=$1 AND worker_id=$2",[w,a]),"23514");
 return {tests,fixtureIds};
}
async function main(){
 assert(process.argv.includes("--rollback-only"),"Explicit rollback-only rehearsal required");
 const {Client}=require("pg"),c=new Client(config());let phase="connection",before,opened=false,tx=false,summary;
 try{
  await c.connect();opened=true;
  phase="read-only baseline";await c.query("BEGIN READ ONLY");tx=true;await target(c,true);before=await snapshot(c);
  const names=fs.readdirSync("database/migrations").filter(x=>x.endsWith(".sql")&&x!==MIG).sort();
  equal(before.history.map(x=>x.description),names,"Isolated history does not match exact 001-086 inventory");
  equal(before.history.map(x=>String(x.version)),names.map(x=>x.slice(0,3)),"Isolated version history mismatch");
  assert(names.length===84&&!before.reconciliations.length&&!before.relations.some(x=>/^ai_job/.test(x.relname))&&!before.functions.some(x=>/^ai_job/.test(x.proname))&&!before.types.some(x=>/^_?ai_job/.test(x.typname)),"087 collision or history mismatch");
  await c.query("ROLLBACK");tx=false;pass("Read-only isolated baseline exactly through 086; 087 absent.");
  phase="transactional rehearsal";await c.query("BEGIN");tx=true;await target(c,false);
  await c.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
  equal(await snapshot(c),before,"Baseline changed before rehearsal");
  await c.query(fs.readFileSync("database/migrations/"+MIG,"utf8"));
  await catalog(c);summary=await exercise(c);await c.query("SET CONSTRAINTS ALL IMMEDIATE");
  phase="rollback";await c.query("ROLLBACK");tx=false;
  phase="read-only post-check";await c.query("BEGIN READ ONLY");tx=true;await target(c,true);
  equal(await snapshot(c),before,"Rollback schema or history mismatch");
  const count=(await c.query("SELECT (SELECT count(*) FROM public.workspaces WHERE id=ANY($1::uuid[]))+(SELECT count(*) FROM public.users WHERE id=ANY($1::uuid[]))+(SELECT count(*) FROM public.user_sessions WHERE id=ANY($1::uuid[])) n",[summary.fixtureIds])).rows[0].n;
  assert(Number(count)===0,"Rehearsal fixtures survived rollback");
  await c.query("ROLLBACK");tx=false;
  pass("Rollback confirmed: migration history, AI catalog and fixture cleanup unchanged.");
  console.log("AIO8B_REHEARSAL_TESTS="+summary.tests);
 }catch(e){if(tx){try{await c.query("ROLLBACK");console.log("Rollback issued after error.");}catch{console.log("Rollback response unavailable; connection will close.");}}
  console.error("STOP: "+phase+"; code="+(e.code||"n/a")+(e.code?"":"; "+e.message));process.exitCode=1;
 }finally{if(opened)await c.end();}
}
module.exports={exercise,catalog};
if(require.main===module)main().catch(()=>{console.error("STOP: rehearsal initialization failed.");process.exitCode=1;});
