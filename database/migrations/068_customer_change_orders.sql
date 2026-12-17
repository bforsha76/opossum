CREATE TABLE public.customer_change_events(
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, num integer NOT NULL CHECK(num>0),
 seq integer NOT NULL CHECK(seq>0), state text NOT NULL CHECK(state IN ('draft','submitted','approved','declined','cancelled','implemented')),
 scope text NOT NULL CHECK(length(btrim(scope)) BETWEEN 1 AND 1500),
 materials numeric(14,2) NOT NULL, labor numeric(14,2) NOT NULL, hours numeric(10,2) NOT NULL,
 other_cost numeric(14,2) NOT NULL, markup numeric(6,2) NOT NULL CHECK(markup BETWEEN 0 AND 1000),
 price numeric(14,2) NOT NULL, note text NOT NULL, actor uuid NOT NULL REFERENCES public.users(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(workspace_id,project_id,num,seq),
 FOREIGN KEY(workspace_id,project_id) REFERENCES public.projects(workspace_id,record_id) ON DELETE RESTRICT,
 CHECK(price=round((materials+labor+other_cost)*(1+markup/100),2)),
 CHECK(state NOT IN ('approved','implemented') OR length(btrim(note))>=3)
);
CREATE TRIGGER customer_change_history BEFORE UPDATE OR DELETE OR TRUNCATE ON public.customer_change_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.reject_estimate_revision_mutation();
CREATE VIEW public.customer_change_current AS SELECT DISTINCT ON(workspace_id,project_id,num) *
 FROM public.customer_change_events ORDER BY workspace_id,project_id,num,seq DESC;
