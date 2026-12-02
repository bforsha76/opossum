-- ============================================================
-- OPOSSUM CORE
-- Migration 024 Legacy Inventory Compatibility Tests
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
        WHERE version = '024'
    ) THEN
        RAISE EXCEPTION 'Migration 024 is required.';
    END IF;

END;
$$;


-- ============================================================
-- LEGACY ARCHIVED INVENTORY RESTORATION
-- ============================================================

DO $$
DECLARE

    v_actor_id uuid := gen_random_uuid();
    v_session_id uuid := gen_random_uuid();

    v_legacy record;

    v_result jsonb;

    v_balance_before jsonb;
    v_balance_after jsonb;

    v_movements_before jsonb;
    v_movements_after jsonb;

    v_transfers_before jsonb;
    v_transfers_after jsonb;

    v_registration_before jsonb;
    v_registration_after jsonb;

    v_item_before jsonb;
    v_item_after jsonb;

    v_quantity_before numeric;
    v_quantity_after numeric;

    v_revision bigint;

    v_legacy_count integer := 0;

    v_tests integer := 0;

BEGIN

    -- Create dedicated temporary authentication.

    INSERT INTO public.users (
        id,
        email,
        display_name,
        status,
        email_verified_at
    )
    VALUES (
        v_actor_id,
        'migration024-legacy-' || v_actor_id ||
            '@example.invalid',
        'Migration 024 Legacy Compatibility User',
        'active',
        clock_timestamp()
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


    -- Identify previously archived items containing stock.

    FOR v_legacy IN

        SELECT
            i.workspace_id,
            i.record_id,
            i.reference_number

        FROM public.inventory_items i

        JOIN public.opossum_records r
          ON r.workspace_id = i.workspace_id
         AND r.id = i.record_id

        WHERE r.lifecycle_status = 'archived'

          AND EXISTS (
              SELECT 1
              FROM public.inventory_stock_balances b
              WHERE b.workspace_id = i.workspace_id
                AND b.item_id = i.record_id
                AND b.quantity <> 0
          )

        ORDER BY i.workspace_id, i.record_id

    LOOP

        v_legacy_count := v_legacy_count + 1;

        RAISE NOTICE
            'Testing legacy archived item %.',
            v_legacy.reference_number;


        -- Temporary owner membership in the isolated database.

        INSERT INTO public.workspace_members (
            workspace_id,
            user_id,
            role,
            status
        )
        VALUES (
            v_legacy.workspace_id,
            v_actor_id,
            'owner',
            'active'
        )
        ON CONFLICT (workspace_id, user_id)
        DO NOTHING;


        -- Capture exact historical item contents.

        SELECT to_jsonb(i)
        INTO v_item_before
        FROM public.inventory_items i
        WHERE i.workspace_id = v_legacy.workspace_id
          AND i.record_id = v_legacy.record_id;


        SELECT coalesce(
            jsonb_agg(to_jsonb(b) ORDER BY to_jsonb(b)::text),
            '[]'::jsonb
        )
        INTO v_balance_before
        FROM public.inventory_stock_balances b
        WHERE b.workspace_id = v_legacy.workspace_id
          AND b.item_id = v_legacy.record_id;


        SELECT coalesce(
            jsonb_agg(to_jsonb(m) ORDER BY to_jsonb(m)::text),
            '[]'::jsonb
        )
        INTO v_movements_before
        FROM public.inventory_stock_movements m
        WHERE m.workspace_id = v_legacy.workspace_id
          AND m.item_id = v_legacy.record_id;


        SELECT coalesce(
            jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),
            '[]'::jsonb
        )
        INTO v_transfers_before
        FROM public.inventory_stock_transfers t
        WHERE t.workspace_id = v_legacy.workspace_id
          AND t.item_id = v_legacy.record_id;


        SELECT coalesce(
            jsonb_agg(to_jsonb(reg) ORDER BY to_jsonb(reg)::text),
            '[]'::jsonb
        )
        INTO v_registration_before
        FROM public.inventory_item_registrations reg
        WHERE reg.workspace_id = v_legacy.workspace_id
          AND reg.item_id = v_legacy.record_id;


        SELECT coalesce(sum(quantity), 0)
        INTO v_quantity_before
        FROM public.inventory_stock_balances
        WHERE workspace_id = v_legacy.workspace_id
          AND item_id = v_legacy.record_id;


        SELECT coalesce(max(resulting_revision), 0)
        INTO v_revision
        FROM public.inventory_lifecycle_operations
        WHERE workspace_id = v_legacy.workspace_id
          AND record_type = 'item'
          AND record_id = v_legacy.record_id;


        -- ====================================================
        -- LEGACY WORKSPACE INITIALIZATION COMPATIBILITY
        -- ====================================================

        IF NOT EXISTS (
            SELECT 1
            FROM public.inventory_workspace_initializations
            WHERE workspace_id = v_legacy.workspace_id
        ) THEN

            -- Confirm lifecycle authorization correctly rejects
            -- operations before workspace initialization.

            BEGIN

                PERFORM public.restore_inventory_record(
                    v_legacy.workspace_id,
                    v_actor_id,
                    v_session_id,
                    gen_random_uuid(),
                    'item',
                    v_legacy.record_id,
                    'Pre-initialization rejection test',
                    v_revision
                );

                RAISE EXCEPTION
                    'Uninitialized workspace accepted restoration.';

            EXCEPTION

                WHEN SQLSTATE '55000' THEN

                    IF SQLERRM IS DISTINCT FROM
                        'Inventory workspace has not been initialized.'
                    THEN
                        RAISE;
                    END IF;

            END;

            RAISE NOTICE
                'PASS: Uninitialized workspace lifecycle protection verified.';


            -- Initialize through the authorized application function.

            PERFORM public.initialize_inventory_workspace(
                v_legacy.workspace_id,
                v_actor_id,
                v_session_id
            );

            IF NOT EXISTS (
                SELECT 1
                FROM public.inventory_workspace_initializations
                WHERE workspace_id = v_legacy.workspace_id
            ) THEN

                RAISE EXCEPTION
                    'Legacy workspace initialization failed.';

            END IF;

            RAISE NOTICE
                'PASS: Legacy inventory workspace initialized.';

        ELSE

            RAISE NOTICE
                'PASS: Legacy inventory workspace already initialized.';

        END IF;


        -- ====================================================
        -- TEST A: LEGACY RESTORATION
        -- ====================================================

        v_result :=
            public.restore_inventory_record(
                v_legacy.workspace_id,
                v_actor_id,
                v_session_id,
                gen_random_uuid(),
                'item',
                v_legacy.record_id,
                'Legacy inventory compatibility restoration',
                v_revision
            );

        IF v_result->>'resultingStatus'
            IS DISTINCT FROM 'active'
        THEN

            RAISE EXCEPTION
                'Legacy restoration result mismatch.';

        END IF;

        v_revision := v_revision + 1;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Legacy item restored.',
            v_tests;


        -- ====================================================
        -- TEST B: PHYSICAL LIFECYCLE STATE
        -- ====================================================

        IF NOT EXISTS (
            SELECT 1
            FROM public.opossum_records
            WHERE workspace_id = v_legacy.workspace_id
              AND id = v_legacy.record_id
              AND lifecycle_status = 'active'
              AND archived_at IS NULL
              AND deleted_at IS NULL
        ) THEN

            RAISE EXCEPTION
                'Legacy physical lifecycle state mismatch.';

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Restored CORE state verified.',
            v_tests;


        -- ====================================================
        -- TEST C: STOCK BALANCE PRESERVATION
        -- ====================================================

        SELECT coalesce(
            jsonb_agg(to_jsonb(b) ORDER BY to_jsonb(b)::text),
            '[]'::jsonb
        )
        INTO v_balance_after
        FROM public.inventory_stock_balances b
        WHERE b.workspace_id = v_legacy.workspace_id
          AND b.item_id = v_legacy.record_id;

        IF v_balance_after IS DISTINCT FROM v_balance_before THEN

            RAISE EXCEPTION
                'Legacy restoration modified stock balances.';

        END IF;

        SELECT coalesce(sum(quantity), 0)
        INTO v_quantity_after
        FROM public.inventory_stock_balances
        WHERE workspace_id = v_legacy.workspace_id
          AND item_id = v_legacy.record_id;

        IF v_quantity_after IS DISTINCT FROM v_quantity_before THEN

            RAISE EXCEPTION
                'Legacy restoration modified stock quantity.';

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Historical stock balances preserved.',
            v_tests;


        -- ====================================================
        -- TEST D: STOCK MOVEMENT HISTORY PRESERVATION
        -- ====================================================

        SELECT coalesce(
            jsonb_agg(to_jsonb(m) ORDER BY to_jsonb(m)::text),
            '[]'::jsonb
        )
        INTO v_movements_after
        FROM public.inventory_stock_movements m
        WHERE m.workspace_id = v_legacy.workspace_id
          AND m.item_id = v_legacy.record_id;

        IF v_movements_after
            IS DISTINCT FROM v_movements_before
        THEN

            RAISE EXCEPTION
                'Legacy restoration modified movement history.';

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Stock movement history preserved.',
            v_tests;


        -- ====================================================
        -- TEST E: TRANSFER HISTORY PRESERVATION
        -- ====================================================

        SELECT coalesce(
            jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),
            '[]'::jsonb
        )
        INTO v_transfers_after
        FROM public.inventory_stock_transfers t
        WHERE t.workspace_id = v_legacy.workspace_id
          AND t.item_id = v_legacy.record_id;

        IF v_transfers_after
            IS DISTINCT FROM v_transfers_before
        THEN

            RAISE EXCEPTION
                'Legacy restoration modified transfer history.';

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Stock transfer history preserved.',
            v_tests;


        -- ====================================================
        -- TEST F: REGISTRATION HISTORY PRESERVATION
        -- ====================================================

        SELECT coalesce(
            jsonb_agg(to_jsonb(reg) ORDER BY to_jsonb(reg)::text),
            '[]'::jsonb
        )
        INTO v_registration_after
        FROM public.inventory_item_registrations reg
        WHERE reg.workspace_id = v_legacy.workspace_id
          AND reg.item_id = v_legacy.record_id;

        IF v_registration_after
            IS DISTINCT FROM v_registration_before
        THEN

            RAISE EXCEPTION
                'Legacy restoration modified registration history.';

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Registration history preserved.',
            v_tests;


        -- ====================================================
        -- TEST G: INVENTORY DATA PRESERVATION
        -- ====================================================

        SELECT to_jsonb(i)
        INTO v_item_after
        FROM public.inventory_items i
        WHERE i.workspace_id = v_legacy.workspace_id
          AND i.record_id = v_legacy.record_id;

        IF (v_item_after - 'updated_at')
            IS DISTINCT FROM
            (v_item_before - 'updated_at')
        THEN

            RAISE EXCEPTION
                'Legacy restoration modified inventory item data.';

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Item identity and measurement data preserved.',
            v_tests;


        -- ====================================================
        -- TEST H: RE-ARCHIVE WITH STOCK REJECTED
        -- ====================================================

        BEGIN

            PERFORM public.archive_inventory_record(
                v_legacy.workspace_id,
                v_actor_id,
                v_session_id,
                gen_random_uuid(),
                'item',
                v_legacy.record_id,
                'Invalid re-archive of legacy stock item',
                v_revision
            );

            RAISE EXCEPTION
                'Legacy item with stock incorrectly re-archived.';

        EXCEPTION

            WHEN SQLSTATE '55000' THEN
                NULL;

        END;

        IF NOT EXISTS (
            SELECT 1
            FROM public.opossum_records
            WHERE workspace_id = v_legacy.workspace_id
              AND id = v_legacy.record_id
              AND lifecycle_status = 'active'
        ) THEN

            RAISE EXCEPTION
                'Rejected archive changed legacy lifecycle state.';

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Restored item cannot be re-archived with stock.',
            v_tests;

    END LOOP;


    IF v_legacy_count <> 6 THEN

        RAISE EXCEPTION
            'Expected six legacy archived stock items; found %.',
            v_legacy_count;

    END IF;

    IF v_tests <> 48 THEN

        RAISE EXCEPTION
            'Unexpected legacy compatibility test count: %.',
            v_tests;

    END IF;

    RAISE NOTICE
        'PASS: All % legacy item compatibility tests.',
        v_tests;

END;
$$;


-- ============================================================
-- SYNTHETIC STOCK DEPLETION AND ARCHIVED POSTING TESTS
-- ============================================================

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

    v_registration jsonb;
    v_result jsonb;

    v_quantity numeric;
    v_count bigint;

    v_tests integer := 0;

BEGIN

    INSERT INTO public.users (
        id,
        email,
        display_name,
        status,
        email_verified_at
    )
    VALUES (
        v_actor_id,
        'migration024-depletion-' || v_actor_id ||
            '@example.invalid',
        'Migration 024 Stock Depletion User',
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
        'Migration 024 Stock Depletion Workspace',
        'migration024-depletion-' || v_workspace_id,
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

    INSERT INTO public.inventory_categories (
        id,
        workspace_id,
        name
    )
    VALUES (
        v_category_id,
        v_workspace_id,
        'Stock Depletion Test Category'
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
        'T024-DEP',
        'Stock Depletion Test Unit'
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
        'T024-DEP-WH',
        'Stock Depletion Warehouse'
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
        'T024-DEP-LOC',
        'Stock Depletion Location'
    );


    -- ========================================================
    -- TEST 01: REGISTER ITEM WITH OPENING STOCK
    -- ========================================================

    v_registration :=
        public.register_inventory_item(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            jsonb_build_object(
                'name', 'Stock Depletion Test Item',
                'sku', 'TEST-024-DEPLETION',
                'categoryId', v_category_id,
                'unitId', v_unit_id,
                'unitCost', 5,
                'currencyCode', 'USD',
                'reorderLevel', 0,
                'supplierName', '',
                'notes', 'Temporary stock depletion test',
                'registrationMode', 'manual',
                'openingQuantity', 10,
                'openingLocationId', v_location_id
            )
        );

    v_item_id := (v_registration->>'itemId')::uuid;

    SELECT coalesce(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_item_id IS NULL OR v_quantity <> 10 THEN

        RAISE EXCEPTION
            'Opening stock registration failed.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 01: Synthetic item registered with opening stock.';


    -- ========================================================
    -- TEST 02: STOCK DEPLETION
    -- ========================================================

    v_result :=
        public.post_inventory_stock(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_item_id,
            v_location_id,
            NULL::uuid,
            'adjustment',
            0,
            'Controlled stock depletion test'
        );

    SELECT coalesce(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_quantity <> 0 THEN

        RAISE EXCEPTION
            'Stock depletion did not produce a zero balance.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 02: Inventory stock reduced to zero.';


    -- ========================================================
    -- TEST 03: ARCHIVE DEPLETED ITEM
    -- ========================================================

    v_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_item_id,
            'Archive depleted inventory item',
            0
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN

        RAISE EXCEPTION
            'Zero-stock item archive failed.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 03: Zero-stock item archived.';


    -- ========================================================
    -- TEST 04: STOCK POSTING AGAINST ARCHIVED ITEM
    -- ========================================================

    BEGIN

        PERFORM public.post_inventory_stock(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_item_id,
            v_location_id,
            NULL::uuid,
            'adjustment',
            5,
            'Invalid posting to archived item'
        );

        RAISE EXCEPTION
            'Archived item incorrectly accepted stock posting.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Inventory item is not active.'
            THEN

                RAISE;

            END IF;

    END;

    SELECT coalesce(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_quantity <> 0 THEN

        RAISE EXCEPTION
            'Rejected archived item posting modified stock.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 04: Archived item stock posting rejected.';


    -- ========================================================
    -- TEST 05: HISTORICAL ITEM DELETION PROTECTION
    -- ========================================================

    BEGIN

        PERFORM public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_item_id,
            'Invalid deletion of historical stock item',
            1
        );

        RAISE EXCEPTION
            'Historical inventory item incorrectly deleted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 05: Historical item deletion rejected.';


    -- ========================================================
    -- TEST 06: STOCK MOVEMENT HISTORY PRESERVATION
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_stock_movements
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_count <> 2 THEN

        RAISE EXCEPTION
            'Expected two historical stock movements; found %.',
            v_count;

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 06: Opening and depletion movements preserved.';


    -- ========================================================
    -- TEST 07: RESTORE DEPLETED ITEM
    -- ========================================================

    v_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_item_id,
            'Restore depleted item',
            1
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN

        RAISE EXCEPTION
            'Depleted item restoration failed.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 07: Depleted item restored.';


    -- ========================================================
    -- TEST 08: STOCK POSTING AFTER RESTORATION
    -- ========================================================

    PERFORM public.post_inventory_stock(
        v_workspace_id,
        v_actor_id,
        v_session_id,
        gen_random_uuid(),
        v_item_id,
        v_location_id,
        NULL::uuid,
        'adjustment',
        5,
        'Valid posting after item restoration'
    );

    SELECT coalesce(sum(quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_quantity <> 5 THEN

        RAISE EXCEPTION
            'Restored item stock posting failed.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 08: Restored item accepts valid stock postings.';


    -- ========================================================
    -- TEST 09: AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
        SELECT 1 FROM public.inventory_post_authorizations
    )
    OR EXISTS (
        SELECT 1 FROM public.inventory_operation_authorizations
    )
    OR EXISTS (
        SELECT 1 FROM public.inventory_initialization_authorizations
    )
    OR EXISTS (
        SELECT 1 FROM public.inventory_registration_authorizations
    )
    OR EXISTS (
        SELECT 1 FROM public.inventory_material_profile_authorizations
    )
    OR EXISTS (
        SELECT 1 FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'Residual inventory transaction authorizations.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 09: All inventory authorizations cleared.';

    IF v_tests <> 9 THEN

        RAISE EXCEPTION
            'Unexpected stock depletion test count.';

    END IF;

    RAISE NOTICE
        'PASS: All nine synthetic stock depletion tests.';

END;
$$;


SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS: Deferred transaction integrity verified.

ROLLBACK;

\echo PASS: All legacy compatibility test changes rolled back.
\echo PASS: Migration 024 legacy compatibility suite completed.