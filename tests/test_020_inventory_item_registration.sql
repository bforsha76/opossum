-- ============================================================
-- OPOSSUM CORE
-- Migration 020 - Atomic Inventory Item Registration
-- Functional regression suite
--
-- ISOLATED MIGRATION TEST DATABASE ONLY
-- All database changes are rolled back.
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

        RAISE EXCEPTION
            'DATABASE SAFETY CHECK FAILED.';

    END IF;


    IF NOT EXISTS (

        SELECT 1
        FROM public.schema_migrations
        WHERE version = '019'

    ) THEN

        RAISE EXCEPTION
            'Migration 019 is required.';

    END IF;


    IF EXISTS (

        SELECT 1
        FROM public.schema_migrations
        WHERE version = '020'

    ) THEN

        RAISE EXCEPTION
            'Migration 020 must not already be installed.';

    END IF;


    IF to_regclass(

        'public.inventory_item_registrations'

    ) IS NOT NULL THEN

        RAISE EXCEPTION
            'Unexpected registration architecture exists.';

    END IF;


    RAISE NOTICE
        'PASS: Isolated database and Migration 019 verified.';

END;
$$;


-- ============================================================
-- SECTION 02: CAPTURE ORIGINAL HISTORICAL DATA
-- ============================================================

LOCK TABLE

    public.inventory_items,

    public.inventory_stock_balances,

    public.inventory_stock_movements,

    public.inventory_stock_transfers,

    public.inventory_stock_reversals,

    public.inventory_request_registry

IN SHARE ROW EXCLUSIVE MODE;


CREATE TEMP TABLE baseline_items AS

SELECT *

FROM public.inventory_items;


CREATE TEMP TABLE baseline_balances AS

SELECT *

FROM public.inventory_stock_balances;


CREATE TEMP TABLE baseline_movements AS

SELECT *

FROM public.inventory_stock_movements;


CREATE TEMP TABLE baseline_transfers AS

SELECT *

FROM public.inventory_stock_transfers;


CREATE TEMP TABLE baseline_reversals AS

SELECT *

FROM public.inventory_stock_reversals;


CREATE TEMP TABLE baseline_registry AS

SELECT *

FROM public.inventory_request_registry;


CREATE TEMP TABLE baseline_records AS

SELECT *

FROM public.opossum_records;


SELECT

    (SELECT count(*) FROM public.inventory_items)
        AS original_items,

    (SELECT count(*) FROM public.opossum_records)
        AS original_records,

    (SELECT count(*) FROM public.inventory_stock_balances)
        AS original_balances,

    (SELECT count(*) FROM public.inventory_stock_movements)
        AS original_movements,

    (SELECT count(*) FROM public.inventory_stock_transfers)
        AS original_transfers,

    (SELECT count(*) FROM public.inventory_stock_reversals)
        AS original_reversals,

    (SELECT count(*) FROM public.inventory_request_registry)
        AS original_registry

\gset


\echo Original items: :original_items
\echo Original central records: :original_records
\echo Original balances: :original_balances
\echo Original movements: :original_movements
\echo Original transfers: :original_transfers
\echo Original reversals: :original_reversals
\echo Original registry identities: :original_registry


-- ============================================================
-- SECTION 03: TEMPORARILY APPLY MIGRATION 020
-- ============================================================

\ir ../database/migrations/020_inventory_item_registration.sql


-- ============================================================
-- SECTION 04: VERIFY HISTORICAL PRESERVATION
-- ============================================================

DO $$
BEGIN

    IF EXISTS (

        SELECT * FROM baseline_items

        EXCEPT

        SELECT * FROM public.inventory_items

    ) THEN

        RAISE EXCEPTION
            'Historical Inventory items were modified.';

    END IF;


    IF EXISTS (

        SELECT * FROM baseline_balances

        EXCEPT

        SELECT * FROM public.inventory_stock_balances

    ) THEN

        RAISE EXCEPTION
            'Historical balances were modified.';

    END IF;


    IF EXISTS (

        SELECT * FROM baseline_movements

        EXCEPT

        SELECT * FROM public.inventory_stock_movements

    ) THEN

        RAISE EXCEPTION
            'Historical movements were modified.';

    END IF;


    IF EXISTS (

        SELECT * FROM baseline_transfers

        EXCEPT

        SELECT * FROM public.inventory_stock_transfers

    ) THEN

        RAISE EXCEPTION
            'Historical transfers were modified.';

    END IF;


    IF EXISTS (

        SELECT * FROM baseline_reversals

        EXCEPT

        SELECT * FROM public.inventory_stock_reversals

    ) THEN

        RAISE EXCEPTION
            'Historical reversals were modified.';

    END IF;


    IF EXISTS (

        SELECT * FROM baseline_registry

        EXCEPT

        SELECT * FROM public.inventory_request_registry

    ) THEN

        RAISE EXCEPTION
            'Historical registry identities were modified.';

    END IF;


    IF EXISTS (

        SELECT * FROM baseline_records

        EXCEPT

        SELECT * FROM public.opossum_records

    ) THEN

        RAISE EXCEPTION
            'Historical central records were modified.';

    END IF;


    RAISE NOTICE
        'PASS: Original historical data preserved.';


    IF EXISTS (

        SELECT

            i.workspace_id,

            max(
                substring(
                    i.reference_number FROM 5
                )::numeric
            )

        FROM baseline_items i

        LEFT JOIN public.inventory_reference_sequences s

          ON s.workspace_id = i.workspace_id

        GROUP BY

            i.workspace_id,

            s.last_number

        HAVING s.last_number IS DISTINCT FROM

            max(
                substring(
                    i.reference_number FROM 5
                )::numeric
            )

    ) THEN

        RAISE EXCEPTION
            'Historical reference counter initialization failed.';

    END IF;


    IF (

        SELECT count(*)

        FROM public.inventory_reference_sequences

    ) IS DISTINCT FROM (

        SELECT count(DISTINCT workspace_id)

        FROM baseline_items

    ) THEN

        RAISE EXCEPTION
            'Unexpected reference counter count.';

    END IF;


    RAISE NOTICE
        'PASS: Historical workspace reference counters verified.';

END;
$$;


-- ============================================================
-- SECTION 05: MATHEMATICAL EVALUATOR TESTS
-- ============================================================

DO $$
DECLARE

    v_test record;

    v_result numeric;

    v_failed boolean;

BEGIN

    FOR v_test IN

        SELECT *

        FROM (

            VALUES

                ('2+3*4', '{}'::jsonb, 14::numeric),

                ('(2+3)*4', '{}'::jsonb, 20::numeric),

                ('-(-5)', '{}'::jsonb, 5::numeric),

                ('2*-3', '{}'::jsonb, -6::numeric),

                ('--5', '{}'::jsonb, 5::numeric),

                ('8/4/2', '{}'::jsonb, 1::numeric),

                ('10-3-2', '{}'::jsonb, 5::numeric),

                ('.5+1.5', '{}'::jsonb, 2::numeric),

                ('A*B', '{"A":5,"B":8}'::jsonb, 40::numeric),

                (
                    'A*(B+C)*D/24',
                    '{"A":2,"B":8,"C":12,"D":6}'::jsonb,
                    10::numeric
                )

        ) AS tests(formula, variables, expected)

    LOOP

        v_result := public.evaluate_inventory_formula(

            v_test.formula,

            v_test.variables

        );


        IF v_result IS DISTINCT FROM v_test.expected THEN

            RAISE EXCEPTION

                'Formula test failed: %, expected %, received %',

                v_test.formula,

                v_test.expected,

                v_result;

        END IF;

    END LOOP;


    IF round(

        public.evaluate_inventory_formula(

            'A*B*C/12',

            '{"A":2,"B":8,"C":10}'::jsonb

        ) * 5,

        6

    ) IS DISTINCT FROM 66.666667::numeric THEN

        RAISE EXCEPTION
            'Calculated material rounding failed.';

    END IF;


    RAISE NOTICE
        'PASS: Arithmetic precedence and decimal calculations.';


    FOR v_test IN

        SELECT *

        FROM (

            VALUES

                ('', '{}'::jsonb),

                ('2 3', '{}'::jsonb),

                ('2(3+4)', '{}'::jsonb),

                ('2**3', '{}'::jsonb),

                ('1.2.3', '{}'::jsonb),

                ('(2+3', '{}'::jsonb),

                ('2+3)', '{}'::jsonb),

                ('2+', '{}'::jsonb),

                ('()', '{}'::jsonb),

                ('A+B', '{"A":5}'::jsonb),

                ('A', '{"A":"5"}'::jsonb),

                ('A', '{"A":null}'::jsonb),

                ('E+1', '{}'::jsonb),

                ('1;SELECT 1', '{}'::jsonb)

        ) AS tests(formula, variables)

    LOOP

        v_failed := false;

        BEGIN

            PERFORM public.evaluate_inventory_formula(

                v_test.formula,

                v_test.variables

            );

        EXCEPTION

            WHEN SQLSTATE '22023' THEN

                v_failed := true;

        END;


        IF NOT v_failed THEN

            RAISE EXCEPTION

                'Invalid formula unexpectedly accepted: %',

                v_test.formula;

        END IF;

    END LOOP;


    RAISE NOTICE
        'PASS: Malformed and unsupported formulas rejected.';


    v_failed := false;


    BEGIN

        PERFORM public.evaluate_inventory_formula(

            '10/0',

            '{}'::jsonb

        );

    EXCEPTION

        WHEN SQLSTATE '22012' THEN

            v_failed := true;

    END;


    IF NOT v_failed THEN

        RAISE EXCEPTION
            'Division by zero was not rejected.';

    END IF;


    RAISE NOTICE
        'PASS: Division by zero rejected.';

END;
$$;


-- ============================================================
-- SECTION 06: CREATE FICTIONAL QA IDENTITIES
-- ============================================================

CREATE TEMP TABLE registration_qa (

    workspace_a uuid NOT NULL,

    workspace_b uuid NOT NULL,

    workspace_c uuid NOT NULL,

    owner_id uuid NOT NULL,

    admin_id uuid NOT NULL,

    manager_id uuid NOT NULL,

    member_id uuid NOT NULL,

    viewer_id uuid NOT NULL,

    owner_session uuid NOT NULL,

    admin_session uuid NOT NULL,

    manager_session uuid NOT NULL,

    member_session uuid NOT NULL,

    viewer_session uuid NOT NULL,

    expired_session uuid NOT NULL,

    revoked_session uuid NOT NULL

);


INSERT INTO registration_qa

VALUES (

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid()

);


DO $$
DECLARE

    f registration_qa%ROWTYPE;

    v_user record;

BEGIN

    SELECT *

    INTO f

    FROM registration_qa;


    INSERT INTO public.workspaces (

        id,

        name,

        slug

    )

    VALUES

        (
            f.workspace_a,
            'Inventory 020 QA A',
            'inv020-qa-' || f.workspace_a::text
        ),

        (
            f.workspace_b,
            'Inventory 020 QA B',
            'inv020-qa-' || f.workspace_b::text
        ),

        (
            f.workspace_c,
            'Inventory 020 QA Uninitialized',
            'inv020-qa-' || f.workspace_c::text
        );


    FOR v_user IN

        SELECT *

        FROM (

            VALUES

                (
                    f.owner_id,
                    f.owner_session,
                    'owner'
                ),

                (
                    f.admin_id,
                    f.admin_session,
                    'admin'
                ),

                (
                    f.manager_id,
                    f.manager_session,
                    'manager'
                ),

                (
                    f.member_id,
                    f.member_session,
                    'member'
                ),

                (
                    f.viewer_id,
                    f.viewer_session,
                    'viewer'
                )

        ) AS users(user_id, session_id, role)

    LOOP

        INSERT INTO public.users (

            id,

            email,

            display_name

        )

        VALUES (

            v_user.user_id,

            v_user.user_id::text || '@example.invalid',

            'Inventory 020 QA ' || v_user.role

        );


        INSERT INTO public.workspace_members (

            workspace_id,

            user_id,

            role

        )

        VALUES (

            f.workspace_a,

            v_user.user_id,

            v_user.role

        );


        INSERT INTO public.user_sessions (

            id,

            user_id,

            token_hash,

            expires_at

        )

        VALUES (

            v_user.session_id,

            v_user.user_id,

            md5(v_user.session_id::text)

            || md5(v_user.session_id::text),

            clock_timestamp() + interval '2 hours'

        );

    END LOOP;


    INSERT INTO public.workspace_members (

        workspace_id,

        user_id,

        role

    )

    VALUES

        (f.workspace_b, f.owner_id, 'owner'),

        (f.workspace_c, f.owner_id, 'owner');


    INSERT INTO public.user_sessions (

        id,

        user_id,

        token_hash,

        created_at,

        last_seen_at,

        expires_at

    )

    VALUES (

        f.expired_session,

        f.owner_id,

        md5(f.expired_session::text)

        || md5(f.expired_session::text),

        clock_timestamp() - interval '2 hours',

        clock_timestamp() - interval '90 minutes',

        clock_timestamp() - interval '1 hour'

    );


    INSERT INTO public.user_sessions (

        id,

        user_id,

        token_hash,

        expires_at,

        revoked_at

    )

    VALUES (

        f.revoked_session,

        f.owner_id,

        md5(f.revoked_session::text)

        || md5(f.revoked_session::text),

        clock_timestamp() + interval '2 hours',

        clock_timestamp()

    );


    PERFORM public.initialize_inventory_workspace(

        f.workspace_a,

        f.owner_id,

        f.owner_session

    );


    PERFORM public.initialize_inventory_workspace(

        f.workspace_b,

        f.owner_id,

        f.owner_session

    );


    RAISE NOTICE
        'PASS: Fictional QA workspaces and user sessions created.';

END;
$$;


-- ============================================================
-- SECTION 07: STORE QA REGISTRATION RESULTS
-- ============================================================

CREATE TEMP TABLE registration_results (

    test_name text PRIMARY KEY,

    workspace_id uuid NOT NULL,

    request_id uuid NOT NULL,

    payload jsonb NOT NULL,

    result jsonb NOT NULL

);


-- ============================================================
-- SECTION 08: MANUAL ITEM REGISTRATION WITH OPENING LOT
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    v_category uuid;

    v_unit uuid;

    v_location uuid;

    v_request uuid := gen_random_uuid();

    v_payload jsonb;

    v_result jsonb;

    v_item uuid;

    v_lot uuid;

    v_movement uuid;

BEGIN

    SELECT * INTO f FROM registration_qa;


    SELECT id INTO STRICT v_category

    FROM public.inventory_categories

    WHERE workspace_id = f.workspace_a

      AND name = 'Hardware';


    SELECT id INTO STRICT v_unit

    FROM public.inventory_units

    WHERE workspace_id = f.workspace_a

      AND code = 'each';


    SELECT id INTO STRICT v_location

    FROM public.inventory_locations

    WHERE workspace_id = f.workspace_a

      AND code = 'GENERAL';


    v_payload := jsonb_build_object(

        'name', 'QA Hardware',

        'sku', 'QA-HARDWARE-001',

        'categoryId', v_category,

        'unitId', v_unit,

        'unitCost', 2.50,

        'currencyCode', 'USD',

        'reorderLevel', 10,

        'supplierName', 'Fictional QA Supplier',

        'notes', 'Manual registration regression',

        'registrationMode', 'manual',

        'openingQuantity', 100,

        'openingLocationId', v_location,

        'lotCode', 'QA-LOT-001',

        'supplierLotCode', 'SUP-QA-001',

        'lotNotes', 'Opening stock lot'

    );


    v_result := public.register_inventory_item(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        v_request,

        v_payload

    );


    v_item := (v_result ->> 'itemId')::uuid;

    v_lot := (v_result ->> 'openingLotId')::uuid;

    v_movement := (v_result ->> 'openingMovementId')::uuid;


    IF v_result ->> 'referenceNumber'

        IS DISTINCT FROM 'INV-000001'

    OR (v_result ->> 'openingQuantity')::numeric

        IS DISTINCT FROM 100::numeric

    OR (v_result ->> 'replayed')::boolean

        IS DISTINCT FROM false

    THEN

        RAISE EXCEPTION
            'Manual registration result is invalid: %',
            v_result;

    END IF;


    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_items

        WHERE workspace_id = f.workspace_a

          AND record_id = v_item

          AND name = 'QA Hardware'

          AND sku = 'QA-HARDWARE-001'

          AND reference_number = 'INV-000001'

          AND unit_cost = 2.50

          AND reorder_level = 10

    ) THEN

        RAISE EXCEPTION
            'Manual Inventory item was not correctly created.';

    END IF;


    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_lots

        WHERE workspace_id = f.workspace_a

          AND item_id = v_item

          AND id = v_lot

          AND lot_code = 'QA-LOT-001'

    ) THEN

        RAISE EXCEPTION
            'Opening Inventory lot is invalid.';

    END IF;


    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_stock_balances

        WHERE workspace_id = f.workspace_a

          AND item_id = v_item

          AND location_id = v_location

          AND lot_id = v_lot

          AND quantity = 100

    ) THEN

        RAISE EXCEPTION
            'Manual opening balance is invalid.';

    END IF;


    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_stock_movements

        WHERE workspace_id = f.workspace_a

          AND id = v_movement

          AND item_id = v_item

          AND quantity_before = 0

          AND quantity_after = 100

          AND kind = 'received'

          AND EXISTS (

              SELECT 1

              FROM public.inventory_stock_balances b

              WHERE b.workspace_id =
                    inventory_stock_movements.workspace_id

                AND b.id =
                    inventory_stock_movements.balance_id

                AND b.lot_id = v_lot

          )

          AND request_id <> v_request

    ) THEN

        RAISE EXCEPTION
            'Manual opening movement is invalid.';

    END IF;


    INSERT INTO registration_results

    VALUES (

        'manual',

        f.workspace_a,

        v_request,

        v_payload,

        v_result

    );


    RAISE NOTICE
        'PASS: Manual item, opening lot and 100-unit receipt.';

END;
$$;


-- ============================================================
-- SECTION 09: CALCULATED MATERIAL REGISTRATION
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    v_profile uuid;

    v_category uuid;

    v_unit uuid;

    v_location uuid;

    v_request uuid := gen_random_uuid();

    v_payload jsonb;

    v_result jsonb;

    v_snapshot jsonb;

BEGIN

    SELECT * INTO f FROM registration_qa;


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


    SELECT id INTO STRICT v_location

    FROM public.inventory_locations

    WHERE workspace_id = f.workspace_a

      AND code = 'GENERAL';


    v_payload := jsonb_build_object(

        'name', 'QA Rough Lumber',

        'sku', 'QA-LUMBER-001',

        'categoryId', v_category,

        'unitId', v_unit,

        'registrationMode', 'calculated',

        'profileId', v_profile,

        'profileVersion', 1,

        'dimensions', '{"A":2,"B":8,"C":10}'::jsonb,

        'pieces', 5,

        'openingLocationId', v_location

    );


    v_result := public.register_inventory_item(

        f.workspace_a,

        f.admin_id,

        f.admin_session,

        v_request,

        v_payload

    );


    v_snapshot := v_result -> 'measurementSnapshot';


    IF v_result ->> 'referenceNumber'

        IS DISTINCT FROM 'INV-000002'

    OR (v_result ->> 'openingQuantity')::numeric

        IS DISTINCT FROM 66.666667::numeric

    OR (v_snapshot ->> 'calculatedTotal')::numeric

        IS DISTINCT FROM 66.666667::numeric

    OR v_snapshot ->> 'formula'

        IS DISTINCT FROM 'A * B * C / 12'

    OR (v_snapshot ->> 'pieces')::integer

        IS DISTINCT FROM 5

    OR v_snapshot -> 'dimensions'

        IS DISTINCT FROM '{"A":2,"B":8,"C":10}'::jsonb

    THEN

        RAISE EXCEPTION
            'Calculated registration result is invalid: %',
            v_result;

    END IF;


    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_items

        WHERE workspace_id = f.workspace_a

          AND record_id = (v_result ->> 'itemId')::uuid

          AND material_profile_id = v_profile

          AND material_profile_version = 1

          AND measurement_snapshot = v_snapshot

    ) THEN

        RAISE EXCEPTION
            'Historical measurement snapshot was not preserved.';

    END IF;


    INSERT INTO registration_results

    VALUES (

        'calculated',

        f.workspace_a,

        v_request,

        v_payload,

        v_result

    );


    RAISE NOTICE
        'PASS: Calculated registration produced 66.666667 board feet.';

END;
$$;


-- ============================================================
-- SECTION 10: DEFERRED ITEM REGISTRATION
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    v_payload jsonb;

    v_result jsonb;

    v_request uuid := gen_random_uuid();

BEGIN

    SELECT * INTO f FROM registration_qa;


    SELECT payload

    INTO v_payload

    FROM registration_results

    WHERE test_name = 'manual';


    v_payload :=

        v_payload

        - 'openingQuantity'

        - 'openingLocationId'

        - 'lotCode'

        - 'supplierLotCode'

        - 'lotNotes';


    v_payload := v_payload || jsonb_build_object(

        'name', 'QA Deferred Item',

        'sku', 'QA-DEFERRED-001',

        'registrationMode', 'deferred'

    );


    v_result := public.register_inventory_item(

        f.workspace_a,

        f.manager_id,

        f.manager_session,

        v_request,

        v_payload

    );


    IF v_result ->> 'referenceNumber'

        IS DISTINCT FROM 'INV-000003'

    OR (v_result ->> 'openingQuantity')::numeric

        IS DISTINCT FROM 0::numeric

    OR v_result ->> 'openingMovementId' IS NOT NULL

    OR v_result ->> 'openingLotId' IS NOT NULL

    THEN

        RAISE EXCEPTION
            'Deferred registration result is invalid.';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM public.inventory_stock_balances

        WHERE workspace_id = f.workspace_a

          AND item_id = (v_result ->> 'itemId')::uuid

    ) THEN

        RAISE EXCEPTION
            'Deferred registration created unexpected stock.';

    END IF;


    INSERT INTO registration_results

    VALUES (

        'deferred',

        f.workspace_a,

        v_request,

        v_payload,

        v_result

    );


    RAISE NOTICE
        'PASS: Deferred catalog item created without stock.';

END;
$$;


-- ============================================================
-- SECTION 11: IDEMPOTENT REQUEST REPLAY
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    t registration_results%ROWTYPE;

    v_result jsonb;

    v_count_before bigint;

    v_count_after bigint;

BEGIN

    SELECT * INTO f FROM registration_qa;


    SELECT * INTO t

    FROM registration_results

    WHERE test_name = 'manual';


    SELECT count(*)

    INTO v_count_before

    FROM public.inventory_request_registry

    WHERE workspace_id = f.workspace_a;


    v_result := public.register_inventory_item(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        t.request_id,

        t.payload

    );


    IF (v_result ->> 'replayed')::boolean

        IS DISTINCT FROM true

    OR (v_result - 'replayed')

        IS DISTINCT FROM (t.result - 'replayed')

    THEN

        RAISE EXCEPTION
            'Registration replay result differs from original.';

    END IF;


    SELECT count(*)

    INTO v_count_after

    FROM public.inventory_request_registry

    WHERE workspace_id = f.workspace_a;


    IF v_count_after <> v_count_before THEN

        RAISE EXCEPTION
            'Registration replay created additional identities.';

    END IF;


    IF (

        SELECT last_number

        FROM public.inventory_reference_sequences

        WHERE workspace_id = f.workspace_a

    ) IS DISTINCT FROM 3::bigint THEN

        RAISE EXCEPTION
            'Registration replay advanced the reference counter.';

    END IF;


    RAISE NOTICE
        'PASS: Identical request replay did not duplicate registration.';

END;
$$;


-- ============================================================
-- SECTION 12: REJECTION TEST HELPER
-- ============================================================

CREATE FUNCTION pg_temp.expect_registration_error (

    p_workspace uuid,

    p_actor uuid,

    p_session uuid,

    p_request uuid,

    p_payload jsonb,

    p_expected_state text

)

RETURNS void

LANGUAGE plpgsql

AS $$
DECLARE

    v_actual_state text;

    v_message text;

BEGIN

    BEGIN

        PERFORM public.register_inventory_item(

            p_workspace,

            p_actor,

            p_session,

            p_request,

            p_payload

        );

    EXCEPTION

        WHEN OTHERS THEN

            GET STACKED DIAGNOSTICS

                v_actual_state = RETURNED_SQLSTATE,

                v_message = MESSAGE_TEXT;

    END;


    IF v_actual_state IS DISTINCT FROM p_expected_state THEN

        RAISE EXCEPTION

            'Expected SQLSTATE %, received %: %',

            p_expected_state,

            coalesce(v_actual_state, 'NO ERROR'),

            coalesce(v_message, 'Operation unexpectedly succeeded');

    END IF;

END;
$$;


-- ============================================================
-- SECTION 13: INVALID REGISTRATION AND SECURITY TESTS
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    t registration_results%ROWTYPE;

    c registration_results%ROWTYPE;

    v_other_category uuid;

    v_movement_request uuid;

    v_before jsonb;

    v_after jsonb;

BEGIN

    SELECT * INTO f FROM registration_qa;


    SELECT * INTO t

    FROM registration_results

    WHERE test_name = 'manual';


    SELECT * INTO c

    FROM registration_results

    WHERE test_name = 'calculated';


    SELECT jsonb_build_object(

        'items', (
            SELECT count(*)
            FROM public.inventory_items
            WHERE workspace_id = f.workspace_a
        ),

        'registrations', (
            SELECT count(*)
            FROM public.inventory_item_registrations
            WHERE workspace_id = f.workspace_a
        ),

        'movements', (
            SELECT count(*)
            FROM public.inventory_stock_movements
            WHERE workspace_id = f.workspace_a
        ),

        'registry', (
            SELECT count(*)
            FROM public.inventory_request_registry
            WHERE workspace_id = f.workspace_a
        ),

        'counter', (
            SELECT last_number
            FROM public.inventory_reference_sequences
            WHERE workspace_id = f.workspace_a
        )

    )

    INTO v_before;


    -- Conflicting payload with original request.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        t.request_id,

        t.payload || '{"name":"Conflicting Item"}'::jsonb,

        '23505'

    );


    -- Different actor replay.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.admin_id,

        f.admin_session,

        t.request_id,

        t.payload,

        '42501'

    );


    -- Duplicate SKU using a new request.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload,

        '23505'

    );


    -- Insufficient permissions.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.member_id,

        f.member_session,

        gen_random_uuid(),

        t.payload,

        '42501'

    );


    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.viewer_id,

        f.viewer_session,

        gen_random_uuid(),

        t.payload,

        '42501'

    );


    -- Expired session.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.expired_session,

        gen_random_uuid(),

        t.payload,

        '28000'

    );


    -- Revoked session.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.revoked_session,

        gen_random_uuid(),

        t.payload,

        '28000'

    );


    -- Wrong session owner.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.admin_session,

        gen_random_uuid(),

        t.payload,

        '28000'

    );


    -- Uninitialized workspace.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_c,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload,

        '55000'

    );


    RAISE NOTICE
        'PASS: Authorization and replay security tests.';


    -- Invalid registration mode.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload || '{"registrationMode":"invalid"}'::jsonb,

        '22023'

    );


    -- Negative quantity.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload || '{"openingQuantity":-1}'::jsonb,

        '22023'

    );


    -- Excess decimal precision.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload || '{"openingQuantity":1.0000001}'::jsonb,

        '22023'

    );


    -- Missing opening location.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload - 'openingLocationId',

        '22023'

    );


    -- Unsupported currency.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload || '{"currencyCode":"EUR"}'::jsonb,

        '22023'

    );


    -- Unknown registration property.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload || '{"referenceNumber":"INV-999999"}'::jsonb,

        '22023'

    );


    -- Missing required measurement.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.admin_id,

        f.admin_session,

        gen_random_uuid(),

        c.payload || '{"dimensions":{"A":2,"B":8}}'::jsonb,

        '22023'

    );


    -- Negative measurement.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.admin_id,

        f.admin_session,

        gen_random_uuid(),

        c.payload || '{"dimensions":{"A":-2,"B":8,"C":10}}'::jsonb,

        '22023'

    );


    -- Undeclared measurement field.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.admin_id,

        f.admin_session,

        gen_random_uuid(),

        c.payload || '{"dimensions":{"A":2,"B":8,"C":10,"D":5}}'::jsonb,

        '22023'

    );


    -- Fractional piece count.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.admin_id,

        f.admin_session,

        gen_random_uuid(),

        c.payload || '{"pieces":1.5}'::jsonb,

        '22023'

    );


    -- Calculated registration with manual quantity.

    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.admin_id,

        f.admin_session,

        gen_random_uuid(),

        c.payload || '{"openingQuantity":100}'::jsonb,

        '22023'

    );


    RAISE NOTICE
        'PASS: Invalid registration and measurement payloads rejected.';


    -- Cross-workspace category.

    SELECT id

    INTO STRICT v_other_category

    FROM public.inventory_categories

    WHERE workspace_id = f.workspace_b

      AND name = 'Hardware';


    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        gen_random_uuid(),

        t.payload || jsonb_build_object(

            'categoryId',

            v_other_category

        ),

        '22023'

    );


    -- Existing stock movement request cannot become a registration.

    SELECT request_id

    INTO STRICT v_movement_request

    FROM public.inventory_stock_movements

    WHERE workspace_id = f.workspace_a

      AND id = (

          t.result ->> 'openingMovementId'

      )::uuid;


    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        v_movement_request,

        t.payload,

        '23505'

    );


    RAISE NOTICE
        'PASS: Workspace isolation and cross-operation collision rejection.';


    SELECT jsonb_build_object(

        'items', (
            SELECT count(*)
            FROM public.inventory_items
            WHERE workspace_id = f.workspace_a
        ),

        'registrations', (
            SELECT count(*)
            FROM public.inventory_item_registrations
            WHERE workspace_id = f.workspace_a
        ),

        'movements', (
            SELECT count(*)
            FROM public.inventory_stock_movements
            WHERE workspace_id = f.workspace_a
        ),

        'registry', (
            SELECT count(*)
            FROM public.inventory_request_registry
            WHERE workspace_id = f.workspace_a
        ),

        'counter', (
            SELECT last_number
            FROM public.inventory_reference_sequences
            WHERE workspace_id = f.workspace_a
        )

    )

    INTO v_after;


    IF v_after IS DISTINCT FROM v_before THEN

        RAISE EXCEPTION
            'Rejected registrations modified transaction counts.';

    END IF;


    RAISE NOTICE
        'PASS: Rejected registrations preserved item and reference counts.';

END;
$$;


-- ============================================================
-- SECTION 14: CROSS-WORKSPACE REFERENCE AND REQUEST ISOLATION
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    t registration_results%ROWTYPE;

    v_category uuid;

    v_unit uuid;

    v_location uuid;

    v_payload jsonb;

    v_result jsonb;

BEGIN

    SELECT * INTO f FROM registration_qa;


    SELECT * INTO t

    FROM registration_results

    WHERE test_name = 'manual';


    SELECT id INTO STRICT v_category

    FROM public.inventory_categories

    WHERE workspace_id = f.workspace_b

      AND name = 'Hardware';


    SELECT id INTO STRICT v_unit

    FROM public.inventory_units

    WHERE workspace_id = f.workspace_b

      AND code = 'each';


    SELECT id INTO STRICT v_location

    FROM public.inventory_locations

    WHERE workspace_id = f.workspace_b

      AND code = 'GENERAL';


    v_payload := t.payload || jsonb_build_object(

        'categoryId', v_category,

        'unitId', v_unit,

        'openingLocationId', v_location,

        'openingQuantity', 50

    );


    v_result := public.register_inventory_item(

        f.workspace_b,

        f.owner_id,

        f.owner_session,

        t.request_id,

        v_payload

    );


    IF v_result ->> 'referenceNumber'

        IS DISTINCT FROM 'INV-000001'

    OR (v_result ->> 'openingQuantity')::numeric

        IS DISTINCT FROM 50::numeric

    OR v_result ->> 'itemId' = t.result ->> 'itemId'

    THEN

        RAISE EXCEPTION
            'Independent workspace registration failed.';

    END IF;


    INSERT INTO registration_results

    VALUES (

        'workspace-b',

        f.workspace_b,

        t.request_id,

        v_payload,

        v_result

    );


    RAISE NOTICE
        'PASS: Independent workspace reference and request allocation.';

END;
$$;


-- ============================================================
-- SECTION 15: FORCE LATE AUDIT FAILURE
-- ============================================================

CREATE FUNCTION pg_temp.reject_qa_registration_audit()

RETURNS trigger

LANGUAGE plpgsql

AS $$
BEGIN

    IF NEW.action = 'inventory.item.registered'

       AND NEW.new_data -> 'item' ->> 'sku'

           = 'QA-FORCED-ROLLBACK'

    THEN

        RAISE EXCEPTION
            'Intentional QA registration audit failure.'
            USING ERRCODE = 'P0001';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER qa_registration_audit_failure

BEFORE INSERT

ON public.opossum_audit_log

FOR EACH ROW

EXECUTE FUNCTION pg_temp.reject_qa_registration_audit();


DO $$
DECLARE

    f registration_qa%ROWTYPE;

    t registration_results%ROWTYPE;

    v_payload jsonb;

    v_request uuid := gen_random_uuid();

    v_before jsonb;

    v_after jsonb;

BEGIN

    SELECT * INTO f FROM registration_qa;


    SELECT * INTO t

    FROM registration_results

    WHERE test_name = 'manual';


    v_payload := t.payload || jsonb_build_object(

        'name', 'QA Rollback Item',

        'sku', 'QA-FORCED-ROLLBACK',

        'openingQuantity', 25

    );


    SELECT jsonb_build_object(

        'items', (
            SELECT jsonb_agg(to_jsonb(i) ORDER BY i.record_id)
            FROM public.inventory_items i
            WHERE i.workspace_id = f.workspace_a
        ),

        'records', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id)
            FROM public.opossum_records r
            WHERE r.workspace_id = f.workspace_a
        ),

        'registrations', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id)
            FROM public.inventory_item_registrations r
            WHERE r.workspace_id = f.workspace_a
        ),

        'balances', (
            SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id)
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id = f.workspace_a
        ),

        'movements', (
            SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id)
            FROM public.inventory_stock_movements m
            WHERE m.workspace_id = f.workspace_a
        ),

        'lots', (
            SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id)
            FROM public.inventory_lots l
            WHERE l.workspace_id = f.workspace_a
        ),

        'registry', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.request_id)
            FROM public.inventory_request_registry r
            WHERE r.workspace_id = f.workspace_a
        ),

        'audits', (
            SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id)
            FROM public.opossum_audit_log a
            WHERE a.workspace_id = f.workspace_a
        ),

        'counter', (
            SELECT to_jsonb(s)
            FROM public.inventory_reference_sequences s
            WHERE s.workspace_id = f.workspace_a
        )

    )

    INTO v_before;


    PERFORM pg_temp.expect_registration_error(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        v_request,

        v_payload,

        'P0001'

    );


    SELECT jsonb_build_object(

        'items', (
            SELECT jsonb_agg(to_jsonb(i) ORDER BY i.record_id)
            FROM public.inventory_items i
            WHERE i.workspace_id = f.workspace_a
        ),

        'records', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id)
            FROM public.opossum_records r
            WHERE r.workspace_id = f.workspace_a
        ),

        'registrations', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id)
            FROM public.inventory_item_registrations r
            WHERE r.workspace_id = f.workspace_a
        ),

        'balances', (
            SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id)
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id = f.workspace_a
        ),

        'movements', (
            SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id)
            FROM public.inventory_stock_movements m
            WHERE m.workspace_id = f.workspace_a
        ),

        'lots', (
            SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id)
            FROM public.inventory_lots l
            WHERE l.workspace_id = f.workspace_a
        ),

        'registry', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.request_id)
            FROM public.inventory_request_registry r
            WHERE r.workspace_id = f.workspace_a
        ),

        'audits', (
            SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id)
            FROM public.opossum_audit_log a
            WHERE a.workspace_id = f.workspace_a
        ),

        'counter', (
            SELECT to_jsonb(s)
            FROM public.inventory_reference_sequences s
            WHERE s.workspace_id = f.workspace_a
        )

    )

    INTO v_after;


    IF v_after IS DISTINCT FROM v_before THEN

        RAISE EXCEPTION
            'Late registration failure left partial database changes.';

    END IF;


    RAISE NOTICE
        'PASS: Late audit failure rolled back the complete registration.';


    INSERT INTO registration_results

    VALUES (

        'rollback-retry',

        f.workspace_a,

        v_request,

        v_payload,

        '{}'::jsonb

    );

END;
$$;


DROP TRIGGER qa_registration_audit_failure

ON public.opossum_audit_log;


-- ============================================================
-- SECTION 16: RETRY FAILED REGISTRATION
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    t registration_results%ROWTYPE;

    v_result jsonb;

BEGIN

    SELECT * INTO f FROM registration_qa;


    SELECT * INTO t

    FROM registration_results

    WHERE test_name = 'rollback-retry';


    v_result := public.register_inventory_item(

        f.workspace_a,

        f.owner_id,

        f.owner_session,

        t.request_id,

        t.payload

    );


    IF v_result ->> 'referenceNumber'

        IS DISTINCT FROM 'INV-000004'

    OR (v_result ->> 'openingQuantity')::numeric

        IS DISTINCT FROM 25::numeric

    OR (v_result ->> 'replayed')::boolean

        IS DISTINCT FROM false

    THEN

        RAISE EXCEPTION
            'Registration retry after rollback failed.';

    END IF;


    UPDATE registration_results

    SET result = v_result

    WHERE test_name = 'rollback-retry';


    RAISE NOTICE
        'PASS: Failed request successfully retried without a reference gap.';

END;
$$;


-- ============================================================
-- SECTION 17: VERIFY DEFERRED RELATIONSHIP CONSTRAINTS
-- ============================================================

SET CONSTRAINTS ALL IMMEDIATE;

SET CONSTRAINTS ALL DEFERRED;


\echo PASS: Deferred registry and authorization constraints validated.


-- ============================================================
-- SECTION 18: IMMUTABLE HISTORY AND REFERENCE PROTECTION
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    v_test text;

    v_sql text;

    v_failed boolean;

BEGIN

    SELECT * INTO f FROM registration_qa;


    FOR v_test, v_sql IN

        SELECT *

        FROM (

            VALUES

                (

                    'item reference update',

                    format(

                        'UPDATE public.inventory_items
                         SET reference_number = %L
                         WHERE workspace_id = %L',

                        'INV-999999',

                        f.workspace_a

                    )

                ),

                (

                    'registration history update',

                    format(

                        'UPDATE public.inventory_item_registrations
                         SET created_at = clock_timestamp()
                         WHERE workspace_id = %L',

                        f.workspace_a

                    )

                ),

                (

                    'registration history deletion',

                    format(

                        'DELETE FROM public.inventory_item_registrations
                         WHERE workspace_id = %L',

                        f.workspace_a

                    )

                ),

                (

                    'registration history truncation',

                    'TRUNCATE public.inventory_item_registrations'

                ),

                (

                    'reference counter rollback',

                    format(

                        'UPDATE public.inventory_reference_sequences
                         SET last_number = 0
                         WHERE workspace_id = %L',

                        f.workspace_a

                    )

                ),

                (

                    'reference counter deletion',

                    format(

                        'DELETE FROM public.inventory_reference_sequences
                         WHERE workspace_id = %L',

                        f.workspace_a

                    )

                ),

                (

                    'reference counter truncation',

                    'TRUNCATE public.inventory_reference_sequences'

                )

        ) AS tests(test_name, command)

    LOOP

        v_failed := false;


        BEGIN

            EXECUTE v_sql;

        EXCEPTION

            WHEN SQLSTATE '55000' THEN

                v_failed := true;

        END;


        IF NOT v_failed THEN

            RAISE EXCEPTION

                'Protection failed: %',

                v_test;

        END IF;


        RAISE NOTICE

            'PASS: % rejected.',

            v_test;

    END LOOP;

END;
$$;


-- ============================================================
-- SECTION 19: DIRECT ITEM INSERTION PROTECTION
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    t registration_results%ROWTYPE;

    v_failed boolean := false;

BEGIN

    SELECT * INTO f FROM registration_qa;


    SELECT * INTO t

    FROM registration_results

    WHERE test_name = 'manual';


    BEGIN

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

            gen_random_uuid(),

            f.workspace_a,

            'INV-999999',

            'Unauthorized QA item',

            'UNAUTHORIZED-QA',

            (t.payload ->> 'categoryId')::uuid,

            (t.payload ->> 'unitId')::uuid

        );

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_failed := true;

    END;


    IF NOT v_failed THEN

        RAISE EXCEPTION
            'Direct Inventory item insertion was not rejected.';

    END IF;


    RAISE NOTICE
        'PASS: Unauthorized direct Inventory item insertion rejected.';

END;
$$;


-- ============================================================
-- SECTION 20: FINAL REGISTRATION RECONCILIATION
-- ============================================================

DO $$
DECLARE

    f registration_qa%ROWTYPE;

    v_discrepancies bigint;

BEGIN

    SELECT * INTO f FROM registration_qa;


    IF (

        SELECT count(*)

        FROM public.inventory_item_registrations

    ) IS DISTINCT FROM 5::bigint THEN

        RAISE EXCEPTION
            'Unexpected registration history count.';

    END IF;


    IF (

        SELECT count(*)

        FROM public.inventory_items

        WHERE workspace_id IN (

            f.workspace_a,

            f.workspace_b

        )

    ) IS DISTINCT FROM 5::bigint THEN

        RAISE EXCEPTION
            'Unexpected QA item count.';

    END IF;


    IF (

        SELECT count(*)

        FROM public.inventory_stock_movements

        WHERE workspace_id IN (

            f.workspace_a,

            f.workspace_b

        )

    ) IS DISTINCT FROM 4::bigint THEN

        RAISE EXCEPTION
            'Unexpected opening movement count.';

    END IF;


    IF (

        SELECT count(*)

        FROM public.inventory_stock_balances

        WHERE workspace_id IN (

            f.workspace_a,

            f.workspace_b

        )

    ) IS DISTINCT FROM 4::bigint THEN

        RAISE EXCEPTION
            'Unexpected opening balance count.';

    END IF;


    IF (

        SELECT count(*)

        FROM public.inventory_lots

        WHERE workspace_id IN (

            f.workspace_a,

            f.workspace_b

        )

    ) IS DISTINCT FROM 3::bigint THEN

        RAISE EXCEPTION
            'Unexpected opening lot count.';

    END IF;


    IF (

        SELECT count(*)

        FROM public.inventory_request_registry

        WHERE workspace_id IN (

            f.workspace_a,

            f.workspace_b

        )

    ) IS DISTINCT FROM 9::bigint THEN

        RAISE EXCEPTION
            'Unexpected QA request registry count.';

    END IF;


    IF (

        SELECT count(*)

        FROM public.opossum_audit_log

        WHERE workspace_id IN (

            f.workspace_a,

            f.workspace_b

        )

          AND action = 'inventory.item.registered'

    ) IS DISTINCT FROM 5::bigint THEN

        RAISE EXCEPTION
            'Unexpected registration audit count.';

    END IF;


    IF (

        SELECT last_number

        FROM public.inventory_reference_sequences

        WHERE workspace_id = f.workspace_a

    ) IS DISTINCT FROM 4::bigint THEN

        RAISE EXCEPTION
            'Workspace A reference counter is incorrect.';

    END IF;


    IF (

        SELECT last_number

        FROM public.inventory_reference_sequences

        WHERE workspace_id = f.workspace_b

    ) IS DISTINCT FROM 1::bigint THEN

        RAISE EXCEPTION
            'Workspace B reference counter is incorrect.';

    END IF;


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
            'Shared request registry discrepancies: %',

            v_discrepancies;

    END IF;


    RAISE NOTICE
        'PASS: All four request registry classifications reconciled.';


    IF EXISTS (

        SELECT 1

        FROM public.inventory_stock_balances b

        WHERE b.workspace_id IN (

            f.workspace_a,

            f.workspace_b

        )

          AND b.quantity IS DISTINCT FROM (

              SELECT coalesce(

                  sum(m.quantity_change),

                  0

              )

              FROM public.inventory_stock_movements m

              WHERE m.workspace_id = b.workspace_id

                AND m.balance_id = b.id

          )

    ) THEN

        RAISE EXCEPTION
            'QA stock ledger discrepancies detected.';

    END IF;


    RAISE NOTICE
        'PASS: All QA opening stock balances reconciled.';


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

    ) THEN

        RAISE EXCEPTION
            'Residual transaction authorization gates detected.';

    END IF;


    RAISE NOTICE
        'PASS: All four transaction authorization tables are empty.';

END;
$$;


-- ============================================================
-- SECTION 21: REGRESSION RESULTS
-- ============================================================

\echo
\echo ==========================================
\echo MIGRATION 020 FUNCTIONAL REGRESSION RESULTS
\echo ==========================================


SELECT

    test_name,

    result ->> 'referenceNumber' AS reference_number,

    result ->> 'registrationMode' AS registration_mode,

    result ->> 'openingQuantity' AS opening_quantity,

    result ->> 'replayed' AS replayed

FROM registration_results

ORDER BY

    workspace_id,

    reference_number;


SELECT

    (SELECT count(*)

     FROM public.inventory_item_registrations)

        AS registrations,

    (SELECT count(*)

     FROM public.inventory_reference_sequences)

        AS reference_counters,

    (SELECT count(*)

     FROM public.inventory_request_registry)

        AS global_registry,

    (SELECT count(*)

     FROM public.inventory_registration_authorizations)

        AS registration_gates;


-- ============================================================
-- SECTION 22: ROLLBACK ALL REGRESSION CHANGES
-- ============================================================

ROLLBACK;


-- ============================================================
-- SECTION 23: POST-ROLLBACK BASELINE VERIFICATION
-- ============================================================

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

    AND NOT EXISTS (

        SELECT 1

        FROM public.schema_migrations

        WHERE version = '020'

    )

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

        FROM public.inventory_stock_balances

    ) = :original_balances

    AND (

        SELECT count(*)

        FROM public.inventory_stock_movements

    ) = :original_movements

    AND (

        SELECT count(*)

        FROM public.inventory_stock_transfers

    ) = :original_transfers

    AND (

        SELECT count(*)

        FROM public.inventory_stock_reversals

    ) = :original_reversals

    AND (

        SELECT count(*)

        FROM public.inventory_request_registry

    ) = :original_registry

) AS baseline_restored

\gset


\if :baseline_restored

    \echo PASS: Migration 020 architecture rolled back.
    \echo PASS: Original database baseline counts restored.
    \echo SUCCESS: Migration 020 functional regression completed.

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'Original database baseline was not restored.';

    END;
    $$;

\endif


-- ============================================================
-- END MIGRATION 020 FUNCTIONAL REGRESSION
-- ============================================================