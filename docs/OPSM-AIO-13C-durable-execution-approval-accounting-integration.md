# OPSM-AIO.13C - Durable execution, approval and accounting integration

## Accepted entry and boundary

AIO.13B verification report 2026-12-29 07:04:27 (SHA-256
9c5631399b8e5bf8b798c7d794d7dda2ed5b023302890c156227502cd330bc23)
confirmed 562 unit tests, 41 evaluation cases, 18 PostgreSQL checks, rollback
of candidate 089, six actual login roles, seven temporary roles removed and
no primary or retained database connection. Active migration history is 088.
Prior source, tracked edits and index are pinned; AIO.13C adds five files.

Candidate 090 is deliberately outside database/migrations. It depends on
089 and is applied only with the new per-login allowlist in one transaction
inside a new disposable PostgreSQL 16 database. Database and role prefixes
remain aio13b because the exact preserved 089 guard requires them; a fresh
random suffix prevents collisions. No existing database receives DDL or
synthetic business records. The retained AIO.12E evidence is identity-checked
through cluster metadata only and never connected to. Neither provider
credentials nor a running Next.js server are needed.

## Integrated durable authority

* A workspace-scoped synthetic owner/admin proposes a fixed operation with
  server-generated request, run, attempt and receipt identifiers. Immutable
  fingerprint binds actor/session, workspace, model, price, policy and bounds.
  Proposal gives no authority to execute and creates no financial hold.
* A distinct current owner approves or denies; owner self-approval, stale
  authority, invalid fixture, foreign tenant and conflicting replay deny.
  Approval binds the fingerprint, lasts 90 seconds and writes the decision,
  job and reservation atomically. Denial creates no job or reservation.
* Six actual restricted logins receive only the exact app or worker wrapper
  allowlist. Prior mutating 089 wrappers are removed from login privileges
  once 090 is installed. Raw tables and helper functions are inaccessible to
  those logins. New evidence is append-only under forced workspace-scoped RLS.
  Non-login definer has explicit metering grants; pricing/budget configuration
  remains unmodifiable by executor.
* Queue and meter account locks serialize integrated mutation, then current
  actor/approver authority is rechecked. Claim is workspace/worker scoped.
  A valid worker lease and fence are mandatory; begin changes job to running
  and reservation to inflight in one SQL transaction. A simulated successful
  observation atomically completes the job and settles its attempt.
* Only two fixed local fixtures are accepted. Rate is synthetic 7,000,000
  input and 11,000,000 output USD microunits per million tokens; approved caps
  are 10/5 tokens (125 microunits reserved); a fixed 4/2 observation charges
  50 microunits. Zero fallback attempts. These are NOT actual provider rates,
  billing or invoices.
* Before begin, loss/revocation of authority cancels and releases the hold.
  After begin, ambiguity, expired lease or authority loss places job and
  meter in reconciliation_required and keeps the full 125 hold. No automatic
  retry or charge release. A third independent current owner can confirm
  a synthetic completion/charge or no charge; no-charge resolution marks
  job failed (confirmed no effect) and meter released. Conflicting decisions,
  observations or resolutions must not overwrite evidence.

## Verification and acceptance

Installer checks 344 prior pins, 113 prior additions, preserves four tracked
edits and 78 required prior staged files, active 86 migration files, and
runs 574 cumulative offline unit tests plus 41 evaluation cases. The new
database harness clean-installs 001 through 088 only in a new DB, checks
rollback of 089 and then of 090, and tests 21 grouped PostgreSQL checks
(including actual role logins, concurrent claims, session lock, approval and
receipt transaction rollback, ownership separation, budget denial, worker
reconnection and lease recovery, cross-tenant accounting and immutable audit
events). Expected final synthetic totals are 100 microunits settled in the
first workspace and 50 in the second, with no held or unresolved amounts.
Exact recorded identities are used for disposable database and role cleanup;
no DROP OWNED, REASSIGN OWNED, existing DB migration or retained connection.
Successful receipt: AIO13C_DATABASE_PASS, AIO13C_FINAL_REPOSITORY_PASS and
OPSM-AIO.13C final PASS. If any check stops, preserve evidence and review the
report before retrying, dropping objects or migrating.

## Deliberately deferred

This is a synthetic database integration candidate, not an application
activation. It does not wire production sessions, user-selected workspaces,
background daemons, actual provider calls, real usage receipts, cancellation
of external requests, invoicing, actual dollar charges, migrations 089/090
into any existing DB, or privileged provisioning. It does not prove exactly
once external provider execution: the external side effect boundary needs
provider-specific idempotency and independently reviewed receipt recovery.
Real worker credential rotation, cluster isolation, production deployment,
provider egress policy and end-to-end authenticated API/UI remain separate
gates. No source commit, push or deployment.
