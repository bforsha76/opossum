-- An award preserves the exact customer-accepted revision.
CREATE TABLE public.estimate_awards (
    workspace_id uuid NOT NULL,
    estimate_id uuid NOT NULL,
    revision bigint NOT NULL,
    project_id uuid NOT NULL,
    recorded_by uuid NOT NULL REFERENCES public.users(id),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, estimate_id),
    FOREIGN KEY (workspace_id, estimate_id, revision)
        REFERENCES public.estimate_revisions(workspace_id, estimate_record_id, revision)
        ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, project_id)
        REFERENCES public.projects(workspace_id, record_id)
        ON DELETE RESTRICT
);
CREATE INDEX estimate_awards_by_project ON public.estimate_awards(workspace_id, project_id);

CREATE FUNCTION public.reject_estimate_award_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Estimate awards are immutable.' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER estimate_awards_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.estimate_awards
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_estimate_award_mutation();
