# OPOSSUM CORE — INT-OPS.2C.4 Engineering import read register service

Status: server-only, additive service candidate. Requires verified
INT-OPS.2C.2 and 2C.3 and migration 081 in a later authorized runtime.
No route, new migration, grants, provider call or database mutation is included.
Primary database migration deployment is not authorized by this phase.

## Entry point
`readImportRegister(params: URLSearchParams, userId: string, sessionId: string):
Promise<ImportReadResponse>`. The future HTTP adapter must authenticate the
session independently and enforce raw query size and configured transport
policy before calling. Only validated server identity is accepted. The existing
strict query validator rejects missing/extra/duplicate keys, unsupported modes,
invalid cursors and oversized queries. Receipt mode dispatches to the already
verified actor-scoped receipt service, without opening a second transaction.

All other modes run through withImportTransaction (READ COMMITTED), require
selected active workspace membership, role and active scoped project
authorization using authorizeImportProject(write=false), and
hold the existing session/membership/project share locks. No SQL writes are
issued by this module; these are not PostgreSQL READ ONLY transactions because
authorization uses row locks. Recheck the session immediately before commit.
CanWrite is an informational server-derived field: owner/admin, active or
planning unreleased Design project with no production closeout. All authorized
engineering read roles can read project evidence; only the receipt mode is
additionally restricted to the caller who originally submitted the command.

## Reads and pagination

- list: explicit fields from engineering_import_review_register, workspace and
  project scoped. Active means nonarchived; archived only; all both. Descending
  captured_at, batch_id. Exclusive paired timestamptz/UUID cursor. Generate
  timestamps in PostgreSQL UTC with six fractional digits; no JS Date
  round-trip. Limit+1 fetch, return cursor of last emitted row only if there is
  another row. No offset paging.
- detail: same view, exact scoped batch, 404 absent. Evidence limitations,
  review/event/association status, current revision match, stale acknowledgement,
  current conflicting evidence and diagnostic counts explicitly projected.
- observations: first require scoped batch and document metadata, then query
  batch membership with all nine identity/scope columns joining immutable
  observations. ASC observation UUID, exclusive afterObservationId, no payload
  column. Receipt disposition describes that batch's receipt; current global
  conflict is separately reported in the review register.
- observation: same membership requirement, exact observation UUID. Verify
  stored JSONB digest in SQL, then validate redacted payload using the installed
  capture validator (real file fingerprint, bytes and page count; artificial
  request ID used only for local validation). Compare all summary identities,
  classification and page against the validated payload. Return detached
  allowlisted redacted payload only. A DB-only observation outside API pilot
  size or text limits fails closed with 500, never silently truncated.
- reviewHistory: resolve authorized batch/document, join exact immutable
  review event to its own command actor/time; descending event number,
  exclusive beforeEventNo. Explicit association references and decisions.
- associationHistory: resolve document through authorized batch, then list
  document-scoped association events and their exact command actor/time;
  descending association number, exclusive beforeAssociationNo. No arbitrary
  document ID input; all batches for the same file may share the association
  history. No auto-selection, review or approval.
- receipt: delegated to readImportReceipt, same actor/workspace/project/request,
  immutable receipt projection; no raw command payload.

Limits are existing contract default 25, maximum 50. All result pages verify
bounds, keyset order and identity consistency. Malformed DB results fail closed
without SQL or payload disclosure. Database view/constraints remain authoritative
for state and conflict; no computational takeoff or measurement verification.
Associated revision is not a claim that annotation membership or calibration
was verified. Acknowledgement remains evidence-only. Query pagination is not
a frozen snapshot across separate HTTP requests; review and association state
may change. No UI rendering, no bulk export, no operational quantities.
Free-text reasons/opaque source IDs are untrusted data; clients must escape
when rendering. The shape validator does not scan opaque fields for secrets.

## Verification boundary
Offline script loads actual repository authorization/session/transaction
helpers and tests SQL scope, query bindings, exact projections, limit+1,
timestamp precision, state validation, evidence restrictions, actor-scoped
receipt dispatch, no writes, errors and rollback/release behavior using a
scripted PG client. This cannot prove PostgreSQL parsing/execution, row-lock
behavior, permissions, query plans, real multi-user concurrency or HTTP response
behavior. Those remain gates in isolated runtime regression. Strict typecheck
uses the audited repo config and real dependency graph on installation.
The installer reruns both prior offline suites. No production data, Git
commit, existing source overwrite or package installation.
Next: INT-OPS.2C.5 authenticated route adapter, then isolated HTTP/security
regression and formal API closeout.
