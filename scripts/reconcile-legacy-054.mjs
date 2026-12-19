import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
const normalize = s => s.replace(/\r\n/g, "\n").trim();
const hash = s => createHash("sha256").update(normalize(s)).digest("hex");
const expectedHashes = {
  "054_project_po_receiving.sql": "f69d8b92e78d39b265de61415259264f8638cc0c0fcdb4dbed28e955980e941d",
  "072_estimate_labor_knowledge_basis.sql": "b0f8b3fa8bcf805653700fd4de2197048c64862b72c26677eebf3eb6ebc70cbf",
  "073_migration_history_reconciliations.sql": "edabe0f166079485b6a684494e5ecd7f2314ca0c450ee9ec98fb945b007c5f02"
};
export async function reconcileLegacyMigration054(client, migrationFiles, migrationsDirectory) {
    const original = "054_estimate_labor_knowledge_basis.sql";
    const purchasing = "054_project_po_receiving.sql";
    const canonical = "072_estimate_labor_knowledge_basis.sql";
    const audit = "073_migration_history_reconciliations.sql";

    if (migrationFiles.get("054") !== purchasing ||
        migrationFiles.get("072") !== canonical ||
        migrationFiles.get("073") !== audit) {
        throw new Error("Unexpected reconciliation migration files.");
    }
    for (const [file, expectedHash] of Object.entries(expectedHashes)) {
        const sql = fs.readFileSync(path.join(migrationsDirectory, file), "utf8");
        if (hash(sql) !== expectedHash) {
            throw new Error("Reconciliation file contents changed: " + file);
        }
    }
    const history = await client.query(`
        SELECT version, description, applied_at
        FROM public.schema_migrations
        WHERE version >= '054'
        ORDER BY version
        FOR UPDATE
    `);
    if (history.rowCount !== 1 ||
        history.rows[0].version !== "054" ||
        history.rows[0].description !== original) {
        throw new Error("Unexpected legacy migration history.");
    }
    const state = await client.query(`
        SELECT
            EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'estimate_line_items'
                  AND column_name = 'labor_knowledge_basis'
                  AND data_type = 'jsonb'
                  AND is_nullable = 'YES'
            ) AS legacy_column,
            (
                SELECT pg_get_constraintdef(oid)
                FROM pg_constraint
                WHERE conrelid = 'public.estimate_line_items'::regclass
                  AND conname = 'estimate_line_knowledge_basis_shape'
                  AND contype = 'c' AND convalidated
            ) AS legacy_constraint,
            EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND (
                    (table_name = 'purchase_orders' AND column_name = 'project_id')
                    OR (table_name = 'purchase_order_receipts' AND column_name = 'project_reservation_id')
                )
            ) AS purchasing_columns,
            EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conrelid IN (
                    'public.purchase_orders'::regclass,
                    'public.purchase_order_receipts'::regclass
                ) AND conname IN (
                    'purchase_orders_project_fk',
                    'purchase_order_receipts_reservation_fk',
                    'purchase_order_receipts_reservation_unique'
                )
            ) AS purchasing_constraints,
            to_regclass('public.schema_migration_reconciliations') IS NOT NULL AS audit_exists
    `);
    const schema = state.rows[0];
    const expectedConstraint = "CHECK (((labor_knowledge_basis IS NULL) OR ((jsonb_typeof(labor_knowledge_basis) = 'object'::text) AND ((category)::text = 'labor'::text) AND (NOT ((shop_process)::text IS DISTINCT FROM 'Sanding'::text)) AND (NOT ((work_unit)::text IS DISTINCT FROM 'sq ft'::text)) AND (labor_profile_version IS NOT NULL))))";
    if (!schema.legacy_column ||
        schema.legacy_constraint !== expectedConstraint ||
        schema.purchasing_columns || schema.purchasing_constraints || schema.audit_exists) {
        throw new Error("Legacy schema verification failed; no reconciliation performed.");
    }

    await client.query(fs.readFileSync(path.join(migrationsDirectory, audit), "utf8"));

    const recorded = await client.query(`
        INSERT INTO public.schema_migration_reconciliations (
            original_version, original_description, original_applied_at,
            canonical_version, canonical_description, reason
        )
        SELECT version, description, applied_at, '072', $1,
               'Reconcile conflicting development migration 054'
        FROM public.schema_migrations
        WHERE version = '054' AND description = $2
    `, [canonical, original]);
    if (recorded.rowCount !== 1) throw new Error("Audit record insertion failed.");

    const updated = await client.query(`
        UPDATE public.schema_migrations
        SET version = '072', description = $1
        WHERE version = '054' AND description = $2
    `, [canonical, original]);
    if (updated.rowCount !== 1) throw new Error("Migration reconciliation failed.");
    console.log("PASS: Legacy migration 054 reconciled to canonical version 072.");
}
