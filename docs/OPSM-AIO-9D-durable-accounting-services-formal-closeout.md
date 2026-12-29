# OPSM-AIO.9D — Durable accounting services and formal closeout

## Entry criteria

AIO.9 established the reference cost/budget ledger. AIO.9B R1 rehearsed
migration 088 and rolled it back. AIO.9C exercised real concurrent accounting
and process recovery in a disposable database before controlled isolated
installation (operator reported PASS). AIO.9D independently requires the
existing isolated PostgreSQL 16 database to be at precisely migration 088,
with exact 86 migration identities, no reconciliation history, six empty
metering tables, and four empty job tables. It verifies the owner and forced
RLS/ACL catalog, records a UTC-normalized read-only snapshot, repeats the
snapshot at completion, and does not migrate the existing database.

## Additive service

SyntheticDurableMeterService is server-only and restricted to a named
AIO.9D disposable database owned by the ordinary development owner. It checks
actual database, user, owner, host, PostgreSQL version, non-superuser role,
fixture workspace slug and fixture email identity. The constructor receives a
trusted synthetic identity, workspace/period, validated registry, and routing
policy. These are not browser or model claims. AIO.7 evidence and the actual
membership/session/role are checked before and after each transaction's work.
READ COMMITTED is required; the workspace anchor lock precedes authorization
row locks and all exposure checks. All SQL values are bound parameters.

- reserve: parse the normalized route request; prohibit draft or cross-provider
  routing; derive candidate and cost through AIO.2, after querying durable
  previous attempts. Bind request/run/session/period/policy/metadata hash.
  The selected versioned database rate must equal the trusted registry price.
  SQL migration 088 atomically enforces actual period/request headroom and
  deduplication. An exact replay returns the current attempt.
- begin / releaseBeforeDispatch: creator and initiating session, exact
  revision, immutable binding. Begin checks current pinned policy version,
  route, limit, registry version and model/price. Begin is a logical
  synthetic marker, never model dispatch.
- observe / observeGateway: bind an explicitly identified synthetic receipt
  to workspace, period, request, run, attempt, provider, model and price.
  The gateway helper extracts only usage/outcome metadata from an already
  obtained trusted internal result. No raw model output, prompts, or provider
  transport are stored or invoked.
- reconcile: a different current owner with authority 2 and exact revision;
  unknown/estimated/ambiguous exposure remains held until reliable evidence.
  Positive reported usage cannot be waived as no-charge. Exact older receipt
  replay returns the current state, including subsequent reconciliation.
- maintain: current owner, authority 2; expiry maintenance is workspace-wide,
  releases unused holds and preserves uncertain inflight exposure.
- inspect / events: creator and initiating session only; audit events keyed
  by per-attempt revision, not a fabricated global sequence.
- report: current authorized workspace actor, fixed period, exact decimal
  microunit strings including overages beyond JavaScript safe integers.

All mutations require authority ceiling at least 1 (conservative relative
to the AIO.9 observer reference). Reconciliation and maintenance require 2.
No automatic retry following uncertain commit; connections are discarded and
the caller must recover using exact stable identities and observed state.
Database errors are reduced to bounded codes without exposing raw SQL
messages. Returned attempts and reports are immutable, validated projections;
uncertain/malformed receipts roll back.

## Verification

Repository preflight pins 238 existing source identities and all 86
migration files. Four additive files are staged. Strict targeted TypeScript,
26 new service unit tests, and all 264 previous AI unit tests are required.
After masked local admin authentication, a fresh randomized disposable
database is created from template0, owned by the ordinary development role.
All 86 reviewed migration sources are installed there, not in the existing
isolated database. 16 service scenarios require real pooled PostgreSQL
connections, including exact replay, scope/auth, price mismatch, stale state,
gateway binding, budget contention, fallback, independent review, overrun,
expiry/rollover, and immutable history. The temporary database is removed
after checking catalog identity and owner. No role changes are made.
The existing isolated database's catalog, migration timestamps, and empty
metering/job tables must remain unchanged. Do not rerun after a failure until
the report is reviewed, especially if temporary resource cleanup was incomplete.

## Formal boundary and next gates

This closes the synthetic AIO.9 cost-accounting foundation, after local
verification passes. Migration 088 is unchanged; no migration 089 is added.
The in-memory ledger remains a reference, not a live authority. AIO.9D is
not a production billing or invoice system. The service correlates
request/run/attempt identities and a synthetic gateway observation, but does
not start AIO.8 workers or provide an atomic cross-ledger job/charge commit.
The actual authenticated session/selected-workspace bridge, domain policy
and live provider receipt authentication, runtime least-privilege database
role (including authorization-row locks), authoritative rate publication,
job/meter coordination around external calls, recovery runbooks, retention,
data egress and deployment approval remain separate production gates.
No primary DB connection, provider credentials, provider request, customer
charge, commercial activation, business effects, Git stage/commit/push, or
dependency changes are performed.
