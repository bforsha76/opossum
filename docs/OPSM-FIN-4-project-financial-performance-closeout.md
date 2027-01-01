# OPSM FIN.4 — Project Financial Performance and Cost Intelligence
## Scope and qualification
FIN.4 extends the existing read-only Finance overview with a project register and detail interface. The authenticated register and detail endpoints use same-origin GETs, session-bound workspace checks, owner/admin authorization, a read-only snapshot, bounded keyset pagination and inactive Finance foundation verification. Browser responses are validated and invalidated when authentication or workspace selection changes.

The project detail presents original awarded revision price, approved/implemented change bridge, recorded commercial value and reconciliation; revised direct cost budgets; captured material issues net of linked returns; reviewed elapsed labor at effective internal rate; budget less comparable recorded costs; separately labeled whole associated open purchase line face value; safe evidence references and source coverage. Missing or partial evidence is not a complete zero. Unallocated purchasing exposure is not added to costs. Project value is not revenue, positive variance is not forecast savings, and full margin, forecasting, allocated exposure, other actual costs and posting remain unavailable. No new migrations or financial write privileges.

## Verification
The controlled FIN.4E R2 isolated PostgreSQL 16/HTTP regression qualifies the seven service/API paths against all 87 audited migrations, 615 offline tests and 24 named live gates, including multi-workspace isolation, expired/revoked sessions, role restrictions, non-GET denial, source limits and all eight inactive foundation seals. FIN.4F R1 adds three UI/client paths, 40 client tests, an isolated production build and compiled Finance routes. The project owner reported successful live interface installation and browser review; this is operator attestation, not automated browser evidence. FIN.4G reruns 655 offline tests and builds the exact checkpoint payload in isolation.

## Repeatable regression
From the repository root with dependencies already installed:
```powershell
node tests/finance-read/run-project-performance-regression.cjs
```
The runner copies the exact selected source/test files to a temporary directory, strictly compiles the pure contracts/services/client and runs 227 previous Finance read tests + 72 contracts + 61 services + 86 API + 40 client tests = 486. It does not load .env.local or connect to a database. The controlled checkpoint additionally executes the 144 foundation and 25 application tests using the original migration-095 fixture alias inside its disposable snapshot only. All 655 offline tests and isolated production build/standalone packaging must pass before staging. The 24 real database/HTTP gates are verified from the FIN.4E R2 receipt, not repeated on the primary database.

## Operational boundary
Finance remains read-only. No primary DB connection, data mutation, migration, financial posting or unrelated AI source changes in this checkpoint. Actual cost completeness and future Finance capabilities require separate qualification and product approval.
