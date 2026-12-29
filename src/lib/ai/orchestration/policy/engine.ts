import "server-only";
import { createHash } from "node:crypto";
import type { AiAuthority, AiPrincipal } from "../contracts/core";
import { parseAiPrincipal } from "../contracts/validation";
import { choice, flag, integer, record, uuid } from "../registry/metadata";
import { parseReadToolCall } from "../tools/catalog";

export const AIO7_POLICY_VERSION = "synthetic-aio7-v1";
export const POLICY_EVIDENCE_MAX_MS = 60_000;
export type UserPrincipal = Extract<AiPrincipal, { kind: "user" }>;
export type PolicyReason = "invalid_input" | "invalid_context" | "workspace_mismatch" | "inactive_authority" |
  "policy_mismatch" | "authority_ceiling" | "domain_denied" | "stale_evidence" | "classification_denied" |
  "egress_disabled" | "tool_disabled";
export type PolicyDecision = Readonly<{ outcome: "eligible_for_synthetic_review"; policyVersion: string; executionAllowed: false } |
  { outcome: "denied"; reason: PolicyReason; policyVersion: string; executionAllowed: false }>;
export class PolicyFailure extends Error {
  constructor(readonly reason: PolicyReason) { super("AI policy " + reason + "."); this.name = "PolicyFailure"; }
}
const refuse = (reason: PolicyReason): never => { throw new PolicyFailure(reason); };
export function instant(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw Error("Invalid instant.");
  return value;
}
export function digest(domain: string, normalized: readonly unknown[]): string {
  // Internal callers supply only normalized arrays of primitives/arrays, never arbitrary serialized objects.
  return createHash("sha256").update(JSON.stringify([domain, ...normalized]), "utf8").digest("hex");
}
export function fingerprint(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw Error("Invalid fingerprint.");
  return value;
}
function currentWindow(checked: unknown, expires: unknown, now: string) {
  const a = instant(checked), b = instant(expires);
  if (a > now || now >= b || b <= a || Date.parse(b) - Date.parse(a) > POLICY_EVIDENCE_MAX_MS) refuse("stale_evidence");
}
export interface TrustedPolicyContext {
  readonly version: 1; readonly principal: UserPrincipal; readonly sessionId: string;
  readonly selectedWorkspaceId: string; readonly policyVersion: string; readonly authorityCeiling: AiAuthority;
  readonly workspaceActive: boolean; readonly membershipActive: boolean; readonly sessionActive: boolean;
  readonly syntheticOnly: true; readonly checkedAt: string; readonly expiresAt: string;
}
/** A validation boundary for independently obtained server evidence, not an authentication function.
 * Never construct this context or domain evidence from model/browser fields or accept it over a public route. */
export function requireCurrentContext(value: unknown, nowValue: unknown, workspaceValue: unknown, required: 0 | 1 | 2): TrustedPolicyContext {
  let c: Record<string, unknown>, principal: AiPrincipal, now: string, workspace: string, sessionId: string, ceiling: AiAuthority;
  try {
    now = instant(nowValue); workspace = uuid(workspaceValue, "workspace");
    c = record(value, "trusted context", ["version", "principal", "sessionId", "selectedWorkspaceId", "policyVersion", "authorityCeiling",
      "workspaceActive", "membershipActive", "sessionActive", "syntheticOnly", "checkedAt", "expiresAt"]);
    if (c.version !== 1 || c.syntheticOnly !== true) throw Error("Not synthetic.");
    principal = parseAiPrincipal(c.principal);
    sessionId = uuid(c.sessionId, "session"); ceiling = integer(c.authorityCeiling, "authority ceiling", 0, 4) as AiAuthority;
    uuid(c.selectedWorkspaceId, "selected workspace");
    flag(c.workspaceActive, "workspace active"); flag(c.membershipActive, "membership active"); flag(c.sessionActive, "session active");
  } catch { return refuse("invalid_context"); }
  if (principal.kind !== "user") return refuse("inactive_authority");
  if (principal.workspaceId !== workspace || uuid(c.selectedWorkspaceId, "selected workspace") !== workspace) refuse("workspace_mismatch");
  if (c.policyVersion !== AIO7_POLICY_VERSION) refuse("policy_mismatch");
  if (c.workspaceActive !== true || c.membershipActive !== true || c.sessionActive !== true ||
    (principal.role !== "owner" && principal.role !== "admin")) refuse("inactive_authority");
  // Authority is a ceiling, never a grant. Operator/autonomous authority is not admitted.
  if (ceiling > 2 || ceiling < required) refuse("authority_ceiling");
  try { currentWindow(c.checkedAt, c.expiresAt, now); }
  catch (e) { if (e instanceof PolicyFailure) throw e; return refuse("invalid_context"); }
  return Object.freeze({ version: 1, principal: Object.freeze(principal), sessionId, selectedWorkspaceId: workspace,
    policyVersion: AIO7_POLICY_VERSION, authorityCeiling: ceiling, workspaceActive: true, membershipActive: true,
    sessionActive: true, syntheticOnly: true, checkedAt: instant(c.checkedAt), expiresAt: instant(c.expiresAt) });
}
export type EvidencePurpose = "read_tool" | "draft" | "approve" | "deny" | "revoke" | "revalidate_proposer" | "revalidate_approver";
export interface DomainEvidence {
  readonly version: 1; readonly workspaceId: string; readonly userId: string; readonly sessionId: string;
  readonly role: "owner" | "admin"; readonly policyVersion: string; readonly purpose: EvidencePurpose;
  readonly binding: string; readonly classification: "workspace_private"; readonly decision: "allowed";
  readonly checkedAt: string; readonly expiresAt: string;
}
/** Exact request/caller binding; a boolean, role alone or broader workspace grant is insufficient. */
export function requireDomainEvidence(raw: unknown, context: TrustedPolicyContext, purpose: EvidencePurpose, binding: string, now: string): DomainEvidence {
  try {
    const e = record(raw, "domain evidence", ["version", "workspaceId", "userId", "sessionId", "role", "policyVersion",
      "purpose", "binding", "classification", "decision", "checkedAt", "expiresAt"]);
    if (e.version !== 1 || uuid(e.workspaceId, "workspace") !== context.principal.workspaceId ||
      uuid(e.userId, "user") !== context.principal.userId || uuid(e.sessionId, "session") !== context.sessionId ||
      e.role !== context.principal.role || e.policyVersion !== context.policyVersion || e.purpose !== purpose ||
      fingerprint(e.binding) !== fingerprint(binding) || e.decision !== "allowed") refuse("domain_denied");
    if (e.classification !== "workspace_private") refuse("classification_denied");
    currentWindow(e.checkedAt, e.expiresAt, now);
    return Object.freeze({ version: 1, workspaceId: context.principal.workspaceId, userId: context.principal.userId,
      sessionId: context.sessionId, role: context.principal.role as "owner" | "admin", policyVersion: context.policyVersion,
      purpose, binding, classification: "workspace_private", decision: "allowed", checkedAt: instant(e.checkedAt), expiresAt: instant(e.expiresAt) });
  } catch (e) { if (e instanceof PolicyFailure) throw e; return refuse("domain_denied"); }
}
export function readPolicyBinding(rawCall: unknown, workspaceId: string): string {
  const c = parseReadToolCall(rawCall);
  return digest("opossum.aio7.read.v1", [AIO7_POLICY_VERSION, uuid(workspaceId, "workspace"), c.callId, c.tool.toolId,
    c.tool.toolVersion, c.tool.schemaVersion, c.tool.policyKey, c.recordIds, c.limit, c.terms]);
}
export function policyDenied(reason: PolicyReason): PolicyDecision {
  return Object.freeze({ outcome: "denied", reason, policyVersion: AIO7_POLICY_VERSION, executionAllowed: false });
}
const eligible = (): PolicyDecision => Object.freeze({ outcome: "eligible_for_synthetic_review", policyVersion: AIO7_POLICY_VERSION, executionAllowed: false });
/** Synthetic review only. The AIO.6 executor still requires its own independent current grant. */
export function evaluateReadPolicy(rawCall: unknown, trustedContext: unknown, evidence: unknown, workspaceId: string, now: string): PolicyDecision {
  let binding: string;
  try { binding = readPolicyBinding(rawCall, workspaceId); } catch { return policyDenied("tool_disabled"); }
  try {
    const context = requireCurrentContext(trustedContext, now, workspaceId, 0);
    requireDomainEvidence(evidence, context, "read_tool", binding, instant(now));
    return eligible();
  } catch (e) { return policyDenied(e instanceof PolicyFailure ? e.reason : "invalid_input"); }
}
/** Data handling is a policy review, not authority to access records. External dispatch is always denied,
 * including public data, until the separate runtime and provider-egress gates are complete. */
export function evaluateDataPolicy(raw: unknown, trustedClassification: unknown, trustedContext: unknown, workspaceId: string, now: string): PolicyDecision {
  try {
    const r = record(raw, "data handling", ["destination", "mode"]);
    const classification = choice(trustedClassification, ["public", "workspace_private", "restricted", "secret"], "classification");
    const destination = choice(r.destination, ["synthetic_local", "external_provider", "external_recipient"], "destination");
    const mode = choice(r.mode, ["observer", "advisor", "draft"], "mode");
    requireCurrentContext(trustedContext, now, workspaceId, mode === "observer" ? 0 : mode === "advisor" ? 1 : 2);
    if (classification === "restricted" || classification === "secret") return policyDenied("classification_denied");
    if (destination !== "synthetic_local") return policyDenied("egress_disabled");
    return eligible();
  } catch (e) { return policyDenied(e instanceof PolicyFailure ? e.reason : "invalid_input"); }
}
