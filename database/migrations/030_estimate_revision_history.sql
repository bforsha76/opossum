-- Capture the header, project label, rates, totals and ordered lines as saved.
CREATE VIEW public.estimate_snapshot_source AS
SELECT
  e.workspace_id,
  e.record_id AS id,
  e.reference_number,
  e.project_record_id AS "projectId",
  p.name AS "projectName",
  p.reference_number AS "projectReference",
  e.title,
  e.description,
  e.status,
  e.overhead_percent::text AS "overheadPercent",
  e.markup_percent::text AS "markupPercent",
  e.direct_cost::text AS "directCost",
  e.overhead_cost::text AS "overheadCost",
  e.total_cost::text AS "totalCost",
  e.estimated_profit::text AS "estimatedProfit",
  e.estimated_price::text AS "estimatedPrice",
  e.estimated_margin_percent::text AS "estimatedMarginPercent",
  e.revision::text AS revision,
  e.created_at AS "createdAt",
  e.updated_at AS "updatedAt",
  COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', li.id,
        'category', li.category,
        'description', li.description,
        'sourceInventoryItemId', li.source_inventory_item_id,
        'sourceInventoryName', li.source_inventory_name,
        'quantity', li.quantity::text,
        'unit', li.unit,
        'unitCost', li.unit_cost::text,
        'extendedCost', li.extended_cost::text
      ) ORDER BY li.line_number
    ) FILTER (WHERE li.id IS NOT NULL),
    '[]'::jsonb
  ) AS lines
FROM public.estimate_records e
JOIN public.projects p ON (p.workspace_id, p.record_id) = (e.workspace_id, e.project_record_id)
LEFT JOIN public.estimate_line_items li
  ON (li.workspace_id, li.estimate_record_id) = (e.workspace_id, e.record_id)
GROUP BY e.record_id, p.name, p.reference_number;

CREATE TABLE public.estimate_revisions (
    workspace_id uuid NOT NULL,
    estimate_record_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision >= 1),
    snapshot jsonb NOT NULL,
    PRIMARY KEY (workspace_id, estimate_record_id, revision),
    FOREIGN KEY (workspace_id, estimate_record_id)
        REFERENCES public.estimate_records(workspace_id, record_id) ON DELETE RESTRICT
);

CREATE FUNCTION public.reject_estimate_revision_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Saved estimate revisions are immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER estimate_revisions_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.estimate_revisions
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_estimate_revision_mutation();

-- Only the current revision can be reconstructed for pre-existing estimates.
LOCK TABLE public.estimate_records, public.estimate_line_items IN SHARE MODE;
INSERT INTO public.estimate_revisions (workspace_id, estimate_record_id, revision, snapshot)
SELECT s.workspace_id, s.id, s.revision::bigint, to_jsonb(s) - 'workspace_id'
FROM public.estimate_snapshot_source s;
