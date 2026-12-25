# P3-B.4 — Engineering drawing register and revision history interface

## Entry points

The Engineering work queue and active Project Workspace Overview both open the same project-scoped drawing register in a native modal. The existing routing, CAD metadata export, task workflow and Project Overview remain in place. The register is lazy loaded, so existing pages remain usable before migration 079 is installed.

- The list shows drawing number, current technical title, numeric revision, active/archived status and history action. The status filter applies to loaded pages; load more to see additional records.
- History shows current technical metadata and immutable events with actor ID, timestamp, reason, event/revision number and expandable technical snapshots. Lifecycle events do not modify revision content.
- Authorized users can register a drawing, create a new revision, archive and restore using explicit forms. Every operation requires a reason. Revision starts with the current snapshot; original drawing number cannot be edited.
- The API response controls editing eligibility. Other roles, on-hold/closed/non-Design/released projects remain read-only. Archived project records do not have an entry point in Project Workspace.
- Exact request retry keeps drawing UUID, request UUID, expected versions and payload stable. If a save response cannot be confirmed, inputs freeze until the operator retries the same request or explicitly discards and reloads. A 409 requires refresh and review; no automatic retransmission of stale changes. Verify history before starting a new request if a response was uncertain.
- No file download/upload, technical approval, BOM, workflow advancement, production release or stock changes. File reference is opaque plain text, and SHA-256 is a user-provided digest. The UI does not verify source file access or integrity. Do not enter credentials or private access tokens.

## Test procedure

1. Run TypeScript, existing regressions and the P3-B.3 rollback-only API tests against migration-test (079).
2. Run `node scripts/test-engineering-drawing-ui.cjs` with an installed Playwright Chromium browser. This builds a browser-only fixture containing the actual component with the installed React runtime, opens a random local port and exercises a synthetic in-memory API. No real application session, database or .env.local is loaded. If Chromium is missing, use the project's already installed Playwright CLI to install Chromium. This is a component behavior test, not a real OPOSSUM styling or authenticated end-to-end test.
3. Stop the running OPOSSUM server before attempting a clean production build on Windows (prevent the known locked argon2 standalone artifact).
4. P3-B.5 will verify real application navigation and authenticated API interactions on isolated QA fixtures, including workspace selection, genuine role and project eligibility, preservation of revisions, rejected direct writes and unchanged business data, then review backup and migration deployment. Do not point the existing development server at another database or change APP_URL or DATABASE_URL for these component checks.

The interface remains safely unavailable (503) in development until explicit migration 079 deployment.
