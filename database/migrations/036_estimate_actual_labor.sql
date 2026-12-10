CREATE TABLE public.estimate_labor_time (
    id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    estimate_id uuid NOT NULL,
    revision bigint NOT NULL,
    process_key text NOT NULL,
    worker_id uuid NOT NULL REFERENCES public.users(id),
    method text NOT NULL CHECK (method IN ('manual','timer')),
    work_date date NOT NULL,
    started_at timestamptz,
    ended_at timestamptz,
    seconds bigint CHECK (seconds > 0),
    process_snapshot jsonb NOT NULL,
    FOREIGN KEY (workspace_id, estimate_id, revision)
        REFERENCES public.estimate_revisions(workspace_id, estimate_record_id, revision),
    CHECK ((method = 'manual' AND started_at IS NULL AND ended_at IS NULL AND seconds IS NOT NULL)
        OR (method = 'timer' AND started_at IS NOT NULL AND
            ((ended_at IS NULL AND seconds IS NULL) OR
             (ended_at >= started_at AND ended_at IS NOT NULL AND seconds IS NOT NULL))))
);
CREATE UNIQUE INDEX estimate_labor_one_running_timer ON public.estimate_labor_time(workspace_id,worker_id)
    WHERE method = 'timer' AND ended_at IS NULL;
CREATE INDEX estimate_labor_time_by_revision ON public.estimate_labor_time(workspace_id,estimate_id,revision,process_key);

ALTER TABLE public.estimate_labor_events DROP CONSTRAINT estimate_labor_events_kind_check;
ALTER TABLE public.estimate_labor_events ADD CHECK
    (kind IN ('draft.measured','estimate.saved','settings.changed','actual.logged'));
