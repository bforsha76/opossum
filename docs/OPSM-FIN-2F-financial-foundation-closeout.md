# OPSM-FIN.2F — Financial foundation consolidated closeout
**Date:** December 31, 2026  
**Status:** Database installation, independent integrity verification and consolidated closeout ACCEPTED.  
**Activation:** BLOCKED — financial posting is not authorized.

## Executive decision
Migration `095_finance_valuation_allocation_foundation.sql` is installed and committed to the local OPOSSUM development database. Its eight financial tables are physically empty, protected by forced row-level security (RLS) and statement-level write guards. Existing business data, source routines, sequence states and reviewed catalog/ACL fingerprints were preserved. No historical revaluation, financial posting, production deployment, or Git synchronization has been authorized.

## Evidence and acceptance
| Stage | Reviewed evidence | Outcome |
|---|---|---|
| FIN.2C–2D | Canonical calculation contracts, financial service candidates, consolidated regression package | 144 offline tests passed |
| FIN.2E | OPSM-FIN-2E-REHEARSAL-20261231-103446.json | Isolated database rehearsal passed; 64 denied write attempts; cleanup confirmed |
| FIN.2F.1 R1–R3 | Backup/restore and catalog evidence | Two isolated restores; 57 catalog definition differences reviewed (21 associative Boolean regroupings, 36 equivalent VARCHAR-array/TEXT element casts) |
| FIN.2F.1 final | OPSM-FIN-2F1-FINAL-APPROVAL-20261231-111144.json | Exact-hash-bound local logical restore approval passed |
| FIN.2F.2 | OPSM-FIN-2F2-INSTALLATION-20261231-135444.json | Transaction committed; source SQL promoted; independently verified |
| FIN.2F.3 | OPSM-FIN-2F3-VERIFICATION-20261231-135716.json | Read-only post-install integrity verified |
| FIN.2F.4 | OPSM-FIN-2F4-CLOSEOUT-20261231-140055.json | 144 Finance + 25 application tests, isolated production build, standalone packaging, compiled Core/Finance routes and cleanup passed |

## Installed database state (verified by FIN.2F.3)
| Metric | Before migration 095 | After migration 095 |
|---|---:|---:|
| Applied migrations | 86 | 87 |
| Ordinary application tables | 141 | 149 |
| Total physical rows | 2,300 | 2,301 |
| Sequences | 7 | 7 |
| Finance physical rows | 0 | 0 |
| Finance columns | 0 | 108 |
| Finance foreign keys | 0 | 29 |
| Finance indexes | 0 | 29 |
| Finance constraints | 0 | 90 |
| Unvalidated Finance constraints | 0 | 0 |
| Finance statement-level write guards | 0 | 8 |

The sole additional database row is the migration ledger entry. All 29 indexes were valid, ready and live. All eight Finance tables had forced RLS active under the actual application login; no Finance rows were visible. An administrator's separate read-only inspection established physical emptiness. No non-owner explicit grants or permissive RLS policies were present. The 12 source inventory/purchasing routines were unchanged.

### Foundation relations
- finance_valuation_policies
- finance_material_cost_origins
- finance_material_cost_events
- finance_material_issue_cost_slices
- finance_material_return_cost_slices
- finance_purchase_allocation_versions
- finance_purchase_allocation_lines
- finance_purchase_allocation_events

The guard function is `public.finance_inactive_foundation_guard()`. The seal denies INSERT, UPDATE, DELETE and TRUNCATE at statement level. It is not a substitute for future privilege separation: a database object owner or superuser can alter ownership, triggers or RLS.

## Reproducibility anchors
- Branch: `review/allocation-start`
- HEAD at reviewed checkpoint: `f63d79a74bce8bcd455138bfff175f59e91c5935`
- Migration SHA-256: `f00037d907dfa2e9916fed619bca6df3fc5c520ef8c42d058cdc1ad9915781b0`
- Approved backup SHA-256: `904efa898f2220582b1b7d7d766814ebfa8849d1c044546e210127408e5b7035`
- Committed ledger SHA-256: `24239b99bd9af67b95bd26f9cea07e17dcf65f6f4290f901cca9ee60d304e2a8`
- FIN.2F.3 report SHA-256: `2783ab7815facf155601b6f229ff57350277bb8a390815e3f8e24baef971a01f`

## FIN.2F.4 completed closeout gate
Reconciled seven exact evidence reports; verified protected archive, TOC, private metadata/evidence, local approval receipt and installation journal without modifying them. Recheck exact repository inventory, candidate fingerprints and 144 offline tests against the promoted SQL. Snapshot the current Git working-tree build inputs into a temporary directory, excluding ignored environment files and sensitive file types, copy installed dependencies locally, execute the existing application tests, build with synthetic configuration pointing to an unusable loopback database target, package standalone output, and verify compiled Core and Finance page artifacts. Recheck repository and evidence unchanged and remove the temporary build directory before reporting success.

This is an application build gate, not an authenticated HTTP or production deployment test. It does not independently query the current database again; database integrity is supported by the reviewed FIN.2F.3 receipt. The local logical backup is a rollback safeguard, not a full cluster disaster recovery backup. Preserve it privately.

## Next development boundary
Recommended FIN.3 begins with Finance read-only data contracts, authenticated workspace authorization and honest status/readiness representation before active posting. Material valuation and purchasing allocation remain inactive until durable source/replay semantics, exact same-transaction authorized posting, concurrency, opening valuation, returns/reversals/adjustments and general consumption, shared purchasing allocation, all-writer parity and dedicated least-privilege runtime access have been reviewed and proven. Do not backfill, revalue, activate, merge unrelated AI migration candidates, or deploy to customers during closeout.

The controlled GitHub checkpoint is restricted to migration 095, the 13 unchanged Finance service/rehearsal candidate files and this document. Archived rehearsal tests retain their original candidate-directory path; the offline harness copies the exact promoted SQL into an isolated temporary candidate layout rather than altering historical test evidence. No live credentials, backup, private database evidence or unrelated changes belong in the commit.

FIN.2F.4 report SHA-256: `3a535856a051c8dabcb9a8a36d5eac6c7b109088cc0aff10a782c5b0f5fd9b28`.
