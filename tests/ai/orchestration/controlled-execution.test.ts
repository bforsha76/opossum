import assert from "node:assert/strict";
import { test } from "node:test";
import { SyntheticJobQueue } from "../../../src/lib/ai/orchestration/jobs/queue";
import { JOB_KIND, JOB_POLICY_VERSION, LEASE_MS, MAX_JOBS, MAX_ATTEMPTS, MAX_SCHEDULE_MS, MAX_DEADLINE_MS } from "../../../src/lib/ai/orchestration/jobs/contracts";
import { AIO7_POLICY_VERSION } from "../../../src/lib/ai/orchestration/policy/engine";
import type { JobSnapshot, Fixture } from "../../../src/lib/ai/orchestration/jobs/contracts";

const id=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const W=id(1), X=id(2), U=id(3), V=id(4), S=id(5), A=id(6), B=id(7), R=id(8);
const base="2026-12-28T12:00:00.000Z";
const add=(t:string,n:number)=>new Date(Date.parse(t)+n).toISOString();
const ref=(j:JobSnapshot)=>({jobId:j.jobId,revision:j.revision});
function setup(){
 let now=base;
 const queue=new SyntheticJobQueue(W,[A,B],()=>now);
 const ctx=(user=U,role="admin",workspace=W)=>({version:1,principal:{kind:"user",workspaceId:workspace,userId:user,role},
  sessionId:S,selectedWorkspaceId:workspace,policyVersion:AIO7_POLICY_VERSION,authorityCeiling:2,workspaceActive:true,
  membershipActive:true,sessionActive:true,syntheticOnly:true,checkedAt:now,expiresAt:add(now,60000)});
 const worker=(workerId=A)=>({version:1,workspaceId:W,workerId,policyVersion:JOB_POLICY_VERSION,
  syntheticOnly:true,active:true,checkedAt:now,expiresAt:add(now,60000)});
 const request=(fixture:Fixture="success",requestId=R,delay=0,deadline=60000)=>({version:1,requestId,kind:JOB_KIND,
  fixture,notBefore:add(now,delay),deadlineAt:add(now,deadline)});
 const enqueue=(fixture:Fixture="success",requestId=R,delay=0,deadline=60000)=>queue.enqueue(request(fixture,requestId,delay,deadline),ctx());
 const claim=(w=A)=>{const c=queue.claim(worker(w));assert.ok(c);return c;};
 const run=(w=A)=>{const c=claim(w);queue.start(c.token,worker(w));return queue.runFixture(c.token,worker(w));};
 const inspect=(jobId=R)=>queue.inspect(jobId,ctx());
 const advance=(ms:number)=>{now=add(now,ms);};
 return {queue,ctx,worker,request,enqueue,claim,run,inspect,advance};
}
test("only fixed synthetic fixture jobs are admitted, with no execution authority",()=>{
 const f=setup(), j=f.enqueue();
 assert.equal(j.status,"queued");assert.equal(j.syntheticOnly,true);assert.equal(j.liveExecutionAllowed,false);
 for(const raw of [{...f.request(),kind:"projects.delete"},{...f.request(),fixture:"sql"},{...f.request(),toolId:"projects.read_headers"},
  {...f.request(),approvalId:R},{...f.request(),workspaceId:W},{...f.request(),workerId:A},{...f.request(),version:2}])
  assert.throws(()=>f.queue.enqueue(raw,f.ctx()));
});
test("unknown keys and accessors are rejected without invoking getters",()=>{
 const f=setup();let invoked=false;
 const r={...f.request()};Object.defineProperty(r,"fixture",{enumerable:true,get(){invoked=true;return "success";}});
 assert.throws(()=>f.queue.enqueue(r,f.ctx()));assert.equal(invoked,false);
 assert.throws(()=>f.queue.enqueue(Object.create(f.request()),f.ctx()));
});
test("time bounds and canonical UTC instants",()=>{
 const f=setup();
 for(const req of [f.request("success",R,-1),f.request("success",R,MAX_SCHEDULE_MS+1),
  f.request("success",R,0,MAX_DEADLINE_MS+1),f.request("success",R,1000,1000),
  {...f.request(),deadlineAt:"2026-12-28T12:01:00Z"}])assert.throws(()=>f.queue.enqueue(req,f.ctx()));
 assert.equal(f.enqueue("success",R,MAX_SCHEDULE_MS,MAX_DEADLINE_MS).status,"queued");
});
test("current workspace and human policy context are mandatory",()=>{
 const f=setup();
 for(const ctx of [f.ctx(U,"admin",X),{...f.ctx(),selectedWorkspaceId:X},{...f.ctx(),sessionActive:false},
  {...f.ctx(),membershipActive:false},{...f.ctx(),workspaceActive:false},{...f.ctx(),authorityCeiling:1},
  {...f.ctx(),policyVersion:"old"},f.ctx(U,"viewer"),{...f.ctx(),expiresAt:base}])
  assert.throws(()=>f.queue.enqueue(f.request(),ctx));
});
test("request replay is exact and creator-bound even after completion",()=>{
 const f=setup(), r=f.request(), j=f.queue.enqueue(r,f.ctx());
 assert.deepEqual(f.queue.enqueue(r,f.ctx()),j);
 assert.throws(()=>f.queue.enqueue({...r,fixture:"ambiguous"},f.ctx()),/conflict/);
 assert.throws(()=>f.queue.enqueue(r,f.ctx(V)),/conflict/);
 const result=f.run();f.advance(5000);
 assert.deepEqual(f.queue.enqueue(r,f.ctx()),result);
});
test("snapshots and normalized requests are immutable",()=>{
 const f=setup(),r=f.request(),j=f.queue.enqueue(r,f.ctx());
 assert.ok(Object.isFrozen(j)&&Object.isFrozen(j.request));r.fixture="ambiguous";
 assert.equal(f.inspect().request.fixture,"success");assert.equal(f.run().status,"completed");
});
test("creator-only inspection, no cross-workspace disclosure",()=>{
 const f=setup();f.enqueue();
 assert.throws(()=>f.queue.inspect(R,f.ctx(V)));
 assert.throws(()=>f.queue.inspect(R,f.ctx(U,"admin",X)));
 assert.throws(()=>f.queue.inspect(X,f.ctx()));
});
test("due jobs only, then stable ordering by availability, creation and identity",()=>{
 const f=setup();f.enqueue("success",id(12),2000);f.enqueue("success",id(11),1000);f.enqueue("success",id(10),1000);
 assert.equal(f.queue.claim(f.worker()),null);f.advance(1000);
 assert.equal(f.run().jobId,id(10));assert.equal(f.run().jobId,id(11));assert.equal(f.queue.claim(f.worker()),null);
 f.advance(1000);assert.equal(f.run().jobId,id(12));
});
test("registered, current worker evidence required for claim and maintenance",()=>{
 const f=setup();f.enqueue();
 for(const w of [f.worker(X),{...f.worker(),workspaceId:X},{...f.worker(),active:false},{...f.worker(),syntheticOnly:false},
  {...f.worker(),expiresAt:base},{...f.worker(),checkedAt:add(base,1)},{...f.worker(),expiresAt:add(base,60001)},
  {...f.worker(),policyVersion:"old"}]){
  assert.throws(()=>f.queue.claim(w));assert.throws(()=>f.queue.maintain(w));
 }
 assert.equal(f.inspect().attempts,0);
});
test("worker limit, distinct registration and valid workspace",()=>{
 for(const ws of [[],[A,A],Array.from({length:9},(_,i)=>id(20+i))])assert.throws(()=>new SyntheticJobQueue(W,ws,()=>base));
 assert.throws(()=>new SyntheticJobQueue("invalid",[A],()=>base));
});
test("exclusive leases and one active lease per worker",()=>{
 const f=setup();f.enqueue();f.enqueue("success",id(9));
 const a=f.claim();assert.equal(a.job.attempts,1);assert.equal(a.token.fence,1);
 assert.equal(f.queue.claim(f.worker()),null);
 const b=f.claim(B);assert.notEqual(a.job.jobId,b.job.jobId);assert.equal(f.queue.claim(f.worker(B)),null);
});
test("lease tokens bind worker, workspace, queue, job, lease and fence",()=>{
 const f=setup();f.enqueue();const c=f.claim();
 for(const t of [{...c.token,workerId:B},{...c.token,workspaceId:X},{...c.token,queueId:X},
  {...c.token,jobId:X},{...c.token,leaseId:X},{...c.token,fence:2},{...c.token,extra:true}])
  assert.throws(()=>f.queue.start(t,f.worker()));
 assert.throws(()=>f.queue.start(c.token,f.worker(B)));assert.equal(f.inspect().status,"leased");
});
test("execution requires start, current worker and correct lease; duplicate execution denied",()=>{
 const f=setup();f.enqueue();const c=f.claim();
 assert.throws(()=>f.queue.runFixture(c.token,f.worker()));
 assert.equal(f.queue.start(c.token,f.worker()).status,"running");
 assert.throws(()=>f.queue.start(c.token,f.worker()));
 assert.throws(()=>f.queue.runFixture(c.token,{...f.worker(),active:false}));
 const j=f.queue.runFixture(c.token,f.worker());assert.equal(j.status,"completed");assert.equal(j.result,"fixture_verified");
 assert.equal(j.leaseExpiresAt,null);assert.equal(j.liveExecutionAllowed,false);
 assert.throws(()=>f.queue.runFixture(c.token,f.worker()));assert.deepEqual(f.inspect(),j);
});
test("lease loss before start permits delayed retry; old lease fenced",()=>{
 const f=setup();f.enqueue();const a=f.claim();f.advance(LEASE_MS);
 assert.throws(()=>f.queue.start(a.token,f.worker()),/Stale/);
 assert.equal(f.queue.claim(f.worker()),null);assert.equal(f.inspect().status,"retry_wait");
 f.advance(1000);const b=f.claim();assert.equal(b.token.fence,2);
 assert.throws(()=>f.queue.start(a.token,f.worker()));f.queue.start(b.token,f.worker());
 assert.equal(f.queue.runFixture(b.token,f.worker()).status,"completed");
});
test("lease loss after start requires explicit reconciliation, never retry",()=>{
 const f=setup();f.enqueue();const a=f.claim();f.queue.start(a.token,f.worker());f.advance(LEASE_MS);
 assert.throws(()=>f.queue.runFixture(a.token,f.worker()));f.queue.maintain(f.worker(B));
 const j=f.inspect();assert.equal(j.status,"reconciliation_required");assert.equal(j.attempts,1);
 f.advance(2000);assert.equal(f.queue.claim(f.worker()),null);assert.equal(f.inspect().revision,j.revision);
});
test("transient confirmed-no-effect retry uses exponential delay then succeeds",()=>{
 const f=setup();f.enqueue("transient_once");const j=f.run();assert.equal(j.status,"retry_wait");
 f.advance(999);assert.equal(f.queue.claim(f.worker()),null);f.advance(1);
 const done=f.run();assert.equal(done.status,"completed");assert.equal(done.attempts,2);
});
test("retry budget is bounded across repeated failures",()=>{
 const f=setup();f.enqueue("transient_always");
 for(let i=1;i<=MAX_ATTEMPTS;i++){const j=f.run();assert.equal(j.attempts,i);
  assert.equal(j.status,i===MAX_ATTEMPTS?"failed":"retry_wait");f.advance(1000*2**(i-1));}
 assert.equal(f.inspect().reason,"retry_limit");assert.equal(f.queue.claim(f.worker()),null);
});
test("lease losses also consume attempt budget",()=>{
 const f=setup();f.enqueue();
 for(let i=1;i<=MAX_ATTEMPTS;i++){f.claim();f.advance(LEASE_MS);f.queue.maintain(f.worker());f.advance(1000*2**(i-1));}
 assert.equal(f.inspect().status,"failed");assert.equal(f.inspect().reason,"retry_limit");
});
test("permanent failure is terminal with no retry",()=>{
 const f=setup();f.enqueue("permanent_failure");assert.equal(f.run().status,"failed");assert.equal(f.queue.claim(f.worker()),null);
});
test("retry cannot extend deadline",()=>{
 const f=setup();f.enqueue("transient_always",R,0,1000);
 assert.equal(f.run().status,"expired");assert.equal(f.inspect().reason,"retry_past_deadline");
});
test("deadline caps lease, rejects out-of-order start; queued jobs expire",()=>{
 const f=setup();f.enqueue("success",R,0,1000);f.enqueue("success",id(9),0,1000);
 const c=f.claim();assert.equal(c.job.leaseExpiresAt,add(base,1000));f.advance(1000);
 assert.throws(()=>f.queue.start(c.token,f.worker()));f.queue.maintain(f.worker());
 assert.equal(f.inspect().status,"expired");assert.equal(f.inspect(id(9)).status,"expired");
});
test("running job at deadline is ambiguous rather than expired",()=>{
 const f=setup();f.enqueue("success",R,0,1000);const c=f.claim();f.queue.start(c.token,f.worker());
 f.advance(1000);f.queue.maintain(f.worker());assert.equal(f.inspect().status,"reconciliation_required");
});
test("cancellation before claim is terminal, and replay cannot reschedule",()=>{
 const f=setup(),r=f.request(),j=f.queue.enqueue(r,f.ctx()), cancelled=f.queue.cancel(ref(j),f.ctx());
 assert.equal(cancelled.status,"cancelled");assert.equal(f.queue.claim(f.worker()),null);
 assert.deepEqual(f.queue.enqueue(r,f.ctx()),cancelled);
});
test("cancellation of leased and retry-wait jobs revokes their scheduling eligibility",()=>{
 const f=setup();f.enqueue();const c=f.claim();f.queue.cancel(ref(c.job),f.ctx());
 assert.throws(()=>f.queue.start(c.token,f.worker()));
 f.enqueue("transient_always",id(9));const wait=f.run();assert.equal(f.queue.cancel(ref(wait),f.ctx()).status,"cancelled");
 f.advance(1000);assert.equal(f.queue.claim(f.worker()),null);
});
test("creator and current revision required for cancellation",()=>{
 const f=setup(), j=f.enqueue(), c=f.claim();
 assert.throws(()=>f.queue.cancel(ref(j),f.ctx()));
 assert.throws(()=>f.queue.cancel(ref(c.job),f.ctx(V)));
 assert.throws(()=>f.queue.cancel(ref(c.job),{...f.ctx(),sessionActive:false}));
 assert.equal(f.inspect().status,"leased");
});
test("running cancellation never assumes success was rolled back",()=>{
 const f=setup();f.enqueue();const c=f.claim(),running=f.queue.start(c.token,f.worker());
 const requested=f.queue.cancel(ref(running),f.ctx());assert.equal(requested.status,"running");assert.equal(requested.cancelRequested,true);
 assert.throws(()=>f.queue.cancel(ref(requested),f.ctx()));
 const done=f.queue.runFixture(c.token,f.worker());assert.equal(done.status,"completed");assert.equal(done.cancelRequested,true);
});
test("running cancellation with confirmed no effect suppresses retries",()=>{
 for(const fixture of ["transient_once","permanent_failure"] as const){
  const f=setup();f.enqueue(fixture);const c=f.claim(),j=f.queue.start(c.token,f.worker());
  f.queue.cancel(ref(j),f.ctx());assert.equal(f.queue.runFixture(c.token,f.worker()).status,"cancelled");
 }
});
test("running cancellation with ambiguous outcome still requires reconciliation",()=>{
 const f=setup();f.enqueue("ambiguous");const c=f.claim(),j=f.queue.start(c.token,f.worker());
 f.queue.cancel(ref(j),f.ctx());const unknown=f.queue.runFixture(c.token,f.worker());
 assert.equal(unknown.status,"reconciliation_required");assert.equal(unknown.cancelRequested,true);
 assert.equal(f.queue.reconcile(ref(unknown),"confirmed_no_effect",f.ctx(V,"owner")).status,"cancelled");
});
test("reconciliation requires separate current owner and exact state revision; never retry",()=>{
 const f=setup();f.enqueue("ambiguous");const j=f.run();
 for(const ctx of [f.ctx(U,"owner"),f.ctx(V,"admin"),f.ctx(V,"owner",X),{...f.ctx(V,"owner"),sessionActive:false}])
  assert.throws(()=>f.queue.reconcile(ref(j),"confirmed_completed",ctx));
 assert.throws(()=>f.queue.reconcile({...ref(j),revision:j.revision-1},"confirmed_completed",f.ctx(V,"owner")));
 assert.throws(()=>f.queue.reconcile(ref(j),"retry",f.ctx(V,"owner")));
 const done=f.queue.reconcile(ref(j),"confirmed_completed",f.ctx(V,"owner"));
 assert.equal(done.status,"completed");assert.equal(done.result,"reconciled_completed");
 assert.throws(()=>f.queue.reconcile(ref(done),"confirmed_no_effect",f.ctx(V,"owner")));
});
test("confirmed-no-effect reconciliation fails terminally if no cancellation",()=>{
 const f=setup();f.enqueue("ambiguous");const j=f.run();
 assert.equal(f.queue.reconcile(ref(j),"confirmed_no_effect",f.ctx(V,"owner")).status,"failed");
 assert.equal(f.queue.claim(f.worker()),null);
});
test("capacity retains terminal idempotency ledger and rejects further insertions",()=>{
 const f=setup(),r=f.request("success",id(100));f.queue.enqueue(r,f.ctx());f.run();
 for(let i=101;i<100+MAX_JOBS;i++)f.enqueue("success",id(i));
 assert.throws(()=>f.enqueue("success",id(999)),/capacity/);
 assert.equal(f.queue.enqueue(r,f.ctx()).status,"completed");
});
test("different workspace or restarted queue rejects prior lease tokens",()=>{
 const f=setup();f.enqueue();const c=f.claim();
 const replacement=setup();replacement.enqueue();replacement.claim();
 assert.throws(()=>replacement.queue.start(c.token,replacement.worker()));
 const other=new SyntheticJobQueue(X,[A],()=>base);
 assert.throws(()=>other.start(c.token,{...f.worker(),workspaceId:X}));
});
test("clock regression is rejected, never extending a lease",()=>{
 const f=setup();f.enqueue();const c=f.claim();f.advance(1000);f.queue.maintain(f.worker());
 f.advance(-1);assert.throws(()=>f.queue.start(c.token,f.worker()),/Clock regression/);
});
