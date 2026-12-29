# OPSM-AIO.2 — Provider registry and intelligent model routing

**Status:** Offline, contract-level implementation. No live providers are enabled. This is a deterministic model-selection planner, not model inference or authorization to dispatch.

## Files and dependencies

- registry/metadata.ts: strict bounded metadata checks, composite model identity and stable ordering.
- registry/registry.ts: validated immutable provider/model snapshots using AIO.1 descriptors; validates provider membership, references, capabilities and duplicate identities.
- routing/route.ts: explicit workspace routing request/policy contracts, eligibility, ranking, integer token-cost estimate and fallback re-planning.
- tests/ai/orchestration/registry-routing.test.ts: synthetic provider/model fixtures only; no real endpoint, price, key or customer data.
- Existing AIO.1 files remain unchanged.

## Routing decisions

The caller must derive workspace identity, sensitivity, scope, request metadata, token upper bounds and policy from trusted server-side services. The request and policy shapes do not authenticate the caller. This package exposes no HTTP route, no live adapter, and no default active registry. It accepts only validated registry snapshots.

Reject disabled/mismatched workspace policy, disallowed task, draft mode and restricted data. Every candidate must be explicitly allowlisted for the relevant sensitivity, configured, available, match mandatory text and extra requested capabilities, fit input plus output in context, fit output limit, and have verified price metadata in the policy's currency. An optional latency-estimate ceiling fails closed on unknown or excessive estimates. All latency data in tests are synthetic; the planner does not measure health or latency or guarantee a response time.

Price fields reuse AIO.1: currency microunits per million tokens. Estimate input and maximum output separately using exact BigInt arithmetic with upward rounding; sum and compare against the configured aggregate prospective token-cost ceiling. Unknown price, overflow and currency mismatch fail closed. This is NOT a billing quote, actual provider charge, complete pricing engine, budget reservation or durable spending limit. Additional fees, actual tokenization, pricing provenance and concurrency controls must be implemented before live customer traffic.

Rank eligible candidates by policy: lowest cost then priority, or priority then cost. Smaller numeric priority is preferred. Break exact ties using lexical provider then model ID. No random selection or capability downgrade. The returned decision includes versioned registry/policy metadata, selected model and cost basis, and safe exclusion codes for allowlisted candidates. Diagnostics are internal.

## Fallback

Initial fallbackEligible means at least one distinct candidate is available under the current metadata, permitted fallback policy and prospective remaining aggregate cost. It is advisory, not an instruction to dispatch.

selectAiFallback evaluates a fresh registry/policy against trusted previous attempt history, original normalized request metadata, same policy version and currency, unique attempt identities, permitted failure categories and consumed/retained cost. It never selects the same model pair again, honors a maximum of 0–3 fallback attempts and the aggregate ceiling, and requires each fallback route to be explicitly allowed. Cross-provider fallback requires explicit opt-in and public classification; private context cannot automatically cross providers even if the flag is set. Restricted context is denied. Only confirmed no-inflight unavailable or rate-limited failures can proceed; unknown outcome, timeout or ambiguous billing requires reconciliation. Prior history must be derived from trusted execution records, not browser input. The caller must additionally bind the actual payload and revalidate provider/data policy before dispatch. No actual retry/fallback or charge occurs here.

## Verification and next gate

Run the existing 21 AIO.1 regression tests and new AIO.2 suite together; targeted strict TypeScript checks use installed tools. Verify prior source hashes, isolated file additions and unchanged Git status/diff/hashes for unrelated workstreams. No server, database, dependencies, secrets or external calls.

AIO.3 must supply fake adapter execution and normalized request/result validation, deadlines/cancellation, provider-side error mapping and explicit disabled-by-default live integration. Actual credentials, egress review, pricing/usage reconciliation, durable budgeting, authentication and end-to-end workspace security remain later gates. Do not expose this planner as a production API until those controls are integrated.
