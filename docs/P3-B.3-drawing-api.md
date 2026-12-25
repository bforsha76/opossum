# P3-B.3 — Authenticated drawing and revision API

Prerequisite: exact rehearsed migration 079 installed in `opossum_dev_migration_test`. No new migration, UI, file storage, or deployment is included in P3-B.3. The development database remains at 078 until explicit deployment review.

## Endpoint

`/api/engineering/drawings`, authenticated with the existing OPOSSUM session and selected-workspace cookie. All responses are private, no-store. Workspace and project identifiers are UUIDs. GET supports:

- `?workspaceId=…&projectId=…`: `{workspaceId,projectId,canWrite,drawings,nextCursor}`. Drawing number ascending; up to 50 records, including archived drawings. Pass `after=<nextCursor>` for the next page.
- `?workspaceId=…&projectId=…&drawingId=…`: `{workspaceId,projectId,canWrite,drawing,events,nextCursor}`. Latest event first, up to 50 events. Pass `before=<nextCursor>` for older events. `drawing` describes current state. `nextCursor:null` means there are no more records in that direction. Pagination is not a frozen snapshot across separate requests.

Each summary includes `drawingId`, `drawingNumber`, `eventNo`, `revisionNo`, `archived`, `revisionId`, `metadata`, `authorId`, `revisionAt`. Events include `eventId`, `drawingId`, `drawingNumber`, `eventNo`, `revisionNo`, `operation`, `metadata`, `reason`, `actorId`, `recordedAt`. Archive/restore events contain null metadata; the current drawing retains its last technical snapshot.

POST requires the configured APP_URL origin and `application/json` (max 16 KiB). Body (fictional example; replace UUIDs, metadata and digest with actual draft references):

```json
{
  "workspaceId": "3f3da74c-1016-4cd1-aefd-fab8c96aca44",
  "projectId": "3d299f4b-3c86-42cd-bfae-dfda1e16ebfa",
  "drawingId": "5a721233-6b1c-48bb-9aae-26b4ea7ad71c",
  "requestId": "f3a864ee-d46e-49c4-ab73-8a90abb08add",
  "operation": "register",
  "drawingNumber": "A-101",
  "expectedEventNo": 0,
  "expectedRevisionNo": 0,
  "reason": "Initial draft",
  "metadata": {
    "title": "Reception elevation",
    "discipline": "Millwork",
    "application": "CAD",
    "units": "mm",
    "fileRef": "qa/drawing",
    "fileVersion": "1",
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

| Operation | Expected sequences | Result |
|---|---|---|
| register | 0, 0 | New drawing, event 1 / revision 1 |
| revise | Existing event and revision | Both advance by one; full metadata snapshot required |
| archive | Existing active event and revision | Event advances, revision unchanged; metadata omitted/null |
| restore | Existing archived event and revision | Event advances, revision unchanged; metadata omitted/null |

Reason required for every operation. Generate a fresh request UUID for each intent, retain it and the exact normalized payload during retry. A drawing UUID and normalized drawing number remain fixed. New operation returns 201; exact replay (same actor and input, eligible project) returns 200 and the original event, not the latest event. Response `{workspaceId,projectId,event,replayed}`. Refresh register or history on 409; never automatically resubmit stale changes. Replay is denied if project or session becomes ineligible. The authoritative sequence and idempotency checks remain in 079. Audit insertion and event creation commit together.

## Permissions and scope

Owner/admin/manager/member/viewer with active selected-workspace access can read active project records, including drawing archive history and held/closed project metadata. Archived projects are unavailable through this API. Only owner/admin can write while project is active or planning, in Design stage, not released to the board and without production closeout. Write authorization is verified transactionally, actor from session, and 079 also enforces the transition. No PATCH, DELETE, upload/download, approval, released file claim, or automatic technical demand. File references are opaque text; even a well-formed digest does not prove storage integrity or authorize file access. Do not include credentials, expiring URLs or secrets in metadata. Restore does not reopen a project or change the original drawing number. HTTP 400 invalid input, 401 unauthenticated, 403 origin/access failure, 404 unavailable scoped record, 409 state/sequence/request conflict, 413 oversized request, 415 unsupported content type, 503 register unavailable prior to migration installation.

## Verification

Run `node --env-file=.env.local scripts/test-engineering-drawings.cjs --migration-test` from the repository root. It validates loopback and exact migration history then connects only to `opossum_dev_migration_test`, creates fictional workspace/session fixtures in one outer transaction, exercises actual API and authorization handlers with simulated cookie context and savepoint transactions, checks protected business row fingerprints and rolls back. No HTTP server required. Recheck counts, history and fingerprints after rollback. No migration installation, deployment, or native CAD validation occurs in this test. Live network/UI verification remains a subsequent step.
