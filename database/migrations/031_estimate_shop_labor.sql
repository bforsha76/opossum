ALTER TABLE public.estimate_line_items
    ADD COLUMN shop_process varchar(80),
    ADD COLUMN work_quantity numeric(13,4),
    ADD COLUMN work_unit varchar(40),
    ADD CONSTRAINT estimate_line_items_shop_measurement_check CHECK (
        (shop_process IS NULL AND work_quantity IS NULL AND work_unit IS NULL)
        OR (category = 'labor' AND unit = 'hr'
            AND shop_process IS NOT NULL AND btrim(shop_process) <> ''
            AND work_quantity IS NOT NULL AND work_quantity > 0
            AND work_unit IS NOT NULL AND btrim(work_unit) <> '')
    );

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
        'workUnit', li.work_unit
      ) ORDER BY li.line_number
    ) FILTER (WHERE li.id IS NOT NULL),
    '[]'::jsonb
  ) AS lines
FROM public.estimate_records e
JOIN public.projects p ON (p.workspace_id, p.record_id) = (e.workspace_id, e.project_record_id)
LEFT JOIN public.estimate_line_items li
  ON (li.workspace_id, li.estimate_record_id) = (e.workspace_id, e.record_id)
GROUP BY e.record_id, p.name, p.reference_number;
