CREATE TABLE public.estimate_group_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
  kind text NOT NULL CHECK (kind IN ('labor', 'material')),
  trade text NOT NULL CHECK (trade IN ('woodworking','metalwork')),
  dining_size jsonb CHECK (dining_size IS NULL OR (kind='material' AND trade='woodworking' AND jsonb_typeof(dining_size)='object')),
  name varchar(200) NOT NULL CHECK (btrim(name) <> ''),
  parts jsonb NOT NULL CHECK (jsonb_typeof(parts) = 'array' AND jsonb_array_length(parts) BETWEEN 1 AND 100),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX estimate_group_names ON public.estimate_group_templates(workspace_id, trade, kind, lower(name));
CREATE UNIQUE INDEX estimate_dining_material_defaults ON public.estimate_group_templates(workspace_id) WHERE dining_size IS NOT NULL;
ALTER TABLE public.estimate_line_items ADD COLUMN estimate_group jsonb
  CHECK (estimate_group IS NULL OR (jsonb_typeof(estimate_group) = 'object' AND unit = 'group' AND quantity = 1));

CREATE OR REPLACE VIEW public.estimate_snapshot_source AS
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
        'extendedCost', li.extended_cost::text,
        'shopProcess', li.shop_process,
        'workQuantity', li.work_quantity::text,
        'workUnit', li.work_unit,
        'laborProfileVersion', li.labor_profile_version::text,
        'minutesPerUnit', li.minutes_per_unit::text,
        'group', li.estimate_group
      ) ORDER BY li.line_number
    ) FILTER (WHERE li.id IS NOT NULL),
    '[]'::jsonb
  ) AS lines
FROM public.estimate_records e
LEFT JOIN public.projects p ON (p.workspace_id, p.record_id) = (e.workspace_id, e.project_record_id)
LEFT JOIN public.estimate_line_items li
  ON (li.workspace_id, li.estimate_record_id) = (e.workspace_id, e.record_id)
GROUP BY e.record_id, p.name, p.reference_number;
