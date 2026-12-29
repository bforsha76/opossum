# OPSM-AIO.8 — Controlled execution and background processing

## Scope and status

AIO.8 installs a server-only, bounded, single-process **synthetic reference state
machine**. This is the execution contract and verification checkpoint, not a
durable worker deployment. The fixture job `synthetic.verify_fixture` produces
only a predefined synthetic result or failure scenario. It is not a registered
business tool or an AIO.7 proposal execution path. There is no route, scheduler
daemon, DB connection, external model call, business operation, provider egress,
credential retrieval or dependency change. The prior policy engine and every
approval still have execution disabled. Every snapshot identifies
`syntheticOnly: true` and `liveExecutionAllowed: false`.

The four additive files are the job contract, queue, regression suite, and this
document. The existing orchestration tree, migrations and application are not
modified.

## Reference contracts

- Strict request: version 1, UUID request ID, fixed job kind and fixture enum,
  canonical UTC not-before and deadline instants. Reject all extra fields,
  arbitrary prompts, tool IDs, record IDs, credentials, SQL and callback payloads.
- One queue instance is bound to a single workspace. Creator and selected
  workspace come from AIO.7 independently obtained synthetic user context, not
  from the request. Require current owner/admin context at authority ceiling 2
  for enqueue and cancel, and current context at ceiling 0–2 for creator reads.
  This is not domain authorization or delegation.
- Replay identity is workspace + request ID, with canonical payload, creator
  and AIO.8 policy version in the fingerprint. Exact replay returns existing
  state; conflicting replay fails. Terminal rows remain in the capacity ledger.
- Retain at most 100 jobs per instance, including terminal ones, and register
  at most eight distinct synthetic workers. The registry is constructor-owned;
  evidence is short-lived, workspace-scoped, versioned and active. Every
  claim/start/run/maintenance operation revalidates that evidence. It is trusted
  fixture data, not a cryptographically authenticated worker credential.
- Not-before up to 15 minutes ahead, deadline up to 30 minutes from acceptance.
  Claim only due jobs in order of availability, creation, then UUID; a worker
  may hold one active lease. Lease ends after 10 seconds or at deadline,
  whichever is earlier. Claims consume one of three total attempts; fencing
  increases monotonically per job. Each token binds queue incarnation,
  workspace, job, worker, unique lease identity and fence. No lease renewal
  or long-running execution is supported by this reference implementation.
- No implicit background timer. An explicit worker maintenance or claim
  advances observed expirations. Inspection/idempotent replay reads the last
  materialized state; valid start/run enforce clock, lease and deadline even
  before maintenance. A regressing injected clock fails closed.
- Current revision prevents stale cancel/reconciliation commands. All exposed
  snapshots and lease tokens are immutable. Operations are synchronous within
  a single JavaScript instance; they do not prove distributed concurrency.

## Transition model

| Current state | Event | Next state |
|---|---|---|
| queued / retry_wait | due claim | leased, new fence and attempt |
| leased | valid start | running |
| leased | lease lost before start | retry_wait, failed at limit, or expired |
| queued / retry_wait / leased | deadline observed by maintenance | expired |
| queued / retry_wait / leased | creator cancel with exact revision | cancelled, lease removed |
| running | known successful synthetic result | completed |
| running | confirmed no-effect transient | retry_wait with 1s/2s backoff, or failed/expired |
| running | confirmed no-effect permanent | failed |
| running | cancellation request | running, cancellation flag set |
| running + cancellation | confirmed no effect | cancelled |
| running + cancellation | confirmed success | completed, cancellation flag retained |
| running | ambiguous result, lost lease or deadline | reconciliation_required |
| reconciliation_required | separate current owner, exact revision and synthetic confirmed completion | completed |
| reconciliation_required | separate current owner, exact revision and synthetic confirmed no-effect | failed or cancelled |

No terminal state reopens. Reconciliation is never an automatic retry and
cannot be requested by the creator, a worker, or a stale owner. Synthetic
attestations are test scenarios, not actual proof of a domain effect. A
running-cancel request is not a rollback. Lost running leases are never silently
reassigned, even when a worker reconnects. Duplicate execution and stale
settlement tokens fail; the old worker cannot override a newer lease.

## Required durable implementation and activation gates

The AIO.0A.3 durable-background-execution acceptance gate remains open.
An in-memory reference queue is not restart-durable: the complete job ledger,
deduplication and cancellation history disappear on process restart. A new
queue incarnation rejects old tokens but cannot reconstruct jobs. Do not
re-enqueue actual work based on this implementation.

AIO.8 follow-on work must first reconcile current migration histories, worker
runtime and actual role grants. Design and transactionally rehearse additive
job, delegation, attempt/lease and reconciliation evidence persistence against
the verified primary/isolated baselines. Do not apply a migration to production
from this package. Durable schema design must include:

1. Workspace-scoped unique request identity and exact payload/policy fingerprint;
   tenant-bound foreign keys, lifecycle guards, immutable attempts and append-only
   transition/audit evidence with sanitized codes and retention controls.
2. A server-owned delegation record binding initiator, workspace, exact tool,
   target and expected version, approved proposal fingerprint, purpose, data
   classification, maximum authority, validity and revocation state. Never
   fabricate browser cookies or service-session identities. Check actual
   workspace membership, domain authorization, approval freshness, record
   lifecycle and delegation before claim/start and again at the effect commit.
   The current AIO.7 synthetic context and worker evidence are not sufficient.
3. Short atomic claim transaction with row locks/skip-locked or equivalent,
   database-clock deadlines, monotonically increasing fencing number, unique
   lease and expiry, bounded capacity and per-tenant fairness. Validate restricted
   least-privilege roles and ownership, not an ordinary database owner.
4. Atomic fenced settlement with compare-and-set state, version, lease,
   workspace and current authorization predicates; stale updates affect zero
   rows. No transaction remains open during provider/model calls or network
   requests. Bounded dispatch timeout, idempotency keys and durable attempt
   history. Treat provider timeout, disconnect and unknown receipt as ambiguous
   unless independent evidence proves no effect.
5. For domain mutation, reuse existing transactional domain guards; commit
   durable domain idempotency/receipt and job effect evidence atomically
   where possible. For external systems, use an independently verified
   idempotency/outbox/inbox strategy and explicitly reconcile partial writes.
   No exactly-once claim across external systems without such guarantees.
6. Restart recovery scans expired leases using database time. Requeue only
   proven-not-started or confirmed-no-effect attempts within limits. Preserve
   unknown outcomes for human review; explicit separate reviewer requires
   authoritative evidence, not a caller-selected success enum.
7. Prove isolated DB concurrency, crash/restart recovery, cross-workspace and
   revoked-delegation denials, stale fencing, duplicate effects, retry limits,
   cancellation races, out-of-order completion, transactional rollback,
   tenant fairness, bounded polling, provider outage isolation and a clean
   production build. Core business workflows must remain usable when AI is
   disabled or unavailable. Live workers and domain dispatch require separate
   reviewed activation.

## Verification

The installer validates the synchronized AUDIT.2E repository checkpoint,
AIO.6 and AIO.7 file hashes, 216 unique baseline source pins, unchanged 84
migration files, and the verified dependency versions. It installs only
exact-byte additive files without overwriting conflicting work, performs
targeted strict TypeScript verification and server-only boundary checks,
runs 33 new synthetic tests plus 160 earlier orchestration tests, then verifies
tracked files and index remain unchanged. No live database, distributed worker,
deployment, Git checkpoint, or full application build is performed in AIO.8.
