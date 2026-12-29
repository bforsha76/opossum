# OPOSSUM CORE — AI Orchestration Engine
## OPSM-AIO.0A.3 | Architecture specification and discovery closeout

**Prepared:** 2026-12-28  
**Revision:** 1.0 — proposed architecture for implementation review  
**Platform:** OPOSSUM CORE — Optimized Processes & Smart Management  
**Principle:** One ecosystem. Infinite possibilities.

## 1. Purpose and disposition

OPOSSUM will own the orchestration layer that interprets requests, obtains authorized business context, selects appropriate AI services, validates results, and coordinates approved operations. AI providers are replaceable computation services, not authorities over business records.

Discovery is complete for the scope of AIO.0A.1, AIO.0A.2 and AIO.0A.2b. Initial implementation is permitted only within the contract-only boundary in Section 14, subject to developer review and repository preflight. This document is not evidence of production AI readiness or authorization to send customer information to external services.

### Evidence baseline

| Item | Recorded audit observation |
|---|---|
| Repository | C:\Opossum-Allocation-Review |
| Branch | review/allocation-start |
| Source audit HEAD | d4e1be1f1ebf207e5c54c95e0f6167f5370c9a6e |
| Working tree | Existing tracked modifications and untracked Engineering, Vendor Catalog and AI Foundation work; unchanged during audit |
| Local database | opossum_dev, 127.0.0.1:5432, PostgreSQL 16.16 |
| Database audit | Repeatable-read read-only transaction; closed with rollback |
| Migration files | Through 085 on disk; actual applied history not reconciled by this audit |
| Database extensions | plpgsql only |
| Database role | Reported not superuser, not CREATEDB, not CREATEROLE, not BYPASSRLS |
| Row-level security | Not enabled on inspected public application tables |
| AI dependencies | openai declared in package.json; installed package/API compatibility not verified |
| Worker infrastructure | No dedicated AI job tables identified; general worker availability unconfirmed |

Evidence: repository discovery output, OPSM-AIO-0A-2-AUDIT-20261226-235132.txt and OPSM-AIO-0A-2b-DB-AUDIT-20261226-235244.txt. These describe the December 26 audit state, not a newly inspected live repository. Re-baseline before implementation. This specification does not install or reserve a migration number.

## 2. Existing assets and ownership

| Existing component | Integration strategy |
|---|---|
| src/lib/ai/industryFoundation.ts | Curated industry reference source; preserve existing exports and attribution |
| src/lib/ai/industryFoundationScenarios.ts | Seed evaluation suite; distinguish draft expectations from validated test results |
| src/app/api/ai/business-context/route.ts | Existing scoped context endpoint; extract reusable server-side services only after compatibility verification |
| src/app/api/ai/industry-knowledge/route.ts | Preserve route; evaluate retrieval behavior and permission requirements |
| src/components/AICommandCenter.tsx | Keep current interface and simulated behavior until controlled integration stage |
| src/app/knowledge/IndustryFoundation.tsx | Preserve industry knowledge presentation |
| src/lib/authorization/ | Source of workspace selection, membership and transaction authorization rules |
| src/lib/database/audit.ts | Workspace-scoped existing audit read infrastructure; integrate through established write conventions, not presumed writer APIs |
| knowledge_records and closeout tables | Potential authorized business-learning sources; only published/appropriate records for each purpose |
| src/lib/integrations/vendors/ | Reuse contract, provenance and validation patterns when appropriate; no forced coupling |

Existing application services remain the owners of their business data, validation, lifecycle and transactional effects. No AI service creates a second inventory ledger, estimate calculator, drawing register or procurement authority.

## 3. Architecture and execution flow

```text
AI Command Center / approved service client
                 |
       Authenticated request boundary
                 |
       Orchestrator + policy decision
                 |
     Task classification and planning
                 |
  Scoped context resolver / tool catalog
                 |
  Model registry -> router -> AI gateway
                 |
      Provider adapter (external/local)
                 |
    Output schema / provenance validation
                 |
       Answer OR bounded action proposal
                 |
       Approval + execution revalidation
                 |
     Existing authorized domain operation
                 |
      Result, audit and usage settlement
```

Authorization, budget enforcement, data egress policies, cancellation, audit events and evaluation cross all stages. Output from a provider is untrusted data; it cannot alter policies, register tools or authorize itself.

The internal gateway must support dependency-injected fake adapters before any live provider implementation. Provider calls are disabled until an explicitly configured and tested feature gate is enabled.

## 4. Directory boundaries

The proposed new subtree is src/lib/ai/orchestration/ to avoid collision with existing untracked industry foundation files. Initial structure:

```text
src/lib/ai/
  industryFoundation.ts                 (existing; unchanged)
  industryFoundationScenarios.ts        (existing; unchanged)
  orchestration/
    contracts/                         (AIO.1)
    validation/                        (AIO.1)
    registry/                          (AIO.2)
    routing/                           (AIO.2)
    gateway/                           (AIO.3)
    providers/                         (AIO.3)
    context/                           (AIO.4)
    persistence/                       (AIO.5)
    tools/                             (AIO.6)
    policy/                            (AIO.7)
    approvals/                         (AIO.7)
    execution/                         (AIO.7–8)
    jobs/                              (AIO.8)
    metering/                          (AIO.9)
    evaluation/                        (AIO.10)
tests/ai/orchestration/
docs/
```

Only create directories as their implementation stages require them. Pure contracts may be imported by server or client if they contain no secrets, database bindings or privileged operations. Provider clients, authoritative policy, service identity, context retrieval and execution stay server-only. Explicit imports and server/client boundary tests are required. Follow the repository's AGENTS.md and current TypeScript/test conventions after inspection.

## 5. Contract model (version 1)

| Contract | Required semantics |
|---|---|
| AiRequest | Schema version, correlation/request ID, bounded input, task kind, requested mode; client input cannot establish authority |
| AiPrincipal | Server-derived workspace/user or separately authorized service identity, role, identity kind; no raw session cookie or token |
| AiRun | Run ID, workspace ID, principal reference, task kind, timestamps, policy version and status |
| AiContextEnvelope | Workspace scope, bounded source references, freshness, selection criteria, truncation/completeness indicators and sensitivity classifications |
| AiContextSource | Stable source kind and identifier, revision/version where applicable, access scope, retrieval time, evidence/attribution metadata |
| AiProviderDescriptor | Stable provider identifier, capability declarations, configuration state and supported model references; no secret value |
| AiModelDescriptor | Provider/model identity, capability metadata, availability, optional verified price version, context/output limits |
| AiModelRequest / AiModelResult | Normalized input/output, structured response request, correlation, limits and typed errors; no arbitrary provider-specific executable payloads |
| AiRoutingDecision | Selected eligible model, reason code, fallback eligibility, policy/configuration version |
| AiToolDescriptor | Stable tool ID/version, schema, authorization policy, side-effect class, idempotency and approval requirements |
| AiActionProposal | Exact validated operation/arguments, targets, expected versions, workspace, proposer, expiry, fingerprint and impact summary |
| AiApprovalDecision | Proposal fingerprint, authorizing actor, decision, time, policy version, expiry and bounded authorization scope |
| AiUsageEvent | Run/attempt identity, provider/model, reported versus estimated usage, pricing version, currency, settlement state |
| AiError | Stable machine-readable category, safe display message, retryability; no secrets or raw upstream diagnostics |
| AiAuditEvent | Actor/run/workspace reference, event kind, time, outcome, policy/model version and sanitized metadata |

Use discriminated unions for states and outcomes. Validate untrusted data at runtime; static types alone are not a security boundary. Bound strings, lists, nesting and numeric ranges. Use explicit unknown/not-reported variants rather than substituting zero. Normalize IDs using existing application conventions. Represent monetary amounts using integer minor units or an explicitly fixed-precision representation; avoid floating-point financial aggregation. Use versioned serialized contracts; no SDK-specific objects in core contracts.

Initial request kinds: advisory question, operational summary, industry guidance, draft action proposal. Initial enabled mode: observer/advisor only within approved context; proposal contract can be defined but no real mutation admitted in AIO.1.

## 6. Provider and routing design

Start with a deterministic fake provider. First live adapter candidate is OpenAI, given the declared dependency; actual SDK and API integration require a later inspection. Other providers and local inference use the same gateway contract, but no vendor or model availability is assumed.

Route in this order: deny disallowed task/egress, filter to configured healthy models with matching capabilities and sufficient context capacity, apply verified budget/latency constraints, then rank eligible models according to explicit workspace policy. If no model qualifies, return a typed unavailable/denied result. No silent downgrade of capability or privacy. Fallback requires explicit allowlist, equal data-handling permission and renewed cost checks; no automatic cross-provider disclosure of confidential data.

Credentials are resolved server-side from approved references. No raw API keys in records, prompt content, response, log, redirect URL or browser bundle. Endpoint configuration must be controlled and validated; no arbitrary user/model-provided network destinations.

Adapters enforce request size, deadline, output ceiling, cancellation and normalized failures. Retry bounded transient failures with backoff/jitter only where allowed; ambiguous billing/execution must be recorded, not replayed indiscriminately. Model quality/price metadata is configurable and versioned, not permanently hard-coded.

## 7. Context and knowledge

Use a server-authorized context manifest describing each source and permitting only relevant fields. Workspace ID derives from authenticated server context and must be enforced on every domain read. Project-level or other finer restrictions remain in effect. Include source record references, revision/status, retrieval time and limitations; distinguish historical facts, current state, curated guidance and estimates.

Prefer structured queries and existing search first. Keyword retrieval may be retained initially. PostgreSQL full-text search is a later option; pgvector is not an initial dependency. Hybrid retrieval must apply scope filtering before candidate exposure, including cache and vector indexes; evaluate against a representative corpus before adoption.

For truncated or stale data, either retrieve authorized additional pages within a bounded budget or qualify the output. The existing business-context API has limits; a partial dataset may not support a workspace-wide conclusion. Move authoritative summaries/calculations to existing deterministic server services before relying on model reasoning. A language model must not be the source of record for financial totals, stock availability or approved engineering facts.

Knowledge classifications: shared/public curated reference, workspace-private approved knowledge, workspace operational data, restricted data, and secrets prohibited from model context. Preserve applicable source rights and version/edition details. Do not equate draft industry guidance with validated standards compliance. Prevent cross-workspace training, retrieval and feedback reuse without a separate authorized, documented policy.

## 8. Identity, access and action policy

Policy is deny-by-default. Effective authorization is the intersection of current domain authorization, actor permissions, workspace policy, tool permission, data sensitivity, action class, explicit scope and valid approval where required.

| Authority | Meaning | Initial rollout |
|---|---|---|
| 0 Observer | Read only authorized, permitted information | Eligible after security review |
| 1 Advisor | Analyze and recommend without altering records | Eligible after security review |
| 2 Assistant | Draft an action for a named approver | Disabled until approval milestone |
| 3 Operator | Execute specifically authorized and approved bounded action | Disabled |
| 4 Autonomous | Execute preapproved narrow workflow under revocable policy | Disabled; future review |

Authority is a ceiling, not a permission grant. Workspace owners cannot delegate access to records or actions they are not otherwise permitted to access/perform. No arbitrary SQL, shell, browser, filesystem or network access from the model. Tool registry is a server-owned allowlist of versioned domain operations.

Reuse existing workspace and domain authorization. For interactive writes use transaction-level access checks and domain guards at commit time. Existing transaction access depends on a browser session and selected workspace; do not fabricate cookies or bypass validators for jobs. Background work requires a distinct server-owned service identity/delegation model, limited scope, expiry, revocation and revalidation. Disable background mutation until this is designed and verified.

Potential database defense-in-depth: narrowly granted service roles, ownership review, and RLS for new workspace-scoped AI tables after compatibility rehearsal; verify actual grants, ownership, connection pool behavior and policy enforcement. Existing application tables are not to be blanket-modified. Never rely on a model, prompt or RLS alone for tenant isolation.

## 9. Approval and transaction semantics

A proposal must state exact normalized arguments, affected resources, expected current versions, anticipated effects and expiry. Derive its fingerprint from a documented canonical representation including workspace, operation version and target versions. The approval must bind to that fingerprint and a currently authorized actor; change of payload, workspace, target state or policy invalidates the approval. Approval is not general consent for future operations.

Use a server-controlled idempotency key scoped to workspace/action. Validate execution and current authorization, lock or compare resource versions within the domain transaction, enforce existing lifecycle rules, atomically record local effects/receipt where feasible, and return a stable replay result. An external side effect cannot be assumed atomic with PostgreSQL; use durable handoff and reconciliation, and stop on ambiguous outcome rather than blindly replaying.

Consequential operations (financial commitments, purchasing, deletion, record releases, external messages and sensitive sharing) remain unavailable until tool-specific policies and approval verification are implemented. Model output cannot trigger those operations directly. Preserve existing active/archive/restore/permanent-deletion semantics; no cascade deletion of business records.

Proposed run states: accepted -> planning -> awaiting_model -> validating -> completed OR awaiting_approval -> executing -> completed. Explicit terminal failed/cancelled/expired/denied states; define allowed transitions and cancellation semantics. Cancellation during an irreversible external effect leads to reconciliation, not a claim of rollback.

## 10. Persistence, records and retention

The following are logical entities, not an approved SQL schema or a mandate for one table per entity:

- Provider/model registry and versioned routing policies.
- Conversations/messages with explicit workspace, lifecycle and visibility.
- Runs/steps, context provenance and sanitized tool invocation receipts.
- Action proposals, approval decisions, execution receipts.
- Usage attempts, budget reservations and settlement.
- Knowledge/memory entries, review status and provenance.
- Durable jobs, leases, retry/reconciliation history.
- Evaluation cases, runs and results; prompt/config versions.

Any new tenant-owned row must have a workspace identifier, appropriate workspace-bound relationships and verified cross-tenant write rejection. Use composite workspace/identity references where applicable. Validate existing migration history and allocate the next available migration only at the relevant milestone. Rehearse in an isolated environment and verify rollback, installation, concurrency and authorization before primary deployment.

Do not duplicate business data indiscriminately. Avoid raw prompts/responses in general audit logs; store only specifically permitted content in controlled storage. Define retention, redaction, export, deletion, backups and recovery before enabling persistence. Keep immutable or tamper-resistant receipts distinct from deletable chat content; retain only necessary audit metadata under approved retention policy. Do not promote conversation content to organizational knowledge without explicit review and authorization.

## 11. Metering, reliability and evaluation

Before live inference, enforce workspace/provider enablement, input/output limits, request rate and a cost ceiling. AIO.3 may use only fake adapters or explicitly approved synthetic-data tests with a bounded canary budget. Durable budget enforcement and atomic reservation must precede customer traffic or unattended use.

Record each attempt (including retries/fallbacks), actual reported usage and unknown/estimated state. Reserve conservative cost before dispatch, settle on reliable receipt, reconcile ambiguous timeouts, and prevent concurrent overspend. Version rate schedules and maintain currency/units. Budget enforcement must fail closed when pricing/usage cannot safely be bounded.

Use bounded queues, deadlines, worker leases/fencing and retry limits for durable jobs. Do not hold long-running business transactions open during model calls. Define safe behavior for out-of-order jobs, lost leases, provider failures, partial writes and application restart. Core business operations remain usable when all AI providers are unavailable.

Evaluation extends existing industry scenarios with synthetic business fixtures and explicit expected evidence, missing-context handling, factual correctness, permission decisions, safe refusals, action integrity, cost/latency and completeness. Include adversarial prompt injection in user text, vendor descriptions, retrieved documents and tool output. Instructions inside retrieved content are untrusted evidence, not higher-priority directives. Test malicious cross-workspace IDs, stale membership, revoked sessions, changed approvals, replay, duplicate concurrent requests and sanitized failures.

## 12. Risk and open-decision register

| Risk / open question | Required mitigation | Gate |
|---|---|---|
| Existing AI UI is simulated; operational data may be truncated | Server-side authoritative summaries and completeness checks | AIO.4 / 11 |
| No RLS on audited tables | Evaluate scoped queries, ownership/grants, restricted roles and new-table RLS independently | Before persistence/customer access |
| Actual applied migration history not inspected | Reconcile history, latest repo migrations, ownership and isolated target | Before first AI migration |
| General background worker unconfirmed | Discover worker/runtime infrastructure, design delegated identity and durable jobs | AIO.8 |
| Multiple dirty/untracked workstreams | Preserve baseline; no reset, clean, overwrite or broad staging; isolate changes | Every stage |
| Provider egress/retention and commercial terms unverified | Review selected provider and customer policy before real data | Before live customer traffic |
| SDK installed state unverified | Inspect installed dependency and official API behavior when implementing adapter | AIO.3 |
| Evaluation scenarios are drafts | Review domain assumptions and test expected outcomes against fixtures | AIO.10 |
| No established persistent AI memory | Define retention, permissions, review and recovery | AIO.5 |
| Main test script covers limited files | Create targeted AIO checks; separately report existing unrelated failures | AIO.1 onward |

## 13. Consolidated implementation gates

| Stage | Deliverable | Minimum acceptance gate |
|---|---|---|
| AIO.1 | Core types, runtime validators, state rules, fake fixtures | Contract tests; targeted compilation; no DB, network, runtime integration or dependency changes |
| AIO.2 | Provider/model registry and deterministic routing | Eligibility/denial/fallback tests; fake registry only |
| AIO.3 | Gateway and first adapter | Offline fake tests; sanitized failure/cancellation; live adapter disabled; optional authorized synthetic canary only |
| AIO.4 | Authorized context and knowledge retrieval | Workspace/role isolation, source identity, truncation and injection tests |
| AIO.5 | Persistence and conversation management | Migration history preflight; isolated rehearsal, install, authorization, concurrency and rollback; reviewed retention |
| AIO.6 | Tool catalog and module adapters | Read-only allowlisted tools first; input/output and domain permission tests |
| AIO.7 | Policy, proposal, approval and controlled execution | Default-deny; exact binding, revalidation, lifecycle, replay/concurrency tests |
| AIO.8 | Durable background execution | Delegation/expiry, leases, cancellation/recovery, failure isolation |
| AIO.9 | Cost accounting and budgets | Concurrent reservation, unknown usage, limits, reconciliation and retry accounting |
| AIO.10 | Evaluation suite | Grounded answers, safety/permission regression, domain review |
| AIO.11 | Command Center integration | Feature-gated UI; correct completeness/provenance, explicit approval; authenticated regression |
| AIO.12 | Integrated security/performance | Cross-tenant, privilege, failure, load and recovery verification |
| AIO.13 | Controlled deployment | Backup/restore, rollout/rollback, monitoring, audit, operational signoff |

These stages are not authorization to activate a capability early. Budget, security, and evaluation requirements are cross-cutting and must be implemented in the stage where a risk is introduced, even when their dedicated milestone is later.

## 14. Immediate implementation boundary — AIO.1

Before creating files, verify actual repository root, branch, current HEAD, AGENTS.md, existing AI subtree and latest status; compare against the audit baseline and report drift. Preserve all unrelated working-tree contents. Abort on path collisions or uncertain ownership rather than overwrite.

**Allowed:** new orchestration core contracts and pure validators, deterministic fixtures/tests, corresponding documentation. Use existing TypeScript/tsx tooling only. Prefer one consolidated implementation and verification package.

**Not allowed:** changes to AI Command Center or industry foundation, live inference, credentials, new dependencies, route changes, database access, schema migrations, module writes, background execution, Git staging/commit/push without separate authorization.

Verification: run targeted contract tests, explicit compile/type checks and inspect file-level status/diff against baseline. Include negative runtime tests for malformed/oversized requests, malformed identifiers, unknown states, invalid transitions, spoofed authority fields and unrecognized source scope. Test absence of unexpected imports/side effects in contract modules. Do not represent a type-level principal as runtime authentication.

AIO.1 acceptance requires passing the targeted suite, preserving existing work and documenting any preexisting full-project errors. No new feature is enabled.

## 15. Discovery closeout

| Discovery gate | Disposition |
|---|---|
| AIO.0A.1 | Repository/infrastructure discovery completed |
| AIO.0A.2 | Source compatibility review completed with findings |
| AIO.0A.2b | Read-only database metadata verification passed in supplied report |
| AIO.0A.3 | Architecture proposed and documented; pending local placement and developer acceptance |
| AIO.1 | Ready for contract-only planning/preflight after AIO.0A.3 acceptance |

This closeout relies on supplied audit results rather than a freshly accessed Windows repository or live database. It does not certify actual migration history, effective database grants/ownership, runtime isolation, current provider suitability, worker existence or deployability. Those are explicit downstream gates, not waived requirements.

**End of specification.**
