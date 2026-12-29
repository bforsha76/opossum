import "server-only";
import { randomUUID } from "node:crypto";
import type { AiActionProposal, AiApprovalDecision, AiToolDescriptor } from "../contracts/core";
import { parseAiActionProposal, parseAiApprovalDecision } from "../contracts/validation";
import { choice, metadataKey, record, uuid } from "../registry/metadata";
import { AIO7_POLICY_VERSION, digest, fingerprint, instant, PolicyFailure, requireCurrentContext, requireDomainEvidence } from "../policy/engine";
import type { EvidencePurpose, TrustedPolicyContext, PolicyReason } from "../policy/engine";

export const SYNTHETIC_APPROVAL_TOOL = Object.freeze({
  toolId: "synthetic.preview_record_label", toolVersion: "1.0.0", schemaVersion: "1",
  policyKey: "ai.synthetic.preview_record_label", sideEffect: "local_write", approval: "required", idempotency: "required",
} as const satisfies AiToolDescriptor);
export const PROPOSAL_TTL_MS = 15 * 60_000;
export const APPROVAL_TTL_MS = 5 * 60_000;
const MAX_PROPOSALS = 100;
export type ApprovalStatus = "pending" | "approved" | "denied" | "revoked" | "expired" | "invalidated";
export type ApprovalReason = PolicyReason | "not_found" | "fingerprint_mismatch" | "self_approval" | "stale_target" |
  "actor_changed" | "not_pending" | "not_approved" | "expired" | "capacity" | "clock_invalid";
class ApprovalFault extends Error {
  constructor(readonly reason: ApprovalReason) { super("AI approval " + reason + "."); }
}
const reject = (reason: ApprovalReason): never => { throw new ApprovalFault(reason); };
type Target = Readonly<{ recordId: string; expectedVersion: string }>;
type Draft = Readonly<{ label: string; target: Target }>;
export interface SyntheticProposal {
  readonly proposal: AiActionProposal; readonly createdAt: string; readonly schemaVersion: "1";
  readonly risk: "hypothetical_local_write"; readonly syntheticOnly: true;
}
interface Stored {
  readonly envelope: SyntheticProposal; readonly proposerSessionId: string;
  status: ApprovalStatus; decision: AiApprovalDecision | null; approvalId: string | null;
  approverRole: "owner" | "admin" | null; approverSessionId: string | null; revokedAt: string | null;
}
export interface ApprovalView {
  readonly proposalId: string; readonly fingerprint: string; readonly status: ApprovalStatus;
  readonly approvalId: string | null; readonly decision: AiApprovalDecision | null;
  readonly revokedAt: string | null; readonly executionAllowed: false;
}
export type ApprovalResult<T> = Readonly<{ outcome: "success"; value: T; executionAllowed: false } |
  { outcome: "denied"; reason: ApprovalReason; executionAllowed: false }>;
function ok<T>(value: T): ApprovalResult<T> { return Object.freeze({ outcome: "success", value, executionAllowed: false }); }
function failure<T>(e: unknown): ApprovalResult<T> {
  return Object.freeze({ outcome: "denied", reason: e instanceof ApprovalFault || e instanceof PolicyFailure ? e.reason : "invalid_input", executionAllowed: false });
}
function draft(raw: unknown): Draft {
  const o = record(raw, "synthetic draft", ["recordId", "expectedVersion", "label"]);
  if (typeof o.label !== "string" || o.label.length > 240 || /[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(o.label)) throw Error("Invalid label.");
  const label = o.label.trim().normalize("NFC");
  if (!label || Array.from(label).length > 120) throw Error("Invalid label.");
  return Object.freeze({ label, target: Object.freeze({ recordId: uuid(o.recordId, "target ID"), expectedVersion: metadataKey(o.expectedVersion, "target version") }) });
}
function draftBinding(d: Draft, workspaceId: string, runId: string): string {
  return digest("opossum.aio7.draft.v1", [AIO7_POLICY_VERSION, uuid(workspaceId,"workspace"), uuid(runId,"run"),
    SYNTHETIC_APPROVAL_TOOL.toolId, SYNTHETIC_APPROVAL_TOOL.toolVersion, SYNTHETIC_APPROVAL_TOOL.schemaVersion,
    SYNTHETIC_APPROVAL_TOOL.policyKey, d.target.recordId, d.target.expectedVersion, d.label]);
}
export function draftPolicyBinding(raw: unknown, workspaceId: string, runId: string): string { return draftBinding(draft(raw), workspaceId, runId); }
function proposalDigest(p: Omit<AiActionProposal,"fingerprint">, createdAt: string): string {
  if (p.proposer.kind !== "user") throw Error("Invalid proposer.");
  const arg = record(p.arguments, "synthetic args", ["label"]);
  return digest("opossum.aio7.proposal.v1", [p.version, p.proposalId, p.runId, p.workspaceId,
    p.proposer.userId, p.proposer.role, p.toolId, p.toolVersion, SYNTHETIC_APPROVAL_TOOL.schemaVersion,
    SYNTHETIC_APPROVAL_TOOL.policyKey, arg.label, p.targets.map(t => [t.recordId, t.expectedVersion]),
    p.policyVersion, createdAt, p.expiresAt, p.impactSummary, "hypothetical_local_write", true]);
}
/** Binding for an independently assessed decision/revalidation. No caller-provided signature or decision is trusted. */
export function proposalPolicyBinding(proposalId: string, fp: string, workspaceId: string,
  purpose: Exclude<EvidencePurpose,"draft"|"read_tool">): string {
  return digest("opossum.aio7.approval.v1", [AIO7_POLICY_VERSION, uuid(workspaceId,"workspace"),
    uuid(proposalId,"proposal"), fingerprint(fp), purpose]);
}
/** Verify the canonical proposal digest, not an authorization claim. */
export function proposalFingerprintMatches(envelope: unknown): boolean {
  try {
    const e = record(envelope, "proposal envelope", ["proposal", "createdAt", "schemaVersion", "risk", "syntheticOnly"]);
    const r = record(e.proposal,"proposal",["version","proposalId","runId","workspaceId","proposer","toolId","toolVersion","arguments","targets","fingerprint","policyVersion","expiresAt","impactSummary"]);
    if (e.schemaVersion !== "1" || e.risk !== "hypothetical_local_write" || e.syntheticOnly !== true ||
        !Array.isArray(r.targets) || r.targets.length !== 1 || Reflect.ownKeys(r.targets).length !== 2) return false;
    const td = Object.getOwnPropertyDescriptor(r.targets,"0");
    if (!td || !("value" in td) || !td.enumerable) return false;
    const t = record(td.value,"target",["recordId","expectedVersion"]);
    const a = record(r.arguments,"synthetic args",["label"]);
    const d = draft({recordId:t.recordId,expectedVersion:t.expectedVersion,label:a.label});
    if (d.label !== a.label) return false;
    const p = parseAiActionProposal({...r,targets:[d.target],arguments:{label:d.label}},uuid(r.workspaceId,"workspace"));
    const createdAt = instant(e.createdAt);
    if (p.proposer.kind !== "user" || !["owner","admin"].includes(p.proposer.role) || p.policyVersion !== AIO7_POLICY_VERSION ||
      p.toolId !== SYNTHETIC_APPROVAL_TOOL.toolId || p.toolVersion !== SYNTHETIC_APPROVAL_TOOL.toolVersion ||
      Date.parse(p.expiresAt) - Date.parse(createdAt) !== PROPOSAL_TTL_MS ||
      p.impactSummary !== "Synthetic label preview only; no business record will be modified.") return false;
    return proposalDigest(p,createdAt) === p.fingerprint;
  } catch { return false; }
}
export interface CurrentProposalEvidence {
  readonly proposerContext: unknown; readonly proposerEvidence: unknown;
  readonly target: unknown;
}
export class SyntheticApprovalEngine {
  readonly #workspace: string;
  readonly #clock: () => string;
  readonly #items = new Map<string,Stored>();
  #lastTime: string | null = null;
  constructor(workspaceId: string, clock: () => string = () => new Date().toISOString()) {
    this.#workspace = uuid(workspaceId,"workspace"); this.#clock = clock;
  }
  #now(): string {
    try {
      const now = instant(this.#clock());
      if (this.#lastTime !== null && now < this.#lastTime) reject("clock_invalid");
      this.#lastTime = now; return now;
    } catch { return reject("clock_invalid"); }
  }
  #view(s: Stored): ApprovalView {
    return Object.freeze({ proposalId:s.envelope.proposal.proposalId, fingerprint:s.envelope.proposal.fingerprint,
      status:s.status, approvalId:s.approvalId, decision:s.decision, revokedAt:s.revokedAt, executionAllowed:false });
  }
  #lookup(raw: unknown, now: string): Stored {
    const r=record(raw,"proposal reference",["proposalId","fingerprint"]);
    const s=this.#items.get(uuid(r.proposalId,"proposal")); if (!s) return reject("not_found");
    if(fingerprint(r.fingerprint)!==s.envelope.proposal.fingerprint||!proposalFingerprintMatches(s.envelope)) reject("fingerprint_mismatch");
    if ((s.status==="pending"||s.status==="approved") &&
      (now>=s.envelope.proposal.expiresAt||(s.decision!==null&&now>=s.decision.expiresAt))) s.status="expired";
    return s;
  }
  #actor(raw: unknown, evidence: unknown, purpose: Exclude<EvidencePurpose,"draft"|"read_tool">, s: Stored, now: string): TrustedPolicyContext {
    const p=s.envelope.proposal,c=requireCurrentContext(raw,now,this.#workspace,2);
    requireDomainEvidence(evidence,c,purpose,proposalPolicyBinding(p.proposalId,p.fingerprint,this.#workspace,purpose),now);
    return c;
  }
  #currentProposer(raw: unknown, s: Stored, now: string) {
    const evidence=record(raw,"current proposal evidence",["proposerContext","proposerEvidence","target"]);
    const p=s.envelope.proposal,a=this.#actor(evidence.proposerContext,evidence.proposerEvidence,"revalidate_proposer",s,now);
    if(p.proposer.kind!=="user"||p.proposer.userId!==a.principal.userId||p.proposer.role!==a.principal.role||s.proposerSessionId!==a.sessionId) reject("actor_changed");
    const t=record(evidence.target,"current target",["workspaceId","recordId","version","active"]);
    if(uuid(t.workspaceId,"workspace")!==this.#workspace||uuid(t.recordId,"target")!==p.targets[0].recordId) reject("stale_target");
    const targetVersion=metadataKey(t.version,"version");
    if(typeof t.active!=="boolean") reject("invalid_input");
    if(targetVersion!==p.targets[0].expectedVersion||!t.active){s.status="invalidated";reject("stale_target");}
  }
  /** Trusted run ID is supplied separately. Raw draft cannot supply identity, policy, approval or tool ID. */
  createDraft(raw: unknown, runId: string, trustedContext: unknown, evidence: unknown): ApprovalResult<SyntheticProposal> {
    try {
      const now=this.#now(), d=draft(raw), run=uuid(runId,"run");
      const c=requireCurrentContext(trustedContext,now,this.#workspace,2);
      requireDomainEvidence(evidence,c,"draft",draftBinding(d,this.#workspace,run),now);
      if(this.#items.size>=MAX_PROPOSALS) reject("capacity");
      const proposalId=randomUUID();
      if(this.#items.has(proposalId)) reject("capacity");
      const base:Omit<AiActionProposal,"fingerprint">={version:1,proposalId,runId:run,workspaceId:this.#workspace,
        proposer:c.principal,toolId:SYNTHETIC_APPROVAL_TOOL.toolId,toolVersion:SYNTHETIC_APPROVAL_TOOL.toolVersion,
        arguments:Object.freeze({label:d.label}),targets:Object.freeze([d.target]),policyVersion:AIO7_POLICY_VERSION,
        expiresAt:new Date(Date.parse(now)+PROPOSAL_TTL_MS).toISOString(),
        impactSummary:"Synthetic label preview only; no business record will be modified."};
      const p=Object.freeze({...base,fingerprint:proposalDigest(base,now)});
      const envelope:SyntheticProposal=Object.freeze({proposal:p,createdAt:now,schemaVersion:"1",risk:"hypothetical_local_write",syntheticOnly:true});
      if(!proposalFingerprintMatches(envelope)) reject("invalid_input");
      this.#items.set(proposalId,{envelope,proposerSessionId:c.sessionId,status:"pending",decision:null,approvalId:null,
        approverRole:null,approverSessionId:null,revokedAt:null});
      return ok(envelope);
    } catch(e){return failure(e);}
  }
  decide(raw: unknown, approverContext: unknown, approverEvidence: unknown, current: unknown): ApprovalResult<ApprovalView> {
    try {
      const now=this.#now(),r=record(raw,"decision",["proposalId","fingerprint","decision"]);
      const decision=choice(r.decision,["approved","denied"],"decision");
      const s=this.#lookup({proposalId:r.proposalId,fingerprint:r.fingerprint},now);
      if(s.status==="expired") reject("expired");
      if(s.status!=="pending") reject("not_pending");
      const a=this.#actor(approverContext,approverEvidence,decision==="approved"?"approve":"deny",s,now),p=s.envelope.proposal;
      if(p.proposer.kind!=="user"||a.principal.userId===p.proposer.userId) reject("self_approval");
      this.#currentProposer(current,s,now);
      const expiresAt=new Date(Math.min(Date.parse(p.expiresAt),Date.parse(now)+APPROVAL_TTL_MS)).toISOString();
      const checked=parseAiApprovalDecision({proposalId:p.proposalId,workspaceId:this.#workspace,fingerprint:p.fingerprint,
        actorUserId:a.principal.userId,policyVersion:AIO7_POLICY_VERSION,decision,decidedAt:now,expiresAt},this.#workspace);
      s.decision=Object.freeze(checked);s.approvalId=randomUUID();s.approverRole=a.principal.role as "owner"|"admin";
      s.approverSessionId=a.sessionId;s.status=decision;
      return ok(this.#view(s));
    }catch(e){return failure(e);}
  }
  /** Revocation by the original approving actor only; no silent replacement, no self-approval, no execution. */
  revoke(raw: unknown, approverContext: unknown, evidence: unknown): ApprovalResult<ApprovalView> {
    try {
      const now=this.#now(),s=this.#lookup(raw,now);
      if(s.status==="expired") reject("expired");
      if(s.status!=="approved"||!s.decision) return reject("not_approved");
      const a=this.#actor(approverContext,evidence,"revoke",s,now);
      if(a.principal.userId!==s.decision.actorUserId||a.principal.role!==s.approverRole||a.sessionId!==s.approverSessionId) reject("actor_changed");
      s.status="revoked";s.revokedAt=now;return ok(this.#view(s));
    }catch(e){return failure(e);}
  }
  /** Revalidate only for a synthetic review. Never emits an executable capability or performs a write. */
  review(raw: unknown, approverContext: unknown, approverEvidence: unknown, current: unknown): ApprovalResult<ApprovalView> {
    try{
      const now=this.#now(),s=this.#lookup(raw,now);
      if(s.status==="expired") reject("expired");
      if(s.status!=="approved"||!s.decision) return reject("not_approved");
      const a=this.#actor(approverContext,approverEvidence,"revalidate_approver",s,now);
      if(a.principal.userId!==s.decision.actorUserId||a.principal.role!==s.approverRole||a.sessionId!==s.approverSessionId) reject("actor_changed");
      this.#currentProposer(current,s,now);
      return ok(this.#view(s));
    }catch(e){return failure(e);}
  }
}
