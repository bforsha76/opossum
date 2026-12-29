# OPOSSUM CORE — INT-OPS.2C.5 Authenticated engineering import API route

Status: additive server-side implementation candidate. Verified contracts,
write service, read register precede this phase. Route path
`/api/engineering/imports`. No DB migration, primary deployment, connector
bridge, new grants, browser UI, production build or live server start in
installer.

## Explicit deployment gate

`OPOSSUM_ENGINEERING_IMPORTS_ENABLED=true` (exact lowercase value) must be
present in the **server process** environment. Missing or any other value
disables service dispatch. No environment file is changed or flag enabled by
installation. The route responds with opaque 503 to otherwise authenticated
requests while disabled. Origin and authentication still run first. This is a
deployment interlock, not access control: every enabled request still uses
existing authentication, transaction authorization and migration 081 controls.
Do not enable it on the primary database during this phase; enable only in a
verified isolated server process during INT-OPS.2C.6. The primary migration
history can still lack 080/081; this phase does not apply them.

## Route behavior

Node runtime, force-dynamic, fixed GET and POST handlers. Reuse audited
getSessionCookie, validateSession and hasConfiguredRequestOrigin. Authenticated
session must have active user, canonical UUID user/session identity and matching
session.userId/session.user.id. Session token remains server-side and never
enters the import command or response. No bearer/header credential fallback.
The services reauthorize workspace, project and live session in a transaction.

GET: authenticate, deployment flag, bound UTF-8 byte length of raw serialized
query (excluding leading ?; maximum 4096), then call readImportRegister.
The service enforces exact query modes/keys/duplicate/cursor policy, scope and
actor-specific receipt semantics. No cross-origin CORS headers or new public
access; GET follows existing read policy and does not require an Origin header.

POST: exact configured APP_URL origin first (not forwarded host, alternate
localhost or request origin fallback); authenticate; deployment flag; reject
query parameters. Accept application/json with optional single UTF-8 charset
parameter and absent or identity Content-Encoding. Optional declared
Content-Length must be decimal digits and at most 8 MiB; actual streamed bytes
are always counted, including requests without a declared size. Mismatch
between declared and actual length is invalid. Strict fatal UTF-8 decoding;
BOM is rejected, not normalized. Invalid/oversized stream is cancelled without
awaiting a tee's cancellation; reader lock released. No multipart, decompression
or arbitrary binary payload. Strict parseImportJson detects duplicate keys
(including escapes), nesting/node bounds, invalid numbers and exact redacted
command fields before calling appendImportCommand. One service call; no retry.
Fresh committed command 201; exact replay 200. Read success 200.

All explicit responses include Cache-Control: private, no-store and
X-Content-Type-Options: nosniff. Error responses only fixed public messages
from ImportError, never raw SQL, stack, token or payload. Known service statuses
400/401/403/404/409/413/415/500/503 preserved, transaction access errors sanitized,
recognized dependency outages before service entry 503, unexpected errors 500.
HEAD, OPTIONS, PUT, PATCH, DELETE explicitly 405, Allow: GET, POST and no-store;
HEAD has empty body, OPTIONS does not grant CORS. Other unsupported methods and
malformed wire-level HTTP are handled by framework/server. No new OPTIONS
preflight or public external API authentication. HTTP transport/server-level
timeouts, connection rate limits and pre-framework buffering remain platform
deployment concerns; the route bounds the body it actually receives.

## Verification

Offline route tests use installed NextRequest and NextResponse, actual
audited origin/cookie/session helpers, stubbed token hashing and DB
authentication query, real request decoders and import contract parsers,
scripted read/write service results. Assert exact origin/auth/flag ordering,
session identity, no header-based credentials, request media/encoding/length,
chunked and capped streaming, strict JSON/UTF-8, no-store, safe error mapping,
method rejection and exactly one service call. No actual HTTP listener,
PostgreSQL, provider or user credential is used. The previous 311 offline
checks are rerun and strict TypeScript dependency compilation is performed
against the audited repo config. These do not establish production Next.js
build behavior, actual network HTTP semantics, database integration,
transaction concurrency, role grants or security under real sessions.

Next phase INT-OPS.2C.6: verified isolated service build and start with isolated
DB target (080/081 installed), loopback-only binding, isolated APP_URL, explicit
deployment flag in child environment, real authenticated HTTP and security
regression using synthetic fixtures, read/write/replay/role/cross-scope and
concurrency tests, controlled cleanup. No primary DB or public exposure until
separate authorization and deployment verification.
