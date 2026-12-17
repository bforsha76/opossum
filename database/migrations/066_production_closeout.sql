CREATE TABLE public.knowledge_production_closeouts(
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,
 closed_by uuid NOT NULL REFERENCES public.users(id),
 closed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 PRIMARY KEY(workspace_id,project_id),
 FOREIGN KEY(workspace_id,project_id) REFERENCES public.projects(workspace_id,record_id) ON DELETE RESTRICT
);
CREATE TRIGGER immutable_production_closeout BEFORE UPDATE OR DELETE OR TRUNCATE
ON public.knowledge_production_closeouts FOR EACH STATEMENT EXECUTE FUNCTION public.reject_estimate_revision_mutation();

-- // OPOSSUM production closeout 066
