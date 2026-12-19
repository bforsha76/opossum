ALTER TABLE public.estimate_line_items
    ADD COLUMN labor_knowledge_basis jsonb,
    ADD CONSTRAINT estimate_line_knowledge_basis_shape CHECK (
        labor_knowledge_basis IS NULL OR (
            jsonb_typeof(labor_knowledge_basis)='object'
            AND category='labor' AND shop_process IS NOT DISTINCT FROM 'Sanding'
            AND work_unit IS NOT DISTINCT FROM 'sq ft' AND labor_profile_version IS NOT NULL
        )
    );
