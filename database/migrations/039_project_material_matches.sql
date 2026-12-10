-- Project-specific inventory links for individual lines of an awarded revision.
CREATE TABLE public.project_material_matches (
    workspace_id uuid NOT NULL,
    estimate_id uuid NOT NULL,
    line_key text NOT NULL CHECK (line_key ~ '^[1-9][0-9]*(\.[1-9][0-9]*)?$'),
    item_id uuid NOT NULL,
    matched_by uuid NOT NULL REFERENCES public.users(id),
    matched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, estimate_id, line_key),
    FOREIGN KEY (workspace_id, estimate_id)
        REFERENCES public.estimate_awards(workspace_id, estimate_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, item_id)
        REFERENCES public.inventory_items(workspace_id, record_id) ON DELETE RESTRICT
);
CREATE INDEX project_material_matches_by_item ON public.project_material_matches(workspace_id, item_id);
