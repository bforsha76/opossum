CREATE TABLE public.knowledge_material_closeouts (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    id uuid NOT NULL,
    project_id uuid NOT NULL,
    project_reference text NOT NULL,
    project_name text NOT NULL,
    source_version text NOT NULL CHECK (source_version ~ '^[0-9a-f]{64}$'),
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
    input_snapshot jsonb NOT NULL CHECK (jsonb_typeof(input_snapshot)='object'),
    confirmed_by uuid NOT NULL,
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id,id),
    FOREIGN KEY (workspace_id,confirmed_by)
        REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT
);
CREATE INDEX knowledge_material_closeouts_by_project
    ON public.knowledge_material_closeouts (workspace_id,project_id,confirmed_at DESC,id);

CREATE FUNCTION public.guard_knowledge_material_closeout_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Confirmed material closeouts are immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER knowledge_material_closeouts_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.knowledge_material_closeouts
FOR EACH STATEMENT EXECUTE FUNCTION public.guard_knowledge_material_closeout_history();
