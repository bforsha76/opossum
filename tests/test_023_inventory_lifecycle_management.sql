-- ============================================================
-- OPOSSUM CORE
-- Migration 023 Functional Lifecycle Tests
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
    v_workspace_id uuid;
    v_actor_id uuid;
    v_session_id uuid;

    v_record_id uuid;
    v_record_type text;

    v_archive_request uuid;
    v_restore_request uuid;

    v_archive_result jsonb;
    v_restore_result jsonb;
    v_replay_result jsonb;

    v_revision bigint;
    v_status text;
    v_count bigint;

    v_passed integer := 0;
BEGIN

    -- ========================================================
    -- TEST ENVIRONMENT SELECTION
    -- ========================================================

    -- Create dedicated rollback-protected authentication fixtures.

    v_workspace_id := gen_random_uuid();
    v_actor_id := gen_random_uuid();
    v_session_id := gen_random_uuid();

    INSERT INTO public.users (
        id,
        email,
        display_name,
        status,
        email_verified_at
    )
    VALUES (
        v_actor_id,
        'migration023-' || v_actor_id || '@example.invalid',
        'Migration 023 Functional Test User',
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
        'Migration 023 Functional Test Workspace',
        'migration023-' || v_workspace_id,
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

    RAISE NOTICE 'PASS: Dedicated authentication fixtures created.';

    -- Initialize the dedicated inventory workspace.

    PERFORM public.initialize_inventory_workspace(
        v_workspace_id,
        v_actor_id,
        v_session_id
    );

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations
        WHERE workspace_id = v_workspace_id
    ) THEN
        RAISE EXCEPTION
            'Dedicated inventory workspace initialization failed.';
    END IF;

    RAISE NOTICE 'PASS: Dedicated inventory workspace initialized.';

    -- Select an active material profile with no prior
    -- lifecycle history and valid operational dependencies.

    SELECT p.record_id
    INTO v_record_id
    FROM public.inventory_material_profiles p

    JOIN public.opossum_records r
      ON r.workspace_id = p.workspace_id
     AND r.id = p.record_id

    WHERE p.workspace_id = v_workspace_id
      AND r.lifecycle_status = 'active'
      AND EXISTS (
          SELECT 1
          FROM public.inventory_material_profile_versions v
          WHERE v.workspace_id = p.workspace_id
            AND v.profile_id = p.record_id
      )
      AND NOT EXISTS (
          SELECT 1
          FROM public.inventory_lifecycle_operations h
          WHERE h.workspace_id = p.workspace_id
            AND h.record_type = 'material_profile'
            AND h.record_id = p.record_id
      )
      AND NOT EXISTS (
          SELECT 1
          FROM public.inventory_material_profile_versions v

          JOIN public.inventory_categories c
            ON c.workspace_id = v.workspace_id
           AND c.id = v.category_id

          JOIN public.inventory_units u
            ON u.workspace_id = v.workspace_id
           AND u.id = v.output_unit_id

          WHERE v.workspace_id = p.workspace_id
            AND v.profile_id = p.record_id
            AND (
                c.archived_at IS NOT NULL
                OR u.archived_at IS NOT NULL
            )
      )
    ORDER BY p.record_id
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'No eligible active material profile found.';
    END IF;

    v_record_type := 'material_profile';

    v_archive_request := gen_random_uuid();
    v_restore_request := gen_random_uuid();

    -- ========================================================
    -- TEST 01: INITIAL REVISION
    -- ========================================================

    SELECT COALESCE(max(resulting_revision), 0)
    INTO v_revision
    FROM public.inventory_lifecycle_operations
    WHERE workspace_id = v_workspace_id
      AND record_type = v_record_type
      AND record_id = v_record_id;

    IF v_revision <> 0 THEN
        RAISE EXCEPTION 'TEST 01 FAILED: Initial revision.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 01: Initial lifecycle revision.';

    -- ========================================================
    -- TEST 02: ARCHIVE
    -- ========================================================

    v_archive_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_archive_request,
            v_record_type,
            v_record_id,
            'Migration 023 functional archive test',
            0::bigint
        );

    IF v_archive_result->>'resultingStatus'
           IS DISTINCT FROM 'archived'
       OR (v_archive_result->>'resultingRevision')::bigint
           IS DISTINCT FROM 1::bigint
       OR (v_archive_result->>'replayed')::boolean
           IS DISTINCT FROM false
    THEN
        RAISE EXCEPTION 'TEST 02 FAILED: Archive result.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 02: Controlled archive.';

    -- ========================================================
    -- TEST 03: ACTUAL ARCHIVED STATE
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_records
        WHERE workspace_id = v_workspace_id
          AND id = v_record_id
          AND lifecycle_status = 'archived'
          AND archived_at IS NOT NULL
          AND deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'TEST 03 FAILED: Archive state.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 03: Physical archive state.';

    -- ========================================================
    -- TEST 04: IDEMPOTENT ARCHIVE REPLAY
    -- ========================================================

    v_replay_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_archive_request,
            v_record_type,
            v_record_id,
            'Migration 023 functional archive test',
            0::bigint
        );

    IF v_replay_result IS DISTINCT FROM (
        v_archive_result ||
        jsonb_build_object('replayed', true)
    ) THEN
        RAISE EXCEPTION 'TEST 04 FAILED: Archive replay.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 04: Idempotent archive replay.';

    -- ========================================================
    -- TEST 05: DUPLICATE HISTORY PREVENTION
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_lifecycle_operations
    WHERE workspace_id = v_workspace_id
      AND request_id = v_archive_request;

    IF v_count <> 1 THEN
        RAISE EXCEPTION 'TEST 05 FAILED: Duplicate history.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 05: Duplicate history prevented.';

    -- ========================================================
    -- TEST 06: REQUEST IDENTITY CONFLICT
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_archive_request,
            v_record_type,
            v_record_id,
            'Conflicting archive reason',
            0::bigint
        );

        RAISE EXCEPTION
            'TEST 06 FAILED: Conflicting request accepted.';

    EXCEPTION
        WHEN SQLSTATE '23505' THEN
            NULL;
    END;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 06: Request identity conflict rejected.';

    -- ========================================================
    -- TEST 07: STALE RESTORE REVISION
    -- ========================================================

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_record_type,
            v_record_id,
            'Stale restore test',
            0::bigint
        );

        RAISE EXCEPTION
            'TEST 07 FAILED: Stale revision accepted.';

    EXCEPTION
        WHEN SQLSTATE '40001' THEN
            NULL;
    END;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 07: Stale restore revision rejected.';

    -- ========================================================
    -- TEST 08: MATERIAL PROFILE DELETION PROTECTION
    -- ========================================================

    BEGIN

        PERFORM public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_record_type,
            v_record_id,
            'Protected profile deletion test',
            1::bigint
        );

        RAISE EXCEPTION
            'TEST 08 FAILED: Material profile deletion accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 08: Material profile deletion prevented.';

    -- ========================================================
    -- TEST 09: CONTROLLED RESTORE
    -- ========================================================

    v_restore_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_restore_request,
            v_record_type,
            v_record_id,
            'Migration 023 functional restore test',
            1::bigint
        );

    IF v_restore_result->>'resultingStatus'
           IS DISTINCT FROM 'active'
       OR (v_restore_result->>'resultingRevision')::bigint
           IS DISTINCT FROM 2::bigint
    THEN
        RAISE EXCEPTION 'TEST 09 FAILED: Restore result.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 09: Controlled restoration.';

    -- ========================================================
    -- TEST 10: RESTORATION TIMESTAMPS
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_records
        WHERE workspace_id = v_workspace_id
          AND id = v_record_id
          AND lifecycle_status = 'active'
          AND archived_at IS NULL
          AND deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'TEST 10 FAILED: Restored state.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 10: Restoration timestamps.';

    -- ========================================================
    -- TEST 11: IDEMPOTENT RESTORE REPLAY
    -- ========================================================

    v_replay_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_restore_request,
            v_record_type,
            v_record_id,
            'Migration 023 functional restore test',
            1::bigint
        );

    IF v_replay_result IS DISTINCT FROM (
        v_restore_result ||
        jsonb_build_object('replayed', true)
    ) THEN
        RAISE EXCEPTION 'TEST 11 FAILED: Restore replay.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 11: Idempotent restore replay.';

    -- ========================================================
    -- TEST 12: ARCHIVE-RESTORE STALE REQUEST PROTECTION
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            v_record_type,
            v_record_id,
            'Outdated archive request',
            0::bigint
        );

        RAISE EXCEPTION
            'TEST 12 FAILED: Outdated revision accepted.';

    EXCEPTION
        WHEN SQLSTATE '40001' THEN
            NULL;
    END;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 12: Archive-restore stale request protection.';

    -- ========================================================
    -- TEST 13: IMMUTABLE REVISION HISTORY
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_lifecycle_operations
    WHERE workspace_id = v_workspace_id
      AND record_type = v_record_type
      AND record_id = v_record_id
      AND (
          (
              expected_revision = 0
              AND resulting_revision = 1
              AND operation_kind = 'archive'
          )
          OR
          (
              expected_revision = 1
              AND resulting_revision = 2
              AND operation_kind = 'restore'
          )
      );

    IF v_count <> 2 THEN
        RAISE EXCEPTION 'TEST 13 FAILED: Revision history.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 13: Sequential revision history.';

    -- ========================================================
    -- TEST 14: CORE AUDIT CONSISTENCY
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_lifecycle_operations h

    JOIN public.opossum_audit_log a
      ON a.workspace_id = h.workspace_id
     AND a.id = h.id

    WHERE h.workspace_id = v_workspace_id
      AND h.record_id = v_record_id
      AND h.record_type = v_record_type
      AND a.actor_user_id = h.actor_user_id
      AND a.record_id = h.record_id
      AND a.created_at = h.created_at
      AND a.module_key = 'inventory'
      AND a.action = 'inventory.lifecycle.' || h.operation_kind
      AND a.new_data = h.operation_result;

    IF v_count <> 2 THEN
        RAISE EXCEPTION 'TEST 14 FAILED: Audit consistency.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 14: CORE audit consistency.';

    -- ========================================================
    -- TEST 15: AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN
        RAISE EXCEPTION
            'TEST 15 FAILED: Residual lifecycle authorizations.';
    END IF;

    v_passed := v_passed + 1;
    RAISE NOTICE 'PASS 15: Lifecycle authorization cleanup.';

    -- ========================================================
    -- TEST SUMMARY
    -- ========================================================

    IF v_passed <> 15 THEN
        RAISE EXCEPTION
            'Unexpected functional test count: %.',
            v_passed;
    END IF;

    RAISE NOTICE '========================================';
    RAISE NOTICE 'PASS: All % core functional tests.', v_passed;
    RAISE NOTICE '========================================';

END;
$$;

-- Force evaluation of deferred transaction integrity guards.

SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 16: Deferred transaction integrity.

ROLLBACK;

\echo PASS: All functional test changes rolled back.
\echo PASS: Migration 023 core functional suite completed.