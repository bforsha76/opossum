-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- MIGRATION 021
-- Advanced Mathematical Registration Boundary Tests
--
-- Isolated migration test database only.
-- All temporary QA records rolled back.
-- ============================================================

\set ON_ERROR_STOP on

BEGIN;


-- ============================================================
-- SECTION 01: DATABASE SAFETY
-- ============================================================

DO $$
BEGIN

    IF current_database()
        IS DISTINCT FROM 'opossum_dev_migration_test'

    OR host(inet_server_addr())
        IS DISTINCT FROM '127.0.0.1'

    OR inet_server_port()
        IS DISTINCT FROM 5432

    THEN

        RAISE EXCEPTION
            'Unsafe mathematical boundary test database.';

    END IF;


    IF NOT EXISTS (

        SELECT 1
        FROM public.schema_migrations
        WHERE version = '021'

    ) THEN

        RAISE EXCEPTION
            'Migration 021 is not installed.';

    END IF;


    RAISE NOTICE
        'PASS: Isolated Migration 021 database verified.';

END;
$$;


-- ============================================================
-- SECTION 02: ADVANCED CALCULATED REGISTRATION TESTS
-- ============================================================

DO $$
DECLARE

    v_workspace uuid := gen_random_uuid();

    v_owner uuid := gen_random_uuid();

    v_session uuid := gen_random_uuid();

    v_category uuid;

    v_unit uuid;

    v_location uuid;

    v_profile uuid;

    v_request uuid;

    v_result jsonb;

    v_payload jsonb;

    v_snapshot jsonb;

    v_test record;

    v_actual_state text;

    v_success_count integer := 0;

    v_rejection_count integer := 0;

    v_counter bigint;

    v_count bigint;

    v_item uuid;

    v_movement uuid;

    v_registration uuid;

    v_before jsonb;

    v_after jsonb;

BEGIN

    -- ========================================================
    -- CREATE AUTHENTICATED QA WORKSPACE
    -- ========================================================

    INSERT INTO public.users (
        id,
        email,
        display_name
    )
    VALUES (
        v_owner,
        v_owner::text || '@example.invalid',
        'Inventory 021 Boundary QA'
    );


    INSERT INTO public.workspaces (
        id,
        name,
        slug
    )
    VALUES (
        v_workspace,
        'Inventory 021 Mathematical Boundary QA',
        'inventory-021-boundary-' || v_workspace::text
    );


    INSERT INTO public.workspace_members (
        workspace_id,
        user_id,
        role
    )
    VALUES (
        v_workspace,
        v_owner,
        'owner'
    );


    INSERT INTO public.user_sessions (
        id,
        user_id,
        token_hash,
        expires_at
    )
    VALUES (
        v_session,
        v_owner,
        md5(v_session::text) || md5(v_session::text),
        clock_timestamp() + interval '1 hour'
    );


    PERFORM public.initialize_inventory_workspace(
        v_workspace,
        v_owner,
        v_session
    );


    SELECT id
    INTO STRICT v_category
    FROM public.inventory_categories
    WHERE workspace_id = v_workspace
      AND name = 'Hardware';


    SELECT id
    INTO STRICT v_unit
    FROM public.inventory_units
    WHERE workspace_id = v_workspace
      AND code = 'each';


    SELECT l.id
    INTO STRICT v_location
    FROM public.inventory_locations l
    JOIN public.inventory_warehouses w
      ON w.workspace_id = l.workspace_id
     AND w.id = l.warehouse_id
    WHERE l.workspace_id = v_workspace
      AND l.code = 'GENERAL'
      AND w.code = 'MAIN';


    RAISE NOTICE
        'PASS: Mathematical boundary QA workspace initialized.';


    -- ========================================================
    -- EXECUTE MATHEMATICAL REGISTRATION SCENARIOS
    -- ========================================================

    FOR v_test IN

        SELECT *

        FROM (

            VALUES

            (
                1,
                'Extreme intermediate recovery',
                '1/A/A/A/A/A/1*A*A*A*A*A',
                1000000000::numeric,
                1,
                1.000000::numeric,
                1::numeric,
                1::numeric,
                NULL::text
            ),

            (
                2,
                'Exact piece-count multiplication',
                'A/3',
                1::numeric,
                3,
                1.000000::numeric,
                1::numeric,
                3::numeric,
                NULL::text
            ),

            (
                3,
                'Exact rounding midpoint',
                'A/2000000',
                1::numeric,
                1,
                0.000001::numeric,
                1::numeric,
                2000000::numeric,
                NULL::text
            ),

            (
                4,
                'Below rounding midpoint',
                'A/2000001',
                1::numeric,
                1,
                NULL::numeric,
                NULL::numeric,
                NULL::numeric,
                '22003'
            ),

            (
                5,
                'Maximum Inventory storage quantity',
                '99999999999999.999999*A',
                1::numeric,
                1,
                99999999999999.999999::numeric,
                99999999999999999999::numeric,
                1000000::numeric,
                NULL::text
            ),

            (
                6,
                'Inventory storage overflow',
                '100000000000000*A',
                1::numeric,
                1,
                NULL::numeric,
                NULL::numeric,
                NULL::numeric,
                '22003'
            ),

            (
                7,
                'Negative calculated quantity',
                '-A',
                1::numeric,
                1,
                NULL::numeric,
                NULL::numeric,
                NULL::numeric,
                '22023'
            ),

            (
                8,
                'Exact calculated division by zero',
                'A/(1/3-1/3)',
                1::numeric,
                1,
                NULL::numeric,
                NULL::numeric,
                NULL::numeric,
                '22012'
            ),

            (
                9,
                'Rounding overflow at storage boundary',
                '99999999999999.9999995*A',
                1::numeric,
                1,
                NULL::numeric,
                NULL::numeric,
                NULL::numeric,
                '22003'
            ),

            (
                10,
                'Maximum supported piece count',
                'A/3',
                1::numeric,
                1000000,
                333333.333333::numeric,
                1::numeric,
                3::numeric,
                NULL::text
            ),

            (
                11,
                'Piece-count limit exceeded',
                'A',
                1::numeric,
                1000001,
                NULL::numeric,
                NULL::numeric,
                NULL::numeric,
                '22023'
            ),

            (
                12,
                'Zero calculated quantity',
                'A-A',
                1::numeric,
                1,
                NULL::numeric,
                NULL::numeric,
                NULL::numeric,
                '22023'
            ),

            (
                13,
                'Precision cancellation recovery',
                '((1/A/A/A/A/A+1)-1)*A*A*A*A*A',
                1000000000::numeric,
                1,
                1.000000::numeric,
                1::numeric,
                1::numeric,
                NULL::text
            )

        ) AS scenarios (
            test_number,
            test_name,
            formula,
            dimension_a,
            pieces,
            expected_quantity,
            expected_numerator,
            expected_denominator,
            expected_state
        )

        ORDER BY test_number

    LOOP

        v_profile := gen_random_uuid();

        v_request := gen_random_uuid();

        v_result := NULL;

        v_actual_state := NULL;


        -- ====================================================
        -- CREATE CUSTOM MATERIAL PROFILE FIXTURE
        -- ====================================================

        INSERT INTO public.opossum_records (
            id,
            workspace_id,
            module_key,
            record_type,
            created_by
        )
        VALUES (
            v_profile,
            v_workspace,
            'inventory',
            'material_profile',
            v_owner
        );


        INSERT INTO public.inventory_material_profiles (
            record_id,
            workspace_id,
            name
        )
        VALUES (
            v_profile,
            v_workspace,
            'QA Formula ' || v_test.test_number
        );


        INSERT INTO public.inventory_material_profile_versions (
            workspace_id,
            profile_id,
            version_number,
            profile_name_snapshot,
            category_id,
            output_unit_id,
            description,
            field_definitions,
            formula
        )
        VALUES (
            v_workspace,
            v_profile,
            1,
            'QA Formula ' || v_test.test_number,
            v_category,
            v_unit,
            v_test.test_name,
            jsonb_build_array(
                jsonb_build_object(
                    'key', 'A',
                    'label', 'Test Dimension',
                    'required', true
                )
            ),
            v_test.formula
        );


        -- ====================================================
        -- BUILD REGISTRATION REQUEST
        -- ====================================================

        v_payload := jsonb_build_object(

            'name',
            'Boundary QA Item ' || v_test.test_number,

            'sku',
            'QA-021-BOUNDARY-' || v_test.test_number,

            'categoryId',
            v_category,

            'unitId',
            v_unit,

            'unitCost',
            0,

            'registrationMode',
            'calculated',

            'profileId',
            v_profile,

            'profileVersion',
            1,

            'dimensions',
            jsonb_build_object('A', v_test.dimension_a),

            'pieces',
            v_test.pieces,

            'openingLocationId',
            v_location

        );


        -- ====================================================
        -- CAPTURE PRE-REGISTRATION STATE
        -- ====================================================

        SELECT jsonb_build_object(

            'items', (
                SELECT count(*)
                FROM public.inventory_items
                WHERE workspace_id = v_workspace
            ),

            'registrations', (
                SELECT count(*)
                FROM public.inventory_item_registrations
                WHERE workspace_id = v_workspace
            ),

            'movements', (
                SELECT count(*)
                FROM public.inventory_stock_movements
                WHERE workspace_id = v_workspace
            ),

            'balances', (
                SELECT count(*)
                FROM public.inventory_stock_balances
                WHERE workspace_id = v_workspace
            ),

            'registry', (
                SELECT count(*)
                FROM public.inventory_request_registry
                WHERE workspace_id = v_workspace
            ),

            'audits', (
                SELECT count(*)
                FROM public.opossum_audit_log
                WHERE workspace_id = v_workspace
            ),

            'counter', (
                SELECT last_number
                FROM public.inventory_reference_sequences
                WHERE workspace_id = v_workspace
            )

        )
        INTO v_before;


        -- ====================================================
        -- ATTEMPT ATOMIC REGISTRATION
        -- ====================================================

        BEGIN

            v_result := public.register_inventory_item(
                v_workspace,
                v_owner,
                v_session,
                v_request,
                v_payload
            );

        EXCEPTION WHEN OTHERS THEN

            GET STACKED DIAGNOSTICS
                v_actual_state = RETURNED_SQLSTATE;

        END;


        -- ====================================================
        -- EXPECTED REJECTION
        -- ====================================================

        IF v_test.expected_state IS NOT NULL THEN

            IF v_actual_state
                IS DISTINCT FROM v_test.expected_state

            THEN

                RAISE EXCEPTION

                    'FAIL: % - Expected SQLSTATE %, received %',

                    v_test.test_name,

                    v_test.expected_state,

                    coalesce(v_actual_state,'SUCCESS');

            END IF;


            SELECT jsonb_build_object(

                'items', (
                    SELECT count(*)
                    FROM public.inventory_items
                    WHERE workspace_id = v_workspace
                ),

                'registrations', (
                    SELECT count(*)
                    FROM public.inventory_item_registrations
                    WHERE workspace_id = v_workspace
                ),

                'movements', (
                    SELECT count(*)
                    FROM public.inventory_stock_movements
                    WHERE workspace_id = v_workspace
                ),

                'balances', (
                    SELECT count(*)
                    FROM public.inventory_stock_balances
                    WHERE workspace_id = v_workspace
                ),

                'registry', (
                    SELECT count(*)
                    FROM public.inventory_request_registry
                    WHERE workspace_id = v_workspace
                ),

                'audits', (
                    SELECT count(*)
                    FROM public.opossum_audit_log
                    WHERE workspace_id = v_workspace
                ),

                'counter', (
                    SELECT last_number
                    FROM public.inventory_reference_sequences
                    WHERE workspace_id = v_workspace
                )

            )
            INTO v_after;


            IF v_after IS DISTINCT FROM v_before THEN

                RAISE EXCEPTION

                    'FAIL: Rejected registration changed state: %',

                    v_test.test_name;

            END IF;


            v_rejection_count := v_rejection_count + 1;


            RAISE NOTICE

                'PASS: % rejected with SQLSTATE %, no side effects.',

                v_test.test_name,

                v_actual_state;


            CONTINUE;

        END IF;


        -- ====================================================
        -- EXPECTED SUCCESS
        -- ====================================================

        IF v_actual_state IS NOT NULL THEN

            RAISE EXCEPTION

                'FAIL: % - Unexpected SQLSTATE %',

                v_test.test_name,

                v_actual_state;

        END IF;


        v_success_count := v_success_count + 1;


        v_item := (v_result ->> 'itemId')::uuid;

        v_registration :=
            (v_result ->> 'registrationId')::uuid;

        v_movement :=
            (v_result ->> 'openingMovementId')::uuid;

        v_snapshot := v_result -> 'measurementSnapshot';


        IF v_item IS NULL
           OR v_registration IS NULL
           OR v_movement IS NULL

        THEN

            RAISE EXCEPTION
                'FAIL: Missing registration identifiers.';

        END IF;


        IF (v_result ->> 'replayed')::boolean
            IS DISTINCT FROM false

        THEN

            RAISE EXCEPTION
                'FAIL: Unexpected registration replay.';

        END IF;


        IF (v_result ->> 'openingQuantity')::numeric

            IS DISTINCT FROM v_test.expected_quantity

        THEN

            RAISE EXCEPTION

                'FAIL: % - Expected quantity %, received %',

                v_test.test_name,

                v_test.expected_quantity,

                v_result ->> 'openingQuantity';

        END IF;


        IF (v_snapshot ->> 'snapshotVersion')::integer
            IS DISTINCT FROM 2

        OR v_snapshot ->> 'calculationEngine'
            IS DISTINCT FROM 'rational-v1'

        OR (v_snapshot ->> 'calculatedNumerator')::numeric
            IS DISTINCT FROM v_test.expected_numerator

        OR (v_snapshot ->> 'calculatedDenominator')::numeric
            IS DISTINCT FROM v_test.expected_denominator

        OR (v_snapshot ->> 'calculatedTotal')::numeric
            IS DISTINCT FROM v_test.expected_quantity

        THEN

            RAISE EXCEPTION

                'FAIL: Exact mathematical snapshot: %',

                v_test.test_name;

        END IF;


        -- Successful references must remain consecutive,
        -- even when previous registration requests failed.

        IF v_result ->> 'referenceNumber'

            IS DISTINCT FROM

                'INV-' || lpad(
                    v_success_count::text,
                    6,
                    '0'
                )

        THEN

            RAISE EXCEPTION
                'FAIL: Registration reference sequence gap.';

        END IF;


        SELECT count(*)
        INTO v_count
        FROM public.inventory_items
        WHERE workspace_id = v_workspace
          AND record_id = v_item
          AND measurement_snapshot = v_snapshot;


        IF v_count <> 1 THEN

            RAISE EXCEPTION
                'FAIL: Persisted item snapshot mismatch.';

        END IF;


        SELECT count(*)
        INTO v_count
        FROM public.inventory_item_registrations
        WHERE workspace_id = v_workspace
          AND id = v_registration
          AND item_id = v_item
          AND request_id = v_request
          AND measurement_snapshot = v_snapshot
          AND opening_quantity = v_test.expected_quantity
          AND opening_movement_id = v_movement;


        IF v_count <> 1 THEN

            RAISE EXCEPTION
                'FAIL: Registration history mismatch.';

        END IF;


        SELECT count(*)
        INTO v_count
        FROM public.inventory_stock_movements
        WHERE workspace_id = v_workspace
          AND id = v_movement
          AND item_id = v_item
          AND kind = 'received'
          AND quantity_before = 0
          AND quantity_after = v_test.expected_quantity
          AND quantity_change = v_test.expected_quantity;


        IF v_count <> 1 THEN

            RAISE EXCEPTION
                'FAIL: Opening movement quantity mismatch.';

        END IF;


        SELECT count(*)
        INTO v_count
        FROM public.inventory_stock_balances
        WHERE workspace_id = v_workspace
          AND item_id = v_item
          AND location_id = v_location
          AND quantity = v_test.expected_quantity;


        IF v_count <> 1 THEN

            RAISE EXCEPTION
                'FAIL: Opening stock balance mismatch.';

        END IF;


        SELECT count(*)
        INTO v_count
        FROM public.inventory_request_registry
        WHERE workspace_id = v_workspace
          AND request_id = v_request
          AND operation_type = 'item_registration'
          AND operation_id = v_registration;


        IF v_count <> 1 THEN

            RAISE EXCEPTION
                'FAIL: Registration request registry mismatch.';

        END IF;


        SELECT count(*)
        INTO v_count
        FROM public.inventory_request_registry
        WHERE workspace_id = v_workspace
          AND operation_type = 'stock_movement'
          AND operation_id = v_movement;


        IF v_count <> 1 THEN

            RAISE EXCEPTION
                'FAIL: Opening movement registry mismatch.';

        END IF;


        SELECT count(*)
        INTO v_count
        FROM public.opossum_audit_log
        WHERE workspace_id = v_workspace
          AND record_id = v_item
          AND action = 'inventory.item.registered'
          AND new_data -> 'registration'
                       -> 'measurementSnapshot' = v_snapshot;


        IF v_count <> 1 THEN

            RAISE EXCEPTION
                'FAIL: Mathematical audit snapshot mismatch.';

        END IF;


        RAISE NOTICE

            'PASS: % - Exact fraction %/%, quantity %, reference %.',

            v_test.test_name,

            v_test.expected_numerator,

            v_test.expected_denominator,

            v_test.expected_quantity,

            v_result ->> 'referenceNumber';


    END LOOP;


    -- ========================================================
    -- SECTION 03: FINAL RECONCILIATION
    -- ========================================================

    IF v_success_count <> 6
       OR v_rejection_count <> 7

    THEN

        RAISE EXCEPTION
            'FAIL: Unexpected mathematical test totals.';

    END IF;


    SELECT last_number
    INTO STRICT v_counter
    FROM public.inventory_reference_sequences
    WHERE workspace_id = v_workspace;


    IF v_counter <> v_success_count THEN

        RAISE EXCEPTION
            'FAIL: Failed registrations consumed references.';

    END IF;


    SELECT count(*)
    INTO v_count
    FROM public.inventory_items
    WHERE workspace_id = v_workspace;


    IF v_count <> v_success_count THEN

        RAISE EXCEPTION
            'FAIL: Final Inventory item count.';

    END IF;


    SELECT count(*)
    INTO v_count
    FROM public.inventory_item_registrations
    WHERE workspace_id = v_workspace;


    IF v_count <> v_success_count THEN

        RAISE EXCEPTION
            'FAIL: Final registration count.';

    END IF;


    SELECT count(*)
    INTO v_count
    FROM public.inventory_stock_movements
    WHERE workspace_id = v_workspace;


    IF v_count <> v_success_count THEN

        RAISE EXCEPTION
            'FAIL: Final stock movement count.';

    END IF;


    SELECT count(*)
    INTO v_count
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace;


    IF v_count <> v_success_count THEN

        RAISE EXCEPTION
            'FAIL: Final stock balance count.';

    END IF;


    SELECT count(*)
    INTO v_count
    FROM public.inventory_request_registry
    WHERE workspace_id = v_workspace;


    IF v_count <> v_success_count * 2 THEN

        RAISE EXCEPTION
            'FAIL: Final request registry count.';

    END IF;


    SELECT count(*)
    INTO v_count
    FROM public.opossum_audit_log
    WHERE workspace_id = v_workspace
      AND action = 'inventory.item.registered';


    IF v_count <> v_success_count THEN

        RAISE EXCEPTION
            'FAIL: Final registration audit count.';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM public.inventory_stock_balances b

        WHERE b.workspace_id = v_workspace

          AND b.quantity IS DISTINCT FROM (

              SELECT coalesce(sum(m.quantity_change),0)

              FROM public.inventory_stock_movements m

              WHERE m.workspace_id = b.workspace_id

                AND m.balance_id = b.id

          )

    ) THEN

        RAISE EXCEPTION
            'FAIL: Mathematical stock ledger reconciliation.';

    END IF;


    IF EXISTS (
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

    THEN

        RAISE EXCEPTION
            'FAIL: Residual Inventory authorization records.';

    END IF;


    RAISE NOTICE
        '============================================';

    RAISE NOTICE
        'MIGRATION 021 MATHEMATICAL BOUNDARY RESULTS';

    RAISE NOTICE
        'Successful registrations: %', v_success_count;

    RAISE NOTICE
        'Rejected registrations: %', v_rejection_count;

    RAISE NOTICE
        'Final reference counter: %', v_counter;

    RAISE NOTICE
        'Failed registration reference gaps: 0';

    RAISE NOTICE
        'Request registry identities: %', v_success_count * 2;

    RAISE NOTICE
        'Stock ledger discrepancies: 0';

    RAISE NOTICE
        'Residual authorization records: 0';

    RAISE NOTICE
        '============================================';

END;
$$;


-- ============================================================
-- SECTION 04: DEFERRED CONSTRAINT VALIDATION
-- ============================================================

SET CONSTRAINTS ALL IMMEDIATE;


-- ============================================================
-- SECTION 05: ROLLBACK ALL TEMPORARY RECORDS
-- ============================================================

ROLLBACK;

\echo PASS: All 13 mathematical registration boundary tests completed.
\echo PASS: All temporary mathematical QA records rolled back.

-- ============================================================
-- END OF TEST
-- ============================================================