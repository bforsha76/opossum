import assert from "node:assert/strict";
import {test} from "node:test";
import type {PoolClient,Pool} from "pg";
import {SyntheticDurableHumanService,SyntheticDurableWorkerService,DurableJobError,DURABLE_JOB_POLICY} from "../../../src/lib/ai/orchestration/jobs/durableService";
import {JOB_KIND,JOB_POLICY_VERSION} from "../../../src/lib/ai/orchestration/jobs/contracts";
import {AIO7_POLICY_VERSION} from "../../../src/lib/ai/orchestration/policy/engine";
const ident=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const W=ident(1),U=ident(2),S=ident(3),J=ident(4),K=ident(5),L=ident(6),X=ident(7),V=ident(8),R=ident(9);
const DB="opossum_aio8d_db_123456789abc", NOW="2026-12-28T12:00:00.000Z";
const add=(ms:number)=>new Date(Date.parse(NOW)+ms).toISOString();
const raw={version:1,requestId:J,kind:JOB_KIND,fixture:"success",notBefore:add(1000),deadlineAt:add(60000)};
const human=(user=U,session=S,role="owner",workspace=W)=>({version:1,principal:{kind:"user",workspaceId:workspace,userId:user,role},sessionId:session,
 selectedWorkspaceId:workspace,policyVersion:AIO7_POLICY_VERSION,authorityCeiling:2,workspaceActive:true,membershipActive:true,sessionActive:true,
 syntheticOnly:true,checkedAt:NOW,expiresAt:add(60000)});
const worker=(who=K)=>({version:1,workspaceId:W,workerId:who,policyVersion:JOB_POLICY_VERSION,syntheticOnly:true,active:true,checkedAt:NOW,expiresAt:add(60000)});
const dbRow=(over:Record<string,unknown>={})=>({workspace_id:W,job_id:J,creator_id:U,policy_version:DURABLE_JOB_POLICY,kind:JOB_KIND,fixture:"success",
 created_at:new Date(NOW),not_before:new Date(raw.notBefore),deadline_at:new Date(raw.deadlineAt),available_at:new Date(raw.notBefore),
 delegation_revoked_at:null,status:"queued",revision:"1",attempts:0,fence:0,worker_id:null,lease_id:null,lease_expires_at:null,cancel_requested:false,reason:null,result:null,reviewer_id:null,...over});
const leased=(over:Record<string,unknown>={})=>dbRow({status:"leased",revision:"2",attempts:1,fence:1,worker_id:K,lease_id:L,lease_expires_at:new Date(add(10000)),...over});
const completed=(over:Record<string,unknown>={})=>dbRow({status:"completed",revision:"4",attempts:1,fence:1,result:"fixture_verified",...over});
const token={version:1,kind:"synthetic.durable_lease",store:DB,workspaceId:W,jobId:J,workerId:K,leaseId:L,fence:1};
const guard={db:DB,role:"opossum_dev_user",login:"opossum_dev_user",owner:"opossum_dev_user",host:"127.0.0.1",port:5432,version:160008,rolsuper:false,rolbypassrls:false,rolcreaterole:false};
type Call={sql:string;args:unknown[]};
type Handler=(sql:string,args:unknown[],calls:Call[])=>unknown;
function fixture(handler?:Handler){
 const calls:Call[]=[],releases:(Error|undefined)[]=[];let connections=0;
 const client={query:async(sql:string,args:unknown[]=[])=>{
   calls.push({sql,args});
   const custom=handler?.(sql,args,calls);if(custom!==undefined)return custom;
   if(sql.includes("current_database()"))return {rows:[guard]};
   if(sql.includes("clock_timestamp() AS now"))return {rows:[{now:new Date(NOW)}]};
   if(sql.includes(" AS ok"))return {rows:[{ok:true}]};
   if(sql.includes("FROM public.ai_job_enqueue"))return {rows:[dbRow()]};
   if(sql.includes("FROM public.ai_job_claim"))return {rows:[leased()]};
   if(sql.includes("FROM public.ai_job_advance"))return {rows:[args[5]==="start"?leased({status:"running",revision:"3"}):completed()]};
   if(sql.includes("FROM public.ai_job_review"))return {rows:[dbRow({status:"cancelled",revision:"2",cancel_requested:true,reason:"cancelled_before_start"})]};
   if(sql.includes("public.ai_job_maintain"))return {rows:[{changed:1}]};
   if(sql.includes("FROM public.ai_jobs WHERE"))return {rows:[dbRow()]};
   return {rows:[],command:sql==="COMMIT"?"COMMIT":sql==="ROLLBACK"?"ROLLBACK":"SET"};
 },release:(err?:Error)=>{releases.push(err);}};
 const pool={connect:async()=>{connections++;return client as unknown as PoolClient;}} as Pick<Pool,"connect">;
 const deps={pool,database:DB,workspaceId:W};
 const h=new SyntheticDurableHumanService(deps,{userId:U,sessionId:S}),w=new SyntheticDurableWorkerService(deps,K);
 return {h,w,deps,calls,releases,connections:()=>connections};
}
const rejected=(p:Promise<unknown>,code:string)=>assert.rejects(p,(e:unknown)=>e instanceof DurableJobError&&e.code===code);
const queryError=(code:string)=>Object.assign(Error("secret raw database diagnostic"),{code});
const row=(r:unknown)=>({rows:[r]});
test("primary and isolated application databases cannot construct services",()=>{
 const f=fixture();for(const db of ["opossum_dev","opossum_dev_migration_test","other","opossum_aio8d_db_xyz"])assert.throws(()=>new SyntheticDurableWorkerService({...f.deps,database:db},K));
});
test("raw commands cannot inject actor, SQL, provider, approval or workspace",async()=>{
 const f=fixture();for(const x of [{...raw,workspaceId:W},{...raw,actorId:U},{...raw,sql:"x"},{...raw,kind:"projects.delete"},{...raw,approvalId:J}])await rejected(f.h.enqueue(x,human()),"invalid_input");
 assert.equal(f.connections(),0);
});
test("bound human identity rejects unknown fields and invalid UUID",()=>{
 const f=fixture();assert.throws(()=>new SyntheticDurableHumanService(f.deps,{userId:U,sessionId:S,role:"owner"}));assert.throws(()=>new SyntheticDurableWorkerService(f.deps,"bad"));
});
test("enqueue parameterizes immutable receipt and commits only after revalidation",async()=>{
 const f=fixture(),j=await f.h.enqueue(raw,human());assert.equal(j.jobId,J);assert.equal(j.liveExecutionAllowed,false);assert.ok(Object.isFrozen(j)&&Object.isFrozen(j.request));
 const calls=f.calls;assert.deepEqual(calls.find(c=>c.sql.includes("FROM public.ai_job_enqueue"))?.args,[W,U,S,J,"success",raw.notBefore,raw.deadlineAt]);
 assert.ok(calls.findIndex(c=>c.sql.includes("ai_job_lock"))<calls.findIndex(c=>c.sql.includes("ai_job_actor")));
 assert.equal(calls.filter(c=>c.sql.includes("ai_job_actor")).length,2);assert.equal(calls.at(-1)?.sql,"COMMIT");assert.deepEqual(f.releases,[undefined]);
});
test("pool database mismatch, role elevation, wrong host and version fail before BEGIN",async()=>{
 for(const overrides of [{db:"opossum_dev"},{role:"postgres"},{rolsuper:true},{rolbypassrls:true},{rolcreaterole:true},{host:"::1"},{version:170000},{owner:"other"},{login:"other"}]){
  const f=fixture(sql=>sql.includes("current_database()")?row({...guard,...overrides}):undefined);
  await rejected(f.w.claim(worker()),"denied");assert.equal(f.calls.some(x=>x.sql.startsWith("BEGIN")),false);assert.ok(f.releases[0]);
 }
});
test("nonfixture workspace denies after queue lock and rolls back",async()=>{
 const f=fixture(sql=>sql.includes("aio8d-synthetic-")?row({ok:false}):undefined);await rejected(f.h.enqueue(raw,human()),"denied");
 assert.equal(f.calls.at(-1)?.sql,"ROLLBACK");assert.equal(f.calls.some(x=>x.sql.includes("FROM public.ai_job_enqueue")),false);
});
test("stale, inactive, mismatched human evidence denied",async()=>{
 for(const c of [human(V,R),human(U,S,"viewer"),human(U,S,"owner",X),{...human(),expiresAt:NOW},{...human(),sessionActive:false},{...human(),authorityCeiling:1}]){
  const f=fixture();await rejected(f.h.enqueue(raw,c),"denied");assert.equal(f.calls.at(-1)?.sql,"ROLLBACK");
 }
});
test("DB membership or fixture user denial overrides current synthetic evidence",async()=>{
 const f=fixture(sql=>sql.includes("ai_job_actor")?row({ok:false}):undefined);await rejected(f.h.enqueue(raw,human()),"denied");
});
test("final authorization failure rolls back enqueue",async()=>{
 const f=fixture((sql,_args,calls)=>sql.includes("ai_job_actor")&&calls.filter(c=>c.sql.includes("ai_job_actor")).length===2?row({ok:false}):undefined);
 await rejected(f.h.enqueue(raw,human()),"denied");assert.equal(f.calls.at(-1)?.sql,"ROLLBACK");assert.equal(f.calls.some(c=>c.sql==="COMMIT"),false);
});
test("receipt shape, policy, scope and result must match request",async()=>{
 for(const rec of [dbRow({workspace_id:X}),dbRow({job_id:X}),dbRow({creator_id:V}),dbRow({policy_version:"old"}),dbRow({fixture:"ambiguous"}),dbRow({revision:"0"}),dbRow({result:"fixture_verified"}),dbRow({extra:"field"}),dbRow({attempts:2,fence:1})]){
  const f=fixture(sql=>sql.includes("FROM public.ai_job_enqueue")?row(rec):undefined);await rejected(f.h.enqueue(raw,human()),"invalid_receipt");
  assert.equal(f.calls.at(-1)?.sql,"ROLLBACK");assert.ok(f.releases[0]);
 }
});
test("creator inspection uses bound workspace and creator predicates",async()=>{
 const f=fixture();assert.equal((await f.h.inspect(J,human())).jobId,J);
 assert.deepEqual(f.calls.find(c=>c.sql.includes("FROM public.ai_jobs WHERE"))?.args,[W,J,U]);
});
test("missing inspection returns denied without exposing record",async()=>{
 const f=fixture(sql=>sql.includes("FROM public.ai_jobs WHERE")?{rows:[]}:undefined);await rejected(f.h.inspect(J,human()),"denied");
});
test("worker evidence mismatch, expiry, policy and database revocation denied",async()=>{
 for(const c of [worker(V),{...worker(),workspaceId:X},{...worker(),expiresAt:NOW},{...worker(),policyVersion:"bad"},{...worker(),active:false}]){
  const f=fixture();await rejected(f.w.claim(c),"denied");
 }
 const f=fixture(sql=>sql.includes("ai_job_worker")?row({ok:false}):undefined);await rejected(f.w.claim(worker()),"denied");
});
test("claim returns scoped durable token, not in-memory queue ID",async()=>{
 const f=fixture(),c=await f.w.claim(worker());assert.ok(c);assert.deepEqual(c.token,token);assert.ok(Object.isFrozen(c.token));
 assert.equal("leaseId" in c.job,false);assert.equal(c.job.liveExecutionAllowed,false);
});
test("SQL all-null composite is the only idle receipt",async()=>{
 const blank=Object.fromEntries(Object.keys(dbRow()).map(k=>[k,null]));
 const f=fixture(sql=>sql.includes("FROM public.ai_job_claim")?row(blank):undefined);assert.equal(await f.w.claim(worker()),null);
 const g=fixture(sql=>sql.includes("FROM public.ai_job_claim")?row({...blank,extra:null}):undefined);await rejected(g.w.claim(worker()),"invalid_receipt");
});
test("claim refuses incorrect worker or lease state",async()=>{
 for(const res of [leased({worker_id:V}),leased({lease_id:null}),leased({status:"running"}),leased({lease_expires_at:new Date(add(61000))})]){
  const f=fixture(sql=>sql.includes("FROM public.ai_job_claim")?row(res):undefined);await rejected(f.w.claim(worker()),"invalid_receipt");
 }
});
test("cross-store, workspace, worker and malformed token rejected before connection",async()=>{
 const f=fixture();for(const v of [{...token,store:"other"},{...token,workspaceId:X},{...token,workerId:V}])await rejected(f.w.start(v,worker()),"denied");
 for(const v of [{...token,fence:0},{...token,jobId:"bad"},{...token,extra:1}])await rejected(f.w.start(v,worker()),"invalid_input");
 assert.equal(f.connections(),0);
});
test("start and runFixture invoke only fixed fenced commands in separate transactions",async()=>{
 const f=fixture();assert.equal((await f.w.start(token,worker())).status,"running");assert.equal((await f.w.runFixture(token,worker())).status,"completed");
 assert.deepEqual(f.calls.filter(c=>c.sql.includes("FROM public.ai_job_advance")).map(c=>c.args),[[W,K,J,L,1,"start"],[W,K,J,L,1,"run_fixture"]]);
 assert.equal(f.calls.filter(c=>c.sql==="COMMIT").length,2);
});
test("stale or mismatched settlement receipt rolls back",async()=>{
 for(const res of [completed({job_id:X}),completed({fence:2,attempts:2}),leased(),dbRow()]){
  const f=fixture(sql=>sql.includes("FROM public.ai_job_advance")?row(res):undefined);await rejected(f.w.runFixture(token,worker()),"invalid_receipt");
 }
});
test("cancel and revoke require exact revision and valid outcome",async()=>{
 const f=fixture();const result=await f.h.review({jobId:J,revision:1},"cancel",human());assert.equal(result.status,"cancelled");
 assert.deepEqual(f.calls.find(c=>c.sql.includes("FROM public.ai_job_review"))?.args,[W,U,S,J,1,"cancel"]);
 await rejected(f.h.review({jobId:J,revision:1},"revoke",human()),"invalid_receipt");
 await rejected(f.h.review({jobId:J,revision:1},"retry",human()),"invalid_input");
});
test("separate current owner reconciliation and reviewer-bound receipt",async()=>{
 const f=fixture(sql=>sql.includes("FROM public.ai_job_review")?row(completed({creator_id:V,reviewer_id:U,reason:"reconciled_completed",result:"reconciled_completed"})):undefined);
 assert.equal((await f.h.review({jobId:J,revision:3},"confirm_completed",human())).reviewerId,U);
 await rejected(f.h.review({jobId:J,revision:3},"confirm_completed",human(U,S,"admin")),"denied");
});
test("maintenance result bounded and current worker required",async()=>{
 const f=fixture();assert.equal(await f.w.maintain(worker()),1);
 const g=fixture(sql=>sql.includes("ai_job_maintain")?row({changed:101}):undefined);await rejected(g.w.maintain(worker()),"invalid_receipt");
});
test("bounded worker tick performs three independent commits and no live execution",async()=>{
 const f=fixture(),r=await f.w.runOne(worker());assert.equal(r.outcome,"settled");assert.equal(r.liveExecutionAllowed,false);
 assert.equal(f.calls.filter(c=>c.sql==="COMMIT").length,3);
});
test("idle worker tick does not start or settle",async()=>{
 const f=fixture(sql=>sql.includes("FROM public.ai_job_claim")?row(Object.fromEntries(Object.keys(dbRow()).map(k=>[k,null]))):undefined);
 assert.equal((await f.w.runOne(worker())).outcome,"idle");assert.equal(f.connections(),1);
});
test("SQLSTATE mapping redacts raw diagnostics and rolls back",async()=>{
 for(const [code,want] of [["42501","denied"],["23505","conflict"],["23514","conflict"],["40001","conflict"],["40P01","conflict"],["55P03","conflict"],["08006","unavailable"]]){
  const f=fixture(sql=>{if(sql.includes("FROM public.ai_job_enqueue"))throw queryError(code);});
  await rejected(f.h.enqueue(raw,human()),want);assert.equal(f.calls.at(-1)?.sql,"ROLLBACK");
 }
});
test("commit uncertainty discards connection and stops tick without replay",async()=>{
 const f=fixture(sql=>{if(sql==="COMMIT")throw queryError("08006");});
 const r=await f.w.runOne(worker());assert.deepEqual(r,{outcome:"stopped",stage:"claim",code:"commit_unknown",recoveryRequired:true,liveExecutionAllowed:false});
 assert.equal(f.connections(),1);assert.ok(f.releases[0]);
});
test("non-COMMIT completion command treated as uncertain",async()=>{
 const f=fixture(sql=>sql==="COMMIT"?{rows:[],command:"ROLLBACK"}:undefined);await rejected(f.h.enqueue(raw,human()),"commit_unknown");assert.ok(f.releases[0]);
});
test("started stage failure stops without settlement or retry",async()=>{
 const f=fixture((sql,args)=>{if(sql.includes("FROM public.ai_job_advance")&&args[5]==="start")throw queryError("42501");});
 const r=await f.w.runOne(worker());assert.deepEqual(r,{outcome:"stopped",stage:"start",code:"denied",recoveryRequired:true,liveExecutionAllowed:false});assert.equal(f.connections(),2);
});
test("settlement failure stops without repeating execution",async()=>{
 const f=fixture((sql,args)=>{if(sql.includes("FROM public.ai_job_advance")&&args[5]==="run_fixture")throw queryError("08006");});
 const r=await f.w.runOne(worker());assert.deepEqual(r,{outcome:"stopped",stage:"settle",code:"unavailable",recoveryRequired:true,liveExecutionAllowed:false});assert.equal(f.connections(),3);
});
test("rollback failure discards pool connection",async()=>{
 const f=fixture(sql=>{if(sql.includes("FROM public.ai_job_enqueue"))throw queryError("23505");if(sql==="ROLLBACK")throw queryError("08006");});
 await rejected(f.h.enqueue(raw,human()),"conflict");assert.ok(f.releases[0]);
});
