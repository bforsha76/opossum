CREATE TABLE public.people_shifts (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    worker_id uuid NOT NULL,
    worker_name text NOT NULL CHECK (btrim(worker_name) <> ''),
    clocked_in_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    clocked_out_at timestamptz,
    clock_out_request_id uuid,
    reviewed_at timestamptz,
    reviewed_by uuid,
    PRIMARY KEY (workspace_id, id),
    UNIQUE (workspace_id, clock_out_request_id),
    FOREIGN KEY (workspace_id, worker_id)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, reviewed_by)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT,
    CHECK ((clocked_out_at IS NULL) = (clock_out_request_id IS NULL)),
    CHECK (clocked_out_at >= clocked_in_at),
    CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL)),
    CHECK (reviewed_at IS NULL OR (clocked_out_at IS NOT NULL AND reviewed_at >= clocked_out_at))
);

CREATE UNIQUE INDEX people_shifts_one_open_per_worker
    ON public.people_shifts(workspace_id, worker_id) WHERE clocked_out_at IS NULL;
CREATE INDEX people_shifts_day_review ON public.people_shifts(workspace_id, clocked_in_at DESC);

CREATE FUNCTION public.guard_people_shift_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
        RAISE EXCEPTION 'Shift history cannot be removed.' USING ERRCODE = '55000';
    END IF;
    IF ROW(NEW.workspace_id, NEW.id, NEW.worker_id, NEW.worker_name, NEW.clocked_in_at)
        IS DISTINCT FROM ROW(OLD.workspace_id, OLD.id, OLD.worker_id, OLD.worker_name, OLD.clocked_in_at)
        OR (OLD.clocked_out_at IS NOT NULL AND
            ROW(NEW.clocked_out_at, NEW.clock_out_request_id)
            IS DISTINCT FROM ROW(OLD.clocked_out_at, OLD.clock_out_request_id))
        OR (OLD.reviewed_at IS NOT NULL AND
            ROW(NEW.reviewed_at, NEW.reviewed_by) IS DISTINCT FROM ROW(OLD.reviewed_at, OLD.reviewed_by))
    THEN
        RAISE EXCEPTION 'Recorded punches and reviews cannot be overwritten.' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER people_shifts_history_guard
BEFORE UPDATE OR DELETE ON public.people_shifts
FOR EACH ROW EXECUTE FUNCTION public.guard_people_shift_history();

CREATE TRIGGER people_shifts_truncate_guard
BEFORE TRUNCATE ON public.people_shifts
FOR EACH STATEMENT EXECUTE FUNCTION public.guard_people_shift_history();
