-- OPSM P1-A | Preserve legacy identities; establish a one-to-one bridge.
-- Run exclusively while OPSM writers are stopped. No registration, stock posting,
-- award, historical match, catalog edit, or price update takes place here.
-- 076 is reserved for the separately prepared Knowledge upgrade.
LOCK TABLE public.workspaces, public.estimate_material_catalog,
 public.inventory_items, public.opossum_records, public.inventory_units,
 public.inventory_categories, public.estimate_awards, public.estimate_revisions,
 public.award_material_revisions, public.project_material_matches IN SHARE MODE;

CREATE TABLE public.material_identity_links (
 workspace_id uuid NOT NULL,
 catalog_id uuid NOT NULL,
 inventory_item_id uuid NOT NULL,
 linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 link_source text NOT NULL DEFAULT 'baseline_reconciliation'
   CHECK (link_source = 'baseline_reconciliation'),
 PRIMARY KEY (workspace_id, catalog_id),
 UNIQUE (workspace_id, inventory_item_id),
 FOREIGN KEY (workspace_id, catalog_id)
   REFERENCES public.estimate_material_catalog(workspace_id,id) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id, inventory_item_id)
   REFERENCES public.inventory_items(workspace_id,record_id) ON DELETE RESTRICT
);
REVOKE ALL ON public.material_identity_links FROM PUBLIC;

-- Read-only operational reconciliation. The query between markers also runs
-- before migration 077; the audit script uses this exact text.
CREATE VIEW public.material_identity_candidates WITH (security_invoker=true) AS
-- BEGIN MATERIAL IDENTITY CANDIDATES
WITH catalog AS (
 SELECT c.*, w.status AS workspace_status,
   lower(btrim(regexp_replace(c.name, '[[:space:]]+', ' ', 'g'))) AS norm_name,
   lower(btrim(regexp_replace(c.category, '[[:space:]]+', ' ', 'g'))) AS norm_category,
   lower(btrim(regexp_replace(c.unit, '[[:space:]]+', ' ', 'g'))) AS norm_unit
 FROM public.estimate_material_catalog c JOIN public.workspaces w ON w.id=c.workspace_id
), live AS (
 SELECT i.workspace_id, i.record_id, i.sku, i.name, i.reference_number,
   r.lifecycle_status, g.name AS category, g.archived_at AS category_archive,
   u.code AS unit_code, u.name AS unit_name, u.archived_at AS unit_archive,
   i.material_profile_id,
   lower(btrim(regexp_replace(i.name, '[[:space:]]+', ' ', 'g'))) AS norm_name,
   lower(btrim(regexp_replace(g.name, '[[:space:]]+', ' ', 'g'))) AS norm_category,
   lower(btrim(regexp_replace(u.code, '[[:space:]]+', ' ', 'g'))) AS norm_code,
   lower(btrim(regexp_replace(u.name, '[[:space:]]+', ' ', 'g'))) AS norm_unit
 FROM public.inventory_items i
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
 JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
 JOIN public.inventory_categories g ON (g.workspace_id,g.id)=(i.workspace_id,i.category_id)
), awarded_lines AS (
 -- Same line numbering and material/group treatment as materialRequirements.ts.
 SELECT h.workspace_id,h.estimate_record_id AS estimate_id,
   l.ordinality::text || CASE WHEN jsonb_typeof(l.line->'group')='object'
       THEN '.' || p.ordinality::text ELSE '' END AS line_key,
   lower(p.part->>'sourceInventoryItemId') AS source_id
 FROM public.award_work_revisions h
 CROSS JOIN LATERAL jsonb_array_elements(
   CASE WHEN jsonb_typeof(h.snapshot->'lines')='array' THEN h.snapshot->'lines' ELSE '[]'::jsonb END
 ) WITH ORDINALITY AS l(line,ordinality)
 CROSS JOIN LATERAL jsonb_array_elements(
   CASE WHEN jsonb_typeof(l.line->'group')='object' THEN
     CASE WHEN jsonb_typeof(l.line#>'{group,parts}')='array' THEN l.line#>'{group,parts}' ELSE '[]'::jsonb END
   ELSE jsonb_build_array(l.line) END
 ) WITH ORDINALITY AS p(part,ordinality)
 WHERE l.line->>'category'='material' AND p.part->>'category'='material'
), evidence AS (
 SELECT DISTINCT c.workspace_id,c.id AS catalog_id,m.item_id
 FROM awarded_lines a
 JOIN catalog c ON c.workspace_id=a.workspace_id AND c.id::text=a.source_id
 JOIN public.project_material_matches m
   ON (m.workspace_id,m.estimate_id,m.line_key)=(a.workspace_id,a.estimate_id,a.line_key)
), evaluated AS (
 SELECT c.workspace_id,c.id AS catalog_id,c.sku AS catalog_sku,c.name AS catalog_name,
   c.category AS catalog_category,c.unit AS catalog_unit,
   i.record_id AS candidate_inventory_id,i.reference_number AS inventory_reference,
   i.sku AS inventory_sku,i.name AS inventory_name,i.category AS inventory_category,
   i.unit_code,i.unit_name,
   ARRAY(SELECT DISTINCT e.item_id FROM evidence e
      WHERE e.workspace_id=c.workspace_id AND e.catalog_id=c.id ORDER BY e.item_id) AS historical_inventory_ids,
   ARRAY(SELECT x.reference_number || ' (' || x.sku || ')' FROM live x
      WHERE x.workspace_id=c.workspace_id AND x.norm_name=c.norm_name
        AND x.record_id IS DISTINCT FROM i.record_id
      ORDER BY x.reference_number) AS other_name_candidates,
   CASE
     WHEN c.workspace_status<>'active' THEN 'inactive_workspace'
     WHEN c.archived_at IS NOT NULL THEN 'archived_catalog'
     -- Legacy source IDs are untyped. Never infer a link if either ID already
     -- denotes a different record in the opposite source table.
     WHEN EXISTS (SELECT 1 FROM live x WHERE x.workspace_id=c.workspace_id
       AND x.record_id=c.id AND x.record_id IS DISTINCT FROM i.record_id)
       OR EXISTS (SELECT 1 FROM catalog x WHERE x.workspace_id=c.workspace_id
       AND x.id=i.record_id AND x.id<>c.id) THEN 'review_id_collision'
     WHEN EXISTS (SELECT 1 FROM evidence e WHERE e.workspace_id=c.workspace_id
       AND ((e.catalog_id=c.id AND e.item_id IS DISTINCT FROM i.record_id)
            OR (e.item_id=i.record_id AND e.catalog_id<>c.id)))
       THEN 'review_historical_match'
     WHEN i.record_id IS NULL AND EXISTS (SELECT 1 FROM live x
       WHERE x.workspace_id=c.workspace_id AND x.norm_name=c.norm_name
       AND c.norm_unit IN (x.norm_code,x.norm_unit)) THEN 'review_different_sku'
     WHEN i.record_id IS NULL AND EXISTS (SELECT 1 FROM live x
       WHERE x.workspace_id=c.workspace_id AND x.norm_name=c.norm_name) THEN 'review_different_sku_unit'
     WHEN i.record_id IS NULL THEN 'catalog_only'
     WHEN i.lifecycle_status<>'active' THEN 'review_inactive_inventory'
     WHEN i.unit_archive IS NOT NULL OR i.category_archive IS NOT NULL THEN 'review_inactive_configuration'
     WHEN c.norm_unit NOT IN (i.norm_code,i.norm_unit) THEN 'review_unit'
     WHEN c.norm_name<>i.norm_name THEN 'review_name'
     WHEN c.norm_category<>i.norm_category THEN 'review_category'
     -- Profiles and hardwood attributes need a technical specification review.
     WHEN c.hardwood IS NOT NULL OR i.material_profile_id IS NOT NULL THEN 'review_specification'
     ELSE 'eligible'
   END AS candidate_status,
   EXISTS(SELECT 1 FROM evidence e WHERE e.workspace_id=c.workspace_id
       AND e.catalog_id=c.id AND e.item_id=i.record_id) AS has_award_match
 FROM catalog c
 LEFT JOIN live i ON i.workspace_id=c.workspace_id AND btrim(i.sku)<>''
   AND lower(btrim(i.sku))=lower(btrim(c.sku))
)
SELECT * FROM evaluated
-- END MATERIAL IDENTITY CANDIDATES
;
REVOKE ALL ON public.material_identity_candidates FROM PUBLIC;

-- Only candidates with a unique existing SKU, compatible unit, normalized
-- name/category, active lifecycle/configuration, and no conflicting evidence.
-- The operator must review the read-only preflight before applying 077.
INSERT INTO public.material_identity_links(workspace_id,catalog_id,inventory_item_id)
SELECT workspace_id,catalog_id,candidate_inventory_id
FROM public.material_identity_candidates
WHERE candidate_status='eligible';

-- P1-A does not expose a runtime writer. P1-C will introduce a separate,
-- authorized transaction for reviewed/award-time registration and insertion.
CREATE FUNCTION public.reject_material_identity_link_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Material identity links are preserved; use the future authorized identity operation.'
   USING ERRCODE='55000';
END;
$$;
REVOKE ALL ON FUNCTION public.reject_material_identity_link_mutation() FROM PUBLIC;
CREATE TRIGGER material_identity_links_immutable
 BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.material_identity_links
 FOR EACH STATEMENT EXECUTE FUNCTION public.reject_material_identity_link_mutation();

-- Postcondition: exactly the strict eligible pairs were inserted.
DO $identity_check$
BEGIN
 IF EXISTS (
  (SELECT workspace_id,catalog_id,candidate_inventory_id FROM public.material_identity_candidates WHERE candidate_status='eligible'
   EXCEPT SELECT workspace_id,catalog_id,inventory_item_id FROM public.material_identity_links)
  UNION ALL
  (SELECT workspace_id,catalog_id,inventory_item_id FROM public.material_identity_links
   EXCEPT SELECT workspace_id,catalog_id,candidate_inventory_id FROM public.material_identity_candidates WHERE candidate_status='eligible')
 ) THEN RAISE EXCEPTION 'Material identity reconciliation did not produce the exact eligible set.'; END IF;
END;
$identity_check$;
