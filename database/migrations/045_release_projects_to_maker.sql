ALTER TABLE public.projects
    ADD COLUMN maker_stage text,
    ADD COLUMN maker_scope text,
    DROP CONSTRAINT projects_preproduction_step_valid,
    DROP CONSTRAINT projects_preproduction_release_valid,
    ADD CONSTRAINT projects_preproduction_step_valid CHECK (
        preproduction_step IN (
            'planning', 'prepare_submittal', 'in_house_review', 'submitted',
            'revisions', 'approved', 'drawing_released', 'materials', 'maker_released'
        )
    ),
    ADD CONSTRAINT projects_preproduction_release_valid CHECK (
        CASE WHEN preproduction_step IN ('drawing_released', 'materials', 'maker_released') THEN
            released_drawing_revision IS NOT NULL
            AND char_length(btrim(released_drawing_revision)) BETWEEN 1 AND 120
        ELSE released_drawing_revision IS NULL END
    ),
    ADD CONSTRAINT projects_maker_stage_valid CHECK (
        maker_stage IN (
            'milling', 'cutting', 'cnc', 'fabrication', 'welding',
            'assembly', 'sanding', 'finishing', 'staged', 'shipped_installed'
        )
    ),
    ADD CONSTRAINT projects_maker_scope_valid CHECK (
        (maker_stage IS NULL AND maker_scope IS NULL)
        OR (maker_stage IS NOT NULL AND maker_scope IS NOT NULL
            AND char_length(btrim(maker_scope)) BETWEEN 1 AND 500)
    ),
    ADD CONSTRAINT projects_maker_release_has_stage CHECK (
        preproduction_step IS DISTINCT FROM 'maker_released' OR maker_stage IS NOT NULL
    );
