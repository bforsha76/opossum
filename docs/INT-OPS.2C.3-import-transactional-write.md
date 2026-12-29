# OPOSSUM CORE — INT-OPS.2C.3 Authenticated engineering import transactional write service

Status: additive server-only service candidate. No route, connector bridge, new
migration, new database grant, production deployment or live database command
is included in the installer. Verified contract baseline INT-OPS.2C.2 (118
offline checks). Migration 081 is the database authority; the primary database
has not been approved for migration 080/081 deployment in this sequence.

## Server entry points

- appendImportCommand(value, userId, sessionId): Promise<ImportWriteResponse>.
  The future HTTP adapter must validate configured origin, authenticate the
  session independently, decode a bounded UTF-8 body via parseImportJson,
  and pass its authenticated user/session pair. The service validates the
  command again and detaches it before any asynchronous work.
- readImportReceipt(params, userId, sessionId): Promise<receipt-mode
  ImportReadResponse>. Revalidates strict query params and accepts only receipt
  mode. Receipt read is not a write replay.
- importAccess.ts supplies shared transaction authorization/lock and safe
  error handling to the future register reader. These internal helpers are
  server-only, not HTTP handlers; do not export any unscoped receipt lookup.

## Transaction and authorization sequence

1. Begin using the existing withTransaction helper. Set READ COMMITTED as the
   first query so pool defaults cannot change migration 081 semantics.
2. Existing requireTransactionAccess checks live session, selected workspace,
   active user/workspace/membership and role, and locks these identities.
   Write/replay allowed roles owner/admin only; receipt read roles
   owner/admin/manager/member/viewer, following Drawing/Component policy.
3. Require a scoped active projects record. For writes lock project FOR UPDATE
   and record FOR SHARE; for receipts lock both FOR SHARE. Compute editability
   based on active/planning, Design, no board release, no production closeout,
   and owner/admin. Write requires editability. Receipt read may return
   canWrite=false, including previously authorized authors who now have a
   read-only role. No receipt exists to a requester outside authorized scope.
4. Recheck session after locks.
5. Write: one parameterized INSERT into engineering_import_commands, with
   workspace/project/request/kind/actor/session_check/redacted payload only.
   No client-generated command identity, digest, timestamp or session field.
   No ON CONFLICT, manual trigger invocation, child insert, audit insert,
   operational write, or retry. Migration 081 owns the project/advisory locks,
   validation, append, evidence deduplication, association, review and audit.
6. The INSERT returns one command ID on fresh success or no row for exact
   replay. Other row counts fail closed. In a separate SQL statement (after
   AFTER-trigger children have been generated), read the original command and
   its exact kind-specific child via workspace + project + request + actor,
   kind, exact JSONB payload equality AND the DB-jsonb-v1 request digest.
   For fresh writes confirm returned ID matches INSERT; replay must find its
   original exact receipt. Never lookup latest revision/review for a receipt.
7. Read: query the same immutable command/child projection by workspace,
   project, request and actor only. Other actor, foreign scope or unknown
   request yields same 404 when project access is otherwise valid. Do not
   return raw command/observation data, session credentials or actor data.
8. Validate projected kind, child identity, result sequence, exact association/
   revision/batch ID and decision for command-specific results. Receipt
   timestamps are six-digit UTC strings generated in PostgreSQL, not JS Date.
   Project a fixed DTO with eligibleForOperationalImport=false. Recheck live
   session after lookup; on failure shared transaction helper rolls back.
9. Commit via shared helper before returning success. HTTP adapter will map
   fresh to 201, replay to 200; GET returns 200. No response issued by this module.

A session can expire immediately after the final in-transaction check; no
claim of indefinite validity follows a successful request. Locks and checks
match the existing application service model. The database trigger also
revalidates session before accepting a command.

## Error and retry policy

Use only ImportError's fixed public messages. Existing TransactionAccessError
is mapped to 401/403 without its source message. Unavailable scoped project or
receipt 404. SQLSTATE 40001/40P01/23505/23514/55000 mapped to opaque 409:
migration 081 uses these for stale sequence, request collision, incompatible
file evidence/checks or invalid lifecycle/revision. A DB check constraint
rejection after API validation is conservatively a conflict, not a claim that
the exact cause is known. 42501 -> 403. Undefined tables/columns/functions,
common connection failures, cancelled query, lock or server unavailable -> 503.
Unexpected integrity and programming errors -> 500. New service does not log
raw errors or expose SQL, detail, constraint, secrets or payload; existing
shared transaction helper may log a rollback failure as it already does.
No automatic retry, including ambiguous COMMIT failure. Clients must preserve
the original request ID and payload when checking/retrying an uncertain outcome;
refresh on stale lifecycle/sequence. A fresh request ID is never an implicit
retry. No new logging, timeout or database configuration policy established.

## Verification

Offline suite loads actual repository transactionAccess, workspaceSelection and
database helpers with a scripted in-memory PG client, cookie stub and no provider
or external database calls. Asserts parameterized, actor-scoped statements and
lock order, one insert, exactly projected receipt, new/replay behavior, role/
workspace denial, session rechecks, missing/malformed results, rollback/release
sequence, SQLSTATE sanitization, no retry, read-only actor-scoped receipt modes.
The script cannot prove actual PostgreSQL trigger execution, lock concurrency,
rollback atomicity, DB permissions, query plans or HTTP behavior. Those remain
for isolated authenticated integration verification against migration 081.
Rerun the 118 contract checks and strict TypeScript compilation of service and
its dependency graph with the repository compiler configuration. No primary
DB connection, migration installation or API route creation.

Next: INT-OPS.2C.4 read register service (list/detail, observation pagination,
review and association histories, actor-scoped receipt dispatch using this
service). Then authenticated API route and isolated HTTP/security regression.
