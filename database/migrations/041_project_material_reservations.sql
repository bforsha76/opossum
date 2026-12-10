CREATE TABLE public.project_material_reservations (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    project_id uuid NOT NULL,
    item_id uuid NOT NULL,
    location_id uuid NOT NULL,
    quantity numeric(20,6) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'::numeric),
    reserved_by uuid NOT NULL REFERENCES public.users(id),
    reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    released_at timestamptz,
    released_by uuid REFERENCES public.users(id),
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, project_id) REFERENCES public.projects(workspace_id, record_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, item_id) REFERENCES public.inventory_items(workspace_id, record_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, location_id) REFERENCES public.inventory_locations(workspace_id, id) ON DELETE RESTRICT,
    CHECK ((released_at IS NULL) = (released_by IS NULL))
);
CREATE INDEX project_material_reservations_stock_idx
    ON public.project_material_reservations (workspace_id, item_id, location_id) WHERE released_at IS NULL;
CREATE INDEX project_material_reservations_project_idx
    ON public.project_material_reservations (workspace_id, project_id, item_id) WHERE released_at IS NULL;

CREATE FUNCTION public.inventory_reservation_stock_lock(w uuid, i uuid, l uuid)
RETURNS bigint LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
    SELECT hashtextextended('inventory-reservation:' || w::text || ':' || i::text || ':' || l::text, 0);
$$;

CREATE FUNCTION public.guard_inventory_reservation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    on_hand numeric;
    held numeric;
BEGIN
    IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
        RAISE EXCEPTION 'Release reservations to retain history.' USING ERRCODE = '55000';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR NEW.released_by IS NULL
           OR (to_jsonb(NEW) - 'released_at' - 'released_by') IS DISTINCT FROM
              (to_jsonb(OLD) - 'released_at' - 'released_by') THEN
            RAISE EXCEPTION 'Only release is allowed on an existing reservation.' USING ERRCODE = '55000';
        END IF;
    ELSIF NEW.released_at IS NOT NULL THEN
        RAISE EXCEPTION 'New reservations must be active.' USING ERRCODE = '55000';
    END IF;

    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Use READ COMMITTED for reservation and stock movements.' USING ERRCODE = '40001';
    END IF;
    PERFORM pg_advisory_xact_lock(public.inventory_reservation_stock_lock(NEW.workspace_id, NEW.item_id, NEW.location_id));

    IF TG_OP = 'INSERT' THEN
        SELECT coalesce(sum(quantity), 0) INTO on_hand
        FROM public.inventory_stock_balances
        WHERE (workspace_id,item_id,location_id) = (NEW.workspace_id,NEW.item_id,NEW.location_id);
        SELECT coalesce(sum(quantity), 0) INTO held
        FROM public.project_material_reservations
        WHERE (workspace_id,item_id,location_id) = (NEW.workspace_id,NEW.item_id,NEW.location_id)
          AND released_at IS NULL;
        IF NEW.quantity > on_hand - held THEN
            RAISE EXCEPTION 'Insufficient unreserved stock at this location.' USING ERRCODE = 'P0041';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER project_material_reservations_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.project_material_reservations
FOR EACH ROW EXECUTE FUNCTION public.guard_inventory_reservation();
CREATE TRIGGER project_material_reservations_no_truncate
BEFORE TRUNCATE ON public.project_material_reservations
FOR EACH STATEMENT EXECUTE FUNCTION public.guard_inventory_reservation();

CREATE FUNCTION public.guard_reserved_inventory_stock()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    remaining numeric;
    held numeric;
    reduction numeric;
BEGIN
    IF TG_OP = 'DELETE' THEN
        reduction := OLD.quantity;
    ELSIF (NEW.workspace_id,NEW.item_id,NEW.location_id) IS DISTINCT FROM (OLD.workspace_id,OLD.item_id,OLD.location_id) THEN
        reduction := OLD.quantity;
    ELSE
        reduction := OLD.quantity - NEW.quantity;
    END IF;
    IF reduction > 0 THEN
        IF current_setting('transaction_isolation') <> 'read committed'
           OR NOT pg_try_advisory_xact_lock(public.inventory_reservation_stock_lock(OLD.workspace_id, OLD.item_id, OLD.location_id)) THEN
            RAISE EXCEPTION 'Stock is being updated. Retry the stock movement.' USING ERRCODE = '40001';
        END IF;
        SELECT coalesce(sum(quantity), 0) INTO held FROM public.project_material_reservations
        WHERE (workspace_id,item_id,location_id) = (OLD.workspace_id,OLD.item_id,OLD.location_id)
          AND released_at IS NULL;
        IF held > 0 THEN
            SELECT coalesce(sum(quantity), 0) - reduction INTO remaining FROM public.inventory_stock_balances
            WHERE (workspace_id,item_id,location_id) = (OLD.workspace_id,OLD.item_id,OLD.location_id);
            IF remaining < held THEN
                RAISE EXCEPTION 'This movement would consume stock reserved for a project.' USING ERRCODE = 'P0041';
            END IF;
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER inventory_stock_balances_guard_reservations
BEFORE UPDATE OR DELETE ON public.inventory_stock_balances
FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_inventory_stock();

CREATE FUNCTION public.guard_active_reservation_lifecycle()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status AND NEW.lifecycle_status <> 'active'
       AND OLD.record_type IN ('project', 'item')
       AND EXISTS (SELECT 1 FROM public.project_material_reservations r
                   WHERE r.workspace_id = OLD.workspace_id AND r.released_at IS NULL
                     AND (r.project_id = OLD.id OR r.item_id = OLD.id)) THEN
        RAISE EXCEPTION 'Release active material reservations before archiving this record.' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER opossum_records_guard_active_reservations
BEFORE UPDATE OF lifecycle_status ON public.opossum_records
FOR EACH ROW EXECUTE FUNCTION public.guard_active_reservation_lifecycle();
