ALTER TABLE public.project_material_reservations
    ADD COLUMN issued_quantity numeric(20,6) NOT NULL DEFAULT 0
      CHECK (issued_quantity >= 0 AND issued_quantity <= quantity AND issued_quantity <> 'NaN'::numeric);

CREATE TABLE public.project_material_issues (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    reservation_id uuid NOT NULL,
    movement_id uuid NOT NULL UNIQUE REFERENCES public.inventory_stock_movements(id) ON DELETE RESTRICT,
    quantity numeric(20,6) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'::numeric),
    issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, reservation_id)
        REFERENCES public.project_material_reservations(workspace_id, id) ON DELETE RESTRICT
);
CREATE INDEX project_material_issues_by_reservation ON public.project_material_issues(workspace_id, reservation_id);

CREATE OR REPLACE FUNCTION public.guard_inventory_reservation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    on_hand numeric;
    held numeric;
BEGIN
    IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
        RAISE EXCEPTION 'Release reservations to retain history.' USING ERRCODE = '55000';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.released_at IS NOT NULL OR OLD.issued_quantity = OLD.quantity
           OR (to_jsonb(NEW) - 'released_at' - 'released_by' - 'issued_quantity') IS DISTINCT FROM
              (to_jsonb(OLD) - 'released_at' - 'released_by' - 'issued_quantity')
           OR NOT (
               (NEW.released_at IS NOT NULL AND NEW.released_by IS NOT NULL AND NEW.issued_quantity = OLD.issued_quantity)
               OR (NEW.released_at IS NULL AND NEW.released_by IS NULL AND NEW.issued_quantity > OLD.issued_quantity)
           ) THEN
            RAISE EXCEPTION 'Only issue or release is allowed on an active reservation.' USING ERRCODE = '55000';
        END IF;
    ELSIF NEW.released_at IS NOT NULL OR NEW.issued_quantity <> 0 THEN
        RAISE EXCEPTION 'New reservations must be active and unissued.' USING ERRCODE = '55000';
    END IF;

    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Use READ COMMITTED for reservation and stock movements.' USING ERRCODE = '40001';
    END IF;
    PERFORM pg_advisory_xact_lock(public.inventory_reservation_stock_lock(NEW.workspace_id, NEW.item_id, NEW.location_id));

    IF TG_OP = 'INSERT' THEN
        SELECT coalesce(sum(quantity), 0) INTO on_hand
        FROM public.inventory_stock_balances
        WHERE (workspace_id,item_id,location_id) = (NEW.workspace_id,NEW.item_id,NEW.location_id);
        SELECT coalesce(sum(quantity - issued_quantity), 0) INTO held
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

CREATE OR REPLACE FUNCTION public.guard_reserved_inventory_stock()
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
        SELECT coalesce(sum(quantity - issued_quantity), 0) INTO held FROM public.project_material_reservations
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

CREATE OR REPLACE FUNCTION public.guard_active_reservation_lifecycle()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status AND NEW.lifecycle_status <> 'active'
       AND OLD.record_type IN ('project', 'item')
       AND EXISTS (SELECT 1 FROM public.project_material_reservations r
                   WHERE r.workspace_id = OLD.workspace_id AND r.released_at IS NULL AND r.issued_quantity < r.quantity
                     AND (r.project_id = OLD.id OR r.item_id = OLD.id)) THEN
        RAISE EXCEPTION 'Release active material reservations before archiving this record.' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.verify_project_material_issue()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    target_id uuid;
    expected numeric;
    posted numeric;
BEGIN
    IF TG_TABLE_NAME = 'project_material_issues' THEN
        target_id := NEW.reservation_id;
        IF NOT EXISTS (
            SELECT 1 FROM public.project_material_reservations r
            JOIN public.inventory_stock_movements m
              ON (m.workspace_id,m.item_id,m.location_id)=(r.workspace_id,r.item_id,r.location_id)
            WHERE r.workspace_id=NEW.workspace_id AND r.id=target_id AND m.id=NEW.movement_id
              AND m.kind='consumed' AND m.quantity_change=-NEW.quantity
        ) THEN
            RAISE EXCEPTION 'Issue must match a consumed stock movement.' USING ERRCODE = '23514';
        END IF;
    ELSE
        target_id := NEW.id;
    END IF;

    SELECT issued_quantity INTO expected
    FROM public.project_material_reservations WHERE workspace_id=NEW.workspace_id AND id=target_id;
    SELECT coalesce(sum(quantity), 0) INTO posted
    FROM public.project_material_issues WHERE workspace_id=NEW.workspace_id AND reservation_id=target_id;
    IF expected IS DISTINCT FROM posted THEN
        RAISE EXCEPTION 'Reserved and issued quantities must reconcile.' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER project_material_reservations_verify_issue
AFTER UPDATE ON public.project_material_reservations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.verify_project_material_issue();
CREATE CONSTRAINT TRIGGER project_material_issues_verify_movement
AFTER INSERT ON public.project_material_issues
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.verify_project_material_issue();

CREATE FUNCTION public.reject_project_material_issue_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Project material issues are immutable.' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER project_material_issues_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.project_material_issues
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_project_material_issue_mutation();

CREATE FUNCTION public.guard_project_material_issue_reversal()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.project_material_issues i
               WHERE i.workspace_id=NEW.workspace_id AND i.movement_id=NEW.original_movement_id) THEN
        RAISE EXCEPTION 'Project material issues require a project return to reconcile the job.'
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_stock_reversals_guard_project_issue
BEFORE INSERT ON public.inventory_stock_reversals
FOR EACH ROW EXECUTE FUNCTION public.guard_project_material_issue_reversal();
