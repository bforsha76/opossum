# OPSM-AIO.13D - Authenticated end-to-end execution and worker integration

## Verified entry

Accepted AIO.13C transcript 2026-12-29 07:15:46 (SHA-256
9b878492905edc03d303e96736dac261d094b3c40d70a67bcd97fe190b616239):
574 offline unit tests, 41 evaluation cases, 21 real PostgreSQL checks,
candidate 089 and 090 rollback, no unresolved holds, no live provider
dispatch, six real restricted logins, seven temporary roles removed.
No existing or retained database was modified; no retained or primary
database connection was made. Active migration history remains 088.

## Scope and workflow

The new, default-disabled Next.js POST route is
`/api/ai/orchestration/integrated-execution`. It is only available with
the explicit fixture opt-in, exact loopback application origin, unique
disposable database name, configured synthetic period, and matching
restricted application login. Ordinary DATABASE_URL is deliberately
forbidden in this lane. No privileged or fallback pool is imported.
The application process receives only its restricted role's credentials;
the worker is a separate process with a different restricted role.

The handler accepts at most 1 KiB of UTF-8 JSON in a two-second read
window, with a closed, versioned action schema. It rejects query
parameters, cross-origin/missing-origin requests, arbitrary prompts,
provider or model selection, caller-supplied authority, and any additional
fields. Same OPOSSUM session cookie and explicit session-bound selected
workspace preference are used; the token is hashed using existing
authentication code. Candidate 090 wrappers revalidate the session,
current membership, scope, role and approval within the SQL operation.
No implicit workspace fallback or client-issued authority exists.

| Action | Operation |
| --- | --- |
| propose | Immutable fixed synthetic fixture and client idempotency UUID; no hold |
| decide | Independent owner approve or deny; approval binds job and reservation atomically |
| status | Scoped, allowlisted execution projection |
| revoke | Creator or approver; release only before dispatch |
| reconcile | Independent third owner resolves synthetic uncertain result |
| meter | Read scoped totals for trusted configured period |

The response is private/no-store, with only fixed synthetic status and
accounting fields or bounded error codes. HTTP 409 reports replay or
constraint denial. HTTP 503 is not a promise that a mutation did not
commit: inspect durable status and reconcile; never blindly retry.
No IDs or credentials are exposed except the caller's execution UUID.

The separate TypeScript worker CLI receives only its disposable worker
credential via harness stdin. Each invocation runs one bounded tick:
recover, claim, begin, finish. There is no live network model adapter.
Worker identifiers, lease and fence come from durable SQL; the API
cannot execute or impersonate a worker. The controlled interruption
mode ends the process after begin has committed. A subsequent separate
worker recovers the expired lease, holds the uncertain amount and
does not rerun the fixture. Independent reconciliation releases or
settles only the verified synthetic observation. Worker CLI has no
daemon or automatic restart policy.

## Verification and cleanup

349 prior source pins, 118 exact prior additions, 78 required staged
paths, four preserved tracked edits, 86 active migrations. Thirteen
additive files; 593 cumulative unit tests and 41 evaluation cases.
Rehearsal checks two candidate rollbacks; fresh isolated application
copies for disabled and enabled HTTP tests; six actual login roles;
real HTTP cookie authentication against seeded synthetic sessions;
separate restricted worker processes, including concurrent workers and
exit after begin; budget rejection; exact final synthetic ledger
13 attempts, 4 completed, 200 microunits settled, zero held or
unresolved, no foreign workspace attempt. Tests require 21 grouped
checks. The application processes, temporary source copies, fresh DB
and seven cluster roles are cleaned by exact owned identity, and the
existing isolated database/retained identity are compared to baseline.

The synthetic sessions use the real session cookie/hash and selection
format; they are fixture-seeded rather than created by live login
screens. API verification is not a production login, UI end-to-end,
browser interaction, production build or live provider test. Candidate
089/090 stay outside active migrations; no new migration. No provider
credentials, no customer data, no charges, no new commercial billing,
no real background daemon, no normal DB owner credentials in the app.
Actual Windows execution, full Next.js integration and real PostgreSQL
checks are required before declaring this phase passed.

Success requires AIO13D_HTTP_WORKER_PASS and AIO13D_FINAL_REPOSITORY_PASS.
If any verification stops, preserve the repository and transcript and
do not retry, drop, migrate, push or deploy blindly.

Next: AIO.13E security, operational readiness and formal closeout.
Production activation, live egress, actual deployment and real billing
remain explicitly gated and require separate approval.
