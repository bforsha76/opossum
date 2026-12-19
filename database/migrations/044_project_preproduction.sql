-- Existing jobs enter the office board as unassigned. New projects start in Planning.
ALTER TABLE public.projects
    ADD COLUMN preproduction_step text,
    ADD COLUMN preproduction_version integer NOT NULL DEFAULT 0,
    ADD COLUMN released_drawing_revision text,
    ADD CONSTRAINT projects_preproduction_step_valid CHECK (
        preproduction_step IN (
            'planning', 'prepare_submittal', 'in_house_review', 'submitted',
            'revisions', 'approved', 'drawing_released', 'materials'
        )
    ),
    ADD CONSTRAINT projects_preproduction_release_valid CHECK (
        CASE WHEN preproduction_step IN ('drawing_released', 'materials') THEN
            released_drawing_revision IS NOT NULL
            AND char_length(btrim(released_drawing_revision)) BETWEEN 1 AND 120
        ELSE released_drawing_revision IS NULL END
    );

ALTER TABLE public.projects ALTER COLUMN preproduction_step SET DEFAULT 'planning';
