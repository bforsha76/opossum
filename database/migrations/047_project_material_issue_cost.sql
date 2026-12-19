-- Existing material issues keep an unknown cost. The issue ledger is append-only.
ALTER TABLE public.project_material_issues
    ADD COLUMN issue_unit_cost_usd numeric(20,6)
    CHECK (issue_unit_cost_usd >= 0 AND issue_unit_cost_usd <> 'NaN'::numeric);
