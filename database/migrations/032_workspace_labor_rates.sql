-- Each approved change creates a new workspace price book version.
CREATE TABLE public.estimate_labor_settings (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version > 0),
    hourly_rate numeric(9,2) NOT NULL CHECK (hourly_rate > 0),
    minutes jsonb NOT NULL CHECK (jsonb_typeof(minutes) = 'object'),
    changed_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, version)
);

CREATE TRIGGER estimate_labor_settings_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.estimate_labor_settings
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_estimate_revision_mutation();

-- Version zero contains illustrative starter settings; keep this version stable.
CREATE VIEW public.estimate_labor_profiles AS
SELECT workspace_id, version, hourly_rate, minutes FROM public.estimate_labor_settings
UNION ALL SELECT NULL::uuid, 0::bigint, 50.00::numeric, '{"Rough milling": "3", "Solid-wood cutting": "2", "Sheet breakdown": "15", "CNC routing": "4", "Joinery and drilling": "6", "Edge banding": "2", "Sanding": "5", "Finishing": "4", "Glue-up and clamping": "20", "Assembly": "30", "Hardware installation": "5", "Setup and changeover": "15"}'::jsonb;

ALTER TABLE public.estimate_line_items
    ADD COLUMN labor_profile_version bigint,
    ADD COLUMN minutes_per_unit numeric(9,4),
    ADD CONSTRAINT estimate_line_labor_profile_check CHECK (
        (labor_profile_version IS NULL AND minutes_per_unit IS NULL)
        OR (labor_profile_version IS NOT NULL AND labor_profile_version >= 0
            AND minutes_per_unit IS NOT NULL AND minutes_per_unit > 0 AND shop_process IS NOT NULL)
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
        'workUnit', li.work_unit,
        'laborProfileVersion', li.labor_profile_version::text,
        'minutesPerUnit', li.minutes_per_unit::text
      ) ORDER BY li.line_number
    ) FILTER (WHERE li.id IS NOT NULL),
    '[]'::jsonb
  ) AS lines
FROM public.estimate_records e
JOIN public.projects p ON (p.workspace_id, p.record_id) = (e.workspace_id, e.project_record_id)
LEFT JOIN public.estimate_line_items li
  ON (li.workspace_id, li.estimate_record_id) = (e.workspace_id, e.record_id)
GROUP BY e.record_id, p.name, p.reference_number;

-- Per-workspace head rows serialize cursor allocation through commit.
CREATE TABLE public.estimate_labor_event_heads (
    workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id),
    cursor bigint NOT NULL CHECK (cursor > 0)
);
CREATE TABLE public.estimate_labor_events (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
    cursor bigint NOT NULL,
    kind text NOT NULL CHECK (kind IN ('draft.measured', 'estimate.saved', 'settings.changed')),
    observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
    PRIMARY KEY (workspace_id, cursor)
);
CREATE FUNCTION public.append_estimate_labor_event(w uuid, event_kind text, event_data jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    next_cursor bigint;
BEGIN
    INSERT INTO public.estimate_labor_event_heads AS h (workspace_id, cursor)
        VALUES (w, 1) ON CONFLICT (workspace_id) DO UPDATE SET cursor = h.cursor + 1
        RETURNING cursor INTO next_cursor;
    INSERT INTO public.estimate_labor_events (workspace_id, cursor, kind, data)
        VALUES (w, next_cursor, event_kind, event_data);
    -- Only a wake-up: consumers fetch authorized rows after their own cursor.
    PERFORM pg_notify('opossum_estimate_labor', '');
END;
$$;
