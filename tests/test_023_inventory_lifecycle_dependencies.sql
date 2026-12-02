-- ============================================================
-- OPOSSUM CORE
-- Migration 023 Extended Functional Lifecycle Tests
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

    v_item_id uuid;
    v_lot_id uuid := gen_random_uuid();

    v_request_id uuid;
    v_record_id uuid;
    v_record_type text;

    v_registration jsonb;
    v_result jsonb;
    v_replay jsonb;

    v_tests integer := 0;
    v_count bigint;

BEGIN

    -- ========================================================
    -- CREATE DEDICATED AUTHENTICATION FIXTURES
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
        'migration023-deps-' || v_actor_id || '@example.invalid',
        'Migration 023 Dependency Test User',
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
        'Migration 023 Dependency Test Workspace',
        'migration023-deps-' || v_workspace_id,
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
            sha256(convert_to(v_session_id::text, 'UTF8')),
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
        'PASS: Dedicated authenticated workspace initialized.';

    -- ========================================================
    -- CREATE DEDICATED CONFIGURATION RECORDS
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
        'Lifecycle Test Category',
        'Temporary automated test category'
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
        'T023',
        'Lifecycle Test Unit'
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
        'T023-WH',
        'Lifecycle Test Warehouse'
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
        'T023-LOC',
        'Lifecycle Test Location'
    );

    -- ========================================================
    -- TEST 01: WAREHOUSE WITH ACTIVE LOCATION
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'warehouse',
            v_warehouse_id,
            'Warehouse dependency test',
            0
        );

        RAISE EXCEPTION
            'TEST 01 FAILED: Warehouse archive accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 01: Warehouse with active location protected.';

    -- ========================================================
    -- TEST 02: ARCHIVE LOCATION
    -- ========================================================

    v_result := public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'location',
        v_location_id,
        'Archive empty location',
        0
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 02 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 02: Empty location archived.';

    -- ========================================================
    -- TEST 03: ARCHIVE WAREHOUSE
    -- ========================================================

    v_result := public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'warehouse',
        v_warehouse_id,
        'Archive empty warehouse',
        0
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 03 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 03: Empty warehouse archived.';

    -- ========================================================
    -- TEST 04: LOCATION RESTORE WITH ARCHIVED WAREHOUSE
    -- ========================================================

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'location',
            v_location_id,
            'Invalid location restoration',
            1
        );

        RAISE EXCEPTION
            'TEST 04 FAILED: Invalid restoration accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 04: Archived warehouse blocks location restore.';

    -- ========================================================
    -- TEST 05: WAREHOUSE DELETION WITH DEPENDENT LOCATION
    -- ========================================================

    BEGIN

        PERFORM public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'warehouse',
            v_warehouse_id,
            'Invalid warehouse deletion',
            1
        );

        RAISE EXCEPTION
            'TEST 05 FAILED: Dependent warehouse deleted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 05: Warehouse deletion dependency enforced.';

    -- ========================================================
    -- TEST 06: RESTORE WAREHOUSE
    -- ========================================================

    v_result := public.restore_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'warehouse',
        v_warehouse_id,
        'Restore warehouse',
        1
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN
        RAISE EXCEPTION 'TEST 06 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 06: Warehouse restored.';

    -- ========================================================
    -- TEST 07: RESTORE LOCATION
    -- ========================================================

    v_result := public.restore_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'location',
        v_location_id,
        'Restore location',
        1
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN
        RAISE EXCEPTION 'TEST 07 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 07: Location restored.';

    -- ========================================================
    -- TEST 08: REGISTER DEFERRED INVENTORY ITEM
    -- ========================================================

    v_registration := public.register_inventory_item(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        jsonb_build_object(
            'name', 'Lifecycle Dependency Test Item',
            'sku', 'TEST-023',
            'categoryId', v_category_id,
            'unitId', v_unit_id,
            'unitCost', 0,
            'currencyCode', 'USD',
            'reorderLevel', 0,
            'supplierName', '',
            'notes', 'Temporary lifecycle test item',
            'registrationMode', 'deferred',
            'openingQuantity', 0
        )
    );

    v_item_id := (v_registration->>'itemId')::uuid;

    IF v_item_id IS NULL THEN
        RAISE EXCEPTION 'TEST 08 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 08: Inventory registration compatible.';

    -- ========================================================
    -- TEST 09: ACTIVE ITEM CATEGORY DEPENDENCY
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Invalid category archive',
            0
        );

        RAISE EXCEPTION
            'TEST 09 FAILED: Category archive accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 09: Active item protects its category.';

    -- ========================================================
    -- TEST 10: ACTIVE ITEM UNIT DEPENDENCY
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'unit',
            v_unit_id,
            'Invalid unit archive',
            0
        );

        RAISE EXCEPTION
            'TEST 10 FAILED: Unit archive accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 10: Active item protects its unit.';

    -- ========================================================
    -- CREATE INVENTORY LOT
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
        'TEST-023-LOT',
        'TEST-SUPPLIER-LOT',
        'Temporary lifecycle test lot'
    );

    -- ========================================================
    -- TEST 11: ACTIVE LOT BLOCKS ITEM ARCHIVE
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_item_id,
            'Invalid item archive',
            0
        );

        RAISE EXCEPTION
            'TEST 11 FAILED: Item archive accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 11: Active lot blocks item archive.';

    -- ========================================================
    -- TEST 12: ARCHIVE LOT
    -- ========================================================

    v_result := public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'lot',
        v_lot_id,
        'Archive empty lot',
        0
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 12 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 12: Empty lot archived.';

    -- ========================================================
    -- TEST 13: ARCHIVE ITEM
    -- ========================================================

    v_result := public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'item',
        v_item_id,
        'Archive empty inventory item',
        0
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 13 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 13: Empty item archived.';

    -- ========================================================
    -- TEST 14: ARCHIVED ITEM BLOCKS LOT RESTORE
    -- ========================================================

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'lot',
            v_lot_id,
            'Invalid lot restoration',
            1
        );

        RAISE EXCEPTION
            'TEST 14 FAILED: Lot restoration accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 14: Archived item blocks lot restoration.';

    -- ========================================================
    -- TEST 15: REGISTRATION HISTORY PROTECTS ITEM
    -- ========================================================

    BEGIN

        PERFORM public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_item_id,
            'Invalid registered item deletion',
            1
        );

        RAISE EXCEPTION
            'TEST 15 FAILED: Registered item deleted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 15: Registered item deletion prevented.';

    -- ========================================================
    -- TEST 16: ARCHIVE CATEGORY
    -- ========================================================

    v_result := public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'category',
        v_category_id,
        'Archive unused operational category',
        0
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 16 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 16: Category archived.';

    -- ========================================================
    -- TEST 17: ARCHIVE UNIT
    -- ========================================================

    v_result := public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'unit',
        v_unit_id,
        'Archive unused operational unit',
        0
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 17 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 17: Unit archived.';

    -- ========================================================
    -- TEST 18: ARCHIVED DEPENDENCIES BLOCK ITEM RESTORE
    -- ========================================================

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_item_id,
            'Invalid item restoration',
            1
        );

        RAISE EXCEPTION
            'TEST 18 FAILED: Item restoration accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 18: Archived dependencies block item restore.';

    -- ========================================================
    -- TEST 19: RESTORE CATEGORY AND UNIT
    -- ========================================================

    FOREACH v_record_type IN ARRAY ARRAY[
        'category',
        'unit'
    ]
    LOOP

        v_record_id := CASE v_record_type
            WHEN 'category' THEN v_category_id
            WHEN 'unit' THEN v_unit_id
        END;

        v_result := public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_record_type,
            v_record_id,
            'Restore inventory dependency',
            1
        );

        IF v_result->>'resultingStatus'
            IS DISTINCT FROM 'active'
        THEN
            RAISE EXCEPTION 'TEST 19 FAILED.';
        END IF;

    END LOOP;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 19: Category and unit restored.';

    -- ========================================================
    -- TEST 20: RESTORE ITEM
    -- ========================================================

    v_result := public.restore_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'item',
        v_item_id,
        'Restore inventory item',
        1
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN
        RAISE EXCEPTION 'TEST 20 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 20: Item restored.';

    -- ========================================================
    -- TEST 21: RESTORE LOT
    -- ========================================================

    v_result := public.restore_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'lot',
        v_lot_id,
        'Restore inventory lot',
        1
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN
        RAISE EXCEPTION 'TEST 21 FAILED.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 21: Lot restored.';

    -- ========================================================
    -- TEST 22: PERMANENT DELETION OF UNUSED LOT
    -- ========================================================

    PERFORM public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'lot',
        v_lot_id,
        'Archive unused lot for deletion',
        2
    );

    v_request_id := gen_random_uuid();

    v_result := public.delete_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        v_request_id,
        'lot',
        v_lot_id,
        'Permanently delete unused lot',
        3
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'deleted'
       OR EXISTS (
           SELECT 1
           FROM public.inventory_lots
           WHERE workspace_id = v_workspace_id
             AND id = v_lot_id
       )
    THEN
        RAISE EXCEPTION 'TEST 22 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 22: Eligible lot permanently deleted.';

    -- ========================================================
    -- TEST 23: PERMANENT DELETION REPLAY
    -- ========================================================

    v_replay := public.delete_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        v_request_id,
        'lot',
        v_lot_id,
        'Permanently delete unused lot',
        3
    );

    IF v_replay IS DISTINCT FROM (
        v_result || jsonb_build_object('replayed', true)
    ) THEN
        RAISE EXCEPTION 'TEST 23 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 23: Permanent deletion replay successful.';

    -- ========================================================
    -- TEST 24: DELETED LOT IDENTITY REUSE
    -- ========================================================

    BEGIN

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
            'REUSED-LOT',
            '',
            ''
        );

        RAISE EXCEPTION
            'TEST 24 FAILED: Deleted lot identity reused.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 24: Deleted lot identity reuse prevented.';

    -- ========================================================
    -- TEST 25: PERMANENT LOCATION DELETION
    -- ========================================================

    PERFORM public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'location',
        v_location_id,
        'Archive unused location',
        2
    );

    v_result := public.delete_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'location',
        v_location_id,
        'Delete unused location',
        3
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'deleted'
       OR EXISTS (
           SELECT 1
           FROM public.inventory_locations
           WHERE workspace_id = v_workspace_id
             AND id = v_location_id
       )
    THEN
        RAISE EXCEPTION 'TEST 25 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 25: Eligible location permanently deleted.';

    -- ========================================================
    -- TEST 26: PERMANENT WAREHOUSE DELETION
    -- ========================================================

    PERFORM public.archive_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'warehouse',
        v_warehouse_id,
        'Archive unused warehouse',
        2
    );

    v_result := public.delete_inventory_record(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        'warehouse',
        v_warehouse_id,
        'Delete unused warehouse',
        3
    );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'deleted'
       OR EXISTS (
           SELECT 1
           FROM public.inventory_warehouses
           WHERE workspace_id = v_workspace_id
             AND id = v_warehouse_id
       )
    THEN
        RAISE EXCEPTION 'TEST 26 FAILED.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 26: Eligible warehouse permanently deleted.';

    -- ========================================================
    -- TEST 27: AUDIT HISTORY AND AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations h
        WHERE h.workspace_id = v_workspace_id
          AND NOT EXISTS (
              SELECT 1
              FROM public.opossum_audit_log a
              WHERE a.id = h.id
                AND a.workspace_id = h.workspace_id
                AND a.actor_user_id = h.actor_user_id
                AND a.record_id = h.record_id
                AND a.module_key = 'inventory'
                AND a.action =
                    'inventory.lifecycle.' || h.operation_kind
                AND a.created_at = h.created_at
                AND a.new_data = h.operation_result
          )
    ) THEN
        RAISE EXCEPTION 'TEST 27 FAILED: Audit mismatch.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN
        RAISE EXCEPTION
            'TEST 27 FAILED: Residual authorizations.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 27: Audit integrity and authorization cleanup.';

    IF v_tests <> 27 THEN
        RAISE EXCEPTION
            'Unexpected test count: %.',
            v_tests;
    END IF;

    RAISE NOTICE
        'PASS: All % extended functional tests.',
        v_tests;

END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 28: Deferred transaction integrity.

ROLLBACK;

\echo PASS: All extended functional test changes rolled back.
\echo PASS: Migration 023 extended functional suite completed.