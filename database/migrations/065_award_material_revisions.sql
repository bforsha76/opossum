CREATE TABLE public.award_material_revisions(
 workspace_id uuid NOT NULL, estimate_id uuid NOT NULL,
 seq integer NOT NULL CHECK(seq>0), component text NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 sku text NOT NULL, line jsonb NOT NULL CHECK(line->>'category'='material'),
 actor uuid NOT NULL REFERENCES public.users(id),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(workspace_id,estimate_id,seq),
 FOREIGN KEY(workspace_id,estimate_id) REFERENCES public.estimate_awards(workspace_id,estimate_id) ON DELETE RESTRICT
);
CREATE TRIGGER award_material_history BEFORE UPDATE OR DELETE OR TRUNCATE
 ON public.award_material_revisions FOR EACH STATEMENT EXECUTE FUNCTION public.reject_estimate_revision_mutation();

-- Only operational readers use these appended lines. Original line positions never move.
CREATE VIEW public.award_work_revisions AS
SELECT h.workspace_id,h.estimate_record_id,h.revision,
 CASE WHEN extra.lines IS NULL THEN h.snapshot ELSE
 jsonb_set(h.snapshot,'{lines}',(h.snapshot->'lines') || extra.lines) ||
 CASE WHEN jsonb_typeof(h.snapshot#>'{production,owners}')='array'
 THEN jsonb_build_object('production',jsonb_set(h.snapshot->'production','{owners}',(h.snapshot#>'{production,owners}') || extra.owners))
 ELSE '{}'::jsonb END END AS snapshot
FROM public.estimate_awards a JOIN public.estimate_revisions h
 ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
LEFT JOIN LATERAL (
 SELECT jsonb_agg(r.line ORDER BY r.seq) AS lines,jsonb_agg(r.component ORDER BY r.seq) AS owners
 FROM public.award_material_revisions r WHERE (r.workspace_id,r.estimate_id)=(a.workspace_id,a.estimate_id)
) extra ON true;

-- // OPOSSUM post-award materials 065
