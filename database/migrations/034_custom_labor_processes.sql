ALTER TABLE public.estimate_labor_settings
  ADD COLUMN custom_processes jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(custom_processes) = 'array');

CREATE OR REPLACE VIEW public.estimate_labor_profiles AS
SELECT workspace_id, version, hourly_rate, minutes, custom_processes FROM public.estimate_labor_settings
UNION ALL SELECT NULL::uuid, 0::bigint, 50.00::numeric, '{"Rough milling": "3", "Solid-wood cutting": "2", "Sheet breakdown": "15", "CNC routing": "4", "Joinery and drilling": "6", "Edge banding": "2", "Sanding": "5", "Finishing": "4", "Glue-up and clamping": "20", "Assembly": "30", "Hardware installation": "5", "Setup and changeover": "15"}'::jsonb, '[]'::jsonb;
