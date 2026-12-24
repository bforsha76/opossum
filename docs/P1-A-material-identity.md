# OPSM P1-A — Canonical material identity foundation

Baseline: 678f5b478c447dbbe7770a39bc61476b265de95f (review/allocation-start).
Migration 077 is additive; 076 remains reserved for the separately prepared Knowledge upgrade.
Do not renumber applied migrations. The existing runner accepts a subsequently installed lower-numbered migration when its version is unique.

## Data ownership

- Catalog identity: existing workspace-qualified `estimate_material_catalog.id`. Live stock identity: existing workspace-qualified `inventory_items.record_id`.
- `material_identity_links` is the durable mapping, not a second material catalog or quantity system. It stores both IDs and link time/source.
- A linked catalog material can eventually resolve to its live item without re-entry. Catalog-only and live-only materials retain their original identities; the future selection operation must resolve typed IDs through this bridge, never silently rewrite historical IDs.
- Two independent composite foreign keys and unique keys enforce one-to-one, same-workspace links. Existing archived records can still be archived/restored by their normal mechanisms; deleting a linked source is restricted. P1-A forbids direct INSERT/UPDATE/DELETE/TRUNCATE after the reviewed migration backfill. Future authorized link insertion and controlled correction/retirement require a separate reviewed migration/operation.
- No changes to application routes, award behavior, live registration, pricing, stock quantities, reservations, order generation, or historical records are made here.

## Initial reconciliation

The read-only candidate view and preflight query share exactly the same SQL.
Eligible means same existing nonblank normalized SKU in the same active workspace; active catalog and stock record; active inventory unit/category; compatible unit code or name (no conversions), normalized name and category; no explicit hardwood/measurement profile requiring technical review; and no contrary historical match or ambiguous legacy ID. The existing SKU unique keys ensure at most one exact SKU candidate. Prior awarded revision group/line matches provide evidence, not proof that a substitution is globally equivalent.

Review statuses are deliberately conservative. Archived records stay untouched; catalog-only entries remain unregistered. Different SKUs, ambiguous ID collisions, contradictory historical matches, incompatible specifications, name/category/unit mismatches and inactive configuration are held for human review. No link is inferred from name alone. Existing links are not regenerated when mutable descriptions or attributes change. The audit flags drift instead. Review the eligible rows before applying the migration; if a candidate is not acceptable, stop rather than manually editing the link table. Historical project-specific matches remain intact.

## Test and deployment sequence

1. Stop the development application and other writers; keep PostgreSQL running. Keep the previously verified P0 backup and take fresh backups of both local databases before applying migration 077.
2. Run `node --env-file=.env.local .\scripts\test-material-identity.cjs` against the isolated migration-test database. This rehearses the real migration using temporary fixture tables only, then rolls back.
3. Save a read-only baseline snapshot outside the repository, e.g.
   ```powershell
   $baseline = Join-Path "$env:USERPROFILE\Opossum-Backups" ("P1A-test-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".json")
   node --env-file=.env.local .\scripts\audit-material-identity.cjs --migration-test --snapshot "$baseline"
   ```
   Inspect every proposed eligible link and review queue. No catalog-only item should be registered, or any stock posted. The snapshot includes only fingerprints and counts of protected business data, not their contents.
4. Run the migration-test dry run and verify 077 is the only pending migration:
   ```powershell
   node --env-file=.env.local .\scripts\run-migrations.mjs --migration-test --dry-run
   ```
5. After explicit review, apply to the test database only:
   ```powershell
   node --env-file=.env.local .\scripts\run-migrations.mjs --migration-test
   node --env-file=.env.local .\scripts\audit-material-identity.cjs --migration-test --compare "$baseline"
   node --env-file=.env.local .\scripts\run-migrations.mjs --migration-test --dry-run
   ```
   Require exact reviewed eligible pairs, identical protected table fingerprints and zero pending migrations.
6. Separately capture/review the development database preflight and fresh backup, then execute its dry run, apply and compare after approval. Do not use a test database snapshot for development. Do not resume writers before the comparison finishes.
7. Run lint/TypeScript and review Git diff; commit only after the checks pass. Preserve P0's completed project.

P1-B will unify selection and availability; P1-C will implement authorized, idempotent zero-stock registration at award and durable linking; later engineering/procurement phases will own released BOM demand and shortage-only PO drafting. Bench Stock retirement remains P4.
