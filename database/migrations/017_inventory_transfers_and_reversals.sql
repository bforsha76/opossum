-- OPOSSUM CORE
-- Migration 017: Inventory Transfers and Reversals
--
-- Extends migrations 015 and 016.
-- Preserves existing stock balances and immutable history.
-- All changes execute within the migration runner transaction.

-- ============================================================
-- SECTION 1: EXTEND STOCK MOVEMENT CLASSIFICATIONS
-- ============================================================

ALTER TABLE public.inventory_stock_movements
    DROP CONSTRAINT inventory_stock_movements_kind_check,
    DROP CONSTRAINT inventory_stock_movements_check,

    ADD CONSTRAINT inventory_stock_movements_kind_check
    CHECK (
        kind IN (
            'received',
            'consumed',
            'adjustment',
            'transfer_out',
            'transfer_in',
            'reversal_out',
            'reversal_in'
        )
    ),

    ADD CONSTRAINT inventory_stock_movements_direction_check
    CHECK (
        (
            kind IN (
                'received',
                'transfer_in',
                'reversal_in'
            )
            AND quantity_after > quantity_before
        )
        OR
        (
            kind IN (
                'consumed',
                'transfer_out',
                'reversal_out'
            )
            AND quantity_after < quantity_before
        )
        OR kind = 'adjustment'
    );

-- Workspace-scoped movement identity for transfer
-- and reversal relationship constraints.

ALTER TABLE public.inventory_stock_movements
    ADD CONSTRAINT inventory_movements_workspace_identity_unique
    UNIQUE (workspace_id, id);
    -- ============================================================
-- SECTION 2: INVENTORY STOCK TRANSFER RECORDS
-- ============================================================

CREATE TABLE public.inventory_stock_transfers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id uuid NOT NULL,
    request_id uuid NOT NULL,

    item_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    lot_id uuid,

    source_location_id uuid NOT NULL,
    destination_location_id uuid NOT NULL,

    quantity numeric(20,6) NOT NULL
        CHECK (
            quantity > 0
            AND quantity <> 'NaN'::numeric
        ),

    outgoing_movement_id uuid NOT NULL,
    incoming_movement_id uuid NOT NULL,

    reason text NOT NULL
        CHECK (
            char_length(btrim(reason))
            BETWEEN 1 AND 2000
        ),

    actor_user_id uuid NOT NULL,

    created_at timestamptz NOT NULL DEFAULT now(),

    UNIQUE (workspace_id, id),
    UNIQUE (workspace_id, request_id),
    UNIQUE (workspace_id, outgoing_movement_id),
    UNIQUE (workspace_id, incoming_movement_id),

    CHECK (
        source_location_id <> destination_location_id
    ),

    CHECK (
        outgoing_movement_id <> incoming_movement_id
    ),

    FOREIGN KEY (workspace_id, item_id, unit_id)
        REFERENCES public.inventory_items(
            workspace_id, record_id, unit_id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, item_id, lot_id)
        REFERENCES public.inventory_lots(
            workspace_id, item_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, source_location_id)
        REFERENCES public.inventory_locations(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, destination_location_id)
        REFERENCES public.inventory_locations(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, outgoing_movement_id)
        REFERENCES public.inventory_stock_movements(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, incoming_movement_id)
        REFERENCES public.inventory_stock_movements(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, actor_user_id)
        REFERENCES public.workspace_members(
            workspace_id, user_id
        )
        ON DELETE RESTRICT
);

CREATE INDEX inventory_transfers_item_idx
    ON public.inventory_stock_transfers(
        workspace_id, item_id, created_at DESC
    );

CREATE INDEX inventory_transfers_source_idx
    ON public.inventory_stock_transfers(
        workspace_id, source_location_id
    );

CREATE INDEX inventory_transfers_destination_idx
    ON public.inventory_stock_transfers(
        workspace_id, destination_location_id
    );

CREATE TRIGGER inventory_transfers_immutable
    BEFORE UPDATE OR DELETE
    ON public.inventory_stock_transfers
    FOR EACH ROW
    EXECUTE FUNCTION
        public.reject_inventory_history_mutation();

CREATE TRIGGER inventory_transfers_no_truncate
    BEFORE TRUNCATE
    ON public.inventory_stock_transfers
    FOR EACH STATEMENT
    EXECUTE FUNCTION
        public.reject_inventory_history_mutation();
        -- ============================================================
-- SECTION 3: INVENTORY STOCK REVERSAL RECORDS
-- ============================================================

CREATE TABLE public.inventory_stock_reversals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id uuid NOT NULL,
    request_id uuid NOT NULL,

    original_movement_id uuid,
    original_transfer_id uuid,

    reversal_movement_id uuid,
    reversal_outgoing_movement_id uuid,
    reversal_incoming_movement_id uuid,

    reason text NOT NULL
        CHECK (
            char_length(btrim(reason))
            BETWEEN 1 AND 2000
        ),

    actor_user_id uuid NOT NULL,

    created_at timestamptz NOT NULL DEFAULT now(),

    UNIQUE (workspace_id, id),
    UNIQUE (workspace_id, request_id),
    UNIQUE (workspace_id, original_movement_id),
    UNIQUE (workspace_id, original_transfer_id),
    UNIQUE (workspace_id, reversal_movement_id),
    UNIQUE (workspace_id, reversal_outgoing_movement_id),
    UNIQUE (workspace_id, reversal_incoming_movement_id),

    -- A reversal targets either one ordinary movement
    -- or one complete transfer, never both.

    CONSTRAINT inventory_reversal_structure_check
        CHECK (
            (
                original_movement_id IS NOT NULL
                AND original_transfer_id IS NULL
                AND reversal_movement_id IS NOT NULL
                AND reversal_outgoing_movement_id IS NULL
                AND reversal_incoming_movement_id IS NULL
                AND original_movement_id <> reversal_movement_id
            )
            OR
            (
                original_movement_id IS NULL
                AND original_transfer_id IS NOT NULL
                AND reversal_movement_id IS NULL
                AND reversal_outgoing_movement_id IS NOT NULL
                AND reversal_incoming_movement_id IS NOT NULL
                AND reversal_outgoing_movement_id
                    <> reversal_incoming_movement_id
            )
        ),

    FOREIGN KEY (workspace_id, original_movement_id)
        REFERENCES public.inventory_stock_movements(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, original_transfer_id)
        REFERENCES public.inventory_stock_transfers(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, reversal_movement_id)
        REFERENCES public.inventory_stock_movements(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, reversal_outgoing_movement_id)
        REFERENCES public.inventory_stock_movements(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, reversal_incoming_movement_id)
        REFERENCES public.inventory_stock_movements(
            workspace_id, id
        )
        ON DELETE RESTRICT,

    FOREIGN KEY (workspace_id, actor_user_id)
        REFERENCES public.workspace_members(
            workspace_id, user_id
        )
        ON DELETE RESTRICT
);

CREATE INDEX inventory_reversals_created_idx
    ON public.inventory_stock_reversals(
        workspace_id, created_at DESC
    );

CREATE INDEX inventory_reversals_actor_idx
    ON public.inventory_stock_reversals(
        workspace_id, actor_user_id
    );

CREATE TRIGGER inventory_reversals_immutable
    BEFORE UPDATE OR DELETE
    ON public.inventory_stock_reversals
    FOR EACH ROW
    EXECUTE FUNCTION
        public.reject_inventory_history_mutation();

CREATE TRIGGER inventory_reversals_no_truncate
    BEFORE TRUNCATE
    ON public.inventory_stock_reversals
    FOR EACH STATEMENT
    EXECUTE FUNCTION
        public.reject_inventory_history_mutation();
        -- ============================================================
-- SECTION 4: TRANSACTION AUTHORIZATION AND SHARED SAFEGUARDS
-- ============================================================

CREATE TABLE public.inventory_operation_authorizations (
    transaction_id xid8 NOT NULL,
    workspace_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    operation_kind text NOT NULL
        CHECK (
            operation_kind IN ('transfer', 'reversal')
        ),

    PRIMARY KEY (
        transaction_id,
        workspace_id,
        operation_id
    )
);

REVOKE ALL
    ON TABLE public.inventory_operation_authorizations
    FROM PUBLIC;


CREATE FUNCTION public.guard_inventory_operation_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    v_operation_kind text;
BEGIN
    IF TG_TABLE_NAME = 'inventory_stock_transfers' THEN
        v_operation_kind := 'transfer';

    ELSIF TG_TABLE_NAME = 'inventory_stock_reversals' THEN
        v_operation_kind := 'reversal';

    ELSE
        RAISE EXCEPTION
            'Unexpected inventory operation guard invocation.'
            USING ERRCODE = '55000';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_operation_authorizations a
        WHERE a.transaction_id = pg_current_xact_id()
          AND a.workspace_id = NEW.workspace_id
          AND a.operation_id = NEW.id
          AND a.operation_kind = v_operation_kind
    ) THEN
        RAISE EXCEPTION
            'Use the controlled inventory operation function.'
            USING ERRCODE = '55000';
    END IF;

    RETURN NEW;
END;
$$;


REVOKE ALL
    ON FUNCTION public.guard_inventory_operation_insert()
    FROM PUBLIC;


CREATE TRIGGER inventory_transfers_controlled_insert
    BEFORE INSERT
    ON public.inventory_stock_transfers
    FOR EACH ROW
    EXECUTE FUNCTION
        public.guard_inventory_operation_insert();


CREATE TRIGGER inventory_reversals_controlled_insert
    BEFORE INSERT
    ON public.inventory_stock_reversals
    FOR EACH ROW
    EXECUTE FUNCTION
        public.guard_inventory_operation_insert();
        -- ============================================================
-- SECTION 5: SHARED TRANSACTION AUTHENTICATION
-- ============================================================

CREATE FUNCTION public.authorize_inventory_operation(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_operation_kind text
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
    v_session_expires timestamptz;
    v_role text;
BEGIN
    -- Validate operation classification.

    IF p_operation_kind IS NULL
       OR p_operation_kind NOT IN ('transfer', 'reversal')
    THEN
        RAISE EXCEPTION
            'Invalid inventory operation.'
            USING ERRCODE = '22023';
    END IF;

    -- Require an authenticated actor and workspace.

    IF p_workspace_id IS NULL
       OR p_actor_user_id IS NULL
       OR p_session_id IS NULL
    THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;

    -- Validate and lock the active session.

    SELECT s.expires_at
    INTO v_session_expires
    FROM public.user_sessions s
    WHERE s.id = p_session_id
      AND s.user_id = p_actor_user_id
      AND s.revoked_at IS NULL
      AND s.expires_at > clock_timestamp()
    FOR SHARE OF s;

    IF NOT FOUND
       OR v_session_expires <= clock_timestamp()
    THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;

    -- Validate and lock workspace membership,
    -- workspace status and user status.

    SELECT wm.role
    INTO v_role
    FROM public.workspace_members wm

    JOIN public.workspaces w
        ON w.id = wm.workspace_id

    JOIN public.users u
        ON u.id = wm.user_id

    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = p_actor_user_id
      AND wm.status = 'active'
      AND w.status = 'active'
      AND u.status = 'active'

    FOR SHARE OF wm, w, u;

    IF NOT FOUND
       OR v_role NOT IN (
           'owner',
           'admin',
           'manager',
           'member'
       )
    THEN
        RAISE EXCEPTION
            'Inventory operation is not authorized.'
            USING ERRCODE = '42501';
    END IF;

    -- Reversals require elevated authorization.

    IF p_operation_kind = 'reversal'
       AND v_role NOT IN (
           'owner',
           'admin',
           'manager'
       )
    THEN
        RAISE EXCEPTION
            'Inventory reversals require a manager, admin or owner.'
            USING ERRCODE = '42501';
    END IF;

    -- Recheck expiration after acquiring locks.

    IF v_session_expires <= clock_timestamp()
    THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;

    RETURN v_session_expires;
END;
$$;


REVOKE ALL ON FUNCTION
    public.authorize_inventory_operation(
        uuid,
        uuid,
        uuid,
        text
    )
FROM PUBLIC;
-- ============================================================
-- SECTION 6: SHARED STOCK MOVEMENT PROCESSING ENGINE
-- ============================================================

CREATE FUNCTION public.apply_inventory_operation_movement(
    p_workspace_id uuid,
    p_operation_id uuid,
    p_operation_kind text,
    p_actor_user_id uuid,
    p_item_id uuid,
    p_location_id uuid,
    p_lot_id uuid,
    p_movement_kind text,
    p_amount numeric,
    p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
    v_item public.inventory_items%ROWTYPE;
    v_balance public.inventory_stock_balances%ROWTYPE;

    v_lifecycle text;
    v_unit_code text;

    v_balance_id uuid;
    v_movement_id uuid := gen_random_uuid();

    v_existing_balance boolean;
    v_before numeric;
    v_after numeric;
BEGIN

    -- Require an authorized parent operation.

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_operation_authorizations a
        WHERE a.transaction_id = pg_current_xact_id()
          AND a.workspace_id = p_workspace_id
          AND a.operation_id = p_operation_id
          AND a.operation_kind = p_operation_kind
    ) THEN
        RAISE EXCEPTION
            'Inventory operation authorization required.'
            USING ERRCODE = '55000';
    END IF;

    -- Validate movement classification and quantity.

    IF p_movement_kind IS NULL
       OR p_operation_kind IS NULL
       OR NOT (
           (
               p_operation_kind = 'transfer'
               AND p_movement_kind IN (
                   'transfer_out',
                   'transfer_in'
               )
           )
           OR
           (
               p_operation_kind = 'reversal'
               AND p_movement_kind IN (
                   'reversal_out',
                   'reversal_in'
               )
           )
       )
       OR p_amount IS NULL
       OR NOT (
           p_amount > 0
           AND p_amount < 100000000000000::numeric
       )
       OR p_amount <> round(p_amount, 6)
       OR p_reason IS NULL
       OR char_length(btrim(p_reason))
           NOT BETWEEN 1 AND 2000
    THEN
        RAISE EXCEPTION
            'Invalid inventory operation movement.'
            USING ERRCODE = '22023';
    END IF;

    -- Lock the central item record using the same
    -- locking order established by Migration 016.

    SELECT r.lifecycle_status
    INTO v_lifecycle
    FROM public.opossum_records r
    WHERE r.workspace_id = p_workspace_id
      AND r.id = p_item_id
      AND r.module_key = 'inventory'
      AND r.record_type = 'item'
    FOR UPDATE OF r;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Inventory item not found.'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_lifecycle <> 'active' THEN
        RAISE EXCEPTION
            'Inventory item is not active.'
            USING ERRCODE = '55000';
    END IF;

    -- Lock the Inventory item.

    SELECT i.*
    INTO v_item
    FROM public.inventory_items i
    WHERE i.workspace_id = p_workspace_id
      AND i.record_id = p_item_id
    FOR UPDATE OF i;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Inventory item not found.'
            USING ERRCODE = 'P0002';
    END IF;

    -- Validate and lock the measurement unit.

    SELECT u.code
    INTO v_unit_code
    FROM public.inventory_units u
    WHERE u.workspace_id = p_workspace_id
      AND u.id = v_item.unit_id
      AND u.archived_at IS NULL
    FOR SHARE OF u;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Inventory unit is not active.'
            USING ERRCODE = '55000';
    END IF;

    -- Validate and lock the location and warehouse.

    PERFORM 1
    FROM public.inventory_locations l

    JOIN public.inventory_warehouses w
        ON w.workspace_id = l.workspace_id
       AND w.id = l.warehouse_id

    WHERE l.workspace_id = p_workspace_id
      AND l.id = p_location_id
      AND l.archived_at IS NULL
      AND w.archived_at IS NULL

    FOR SHARE OF l, w;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Inventory location is unavailable.'
            USING ERRCODE = '55000';
    END IF;

    -- Validate and preserve lot identity.

    IF p_lot_id IS NOT NULL THEN

        PERFORM 1
        FROM public.inventory_lots lot
        WHERE lot.workspace_id = p_workspace_id
          AND lot.item_id = p_item_id
          AND lot.id = p_lot_id
          AND lot.archived_at IS NULL
        FOR SHARE OF lot;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Inventory lot is unavailable.'
                USING ERRCODE = '55000';
        END IF;

    END IF;

    -- Find and lock the current stock balance.

    SELECT b.*
    INTO v_balance
    FROM public.inventory_stock_balances b
    WHERE b.workspace_id = p_workspace_id
      AND b.item_id = p_item_id
      AND b.location_id = p_location_id
      AND b.lot_id IS NOT DISTINCT FROM p_lot_id
    FOR UPDATE OF b;

    v_existing_balance := FOUND;

    IF v_existing_balance THEN
        v_balance_id := v_balance.id;
        v_before := v_balance.quantity;
    ELSE
        v_balance_id := gen_random_uuid();
        v_before := 0;
    END IF;

    -- Calculate the new balance.

    IF p_movement_kind IN (
        'transfer_out',
        'reversal_out'
    ) THEN
        v_after := v_before - p_amount;
    ELSE
        v_after := v_before + p_amount;
    END IF;

    IF v_after < 0 THEN
        RAISE EXCEPTION
            'Insufficient inventory stock.'
            USING ERRCODE = '23514';
    END IF;

    IF v_after >= 100000000000000::numeric THEN
        RAISE EXCEPTION
            'Inventory stock exceeds the supported range.'
            USING ERRCODE = '22003';
    END IF;

    -- Establish Migration 016 write authorization.

    INSERT INTO public.inventory_post_authorizations (
        transaction_id,
        workspace_id,
        balance_id,
        movement_id
    )
    VALUES (
        pg_current_xact_id(),
        p_workspace_id,
        v_balance_id,
        v_movement_id
    );

    -- Update or establish the stock balance.

    IF v_existing_balance THEN

        UPDATE public.inventory_stock_balances
        SET quantity = v_after,
            updated_at = clock_timestamp()
        WHERE workspace_id = p_workspace_id
          AND id = v_balance_id;

    ELSE

        INSERT INTO public.inventory_stock_balances (
            id,
            workspace_id,
            item_id,
            unit_id,
            location_id,
            lot_id,
            quantity
        )
        VALUES (
            v_balance_id,
            p_workspace_id,
            p_item_id,
            v_item.unit_id,
            p_location_id,
            p_lot_id,
            v_after
        );

    END IF;

    -- Append the immutable movement record.
    -- Internal movements do not represent purchases.

    INSERT INTO public.inventory_stock_movements (
        id,
        workspace_id,
        request_id,
        balance_id,
        item_id,
        unit_id,
        location_id,
        item_name_snapshot,
        unit_code_snapshot,
        kind,
        quantity_before,
        quantity_after,
        reason,
        actor_user_id,
        created_at
    )
    VALUES (
        v_movement_id,
        p_workspace_id,
        gen_random_uuid(),
        v_balance_id,
        p_item_id,
        v_item.unit_id,
        p_location_id,
        v_item.name,
        v_unit_code,
        p_movement_kind,
        v_before,
        v_after,
        btrim(p_reason),
        p_actor_user_id,
        clock_timestamp()
    );

    -- Preserve the individual movement audit history.

    INSERT INTO public.opossum_audit_log (
        workspace_id,
        actor_user_id,
        record_id,
        module_key,
        action,
        previous_data,
        new_data
    )
    VALUES (
        p_workspace_id,
        p_actor_user_id,
        p_item_id,
        'inventory',
        'inventory.stock.' || p_movement_kind,
        jsonb_build_object(
            'balance_id', v_balance_id,
            'quantity', v_before::text
        ),
        jsonb_build_object(
            'operation_id', p_operation_id,
            'operation_kind', p_operation_kind,
            'movement_id', v_movement_id,
            'balance_id', v_balance_id,
            'location_id', p_location_id,
            'lot_id', p_lot_id,
            'kind', p_movement_kind,
            'quantity', v_after::text,
            'quantity_change', (v_after - v_before)::text,
            'reason', btrim(p_reason)
        )
    );

    -- Remove the temporary movement authorization.

    DELETE FROM public.inventory_post_authorizations
    WHERE transaction_id = pg_current_xact_id()
      AND workspace_id = p_workspace_id
      AND balance_id = v_balance_id
      AND movement_id = v_movement_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Inventory movement authorization cleanup failed.'
            USING ERRCODE = '55000';
    END IF;

    RETURN v_movement_id;

END;
$$;


REVOKE ALL ON FUNCTION
    public.apply_inventory_operation_movement(
        uuid,
        uuid,
        text,
        uuid,
        uuid,
        uuid,
        uuid,
        text,
        numeric,
        text
    )
FROM PUBLIC;
-- ============================================================
-- SECTION 7: ATOMIC INVENTORY TRANSFER FUNCTION
-- ============================================================

CREATE FUNCTION public.transfer_inventory_stock(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_item_id uuid,
    p_source_location_id uuid,
    p_destination_location_id uuid,
    p_lot_id uuid,
    p_amount numeric,
    p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
    v_session_expires timestamptz;

    v_transfer_id uuid := gen_random_uuid();

    v_transfer public.inventory_stock_transfers%ROWTYPE;

    v_outgoing_movement_id uuid;
    v_incoming_movement_id uuid;

    v_unit_id uuid;
    v_reason text := btrim(p_reason);

    v_replayed boolean := false;

BEGIN

    -- Authenticate the actor and lock authorization records.

    v_session_expires :=
        public.authorize_inventory_operation(
            p_workspace_id,
            p_actor_user_id,
            p_session_id,
            'transfer'
        );

    -- Validate transfer parameters.

    IF p_request_id IS NULL
       OR p_item_id IS NULL
       OR p_source_location_id IS NULL
       OR p_destination_location_id IS NULL
       OR p_source_location_id = p_destination_location_id
       OR p_amount IS NULL
       OR NOT (
           p_amount > 0
           AND p_amount < 100000000000000::numeric
       )
       OR p_amount <> round(p_amount, 6)
       OR v_reason IS NULL
       OR char_length(v_reason) NOT BETWEEN 1 AND 2000
    THEN
        RAISE EXCEPTION
            'Invalid inventory transfer input.'
            USING ERRCODE = '22023';
    END IF;

    -- Use the same request locking namespace as Migration 016.

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'opossum.inventory.request:'
            || p_workspace_id::text
            || ':'
            || p_request_id::text,
            0
        )
    );

    -- Prevent reuse of an existing stock posting request.

    IF EXISTS (
        SELECT 1
        FROM public.inventory_stock_movements m
        WHERE m.workspace_id = p_workspace_id
          AND m.request_id = p_request_id
    ) THEN
        RAISE EXCEPTION
            'Inventory request ID already used.'
            USING ERRCODE = '23505';
    END IF;

    -- Prevent reuse of an existing reversal request.

    IF EXISTS (
        SELECT 1
        FROM public.inventory_stock_reversals r
        WHERE r.workspace_id = p_workspace_id
          AND r.request_id = p_request_id
    ) THEN
        RAISE EXCEPTION
            'Inventory request ID already used.'
            USING ERRCODE = '23505';
    END IF;

    -- Check for an existing transfer request.

    SELECT t.*
    INTO v_transfer
    FROM public.inventory_stock_transfers t
    WHERE t.workspace_id = p_workspace_id
      AND t.request_id = p_request_id;

    IF FOUND THEN

        -- Replay only an identical request by the same actor.

        IF v_transfer.actor_user_id
                IS DISTINCT FROM p_actor_user_id
           OR v_transfer.item_id
                IS DISTINCT FROM p_item_id
           OR v_transfer.source_location_id
                IS DISTINCT FROM p_source_location_id
           OR v_transfer.destination_location_id
                IS DISTINCT FROM p_destination_location_id
           OR v_transfer.lot_id
                IS DISTINCT FROM p_lot_id
           OR v_transfer.quantity
                IS DISTINCT FROM p_amount
           OR v_transfer.reason
                IS DISTINCT FROM v_reason
        THEN
            RAISE EXCEPTION
                'Inventory request ID already used with different input.'
                USING ERRCODE = '23505';
        END IF;

        v_replayed := true;

    ELSE

        -- Establish parent operation authorization.

        INSERT INTO public.inventory_operation_authorizations (
            transaction_id,
            workspace_id,
            operation_id,
            operation_kind
        )
        VALUES (
            pg_current_xact_id(),
            p_workspace_id,
            v_transfer_id,
            'transfer'
        );

        -- Remove stock from the source location.

        v_outgoing_movement_id :=
            public.apply_inventory_operation_movement(
                p_workspace_id,
                v_transfer_id,
                'transfer',
                p_actor_user_id,
                p_item_id,
                p_source_location_id,
                p_lot_id,
                'transfer_out',
                p_amount,
                v_reason
            );

        -- Add stock to the destination location.
        -- Any failure here rolls back the outgoing movement.

        v_incoming_movement_id :=
            public.apply_inventory_operation_movement(
                p_workspace_id,
                v_transfer_id,
                'transfer',
                p_actor_user_id,
                p_item_id,
                p_destination_location_id,
                p_lot_id,
                'transfer_in',
                p_amount,
                v_reason
            );

        -- Obtain the locked item's measurement unit.

        SELECT i.unit_id
        INTO STRICT v_unit_id
        FROM public.inventory_items i
        WHERE i.workspace_id = p_workspace_id
          AND i.record_id = p_item_id;

        -- Create the permanent transfer relationship.

        INSERT INTO public.inventory_stock_transfers (
            id,
            workspace_id,
            request_id,
            item_id,
            unit_id,
            lot_id,
            source_location_id,
            destination_location_id,
            quantity,
            outgoing_movement_id,
            incoming_movement_id,
            reason,
            actor_user_id,
            created_at
        )
        VALUES (
            v_transfer_id,
            p_workspace_id,
            p_request_id,
            p_item_id,
            v_unit_id,
            p_lot_id,
            p_source_location_id,
            p_destination_location_id,
            p_amount,
            v_outgoing_movement_id,
            v_incoming_movement_id,
            v_reason,
            p_actor_user_id,
            clock_timestamp()
        )
        RETURNING * INTO v_transfer;

        -- Preserve the parent operation audit record.

        INSERT INTO public.opossum_audit_log (
            workspace_id,
            actor_user_id,
            record_id,
            module_key,
            action,
            previous_data,
            new_data
        )
        VALUES (
            p_workspace_id,
            p_actor_user_id,
            p_item_id,
            'inventory',
            'inventory.stock.transfer',
            jsonb_build_object(
                'source_location_id',
                p_source_location_id
            ),
            to_jsonb(v_transfer)
        );

        -- Remove the temporary operation authorization.

        DELETE FROM public.inventory_operation_authorizations
        WHERE transaction_id = pg_current_xact_id()
          AND workspace_id = p_workspace_id
          AND operation_id = v_transfer_id
          AND operation_kind = 'transfer';

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Inventory operation authorization cleanup failed.'
                USING ERRCODE = '55000';
        END IF;

    END IF;

    -- Revalidate session expiration after all lock waits.

    IF v_session_expires <= clock_timestamp() THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;

    -- Return exact quantities as decimal strings.

    RETURN jsonb_build_object(
        'transferId', v_transfer.id,
        'requestId', v_transfer.request_id,
        'itemId', v_transfer.item_id,
        'unitId', v_transfer.unit_id,
        'lotId', v_transfer.lot_id,
        'sourceLocationId', v_transfer.source_location_id,
        'destinationLocationId', v_transfer.destination_location_id,
        'quantity', v_transfer.quantity::text,
        'outgoingMovementId', v_transfer.outgoing_movement_id,
        'incomingMovementId', v_transfer.incoming_movement_id,
        'createdAt', v_transfer.created_at,
        'replayed', v_replayed
    );

END;
$$;


REVOKE ALL ON FUNCTION
    public.transfer_inventory_stock(
        uuid,
        uuid,
        uuid,
        uuid,
        uuid,
        uuid,
        uuid,
        uuid,
        numeric,
        text
    )
FROM PUBLIC;
-- ============================================================
-- SECTION 8: ATOMIC INVENTORY REVERSAL FUNCTION
-- ============================================================

CREATE FUNCTION public.reverse_inventory_stock(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_original_movement_id uuid,
    p_original_transfer_id uuid,
    p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
    v_session_expires timestamptz;

    v_reversal_id uuid := gen_random_uuid();

    v_reversal public.inventory_stock_reversals%ROWTYPE;
    v_original public.inventory_stock_movements%ROWTYPE;
    v_transfer public.inventory_stock_transfers%ROWTYPE;

    v_item_id uuid;
    v_lot_id uuid;

    v_amount numeric;
    v_movement_kind text;

    v_reversal_movement_id uuid;
    v_outgoing_movement_id uuid;
    v_incoming_movement_id uuid;

    v_reason text := btrim(p_reason);
    v_replayed boolean := false;

BEGIN

    -- Authenticate the actor and enforce elevated permissions.

    v_session_expires :=
        public.authorize_inventory_operation(
            p_workspace_id,
            p_actor_user_id,
            p_session_id,
            'reversal'
        );

    -- Require exactly one original transaction target.

    IF p_request_id IS NULL
       OR (
           p_original_movement_id IS NULL
           AND p_original_transfer_id IS NULL
       )
       OR (
           p_original_movement_id IS NOT NULL
           AND p_original_transfer_id IS NOT NULL
       )
       OR v_reason IS NULL
       OR char_length(v_reason) NOT BETWEEN 1 AND 2000
    THEN
        RAISE EXCEPTION
            'Invalid inventory reversal input.'
            USING ERRCODE = '22023';
    END IF;

    -- Serialize requests across Inventory operation types.

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'opossum.inventory.request:'
            || p_workspace_id::text
            || ':'
            || p_request_id::text,
            0
        )
    );

    IF EXISTS (
        SELECT 1
        FROM public.inventory_stock_movements m
        WHERE m.workspace_id = p_workspace_id
          AND m.request_id = p_request_id
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_stock_transfers t
        WHERE t.workspace_id = p_workspace_id
          AND t.request_id = p_request_id
    )
    THEN
        RAISE EXCEPTION
            'Inventory request ID already used.'
            USING ERRCODE = '23505';
    END IF;

    -- Check for an identical previously completed reversal.

    SELECT r.*
    INTO v_reversal
    FROM public.inventory_stock_reversals r
    WHERE r.workspace_id = p_workspace_id
      AND r.request_id = p_request_id;

    IF FOUND THEN

        IF v_reversal.actor_user_id
                IS DISTINCT FROM p_actor_user_id
           OR v_reversal.original_movement_id
                IS DISTINCT FROM p_original_movement_id
           OR v_reversal.original_transfer_id
                IS DISTINCT FROM p_original_transfer_id
           OR v_reversal.reason
                IS DISTINCT FROM v_reason
        THEN
            RAISE EXCEPTION
                'Inventory request ID already used with different input.'
                USING ERRCODE = '23505';
        END IF;

        v_replayed := true;

    ELSE

        -- Serialize reversals targeting the same original
        -- transaction, even with different request IDs.

        PERFORM pg_advisory_xact_lock(
            hashtextextended(
                'opossum.inventory.reversal:'
                || p_workspace_id::text
                || ':'
                || CASE
                    WHEN p_original_movement_id IS NOT NULL
                    THEN 'movement:' || p_original_movement_id::text
                    ELSE 'transfer:' || p_original_transfer_id::text
                   END,
                0
            )
        );

        -- Prevent reversing the same original twice.

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_reversals r
            WHERE r.workspace_id = p_workspace_id
              AND (
                  r.original_movement_id = p_original_movement_id
                  OR
                  r.original_transfer_id = p_original_transfer_id
              )
        ) THEN
            RAISE EXCEPTION
                'Inventory transaction has already been reversed.'
                USING ERRCODE = '23505';
        END IF;

        -- Establish the parent operation authorization.

        INSERT INTO public.inventory_operation_authorizations (
            transaction_id,
            workspace_id,
            operation_id,
            operation_kind
        )
        VALUES (
            pg_current_xact_id(),
            p_workspace_id,
            v_reversal_id,
            'reversal'
        );

        -- ====================================================
        -- REVERSE AN INDIVIDUAL STOCK MOVEMENT
        -- ====================================================

        IF p_original_movement_id IS NOT NULL THEN

            SELECT m.*
            INTO v_original
            FROM public.inventory_stock_movements m
            WHERE m.workspace_id = p_workspace_id
              AND m.id = p_original_movement_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Original inventory movement not found.'
                    USING ERRCODE = 'P0002';
            END IF;

            -- Transfer legs must be reversed together.
            -- Reversal movements cannot themselves be reversed.

            IF v_original.kind NOT IN (
                'received',
                'consumed',
                'adjustment'
            ) THEN
                RAISE EXCEPTION
                    'This movement cannot be reversed individually.'
                    USING ERRCODE = '55000';
            END IF;

            IF v_original.quantity_change = 0 THEN
                RAISE EXCEPTION
                    'A zero-change movement does not require reversal.'
                    USING ERRCODE = '22023';
            END IF;

            v_item_id := v_original.item_id;

            SELECT b.lot_id
            INTO STRICT v_lot_id
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id = p_workspace_id
              AND b.id = v_original.balance_id;

            -- Reverse the original quantity change rather
            -- than restoring an outdated historical balance.

            v_amount := abs(v_original.quantity_change);

            IF v_original.quantity_change > 0 THEN
                v_movement_kind := 'reversal_out';
            ELSE
                v_movement_kind := 'reversal_in';
            END IF;

            v_reversal_movement_id :=
                public.apply_inventory_operation_movement(
                    p_workspace_id,
                    v_reversal_id,
                    'reversal',
                    p_actor_user_id,
                    v_item_id,
                    v_original.location_id,
                    v_lot_id,
                    v_movement_kind,
                    v_amount,
                    v_reason
                );

        -- ====================================================
        -- REVERSE A COMPLETE STOCK TRANSFER
        -- ====================================================

        ELSE

            SELECT t.*
            INTO v_transfer
            FROM public.inventory_stock_transfers t
            WHERE t.workspace_id = p_workspace_id
              AND t.id = p_original_transfer_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Original inventory transfer not found.'
                    USING ERRCODE = 'P0002';
            END IF;

            v_item_id := v_transfer.item_id;

            -- Remove stock from the original destination.

            v_outgoing_movement_id :=
                public.apply_inventory_operation_movement(
                    p_workspace_id,
                    v_reversal_id,
                    'reversal',
                    p_actor_user_id,
                    v_item_id,
                    v_transfer.destination_location_id,
                    v_transfer.lot_id,
                    'reversal_out',
                    v_transfer.quantity,
                    v_reason
                );

            -- Return stock to the original source.

            v_incoming_movement_id :=
                public.apply_inventory_operation_movement(
                    p_workspace_id,
                    v_reversal_id,
                    'reversal',
                    p_actor_user_id,
                    v_item_id,
                    v_transfer.source_location_id,
                    v_transfer.lot_id,
                    'reversal_in',
                    v_transfer.quantity,
                    v_reason
                );

        END IF;

        -- Establish the permanent reversal relationship.

        INSERT INTO public.inventory_stock_reversals (
            id,
            workspace_id,
            request_id,
            original_movement_id,
            original_transfer_id,
            reversal_movement_id,
            reversal_outgoing_movement_id,
            reversal_incoming_movement_id,
            reason,
            actor_user_id,
            created_at
        )
        VALUES (
            v_reversal_id,
            p_workspace_id,
            p_request_id,
            p_original_movement_id,
            p_original_transfer_id,
            v_reversal_movement_id,
            v_outgoing_movement_id,
            v_incoming_movement_id,
            v_reason,
            p_actor_user_id,
            clock_timestamp()
        )
        RETURNING * INTO v_reversal;

        -- Preserve the parent reversal audit record.

        INSERT INTO public.opossum_audit_log (
            workspace_id,
            actor_user_id,
            record_id,
            module_key,
            action,
            previous_data,
            new_data
        )
        VALUES (
            p_workspace_id,
            p_actor_user_id,
            v_item_id,
            'inventory',
            'inventory.stock.reversal',
            jsonb_build_object(
                'original_movement_id',
                p_original_movement_id,
                'original_transfer_id',
                p_original_transfer_id
            ),
            to_jsonb(v_reversal)
        );

        -- Remove temporary operation authorization.

        DELETE FROM public.inventory_operation_authorizations
        WHERE transaction_id = pg_current_xact_id()
          AND workspace_id = p_workspace_id
          AND operation_id = v_reversal_id
          AND operation_kind = 'reversal';

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Inventory operation authorization cleanup failed.'
                USING ERRCODE = '55000';
        END IF;

    END IF;

    -- Recheck session expiration after all lock waits.

    IF v_session_expires <= clock_timestamp() THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;

    RETURN jsonb_build_object(
        'reversalId', v_reversal.id,
        'requestId', v_reversal.request_id,
        'originalMovementId', v_reversal.original_movement_id,
        'originalTransferId', v_reversal.original_transfer_id,
        'reversalMovementId', v_reversal.reversal_movement_id,
        'outgoingMovementId',
            v_reversal.reversal_outgoing_movement_id,
        'incomingMovementId',
            v_reversal.reversal_incoming_movement_id,
        'createdAt', v_reversal.created_at,
        'replayed', v_replayed
    );

END;
$$;


REVOKE ALL ON FUNCTION
    public.reverse_inventory_stock(
        uuid,
        uuid,
        uuid,
        uuid,
        uuid,
        uuid,
        text
    )
FROM PUBLIC;
-- ============================================================
-- SECTION 9: UNIFIED REQUEST IDENTITY PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_request_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN

    -- Serialize request identities across all
    -- Inventory transaction classifications.

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'opossum.inventory.request:'
            || NEW.workspace_id::text
            || ':'
            || NEW.request_id::text,
            0
        )
    );

    -- Protect ordinary stock movement requests.

    IF TG_TABLE_NAME = 'inventory_stock_movements' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_transfers t
            WHERE t.workspace_id = NEW.workspace_id
              AND t.request_id = NEW.request_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_stock_reversals r
            WHERE r.workspace_id = NEW.workspace_id
              AND r.request_id = NEW.request_id
        )
        THEN
            RAISE EXCEPTION
                'Inventory request ID already used.'
                USING ERRCODE = '23505';
        END IF;

    -- Protect transfer requests.

    ELSIF TG_TABLE_NAME = 'inventory_stock_transfers' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_movements m
            WHERE m.workspace_id = NEW.workspace_id
              AND m.request_id = NEW.request_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_stock_reversals r
            WHERE r.workspace_id = NEW.workspace_id
              AND r.request_id = NEW.request_id
        )
        THEN
            RAISE EXCEPTION
                'Inventory request ID already used.'
                USING ERRCODE = '23505';
        END IF;

    -- Protect reversal requests.

    ELSIF TG_TABLE_NAME = 'inventory_stock_reversals' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_movements m
            WHERE m.workspace_id = NEW.workspace_id
              AND m.request_id = NEW.request_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_stock_transfers t
            WHERE t.workspace_id = NEW.workspace_id
              AND t.request_id = NEW.request_id
        )
        THEN
            RAISE EXCEPTION
                'Inventory request ID already used.'
                USING ERRCODE = '23505';
        END IF;

    ELSE

        RAISE EXCEPTION
            'Unexpected inventory request guard invocation.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$$;


REVOKE ALL ON FUNCTION
    public.guard_inventory_request_identity()
FROM PUBLIC;


CREATE TRIGGER inventory_movements_request_identity_guard
    BEFORE INSERT
    ON public.inventory_stock_movements
    FOR EACH ROW
    EXECUTE FUNCTION
        public.guard_inventory_request_identity();


CREATE TRIGGER inventory_transfers_request_identity_guard
    BEFORE INSERT
    ON public.inventory_stock_transfers
    FOR EACH ROW
    EXECUTE FUNCTION
        public.guard_inventory_request_identity();


CREATE TRIGGER inventory_reversals_request_identity_guard
    BEFORE INSERT
    ON public.inventory_stock_reversals
    FOR EACH ROW
    EXECUTE FUNCTION
        public.guard_inventory_request_identity();
        -- ============================================================
-- SECTION 10: TRANSFER RELATIONSHIP INTEGRITY
-- ============================================================

CREATE FUNCTION public.validate_inventory_transfer_relationship()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    v_out public.inventory_stock_movements%ROWTYPE;
    v_in public.inventory_stock_movements%ROWTYPE;

    v_out_lot uuid;
    v_in_lot uuid;

BEGIN

    SELECT m.*
    INTO STRICT v_out
    FROM public.inventory_stock_movements m
    WHERE m.workspace_id = NEW.workspace_id
      AND m.id = NEW.outgoing_movement_id;

    SELECT m.*
    INTO STRICT v_in
    FROM public.inventory_stock_movements m
    WHERE m.workspace_id = NEW.workspace_id
      AND m.id = NEW.incoming_movement_id;

    SELECT b.lot_id
    INTO STRICT v_out_lot
    FROM public.inventory_stock_balances b
    WHERE b.workspace_id = NEW.workspace_id
      AND b.id = v_out.balance_id;

    SELECT b.lot_id
    INTO STRICT v_in_lot
    FROM public.inventory_stock_balances b
    WHERE b.workspace_id = NEW.workspace_id
      AND b.id = v_in.balance_id;

    IF v_out.kind IS DISTINCT FROM 'transfer_out'
       OR v_in.kind IS DISTINCT FROM 'transfer_in'

       OR v_out.item_id IS DISTINCT FROM NEW.item_id
       OR v_in.item_id IS DISTINCT FROM NEW.item_id

       OR v_out.unit_id IS DISTINCT FROM NEW.unit_id
       OR v_in.unit_id IS DISTINCT FROM NEW.unit_id

       OR v_out.location_id
          IS DISTINCT FROM NEW.source_location_id

       OR v_in.location_id
          IS DISTINCT FROM NEW.destination_location_id

       OR v_out_lot IS DISTINCT FROM NEW.lot_id
       OR v_in_lot IS DISTINCT FROM NEW.lot_id

       OR v_out.quantity_change
          IS DISTINCT FROM -NEW.quantity

       OR v_in.quantity_change
          IS DISTINCT FROM NEW.quantity

       OR v_out.actor_user_id
          IS DISTINCT FROM NEW.actor_user_id

       OR v_in.actor_user_id
          IS DISTINCT FROM NEW.actor_user_id

       OR v_out.reason IS DISTINCT FROM NEW.reason
       OR v_in.reason IS DISTINCT FROM NEW.reason

    THEN

        RAISE EXCEPTION
            'Inventory transfer relationship integrity violation.'
            USING ERRCODE = '23514';

    END IF;

    RETURN NEW;

END;
$$;


REVOKE ALL ON FUNCTION
    public.validate_inventory_transfer_relationship()
FROM PUBLIC;


CREATE TRIGGER inventory_transfers_relationship_guard
    BEFORE INSERT
    ON public.inventory_stock_transfers
    FOR EACH ROW
    EXECUTE FUNCTION
        public.validate_inventory_transfer_relationship();
        -- ============================================================
-- SECTION 11: REVERSAL RELATIONSHIP INTEGRITY
-- ============================================================

CREATE FUNCTION public.validate_inventory_reversal_relationship()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    v_original public.inventory_stock_movements%ROWTYPE;
    v_corrective public.inventory_stock_movements%ROWTYPE;

    v_transfer public.inventory_stock_transfers%ROWTYPE;

    v_out public.inventory_stock_movements%ROWTYPE;
    v_in public.inventory_stock_movements%ROWTYPE;

    v_out_lot uuid;
    v_in_lot uuid;

BEGIN

    -- ========================================================
    -- VALIDATE INDIVIDUAL MOVEMENT REVERSALS
    -- ========================================================

    IF NEW.original_movement_id IS NOT NULL THEN

        SELECT m.*
        INTO STRICT v_original
        FROM public.inventory_stock_movements m
        WHERE m.workspace_id = NEW.workspace_id
          AND m.id = NEW.original_movement_id;

        SELECT m.*
        INTO STRICT v_corrective
        FROM public.inventory_stock_movements m
        WHERE m.workspace_id = NEW.workspace_id
          AND m.id = NEW.reversal_movement_id;

        IF v_original.kind NOT IN (
            'received',
            'consumed',
            'adjustment'
        )

           OR v_original.quantity_change = 0

                      OR v_corrective.kind IS DISTINCT FROM (
               CASE
                   WHEN v_original.quantity_change > 0
                   THEN 'reversal_out'
                   ELSE 'reversal_in'
               END
           )

           OR v_corrective.balance_id
              IS DISTINCT FROM v_original.balance_id

           OR v_corrective.item_id
              IS DISTINCT FROM v_original.item_id

           OR v_corrective.unit_id
              IS DISTINCT FROM v_original.unit_id

           OR v_corrective.location_id
              IS DISTINCT FROM v_original.location_id

           OR v_corrective.quantity_change
              IS DISTINCT FROM -v_original.quantity_change

           OR v_corrective.actor_user_id
              IS DISTINCT FROM NEW.actor_user_id

           OR v_corrective.reason
              IS DISTINCT FROM NEW.reason

        THEN

            RAISE EXCEPTION
                'Inventory movement reversal integrity violation.'
                USING ERRCODE = '23514';

        END IF;

    -- ========================================================
    -- VALIDATE COMPLETE TRANSFER REVERSALS
    -- ========================================================

    ELSE

        SELECT t.*
        INTO STRICT v_transfer
        FROM public.inventory_stock_transfers t
        WHERE t.workspace_id = NEW.workspace_id
          AND t.id = NEW.original_transfer_id;

        SELECT m.*
        INTO STRICT v_out
        FROM public.inventory_stock_movements m
        WHERE m.workspace_id = NEW.workspace_id
          AND m.id = NEW.reversal_outgoing_movement_id;

        SELECT m.*
        INTO STRICT v_in
        FROM public.inventory_stock_movements m
        WHERE m.workspace_id = NEW.workspace_id
          AND m.id = NEW.reversal_incoming_movement_id;

        SELECT b.lot_id
        INTO STRICT v_out_lot
        FROM public.inventory_stock_balances b
        WHERE b.workspace_id = NEW.workspace_id
          AND b.id = v_out.balance_id;

        SELECT b.lot_id
        INTO STRICT v_in_lot
        FROM public.inventory_stock_balances b
        WHERE b.workspace_id = NEW.workspace_id
          AND b.id = v_in.balance_id;

        IF v_out.kind IS DISTINCT FROM 'reversal_out'

           OR v_in.kind IS DISTINCT FROM 'reversal_in'

           OR v_out.item_id
              IS DISTINCT FROM v_transfer.item_id

           OR v_in.item_id
              IS DISTINCT FROM v_transfer.item_id

           OR v_out.unit_id
              IS DISTINCT FROM v_transfer.unit_id

           OR v_in.unit_id
              IS DISTINCT FROM v_transfer.unit_id

           OR v_out.location_id
              IS DISTINCT FROM
                  v_transfer.destination_location_id

           OR v_in.location_id
              IS DISTINCT FROM
                  v_transfer.source_location_id

           OR v_out_lot
              IS DISTINCT FROM v_transfer.lot_id

           OR v_in_lot
              IS DISTINCT FROM v_transfer.lot_id

           OR v_out.quantity_change
              IS DISTINCT FROM -v_transfer.quantity

           OR v_in.quantity_change
              IS DISTINCT FROM v_transfer.quantity

           OR v_out.actor_user_id
              IS DISTINCT FROM NEW.actor_user_id

           OR v_in.actor_user_id
              IS DISTINCT FROM NEW.actor_user_id

           OR v_out.reason
              IS DISTINCT FROM NEW.reason

           OR v_in.reason
              IS DISTINCT FROM NEW.reason

        THEN

            RAISE EXCEPTION
                'Inventory transfer reversal integrity violation.'
                USING ERRCODE = '23514';

        END IF;

    END IF;

    RETURN NEW;

END;
$$;


REVOKE ALL ON FUNCTION
    public.validate_inventory_reversal_relationship()
FROM PUBLIC;


CREATE TRIGGER inventory_reversals_relationship_guard
    BEFORE INSERT
    ON public.inventory_stock_reversals
    FOR EACH ROW
    EXECUTE FUNCTION
        public.validate_inventory_reversal_relationship();