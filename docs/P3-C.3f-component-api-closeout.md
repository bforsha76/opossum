# OPOSSUM CORE

## P3-C.3f Engineering Component Register
### Authenticated Component API Closeout

**Date:** 2026-12-26

**Milestone:** P3-C.3f.4d

**Branch:** review/allocation-start

**Baseline commit:** 80853ccc60d453b0cfc569bf6c54d4ac66231ae4

**Status:** Backend verification accepted.
Controlled primary database deployment remains pending.

## 1. Executive Summary

The Engineering Component Register authenticated API
has been implemented and verified through offline service
regression, isolated database testing, concurrency testing,
production compilation and authenticated HTTP testing.

Migration 080 has been installed in designated isolated
testing databases.

The primary OPOSSUM development database remains at
migration 079.

This closeout does not authorize migration 080 deployment,
commercial release or Engineering Component UI acceptance.

## 2. Implementation Scope

- Engineering Component Register database foundation.
- Component technical revisions.
- Component event history.
- Drawing revision relationships.
- Material relationships.
- Source relationships.
- Authenticated component register retrieval.
- Controlled component command submission.
- Register, revise, archive and restore operations.
- Request replay and conflict handling.
- Transaction-level authorization.
- Component regression testing.

## 3. API Endpoint

Endpoint:

`/api/engineering/components`

Explicitly implemented HTTP methods:

| Method | Purpose |
|---|---|
| GET | Retrieve authorized component register information |
| POST | Submit an authorized component command |

No explicit PUT, PATCH or DELETE handler is implemented.

The API uses existing OPOSSUM session authentication.

GET validates the authenticated session before invoking
the component register service.

POST validates the configured request origin, authenticated
session, request parameters, media type, encoding and body
size before invoking the component write service.

All route-generated responses use private, no-store
cache-control headers.

GET query strings are limited to 4096 UTF-8 bytes.

POST request body size is bounded by the component
command HTTP size constant.

## 4. Authorization and Security

Read access supports authorized workspace roles:

- Owner.
- Admin.
- Manager.
- Member.
- Viewer.

Component write access is restricted to authorized
owner and admin roles.

Authorization and session validity are checked within
the transaction.

Component writes are scoped to the applicable workspace
and project.

Project eligibility is checked before event append.

Actor identity is derived from the authenticated session.

The regression suite includes rejection of client-supplied
actor identity.

Request payloads are detached before transaction execution.

Database error details, request metadata, session tokens
and stack traces are not included in the route's generic
failure logging or controlled error responses.

## 5. HTTP Response Handling

| Status | Meaning |
|---|---|
| 200 | Successful retrieval or exact command replay |
| 201 | Newly accepted component command |
| 400 | Invalid component request or metadata |
| 401 | Authentication required |
| 403 | Origin or authorization failure |
| 404 | Project or component unavailable |
| 409 | State, sequence, request or transaction conflict |
| 413 | Request exceeds allowed size |
| 415 | Unsupported media type or encoding |
| 500 | Unexpected server failure |
| 503 | Component register unavailable on database |

The API does not automatically retry failed component
commands.

Clients must refresh applicable state following a conflict
and must not automatically resubmit stale changes.

## 6. Component Lifecycle and Technical History

| Operation | Event sequence | Technical revision |
|---|---|---|
| Register | Initial event | Initial revision |
| Revise | Advances | Advances |
| Archive | Advances | Preserved |
| Restore | Advances | Preserved |

Archive and restore are lifecycle operations rather than
technical revision replacements.

Component commands use controlled event append processing.

Exact accepted request replay returns the original event
rather than substituting the current component head.

Missing or ambiguous scoped replay results fail closed.

Successful command responses are returned after transaction
commit.

The regression suite includes session expiration,
transaction isolation failure, rollback, unsuccessful
commit and unexpected append result handling.

Permanent deletion is outside this API closeout scope.

## 7. Migration 080 Database Foundation

Migration:

`080_engineering_components.sql`

SHA-256:

A1C7FD62A7735138F97CEA0F439DDDD817A16C7B9B70AF6FA4B1CE9A0B31991A

Expected component tables:

- engineering_components
- engineering_component_revisions
- engineering_component_events
- engineering_component_revision_drawings
- engineering_component_revision_materials
- engineering_component_revision_sources
- engineering_component_append_gate

The isolated installation inventory identified:

| Database object | Quantity |
|---|---:|
| Component tables | 7 |
| Component functions | 20 |
| Component triggers | 22 |

All 22 component triggers in the inspected installed
environments were enabled in origin mode.

The append gate was empty in each inspected installed
environment.

## 8. Database Isolation Evidence

| Database | Migration 080 | Component records and related rows |
|---|---|---:|
| opossum_dev | Not applied | Not applicable |
| opossum_dev_migration_test | Applied | 0 |
| opossum_dev_component_080_concurrency | Applied | 51 |
| opossum_dev_component_080_http | Applied | 68 |

The primary database inspection identified:

- 77 applied migration history entries.
- Migration 079 recorded.
- Migration 080 not recorded.
- No installed component tables.
- No installed component functions.
- No installed component triggers.

Each inspected installed migration 080 environment
contained 78 applied migration history entries.

The database reconciliation inspections were performed
using read-only transactions.

No primary database migration or test database cleanup
was authorized during this closeout.

## 9. Retained Testing Records

| Record type | Concurrency | HTTP |
|---|---:|---:|
| Components | 14 | 17 |
| Revisions | 17 | 22 |
| Events | 18 | 27 |
| Drawing relationships | 0 | 0 |
| Material relationships | 2 | 2 |
| Source relationships | 0 | 0 |
| Append gate | 0 | 0 |
| Total | 51 | 68 |

The 119 retained component-related rows remain confined
to the two designated isolated testing databases.

The inspected databases had no other connections at the
time of reconciliation.

The retained records are consistent with testing activity.
Individual fixture provenance has not been independently
reconciled.

Recommended disposition: preserve the databases and
records pending a separate retention decision.

## 10. Regression Testing Architecture

### Component command regression

Script:

`scripts/test-component-command.cjs`

Previously completed command regression testing was
reported as passed.

### Component read regression

Script:

`scripts/test-component-read.cjs`

Uses an offline mocked database client and simulated
transaction authorization dependencies.

The inspected regression source includes query validation,
role authorization, denied access, session expiration
and restricted SQL projection checks.

### Component write regression

Script:

`scripts/test-component-write.cjs`

Uses the actual service and transaction implementation
with a mocked connection pool and simulated authorization.

No real PostgreSQL connection is required by this
offline service regression.

The inspected regression source includes:

- Single append behavior.
- Register and revise commands.
- Exact request replay.
- Missing and ambiguous replay rejection.
- Session expiration.
- Transaction isolation failure.
- Commit failure.
- Rollback.
- Archive and restore sequencing.
- Technical revision preservation.
- Request payload detachment.

### Authenticated HTTP regression

Script:

`scripts/test-engineering-components-api.cjs`

Previously completed authenticated HTTP verification
was reported as passed in the designated isolated
migration 080 HTTP environment.

Offline tests do not substitute for actual database
constraint, concurrency or HTTP integration testing.

## 11. Consolidated Verification Evidence

| Verification | Result |
|---|---|
| Component API implementation | Complete |
| Production build | PASS - previously reported |
| Authenticated HTTP verification | PASS - previously reported |
| API authorization regression | PASS - previously reported |
| Concurrency regression | PASS - previously reported |
| Database integrity regression | PASS - previously reported |
| Standard compiled API route | Verified |
| Standalone compiled API route | Verified |
| Migration 080 fingerprint | Verified |
| Primary database isolation | PASS |
| Migration-test schema inventory | PASS |
| Dedicated concurrency schema inventory | PASS |
| Dedicated HTTP schema inventory | PASS |
| Append gate reconciliation | PASS |
| Retained record reconciliation | Accepted with review |
| Regression script syntax | PASS |
| Offline read test isolation | Verified from source |
| Offline write test isolation | Verified from source |
| Source fingerprint reconciliation | PASS |
| Tracked diff integrity | PASS |

Source inspection establishes implementation and
regression coverage evidence. It does not independently
prove every possible execution path.

## 12. Local Font Build Hardening

A separate build dependency improvement replaces the
Google font loader with locally available Geist font
resources.

Both WOFF2 signatures and relative font paths were
verified.

The accompanying SIL Open Font License was identified.

The font hardening is intended to be committed separately
from the Engineering Component API implementation.

This removes the build-time external font retrieval
dependency for the configured Geist fonts.

## 13. Implementation Fingerprints

SHA-256 fingerprints captured during closeout document
generation:

| File | SHA-256 |
|---|---|
| database/migrations/080_engineering_components.sql | A1C7FD62A7735138F97CEA0F439DDDD817A16C7B9B70AF6FA4B1CE9A0B31991A |
| src/app/api/engineering/components/route.ts | AB0B36384DE4AA6E47240A7FAE525FE3BB658DF3B52F11D66330F0D148401C8C |
| src/lib/engineering/componentCommand.ts | 6D0985E0B4985CA16A6778E0354D3998CDAAC48BBC75C32DDDD50748604B0E60 |
| src/lib/engineering/componentRegister.ts | B27648682AB2375865D6C91C33C86BAD4E39F06C4B7A393148151E36C30D15CD |
| src/lib/engineering/componentWrite.ts | E5364582896771F2400B4F0EA29D697A6F5FD6EA5AD49F1989295C30EABF447A |
| scripts/test-component-command.cjs | A9DC8325D091BA6107DBB93214279E1ED18B4AF4AC9E95072FB9AD6986E6EBF8 |
| scripts/test-component-read.cjs | D28A94981D887DCA58F8D665E4D8F807117E263DD78CAA893A6EB32E67484321 |
| scripts/test-component-write.cjs | FBE77A09685C271F0714A969A8E235F36398354582EE34C1EB4AD834E1CC5FE8 |
| scripts/test-engineering-components-api.cjs | D0FFAE87D40FC18B1D1EB09615C7CDD260077D1FF2F1D31B4E4FA9873B8617F0 |

## 14. Version Control Scope

The Engineering Component API implementation is intended
to be committed independently of the local font hardening.

The AI Industry Foundation workstream is excluded.

The unrelated OPSM_P0_Verification_Closeout.md document
is excluded.

Commit identifiers and remote synchronization remain
pending at the time of this document's creation.

## 15. Outstanding Follow-Up

- Complete selective staging and controlled commits.
- Verify remote repository synchronization.
- Retain isolated testing database evidence.
- Review individual retained fixture provenance if needed.
- Continue Engineering Component UI implementation
  and integrated workflow verification.
- Perform separate controlled migration 080 deployment
  readiness review.
- Review database runtime and migration role separation
  before commercial release.
- Continue comprehensive security and production
  readiness verification.

## 16. Closeout Decision

The P3-C.3f authenticated Engineering Component API
backend verification is accepted with the documented
testing and retention qualifications.

Formal repository closeout remains pending controlled
commits and remote synchronization.

Migration 080 deployment to opossum_dev is not authorized
by this document.

This closeout does not constitute commercial production
readiness certification.
