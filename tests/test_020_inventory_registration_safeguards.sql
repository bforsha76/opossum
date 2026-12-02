-- ============================================================
-- OPOSSUM CORE
-- Migration 020 - Supplemental Registration Safeguards
--
-- ISOLATED MIGRATION TEST DATABASE ONLY
-- All changes are rolled back.
-- ============================================================

\set ON_ERROR_STOP on
\set VERBOSITY verbose

BEGIN;

SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = '120s';


-- ============================================================
-- SECTION 01: DATABASE SAFETY
-- ============================================================

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test'
       OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'
       OR inet_server_port() IS DISTINCT FROM 5432
    THEN
        RAISE EXCEPTION 'DATABASE SAFETY CHECK FAILED.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '019'
    )
    OR EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '020'
    )
    THEN
        RAISE EXCEPTION 'Unexpected migration baseline.';
    END IF;

    IF to_regclass(
        'public.inventory_item_registrations'
    ) IS NOT NULL THEN
        RAISE EXCEPTION 'Unexpected registration architecture.';
    END IF;

    RAISE NOTICE
        'PASS: Isolated Migration 019 database verified.';

END;
$$;


-- ============================================================
-- SECTION 02: CAPTURE HISTORICAL BASELINE
-- ============================================================

LOCK TABLE
    public.inventory_items,
    public.inventory_stock_balances,
    public.inventory_stock_movements,
    public.inventory_stock_transfers,
    public.inventory_stock_reversals,
    public.inventory_request_registry
IN SHARE ROW EXCLUSIVE MODE;


SELECT

    (SELECT count(*)
     FROM public.inventory_items)
        AS original_items,

    (SELECT count(*)
     FROM public.opossum_records)
        AS original_records,

    (SELECT count(*)
     FROM public.inventory_request_registry)
        AS original_registry,

    (SELECT count(*)
     FROM public.inventory_stock_movements)
        AS original_movements,

    (SELECT count(*)
     FROM public.inventory_stock_balances)
        AS original_balances,

    (SELECT count(*)
     FROM public.inventory_stock_transfers)
        AS original_transfers,

    (SELECT count(*)
     FROM public.inventory_stock_reversals)
        AS original_reversals,

    (SELECT md5(
        coalesce(
            jsonb_agg(
                to_jsonb(i)
                ORDER BY i.record_id
            )::text,
            '[]'
        )
    )
    FROM public.inventory_items i)
        AS original_item_hash

\gset


CREATE TEMP TABLE safeguard_qa (

    workspace_a uuid NOT NULL,
    workspace_b uuid NOT NULL,
    owner_id uuid NOT NULL,
    session_id uuid NOT NULL,
    legacy_item_id uuid NOT NULL,
    hardware_id uuid,
    each_id uuid,
    source_location uuid,
    destination_location uuid

);


INSERT INTO safeguard_qa (

    workspace_a,
    workspace_b,
    owner_id,
    session_id,
    legacy_item_id

)

VALUES (

    gen_random_uuid(),
    gen_random_uuid(),
    gen_random_uuid(),
    gen_random_uuid(),
    gen_random_uuid()

);


-- ============================================================
-- SECTION 03: CREATE PRE-MIGRATION LEGACY FIXTURE
-- ============================================================

DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_warehouse uuid;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    INSERT INTO public.users (
        id,
        email,
        display_name
    )
    VALUES (
        f.owner_id,
        f.owner_id::text || '@example.invalid',
        'Inventory 020 Safeguard QA'
    );

    INSERT INTO public.user_sessions (
        id,
        user_id,
        token_hash,
        expires_at
    )
    VALUES (
        f.session_id,
        f.owner_id,
        md5(f.session_id::text)
        || md5(f.session_id::text),
        clock_timestamp() + interval '2 hours'
    );

    INSERT INTO public.workspaces (
        id,
        name,
        slug
    )
    VALUES
        (
            f.workspace_a,
            'Inventory 020 Safeguard A',
            'inv020-safe-' || f.workspace_a::text
        ),
        (
            f.workspace_b,
            'Inventory 020 Safeguard B',
            'inv020-safe-' || f.workspace_b::text
        );

    INSERT INTO public.workspace_members (
        workspace_id,
        user_id,
        role
    )
    VALUES
        (f.workspace_a, f.owner_id, 'owner'),
        (f.workspace_b, f.owner_id, 'owner');

    PERFORM public.initialize_inventory_workspace(
        f.workspace_a,
        f.owner_id,
        f.session_id
    );

    PERFORM public.initialize_inventory_workspace(
        f.workspace_b,
        f.owner_id,
        f.session_id
    );

    SELECT id
    INTO STRICT f.hardware_id
    FROM public.inventory_categories
    WHERE workspace_id = f.workspace_a
      AND name = 'Hardware';

    SELECT id
    INTO STRICT f.each_id
    FROM public.inventory_units
    WHERE workspace_id = f.workspace_a
      AND code = 'each';

    SELECT id
    INTO STRICT v_warehouse
    FROM public.inventory_warehouses
    WHERE workspace_id = f.workspace_a
      AND code = 'MAIN';

    SELECT id
    INTO STRICT f.source_location
    FROM public.inventory_locations
    WHERE workspace_id = f.workspace_a
      AND warehouse_id = v_warehouse
      AND code = 'GENERAL';

    f.destination_location := gen_random_uuid();

    INSERT INTO public.inventory_locations (
        id,
        workspace_id,
        warehouse_id,
        code,
        name
    )
    VALUES (
        f.destination_location,
        f.workspace_a,
        v_warehouse,
        'SECONDARY',
        'Secondary Storage'
    );

    INSERT INTO public.opossum_records (
        id,
        workspace_id,
        module_key,
        record_type,
        created_by
    )
    VALUES (
        f.legacy_item_id,
        f.workspace_a,
        'inventory',
        'item',
        f.owner_id
    );

    INSERT INTO public.inventory_items (
        record_id,
        workspace_id,
        reference_number,
        name,
        sku,
        category_id,
        unit_id
    )
    VALUES (
        f.legacy_item_id,
        f.workspace_a,
        'INV-999999',
        'Legacy QA Item',
        'QA-LEGACY-999999',
        f.hardware_id,
        f.each_id
    );

    UPDATE safeguard_qa
    SET hardware_id = f.hardware_id,
        each_id = f.each_id,
        source_location = f.source_location,
        destination_location = f.destination_location;

    RAISE NOTICE
        'PASS: Legacy reference INV-999999 established.';

END;
$$;


-- ============================================================
-- SECTION 04: TEMPORARILY APPLY MIGRATION 020
-- ============================================================

\ir ../database/migrations/020_inventory_item_registration.sql


-- ============================================================
-- SECTION 05: SHARED QA REGISTRATION HELPER
-- ============================================================

CREATE FUNCTION pg_temp.registration_payload (

    p_name text,
    p_sku text,
    p_quantity numeric DEFAULT 100

)

RETURNS jsonb

LANGUAGE sql

AS $$

    SELECT jsonb_build_object(

        'name', p_name,
        'sku', p_sku,
        'categoryId', hardware_id,
        'unitId', each_id,
        'registrationMode', 'manual',
        'openingQuantity', p_quantity,
        'openingLocationId', source_location

    )

    FROM safeguard_qa;

$$;


CREATE FUNCTION pg_temp.expect_registration_failure (

    p_payload jsonb,
    p_request uuid,
    p_expected_state text

)

RETURNS void

LANGUAGE plpgsql

AS $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_state text;
    v_message text;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    BEGIN

        PERFORM public.register_inventory_item(
            f.workspace_a,
            f.owner_id,
            f.session_id,
            p_request,
            p_payload
        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_state = RETURNED_SQLSTATE,
            v_message = MESSAGE_TEXT;

    END;

    IF v_state IS DISTINCT FROM p_expected_state THEN

        RAISE EXCEPTION
            'Expected SQLSTATE %, received %: %',
            p_expected_state,
            coalesce(v_state, 'NO ERROR'),
            coalesce(v_message, 'Unexpected success');

    END IF;

END;
$$;


CREATE TEMP TABLE safeguard_results (

    test_name text PRIMARY KEY,
    request_id uuid NOT NULL,
    payload jsonb NOT NULL,
    result jsonb NOT NULL

);


-- ============================================================
-- SECTION 06: HISTORICAL REFERENCE CONTINUATION
-- ============================================================

DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_payload jsonb;
    v_request uuid := gen_random_uuid();
    v_result jsonb;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    IF (
        SELECT last_number
        FROM public.inventory_reference_sequences
        WHERE workspace_id = f.workspace_a
    ) IS DISTINCT FROM 999999::bigint THEN

        RAISE EXCEPTION
            'Legacy reference counter backfill failed.';

    END IF;

    v_payload := pg_temp.registration_payload(
        'Reference Expansion QA',
        'QA-REFERENCE-EXPANSION',
        100
    );

    v_result := public.register_inventory_item(
        f.workspace_a,
        f.owner_id,
        f.session_id,
        v_request,
        v_payload
    );

    IF v_result ->> 'referenceNumber'
       IS DISTINCT FROM 'INV-1000000'
    THEN

        RAISE EXCEPTION
            'Reference expansion failed: %',
            v_result;

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_items
        WHERE record_id = f.legacy_item_id
          AND reference_number = 'INV-999999'
    ) THEN

        RAISE EXCEPTION
            'Legacy item reference was modified.';

    END IF;

    INSERT INTO safeguard_results
    VALUES (
        'reference-expansion',
        v_request,
        v_payload,
        v_result
    );

    RAISE NOTICE
        'PASS: Historical reference continued to INV-1000000.';

END;
$$;


-- ============================================================
-- SECTION 07: ARCHIVED DEPENDENCY PROTECTION
-- ============================================================

DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_payload jsonb;
    v_warehouse uuid;
    v_before bigint;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    v_payload := pg_temp.registration_payload(
        'Archived Dependency QA',
        'QA-ARCHIVED-DEPENDENCY',
        10
    );

    SELECT last_number
    INTO v_before
    FROM public.inventory_reference_sequences
    WHERE workspace_id = f.workspace_a;


    -- Archived category.

    UPDATE public.inventory_categories
    SET archived_at = clock_timestamp()
    WHERE workspace_id = f.workspace_a
      AND id = f.hardware_id;

    PERFORM pg_temp.expect_registration_failure(
        v_payload,
        gen_random_uuid(),
        '22023'
    );

    UPDATE public.inventory_categories
    SET archived_at = NULL
    WHERE workspace_id = f.workspace_a
      AND id = f.hardware_id;

    RAISE NOTICE
        'PASS: Archived category rejected.';


    -- Archived measurement unit.

    UPDATE public.inventory_units
    SET archived_at = clock_timestamp()
    WHERE workspace_id = f.workspace_a
      AND id = f.each_id;

    PERFORM pg_temp.expect_registration_failure(
        v_payload,
        gen_random_uuid(),
        '22023'
    );

    UPDATE public.inventory_units
    SET archived_at = NULL
    WHERE workspace_id = f.workspace_a
      AND id = f.each_id;

    RAISE NOTICE
        'PASS: Archived measurement unit rejected.';


    -- Archived storage location.

    UPDATE public.inventory_locations
    SET archived_at = clock_timestamp()
    WHERE workspace_id = f.workspace_a
      AND id = f.source_location;

    PERFORM pg_temp.expect_registration_failure(
        v_payload,
        gen_random_uuid(),
        '22023'
    );

    UPDATE public.inventory_locations
    SET archived_at = NULL
    WHERE workspace_id = f.workspace_a
      AND id = f.source_location;

    RAISE NOTICE
        'PASS: Archived storage location rejected.';


    -- Archived warehouse.

    SELECT warehouse_id
    INTO STRICT v_warehouse
    FROM public.inventory_locations
    WHERE workspace_id = f.workspace_a
      AND id = f.source_location;

    UPDATE public.inventory_warehouses
    SET archived_at = clock_timestamp()
    WHERE workspace_id = f.workspace_a
      AND id = v_warehouse;

    PERFORM pg_temp.expect_registration_failure(
        v_payload,
        gen_random_uuid(),
        '22023'
    );

    UPDATE public.inventory_warehouses
    SET archived_at = NULL
    WHERE workspace_id = f.workspace_a
      AND id = v_warehouse;

    RAISE NOTICE
        'PASS: Archived warehouse rejected.';


    IF (
        SELECT last_number
        FROM public.inventory_reference_sequences
        WHERE workspace_id = f.workspace_a
    ) IS DISTINCT FROM v_before THEN

        RAISE EXCEPTION
            'Rejected registration consumed a reference.';

    END IF;

    RAISE NOTICE
        'PASS: Archived dependency failures preserved counter.';

END;
$$;


-- ============================================================
-- SECTION 08: ARCHIVED MATERIAL PROFILE PROTECTION
-- ============================================================

DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_profile uuid;
    v_category uuid;
    v_unit uuid;
    v_payload jsonb;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    SELECT
        p.record_id,
        v.category_id,
        v.output_unit_id
    INTO STRICT
        v_profile,
        v_category,
        v_unit
    FROM public.inventory_material_profiles p
    JOIN public.inventory_material_profile_versions v
      ON v.workspace_id = p.workspace_id
     AND v.profile_id = p.record_id
    WHERE p.workspace_id = f.workspace_a
      AND p.template_key = 'rough-lumber'
      AND v.version_number = 1;

    v_payload := jsonb_build_object(
        'name', 'Archived Profile QA',
        'sku', 'QA-ARCHIVED-PROFILE',
        'categoryId', v_category,
        'unitId', v_unit,
        'registrationMode', 'calculated',
        'profileId', v_profile,
        'profileVersion', 1,
        'pieces', 5,
        'dimensions', '{"A":2,"B":8,"C":10}'::jsonb,
        'openingLocationId', f.source_location
    );

    -- Roll back this temporary lifecycle change
    -- after proving the registration is rejected.

    BEGIN

        UPDATE public.opossum_records
        SET lifecycle_status = 'archived'
        WHERE workspace_id = f.workspace_a
          AND id = v_profile;

        PERFORM pg_temp.expect_registration_failure(
            v_payload,
            gen_random_uuid(),
            '22023'
        );

        RAISE EXCEPTION
            'QA restore archived profile'
            USING ERRCODE = 'Z0201';

    EXCEPTION WHEN SQLSTATE 'Z0201' THEN

        NULL;

    END;

    RAISE NOTICE
        'PASS: Archived material profile rejected.';

END;
$$;


-- ============================================================
-- SECTION 09: OPTIONAL MEASUREMENT FIELDS
-- ============================================================

DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_profile uuid;
    v_category uuid;
    v_unit uuid;
    v_payload jsonb;
    v_result jsonb;
    v_request uuid := gen_random_uuid();

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    SELECT
        p.record_id,
        v.category_id,
        v.output_unit_id
    INTO STRICT
        v_profile,
        v_category,
        v_unit
    FROM public.inventory_material_profiles p
    JOIN public.inventory_material_profile_versions v
      ON v.workspace_id = p.workspace_id
     AND v.profile_id = p.record_id
    WHERE p.workspace_id = f.workspace_a
      AND p.template_key = 'steel-tubing'
      AND v.version_number = 1;

    v_payload := jsonb_build_object(
        'name', 'Optional Dimensions QA',
        'sku', 'QA-OPTIONAL-DIMENSIONS',
        'categoryId', v_category,
        'unitId', v_unit,
        'registrationMode', 'calculated',
        'profileId', v_profile,
        'profileVersion', 1,
        'pieces', 3,
        'dimensions', '{"A":12,"B":null}'::jsonb,
        'openingLocationId', f.source_location
    );

    v_result := public.register_inventory_item(
        f.workspace_a,
        f.owner_id,
        f.session_id,
        v_request,
        v_payload
    );

    IF (v_result ->> 'openingQuantity')::numeric
       IS DISTINCT FROM 36::numeric
    OR v_result ->> 'referenceNumber'
       IS DISTINCT FROM 'INV-1000001'
    THEN

        RAISE EXCEPTION
            'Optional dimension registration failed: %',
            v_result;

    END IF;

    IF v_result -> 'measurementSnapshot' -> 'dimensions'
       IS DISTINCT FROM '{"A":12}'::jsonb
    THEN

        RAISE EXCEPTION
            'Optional dimensions snapshot is incorrect.';

    END IF;

    INSERT INTO safeguard_results
    VALUES (
        'optional-dimensions',
        v_request,
        v_payload,
        v_result
    );

    RAISE NOTICE
        'PASS: Optional measurements produced 36 linear feet.';

END;
$$;


-- ============================================================
-- SECTION 10: CROSS-OPERATION REQUEST COLLISIONS
-- ============================================================

DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    t safeguard_results%ROWTYPE;

    v_item uuid;
    v_movement uuid;
    v_transfer uuid;

    v_movement_request uuid := gen_random_uuid();
    v_transfer_request uuid := gen_random_uuid();
    v_reversal_request uuid := gen_random_uuid();

    v_post_result jsonb;
    v_transfer_result jsonb;
    v_reverse_result jsonb;

    v_payload jsonb;

    v_state text;
    v_test record;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    SELECT * INTO t
    FROM safeguard_results
    WHERE test_name = 'reference-expansion';

    v_item := (t.result ->> 'itemId')::uuid;

    v_payload := pg_temp.registration_payload(
        'Cross Operation QA',
        'QA-CROSS-OPERATION',
        10
    );


    -- Establish a normal movement.

    v_post_result := public.post_inventory_stock(
        f.workspace_a,
        f.owner_id,
        f.session_id,
        v_movement_request,
        v_item,
        f.source_location,
        NULL,
        'received',
        10,
        'Migration 020 collision QA'
    );

    v_movement :=
        (v_post_result ->> 'movementId')::uuid;


    -- Establish a normal transfer.

    v_transfer_result := public.transfer_inventory_stock(
        f.workspace_a,
        f.owner_id,
        f.session_id,
        v_transfer_request,
        v_item,
        f.source_location,
        f.destination_location,
        NULL,
        5,
        'Migration 020 collision QA'
    );

    v_transfer :=
        (v_transfer_result ->> 'transferId')::uuid;


    -- Establish a normal reversal.

    v_reverse_result := public.reverse_inventory_stock(
        f.workspace_a,
        f.owner_id,
        f.session_id,
        v_reversal_request,
        v_movement,
        NULL,
        'Migration 020 collision QA'
    );


    -- Existing movement, transfer and reversal requests
    -- cannot be reused for item registration.

    FOR v_test IN

        SELECT *
        FROM (
            VALUES
                ('movement', v_movement_request),
                ('transfer', v_transfer_request),
                ('reversal', v_reversal_request)
        ) AS x(operation_name, request_id)

    LOOP

        PERFORM pg_temp.expect_registration_failure(
            v_payload,
            v_test.request_id,
            '23505'
        );

        RAISE NOTICE
            'PASS: Existing % request rejected by registration.',
            v_test.operation_name;

    END LOOP;


    -- Registration request cannot become a movement.

    v_state := NULL;

    BEGIN

        PERFORM public.post_inventory_stock(
            f.workspace_a,
            f.owner_id,
            f.session_id,
            t.request_id,
            v_item,
            f.source_location,
            NULL,
            'received',
            10,
            'Conflicting registration request'
        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_state = RETURNED_SQLSTATE;

    END;

    IF v_state IS DISTINCT FROM '23505' THEN
        RAISE EXCEPTION
            'Registration-to-movement collision failed: %',
            v_state;
    END IF;

    RAISE NOTICE
        'PASS: Registration request rejected by movement.';


    -- Registration request cannot become a transfer.

    v_state := NULL;

    BEGIN

        PERFORM public.transfer_inventory_stock(
            f.workspace_a,
            f.owner_id,
            f.session_id,
            t.request_id,
            v_item,
            f.source_location,
            f.destination_location,
            NULL,
            5,
            'Conflicting registration request'
        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_state = RETURNED_SQLSTATE;

    END;

    IF v_state IS DISTINCT FROM '23505' THEN
        RAISE EXCEPTION
            'Registration-to-transfer collision failed: %',
            v_state;
    END IF;

    RAISE NOTICE
        'PASS: Registration request rejected by transfer.';


    -- Use the independent steel tubing opening receipt as the
    -- candidate original movement.

    v_state := NULL;

    BEGIN

        PERFORM public.reverse_inventory_stock(
            f.workspace_a,
            f.owner_id,
            f.session_id,
            t.request_id,
            (
                SELECT (result ->> 'openingMovementId')::uuid
                FROM safeguard_results
                WHERE test_name = 'optional-dimensions'
            ),
            NULL,
            'Conflicting registration request'
        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_state = RETURNED_SQLSTATE;

    END;

    IF v_state IS DISTINCT FROM '23505' THEN
        RAISE EXCEPTION
            'Registration-to-reversal collision failed: %',
            v_state;
    END IF;

    RAISE NOTICE
        'PASS: Registration request rejected by reversal.';

END;
$$;


-- ============================================================
-- SECTION 11: DIRECT REGISTRATION HISTORY PROTECTION
-- ============================================================

SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;


DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_state text;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    BEGIN

        INSERT INTO public.inventory_item_registrations (

            id,
            workspace_id,
            request_id,
            item_id,
            reference_number,
            actor_user_id,
            registration_mode,
            registration_payload,
            opening_quantity

        )
        VALUES (

            gen_random_uuid(),
            f.workspace_a,
            gen_random_uuid(),
            gen_random_uuid(),
            'INV-99999999',
            f.owner_id,
            'deferred',
            '{}'::jsonb,
            0

        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_state = RETURNED_SQLSTATE;

    END;

    IF v_state IS DISTINCT FROM '55000' THEN

        RAISE EXCEPTION
            'Direct registration history protection failed: %',
            v_state;

    END IF;

    RAISE NOTICE
        'PASS: Unauthorized registration history insertion rejected.';

END;
$$;


-- ============================================================
-- SECTION 12: NUMERICAL REFERENCE COLLISION PROTECTION
-- ============================================================

DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_exists boolean;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    SELECT EXISTS (

        SELECT 1

        FROM public.inventory_items

        WHERE workspace_id = f.workspace_a

          AND substring(
              reference_number FROM 5
          )::numeric = 999999

    )
    INTO v_exists;

    IF NOT v_exists THEN

        RAISE EXCEPTION
            'Legacy numerical reference is missing.';

    END IF;

    IF EXISTS (

        SELECT
            workspace_id,
            substring(reference_number FROM 5)::numeric

        FROM public.inventory_items

        GROUP BY
            workspace_id,
            substring(reference_number FROM 5)::numeric

        HAVING count(*) > 1

    ) THEN

        RAISE EXCEPTION
            'Duplicate numerical references detected.';

    END IF;

    IF NOT EXISTS (

        SELECT 1

        FROM pg_index x

        JOIN pg_class c
          ON c.oid = x.indexrelid

        WHERE c.relname =
            'inventory_items_numeric_reference_unique'

          AND x.indisunique

          AND x.indisvalid

    ) THEN

        RAISE EXCEPTION
            'Numerical reference unique index is missing.';

    END IF;

    RAISE NOTICE
        'PASS: Numerical reference uniqueness index verified.';

END;
$$;


-- ============================================================
-- SECTION 13: ADDITIONAL FORMULA PRECISION TESTS
-- ============================================================

DO $$
DECLARE

    v_test record;
    v_result numeric;

BEGIN

    FOR v_test IN

        SELECT *

        FROM (

            VALUES

                (
                    '0.1+0.2',
                    '{}'::jsonb,
                    0.3::numeric
                ),

                (
                    '1/3*3',
                    '{}'::jsonb,
                    1::numeric
                ),

                (
                    '2/7*7',
                    '{}'::jsonb,
                    2::numeric
                ),

                (
                    'A*(B+C)*D/24',
                    '{"A":2,"B":8,"C":12,"D":6}'::jsonb,
                    10::numeric
                ),

                (
                    '2*(-3+5)',
                    '{}'::jsonb,
                    4::numeric
                ),

                (
                    '10/(-2)',
                    '{}'::jsonb,
                    -5::numeric
                ),

                (
                    '-2*-3',
                    '{}'::jsonb,
                    6::numeric
                )

        ) AS x(formula, variables, expected)

    LOOP

        v_result := round(

            public.evaluate_inventory_formula(
                v_test.formula,
                v_test.variables
            ),

            6

        );

        IF v_result IS DISTINCT FROM v_test.expected THEN

            RAISE EXCEPTION
                'Formula precision test failed: %, expected %, got %',
                v_test.formula,
                v_test.expected,
                v_result;

        END IF;

    END LOOP;

    RAISE NOTICE
        'PASS: Additional formula precision tests.';


    -- Diagnostic only:
    -- identify potential loss of significant digits
    -- during intermediate division.

    v_result := public.evaluate_inventory_formula(
        '1/100000000000000000000/100000000000000000000',
        '{}'::jsonb
    );

    RAISE NOTICE
        'Precision diagnostic (expected 1e-40): %',
        v_result;

END;
$$;


-- ============================================================
-- SECTION 14: FINAL RELATIONSHIP RECONCILIATION
-- ============================================================

SET CONSTRAINTS ALL IMMEDIATE;


DO $$
DECLARE

    f safeguard_qa%ROWTYPE;
    v_discrepancies bigint;

BEGIN

    SELECT * INTO f FROM safeguard_qa;

    WITH operations AS (

        SELECT
            workspace_id,
            request_id,
            'stock_movement'::text AS operation_type,
            id AS operation_id,
            created_at
        FROM public.inventory_stock_movements

        UNION ALL

        SELECT
            workspace_id,
            request_id,
            'stock_transfer'::text,
            id,
            created_at
        FROM public.inventory_stock_transfers

        UNION ALL

        SELECT
            workspace_id,
            request_id,
            'stock_reversal'::text,
            id,
            created_at
        FROM public.inventory_stock_reversals

        UNION ALL

        SELECT
            workspace_id,
            request_id,
            'item_registration'::text,
            id,
            created_at
        FROM public.inventory_item_registrations

    )

    SELECT count(*)
    INTO v_discrepancies
    FROM operations o
    FULL OUTER JOIN public.inventory_request_registry r

      ON r.workspace_id = o.workspace_id

     AND r.request_id = o.request_id

    WHERE o.request_id IS NULL

       OR r.request_id IS NULL

       OR o.operation_type
          IS DISTINCT FROM r.operation_type

       OR o.operation_id
          IS DISTINCT FROM r.operation_id

       OR o.created_at
          IS DISTINCT FROM r.created_at;


    IF v_discrepancies <> 0 THEN

        RAISE EXCEPTION
            'Registry reconciliation failed: %',
            v_discrepancies;

    END IF;

    RAISE NOTICE
        'PASS: All four registry classifications reconciled.';


    IF EXISTS (

        SELECT 1

        FROM public.inventory_stock_balances b

        WHERE b.workspace_id = f.workspace_a

          AND b.quantity IS DISTINCT FROM (

              SELECT coalesce(sum(m.quantity_change),0)

              FROM public.inventory_stock_movements m

              WHERE m.workspace_id = b.workspace_id

                AND m.balance_id = b.id

          )

    ) THEN

        RAISE EXCEPTION
            'QA stock ledger reconciliation failed.';

    END IF;

    RAISE NOTICE
        'PASS: QA stock ledger reconciled.';


    IF (
        SELECT last_number
        FROM public.inventory_reference_sequences
        WHERE workspace_id = f.workspace_a
    ) IS DISTINCT FROM 1000001::bigint THEN

        RAISE EXCEPTION
            'Reference counter final value is incorrect.';

    END IF;


    IF (
        SELECT count(*)
        FROM public.inventory_item_registrations
    ) IS DISTINCT FROM 2::bigint THEN

        RAISE EXCEPTION
            'Unexpected registration count.';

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
            'Residual authorization gates detected.';

    END IF;

    RAISE NOTICE
        'PASS: All four authorization tables are empty.';

END;
$$;


-- ============================================================
-- SECTION 15: SUPPLEMENTAL RESULTS
-- ============================================================

\echo
\echo ==========================================
\echo MIGRATION 020 SUPPLEMENTAL SAFEGUARDS
\echo ==========================================


SELECT

    test_name,

    result ->> 'referenceNumber'
        AS reference_number,

    result ->> 'registrationMode'
        AS registration_mode,

    result ->> 'openingQuantity'
        AS opening_quantity

FROM safeguard_results

ORDER BY test_name;


SELECT

    (SELECT count(*)
     FROM public.inventory_item_registrations)
        AS registrations,

    (SELECT count(*)
     FROM public.inventory_request_registry)
        AS global_registry,

    (SELECT count(*)
     FROM public.inventory_registration_authorizations)
        AS registration_gates;


-- ============================================================
-- SECTION 16: ROLLBACK AND BASELINE VERIFICATION
-- ============================================================

ROLLBACK;


SELECT (

    to_regclass(
        'public.inventory_item_registrations'
    ) IS NULL

    AND to_regclass(
        'public.inventory_reference_sequences'
    ) IS NULL

    AND to_regclass(
        'public.inventory_registration_authorizations'
    ) IS NULL

    AND (
        SELECT count(*)
        FROM public.inventory_items
    ) = :original_items

    AND (
        SELECT count(*)
        FROM public.opossum_records
    ) = :original_records

    AND (
        SELECT count(*)
        FROM public.inventory_request_registry
    ) = :original_registry

    AND (
        SELECT count(*)
        FROM public.inventory_stock_movements
    ) = :original_movements

    AND (
        SELECT count(*)
        FROM public.inventory_stock_balances
    ) = :original_balances

    AND (
        SELECT count(*)
        FROM public.inventory_stock_transfers
    ) = :original_transfers

    AND (
        SELECT count(*)
        FROM public.inventory_stock_reversals
    ) = :original_reversals

    AND (

        SELECT md5(
            coalesce(
                jsonb_agg(
                    to_jsonb(i)
                    ORDER BY i.record_id
                )::text,
                '[]'
            )
        )

        FROM public.inventory_items i

    ) = :'original_item_hash'

) AS baseline_restored

\gset


\if :baseline_restored

    \echo PASS: Migration 020 supplemental changes rolled back.
    \echo PASS: Historical item checksum preserved.
    \echo PASS: Original database baseline restored.
    \echo SUCCESS: Migration 020 supplemental safeguards completed.

\else

    DO $$
    BEGIN
        RAISE EXCEPTION
            'Supplemental regression baseline was not restored.';
    END;
    $$;

\endif


-- ============================================================
-- END SUPPLEMENTAL REGRESSION
-- ============================================================