# OPOSSUM CORE — INT-OPS.2C.2 Engineering import API contracts

Status: additive, server-side contract candidate for offline verification. No HTTP
route, database writes, migration, connector modification, or provider call is
included. Baseline: review/allocation-start, d4e1be1; INT-OPS.2C.1 inspection
2026-12-26. Migration 081 remains the final database policy authority.

## Proposed endpoint and scope

`/api/engineering/imports` (future GET/POST only). Require authenticated active
session, active user and workspace membership, and project-scoped access before
read/write. Existing engineering read role policy (owner/admin/manager/member/viewer)
is subject to the service's workspace/project/lifecycle authorization. Writes and
replays require active owner/admin and an active or planning, unreleased Design
project without a production closeout. Actor and session-check ID must be derived
from the authenticated session, NEVER supplied in request or response. Do not
disclose cross-workspace existence. No approval or material promotion commands.

## POST command

Exact envelope: `{workspaceId, projectId, requestId, kind, payload}`.
All IDs are UUIDs, normalized to lowercase, and required. Each retry must preserve
request ID, kind, scope, authenticated actor and exact validated payload. A new
request ID is a new command, not a mechanism to overwrite evidence.
No request query parameters; origin and authentication follow Component API.
Allow JSON UTF-8 only, identity encoding; stream cap 8 MiB before decoding, reject
invalid UTF-8, duplicate JSON keys (including escaped duplicates), nesting >32,
over 1 million value nodes, malformed JSON and extra/missing fields. Pass decoded
text to parseImportJson, not the framework's permissive JSON parser. Use
readImportCommand only for trusted in-process JSON-shaped data. Neither parser
authorizes the command; never pass arbitrary objects with proxies from plugins.

- capture: exact redacted migration 081 payload with provider/source/schema
  version, reported fingerprint and length/page count, fixed trust limitations,
  reported overlap count, and bounded observation array. See
  INT-OPS.2B.1b-import-command-contract.md for every field and measurement rule.
  IDs and layer references are opaque untrusted strings, never raw annotation
  text, paths, credentials or secrets. The later bridge must construct an
  allowlisted redacted envelope; shape checks cannot guarantee a string contains
  no secrets. Recompute the observation key, do not invent or replace the
  reported source evidence digest. Schedule totals remain unlinked informational
  observations; physical count remains unresolved. No inferred calibration,
  drawing association, atomic snapshot, measurement verification or counts.
- associate: {documentId,drawingEventId,expectedAssociationNo,reason}.
  Sequence 0..2147483646; actual current revision/hash/sequence validation in
  database and service. Explicit selection, no automatic binding.
- review: {batchId,expectedEventNo,decision,reason,expectedAssociationId}.
  decision start|acknowledge|reject|archive|restore; association UUID required
  only for acknowledge, explicit null for all other decisions. Review is
  evidence-only. Lifecycle transitions and conflict/stale checks in migration 081.

Limits: 6 MiB compact JSON per payload, 900 KiB compact per observation (more
conservative than DB JSONB 8 MiB/1 MiB; database may still reject expanded JSONB).
10,000 annotations, 100 schedules, 1,000 total groups, 32 issue codes per annotation,
2 distinct totals per group/schedule, source IDs 256 UTF-8 bytes, reasons 500 bytes.
Reject, never truncate. Text preserved exactly (no trimming of reasons/IDs);
reject blank/control/unpaired-surrogate text. JSON number processing uses JS
finite doubles, not arbitrary precision decimal tokens; connector values are
already JS numbers. Prevent overflow and nonzero underflow, recheck supported
units/relative tolerance 1e-12 and ranges; PostgreSQL numeric validation is final.
These rules do not establish the true accuracy of a measurement.

POST success: `{receipt,replayed}`, 201 for new command, 200 for exact actor-scoped
replay. Receipt is immutable command identity/time and kind-specific output
IDs/sequence numbers; replayed is transport metadata, not a stored field.
No raw payload, actor session credential or arbitrary database rows.

## GET requests

All modes require workspaceId + projectId. Default mode=list. Strict unique
query keys; reject unknown/irrelevant keys. 4096-byte query cap (route must first
check raw URL search bytes; parser also bounds reserialized parameters).
Pagination default 25, max 50; fetch limit+1 to determine next cursor.
All reads return {mode,canWrite,...}; canWrite must be derived server-side,
not trusted and not sufficient authorization for future writes.

| Mode | Additional inputs | Result |
| --- | --- | --- |
| list | state active (nonarchived)/archived/all; limit; paired beforeCapturedAt/beforeBatchId | batches, nextCursor |
| detail | batchId | batch |
| observations | batchId; limit; afterObservationId | bounded observation summaries, nextCursor |
| observation | batchId; observationId | one summary plus exact redacted stored payload |
| reviewHistory | batchId; limit; beforeEventNo | events, nextCursor |
| associationHistory | batchId; limit; beforeAssociationNo | document-specific events, nextCursor |
| receipt | requestId | actor-scoped immutable receipt |

List ordering: captured_at DESC, batch_id DESC. Cursor is exclusive and both
parts required together. Format exact UTC 6 fractional digits e.g.
2026-12-26T06:17:14.123456Z; preserve PostgreSQL microseconds as text in SQL projection
(not JS Date) to avoid skipped/duplicated rows. Observation ordering UUID ASC
within batch membership; history by sequence DESC, exclusive cursor; resolve
association history only through the authorized batch's document. Null nextCursor
means exhausted. All lookups scoped by workspace + project; observation
membership required, not only matching document. Receipt scoped by actor as
well; even an owner/admin must not receive another actor's receipt. Authorization
for receipt reads includes project/member access, without relaxing write replay
checks. Each response is explicit projection, not SELECT * transport.

Review register summary exposes current revision match, current association,
review status and event sequence, acknowledgement staleness, conflicting evidence,
counts and source limitations. All results remain evidence-only. Observation
summary includes immutable observation key, reported and stored digests separately,
receipt disposition, and classification; no claim of verification. No bulk
payload export. Capture receipt batchId = commandId; associate/review event IDs
likewise from committed command, not user supplied.

## Transport and verification

Error body {error: fixed safe message}; 400 invalid shape/cursor, 401 auth,
403 access/origin, 404 unavailable scoped resource, 409 stale/reused request
or lifecycle/evidence conflict, 413 limits, 415 unsupported encoding/content
type, 503 unavailable dependency, 500 unexpected. Never expose SQL error text,
payload, session details or paths. All responses no-store; no new CORS or
unauthenticated integration access. Auth/origin checks before body validation
as in existing Component API; future service checks authorization again in
transaction. No attempt to map database errors or perform replay here.

Offline verification: node scripts/test-engineering-import-command.cjs.
Strict TypeScript compilation for the three modules. These are contract checks,
not HTTP authorization or database integrity tests. Next: INT-OPS.2C.3
transactional authenticated write service and actor-scoped receipt read; then
read register service, route, and isolated authenticated HTTP regression.
