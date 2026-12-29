# OPSM-AIO.9C — Controlled isolated installation, concurrency and restart recovery

## Entry gate

AIO.9B R1 verified all 264 existing focused AI tests, 60 rollback-only
PostgreSQL behavioral assertions, exact prior migration history and fixture
cleanup. The isolated database remains at 087. This phase preserves the
AIO.9B R1 migration, rehearsal helper and documentation byte for byte,
pins 236 previous sources and verifies all 86 migration names and hashes.
Two new files are staged: this document and the controlled database verifier.

## Scope and execution order

1. Verify the synchronized AUDIT.2E checkpoint, all pinned sources, empty
   Git index, expected untracked inventory and installed package versions.
2. Repeat the 264 AI unit tests and the 60 AIO.9B R1 rollback assertions.
3. Request local PostgreSQL administrator credentials using a masked
   PowerShell prompt. Only loopback PostgreSQL 16 is permitted. The
   administrator connection must target opossum_dev_migration_test.
4. Verify the isolated app-owner database at 087 with no 088 objects and
   no installed job fixtures; run the official isolated dry-run and compare
   the UTC-normalized snapshots.
5. Allocate a novel, randomly named disposable database from template0,
   a generated non-superuser owner login and a separate unprovisioned
   non-superuser login. Neither login has bypass-RLS, role creation,
   database creation, replication, or inherited privileges. Passwords are
   randomly generated and expire in 45 minutes; never printed.
6. Clean-install all 86 audited migration identities in that disposable
   database through 088. Verify metering owner-only ACLs and forced RLS.
   Commit synthetic fixtures only in this disposable database.
7. Run the committed concurrency, authorization and process-recovery suites.
   Use distinct authenticated PostgreSQL backends, observe actual lock waits
   with pg_blocking_pids, and assert winning/losing outcomes. Independent
   workspaces must complete without waiting on the other workspace lock.
8. Close the test connections, remove only the generated database and
   generated roles after checking their catalog OIDs and owner identities,
   and verify their absence. If cleanup fails, stop; do not install 088.
9. Reconfirm the source pins and isolated history before running the existing
   official isolated migration runner for 088. No primary database is
   connected. Read-only post-install verification requires precisely one new
   migration record, all prior historical timestamps and AI catalog entries
   preserved, six empty owner-only metering tables, and four still-empty job
   tables. Verify the repository again.

## Verification assertions

22 concurrency/accounting assertions include overspend denial at a tight
period limit, committed exact reservation replay, rollback with no phantom
requests/attempts/events, stale begin after release, independent workspace
progress, exact duplicate receipt convergence, changed receipt conflict,
distinct stale receipt, receipt reuse across attempts, mutual exclusion of
fallback attempts, committed overrun denying a waiting admission, exact
aggregate costs and corresponding immutable events.

20 authorization/isolation denials exercise actual unprovisioned login
table reads, direct write denial, routine invocation denial, cross-workspace
actor/report denial, revoked-session denial, and explicit REPEATABLE READ /
SERIALIZABLE reservation rejection. Owner routines require READ COMMITTED,
which preserves a fresh snapshot after waiting on the workspace lock.

14 recovery assertions exercise separate Node processes committing reserved
and inflight states, connection closure before commit, reauthentication and
persisted exact exposure, expiry maintenance, immutable event counts,
stale-call denial, independent reconciliation, receipt replay and late
settlement against the original period. Prior unresolved exposure must block
new-period admission. Recovery is process/connection restart, not a machine
or PostgreSQL service restart; there are no live provider calls.

## Safety and outstanding production gates

The only intended committed change to the existing isolated database is
migration 088 and its migration history row. Temporary resources are local
and disposable. If the test stops after the official install, inspect the
report before retrying: 088 may already be installed. If generated resource
cleanup is incomplete, report their exact names for reviewed recovery.
Never delete or reset the primary database or any existing workspace.
No Git stage/commit/push, package changes, live pricing, commercial charges,
external provider transport, or business mutations are performed.

Owner-only SQL is a controlled fixture boundary, not an application runtime
authorization model. AIO.9D must still introduce typed services, trusted
request/session/price/receipt binding and durable execution coordination.
Restricted runtime database privileges, production activation, data
retention policy and billing integration remain separate approval gates.
