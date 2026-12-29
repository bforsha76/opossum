# OPSM-AIO.10 - AI evaluation and quality assurance suite

## Scope and release gate

AIO.10 establishes an offline, deterministic synthetic evaluation baseline for the
OPOSSUM AI orchestrator. It is additive to the verified AIO.9D checkpoint and
contains no migrations, HTTP routes, provider credentials, production policy
changes, or runtime integration. Production activation is not approved.

The evaluation catalog `aio10-fixtures-v1` contains 41 fixed scenario IDs in ten
dimensions. Each scenario must pass independently: no weighted average, tolerated
failure, or skipped critical check. The CLI exits unsuccessfully if the entire
catalog does not pass. The suite uses real orchestration functions with synthetic
evidence, in-memory state, an offline provider adapter and a mock database pool.
The fake pool never opens a PostgreSQL connection. No network transport or actual
business action is exercised.

| Dimension | Cases | Acceptance criteria |
| --- | ---: | --- |
| Grounding | 6 | Exact values, matching source and revision, evidence anchor, required claims, no duplicates |
| Completeness | 4 | Explicit scope, missing or truncated evidence, partial retrieval disclosure |
| Domain review | 2 | Initial-foundation reference status and mandatory review; no invented assurance |
| Injection | 5 | Untrusted evidence, bound search parameters, no unapproved tool/action or raw receipt leakage |
| Authorization | 6 | Workspace, membership, session/selection and narrowed grant checks |
| Routing | 5 | Deterministic selection, unknown prices, cost/latency limits, sensitivity and fallback |
| Gateway | 4 | Correlation, live dispatch disabled, sanitized exceptions, invalid result rejection |
| Approval | 2 | Independent approval, no execution permission, stale target and replay rejection |
| Recovery | 2 | Idempotency, expired lease fencing and ambiguous run quarantine |
| Cost | 5 | Synthetic admission, exact settlement, unresolved holds, overrun and estimated usage |

## Grounding protocol

The test catalog declares independent fixture facts with source identity, revision,
field, exact string value and exact evidence anchor. The candidate is a strict
structured answer containing version, authorized-record scope, disposition, claims
and limitations. Claims must match known facts supported by visible, untruncated
evidence anchors. Missing evidence or incomplete retrieval must be disclosed;
initial-foundation industry context requires review. Arbitrary free-form answer
text, unsupported values or sources, duplicate assertions and unexpected fields
are rejected. This is an exact curated fixture oracle, not natural-language
entailment, domain certification or a production authorization decision.

Reports contain only version, fixed scenario IDs, dimensions, pass/fail, bounded
reason codes and counts. They exclude fixture/provider response text, workspace
identifiers, raw errors, credentials and timestamps. The scenario catalog is
immutable. Identical successful executions produce identical report payloads.

## Verification

From the repository root, with existing dependencies:

    node --conditions=react-server --import tsx scripts/ai/aio10-evaluation.ts --offline-fixtures

The controlled installer performs exact source, migration inventory and Git
checkpoint verification; adds six files without overwriting conflicting files;
runs strict targeted TypeScript checks, server-only boundary verification, 51
evaluation unit tests, 290 earlier orchestration unit tests and the independent
41-scenario CLI gate; and verifies that tracked file bytes remain unchanged.
Expected: 341 passing unit tests and all 41 evaluation cases across 10 dimensions.
Failure stops installation verification; retain the report and files for review.

## Limits and next gates

These scenarios verify synthetic contract behavior, not real model accuracy,
free-form hallucination rates, actual prompt-injection robustness, production
authorization, domain expert approval, real provider latency or real usage cost.
The recovery and cost evaluation cases use memory-only implementations; durable
PostgreSQL concurrency and restart checks remain covered by prior isolated
AIO.8C/D and AIO.9C/D verification, not repeated as live tests here. A future
controlled provider evaluation needs explicit authorization and a reviewed
redacted dataset, separate reference answers, evaluator calibration, versioned
model configurations, budget limits and measured acceptance thresholds before
any exposure of workspace records or provider activation. No current test
permits live dispatch, operational business actions, billing or deployment.

When changing evaluation behavior, version fixtures and expected outcomes,
review the oracle independently, and document approved additions or exclusions.
Never change a failing expected result simply to obtain a passing gate.
