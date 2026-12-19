ALTER TABLE public.people_shifts
    ADD COLUMN live_process_name text
        CHECK (live_process_name IS NULL OR char_length(btrim(live_process_name)) BETWEEN 1 AND 150),
    ADD CONSTRAINT people_live_process_requires_project
        CHECK (live_process_name IS NULL OR project_id IS NOT NULL);

CREATE FUNCTION public.guard_people_live_process()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF OLD.clocked_out_at IS NOT NULL OR NEW.clocked_out_at IS NOT NULL THEN
        RAISE EXCEPTION 'Only an open project punch can change its live process.' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER people_shifts_live_process_open_only
    BEFORE UPDATE OF live_process_name ON public.people_shifts
    FOR EACH ROW WHEN (NEW.live_process_name IS DISTINCT FROM OLD.live_process_name)
    EXECUTE FUNCTION public.guard_people_live_process();
