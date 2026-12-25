# OPSM P2-B — Project readiness (read-only coordination projection)

P1-C baseline: review/allocation-start, ae5a995, migrations through 078.
No schema migration or changes to existing workflow operations are introduced.

## Development audit evidence

The P2-A development run passed with 76 installed migrations and 18 projects across four active workspaces. The two recorded production closeouts remained closed, one other completed project remained historical, two archived records remained historical, and eight projects had the planning handoff as their next task. PRJ-00002, PRJ-00003, PRJ-00007 and PRJ-00015 in Fibonatree Development have design stage with none of their 11 checklist tasks completed. PRJ-00001 has no checklist and is in review. These are review exceptions, not authorization to reconcile or rewrite them. The migration-test audit must also pass locally.

## API contract

GET /api/projects/readiness?workspaceId=<uuid>&projectId=<uuid>

- Require validated session, selected workspace, active workspace/user/membership and an active project record. A stale selected workspace returns 403. An unavailable, archived or foreign project in a selected workspace returns 404.
- All five existing workspace reader roles may see the limited operational projection. Pending approved change handoff counts are only projected to owner/admin/manager, matching the existing change-handoffs API. Other readers receive null (not assessed / not visible), never a misleading zero or change-derived status.
- Return workspaceId, readiness with projectId/reference, persisted projectStatus/workflowStage, advisory=true, state, nextAction label/target/task and limited evidence. No financial amounts, customer notes, raw approval tokens, names or audit payloads. Cache-Control: private, no-store.
- Source task identity is the stored board_step, with display order 1,2,3,4,5,6,7,9,8,10,11 from migration 062. The displayed next action does not advance the project.
- Production closeout and historic completion take precedence over checklist gaps. Hold, legacy/missing checklist, cancelled prerequisites, stage mismatch, missing purchase review evidence and changed purchasing state are handled explicitly. Pending acknowledgments and blocked additional task counts are evidence, not new workflow gates.
- All source evidence is read in a single workspace/project-scoped SQL statement after the existing transaction authorization checks (which take share locks). The projection never writes a domain record or caches a competing status. Action targets are semantic labels for P2-C; they are not mutating commands or promises of an enabled operation.

## Validation

    node scripts/test-project-readiness.cjs --offline
    node --env-file=.env.local scripts/test-project-readiness.cjs --migration-test

The second command explicitly connects only to local opossum_dev_migration_test and checks the exact installed repository history including 078. The tests use the existing temporary QA workspace fixture and execute real session validation, selected workspace authorization and query logic with an in-process route harness, then roll back. Browser session and production UI verification remain separate. No development database fixture writes.

Run TypeScript, lint, and a full local build. P2-C connects this API to a project-focused interface only after P2-B is verified. P2-D will project allowlisted attributable timeline events; this API does not claim a full timeline, engineering BOM release, full material sufficiency, or Maker/closeout eligibility.
