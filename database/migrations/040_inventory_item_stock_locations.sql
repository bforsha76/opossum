-- The preferred stock location is item metadata, independent of any stock movement.
CREATE TABLE public.inventory_item_stock_locations (
    workspace_id uuid NOT NULL,
    item_id uuid NOT NULL,
    location_id uuid NOT NULL,
    assigned_by uuid NOT NULL REFERENCES public.users(id),
    assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, item_id),
    FOREIGN KEY (workspace_id, item_id)
        REFERENCES public.inventory_items(workspace_id, record_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, location_id)
        REFERENCES public.inventory_locations(workspace_id, id) ON DELETE RESTRICT
);
CREATE INDEX inventory_item_stock_locations_by_location
    ON public.inventory_item_stock_locations(workspace_id, location_id);
