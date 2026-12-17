-- Separate from the selling rate in estimate_labor_settings.
CREATE TABLE public.people_internal_labor_rates (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    version bigint GENERATED ALWAYS AS IDENTITY,
    hourly_rate_usd numeric(12,2) NOT NULL
        CHECK (hourly_rate_usd >= 0 AND hourly_rate_usd <> 'NaN'::numeric),
    effective_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    recorded_by uuid NOT NULL,
    PRIMARY KEY (workspace_id,version),
    FOREIGN KEY (workspace_id,recorded_by)
        REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT
);

CREATE INDEX people_internal_labor_rates_effective
    ON public.people_internal_labor_rates(workspace_id,effective_at DESC,version DESC);

CREATE FUNCTION public.guard_people_labor_rate_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.effective_at := clock_timestamp();
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Internal labor rates are effective on entry and cannot be changed or removed.'
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER people_labor_rate_timestamp
    BEFORE INSERT ON public.people_internal_labor_rates
    FOR EACH ROW EXECUTE FUNCTION public.guard_people_labor_rate_history();

CREATE TRIGGER people_labor_rate_immutable
    BEFORE UPDATE OR DELETE OR TRUNCATE ON public.people_internal_labor_rates
    FOR EACH STATEMENT EXECUTE FUNCTION public.guard_people_labor_rate_history();
