import "server-only";
import { randomUUID } from "node:crypto";
import { digest, instant, requireCurrentContext } from "../policy/engine";
import { choice, lexical, uuid } from "../registry/metadata";
import { JOB_POLICY_VERSION, MAX_JOBS, MAX_ATTEMPTS, LEASE_MS, MAX_SCHEDULE_MS, MAX_DEADLINE_MS,
  parseRequest, parseLease, parseRef, registeredWorkers, requireWorker } from "./contracts";
import type { JobSnapshot, JobStatus, LeaseToken } from "./contracts";

type State = { -readonly [K in keyof JobSnapshot]: JobSnapshot[K] } & {
  key: string; lease: LeaseToken | null;
};
const add = (now:string, ms:number) => new Date(Date.parse(now)+ms).toISOString();
const retryDelay = (attempt:number) => 1000 * 2 ** (attempt-1);
const refuse = (reason:string): never => { throw new Error(reason); };
const terminal = new Set<JobStatus>(["completed","failed","cancelled","expired"]);
export type Claim = Readonly<{job: JobSnapshot; token: LeaseToken}>;

/**
 * Single-process, bounded synthetic reference state machine. No IO or business adapter.
 * Contexts must come from a trusted synthetic test harness, never a browser/model.
 * Production activation, persistence and real worker credentials are deliberately absent.
 */
export class SyntheticJobQueue {
  readonly #workspace: string;
  readonly #workers: ReadonlySet<string>;
  readonly #queueId = randomUUID();
  readonly #clock: () => string;
  readonly #jobs = new Map<string, State>();
  #lastNow = "";
  constructor(workspaceId: string, workerIds: readonly string[], clock: () => string) {
    this.#workspace=uuid(workspaceId,"workspace");
    this.#workers=registeredWorkers(workerIds);
    this.#clock=clock;
  }
  #now(): string {
    const now=instant(this.#clock());
    if (now<this.#lastNow) refuse("Clock regression.");
    this.#lastNow=now;
    return now;
  }
  #view(j: State): JobSnapshot {
    const {key: _key, lease: _lease, ...view}=j;
    return Object.freeze({...view});
  }
  #get(jobId: string): State {
    return this.#jobs.get(jobId) ?? refuse("Job unavailable.");
  }
  #transition(j: State, status: JobStatus, reason: string | null = null) {
    j.status=status; j.reason=reason; j.revision++;
  }
  #release(j: State) { j.lease=null; j.leaseExpiresAt=null; }
  #finish(j: State, status: JobStatus, reason: string | null = null) {
    this.#release(j); this.#transition(j,status,reason);
  }
  #retry(j: State, now: string, reason: string) {
    this.#release(j);
    if (j.cancelRequested) return this.#transition(j,"cancelled","confirmed_no_effect");
    if (now>=j.request.deadlineAt) return this.#transition(j,"expired","deadline");
    if (j.attempts>=MAX_ATTEMPTS) return this.#transition(j,"failed","retry_limit");
    const available=add(now,retryDelay(j.attempts));
    if (available>=j.request.deadlineAt) return this.#transition(j,"expired","retry_past_deadline");
    j.availableAt=available; this.#transition(j,"retry_wait",reason);
  }
  #sweep(now: string) {
    for (const j of this.#jobs.values()) {
      if (terminal.has(j.status) || j.status==="reconciliation_required") continue;
      const deadline=now>=j.request.deadlineAt;
      if (j.status==="running" && (deadline || now>=j.leaseExpiresAt!)) {
        this.#finish(j,"reconciliation_required","running_lease_or_deadline_lost");
      } else if (deadline) {
        this.#finish(j,"expired","deadline");
      } else if (j.status==="leased" && now>=j.leaseExpiresAt!) {
        this.#retry(j,now,"lease_lost_before_start");
      }
    }
  }
  enqueue(raw: unknown, trustedContext: unknown): JobSnapshot {
    const now=this.#now(), c=requireCurrentContext(trustedContext,now,this.#workspace,2), request=parseRequest(raw);
    const creatorId=c.principal.userId;
    const key=digest("opossum.aio8.request.v1",[JOB_POLICY_VERSION,this.#workspace,creatorId,request.requestId,
      request.kind,request.fixture,request.notBefore,request.deadlineAt]);
    const old=this.#jobs.get(request.requestId);
    if (old) {
      if (old.key!==key) refuse("Idempotency conflict.");
      return this.#view(old);
    }
    if (request.notBefore<now || Date.parse(request.notBefore)-Date.parse(now)>MAX_SCHEDULE_MS ||
        Date.parse(request.deadlineAt)-Date.parse(now)>MAX_DEADLINE_MS) refuse("Schedule outside bounds.");
    // Retain terminal rows and idempotency keys; never evict silently.
    if (this.#jobs.size>=MAX_JOBS) refuse("Queue capacity reached.");
    const j: State={jobId:request.requestId,workspaceId:this.#workspace,creatorId,request,key,status:"queued",
      createdAt:now,availableAt:request.notBefore,revision:1,attempts:0,fence:0,cancelRequested:false,
      lease:null,leaseExpiresAt:null,result:null,reason:null,syntheticOnly:true,liveExecutionAllowed:false};
    this.#jobs.set(j.jobId,j); return this.#view(j);
  }
  inspect(jobId: unknown, trustedContext: unknown): JobSnapshot {
    const now=this.#now(), c=requireCurrentContext(trustedContext,now,this.#workspace,0), j=this.#get(uuid(jobId,"job"));
    if (c.principal.userId!==j.creatorId) refuse("Job unavailable.");
    return this.#view(j);
  }
  maintain(trustedWorker: unknown): void {
    const now=this.#now(); requireWorker(trustedWorker,this.#workspace,this.#workers,now); this.#sweep(now);
  }
  claim(trustedWorker: unknown): Claim | null {
    const now=this.#now(), workerId=requireWorker(trustedWorker,this.#workspace,this.#workers,now);
    this.#sweep(now);
    // One active lease per worker. No parallel jobs on the same synthetic worker.
    if ([...this.#jobs.values()].some(j=>j.lease?.workerId===workerId)) return null;
    const j=[...this.#jobs.values()].filter(j=>(j.status==="queued" || j.status==="retry_wait") && j.availableAt<=now)
      .sort((a,b)=>lexical(a.availableAt,b.availableAt)||lexical(a.createdAt,b.createdAt)||lexical(a.jobId,b.jobId))[0];
    if (!j) return null;
    j.attempts++; j.fence++;
    const token: LeaseToken=Object.freeze({version:1,queueId:this.#queueId,workspaceId:this.#workspace,jobId:j.jobId,
      workerId,leaseId:randomUUID(),fence:j.fence});
    j.lease=token; j.leaseExpiresAt=add(now,Math.min(LEASE_MS,Date.parse(j.request.deadlineAt)-Date.parse(now)));
    this.#transition(j,"leased"); return Object.freeze({job:this.#view(j),token});
  }
  #leased(tokenValue: unknown, trustedWorker: unknown, now: string, status: JobStatus): State {
    const workerId=requireWorker(trustedWorker,this.#workspace,this.#workers,now), t=parseLease(tokenValue);
    if (t.workspaceId!==this.#workspace || t.queueId!==this.#queueId || t.workerId!==workerId) refuse("Lease denied.");
    const j=this.#get(t.jobId);
    if (j.status!==status || !j.lease || j.lease.leaseId!==t.leaseId ||
        j.lease.fence!==t.fence || j.lease.workerId!==workerId ||
        now>=j.leaseExpiresAt! || now>=j.request.deadlineAt) refuse("Stale lease.");
    return j;
  }
  start(token: unknown, trustedWorker: unknown): JobSnapshot {
    const now=this.#now(), j=this.#leased(token,trustedWorker,now,"leased");
    this.#transition(j,"running"); return this.#view(j);
  }
  /** Runs only a fixed fake outcome table. No supplied callbacks, real receipt, or external effect. */
  runFixture(token: unknown, trustedWorker: unknown): JobSnapshot {
    const now=this.#now(), j=this.#leased(token,trustedWorker,now,"running");
    switch (j.request.fixture) {
      case "success": j.result="fixture_verified"; this.#finish(j,"completed"); break;
      case "transient_once":
        if (j.attempts>1) { j.result="fixture_verified"; this.#finish(j,"completed"); break; }
        this.#retry(j,now,"fixture_transient_no_effect"); break;
      case "transient_always": this.#retry(j,now,"fixture_transient_no_effect"); break;
      case "permanent_failure": this.#finish(j,j.cancelRequested?"cancelled":"failed","fixture_confirmed_no_effect"); break;
      case "ambiguous": this.#finish(j,"reconciliation_required","fixture_ambiguous"); break;
    }
    return this.#view(j);
  }
  cancel(rawRef: unknown, trustedContext: unknown): JobSnapshot {
    const now=this.#now(), c=requireCurrentContext(trustedContext,now,this.#workspace,2), ref=parseRef(rawRef), j=this.#get(ref.jobId);
    if (c.principal.userId!==j.creatorId || j.revision!==ref.revision) refuse("Job unavailable or stale revision.");
    if (terminal.has(j.status) || j.status==="reconciliation_required" || j.cancelRequested) refuse("Cancellation unavailable.");
    if (j.status==="running") {
      // Cancellation is a request, not a rollback or proof of no effect.
      j.cancelRequested=true; this.#transition(j,"running","cancel_requested");
    } else {
      j.cancelRequested=true; this.#finish(j,"cancelled","cancelled_before_start");
    }
    return this.#view(j);
  }
  /** Synthetic reviewer attests a fixed scenario, not production reconciliation evidence. */
  reconcile(rawRef: unknown, resolution: unknown, trustedContext: unknown): JobSnapshot {
    const now=this.#now(), c=requireCurrentContext(trustedContext,now,this.#workspace,2), ref=parseRef(rawRef),
      decision=choice(resolution,["confirmed_completed","confirmed_no_effect"],"resolution"), j=this.#get(ref.jobId);
    if (c.principal.role!=="owner" || c.principal.userId===j.creatorId || j.revision!==ref.revision ||
        j.status!=="reconciliation_required") refuse("Reconciliation denied.");
    if (decision==="confirmed_completed") {
      j.result="reconciled_completed"; this.#finish(j,"completed","synthetic_reconciled");
    } else this.#finish(j,j.cancelRequested?"cancelled":"failed","synthetic_reconciled_no_effect");
    return this.#view(j);
  }
}
