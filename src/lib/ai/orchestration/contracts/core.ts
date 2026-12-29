/** AIO.1: provider-independent data contracts. No authentication or execution. */
export const AI_CONTRACT_VERSION = 1 as const;
export const AI_TASK_KINDS = ["advisory_question", "operational_summary", "industry_guidance", "draft_action_proposal"] as const;
export type AiTaskKind = typeof AI_TASK_KINDS[number];
export type AiAuthority = 0 | 1 | 2 | 3 | 4;
export type AiWorkspaceRole = "owner" | "admin" | "manager" | "member" | "viewer";
export type AiRequestMode = "observer" | "advisor" | "draft";
export interface AiRequest {
  readonly version: 1;
  readonly requestId: string;
  readonly task: AiTaskKind;
  readonly mode: AiRequestMode;
  readonly input: string;
}
/** Describes a server-established identity; constructing this type does NOT authenticate it. */
export type AiPrincipal =
  | { readonly kind: "user"; readonly workspaceId: string; readonly userId: string; readonly role: AiWorkspaceRole }
  | { readonly kind: "service"; readonly workspaceId: string; readonly serviceId: string; readonly delegationId: string };
export const AI_RUN_STATES = ["accepted", "planning", "awaiting_model", "validating", "awaiting_approval", "executing", "completed", "failed", "cancelled", "expired", "denied", "reconciliation_required"] as const;
export type AiRunState = typeof AI_RUN_STATES[number];
export interface AiRun {
  readonly version: 1;
  readonly runId: string;
  readonly requestId: string;
  readonly principal: AiPrincipal;
  readonly task: AiTaskKind;
  readonly policyVersion: string;
  readonly state: AiRunState;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export type AiSensitivity = "public" | "workspace_private" | "restricted";
export type AiContextSource =
  | { readonly scope: "shared"; readonly kind: "industry_reference"; readonly sourceId: string; readonly sensitivity: "public"; readonly retrievedAt: string; readonly revision?: string }
  | { readonly scope: "workspace"; readonly workspaceId: string; readonly kind: "knowledge_record" | "operational_record" | "closeout"; readonly sourceId: string; readonly sensitivity: "workspace_private" | "restricted"; readonly retrievedAt: string; readonly revision?: string };
export interface AiContextEnvelope {
  readonly version: 1;
  readonly workspaceId: string;
  readonly retrievedAt: string;
  readonly completeness: "complete_for_scope" | "partial" | "unknown";
  readonly selection: string;
  readonly sources: readonly AiContextSource[];
}
export const AI_CAPABILITIES = ["text", "structured_output", "vision", "tool_proposals", "embeddings"] as const;
export type AiCapability = typeof AI_CAPABILITIES[number];
export interface AiProviderDescriptor {
  readonly providerId: string;
  readonly configuration: "disabled" | "configured";
  readonly capabilities: readonly AiCapability[];
  readonly modelIds: readonly string[];
}
export type AiModelPrice = { readonly state: "unknown" } | {
  readonly state: "verified";
  readonly priceVersion: string;
  readonly currency: string;
  /** Integer millionths of a currency unit PER MILLION tokens, not a cost total. */
  readonly inputMicrounitsPerMillionTokens: number;
  readonly outputMicrounitsPerMillionTokens: number;
};
export interface AiModelDescriptor {
  readonly providerId: string;
  readonly modelId: string;
  readonly availability: "disabled" | "available" | "unavailable";
  readonly capabilities: readonly AiCapability[];
  readonly contextTokenLimit: number;
  readonly outputTokenLimit: number;
  readonly price: AiModelPrice;
}
export interface AiModelRequest {
  readonly version: 1;
  readonly runId: string;
  readonly attemptId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly input: string;
  readonly maxOutputTokens: number;
  readonly deadlineAt: string;
  readonly responseKind: "text" | "structured";
}
export type AiErrorCategory = "invalid_input" | "denied" | "unavailable" | "timeout" | "rate_limited" | "budget_exceeded" | "invalid_output" | "conflict" | "internal";
export interface AiError {
  readonly category: AiErrorCategory;
  readonly message: string;
  readonly retryable: boolean;
}
export type AiTokenUsage =
  | { readonly state: "unknown" }
  | { readonly state: "reported" | "estimated"; readonly inputTokens: number; readonly outputTokens: number };
export type AiModelResult =
  | { readonly outcome: "success"; readonly runId: string; readonly attemptId: string; readonly text: string; readonly usage: AiTokenUsage }
  | { readonly outcome: "failure"; readonly runId: string; readonly attemptId: string; readonly error: AiError; readonly usage: AiTokenUsage };
export type AiRoutingDecision =
  | { readonly outcome: "selected"; readonly providerId: string; readonly modelId: string; readonly policyVersion: string; readonly reason: string; readonly fallbackEligible: boolean }
  | { readonly outcome: "denied" | "unavailable"; readonly policyVersion: string; readonly reason: string };
export type AiJsonValue = null | boolean | number | string | readonly AiJsonValue[] | { readonly [key: string]: AiJsonValue };
export interface AiToolDescriptor {
  readonly toolId: string;
  readonly toolVersion: string;
  readonly schemaVersion: string;
  readonly policyKey: string;
  readonly sideEffect: "read" | "local_write" | "external_effect";
  readonly idempotency: "required" | "not_applicable";
  readonly approval: "required" | "not_applicable";
}
export interface AiActionTarget { readonly recordId: string; readonly expectedVersion: string }
export interface AiActionProposal {
  readonly version: 1;
  readonly proposalId: string;
  readonly runId: string;
  readonly workspaceId: string;
  readonly proposer: AiPrincipal;
  readonly toolId: string;
  readonly toolVersion: string;
  readonly arguments: AiJsonValue;
  readonly targets: readonly AiActionTarget[];
  readonly fingerprint: string;
  readonly policyVersion: string;
  readonly expiresAt: string;
  readonly impactSummary: string;
}
export interface AiApprovalDecision {
  readonly proposalId: string;
  readonly workspaceId: string;
  readonly fingerprint: string;
  readonly actorUserId: string;
  readonly policyVersion: string;
  readonly decision: "approved" | "denied";
  readonly decidedAt: string;
  readonly expiresAt: string;
}
export type AiCost =
  | { readonly state: "unknown" }
  | { readonly state: "estimated" | "settled"; readonly currency: string; readonly amountMicrounits: number; readonly priceVersion: string };
export interface AiUsageEvent {
  readonly runId: string;
  readonly attemptId: string;
  readonly workspaceId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly tokens: AiTokenUsage;
  readonly cost: AiCost;
  readonly settlement: "pending" | "settled" | "reconciliation_required";
  readonly occurredAt: string;
}
export interface AiAuditEvent {
  readonly runId: string;
  readonly workspaceId: string;
  readonly actor: AiPrincipal;
  readonly occurredAt: string;
  readonly kind: "run_state" | "routing" | "policy" | "approval" | "execution" | "usage";
  readonly outcome: "success" | "failure" | "denied" | "pending";
  readonly policyVersion: string;
  readonly reasonCode: string;
}
