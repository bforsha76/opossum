# OPSM-AIO.8D — Durable execution services and formal closeout

## Verified prior scope

AIO.8 established a synthetic in-memory reference queue. AIO.8B staged
migration 087 and rehearsed DDL, authority, fencing, retries and recovery.
AIO.8C verified 193 unit tests, 45 rollback assertions, 14 committed
concurrency/lifecycle assertions, ten authorization denials, six worker
process recovery assertions, clean disposable resource removal, and isolated
installation of 087. No primary database connection or production worker
was authorized. The new package preserves exact bytes of all 85 migration
sources and previous orchestration files.

## Service interface

`jobs/durableService.ts` is a server-only adapter to the pinned PostgreSQL
087 routines. It wraps strictly bounded synthetic job contracts from AIO.8
and independently trusted synthetic AIO.7 human context. It exposes:

- Human enqueue, creator-only inspect, cancel/revoke and separate owner review.
- Worker claim, start, fixed fixture settlement, maintenance, and a single
  bounded `runOne` tick. Each step has its own database transaction. A tick
  never retries unknown commits or launches an actual business adapter.
- Durable lease token with version, fixed kind, disposable store identity,
  workspace, job, registered worker, lease UUID and fence. It persists across
  application process restart, unlike the in-memory incarnation token.
- Immutable, strictly parsed snapshots with bounded status, reason,
  revision/fence, cancellation, reviewer and outcome; no raw session IDs or
  SQL diagnostics. Lease secrets are not part of human inspection snapshots.
  All results explicitly retain syntheticOnly/liveExecutionAllowed=false.
  A "settled" tick means a durable fixture state transition (possibly retry
  or reconciliation), not proof of business completion.

Raw job commands cannot inject actor, workspace, tool, SQL, provider or
approval identity. Constructor-bound human/worker IDs and independently
obtained short-lived evidence are validated before and after database
operation. Human context is cross-checked against active database rows,
role, synthetic fixture user, session and selected workspace claim.
Worker evidence is checked against the durable registry. Claims and effects
also revalidate initiating authority in the 087 routines. The fixture
evidence and registry are not actual service credentials.

## Isolation and transaction design

The service accepts only a trusted, dedicated pool connected to a uniquely
named `opossum_aio8d_db_<12 lowercase hex>` disposable database on
127.0.0.1:5432, PostgreSQL 16, owned by the audited non-superuser
opossum_dev_user. It rejects the primary and installed isolated DB names.
A synthetic workspace slug and human email marker are additional guards.
They are not production authorization boundaries and require trusted fixture
setup. Do not expose this module to a route, generic SQL endpoint, model,
or production pool. Pool ownership must be dedicated; do not supply clients
with preexisting open transactions or arbitrary callbacks.

Each operation starts READ COMMITTED with transaction-local timeouts,
row security and fixed search path, locks the workspace queue anchor first,
then validates evidence and invokes fixed parameterized SQL. Validate the
receipt and recheck current evidence before commit. Roll back known failure;
discard pooled connections after uncertain commit, invalid receipt or failed
rollback. Never automatically replay an uncertain commit. For claim/start/
settle failure, `runOne` returns a stopped stage and recoveryRequired=true.
Caller must inspect durable state/maintenance and reconcile uncertainty;
worker lease expiry remains database-clock driven.

No timer, continuous scheduler, lease renewal, arbitrary adapter, external
provider, live worker, production grant, or domain effect is added. Existing
AIO.7 approval records remain non-executable. The service is only a
synthetic adapter for the AIO.8 durable execution contracts; no application
entrypoint is wired to it.

## Verification

Two independent layers:

1. Thirty new mock-pool unit tests cover strict inputs, database/fixture
   target restrictions, identity, receipt shape, lease/store binding, correct
   SQL parameters, current evidence rechecks, error sanitization, rollback,
   commit uncertainty and bounded worker tick. Repeat 193 prior unit tests
   (223 total) with strict targeted TypeScript and server-only boundary.
2. The actual PostgreSQL verification creates one fresh random-name
   template0 database, owned by the ordinary isolated owner role; no
   temporary role grants or existing DB copies. Clean-install 85 source
   migrations. Use the real service with a dedicated pool and synthetic
   fixtures for 15 committed verification groups: concurrent replay/claim,
   authority, inspection, retries, ambiguous reconciliation, cancellation,
   revocation, workspace isolation, lease recovery across renewed service
   instances, registry revocation and audit-event consistency. Check installed
   isolated 087 read-only before and after; all four job tables remain empty,
   history and AI catalog unchanged. Drop only the exact generated database
   after verifying owner/OID. No primary connection or migration installation
   on any existing DB.

The previous 75 database assertions from AIO.8B/C are already separately
verified and are not counted as rerun by AIO.8D. Current expected total is
223 unit tests plus 15 committed service verification groups = 238.
The embedded authoring smoke exercises real 087 SQL for replay, fixture
tick and reconciliation with a simulated connection identity; the local
Windows package is required to establish actual PostgreSQL results.

## Formal closeout boundary

On successful local verification, AIO.8 synthetic execution and durable
job infrastructure are complete at the **isolated development** gate.
This is not a production-readiness certification. Actual delegated service
identity, selected-workspace/session bridge, domain authorization at effect
commit, restricted runtime row-lock role design, per-tenant scheduling and
fairness, lease renewal/heartbeats, retention/purge procedures, external
idempotency/outbox and true domain reconciliation evidence remain explicit
activation gates. The current owner role may not be used as a production
worker role. Primary migration and real AI dispatch remain prohibited.
