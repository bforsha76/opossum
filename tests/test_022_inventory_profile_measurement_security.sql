-- ============================================================
-- OPOSSUM CORE
-- Migration 022
-- Historical Measurement and Profile Security Verification
-- ============================================================

\set ON_ERROR_STOP on

BEGIN;

SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '10s';

DO $test$

DECLARE

    v_workspace uuid := gen_random_uuid();
    v_owner uuid := gen_random_uuid();
    v_session uuid := gen_random_uuid();

    v_member uuid := gen_random_uuid();
    v_member_session uuid := gen_random_uuid();

    v_other_workspace uuid := gen_random_uuid();

    v_profile uuid;
    v_category uuid;
    v_unit uuid;
    v_location uuid;

    v_request_one uuid := gen_random_uuid();
    v_request_two uuid := gen_random_uuid();
    v_request_three uuid := gen_random_uuid();

    v_publication_request uuid := gen_random_uuid();

    v_payload jsonb;
    v_profile_payload jsonb;

    v_original jsonb;
    v_revised jsonb;
    v_historical jsonb;
    v_publication jsonb;
    v_replay jsonb;

    v_original_item uuid;
    v_original_registration uuid;
    v_original_movement uuid;

    v_item_before jsonb;
    v_registration_before jsonb;
    v_movement_before jsonb;
    v_balance_before jsonb;
    v_audit_before jsonb;
    v_version_before jsonb;

    v_actual jsonb;
    v_quantity numeric;
    v_count bigint;

    v_rejected boolean;
    v_tests integer := 0;

BEGIN

    -- ========================================================
    -- DATABASE SAFETY
    -- ========================================================

    IF current_database() <> 'opossum_dev_migration_test'
       OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'
       OR inet_server_port() IS DISTINCT FROM 5432
    THEN
        RAISE EXCEPTION 'DATABASE SAFETY CHECK FAILED.';
    END IF;

    IF (
        SELECT max(version)
        FROM public.schema_migrations
    ) IS DISTINCT FROM '022'
    THEN
        RAISE EXCEPTION 'Unexpected migration baseline.';
    END IF;

    RAISE NOTICE 'PASS: Isolated Migration 022 database verified.';

    -- ========================================================
    -- CREATE SYNTHETIC TEST FIXTURES
    -- ========================================================

    INSERT INTO public.users (
        id,
        email,
        display_name
    )
    VALUES
        (
            v_owner,
            v_owner::text || '@example.invalid',
            'Migration 022 Measurement Owner'
        ),
        (
            v_member,
            v_member::text || '@example.invalid',
            'Migration 022 Restricted Member'
        );

    INSERT INTO public.workspaces (
        id,
        name,
        slug
    )
    VALUES
        (
            v_workspace,
            'Migration 022 Measurement QA',
            'migration-022-qa-' || v_workspace
        ),
        (
            v_other_workspace,
            'Migration 022 Other Workspace',
            'migration-022-qa-' || v_other_workspace
        );

    INSERT INTO public.workspace_members (
        workspace_id,
        user_id,
        role
    )
    VALUES
        (v_workspace, v_owner, 'owner'),
        (v_workspace, v_member, 'member'),
        (v_other_workspace, v_owner, 'owner');

    INSERT INTO public.user_sessions (
        id,
        user_id,
        token_hash,
        expires_at
    )
    VALUES
        (
            v_session,
            v_owner,
            md5(v_session::text) || md5(v_session::text),
            clock_timestamp() + interval '1 hour'
        ),
        (
            v_member_session,
            v_member,
            md5(v_member_session::text) ||
                md5(v_member_session::text),
            clock_timestamp() + interval '1 hour'
        );

    PERFORM public.initialize_inventory_workspace(
        v_workspace,
        v_owner,
        v_session
    );

    PERFORM public.initialize_inventory_workspace(
        v_other_workspace,
        v_owner,
        v_session
    );

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 01: Authenticated test workspaces.';

    -- ========================================================
    -- RESOLVE ORIGINAL MATERIAL PROFILE
    -- ========================================================

    SELECT
        p.record_id,
        v.category_id,
        v.output_unit_id,
        to_jsonb(v),
        jsonb_build_object(
            'name', 'Rough Lumber Revised QA',
            'categoryId', v.category_id,
            'outputUnitId', v.output_unit_id,
            'description', 'Migration 022 revised formula',
            'fieldDefinitions', v.field_definitions,
            'formula', '(' || v.formula || ')*2'
        )
    INTO STRICT
        v_profile,
        v_category,
        v_unit,
        v_version_before,
        v_profile_payload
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

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 02: Original profile and location resolved.';

    -- ========================================================
    -- REGISTER ORIGINAL CALCULATED ITEM
    -- ========================================================

    v_payload := jsonb_build_object(
        'name', 'Migration 022 Original Rough Lumber',
        'sku', 'QA-022-ORIGINAL',
        'categoryId', v_category,
        'unitId', v_unit,
        'unitCost', 2.50,
        'registrationMode', 'calculated',
        'profileId', v_profile,
        'profileVersion', 1,
        'dimensions', jsonb_build_object(
            'A', 2,
            'B', 8,
            'C', 10
        ),
        'pieces', 5,
        'openingLocationId', v_location
    );

    v_original := public.register_inventory_item(
        v_workspace,
        v_owner,
        v_session,
        v_request_one,
        v_payload
    );

    IF (v_original ->> 'openingQuantity')::numeric
        IS DISTINCT FROM 66.666667::numeric
    THEN
        RAISE EXCEPTION 'Original opening quantity incorrect.';
    END IF;

    IF v_original -> 'measurementSnapshot'
        ->> 'calculatedNumerator' IS DISTINCT FROM '40'
       OR v_original -> 'measurementSnapshot'
        ->> 'calculatedDenominator' IS DISTINCT FROM '3'
    THEN
        RAISE EXCEPTION 'Original rational snapshot incorrect.';
    END IF;

    v_original_item :=
        (v_original ->> 'itemId')::uuid;

    v_original_registration :=
        (v_original ->> 'registrationId')::uuid;

    v_original_movement :=
        (v_original ->> 'openingMovementId')::uuid;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 03: Original quantity 66.666667, fraction 40/3.';

    -- ========================================================
    -- CAPTURE COMPLETE HISTORICAL RECORDS
    -- ========================================================

    SELECT to_jsonb(t)
    INTO STRICT v_item_before
    FROM public.inventory_items t
    WHERE workspace_id = v_workspace
      AND record_id = v_original_item;

    SELECT to_jsonb(t)
    INTO STRICT v_registration_before
    FROM public.inventory_item_registrations t
    WHERE workspace_id = v_workspace
      AND id = v_original_registration;

    SELECT to_jsonb(t)
    INTO STRICT v_movement_before
    FROM public.inventory_stock_movements t
    WHERE workspace_id = v_workspace
      AND id = v_original_movement;

    SELECT to_jsonb(t)
    INTO STRICT v_balance_before
    FROM public.inventory_stock_balances t
    WHERE workspace_id = v_workspace
      AND item_id = v_original_item
      AND location_id = v_location;

    SELECT to_jsonb(t)
    INTO STRICT v_audit_before
    FROM public.opossum_audit_log t
    WHERE workspace_id = v_workspace
      AND record_id = v_original_item
      AND action = 'inventory.item.registered';

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 04: Complete historical records captured.';

    -- ========================================================
    -- PUBLISH REVISED MATERIAL PROFILE
    -- ========================================================

    v_publication :=
        public.publish_inventory_material_profile_version(
            v_workspace,
            v_owner,
            v_session,
            v_publication_request,
            v_profile,
            1,
            v_profile_payload
        );

    IF v_publication ->> 'versionNumber'
        IS DISTINCT FROM '2'
    THEN
        RAISE EXCEPTION 'Revised profile publication failed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 05: Revised profile Version 2 published.';

    -- ========================================================
    -- VERIFY ORIGINAL PROFILE VERSION PRESERVED
    -- ========================================================

    SELECT to_jsonb(t)
    INTO STRICT v_actual
    FROM public.inventory_material_profile_versions t
    WHERE workspace_id = v_workspace
      AND profile_id = v_profile
      AND version_number = 1;

    IF v_actual IS DISTINCT FROM v_version_before THEN
        RAISE EXCEPTION 'Historical profile definition changed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 06: Original profile version identical.';

    -- ========================================================
    -- REGISTER ITEM USING NEW VERSION
    -- ========================================================

    v_revised := public.register_inventory_item(
        v_workspace,
        v_owner,
        v_session,
        v_request_two,
        v_payload || jsonb_build_object(
            'name', 'Migration 022 Revised Rough Lumber',
            'sku', 'QA-022-REVISED',
            'profileVersion', 2
        )
    );

    IF (v_revised ->> 'openingQuantity')::numeric
        IS DISTINCT FROM 133.333333::numeric
    THEN
        RAISE EXCEPTION 'Revised opening quantity incorrect.';
    END IF;

    IF v_revised -> 'measurementSnapshot'
        ->> 'calculatedNumerator' IS DISTINCT FROM '80'
       OR v_revised -> 'measurementSnapshot'
        ->> 'calculatedDenominator' IS DISTINCT FROM '3'
    THEN
        RAISE EXCEPTION 'Revised rational snapshot incorrect.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_items
        WHERE workspace_id = v_workspace
          AND record_id = (v_revised ->> 'itemId')::uuid
          AND material_profile_id = v_profile
          AND material_profile_version = 2
          AND measurement_snapshot =
              v_revised -> 'measurementSnapshot'
    ) THEN
        RAISE EXCEPTION 'Revised item version linkage incorrect.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 07: Revised quantity 133.333333, fraction 80/3.';

    -- ========================================================
    -- EXPLICIT HISTORICAL VERSION REGISTRATION
    -- ========================================================

    v_historical := public.register_inventory_item(
        v_workspace,
        v_owner,
        v_session,
        v_request_three,
        v_payload || jsonb_build_object(
            'name', 'Migration 022 Historical Rough Lumber',
            'sku', 'QA-022-HISTORICAL',
            'profileVersion', 1
        )
    );

    IF (v_historical ->> 'openingQuantity')::numeric
        IS DISTINCT FROM 66.666667::numeric
    THEN
        RAISE EXCEPTION 'Historical version calculation changed.';
    END IF;

    IF v_historical -> 'measurementSnapshot'
        IS DISTINCT FROM v_original -> 'measurementSnapshot'
    THEN
        RAISE EXCEPTION 'Historical version snapshot changed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 08: Historical version remains selectable.';

    -- ========================================================
    -- REPLAY ORIGINAL REGISTRATION
    -- ========================================================

    v_replay := public.register_inventory_item(
        v_workspace,
        v_owner,
        v_session,
        v_request_one,
        v_payload
    );

    IF v_replay IS DISTINCT FROM (
        v_original || jsonb_build_object('replayed', true)
    ) THEN
        RAISE EXCEPTION 'Historical registration replay changed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 09: Original registration replay identical.';

    -- ========================================================
    -- VERIFY COMPLETE ORIGINAL ITEM
    -- ========================================================

    SELECT to_jsonb(t)
    INTO STRICT v_actual
    FROM public.inventory_items t
    WHERE workspace_id = v_workspace
      AND record_id = v_original_item;

    IF v_actual IS DISTINCT FROM v_item_before THEN
        RAISE EXCEPTION 'Original item record changed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 10: Original item record identical.';

    -- ========================================================
    -- VERIFY COMPLETE ORIGINAL REGISTRATION
    -- ========================================================

    SELECT to_jsonb(t)
    INTO STRICT v_actual
    FROM public.inventory_item_registrations t
    WHERE workspace_id = v_workspace
      AND id = v_original_registration;

    IF v_actual IS DISTINCT FROM v_registration_before THEN
        RAISE EXCEPTION 'Original registration changed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 11: Original registration history identical.';

    -- ========================================================
    -- VERIFY COMPLETE ORIGINAL MOVEMENT
    -- ========================================================

    SELECT to_jsonb(t)
    INTO STRICT v_actual
    FROM public.inventory_stock_movements t
    WHERE workspace_id = v_workspace
      AND id = v_original_movement;

    IF v_actual IS DISTINCT FROM v_movement_before THEN
        RAISE EXCEPTION 'Original opening movement changed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 12: Original stock movement identical.';

    -- ========================================================
    -- VERIFY COMPLETE ORIGINAL STOCK BALANCE
    -- ========================================================

    SELECT to_jsonb(t)
    INTO STRICT v_actual
    FROM public.inventory_stock_balances t
    WHERE workspace_id = v_workspace
      AND item_id = v_original_item
      AND location_id = v_location;

    IF v_actual IS DISTINCT FROM v_balance_before THEN
        RAISE EXCEPTION 'Original stock balance changed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 13: Original stock balance identical.';

    -- ========================================================
    -- VERIFY COMPLETE ORIGINAL AUDIT
    -- ========================================================

    SELECT to_jsonb(t)
    INTO STRICT v_actual
    FROM public.opossum_audit_log t
    WHERE workspace_id = v_workspace
      AND record_id = v_original_item
      AND action = 'inventory.item.registered';

    IF v_actual IS DISTINCT FROM v_audit_before THEN
        RAISE EXCEPTION 'Original registration audit changed.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 14: Original audit history identical.';

    -- ========================================================
    -- RESTRICTED MEMBER CANNOT CREATE PROFILE
    -- ========================================================

    v_rejected := false;

    BEGIN

        PERFORM public.create_inventory_material_profile(
            v_workspace,
            v_member,
            v_member_session,
            gen_random_uuid(),
            v_profile_payload || jsonb_build_object(
                'name', 'Unauthorized Profile'
            )
        );

    EXCEPTION
        WHEN insufficient_privilege THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Restricted member created profile.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 15: Restricted member creation denied.';

    -- ========================================================
    -- RESTRICTED MEMBER CANNOT PUBLISH PROFILE
    -- ========================================================

    v_rejected := false;

    BEGIN

        PERFORM public.publish_inventory_material_profile_version(
            v_workspace,
            v_member,
            v_member_session,
            gen_random_uuid(),
            v_profile,
            2,
            v_profile_payload
        );

    EXCEPTION
        WHEN insufficient_privilege THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Restricted member published profile.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 16: Restricted member publication denied.';

    -- ========================================================
    -- SESSION ACTOR MISMATCH
    -- ========================================================

    v_rejected := false;

    BEGIN

        PERFORM public.create_inventory_material_profile(
            v_workspace,
            v_owner,
            v_member_session,
            gen_random_uuid(),
            v_profile_payload
        );

    EXCEPTION
        WHEN SQLSTATE '28000' THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Mismatched session accepted.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 17: Session actor mismatch denied.';

    -- ========================================================
    -- DIRECT PROFILE UPDATE REJECTED
    -- ========================================================

    v_rejected := false;

    BEGIN

        UPDATE public.inventory_material_profiles
        SET name = 'Unauthorized Direct Update'
        WHERE workspace_id = v_workspace
          AND record_id = v_profile;

    EXCEPTION
        WHEN SQLSTATE '55000'
          OR insufficient_privilege THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Direct profile update accepted.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 18: Direct profile update blocked.';

    -- ========================================================
    -- DIRECT HISTORICAL VERSION UPDATE REJECTED
    -- ========================================================

    v_rejected := false;

    BEGIN

        UPDATE public.inventory_material_profile_versions
        SET formula = 'A'
        WHERE workspace_id = v_workspace
          AND profile_id = v_profile
          AND version_number = 1;

    EXCEPTION
        WHEN SQLSTATE '55000'
          OR insufficient_privilege THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Direct historical version update accepted.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 19: Historical version update blocked.';

    -- ========================================================
    -- DIRECT PROFILE DELETION REJECTED
    -- ========================================================

    v_rejected := false;

    BEGIN

        DELETE FROM public.inventory_material_profiles
        WHERE workspace_id = v_workspace
          AND record_id = v_profile;

    EXCEPTION
        WHEN SQLSTATE '55000'
          OR insufficient_privilege THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Direct profile deletion accepted.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 20: Direct profile deletion blocked.';

    -- ========================================================
    -- REVOKED SESSION CANNOT REPLAY PUBLICATION
    -- ========================================================

    UPDATE public.user_sessions
    SET revoked_at = clock_timestamp()
    WHERE id = v_session;

    v_rejected := false;

    BEGIN

        PERFORM public.publish_inventory_material_profile_version(
            v_workspace,
            v_owner,
            v_session,
            v_publication_request,
            v_profile,
            1,
            v_profile_payload
        );

    EXCEPTION
        WHEN SQLSTATE '28000' THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Revoked session replay accepted.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 21: Revoked session replay denied.';

    -- ========================================================
    -- VERIFY FINAL REGISTRATION COUNTS
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_item_registrations
    WHERE workspace_id = v_workspace;

    IF v_count <> 3 THEN
        RAISE EXCEPTION 'Unexpected registration count: %', v_count;
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.inventory_items
    WHERE workspace_id = v_workspace;

    IF v_count <> 3 THEN
        RAISE EXCEPTION 'Unexpected item count: %', v_count;
    END IF;

    SELECT count(*), coalesce(sum(quantity_change), 0)
    INTO v_count, v_quantity
    FROM public.inventory_stock_movements
    WHERE workspace_id = v_workspace;

    IF v_count <> 3
       OR v_quantity IS DISTINCT FROM 266.666667::numeric
    THEN
        RAISE EXCEPTION 'Unexpected movement count or total.';
    END IF;

    SELECT count(*), coalesce(sum(quantity), 0)
    INTO v_count, v_quantity
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace;

    IF v_count <> 3
       OR v_quantity IS DISTINCT FROM 266.666667::numeric
    THEN
        RAISE EXCEPTION 'Unexpected stock balance count or total.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 22: Three registrations and reconciled inventory.';

    -- ========================================================
    -- VERIFY PUBLICATION SIDE EFFECTS
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_material_profile_publications
    WHERE workspace_id = v_workspace;

    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Unexpected publication count: %', v_count;
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.inventory_material_profile_versions
    WHERE workspace_id = v_workspace
      AND profile_id = v_profile;

    IF v_count <> 2 THEN
        RAISE EXCEPTION 'Unexpected version count: %', v_count;
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 23: No unauthorized publication side effects.';

    -- ========================================================
    -- VERIFY TRANSACTION AUTHORIZATION CLEANUP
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
    THEN
        RAISE EXCEPTION 'Residual transaction authorizations.';
    END IF;

    v_tests := v_tests + 1;
    RAISE NOTICE 'PASS 24: All five authorization tables empty.';

    IF v_tests <> 24 THEN
        RAISE EXCEPTION 'Unexpected test count: %', v_tests;
    END IF;

    RAISE NOTICE '============================================';
    RAISE NOTICE 'PASS: ALL 24 MEASUREMENT AND SECURITY TESTS';
    RAISE NOTICE '============================================';

END;

$test$;

SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS: Deferred constraints validated.

ROLLBACK;

\echo PASS: All temporary test records rolled back.

-- ============================================================
-- END OF MIGRATION 022 MEASUREMENT AND SECURITY TESTS
-- ============================================================