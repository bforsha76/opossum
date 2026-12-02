-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- MIGRATION 021
-- Exact Rational Arithmetic Integration Test
--
-- Isolated migration test database only.
-- All test data rolled back.
-- ============================================================

\set ON_ERROR_STOP on

BEGIN;


-- ============================================================
-- SECTION 01: DATABASE SAFETY
-- ============================================================

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test'

       OR host(inet_server_addr()) <> '127.0.0.1'

       OR inet_server_port() <> 5432

    THEN

        RAISE EXCEPTION
            'Unsafe Inventory integration test database.';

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
        'PASS: Isolated Migration 021 test database verified.';

END;
$$;


-- ============================================================
-- SECTION 02: CALCULATED REGISTRATION INTEGRATION
-- ============================================================

DO $$
DECLARE

    v_workspace uuid := gen_random_uuid();

    v_owner uuid := gen_random_uuid();

    v_session uuid := gen_random_uuid();

    v_request uuid := gen_random_uuid();

    v_profile uuid;

    v_category uuid;

    v_unit uuid;

    v_location uuid;

    v_item uuid;

    v_registration uuid;

    v_movement uuid;

    v_payload jsonb;

    v_result jsonb;

    v_replay jsonb;

    v_snapshot jsonb;

    v_record_count bigint;

    v_quantity numeric;

    v_counter bigint;

BEGIN

    -- ========================================================
    -- CREATE FICTIONAL QA WORKSPACE
    -- ========================================================

    INSERT INTO public.users (

        id,

        email,

        display_name

    )

    VALUES (

        v_owner,

        v_owner::text || '@example.invalid',

        'Inventory 021 Formula Precision QA'

    );


    INSERT INTO public.workspaces (

        id,

        name,

        slug

    )

    VALUES (

        v_workspace,

        'Inventory 021 Formula Precision QA',

        'inventory-021-qa-' || v_workspace::text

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


    RAISE NOTICE
        'PASS: Authenticated fictional Inventory workspace initialized.';


    -- ========================================================
    -- SELECT ROUGH LUMBER MATERIAL PROFILE
    -- ========================================================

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

    WHERE p.workspace_id = v_workspace

      AND p.template_key = 'rough-lumber'

      AND v.version_number = 1;


    SELECT l.id

    INTO STRICT v_location

    FROM public.inventory_locations l

    JOIN public.inventory_warehouses w

      ON w.workspace_id = l.workspace_id

     AND w.id = l.warehouse_id

    WHERE l.workspace_id = v_workspace

      AND w.code = 'MAIN'

      AND l.code = 'GENERAL';


    RAISE NOTICE
        'PASS: Rough Lumber material profile and opening location resolved.';


    -- ========================================================
    -- CREATE CALCULATED REGISTRATION PAYLOAD
    -- ========================================================

    v_payload := jsonb_build_object(

        'name',

        'QA Exact Rational Rough Lumber',

        'sku',

        'QA-021-ROUGH-LUMBER',

        'categoryId',

        v_category,

        'unitId',

        v_unit,

        'unitCost',

        2.50,

        'registrationMode',

        'calculated',

        'profileId',

        v_profile,

        'profileVersion',

        1,

        'dimensions',

        jsonb_build_object(

            'A', 2,

            'B', 8,

            'C', 10

        ),

        'pieces',

        5,

        'openingLocationId',

        v_location

    );


    -- ========================================================
    -- REGISTER INVENTORY ITEM
    -- ========================================================

    v_result := public.register_inventory_item(

        v_workspace,

        v_owner,

        v_session,

        v_request,

        v_payload

    );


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
            'FAIL: Registration identifiers missing.';

    END IF;


    IF v_result ->> 'referenceNumber'

        IS DISTINCT FROM 'INV-000001'

    THEN

        RAISE EXCEPTION
            'FAIL: Calculated registration reference number.';

    END IF;


    IF (v_result ->> 'replayed')::boolean

        IS DISTINCT FROM false

    THEN

        RAISE EXCEPTION
            'FAIL: Original registration incorrectly replayed.';

    END IF;


    IF (v_result ->> 'openingQuantity')::numeric

        IS DISTINCT FROM 66.666667::numeric

    THEN

        RAISE EXCEPTION
            'FAIL: Calculated opening quantity.';

    END IF;


    RAISE NOTICE
        'PASS: Calculated item registered with 66.666667 board feet.';


    -- ========================================================
    -- VERIFY VERSION 2 MEASUREMENT SNAPSHOT
    -- ========================================================

    IF (v_snapshot ->> 'snapshotVersion')::integer

        IS DISTINCT FROM 2

    THEN

        RAISE EXCEPTION
            'FAIL: Measurement snapshot version.';

    END IF;


    IF v_snapshot ->> 'calculationEngine'

        IS DISTINCT FROM 'rational-v1'

    THEN

        RAISE EXCEPTION
            'FAIL: Calculation engine identifier.';

    END IF;


    IF v_snapshot ->> 'calculatedNumerator'

        IS DISTINCT FROM '40'

    THEN

        RAISE EXCEPTION
            'FAIL: Exact calculated numerator.';

    END IF;


    IF v_snapshot ->> 'calculatedDenominator'

        IS DISTINCT FROM '3'

    THEN

        RAISE EXCEPTION
            'FAIL: Exact calculated denominator.';

    END IF;


    IF (v_snapshot ->> 'calculatedTotal')::numeric

        IS DISTINCT FROM 66.666667::numeric

    THEN

        RAISE EXCEPTION
            'FAIL: Measurement snapshot calculated total.';

    END IF;


    IF (v_snapshot ->> 'quantityScale')::integer

        IS DISTINCT FROM 6

    THEN

        RAISE EXCEPTION
            'FAIL: Measurement snapshot quantity scale.';

    END IF;


    IF (v_snapshot ->> 'calculatedPerPiece')::numeric

        IS DISTINCT FROM

            public.round_inventory_rational(40,3,120)

    THEN

        RAISE EXCEPTION
            'FAIL: Per-piece decimal representation.';

    END IF;


    RAISE NOTICE
        'PASS: Version 2 snapshot preserves exact fraction 40/3.';


    -- ========================================================
    -- VERIFY PERSISTED INVENTORY ITEM
    -- ========================================================

    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_items

    WHERE workspace_id = v_workspace

      AND record_id = v_item

      AND reference_number = 'INV-000001'

      AND material_profile_id = v_profile

      AND material_profile_version = 1

      AND measurement_snapshot = v_snapshot;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Persisted Inventory item measurement snapshot.';

    END IF;


    RAISE NOTICE
        'PASS: Inventory item snapshot matches registration result.';


    -- ========================================================
    -- VERIFY IMMUTABLE REGISTRATION HISTORY
    -- ========================================================

    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_item_registrations

    WHERE workspace_id = v_workspace

      AND id = v_registration

      AND item_id = v_item

      AND request_id = v_request

      AND actor_user_id = v_owner

      AND registration_mode = 'calculated'

      AND measurement_snapshot = v_snapshot

      AND opening_quantity = 66.666667

      AND opening_movement_id = v_movement

      AND opening_location_id = v_location;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Immutable calculated registration history.';

    END IF;


    RAISE NOTICE
        'PASS: Immutable registration history verified.';


    -- ========================================================
    -- VERIFY OPENING STOCK MOVEMENT
    -- ========================================================

    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_stock_movements

    WHERE workspace_id = v_workspace

      AND id = v_movement

      AND item_id = v_item

      AND location_id = v_location

      AND kind = 'received'

      AND quantity_before = 0

      AND quantity_after = 66.666667

      AND quantity_change = 66.666667

      AND actor_user_id = v_owner;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Calculated opening stock movement.';

    END IF;


    SELECT coalesce(sum(quantity),0)

    INTO v_quantity

    FROM public.inventory_stock_balances

    WHERE workspace_id = v_workspace

      AND item_id = v_item

      AND location_id = v_location;


    IF v_quantity IS DISTINCT FROM 66.666667::numeric THEN

        RAISE EXCEPTION
            'FAIL: Calculated opening stock balance.';

    END IF;


    RAISE NOTICE
        'PASS: Opening movement and stock balance reconcile.';


    -- ========================================================
    -- VERIFY REQUEST REGISTRY RELATIONSHIPS
    -- ========================================================

    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_request_registry

    WHERE workspace_id = v_workspace

      AND request_id = v_request

      AND operation_type = 'item_registration'

      AND operation_id = v_registration;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Registration request identity.';

    END IF;


    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_request_registry

    WHERE workspace_id = v_workspace

      AND operation_type = 'stock_movement'

      AND operation_id = v_movement;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Opening movement request identity.';

    END IF;


    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_request_registry

    WHERE workspace_id = v_workspace;


    IF v_record_count <> 2 THEN

        RAISE EXCEPTION
            'FAIL: Unexpected workspace request registry count.';

    END IF;


    RAISE NOTICE
        'PASS: Both request registry identities verified.';


    -- ========================================================
    -- VERIFY REGISTRATION AUDIT
    -- ========================================================

    SELECT count(*)

    INTO v_record_count

    FROM public.opossum_audit_log

    WHERE workspace_id = v_workspace

      AND record_id = v_item

      AND actor_user_id = v_owner

      AND action = 'inventory.item.registered'

      AND new_data -> 'registration' ->> 'registrationId'

          = v_registration::text

      AND new_data -> 'registration' -> 'measurementSnapshot'

          = v_snapshot;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Calculated registration audit history.';

    END IF;


    RAISE NOTICE
        'PASS: Registration audit preserves exact measurement snapshot.';


    -- ========================================================
    -- VERIFY IDEMPOTENT REGISTRATION REPLAY
    -- ========================================================

    v_replay := public.register_inventory_item(

        v_workspace,

        v_owner,

        v_session,

        v_request,

        v_payload

    );


    IF (v_replay ->> 'replayed')::boolean

        IS DISTINCT FROM true

    THEN

        RAISE EXCEPTION
            'FAIL: Identical request was not replayed.';

    END IF;


    IF v_replay - 'replayed'

        IS DISTINCT FROM v_result - 'replayed'

    THEN

        RAISE EXCEPTION
            'FAIL: Replay changed the original registration result.';

    END IF;


    RAISE NOTICE
        'PASS: Identical request returns original rational snapshot.';


    -- ========================================================
    -- VERIFY NO DUPLICATE SIDE EFFECTS
    -- ========================================================

    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_items

    WHERE workspace_id = v_workspace;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Replay created duplicate Inventory items.';

    END IF;


    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_item_registrations

    WHERE workspace_id = v_workspace;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Replay created duplicate registrations.';

    END IF;


    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_stock_movements

    WHERE workspace_id = v_workspace;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Replay created duplicate stock movements.';

    END IF;


    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_stock_balances

    WHERE workspace_id = v_workspace

      AND quantity = 66.666667;


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Replay changed stock balance.';

    END IF;


    SELECT count(*)

    INTO v_record_count

    FROM public.inventory_request_registry

    WHERE workspace_id = v_workspace;


    IF v_record_count <> 2 THEN

        RAISE EXCEPTION
            'FAIL: Replay created duplicate request identities.';

    END IF;


    SELECT count(*)

    INTO v_record_count

    FROM public.opossum_audit_log

    WHERE workspace_id = v_workspace

      AND action = 'inventory.item.registered';


    IF v_record_count <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Replay created duplicate registration audits.';

    END IF;


    SELECT last_number

    INTO STRICT v_counter

    FROM public.inventory_reference_sequences

    WHERE workspace_id = v_workspace;


    IF v_counter <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Replay consumed another Inventory reference.';

    END IF;


    RAISE NOTICE
        'PASS: Replay produced no duplicate side effects.';


    -- ========================================================
    -- VERIFY AUTHORIZATION CLEANUP
    -- ========================================================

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
        'PASS: All four authorization tables are empty.';


    RAISE NOTICE
        '============================================';

    RAISE NOTICE
        'PASS: MIGRATION 021 CALCULATED REGISTRATION';

    RAISE NOTICE
        'Exact fraction: 40/3 board feet per piece';

    RAISE NOTICE
        'Piece count: 5';

    RAISE NOTICE
        'Opening quantity: 66.666667 board feet';

    RAISE NOTICE
        'Snapshot version: 2';

    RAISE NOTICE
        'Reference number: INV-000001';

    RAISE NOTICE
        'Registration replay: VERIFIED';

    RAISE NOTICE
        '============================================';

END;
$$;


-- ============================================================
-- SECTION 03: FORCE DEFERRED CONSTRAINT VALIDATION
-- ============================================================

SET CONSTRAINTS ALL IMMEDIATE;


-- ============================================================
-- SECTION 04: ROLLBACK ALL QA RECORDS
-- ============================================================

ROLLBACK;

\echo PASS: Migration 021 calculated registration test completed.
\echo PASS: All temporary integration test records rolled back.

-- ============================================================
-- END OF TEST
-- ============================================================s