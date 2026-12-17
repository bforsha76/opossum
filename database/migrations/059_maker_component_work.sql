-- This is separate from stock movements and from the accepted estimate.
CREATE TABLE public.maker_component_work (
 workspace_id uuid NOT NULL,
 project_id uuid NOT NULL,
 component_key text NOT NULL CHECK (length(component_key) BETWEEN 1 AND 160),
 revision integer NOT NULL CHECK (revision>0),
 plan jsonb NOT NULL CHECK (jsonb_typeof(plan)='object'),
 completed integer NOT NULL CHECK(completed>=0 AND completed<=jsonb_array_length(plan->'steps')),
 updated_by uuid NOT NULL REFERENCES public.users(id),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(workspace_id,project_id,component_key),
 FOREIGN KEY(workspace_id,project_id) REFERENCES public.projects(workspace_id,record_id) ON DELETE RESTRICT
);
