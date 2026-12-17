ALTER TABLE public.project_material_returns
    ADD COLUMN restock_reservation_id uuid,
    ADD CONSTRAINT project_material_returns_restock_fk FOREIGN KEY (workspace_id, restock_reservation_id)
        REFERENCES public.project_material_reservations(workspace_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT project_material_returns_restock_unique UNIQUE (workspace_id, restock_reservation_id);

CREATE OR REPLACE FUNCTION public.guard_project_material_return()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    original_quantity numeric;
    original_project uuid;
    original_item uuid;
    original_lot uuid;
    original_unit uuid;
    destination uuid;
    already_returned numeric;
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Use READ COMMITTED for material returns.' USING ERRCODE = '40001';
    END IF;
    SELECT i.quantity,r.project_id,b.item_id,b.lot_id,b.unit_id
    INTO original_quantity,original_project,original_item,original_lot,original_unit
    FROM public.project_material_issues i
    JOIN public.project_material_reservations r ON (r.workspace_id,r.id)=(i.workspace_id,i.reservation_id)
    JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(i.workspace_id,i.movement_id)
    JOIN public.inventory_stock_balances b ON (b.workspace_id,b.id)=(m.workspace_id,m.balance_id)
    WHERE i.workspace_id=NEW.workspace_id AND i.id=NEW.issue_id
    FOR UPDATE OF i;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The original project issue is unavailable.' USING ERRCODE = '23503';
    END IF;
    SELECT coalesce(sum(quantity),0) INTO already_returned
    FROM public.project_material_returns WHERE workspace_id=NEW.workspace_id AND issue_id=NEW.issue_id;
    IF already_returned + NEW.quantity > original_quantity THEN
        RAISE EXCEPTION 'The return exceeds the remaining issued quantity.' USING ERRCODE = 'P0043';
    END IF;
    SELECT b.location_id INTO destination
    FROM public.inventory_stock_movements m
    JOIN public.inventory_stock_balances b ON (b.workspace_id,b.id)=(m.workspace_id,m.balance_id)
    WHERE m.workspace_id=NEW.workspace_id AND m.id=NEW.movement_id
      AND m.kind='received' AND m.quantity_change=NEW.quantity AND m.purchase_unit_cost IS NULL
      AND b.item_id=original_item AND b.unit_id=original_unit AND b.lot_id IS NOT DISTINCT FROM original_lot;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return receipt must match the issued item, unit, and lot.' USING ERRCODE = '23514';
    END IF;
    IF NEW.restock_reservation_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.project_material_reservations hold
        WHERE (hold.workspace_id,hold.id)=(NEW.workspace_id,NEW.restock_reservation_id)
          AND (hold.project_id,hold.item_id,hold.location_id,hold.quantity)=(original_project,original_item,destination,NEW.quantity)
          AND hold.released_at IS NULL AND hold.issued_quantity=0
    ) THEN
        RAISE EXCEPTION 'Return reservation must match the original job and returned stock.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
