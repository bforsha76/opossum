CREATE TABLE public.knowledge_job_closeouts (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    id uuid NOT NULL,
    project_id uuid NOT NULL,
    project_reference text NOT NULL,
    project_name text NOT NULL,
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
    input_snapshot jsonb NOT NULL CHECK (jsonb_typeof(input_snapshot)='object'),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','returned')),
    submitted_by uuid NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    reviewed_by uuid,
    reviewed_at timestamptz,
    review_note text NOT NULL DEFAULT '',
    PRIMARY KEY (workspace_id,id),
    FOREIGN KEY (workspace_id,submitted_by) REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id,reviewed_by) REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT,
    CHECK ((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_note='')
        OR (status IN ('approved','returned') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
    CHECK (status<>'returned' OR btrim(review_note)<>'')
);
CREATE UNIQUE INDEX knowledge_one_live_closeout_per_project ON public.knowledge_job_closeouts(workspace_id,project_id)
    WHERE status IN ('pending','approved');
CREATE INDEX knowledge_job_closeout_review_queue ON public.knowledge_job_closeouts(workspace_id,status,submitted_at DESC);

CREATE FUNCTION public.guard_knowledge_job_closeout_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP='UPDATE' THEN
        IF OLD.status='pending' AND NEW.status IN ('approved','returned')
          AND ROW(NEW.workspace_id,NEW.id,NEW.project_id,NEW.project_reference,NEW.project_name,
                  NEW.snapshot,NEW.input_snapshot,NEW.submitted_by,NEW.submitted_at)
              IS NOT DISTINCT FROM
              ROW(OLD.workspace_id,OLD.id,OLD.project_id,OLD.project_reference,OLD.project_name,
                  OLD.snapshot,OLD.input_snapshot,OLD.submitted_by,OLD.submitted_at)
        THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'Job closeout history is read-only after review.' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER knowledge_job_closeout_review_once
    BEFORE UPDATE OR DELETE ON public.knowledge_job_closeouts
    FOR EACH ROW EXECUTE FUNCTION public.guard_knowledge_job_closeout_history();
CREATE TRIGGER knowledge_job_closeout_no_truncate
    BEFORE TRUNCATE ON public.knowledge_job_closeouts
    FOR EACH STATEMENT EXECUTE FUNCTION public.guard_knowledge_job_closeout_history();
