-- ============================================================
-- OPOSSUM CORE
-- Migration 023 Stock-Dependent Lifecycle Tests
-- ============================================================

BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED;

SET LOCAL TIME ZONE 'UTC';

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test' THEN
        RAISE EXCEPTION 'Incorrect test database.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '023'
    ) THEN
        RAISE EXCEPTION 'Migration 023 is required.';
    END IF;

END;
$$;

DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();
    v_actor_id uuid := gen_random_uuid();
    v_session_id uuid := gen_random_uuid();

    v_category_id uuid := gen_random_uuid();
    v_unit_id uuid := gen_random_uuid();
    v_warehouse_id uuid := gen_random_uuid();
    v_location_id uuid := gen_random_uuid();
    v_destination_id uuid := gen_random_uuid();

    v_item_id uuid;
    v_lot_id uuid;

    v_record_type text;
    v_record_id uuid;

    v_registration jsonb;
    v_result jsonb;

    v_quantity numeric;
    v_movement_count bigint;
    v_count bigint;

    v_tests integer := 0;

BEGIN

    -- ========================================================
    -- CREATE AUTHENTICATED TEST FIXTURES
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
        'migration023-stock-' || v_actor_id || '@example.invalid',
        'Migration 023 Stock Test User',
        'active',
        clock_timestamp()
    );

    INSERT INTO public.workspaces (
        id,
        name,
        slug,
        status
    )
    VALUES (
        v_workspace_id,
        'Migration 023 Stock Test Workspace',
        'migration023-stock-' || v_workspace_id,
        'active'
    );

    INSERT INTO public.workspace_members (
        workspace_id,
        user_id,
        role,
        status
    )
    VALUES (
        v_workspace_id,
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

    RAISE NOTICE
        'PASS: Dedicated authenticated stock test workspace initialized.';

    -- ========================================================
    -- CREATE CONFIGURATION FIXTURES
    -- ========================================================

    INSERT INTO public.inventory_categories (
        id,
        workspace_id,
        name,
        description
    )
    VALUES (
        v_category_id,
        v_workspace_id,
        'Stock Lifecycle Test Category',
        'Temporary stock protection test category'
    );

    INSERT INTO public.inventory_units (
        id,
        workspace_id,
        code,
        name
    )
    VALUES (
        v_unit_id,
        v_workspace_id,
        'T023-STK',
        'Stock Lifecycle Test Unit'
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
        'T023-STK-WH',
        'Stock Lifecycle Test Warehouse'
    );

    INSERT INTO public.inventory_locations (
        id,
        workspace_id,
        warehouse_id,
        code,
        name
    )
    VALUES
    (
        v_location_id,
        v_workspace_id,
        v_warehouse_id,
        'T023-STK-A',
        'Stock Test Source Location'
    ),
    (
        v_destination_id,
        v_workspace_id,
        v_warehouse_id,
        'T023-STK-B',
        'Stock Test Destination Location'
    );

    -- ========================================================
    -- TEST 01: REGISTER ITEM WITH OPENING STOCK
    -- ========================================================

    v_registration := public.register_inventory_item(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        jsonb_build_object(
            'name', 'Stock Lifecycle Test Item',
            'sku', 'TEST-023-STOCK',
            'categoryId', v_category_id,
            'unitId', v_unit_id,
            'unitCost', 5,
            'currencyCode', 'USD',
            'reorderLevel', 0,
            'supplierName', '',
            'notes', 'Temporary stock lifecycle test item',
            'registrationMode', 'manual',
            'openingQuantity', 10,
            'openingLocationId', v_location_id,
            'lotCode', 'TEST-023-STOCK-LOT',
            'supplierLotCode', 'TEST-SUPPLIER',
            'lotNotes', 'Temporary stock test lot'
        )
    );

    v_item_id := (v_registration->>'itemId')::uuid;
    v_lot_id := (v_registration->>'openingLotId')::uuid;

    IF v_item_id IS NULL OR v_lot_id IS NULL THEN
        RAISE EXCEPTION
            'TEST 01 FAILED: Item or lot identity missing.';
    END IF;

    SELECT COALESCE(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id
      AND location_id = v_location_id
      AND lot_id = v_lot_id;

    IF v_quantity <> 10 THEN
        RAISE EXCEPTION
            'TEST 01 FAILED: Opening stock mismatch.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 01: Item registered with 10 units of opening stock.';

    -- ========================================================
    -- TESTS 02-06: STOCK AND DEPENDENCY ARCHIVE PROTECTION
    -- ========================================================

    FOREACH v_record_type IN ARRAY ARRAY[
        'item',
        'category',
        'unit',
        'warehouse',
        'location'
    ]
    LOOP

        v_record_id := CASE v_record_type
            WHEN 'item' THEN v_item_id
            WHEN 'category' THEN v_category_id
            WHEN 'unit' THEN v_unit_id
            WHEN 'warehouse' THEN v_warehouse_id
            WHEN 'location' THEN v_location_id
        END;

        BEGIN

            PERFORM public.archive_inventory_record(
                v_workspace_id,
                v_actor_id,
                v_session_id,
                gen_random_uuid(),
                v_record_type,
                v_record_id,
                'Invalid archive with operational dependencies',
                0
            );

            RAISE EXCEPTION
                'Archive incorrectly accepted for %.',
                v_record_type;

        EXCEPTION
            WHEN SQLSTATE '55000' THEN
                NULL;
        END;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Archive protected for %.',
            v_tests,
            v_record_type;

    END LOOP;

    -- ========================================================
    -- TEST 07: LOT STOCK PROTECTION
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_lot_id,
            'Invalid lot archive with stock',
            0
        );

        RAISE EXCEPTION
            'TEST 07 FAILED: Lot with stock archived.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 07: Lot containing stock cannot be archived.';

    -- ========================================================
    -- TEST 08: FAILED OPERATIONS PRESERVE STOCK
    -- ========================================================

    SELECT COALESCE(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_quantity <> 10 THEN
        RAISE EXCEPTION
            'TEST 08 FAILED: Stock changed during rejected operations.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations
        WHERE workspace_id = v_workspace_id
    ) THEN
        RAISE EXCEPTION
            'TEST 08 FAILED: Rejected operations created history.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 08: Rejected operations preserved stock and history.';

    -- ========================================================
    -- TEST 09: ARCHIVE EMPTY DESTINATION LOCATION
    -- ========================================================

    v_result := public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'location',
        v_destination_id,
        'Archive empty destination',
        0
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 09 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 09: Empty destination location archived.';

    -- ========================================================
    -- TEST 10: TRANSFER TO ARCHIVED DESTINATION REJECTED
    -- ========================================================

    BEGIN

        PERFORM public.transfer_inventory_stock(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_item_id,
            v_location_id,
            v_destination_id,
            v_lot_id,
            2,
            'Invalid transfer to archived destination'
        );

        RAISE EXCEPTION
            'TEST 10 FAILED: Transfer to archived location accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000'
          OR SQLSTATE '22023'
          OR SQLSTATE 'P0002'
        THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 10: Transfer to archived location rejected.';

    -- ========================================================
    -- TEST 11: RESTORE DESTINATION LOCATION
    -- ========================================================

    v_result := public.restore_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'location',
        v_destination_id,
        'Restore destination location',
        1
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN
        RAISE EXCEPTION 'TEST 11 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 11: Destination location restored.';

    -- ========================================================
    -- TEST 12: VALID STOCK TRANSFER
    -- ========================================================

    PERFORM public.transfer_inventory_stock(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        v_item_id,
        v_location_id,
        v_destination_id,
        v_lot_id,
        2,
        'Transfer to restored destination'
    );

    SELECT COALESCE(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id
      AND location_id = v_location_id;

    IF v_quantity <> 8 THEN
        RAISE EXCEPTION
            'TEST 12 FAILED: Source quantity mismatch.';
    END IF;

    SELECT COALESCE(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id
      AND location_id = v_destination_id;

    IF v_quantity <> 2 THEN
        RAISE EXCEPTION
            'TEST 12 FAILED: Destination quantity mismatch.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 12: Valid transfer preserved total stock.';

    -- ========================================================
    -- TEST 13: RETURN STOCK TO SOURCE
    -- ========================================================

    PERFORM public.transfer_inventory_stock(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        v_item_id,
        v_destination_id,
        v_location_id,
        v_lot_id,
        2,
        'Return stock to original location'
    );

    SELECT COALESCE(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id
      AND location_id = v_location_id;

    IF v_quantity <> 10 THEN
        RAISE EXCEPTION 'TEST 13 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 13: Stock returned to source location.';

    -- ========================================================
    -- TEST 14: ZERO-BALANCE LOCATION ARCHIVE
    -- ========================================================

    v_result := public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'location',
        v_destination_id,
        'Archive location with zero balance',
        2
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 14 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 14: Zero-balance location archived.';

    -- ========================================================
    -- TEST 15: HISTORICAL STOCK PROTECTS DELETION
    -- ========================================================

    BEGIN

        PERFORM public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'location',
            v_destination_id,
            'Invalid deletion of historical location',
            3
        );

        RAISE EXCEPTION
            'TEST 15 FAILED: Historical location deleted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 15: Zero-balance location retains historical protection.';

    -- ========================================================
    -- TEST 16: STOCK MOVEMENT HISTORY PRESERVED
    -- ========================================================

    SELECT count(*)
    INTO v_movement_count
    FROM public.inventory_stock_movements
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_movement_count <> 5 THEN
        RAISE EXCEPTION
            'TEST 16 FAILED: Expected 5 movements, found %.',
            v_movement_count;
    END IF;

    SELECT COALESCE(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_quantity <> 10 THEN
        RAISE EXCEPTION
            'TEST 16 FAILED: Total stock mismatch.';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.inventory_stock_transfers
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_count <> 2 THEN
        RAISE EXCEPTION
            'TEST 16 FAILED: Transfer history mismatch.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 16: Stock quantities and movement history preserved.';

    -- ========================================================
    -- TEST 17: AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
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
        FROM public.inventory_registration_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_material_profile_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'TEST 17 FAILED: Residual transaction authorizations.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 17: All transaction authorizations cleared.';

    IF v_tests <> 17 THEN
        RAISE EXCEPTION
            'Unexpected stock protection test count: %.',
            v_tests;
    END IF;

    RAISE NOTICE
        'PASS: All % stock protection tests.',
        v_tests;

END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 18: Deferred stock and lifecycle integrity.

ROLLBACK;

\echo PASS: All stock protection test changes rolled back.
\echo PASS: Migration 023 stock protection suite completed.