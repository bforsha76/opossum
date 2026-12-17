ALTER TABLE public.purchase_orders
    ADD COLUMN project_id uuid,
    ADD CONSTRAINT purchase_orders_project_fk
        FOREIGN KEY (workspace_id, project_id)
        REFERENCES public.projects(workspace_id, record_id) ON DELETE RESTRICT;

ALTER TABLE public.purchase_order_receipts
    ADD COLUMN project_reservation_id uuid,
    ADD CONSTRAINT purchase_order_receipts_reservation_fk
        FOREIGN KEY (workspace_id, project_reservation_id)
        REFERENCES public.project_material_reservations(workspace_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT purchase_order_receipts_reservation_unique
        UNIQUE (workspace_id, project_reservation_id);
