// Static SQL: aggregate only, no source identifiers or raw rows returned.
export const SNAPSHOT_SQL = `
SELECT to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS as_of,
       current_setting('transaction_read_only') AS read_only,
       current_setting('transaction_isolation') AS isolation
`;
export const PROJECT_SQL = `
WITH classified AS (
 SELECT CASE WHEN p.project_value IS NULL THEN 'unknown'
             WHEN p.project_value::text IN ('NaN','Infinity','-Infinity') OR p.project_value < 0 THEN 'invalid'
             ELSE 'known' END AS kind, p.project_value AS amount
 FROM public.projects p
 JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
 WHERE p.workspace_id=$1::uuid AND r.lifecycle_status='active'
)
SELECT count(*)::text AS eligible,
       count(*) FILTER (WHERE kind='known')::text AS known,
       count(*) FILTER (WHERE kind='unknown')::text AS unknown,
       count(*) FILTER (WHERE kind='invalid')::text AS invalid,
       coalesce(sum(amount) FILTER (WHERE kind='known'),0)::text AS subtotal
FROM classified
`;
export const PO_SQL = `
WITH source AS (
 SELECT o.ordered_at,o.cancelled_at,l.ordered_quantity AS oq,l.received_quantity AS rq,l.unit_cost AS price,
        CASE WHEN l.ordered_quantity IS NULL OR l.received_quantity IS NULL
                 OR l.ordered_quantity::text IN ('NaN','Infinity','-Infinity')
                 OR l.received_quantity::text IN ('NaN','Infinity','-Infinity')
                 OR l.ordered_quantity <= 0 OR l.received_quantity < 0 OR l.received_quantity > l.ordered_quantity
             THEN false ELSE true END AS quantities_valid
 FROM public.purchase_order_lines l
 JOIN public.purchase_orders o ON o.workspace_id=l.workspace_id AND o.id=l.order_id
 WHERE o.workspace_id=$1::uuid AND o.status='ordered'
), classified AS (
 SELECT CASE WHEN NOT quantities_valid OR ordered_at IS NULL OR cancelled_at IS NOT NULL THEN 'invalid'
             WHEN price IS NULL THEN 'unknown'
             WHEN price::text IN ('NaN','Infinity','-Infinity') OR price < 0 THEN 'invalid'
             ELSE 'known' END AS kind, oq,rq,price
 FROM source WHERE NOT quantities_valid OR oq > rq
)
SELECT count(*)::text AS eligible,
       count(*) FILTER (WHERE kind='known')::text AS known,
       count(*) FILTER (WHERE kind='unknown')::text AS unknown,
       count(*) FILTER (WHERE kind='invalid')::text AS invalid,
       coalesce(sum(CASE WHEN kind='known' THEN round((oq-rq)*price,2) ELSE NULL END),0)::text AS subtotal
FROM classified
`;
// Read metadata only, never sealed table contents. Checks installation, RLS and
// guard presence; this is not a substitute for FIN.2F full definition integrity.
export const FOUNDATION_SQL = `
WITH expected(name) AS (VALUES
 ('finance_valuation_policies'),('finance_material_cost_origins'),
 ('finance_material_cost_events'),('finance_material_issue_cost_slices'),
 ('finance_material_return_cost_slices'),('finance_purchase_allocation_versions'),
 ('finance_purchase_allocation_lines'),('finance_purchase_allocation_events')
), tables AS (
 SELECT c.oid,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND left(c.relname,8)='finance_' AND c.relkind IN ('r','p','v','m','f')
), sealed AS (
 SELECT t.oid FROM tables t JOIN expected e ON e.name=t.relname
 WHERE t.relkind='r' AND t.relrowsecurity AND t.relforcerowsecurity AND pg_catalog.row_security_active(t.oid)
   AND (SELECT count(*) FROM pg_catalog.pg_trigger g WHERE g.tgrelid=t.oid AND NOT g.tgisinternal)=1
   AND EXISTS (SELECT 1 FROM pg_catalog.pg_trigger g
      JOIN pg_catalog.pg_proc p ON p.oid=g.tgfoid JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE g.tgrelid=t.oid AND NOT g.tgisinternal AND g.tgname='finance_inactive_write_guard'
        AND g.tgenabled='O' AND g.tgtype=62 AND n.nspname='public' AND p.proname='finance_inactive_foundation_guard')
)
SELECT (SELECT count(*) FROM public.schema_migrations WHERE version='095')::text AS ledger_count,
       EXISTS (SELECT 1 FROM public.schema_migrations WHERE version='095' AND description='095_finance_valuation_allocation_foundation.sql') AS ledger_match,
       (SELECT count(*) FROM tables)::text AS table_count,
       (SELECT count(*) FROM sealed)::text AS sealed_count,
       (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='public' AND p.proname='finance_inactive_foundation_guard')::text AS guard_count,
       (SELECT count(*) FROM pg_catalog.pg_policy p JOIN tables t ON t.oid=p.polrelid)::text AS policy_count
`;
