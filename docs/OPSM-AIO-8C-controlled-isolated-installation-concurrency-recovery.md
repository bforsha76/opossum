# OPSM-AIO.8C — Controlled isolated installation, worker concurrency and restart recovery

## Scope and order

1. Verify AUDIT.2E synchronized HEAD, branch, exact prior AIO.6–8B files,
   223 source pins and all 85 migration source files. Stage only two additive
   verification/documentation files; repeat all 193 orchestration unit tests
   and the 45 AIO.8B rollback-only checks against isolated PostgreSQL 16.
   This repeats the rehearsal because the previously supplied report was
   captured before the database section finished.
2. Prompt locally for a masked PostgreSQL administrator password, never
   paste it into chat, shell arguments or logs. A short-lived in-memory
   stdin message carries that credential (base64 encoding, not encryption).
   Read the audited application owner credential from .env.local without
   printing it. Validate loopback address, database, role and server version.
3. Verify isolated history exactly through 086. Use the pinned official
   migration runner with explicit --migration-test --dry-run and verify no
   history/schema change.
4. Create a random-name template0 disposable DB and two temporary non-superuser
   login roles with random expiring passwords. No existing database is copied.
   Clean-install all 85 migration sources through 087. The temporary fixture
   owner is privileged only inside its disposable objects; it is not a
   production worker role. The second login receives CONNECT and public
   schema USAGE only, no job table or function access.
5. Verify committed jobs with independent backends, actual observed
   cross-backend lock waits, duplicate enqueue/claim/settlement, rollback
   fencing, cancellation race, cross-workspace authority, session revocation
   and separate-owner reconciliation. Check unprovisioned login denied all
   four tables plus enqueue and claim.
6. Spawn two separate Node fixture-worker processes with disposable owner
   credentials; commit one unstarted lease and one running state, then exit.
   Close prior connections; reconnect and observe committed rows, wait for
   database lease expiry, recover only unstarted job under a new fence,
   reject old tokens, and retain running job for reconciliation.
7. Close connections and remove only the generated DB/roles after verifying
   their exact recorded OIDs and ownership. If cleanup is incomplete, stop;
   record generated object names, never blindly retry or drop existing objects.
8. Reconfirm unchanged source pins and exact isolated history. Install 087
   with the pinned official runner and --migration-test only. Read-only
   post-check: exact history through 087, all 84 previous timestamps intact,
   unchanged reconciliation history, four empty forced-RLS job tables,
   owner and privilege boundaries. Verify repository tracked state and index.

## Expected test evidence

- 193 existing orchestration unit tests, strict targeted TypeScript and
  server-only boundary; 45 isolated rollback-only regression assertions.
- 14 committed concurrency/lifecycle assertions and ten authorization denials.
- Six process-recovery assertions, including two late-token denials.
- Actual multi-backend wait observation via pg_blocking_pids; no sequential
  test is represented as a concurrency race.
- Isolated installed 087, disposable cluster resources verified absent.

The restart scenario proves committed job state survives a fixture-worker
process exit and reconnect, not a PostgreSQL server or host crash. No production
worker daemon, external provider, business mutation, role provision, or public
route is enabled. Owner-only fixture procedures still accept trusted IDs,
not real service credentials. AIO.5d's restricted production role lock issue,
actual delegated identity, domain authorization, service bridge, fairness,
renewal, retention and operational recovery procedures remain activation gates.
The primary opossum_dev is never connected to or migrated.

If the official isolated install succeeds but a later post-check fails,
do not rerun or revert blindly. Inspect live isolated history and upload the
report. No automatic primary installation, rollback of a committed migration,
Git staging, commit, push or deployment is authorized.
