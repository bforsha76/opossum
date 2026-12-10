-- Seed a blank Project Value from an unambiguous, authorized award.
CREATE FUNCTION public.set_initial_award_project_value()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    accepted_price numeric;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.workspace_members m
        WHERE m.workspace_id = NEW.workspace_id AND m.user_id = NEW.recorded_by
          AND m.status = 'active' AND m.role IN ('owner', 'admin')
    ) THEN
        RETURN NEW;
    END IF;

    SELECT (r.snapshot->>'estimatedPrice')::numeric INTO accepted_price
    FROM public.estimate_revisions r
    WHERE (r.workspace_id, r.estimate_record_id, r.revision) =
          (NEW.workspace_id, NEW.estimate_id, NEW.revision);

    -- The project value field accepts twelve whole-number digits.
    IF accepted_price IS NULL OR accepted_price < 0 OR accepted_price >= 1000000000000
       OR accepted_price <> round(accepted_price, 2) THEN
        RETURN NEW;
    END IF;

    UPDATE public.projects p
    SET project_value = accepted_price, updated_at = clock_timestamp()
    WHERE (p.workspace_id, p.record_id) = (NEW.workspace_id, NEW.project_id)
      AND p.project_value IS NULL
      AND EXISTS (
          SELECT 1 FROM public.opossum_records r
          WHERE (r.workspace_id, r.id) = (p.workspace_id, p.record_id)
            AND r.lifecycle_status = 'active'
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.estimate_awards a
          WHERE (a.workspace_id, a.project_id) = (NEW.workspace_id, NEW.project_id)
      );

    IF FOUND THEN
        INSERT INTO public.opossum_audit_log (workspace_id, actor_user_id, record_id, module_key, action, new_data)
        VALUES (NEW.workspace_id, NEW.recorded_by, NEW.project_id, 'projects', 'project.value_set_from_award',
                jsonb_build_object('estimateId', NEW.estimate_id, 'revision', NEW.revision::text, 'projectValue', accepted_price));
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER estimate_awards_set_project_value
BEFORE INSERT ON public.estimate_awards
FOR EACH ROW EXECUTE FUNCTION public.set_initial_award_project_value();

-- Reconcile existing active projects with exactly one accepted revision.
WITH sole_awards AS (
    SELECT workspace_id, project_id
    FROM public.estimate_awards
    GROUP BY workspace_id, project_id
    HAVING count(*) = 1
), eligible AS (
    SELECT a.*, (r.snapshot->>'estimatedPrice')::numeric AS price
    FROM sole_awards s
    JOIN public.estimate_awards a USING (workspace_id, project_id)
    JOIN public.estimate_revisions r ON (r.workspace_id, r.estimate_record_id, r.revision) =
                                       (a.workspace_id, a.estimate_id, a.revision)
    JOIN public.workspace_members m ON (m.workspace_id, m.user_id) = (a.workspace_id, a.recorded_by)
    WHERE m.status = 'active' AND m.role IN ('owner', 'admin')
), changed AS (
    UPDATE public.projects p
    SET project_value = a.price, updated_at = clock_timestamp()
    FROM eligible a, public.opossum_records r
    WHERE (p.workspace_id, p.record_id) = (a.workspace_id, a.project_id)
      AND (r.workspace_id, r.id) = (p.workspace_id, p.record_id)
      AND r.lifecycle_status = 'active'
      AND p.project_value IS NULL
      AND a.price >= 0 AND a.price < 1000000000000 AND a.price = round(a.price, 2)
    RETURNING p.workspace_id, p.record_id, p.project_value, a.recorded_by, a.estimate_id, a.revision
)
INSERT INTO public.opossum_audit_log (workspace_id, actor_user_id, record_id, module_key, action, new_data)
SELECT workspace_id, recorded_by, record_id, 'projects', 'project.value_set_from_award',
       jsonb_build_object('estimateId', estimate_id, 'revision', revision::text, 'projectValue', project_value, 'backfill', true)
FROM changed;
