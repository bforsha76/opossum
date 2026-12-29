# OPSM-AIO.11C - AI Command Center interface integration

## Controlled integration

Preserve the existing dashboard layout, panel preferences, business overview,
suggested prompts and simulated conversation. Add a separate Orchestration
context section within the AI Command Center only when the server-side AIO.11B
preview gate is satisfied. The server page computes the boolean gate and passes
it through CoreDashboard to AICommandCenter; owner/admin role controls whether
the private record picker is displayed. Client state is not authority. The API
independently validates requests, session, selected workspace and record scope.
The default-disabled and production dashboard retain their previous interface.

The implementation changes exactly three tracked files: src/app/page.tsx,
src/components/CoreDashboard.tsx and src/components/AICommandCenter.tsx.
The new component, client contract, bounded metadata route and tests are
additive. Retain the verified original CRLF source and all unrelated bytes.
The installer performs no flag changes or live database/provider operations.

## Evidence workflow

- Browse active Knowledge or Projects records (owners/administrators only).
  Metadata pages return at most 50 titles and IDs, with a lookahead cursor.
  No descriptions, notes, financial data, tasks or closeout bodies are returned
  merely to populate the picker. Page order is record UUID; select across pages,
  up to twenty per private source. Titles are clipped and truncation indicated.
- Choose explicit records, optional industry references and per-source limit.
  Knowledge and industry use keyword matching. Selected project headers are
  returned independently of the keyword. Empty query is a deliberate browse.
- Retrieve evidence via the AIO.11B endpoint. Show only exact returned records,
  source IDs, revisions, retrieval time, counts, scope, missing matches,
  truncated content, omitted-for-size and domain-review indicators.
- Keep evidence separate from simulated chat. No answer synthesis, provider
  dispatch, routing choice claim, durable usage/budget claim, approval grant,
  job execution or business action. All live capabilities remain disabled.
- Evidence and titles are rendered as escaped React text. Industry citations
  allow only credential-free HTTPS URLs, ordinary anchors with no prefetch and
  noreferrer/noopener. External navigation occurs only on user selection.
- Abort superseded requests and check request-ticket identity before publishing
  results, even if a transport ignores abort. A keyed workspace/privilege
  boundary clears state on switch; existing dashboard key includes user ID.
  Selection/query/limit changes invalidate previous evidence; Clear context
  resets all preview state. Authorization failures clear selections and evidence.
  No local/session storage, raw-error display, or automatic request on mount.

## Picker API

POST /api/ai/orchestration/record-options is subject to exactly the AIO.11B
isolated-development server gate and configured Origin. It lazy-loads the
existing auth and pool only after gate and request validation. UTF-8 JSON is
bounded to 1024 bytes, with strict version, workspaceId, kind and nullable
after UUID. Existing cookie session and selected workspace bind read-only
authorization. Only owner/admin may list metadata. SQL uses fixed module,
record-type, lifecycle and workspace predicates, bound cursor, and limit 51.
The response returns at most 50 records with keyset cursor; scope/member/role
are rechecked before release. A page is neither a grant nor a durable snapshot.
The context API revalidates every selected ID before returning any evidence.

The browser validates returned workspace, kind, cursor, ID ordering, source
identity, exact evidence-byte counts, stats, sensitivity, completeness and
disabled-capability flags rather than trusting arbitrary response shapes.
The request uses same-origin credentials, no-store and redirect rejection.
No secret values or raw server diagnostics appear in client errors.

## Verification

Installer: strict targeted TypeScript across the actual dashboard and routes;
14 new server/picker tests and 14 client/render tests; 371 earlier orchestration
unit regressions; 41 independent AIO.10 evaluation cases. All tests are offline.
The real AIO.4 fixture result must round-trip through the browser decoder.
Static React rendering confirms explicit retrieval controls, role-based view,
escaped malicious text, provenance and domain-review limitations.

Expected 399 passing unit tests, 41 evaluation cases, 10 new files and 3
exact tracked edits. No dependencies, migrations, database, live providers,
environment settings, build artifacts or Git stage/commit/push changes.

## Outstanding

Real authenticated HTTP/browser interactions and SQL execution against the
isolated database, workspace-switch and session-revocation browser regression,
responsive visual inspection, production build and deployment readiness are
AIO.11D or later gates. These are not established by static rendering or mocks.
The picker uses bounded pages, not full-text title search; selecting additional
records requires navigating pages. Read-only evidence is not a production model
response or domain certification. The primary DB and production feature gate
remain disabled. No live model has been selected or invoked.
