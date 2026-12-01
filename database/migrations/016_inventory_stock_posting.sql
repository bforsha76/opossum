-- OPOSSUM CORE | Migration 016 | Controlled inventory stock posting
-- Extends 015 without changing previously applied migrations.
-- Scope: received, consumed, adjustment. Transfers, reversals, item creation,
-- lifecycle transitions and runtime privilege separation are subsequent steps.
-- The development database owner is trusted; these guards are not a boundary
-- against an owner, a superuser, or a role granted direct access to the gate.

-- Deliberately refuse pre-existing stock or history instead of inventing
-- opening ledger entries or request identities. Lock both tables for this check
-- and the schema changes; the migration runner holds a transaction throughout.
LOCK TABLE public.inventory_stock_balances, public.inventory_stock_movements
    IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.inventory_stock_balances)
       OR EXISTS (SELECT 1 FROM public.inventory_stock_movements)
    THEN
        RAISE EXCEPTION 'Migration 016 requires empty stock balances and movements; reconcile existing stock first.';
    END IF;
END;
$$;
ALTER TABLE public.inventory_stock_movements
    ADD COLUMN request_id uuid NOT NULL,
    ADD CONSTRAINT inventory_movements_request_unique UNIQUE (workspace_id, request_id);

-- Transaction-scoped authorization for exactly one balance and movement.
CREATE TABLE public.inventory_post_authorizations (
    transaction_id xid8 NOT NULL,
    workspace_id uuid NOT NULL,
    balance_id uuid NOT NULL,
    movement_id uuid NOT NULL,
    PRIMARY KEY (transaction_id, workspace_id, balance_id),
    UNIQUE (transaction_id, movement_id)
);
REVOKE ALL ON TABLE public.inventory_post_authorizations FROM PUBLIC;

CREATE FUNCTION public.guard_inventory_stock_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
        RAISE EXCEPTION 'Direct inventory stock removal is prohibited.'
            USING ERRCODE = '55000';
    END IF;

    IF TG_TABLE_NAME = 'inventory_stock_balances' THEN
        IF TG_OP = 'UPDATE' THEN
            IF ROW(NEW.id, NEW.workspace_id, NEW.item_id, NEW.unit_id,
                   NEW.location_id, NEW.lot_id, NEW.created_at)
                IS DISTINCT FROM
               ROW(OLD.id, OLD.workspace_id, OLD.item_id, OLD.unit_id,
                   OLD.location_id, OLD.lot_id, OLD.created_at)
            THEN
                RAISE EXCEPTION 'Stock balance identity is immutable.'
                    USING ERRCODE = '55000';
            END IF;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM public.inventory_post_authorizations a
            WHERE a.transaction_id = pg_current_xact_id()
              AND a.workspace_id = NEW.workspace_id
              AND a.balance_id = NEW.id
        ) THEN
            RAISE EXCEPTION 'Use the controlled inventory stock posting function.'
                USING ERRCODE = '55000';
        END IF;
    ELSIF TG_TABLE_NAME = 'inventory_stock_movements' AND TG_OP = 'INSERT' THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.inventory_post_authorizations a
            WHERE a.transaction_id = pg_current_xact_id()
              AND a.workspace_id = NEW.workspace_id
              AND a.balance_id = NEW.balance_id
              AND a.movement_id = NEW.id
        ) THEN
            RAISE EXCEPTION 'Use the controlled inventory stock posting function.'
                USING ERRCODE = '55000';
        END IF;
    ELSE
        RAISE EXCEPTION 'Unexpected inventory stock guard invocation.'
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_inventory_stock_write() FROM PUBLIC;

CREATE TRIGGER inventory_balances_controlled_write
    BEFORE INSERT OR UPDATE OR DELETE ON public.inventory_stock_balances
    FOR EACH ROW EXECUTE FUNCTION public.guard_inventory_stock_write();
CREATE TRIGGER inventory_balances_no_truncate
    BEFORE TRUNCATE ON public.inventory_stock_balances
    FOR EACH STATEMENT EXECUTE FUNCTION public.guard_inventory_stock_write();
CREATE TRIGGER inventory_movements_controlled_insert
    BEFORE INSERT ON public.inventory_stock_movements
    FOR EACH ROW EXECUTE FUNCTION public.guard_inventory_stock_write();

-- Existing movement UPDATE/DELETE/TRUNCATE guards from 015 remain in effect.
-- A session ID is supplied only by the trusted server after cookie validation.
-- The database revalidates and locks the session, actor and membership.
-- Numeric arguments deliberately have no typmod: reject excess precision
-- before any assignment to numeric(20,6) can silently round it.
CREATE FUNCTION public.post_inventory_stock(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_item_id uuid,
    p_location_id uuid,
    p_lot_id uuid,
    p_kind text,
    p_amount numeric,
    p_reason text,
    p_supplier_name text DEFAULT '',
    p_purchase_reference text DEFAULT '',
    p_purchase_unit_cost numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
    v_session_expires timestamptz;
    v_role text;
    v_lifecycle text;
    v_item public.inventory_items%ROWTYPE;
    v_balance public.inventory_stock_balances%ROWTYPE;
    v_movement public.inventory_stock_movements%ROWTYPE;
    v_unit_code text;
    v_balance_id uuid;
    v_movement_id uuid;
    v_existing_balance boolean;
    v_before numeric;
    v_after numeric;
    v_reason text := btrim(p_reason);
    v_supplier text := btrim(coalesce(p_supplier_name, ''));
    v_reference text := btrim(coalesce(p_purchase_reference, ''));
    v_replayed boolean := false;
BEGIN
    IF p_workspace_id IS NULL OR p_actor_user_id IS NULL OR p_session_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
    END IF;

    SELECT s.expires_at INTO v_session_expires
    FROM public.user_sessions s
    WHERE s.id = p_session_id AND s.user_id = p_actor_user_id
      AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
    FOR SHARE OF s;
    IF NOT FOUND OR v_session_expires <= clock_timestamp() THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
    END IF;

    SELECT wm.role INTO v_role
    FROM public.workspace_members wm
    JOIN public.workspaces w ON w.id = wm.workspace_id
    JOIN public.users u ON u.id = wm.user_id
    WHERE wm.workspace_id = p_workspace_id AND wm.user_id = p_actor_user_id
      AND wm.status = 'active' AND w.status = 'active' AND u.status = 'active'
    FOR SHARE OF wm, w, u;
    IF NOT FOUND OR v_role NOT IN ('owner', 'admin', 'manager', 'member') THEN
        RAISE EXCEPTION 'Inventory stock posting is not authorized.' USING ERRCODE = '42501';
    END IF;

    IF p_request_id IS NULL OR p_item_id IS NULL OR p_location_id IS NULL
       OR p_kind IS NULL OR p_kind NOT IN ('received', 'consumed', 'adjustment')
       OR p_amount IS NULL OR NOT (p_amount >= 0 AND p_amount < 100000000000000::numeric)
       OR p_amount <> round(p_amount, 6)
       OR (p_kind <> 'adjustment' AND p_amount = 0)
       OR v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 1 AND 2000
       OR char_length(v_supplier) > 200 OR char_length(v_reference) > 200
       OR (p_kind <> 'received' AND
           (v_supplier <> '' OR v_reference <> '' OR p_purchase_unit_cost IS NOT NULL))
       OR (p_purchase_unit_cost IS NOT NULL AND
           (NOT (p_purchase_unit_cost >= 0 AND p_purchase_unit_cost < 100000000000000::numeric)
            OR p_purchase_unit_cost <> round(p_purchase_unit_cost, 6)))
    THEN
        RAISE EXCEPTION 'Invalid inventory stock posting input.' USING ERRCODE = '22023';
    END IF;
    IF p_kind = 'adjustment' AND v_role NOT IN ('owner', 'admin', 'manager') THEN
        RAISE EXCEPTION 'Stock adjustments require a manager, admin or owner.' USING ERRCODE = '42501';
    END IF;

    -- Serialize identical workspace/request IDs, even if the payload targets
    -- different items. Hash collisions only cause additional lock contention.
    PERFORM pg_advisory_xact_lock(hashtextextended(
        'opossum.inventory.request:' || p_workspace_id::text || ':' || p_request_id::text, 0));

    SELECT m.* INTO v_movement
    FROM public.inventory_stock_movements m
    WHERE m.workspace_id = p_workspace_id AND m.request_id = p_request_id;

    IF FOUND THEN
        -- The ledger stores the normalized request payload. Replay only the
        -- same actor and same operation, never another actor's request.
        SELECT b.* INTO STRICT v_balance
        FROM public.inventory_stock_balances b
        WHERE b.workspace_id = p_workspace_id AND b.id = v_movement.balance_id;
        IF v_movement.actor_user_id IS DISTINCT FROM p_actor_user_id
           OR v_movement.item_id IS DISTINCT FROM p_item_id
           OR v_movement.location_id IS DISTINCT FROM p_location_id
           OR v_balance.lot_id IS DISTINCT FROM p_lot_id
           OR v_movement.kind IS DISTINCT FROM p_kind
           OR (CASE p_kind WHEN 'received' THEN v_movement.quantity_change
                   WHEN 'consumed' THEN -v_movement.quantity_change
                   ELSE v_movement.quantity_after END) IS DISTINCT FROM p_amount
           OR v_movement.reason IS DISTINCT FROM v_reason
           OR v_movement.supplier_name IS DISTINCT FROM v_supplier
           OR v_movement.purchase_reference IS DISTINCT FROM v_reference
           OR v_movement.purchase_unit_cost IS DISTINCT FROM p_purchase_unit_cost
        THEN
            RAISE EXCEPTION 'Inventory request ID already used with different input.'
                USING ERRCODE = '23505';
        END IF;
        v_replayed := true;
    ELSE
        -- Serialize all postings for this item, including creation of balances.
        -- Future archive and item-edit services must take the same lock order.
        SELECT r.lifecycle_status INTO v_lifecycle
        FROM public.opossum_records r
        WHERE r.workspace_id = p_workspace_id AND r.id = p_item_id
          AND r.module_key = 'inventory' AND r.record_type = 'item'
        FOR UPDATE OF r;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory item not found.' USING ERRCODE = 'P0002';
        END IF;
        IF v_lifecycle <> 'active' THEN
            RAISE EXCEPTION 'Inventory item is not active.' USING ERRCODE = '55000';
        END IF;
        SELECT i.* INTO v_item
        FROM public.inventory_items i
        WHERE i.workspace_id = p_workspace_id AND i.record_id = p_item_id
        FOR UPDATE OF i;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory item not found.' USING ERRCODE = 'P0002';
        END IF;

        -- Lock configuration records against concurrent archival.
        SELECT u.code INTO v_unit_code
        FROM public.inventory_units u
        WHERE u.workspace_id = p_workspace_id AND u.id = v_item.unit_id
          AND u.archived_at IS NULL
        FOR SHARE OF u;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory unit is not active.' USING ERRCODE = '55000';
        END IF;
        PERFORM 1
        FROM public.inventory_locations l
        JOIN public.inventory_warehouses w
          ON w.workspace_id = l.workspace_id AND w.id = l.warehouse_id
        WHERE l.workspace_id = p_workspace_id AND l.id = p_location_id
          AND l.archived_at IS NULL AND w.archived_at IS NULL
        FOR SHARE OF l, w;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory location is unavailable.' USING ERRCODE = '55000';
        END IF;
        IF p_lot_id IS NOT NULL THEN
            PERFORM 1 FROM public.inventory_lots lot
            WHERE lot.workspace_id = p_workspace_id AND lot.item_id = p_item_id
              AND lot.id = p_lot_id AND lot.archived_at IS NULL
            FOR SHARE OF lot;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Inventory lot is unavailable.' USING ERRCODE = '55000';
            END IF;
        END IF;

        SELECT b.* INTO v_balance FROM public.inventory_stock_balances b
        WHERE b.workspace_id = p_workspace_id AND b.item_id = p_item_id
          AND b.location_id = p_location_id AND b.lot_id IS NOT DISTINCT FROM p_lot_id
        FOR UPDATE OF b;
        v_existing_balance := FOUND;
        v_balance_id := CASE WHEN v_existing_balance THEN v_balance.id ELSE gen_random_uuid() END;
        v_before := CASE WHEN v_existing_balance THEN v_balance.quantity ELSE 0::numeric END;
        v_after := CASE p_kind WHEN 'received' THEN v_before + p_amount
                         WHEN 'consumed' THEN v_before - p_amount ELSE p_amount END;
        IF v_after < 0 THEN
            RAISE EXCEPTION 'Insufficient inventory stock.' USING ERRCODE = '23514';
        END IF;
        IF v_after >= 100000000000000::numeric THEN
            RAISE EXCEPTION 'Inventory stock exceeds the supported range.' USING ERRCODE = '22003';
        END IF;

        v_movement_id := gen_random_uuid();
        INSERT INTO public.inventory_post_authorizations
            (transaction_id, workspace_id, balance_id, movement_id)
        VALUES (pg_current_xact_id(), p_workspace_id, v_balance_id, v_movement_id);

        IF v_existing_balance THEN
            UPDATE public.inventory_stock_balances
            SET quantity = v_after, updated_at = clock_timestamp()
            WHERE workspace_id = p_workspace_id AND id = v_balance_id;
        ELSE
            INSERT INTO public.inventory_stock_balances
                (id, workspace_id, item_id, unit_id, location_id, lot_id, quantity)
            VALUES (v_balance_id, p_workspace_id, p_item_id, v_item.unit_id,
                    p_location_id, p_lot_id, v_after);
        END IF;

        INSERT INTO public.inventory_stock_movements
            (id, workspace_id, request_id, balance_id, item_id, unit_id, location_id,
             item_name_snapshot, unit_code_snapshot, kind, quantity_before, quantity_after,
             reason, supplier_name, purchase_reference, purchase_unit_cost,
             purchase_currency_code, actor_user_id, created_at)
        VALUES (v_movement_id, p_workspace_id, p_request_id, v_balance_id, p_item_id,
                v_item.unit_id, p_location_id, v_item.name, v_unit_code, p_kind,
                v_before, v_after, v_reason, v_supplier, v_reference, p_purchase_unit_cost,
                CASE WHEN p_purchase_unit_cost IS NOT NULL THEN 'USD' END,
                p_actor_user_id, clock_timestamp())
        RETURNING * INTO v_movement;

        INSERT INTO public.opossum_audit_log
            (workspace_id, actor_user_id, record_id, module_key, action, previous_data, new_data)
        VALUES (p_workspace_id, p_actor_user_id, p_item_id, 'inventory',
                'inventory.stock.' || p_kind,
                jsonb_build_object('balance_id', v_balance_id, 'quantity', v_before::text),
                to_jsonb(v_movement) || jsonb_build_object('lot_id', p_lot_id));

        DELETE FROM public.inventory_post_authorizations
        WHERE transaction_id = pg_current_xact_id()
          AND workspace_id = p_workspace_id AND balance_id = v_balance_id
          AND movement_id = v_movement_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory posting authorization cleanup failed.' USING ERRCODE = '55000';
        END IF;
    END IF;

    -- A session may expire while waiting on a lock. Fail the entire statement
    -- (including balance, ledger, audit and gate changes) if it has expired.
    IF v_session_expires <= clock_timestamp() THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
    END IF;

    -- Quantities and costs are strings to retain exact decimal precision in JS.
    RETURN jsonb_build_object(
        'movementId', v_movement.id,
        'requestId', v_movement.request_id,
        'itemId', v_movement.item_id,
        'balanceId', v_movement.balance_id,
        'locationId', v_movement.location_id,
        'lotId', p_lot_id,
        'kind', v_movement.kind,
        'quantityBefore', v_movement.quantity_before::text,
        'quantityAfter', v_movement.quantity_after::text,
        'quantityChange', v_movement.quantity_change::text,
        'purchaseUnitCost', v_movement.purchase_unit_cost::text,
        'purchaseTotalCost', v_movement.purchase_total_cost::text,
        'replayed', v_replayed
    );
END;
$$;
REVOKE ALL ON FUNCTION public.post_inventory_stock(
    uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, numeric, text, text, text, numeric
) FROM PUBLIC;
