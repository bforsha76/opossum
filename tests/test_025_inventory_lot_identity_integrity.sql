-- ============================================================
-- OPOSSUM CORE
-- Migration 025 Inventory Lot Identity Integrity Tests
-- ============================================================

BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED;

SET LOCAL TIME ZONE 'UTC';

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test' THEN

        RAISE EXCEPTION 'Incorrect lot identity test database.';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '025'
    ) THEN

        RAISE EXCEPTION 'Migration 025 is required.';

    END IF;

END;
$$;


DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();
    v_other_workspace_id uuid := gen_random_uuid();

    v_actor_id uuid := gen_random_uuid();
    v_session_id uuid := gen_random_uuid();

    v_category_id uuid := gen_random_uuid();
    v_unit_id uuid := gen_random_uuid();

    v_other_category_id uuid := gen_random_uuid();
    v_other_unit_id uuid := gen_random_uuid();

    v_warehouse_id uuid := gen_random_uuid();
    v_location_id uuid := gen_random_uuid();

    v_item_id uuid;
    v_second_item_id uuid;
    v_other_item_id uuid;

    v_lot_id uuid := gen_random_uuid();
    v_new_lot_id uuid := gen_random_uuid();

    v_stock_lot_id uuid;

    v_registration jsonb;
    v_result jsonb;

    v_delete_request uuid := gen_random_uuid();
    v_delete_result jsonb;

    v_error_message text;

    v_quantity numeric;
    v_count bigint;

    v_movements_before jsonb;
    v_movements_after jsonb;

    v_tests integer := 0;

BEGIN

    -- ========================================================
    -- AUTHENTICATION AND WORKSPACE FIXTURES
    -- ========================================================

    INSERT INTO public.users (
        id,
        email,
        display_name,
        status,
        email_verified_at
    )
    VALUES (
        v_actor_id,
        'migration025-lot-' ||
            v_actor_id || '@example.invalid',
        'Migration 025 Lot Identity Test User',
        'active',
        clock_timestamp()
    );

    INSERT INTO public.workspaces (
        id,
        name,
        slug,
        status
    )
    VALUES
    (
        v_workspace_id,
        'Lot Identity Test Workspace',
        'migration025-lot-' || v_workspace_id,
        'active'
    ),
    (
        v_other_workspace_id,
        'Lot Identity Isolation Workspace',
        'migration025-lot-' || v_other_workspace_id,
        'active'
    );

    INSERT INTO public.workspace_members (
        workspace_id,
        user_id,
        role,
        status
    )
    VALUES
    (
        v_workspace_id,
        v_actor_id,
        'owner',
        'active'
    ),
    (
        v_other_workspace_id,
        v_actor_id,
        'owner',
        'active'
    );

    INSERT INTO public.user_sessions (
        id,
        user_id,
        token_hash,
        expires_at
    )
    VALUES (
        v_session_id,
        v_actor_id,
        encode(
            sha256(
                convert_to(v_session_id::text, 'UTF8')
            ),
            'hex'
        ),
        clock_timestamp() + interval '1 hour'
    );

    PERFORM public.initialize_inventory_workspace(
        v_workspace_id,
        v_actor_id,
        v_session_id
    );

    PERFORM public.initialize_inventory_workspace(
        v_other_workspace_id,
        v_actor_id,
        v_session_id
    );


    -- ========================================================
    -- INVENTORY CONFIGURATION FIXTURES
    -- ========================================================

    INSERT INTO public.inventory_categories (
        id,
        workspace_id,
        name
    )
    VALUES
    (
        v_category_id,
        v_workspace_id,
        'Lot Identity Test Category'
    ),
    (
        v_other_category_id,
        v_other_workspace_id,
        'Lot Identity Test Category'
    );

    INSERT INTO public.inventory_units (
        id,
        workspace_id,
        code,
        name
    )
    VALUES
    (
        v_unit_id,
        v_workspace_id,
        'T025-LOT',
        'Lot Identity Test Unit'
    ),
    (
        v_other_unit_id,
        v_other_workspace_id,
        'T025-LOT',
        'Lot Identity Test Unit'
    );

    INSERT INTO public.inventory_warehouses (
        id,
        workspace_id,
        code,
        name
    )
    VALUES (
        v_warehouse_id,
        v_workspace_id,
        'T025-LOT-WH',
        'Lot Identity Test Warehouse'
    );

    INSERT INTO public.inventory_locations (
        id,
        workspace_id,
        warehouse_id,
        code,
        name
    )
    VALUES (
        v_location_id,
        v_workspace_id,
        v_warehouse_id,
        'T025-LOT-LOC',
        'Lot Identity Test Location'
    );


    -- ========================================================
    -- REGISTER PRIMARY INVENTORY ITEM
    -- ========================================================

    v_registration :=
        public.register_inventory_item(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            jsonb_build_object(
                'name', 'Primary Lot Identity Item',
                'sku', 'TEST-025-LOT-A',
                'categoryId', v_category_id,
                'unitId', v_unit_id,
                'unitCost', 0,
                'currencyCode', 'USD',
                'reorderLevel', 0,
                'supplierName', '',
                'notes', 'Temporary lot identity fixture',
                'registrationMode', 'deferred',
                'openingQuantity', 0
            )
        );

    v_item_id :=
        (v_registration->>'itemId')::uuid;


    -- ========================================================
    -- REGISTER SECOND ITEM IN SAME WORKSPACE
    -- ========================================================

    v_registration :=
        public.register_inventory_item(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            jsonb_build_object(
                'name', 'Secondary Lot Identity Item',
                'sku', 'TEST-025-LOT-B',
                'categoryId', v_category_id,
                'unitId', v_unit_id,
                'unitCost', 0,
                'currencyCode', 'USD',
                'reorderLevel', 0,
                'supplierName', '',
                'notes', 'Temporary lot identity fixture',
                'registrationMode', 'deferred',
                'openingQuantity', 0
            )
        );

    v_second_item_id :=
        (v_registration->>'itemId')::uuid;


    -- ========================================================
    -- REGISTER ITEM IN SECOND WORKSPACE
    -- ========================================================

    v_registration :=
        public.register_inventory_item(
            v_other_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            jsonb_build_object(
                'name', 'Cross Workspace Lot Identity Item',
                'sku', 'TEST-025-LOT-C',
                'categoryId', v_other_category_id,
                'unitId', v_other_unit_id,
                'unitCost', 0,
                'currencyCode', 'USD',
                'reorderLevel', 0,
                'supplierName', '',
                'notes', 'Temporary lot identity fixture',
                'registrationMode', 'deferred',
                'openingQuantity', 0
            )
        );

    v_other_item_id :=
        (v_registration->>'itemId')::uuid;

    IF v_item_id IS NULL

       OR v_second_item_id IS NULL

       OR v_other_item_id IS NULL

    THEN

        RAISE EXCEPTION
            'Inventory registration fixtures are incomplete.';

    END IF;


    -- ========================================================
    -- TEST 01: CREATE ELIGIBLE INVENTORY LOT
    -- ========================================================

    INSERT INTO public.inventory_lots (
        id,
        workspace_id,
        item_id,
        lot_code,
        supplier_lot_code,
        notes
    )
    VALUES (
        v_lot_id,
        v_workspace_id,
        v_item_id,
        'LOT-025-IDENTITY',
        '',
        'Temporary permanent identity test lot'
    );

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_lots
        WHERE id = v_lot_id
          AND workspace_id = v_workspace_id
          AND item_id = v_item_id
          AND archived_at IS NULL
    ) THEN

        RAISE EXCEPTION 'TEST 01 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 01: Eligible inventory lot created.';


    -- ========================================================
    -- TEST 02: LOT PARENT ITEM IMMUTABILITY
    -- ========================================================

    BEGIN

        UPDATE public.inventory_lots
        SET item_id = v_second_item_id
        WHERE id = v_lot_id
          AND workspace_id = v_workspace_id;

        RAISE EXCEPTION
            'TEST 02 FAILED: Lot parent item reassignment accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 02: Lot parent item identity is immutable.';


    -- ========================================================
    -- TEST 03: LOT UUID IMMUTABILITY
    -- ========================================================

    BEGIN

        UPDATE public.inventory_lots
        SET id = gen_random_uuid()
        WHERE id = v_lot_id
          AND workspace_id = v_workspace_id;

        RAISE EXCEPTION
            'TEST 03 FAILED: Lot UUID modification accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 03: Lot UUID modification rejected.';


    -- ========================================================
    -- TEST 04: LOT ARCHIVAL
    -- ========================================================

    v_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_lot_id,
            'Lot identity archival test',
            0
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN

        RAISE EXCEPTION 'TEST 04 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 04: Inventory lot archived.';


    -- ========================================================
    -- TEST 05: LOT RESTORATION
    -- ========================================================

    v_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_lot_id,
            'Lot identity restoration test',
            1
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN

        RAISE EXCEPTION 'TEST 05 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 05: Inventory lot restored.';


    -- ========================================================
    -- TEST 06: LOT RE-ARCHIVAL
    -- ========================================================

    v_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_lot_id,
            'Prepare lot for permanent deletion',
            2
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN

        RAISE EXCEPTION 'TEST 06 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 06: Inventory lot re-archived.';


    -- ========================================================
    -- TEST 07: CONTROLLED PERMANENT DELETION
    -- ========================================================

    v_delete_result :=
        public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_delete_request,
            'lot',
            v_lot_id,
            'Permanent lot identity retirement test',
            3
        );

    IF v_delete_result->>'resultingStatus'
        IS DISTINCT FROM 'deleted'
    THEN

        RAISE EXCEPTION 'TEST 07 FAILED.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lots
        WHERE id = v_lot_id
    ) THEN

        RAISE EXCEPTION
            'TEST 07 FAILED: Permanently deleted lot remains.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 07: Eligible inventory lot permanently deleted.';


    -- ========================================================
    -- TEST 08: DELETION REQUEST REPLAY
    -- ========================================================

    v_result :=
        public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_delete_request,
            'lot',
            v_lot_id,
            'Permanent lot identity retirement test',
            3
        );

    IF v_result->>'replayed' IS DISTINCT FROM 'true'

       OR v_result->>'operationId'
          IS DISTINCT FROM
          v_delete_result->>'operationId'

    THEN

        RAISE EXCEPTION 'TEST 08 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 08: Permanent deletion request replay verified.';


    -- ========================================================
    -- TEST 09: SAME-WORKSPACE LOT UUID REUSE
    -- ========================================================

    BEGIN

        INSERT INTO public.inventory_lots (
            id,
            workspace_id,
            item_id,
            lot_code
        )
        VALUES (
            v_lot_id,
            v_workspace_id,
            v_item_id,
            'LOT-025-REUSE'
        );

        RAISE EXCEPTION
            'TEST 09 FAILED: Retired lot UUID reused.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Permanently deleted inventory identity cannot be reused.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 09: Same-workspace retired lot UUID reuse rejected.';


    -- ========================================================
    -- TEST 10: REUSE WITH DIFFERENT PARENT ITEM
    -- ========================================================

    BEGIN

        INSERT INTO public.inventory_lots (
            id,
            workspace_id,
            item_id,
            lot_code
        )
        VALUES (
            v_lot_id,
            v_workspace_id,
            v_second_item_id,
            'LOT-025-PARENT-REUSE'
        );

        RAISE EXCEPTION
            'TEST 10 FAILED: Retired lot UUID reassigned.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Permanently deleted inventory identity cannot be reused.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 10: Retired lot UUID cannot be assigned to another item.';


    -- ========================================================
    -- TEST 11: CROSS-WORKSPACE RETIRED LOT UUID REUSE
    -- ========================================================

    BEGIN

        INSERT INTO public.inventory_lots (
            id,
            workspace_id,
            item_id,
            lot_code
        )
        VALUES (
            v_lot_id,
            v_other_workspace_id,
            v_other_item_id,
            'LOT-025-CROSS-REUSE'
        );

        RAISE EXCEPTION
            'TEST 11 FAILED: Cross-workspace retired lot UUID reused.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Permanently deleted inventory identity cannot be reused.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 11: Cross-workspace retired lot UUID reuse rejected.';


    -- ========================================================
    -- TEST 12: PERMANENTLY DELETED LOT RESTORATION
    -- ========================================================

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_lot_id,
            'Invalid restoration of permanently deleted lot',
            4
        );

        RAISE EXCEPTION
            'TEST 12 FAILED: Permanently deleted lot restored.';

    EXCEPTION

        WHEN SQLSTATE 'P0002' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 12: Permanently deleted lot restoration rejected.';


    -- ========================================================
    -- TEST 13: EQUIVALENT LOT WITH NEW IDENTITY
    -- ========================================================

    INSERT INTO public.inventory_lots (
        id,
        workspace_id,
        item_id,
        lot_code,
        supplier_lot_code,
        notes
    )
    VALUES (
        v_new_lot_id,
        v_workspace_id,
        v_item_id,
        'LOT-025-IDENTITY',
        '',
        'Equivalent lot with a new UUID'
    );

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_lots
        WHERE id = v_new_lot_id
          AND workspace_id = v_workspace_id
          AND item_id = v_item_id
          AND archived_at IS NULL
    ) THEN

        RAISE EXCEPTION 'TEST 13 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 13: Equivalent lot with a new UUID created.';


    -- ========================================================
    -- TEST 14: PERMANENT LOT HISTORY PRESERVATION
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_lifecycle_operations
    WHERE workspace_id = v_workspace_id
      AND record_type = 'lot'
      AND record_id = v_lot_id;

    IF v_count <> 4 THEN

        RAISE EXCEPTION
            'TEST 14 FAILED: Expected four lot lifecycle records.';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations
        WHERE workspace_id = v_workspace_id
          AND record_type = 'lot'
          AND record_id = v_lot_id
          AND resulting_status = 'deleted'
          AND resulting_revision = 4
    ) THEN

        RAISE EXCEPTION
            'TEST 14 FAILED: Permanent retirement history missing.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 14: Original permanent lot history preserved.';


    -- ========================================================
    -- TEST 15: REGISTER STOCK-BEARING LOT
    -- ========================================================

    v_registration :=
        public.register_inventory_item(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            jsonb_build_object(
                'name', 'Historical Stock Lot Test Item',
                'sku', 'TEST-025-STOCK-LOT',
                'categoryId', v_category_id,
                'unitId', v_unit_id,
                'unitCost', 5,
                'currencyCode', 'USD',
                'reorderLevel', 0,
                'supplierName', '',
                'notes', 'Temporary historical lot fixture',
                'registrationMode', 'manual',
                'openingQuantity', 10,
                'openingLocationId', v_location_id,
                'lotCode', 'LOT-025-STOCK',
                'supplierLotCode', '',
                'lotNotes', 'Historical protection test'
            )
        );

    v_stock_lot_id :=
        (v_registration->>'openingLotId')::uuid;

    v_second_item_id :=
        (v_registration->>'itemId')::uuid;

    SELECT coalesce(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_second_item_id
      AND lot_id = v_stock_lot_id;

    IF v_stock_lot_id IS NULL

       OR v_quantity <> 10

    THEN

        RAISE EXCEPTION 'TEST 15 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 15: Stock-bearing lot registered with ten units.';


    -- ========================================================
    -- TEST 16: STOCK-BEARING LOT ARCHIVE PROTECTION
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_stock_lot_id,
            'Invalid archive of stock-bearing lot',
            0
        );

        RAISE EXCEPTION
            'TEST 16 FAILED: Stock-bearing lot archived.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 16: Lot containing stock cannot be archived.';


    -- ========================================================
    -- TEST 17: CONTROLLED LOT STOCK DEPLETION
    -- ========================================================

    PERFORM public.post_inventory_stock(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        v_second_item_id,
        v_location_id,
        v_stock_lot_id,
        'consumed',
        10,
        'Controlled depletion of historical lot'
    );

    SELECT coalesce(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_second_item_id
      AND lot_id = v_stock_lot_id;

    IF v_quantity <> 0 THEN

        RAISE EXCEPTION 'TEST 17 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 17: Historical lot stock depleted to zero.';


    -- Capture movement history before lifecycle operations.

    SELECT coalesce(
        jsonb_agg(
            to_jsonb(m)
            ORDER BY to_jsonb(m)::text
        ),
        '[]'::jsonb
    )

    INTO v_movements_before

    FROM public.inventory_stock_movements m

    JOIN public.inventory_stock_balances b
      ON b.workspace_id = m.workspace_id
     AND b.id = m.balance_id

    WHERE b.workspace_id = v_workspace_id
      AND b.lot_id = v_stock_lot_id;


    -- ========================================================
    -- TEST 18: ARCHIVE DEPLETED HISTORICAL LOT
    -- ========================================================

    v_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_stock_lot_id,
            'Archive depleted historical lot',
            0
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN

        RAISE EXCEPTION 'TEST 18 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 18: Depleted historical lot archived.';


    -- ========================================================
    -- TEST 19: HISTORICAL LOT DELETION PROTECTION
    -- ========================================================

    BEGIN

        PERFORM public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_stock_lot_id,
            'Invalid deletion of historical lot',
            1
        );

        RAISE EXCEPTION
            'TEST 19 FAILED: Historical lot deleted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_lots
        WHERE id = v_stock_lot_id
          AND workspace_id = v_workspace_id
          AND archived_at IS NOT NULL
    ) THEN

        RAISE EXCEPTION
            'TEST 19 FAILED: Historical lot state changed.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 19: Historical lot permanent deletion rejected.';


    -- ========================================================
    -- TEST 20: HISTORICAL MOVEMENT PRESERVATION
    -- ========================================================

    SELECT coalesce(
        jsonb_agg(
            to_jsonb(m)
            ORDER BY to_jsonb(m)::text
        ),
        '[]'::jsonb
    )

    INTO v_movements_after

    FROM public.inventory_stock_movements m

    JOIN public.inventory_stock_balances b
      ON b.workspace_id = m.workspace_id
     AND b.id = m.balance_id

    WHERE b.workspace_id = v_workspace_id
      AND b.lot_id = v_stock_lot_id;

    IF v_movements_after IS DISTINCT FROM v_movements_before

       OR jsonb_array_length(v_movements_after) <> 2

    THEN

        RAISE EXCEPTION
            'TEST 20 FAILED: Historical lot movement data changed.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 20: Opening and depletion movement history preserved.';


    -- ========================================================
    -- TEST 21: RESTORE HISTORICAL LOT
    -- ========================================================

    v_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_stock_lot_id,
            'Restore historical lot',
            1
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN

        RAISE EXCEPTION 'TEST 21 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 21: Historical lot restored successfully.';


    -- ========================================================
    -- TEST 22: FINAL IDENTITY TRIGGER VERIFICATION
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t

        JOIN pg_proc p
          ON p.oid = t.tgfoid

        WHERE t.tgrelid =
            'public.inventory_lots'::regclass

          AND t.tgname =
            'inventory_lots_identity_final_guard'

          AND p.proname =
            'guard_inventory_configuration_identity_final'

          AND NOT t.tgisinternal

          AND t.tgenabled = 'O'
    ) THEN

        RAISE EXCEPTION
            'TEST 22 FAILED: Final lot identity guard missing.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 22: Final lot identity guard enabled.';


    -- ========================================================
    -- TEST 23: AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_registration_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_post_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_operation_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_initialization_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_material_profile_authorizations
    ) THEN

        RAISE EXCEPTION
            'TEST 23 FAILED: Residual transaction authorizations.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 23: All six authorization systems clear.';


    IF v_tests <> 23 THEN

        RAISE EXCEPTION
            'Unexpected lot identity test count: %.',
            v_tests;

    END IF;

    RAISE NOTICE
        'PASS: All 23 lot identity assertions completed.';

END;
$$;


SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 24: Deferred lot transaction integrity verified.

ROLLBACK;

\echo PASS: All lot identity test changes rolled back.
\echo PASS: Migration 025 lot identity integrity suite completed.