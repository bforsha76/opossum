-- Punches before this migration have no project assignment and remain intact.
ALTER TABLE public.people_shifts
    ADD COLUMN project_id uuid,
    ADD COLUMN project_reference text,
    ADD COLUMN project_name text,
    ADD CONSTRAINT people_shifts_project_snapshot_valid CHECK (
        (project_id IS NULL AND project_reference IS NULL AND project_name IS NULL)
        OR (project_id IS NOT NULL AND project_reference IS NOT NULL AND project_name IS NOT NULL)
    );

CREATE INDEX people_shifts_project_history ON public.people_shifts(workspace_id,project_id,clocked_in_at)
    WHERE project_id IS NOT NULL;

CREATE FUNCTION public.guard_people_punch_project()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'The project on a recorded punch cannot be changed.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER people_shifts_project_immutable
    BEFORE UPDATE OF project_id, project_reference, project_name ON public.people_shifts
    FOR EACH ROW WHEN (
        ROW(OLD.project_id, OLD.project_reference, OLD.project_name)
        IS DISTINCT FROM ROW(NEW.project_id, NEW.project_reference, NEW.project_name)
    ) EXECUTE FUNCTION public.guard_people_punch_project();

CREATE TABLE public.people_project_process_time (
    workspace_id uuid NOT NULL,
    shift_id uuid NOT NULL,
    process_name text NOT NULL CHECK (char_length(btrim(process_name)) BETWEEN 1 AND 150),
    seconds bigint NOT NULL CHECK (seconds > 0),
    PRIMARY KEY (workspace_id, shift_id, process_name),
    FOREIGN KEY (workspace_id, shift_id) REFERENCES public.people_shifts(workspace_id,id) ON DELETE RESTRICT
);

CREATE FUNCTION public.reject_people_process_time_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Reviewed process time is immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER people_project_process_time_immutable
    BEFORE UPDATE OR DELETE OR TRUNCATE ON public.people_project_process_time
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_people_process_time_mutation();

CREATE FUNCTION public.guard_people_process_time_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    PERFORM 1 FROM public.people_shifts
     WHERE (workspace_id,id)=(NEW.workspace_id,NEW.shift_id)
       AND project_id IS NOT NULL AND clocked_out_at IS NOT NULL AND reviewed_at IS NULL
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Process time requires a closed project punch awaiting review.' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER people_process_time_closed_punch
    BEFORE INSERT ON public.people_project_process_time
    FOR EACH ROW EXECUTE FUNCTION public.guard_people_process_time_insert();
