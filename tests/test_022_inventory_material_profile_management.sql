-- ============================================================
-- OPOSSUM CORE
-- Migration 022 Functional Verification
-- Controlled Inventory Material Profile Management
-- ============================================================

BEGIN;

SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '10s';

DO $test$

DECLARE

    v_workspace_id uuid := gen_random_uuid();
    v_actor_id uuid := gen_random_uuid();
    v_session_id uuid := gen_random_uuid();

    v_create_request uuid := gen_random_uuid();
    v_publish_request uuid := gen_random_uuid();

    v_category_id uuid;
    v_unit_id uuid;

    v_profile_id uuid;
    v_manual_profile_id uuid;
    v_default_profile_id uuid;
    v_default_template_key text;

    v_payload jsonb;
    v_payload_v2 jsonb;
    v_payload_v3 jsonb;
    v_manual_payload jsonb;
    v_default_payload jsonb;

    v_initialization jsonb;
    v_created jsonb;
    v_published jsonb;
    v_replayed jsonb;
    v_result jsonb;

    v_version_one_before jsonb;
    v_version_one_after jsonb;
    v_version_two_before jsonb;

    v_count bigint;
    v_rejected boolean;
    v_tests integer := 0;

    v_fields jsonb := '[
        {
            "key":"A",
            "label":"Width",
            "unit":"ft",
            "required":true
        },
        {
            "key":"B",
            "label":"Length",
            "unit":"ft",
            "required":true
        }
    ]'::jsonb;

BEGIN

    -- ========================================================
    -- DATABASE SAFETY CHECK
    -- ========================================================

    IF current_database() <> 'opossum_dev_migration_test' THEN
        RAISE EXCEPTION 'Incorrect test database.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '022'
    ) THEN
        RAISE EXCEPTION 'Migration 022 is not installed.';
    END IF;

    RAISE NOTICE 'PASS: Database safety verification.';

    -- ========================================================
    -- CREATE DEDICATED TEST FIXTURES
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
        'migration022-' || v_actor_id || '@example.invalid',
        'Migration 022 Test User',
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
        'Migration 022 Functional Test Workspace',
        'migration022-' || v_workspace_id,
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

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 01: Dedicated authenticated test fixtures.';

    -- ========================================================
    -- DEFAULT WORKSPACE INITIALIZATION
    -- ========================================================

    v_initialization :=
        public.initialize_inventory_workspace(
            v_workspace_id,
            v_actor_id,
            v_session_id
        );

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations
        WHERE workspace_id = v_workspace_id
    ) THEN
        RAISE EXCEPTION 'Workspace initialization failed.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 02: Workspace initialization.';

    -- ========================================================
    -- VERIFY ELEVEN DEFAULT PROFILES
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_material_profiles
    WHERE workspace_id = v_workspace_id
      AND template_key IS NOT NULL;

    IF v_count <> 11 THEN
        RAISE EXCEPTION
            'Expected eleven default profiles, found %.',
            v_count;
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.inventory_material_profile_versions
    WHERE workspace_id = v_workspace_id
      AND version_number = 1;

    IF v_count <> 11 THEN
        RAISE EXCEPTION
            'Expected eleven initial versions, found %.',
            v_count;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_material_profile_publications
        WHERE workspace_id = v_workspace_id
    ) THEN
        RAISE EXCEPTION
            'Default initialization generated unexpected publication history.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 03: Eleven default profiles and versions.';

    -- ========================================================
    -- RESOLVE VALID CATEGORY AND UNIT
    -- ========================================================

    SELECT category_id, output_unit_id
    INTO STRICT v_category_id, v_unit_id
    FROM public.inventory_material_profile_versions v
    JOIN public.inventory_material_profiles p
      ON p.workspace_id = v.workspace_id
     AND p.record_id = v.profile_id
    WHERE v.workspace_id = v_workspace_id
      AND p.template_key = 'sheet-goods'
      AND v.version_number = 1;

    v_payload := jsonb_build_object(
        'name', 'Custom Area Profile',
        'categoryId', v_category_id,
        'outputUnitId', v_unit_id,
        'description', 'Functional area calculation test',
        'fieldDefinitions', v_fields,
        'formula', 'A*B'
    );

    -- ========================================================
    -- CREATE CUSTOM PROFILE
    -- ========================================================

    v_created :=
        public.create_inventory_material_profile(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_create_request,
            v_payload
        );

    v_profile_id := (v_created ->> 'profileId')::uuid;

    IF v_profile_id IS NULL
       OR (v_created ->> 'versionNumber') IS DISTINCT FROM '1'
       OR (v_created ->> 'publicationKind') IS DISTINCT FROM 'create'
       OR (v_created ->> 'replayed') IS DISTINCT FROM 'false'
    THEN
        RAISE EXCEPTION 'Custom profile creation failed.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 04: Custom calculated profile creation.';

    -- ========================================================
    -- CAPTURE INITIAL IMMUTABLE VERSION
    -- ========================================================

    SELECT to_jsonb(v)
    INTO STRICT v_version_one_before
    FROM public.inventory_material_profile_versions v
    WHERE workspace_id = v_workspace_id
      AND profile_id = v_profile_id
      AND version_number = 1;

    IF v_version_one_before ->> 'formula'
        IS DISTINCT FROM 'A*B'
    THEN
        RAISE EXCEPTION 'Version 1 formula mismatch.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 05: Initial version verified.';

    -- ========================================================
    -- IDENTICAL CREATION REQUEST REPLAY
    -- ========================================================

    v_replayed :=
        public.create_inventory_material_profile(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_create_request,
            v_payload
        );

    IF v_replayed IS DISTINCT FROM (
        v_created || jsonb_build_object('replayed', true)
    ) THEN
        RAISE EXCEPTION 'Creation replay result mismatch.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 06: Identical creation request replay.';

    -- ========================================================
    -- CONFLICTING CREATION REQUEST
    -- ========================================================

    v_rejected := false;

    BEGIN

        PERFORM public.create_inventory_material_profile(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_create_request,
            v_payload || jsonb_build_object(
                'name', 'Conflicting Profile'
            )
        );

    EXCEPTION
        WHEN unique_violation THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Conflicting creation request accepted.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 07: Conflicting request rejected.';

    -- ========================================================
    -- PUBLISH VERSION 2 AND RENAME PROFILE
    -- ========================================================

    v_payload_v2 := v_payload || jsonb_build_object(
        'name', 'Custom Area Profile Revised',
        'formula', 'A*B/2',
        'description', 'Revised area calculation'
    );

    v_published :=
        public.publish_inventory_material_profile_version(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_publish_request,
            v_profile_id,
            1,
            v_payload_v2
        );

    IF (v_published ->> 'versionNumber')
        IS DISTINCT FROM '2'
    THEN
        RAISE EXCEPTION 'Version 2 publication failed.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 08: Version 2 publication.';

    -- ========================================================
    -- STABLE PROFILE IDENTITY
    -- ========================================================

    IF (v_published ->> 'profileId')::uuid
        IS DISTINCT FROM v_profile_id
    THEN
        RAISE EXCEPTION 'Stable profile identity changed.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 09: Stable profile UUID preserved.';

    -- ========================================================
    -- VERIFY HISTORICAL VERSION UNCHANGED
    -- ========================================================

    SELECT to_jsonb(v)
    INTO STRICT v_version_one_after
    FROM public.inventory_material_profile_versions v
    WHERE workspace_id = v_workspace_id
      AND profile_id = v_profile_id
      AND version_number = 1;

    IF v_version_one_before
        IS DISTINCT FROM v_version_one_after
    THEN
        RAISE EXCEPTION 'Historical Version 1 was modified.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 10: Version 1 preserved exactly.';

    -- ========================================================
    -- VERIFY CURRENT PROFILE NAME
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_material_profiles
        WHERE workspace_id = v_workspace_id
          AND record_id = v_profile_id
          AND name = 'Custom Area Profile Revised'
          AND template_key IS NULL
    ) THEN
        RAISE EXCEPTION 'Profile rename verification failed.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 11: Controlled profile rename.';

    -- ========================================================
    -- PUBLICATION REPLAY
    -- ========================================================

    v_replayed :=
        public.publish_inventory_material_profile_version(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_publish_request,
            v_profile_id,
            1,
            v_payload_v2
        );

    IF v_replayed IS DISTINCT FROM (
        v_published || jsonb_build_object('replayed', true)
    ) THEN
        RAISE EXCEPTION 'Publication replay result mismatch.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 12: Identical publication replay.';

    -- ========================================================
    -- REJECT STALE EXPECTED VERSION
    -- ========================================================

    v_rejected := false;

    BEGIN

        PERFORM public.publish_inventory_material_profile_version(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_profile_id,
            1,
            v_payload_v2
        );

    EXCEPTION
        WHEN serialization_failure THEN
            v_rejected := true;
    END;

    IF NOT v_rejected THEN
        RAISE EXCEPTION 'Stale expected version was accepted.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 13: Stale version rejected.';

    -- ========================================================
    -- PUBLISH VERSION 3
    -- ========================================================

    SELECT to_jsonb(v)
    INTO STRICT v_version_two_before
    FROM public.inventory_material_profile_versions v
    WHERE workspace_id = v_workspace_id
      AND profile_id = v_profile_id
      AND version_number = 2;

    v_payload_v3 := v_payload_v2 || jsonb_build_object(
        'formula', 'A*B/3',
        'description', 'Third profile definition'
    );

    v_result :=
        public.publish_inventory_material_profile_version(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_profile_id,
            2,
            v_payload_v3
        );

    IF (v_result ->> 'versionNumber')
        IS DISTINCT FROM '3'
    THEN
        RAISE EXCEPTION 'Version 3 publication failed.';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.inventory_material_profile_versions
    WHERE workspace_id = v_workspace_id
      AND profile_id = v_profile_id;

    IF v_count <> 3 THEN
        RAISE EXCEPTION 'Unexpected profile version count.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_material_profile_versions v
        WHERE workspace_id = v_workspace_id
          AND profile_id = v_profile_id
          AND version_number = 2
          AND to_jsonb(v) = v_version_two_before
    ) THEN
        RAISE EXCEPTION 'Historical Version 2 was modified.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 14: Version 3 and historical continuity.';

    -- ========================================================
    -- CREATE MANUAL MATERIAL PROFILE
    -- ========================================================

    v_manual_payload := jsonb_build_object(
        'name', 'Custom Manual Profile',
        'categoryId', v_category_id,
        'outputUnitId', v_unit_id,
        'description', 'Manual measurement test',
        'fieldDefinitions', '[]'::jsonb,
        'formula', ''
    );

    v_result :=
        public.create_inventory_material_profile(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_manual_payload
        );

    v_manual_profile_id := (v_result ->> 'profileId')::uuid;

    IF v_manual_profile_id IS NULL
       OR (v_result -> 'definition' ->> 'calculationMode')
           IS DISTINCT FROM 'manual'
    THEN
        RAISE EXCEPTION 'Manual profile creation failed.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 15: Manual material profile creation.';

    -- ========================================================
    -- CUSTOMIZE AN EXISTING DEFAULT TEMPLATE
    -- ========================================================

    SELECT record_id, template_key
    INTO STRICT v_default_profile_id, v_default_template_key
    FROM public.inventory_material_profiles
    WHERE workspace_id = v_workspace_id
      AND template_key = 'sheet-goods';

    SELECT jsonb_build_object(
        'name', 'Customized Sheet Goods',
        'categoryId', category_id,
        'outputUnitId', output_unit_id,
        'description', description,
        'fieldDefinitions', field_definitions,
        'formula', formula
    )
    INTO STRICT v_default_payload
    FROM public.inventory_material_profile_versions
    WHERE workspace_id = v_workspace_id
      AND profile_id = v_default_profile_id
      AND version_number = 1;

    v_result :=
        public.publish_inventory_material_profile_version(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_default_profile_id,
            1,
            v_default_payload
        );

    IF (v_result ->> 'versionNumber')
        IS DISTINCT FROM '2'
    THEN
        RAISE EXCEPTION 'Default template customization failed.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 16: Default template customization.';

    -- ========================================================
    -- PRESERVE DEFAULT TEMPLATE IDENTITY
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_material_profiles
        WHERE workspace_id = v_workspace_id
          AND record_id = v_default_profile_id
          AND template_key = v_default_template_key
          AND name = 'Customized Sheet Goods'
    ) THEN
        RAISE EXCEPTION 'Default template identity changed.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 17: Default template identity preserved.';

    -- ========================================================
    -- VERIFY IMMUTABLE PUBLICATION HISTORY
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_material_profile_publications
    WHERE workspace_id = v_workspace_id;

    IF v_count <> 5 THEN
        RAISE EXCEPTION
            'Expected five publication records, found %.',
            v_count;
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 18: Five permanent publication records.';

    -- ========================================================
    -- VERIFY AUDIT HISTORY
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.opossum_audit_log
    WHERE workspace_id = v_workspace_id
      AND action IN (
          'inventory.material_profile.created',
          'inventory.material_profile.version_published'
      );

    IF v_count <> 5 THEN
        RAISE EXCEPTION
            'Expected five profile audit records, found %.',
            v_count;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_audit_log
        WHERE workspace_id = v_workspace_id
          AND record_id = v_profile_id
          AND action = 'inventory.material_profile.version_published'
          AND previous_data ->> 'versionNumber' = '1'
          AND new_data ->> 'versionNumber' = '2'
          AND previous_data -> 'definition' ->> 'formula' = 'A*B'
          AND new_data -> 'definition' ->> 'formula' = 'A*B/2'
    ) THEN
        RAISE EXCEPTION 'Previous/new audit definition mismatch.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 19: Publication audit integrity.';

    -- ========================================================
    -- VERIFY ALL AUTHORIZATION GATES EMPTY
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
        RAISE EXCEPTION 'Residual authorization records detected.';
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 20: All five authorization tables empty.';

    -- ========================================================
    -- VERIFY FINAL FIXTURE COUNTS
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_material_profiles
    WHERE workspace_id = v_workspace_id;

    IF v_count <> 13 THEN
        RAISE EXCEPTION
            'Expected thirteen profiles, found %.',
            v_count;
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.inventory_material_profile_versions
    WHERE workspace_id = v_workspace_id;

    IF v_count <> 16 THEN
        RAISE EXCEPTION
            'Expected sixteen versions, found %.',
            v_count;
    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE 'PASS 21: Final functional fixture counts.';

    IF v_tests <> 21 THEN
        RAISE EXCEPTION
            'Unexpected functional test count: %.',
            v_tests;
    END IF;

    RAISE NOTICE '========================================';
    RAISE NOTICE 'PASS: ALL 21 FUNCTIONAL TESTS COMPLETED';
    RAISE NOTICE '========================================';

END;

$test$;

-- Flush deferred constraints before rollback.

SET CONSTRAINTS ALL IMMEDIATE;

SELECT
    'PASS: Deferred constraints validated.' AS result;

ROLLBACK;

SELECT
    'PASS: Functional test transaction rolled back.' AS result;

-- ============================================================
-- END OF MIGRATION 022 FUNCTIONAL TESTS
-- ============================================================