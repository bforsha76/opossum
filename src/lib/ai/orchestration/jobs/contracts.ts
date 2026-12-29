import "server-only";
import { boundedList, choice, integer, record, uuid } from "../registry/metadata";
import { instant } from "../policy/engine";

export const JOB_POLICY_VERSION = "synthetic-aio8-v1";
export const JOB_KIND = "synthetic.verify_fixture";
export const MAX_JOBS = 100;
export const MAX_WORKERS = 8;
export const MAX_ATTEMPTS = 3;
export const LEASE_MS = 10_000;
export const MAX_SCHEDULE_MS = 15 * 60_000;
export const MAX_DEADLINE_MS = 30 * 60_000;
export const WORKER_EVIDENCE_MS = 60_000;
export const FIXTURES = ["success", "transient_once", "transient_always", "permanent_failure", "ambiguous"] as const;
export type Fixture = typeof FIXTURES[number];
export type JobStatus = "queued" | "leased" | "running" | "retry_wait" | "completed" | "failed" |
  "cancelled" | "expired" | "reconciliation_required";
export type JobRequest = Readonly<{version: 1; requestId: string; kind: typeof JOB_KIND;
  fixture: Fixture; notBefore: string; deadlineAt: string}>;
export type LeaseToken = Readonly<{version: 1; queueId: string; workspaceId: string; jobId: string;
  workerId: string; leaseId: string; fence: number}>;
export type JobSnapshot = Readonly<{jobId: string; workspaceId: string; creatorId: string; request: JobRequest;
  status: JobStatus; createdAt: string; availableAt: string; revision: number; attempts: number;
  fence: number; cancelRequested: boolean; leaseExpiresAt: string | null;
  result: "fixture_verified" | "reconciled_completed" | null; reason: string | null;
  syntheticOnly: true; liveExecutionAllowed: false}>;
export type JobRef = Readonly<{jobId: string; revision: number}>;
export function parseRequest(value: unknown): JobRequest {
  const r = record(value, "synthetic job", ["version","requestId","kind","fixture","notBefore","deadlineAt"]);
  if (r.version !== 1 || r.kind !== JOB_KIND) throw Error("Unsupported synthetic job.");
  const notBefore = instant(r.notBefore), deadlineAt = instant(r.deadlineAt);
  if (deadlineAt <= notBefore) throw Error("Invalid job schedule.");
  return Object.freeze({version:1,requestId:uuid(r.requestId,"request"),kind:JOB_KIND,
    fixture:choice(r.fixture,FIXTURES,"fixture"),notBefore,deadlineAt});
}
export function parseLease(value: unknown): LeaseToken {
  const r = record(value,"lease",["version","queueId","workspaceId","jobId","workerId","leaseId","fence"]);
  if (r.version !== 1) throw Error("Unsupported lease.");
  return Object.freeze({version:1,queueId:uuid(r.queueId,"queue"),workspaceId:uuid(r.workspaceId,"workspace"),
    jobId:uuid(r.jobId,"job"),workerId:uuid(r.workerId,"worker"),leaseId:uuid(r.leaseId,"lease"),
    fence:integer(r.fence,"fence",1,MAX_ATTEMPTS)});
}
export function parseRef(value: unknown): JobRef {
  const r = record(value,"job reference",["jobId","revision"]);
  return {jobId:uuid(r.jobId,"job"),revision:integer(r.revision,"revision",1,Number.MAX_SAFE_INTEGER)};
}
export function registeredWorkers(value: unknown): ReadonlySet<string> {
  const workers = boundedList(value,"worker registry",MAX_WORKERS).map(v=>uuid(v,"worker"));
  if (!workers.length || new Set(workers).size !== workers.length) throw Error("Invalid worker registry.");
  return new Set(workers);
}
/** Trusted fixture evidence only. Not a session or production service credential. */
export function requireWorker(value: unknown, workspaceId: string, workers: ReadonlySet<string>, now: string): string {
  const c = record(value,"synthetic worker",["version","workspaceId","workerId","policyVersion","syntheticOnly","active","checkedAt","expiresAt"]);
  const workerId=uuid(c.workerId,"worker"), checked=instant(c.checkedAt), expires=instant(c.expiresAt);
  if (c.version!==1 || c.policyVersion!==JOB_POLICY_VERSION || c.syntheticOnly!==true || c.active!==true ||
      uuid(c.workspaceId,"workspace")!==workspaceId || !workers.has(workerId) || checked>now || now>=expires ||
      Date.parse(expires)-Date.parse(checked)>WORKER_EVIDENCE_MS) throw Error("Worker denied.");
  return workerId;
}
