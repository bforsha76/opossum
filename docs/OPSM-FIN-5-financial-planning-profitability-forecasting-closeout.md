# OPSM-FIN.5 — Financial planning, profitability and forecasting closeout

## Accepted scope

FIN.5A R1 inventoried 189 source files and 87 migrations. FIN.5B–5D established canonical planning contracts and services; FIN.5E qualified authenticated APIs and workspace isolation. FIN.5E.2 passed 913 offline regressions and 46 isolated PostgreSQL/HTTP gates, including authorization, cross-workspace denial, stale evidence, inactive financial write seals and unchanged public tables. FIN.5F passed 965 tests, production build and controlled installation. The product owner reported the dashboard looks good.

The Finance module now has Overview, Project Performance, and Planning & Forecasting. Owner/admin users can view qualified recorded evidence and build up to five transient cost scenarios. Remaining material and labor assumptions require explicit scope, quantities/rates, sources and confirmation. Equipment/other and overhead are assumed, not recorded actuals. Missing evidence propagates as unavailable. The server evaluates direct ETC/EAC, comparable budget variance, direct contribution, contribution percentage and scenario deltas. Purchase exposure is shown separately and excluded from forecast costs. No automatic remaining-work prediction or accounting profit is claimed.

## Security and boundaries

The authenticated same-origin planning endpoint uses the existing Finance read-context boundary; fresh authorization and canonical evidence are checked during evaluation. The browser verifies workspace and project identity, rejects inconsistent responses, and clears stale results. Scenario confirmations expire after 15 minutes; drafts are transient and are cleared when leaving or refreshing the view. No persistence or posting is enabled. Migration 095 remains sealed and unchanged; no new migration, primary database access or deployment is performed by the checkpoint.

## Reproduction

Run from the repository root with its existing Node 24+ and installed dependencies:

```powershell
node tests/finance-read/run-financial-planning-regression.cjs
```

The runner copies explicit Finance sources and test files to a temporary directory, compiles strict TypeScript, runs all 796 Finance regressions and removes the temporary directory. The controlled checkpoint additionally verifies 144 foundation tests and 25 application tests (965 total), a production build, standalone packaging and all five Finance routes from an exact Git-tree snapshot. The 46 live gates are qualified predecessor evidence, not newly executed by FIN.5G.

## Remaining boundaries

Posting, accounting profit, persisted forecasts, automatic remaining-work prediction and accounting integrations are not activated by FIN.5. Further financial functionality should be designed around verified sources and explicit ownership. No unrelated AI runtime work is included in this checkpoint.

## Controlled checkpoint procedure

The FIN.5G installer requires the original FIN.5A R1 audit, successful FIN.5F installation receipt and the exact linked FIN.5E.2 receipt. It checks the installation's 15 candidate artifacts and two original backups, validates the 14 allowed commit paths and protects the pre-existing unrelated working-tree status. It captures unrelated file fingerprints before the checkpoint and verifies them again afterward. The proposed tree is built using a temporary Git index, verified against raw Git blobs and subjected to the isolated build/tests before staging. Only the 14 specified paths are staged. The resulting commit must match the verified tree exactly, with the pinned FIN.4G parent. The origin fetch and push destinations must both match github.com/bforsha76/opossum; the remote branch must be at the expected parent or exact already-created checkpoint. No force push or automatic pull occurs. Successful remote verification checks the exact branch tip. If the local commit is verified but remote synchronization stops, run the same script again with the predecessor receipts and a fresh output directory. It will verify the existing commit and repeat the tests before attempting synchronization. Do not reset or clean the repository to resolve a stop.

Preparation verification: the available 569-test subset passed using a local-only runner variant; the remaining tracked FIN.3 tests, foundation/application groups, build and real GitHub sync require the Windows repository. Disposable test fixtures verified the exact 14-path payload, temporary index, raw binary and export-ignore handling, and rejection of corrupted candidate bytes. The checkpoint itself has not run against the user's repository.
