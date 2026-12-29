# OPSM-AIO.8B — Durable job persistence and worker architecture

## Scope

Stage migration 087 and rehearse its DDL and behavior in a single rollback-only
transaction on the verified isolated PostgreSQL 16 database
`opossum_dev_migration_test`. The primary database is never connected to.
Migration 087 is **not installed** by this package. No production role grants,
service credential, daemon, scheduled task, route, provider, actual business
tool, or AIO.7 approval dispatch is enabled. AIO.8's reference implementation
and prior migration bytes remain unchanged.

This is a durable schema and transactional state-machine candidate, not a
production worker service. The only supported task is the synthetic fixture
kind with five predefined outcomes. All identifiers passed to SQL routines
are trusted synthetic rehearsal inputs. They are not credentials or proof of
a valid browser request. Do not expose these routines through an HTTP route.

## Storage and access

- `ai_job_queues` supplies a workspace-scoped serialization anchor.
- `ai_job_workers` records synthetic worker registry identity, expiry and
  irreversible revocation; eight retained identities maximum per workspace.
- `ai_jobs` persists the bounded job ledger, creator, initiating session
  identity, policy and fixture scope, schedule, deadline, delegation revocation,
  state, revision, attempt/fence, lease, cancellation, sanitized outcome and
  distinct reconciliation reviewer identity. Initiating session ID deliberately
  has no FK to sessions, preserving history without blocking normal session
  cleanup. A missing session denies new work. All job-related FKs are
  workspace-qualified; creator and reviewer reference globally identified users.
- `ai_job_events` appends a row for every revision with prior/new state,
  attempt/fence, lease identity, sanitized reason and reviewer. No update,
  delete or truncate of history; terminal jobs cannot reopen. No raw prompts,
  model output, PII payload, SQL strings, arbitrary tool identifiers or secrets.
- Forced RLS limits access to exact owning role. PUBLIC table and routine
  access is revoked; migration fails on unexpected non-owner ACLs.
  All routines are SECURITY INVOKER with fixed search path. This does not
  constrain superusers/owners capable of altering schema. The owning application
  role is used solely for isolated rehearsal, not approved as a runtime role.
  The installed DB role design from AIO.5d remains an outstanding gate.

## Worker transaction protocol

Use one short fresh transaction per enqueue, claim, start, settlement,
cancellation, revocation or maintenance operation. Always acquire the queue
anchor first, then lock/read the referenced rows. Registry changes by a trusted
administrator must also acquire the anchor before updating a worker row.
Never hold any such transaction open while waiting on a provider or external
operation. The rehearsal deliberately uses one outer transaction to permit
rollback of all DDL and fixtures; it is not the runtime pattern.

1. Enqueue validates current active workspace, owner/admin membership, active
   user and unrevoked/unexpired initiating session; locks those rows FOR SHARE
   to serialize with changes. At most 100 retained jobs. Same workspace +
   request UUID + exact creator/session/fixture/schedule/policy is replay-safe;
   a conflicting payload fails. No silent terminal eviction. A session change
   intentionally cannot replay the original request as another authority.
2. Claim validates a current registered worker, performs an expiration/
   revocation sweep, then selects one due row ordered by availability, creation,
   ID. The per-workspace anchor serializes claims/capacity; the job row is
   locked and a partial unique index permits one active lease per worker.
   Database-clock lease lasts at most ten seconds and never beyond deadline.
   Each claim consumes an attempt and increases the fence. A single statement
   persists the claim and transition event.
3. Start validates exact workspace, worker, job, lease UUID, fence and prior
   state; checks current worker authority and initiating actor again. Settlement
   repeats checks. Only fixed local synthetic results may settle, and result
   and event are atomic. Late/stale/out-of-order tokens and duplicate settlement
   fail. No live callback is accepted.
4. Confirmed no-effect transient failure retries at most three total attempts
   with 1s/2s backoff; permanent failure terminates. Lost unstarted leases may
   retry; expired deadlines terminate. Running loss, ambiguous outcome or
   revoked authority becomes reconciliation_required, not an automatic retry.
5. Creator with current role/session and exact revision may cancel or revoke
   an unstarted job; running cancel records intent and known success can still
   settle. Running revoke prevents settlement and moves to reconciliation.
   Maintenance also detects invalid initiating session/membership/workspace or
   worker authority. Reconciliation needs separate active owner, exact revision
   and fixed synthetic attestation; result and reviewer identity persist.
6. Durable state would survive a committed process restart; a replacement
   worker would use database deadline/lease recovery, not re-create jobs.
   This rehearsal verifies persisted SQL row semantics and expiration, but
   does not prove cross-process behavior or actual recovery after commit.

## Design decisions and outstanding activation gates

The queue anchor intentionally serializes all commands in a workspace;
there is no cross-workspace scheduling/fairness service, no worker heartbeat/
lease renewal, no automatic purge, no external effect or exact-once guarantee.
There is no continuous polling loop. A trusted service must use bounded
poll intervals, backoff and circuit breakers so core business operations remain
available during AI outage. Do not attach one long DB transaction to a worker.

The session-linked, fixed synthetic delegation boundary is conservative.
A real delegated service credential must be independently issued, bound to
workspace, initiator, purpose, approved proposal, exact domain target/version,
classification and expiry, revocable and rechecked at effect commit. No
fabricated session/cookies; no trusting worker IDs or GUCs as authentication.
Actual role grants must permit correct short locks without broad business
write authority. Account/session bridge and domain access still need review.
External effects need independently verified idempotency/receipt strategy,
outbox and reconciliation evidence. Real reviewer attestation must be bound to
authoritative domain evidence, not a caller-selected enum.

Next gate: controlled installation into a disposable or isolated database,
committed multi-connection claim/settlement races, restart/reconnect recovery,
rollback of partial effects, tenant and restricted role denials, deadlock/
connection-loss recovery, independent runtime identity design, and formal
closeout. Only after review should 087 be recorded as applied in the isolated
migration history. Do not run the regular migration runner on the primary DB.

## Verification

The package pins the AUDIT.2E synchronized commit and the exact AIO.6–8
additive source files, verifies unchanged existing migrations, installs three
new files (including 087) without overwriting, repeats the 193 orchestration
unit tests and targeted TypeScript checks, then runs the isolated PostgreSQL
rehearsal. The rehearsal derives only required loopback credentials from
.env.local without logging them, verifies database identity, version, owner,
role privileges and exact 84 prior history rows; checks schema/ACLs and
behavior; rolls back the entire transaction; compares pre/post AI relation,
routine and type inventory, migration history and fixture absence. No commit
path exists in the rehearsal script. Credential values are never reported.
Existing tracked files and index remain unchanged. Migration 087 remains
an unapplied additive source file if the rehearsal passes.
