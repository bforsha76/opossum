-- ============================================================
-- OPOSSUM CORE
-- Migration 024 Lifecycle Security and Permission Tests
-- ============================================================

BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED;

SET LOCAL TIME ZONE 'UTC';

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test' THEN
        RAISE EXCEPTION 'Incorrect security test database.';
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


DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();
    v_other_workspace_id uuid := gen_random_uuid();

    v_owner_id uuid := gen_random_uuid();
    v_owner_session uuid := gen_random_uuid();

    v_actor_id uuid;
    v_session_id uuid;

    v_admin_id uuid;
    v_admin_session uuid;

    v_manager_id uuid;
    v_manager_session uuid;

    v_member_id uuid;
    v_member_session uuid;

    v_viewer_id uuid;
    v_viewer_session uuid;

    v_outsider_id uuid;
    v_outsider_session uuid;

    v_expired_session uuid := gen_random_uuid();
    v_revoked_session uuid := gen_random_uuid();

    v_category_id uuid := gen_random_uuid();
    v_other_category_id uuid := gen_random_uuid();

    v_role text;
    v_operation text;

    v_request_id uuid;
    v_archive_request uuid := gen_random_uuid();

    v_result jsonb;
    v_archive_result jsonb;

    v_revision bigint := 0;

    v_history_before bigint;
    v_history_after bigint;

    v_audit_before bigint;
    v_audit_after bigint;

    v_count bigint;
    v_tests integer := 0;

BEGIN

    -- ========================================================
    -- CREATE DEDICATED WORKSPACE AND OWNER
    -- ========================================================

    INSERT INTO public.users (
        id,
        email,
        display_name,
        status,
        email_verified_at
    )
    VALUES (
        v_owner_id,
        'migration024-security-owner-' ||
            v_owner_id || '@example.invalid',
        'Lifecycle Security Owner',
        'active',
        clock_timestamp()
    );

    INSERT INTO public.workspaces (
        id,
        name,
        slug,
        status
    )
    VALUES
    (
        v_workspace_id,
        'Lifecycle Security Test Workspace',
        'migration024-security-' || v_workspace_id,
        'active'
    ),
    (
        v_other_workspace_id,
        'Lifecycle Isolation Test Workspace',
        'migration024-isolation-' || v_other_workspace_id,
        'active'
    );

    INSERT INTO public.workspace_members (
        workspace_id,
        user_id,
        role,
        status
    )
    VALUES
    (
        v_workspace_id,
        v_owner_id,
        'owner',
        'active'
    ),
    (
        v_other_workspace_id,
        v_owner_id,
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
        v_owner_session,
        v_owner_id,
        encode(
            sha256(
                convert_to(v_owner_session::text, 'UTF8')
            ),
            'hex'
        ),
        clock_timestamp() + interval '1 hour'
    );

    PERFORM public.initialize_inventory_workspace(
        v_workspace_id,
        v_owner_id,
        v_owner_session
    );

    PERFORM public.initialize_inventory_workspace(
        v_other_workspace_id,
        v_owner_id,
        v_owner_session
    );


    -- ========================================================
    -- CREATE ROLE-SPECIFIC AUTHENTICATION FIXTURES
    -- ========================================================

    FOREACH v_role IN ARRAY ARRAY[
        'admin',
        'manager',
        'member',
        'viewer',
        'outsider'
    ]
    LOOP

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
            'migration024-security-' ||
                v_role || '-' ||
                v_actor_id || '@example.invalid',
            'Lifecycle Security ' || v_role,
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

        IF v_role <> 'outsider' THEN

            INSERT INTO public.workspace_members (
                workspace_id,
                user_id,
                role,
                status
            )
            VALUES (
                v_workspace_id,
                v_actor_id,
                v_role,
                'active'
            );

        END IF;

        CASE v_role

            WHEN 'admin' THEN
                v_admin_id := v_actor_id;
                v_admin_session := v_session_id;

            WHEN 'manager' THEN
                v_manager_id := v_actor_id;
                v_manager_session := v_session_id;

            WHEN 'member' THEN
                v_member_id := v_actor_id;
                v_member_session := v_session_id;

            WHEN 'viewer' THEN
                v_viewer_id := v_actor_id;
                v_viewer_session := v_session_id;

            WHEN 'outsider' THEN
                v_outsider_id := v_actor_id;
                v_outsider_session := v_session_id;

        END CASE;

    END LOOP;


    -- ========================================================
    -- CREATE INVENTORY SECURITY TARGETS
    -- ========================================================

    INSERT INTO public.inventory_categories (
        id,
        workspace_id,
        name,
        description
    )
    VALUES
    (
        v_category_id,
        v_workspace_id,
        'Lifecycle Security Test Category',
        'Temporary security test target'
    ),
    (
        v_other_category_id,
        v_other_workspace_id,
        'Lifecycle Isolation Test Category',
        'Temporary cross-workspace target'
    );

    RAISE NOTICE
        'PASS: Dedicated security fixtures initialized.';


    -- ========================================================
    -- TEST 01: OWNER ARCHIVE AUTHORIZATION
    -- ========================================================

    v_archive_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_owner_id,
            v_owner_session,
            v_archive_request,
            'category',
            v_category_id,
            'Owner archive authorization',
            v_revision
        );

    IF v_archive_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 01 FAILED.';
    END IF;

    v_revision := 1;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 01: Owner can archive inventory records.';


    -- ========================================================
    -- TEST 02: OWNER RESTORE AUTHORIZATION
    -- ========================================================

    v_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_owner_id,
            v_owner_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Owner restore authorization',
            v_revision
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN
        RAISE EXCEPTION 'TEST 02 FAILED.';
    END IF;

    v_revision := 2;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 02: Owner can restore inventory records.';


    -- ========================================================
    -- TEST 03: ADMIN ARCHIVE AUTHORIZATION
    -- ========================================================

    v_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_admin_id,
            v_admin_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Administrator archive authorization',
            v_revision
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 03 FAILED.';
    END IF;

    v_revision := 3;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 03: Administrator can archive inventory records.';


    -- ========================================================
    -- TEST 04: ADMIN RESTORE AUTHORIZATION
    -- ========================================================

    v_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_admin_id,
            v_admin_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Administrator restore authorization',
            v_revision
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN
        RAISE EXCEPTION 'TEST 04 FAILED.';
    END IF;

    v_revision := 4;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 04: Administrator can restore inventory records.';


    -- ========================================================
    -- TEST 05: MANAGER ARCHIVE AUTHORIZATION
    -- ========================================================

    v_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_manager_id,
            v_manager_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Manager archive authorization',
            v_revision
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN
        RAISE EXCEPTION 'TEST 05 FAILED.';
    END IF;

    v_revision := 5;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 05: Manager can archive inventory records.';


    -- ========================================================
    -- TEST 06: MANAGER PERMANENT DELETION REJECTED
    -- ========================================================

    BEGIN

        PERFORM public.delete_inventory_record(
            v_workspace_id,
            v_manager_id,
            v_manager_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Unauthorized manager deletion',
            v_revision
        );

        RAISE EXCEPTION
            'TEST 06 FAILED: Manager deletion accepted.';

    EXCEPTION

        WHEN SQLSTATE '42501' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 06: Manager cannot permanently delete records.';


    -- ========================================================
    -- TEST 07: MANAGER RESTORE AUTHORIZATION
    -- ========================================================

    v_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_manager_id,
            v_manager_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Manager restore authorization',
            v_revision
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN
        RAISE EXCEPTION 'TEST 07 FAILED.';
    END IF;

    v_revision := 6;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 07: Manager can restore inventory records.';


    -- ========================================================
    -- TESTS 08-10: UNAUTHORIZED ARCHIVE OPERATIONS
    -- ========================================================

    FOREACH v_role IN ARRAY ARRAY[
        'member',
        'viewer',
        'outsider'
    ]
    LOOP

        v_actor_id := CASE v_role
            WHEN 'member' THEN v_member_id
            WHEN 'viewer' THEN v_viewer_id
            WHEN 'outsider' THEN v_outsider_id
        END;

        v_session_id := CASE v_role
            WHEN 'member' THEN v_member_session
            WHEN 'viewer' THEN v_viewer_session
            WHEN 'outsider' THEN v_outsider_session
        END;

        BEGIN

            PERFORM public.archive_inventory_record(
                v_workspace_id,
                v_actor_id,
                v_session_id,
                gen_random_uuid(),
                'category',
                v_category_id,
                'Unauthorized archive attempt',
                v_revision
            );

            RAISE EXCEPTION
                'Unauthorized archive accepted for %.',
                v_role;

        EXCEPTION

            WHEN SQLSTATE '42501' THEN
                NULL;

        END;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Archive rejected for %.',
            v_tests,
            v_role;

    END LOOP;


    -- Establish archived state for unauthorized restore
    -- and deletion tests.

    PERFORM public.archive_inventory_record(
        v_workspace_id,
        v_owner_id,
        v_owner_session,
        gen_random_uuid(),
        'category',
        v_category_id,
        'Prepare archived security target',
        v_revision
    );

    v_revision := 7;


    -- ========================================================
    -- TESTS 11-16: UNAUTHORIZED RESTORE AND DELETE
    -- ========================================================

    FOREACH v_role IN ARRAY ARRAY[
        'member',
        'viewer',
        'outsider'
    ]
    LOOP

        v_actor_id := CASE v_role
            WHEN 'member' THEN v_member_id
            WHEN 'viewer' THEN v_viewer_id
            WHEN 'outsider' THEN v_outsider_id
        END;

        v_session_id := CASE v_role
            WHEN 'member' THEN v_member_session
            WHEN 'viewer' THEN v_viewer_session
            WHEN 'outsider' THEN v_outsider_session
        END;

        FOREACH v_operation IN ARRAY ARRAY[
            'restore',
            'delete'
        ]
        LOOP

            BEGIN

                IF v_operation = 'restore' THEN

                    PERFORM public.restore_inventory_record(
                        v_workspace_id,
                        v_actor_id,
                        v_session_id,
                        gen_random_uuid(),
                        'category',
                        v_category_id,
                        'Unauthorized restore attempt',
                        v_revision
                    );

                ELSE

                    PERFORM public.delete_inventory_record(
                        v_workspace_id,
                        v_actor_id,
                        v_session_id,
                        gen_random_uuid(),
                        'category',
                        v_category_id,
                        'Unauthorized deletion attempt',
                        v_revision
                    );

                END IF;

                RAISE EXCEPTION
                    'Unauthorized % accepted for %.',
                    v_operation,
                    v_role;

            EXCEPTION

                WHEN SQLSTATE '42501' THEN
                    NULL;

            END;

            v_tests := v_tests + 1;

            RAISE NOTICE
                'PASS %: % rejected for %.',
                v_tests,
                v_operation,
                v_role;

        END LOOP;

    END LOOP;


    -- ========================================================
    -- TEST 17: UNAUTHORIZED OPERATIONS PRESERVE STATE
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_categories
        WHERE workspace_id = v_workspace_id
          AND id = v_category_id
          AND archived_at IS NOT NULL
    ) THEN

        RAISE EXCEPTION
            'TEST 17 FAILED: Unauthorized state change.';

    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.inventory_lifecycle_operations
    WHERE workspace_id = v_workspace_id
      AND record_type = 'category'
      AND record_id = v_category_id;

    IF v_count <> 7 THEN

        RAISE EXCEPTION
            'TEST 17 FAILED: Unexpected lifecycle history count.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 17: Unauthorized operations preserved state and history.';


    -- ========================================================
    -- TEST 18: MISMATCHED SESSION IDENTITY
    -- ========================================================

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_owner_id,
            v_member_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Mismatched authentication session',
            v_revision
        );

        RAISE EXCEPTION
            'TEST 18 FAILED: Mismatched session accepted.';

    EXCEPTION

        WHEN SQLSTATE '28000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 18: Mismatched session identity rejected.';


    -- ========================================================
    -- TEST 19: EXPIRED AUTHENTICATION SESSION
    -- ========================================================

    INSERT INTO public.user_sessions (
        id,
        user_id,
        token_hash,
        created_at,
        expires_at,
        last_seen_at
    )
    VALUES (
        v_expired_session,
        v_owner_id,
        encode(
            sha256(
                convert_to(v_expired_session::text, 'UTF8')
            ),
            'hex'
        ),
        clock_timestamp() - interval '2 hours',
        clock_timestamp() - interval '1 hour',
        clock_timestamp() - interval '2 hours'
    );

    IF NOT EXISTS (
        SELECT 1
        FROM public.user_sessions
        WHERE id = v_expired_session
          AND user_id = v_owner_id
          AND created_at < expires_at
          AND expires_at < clock_timestamp()
          AND revoked_at IS NULL
    ) THEN

        RAISE EXCEPTION
            'Expired session fixture verification failed.';

    END IF;

    RAISE NOTICE
        'PASS: Historically valid expired session created.';

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_owner_id,
            v_expired_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Expired authentication session',
            v_revision
        );

        RAISE EXCEPTION
            'TEST 19 FAILED: Expired session accepted.';

    EXCEPTION

        WHEN SQLSTATE '28000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 19: Expired authentication session rejected.';


    -- ========================================================
    -- TEST 20: REVOKED AUTHENTICATION SESSION
    -- ========================================================

    INSERT INTO public.user_sessions (
        id,
        user_id,
        token_hash,
        expires_at,
        revoked_at
    )
    VALUES (
        v_revoked_session,
        v_owner_id,
        encode(
            sha256(
                convert_to(v_revoked_session::text, 'UTF8')
            ),
            'hex'
        ),
        clock_timestamp() + interval '1 hour',
        clock_timestamp()
    );

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_owner_id,
            v_revoked_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Revoked authentication session',
            v_revision
        );

        RAISE EXCEPTION
            'TEST 20 FAILED: Revoked session accepted.';

    EXCEPTION

        WHEN SQLSTATE '28000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 20: Revoked authentication session rejected.';


    -- ========================================================
    -- TEST 21: SUSPENDED WORKSPACE MEMBERSHIP
    -- ========================================================

    UPDATE public.workspace_members
    SET status = 'suspended'
    WHERE workspace_id = v_workspace_id
      AND user_id = v_manager_id;

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_manager_id,
            v_manager_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Suspended membership restoration',
            v_revision
        );

        RAISE EXCEPTION
            'TEST 21 FAILED: Suspended membership accepted.';

    EXCEPTION

        WHEN SQLSTATE '42501' THEN
            NULL;

    END;

    UPDATE public.workspace_members
    SET status = 'active'
    WHERE workspace_id = v_workspace_id
      AND user_id = v_manager_id;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 21: Suspended membership rejected.';


    -- ========================================================
    -- TEST 22: CROSS-WORKSPACE AUTHORIZATION
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_other_workspace_id,
            v_manager_id,
            v_manager_session,
            gen_random_uuid(),
            'category',
            v_other_category_id,
            'Unauthorized cross-workspace archive',
            0
        );

        RAISE EXCEPTION
            'TEST 22 FAILED: Cross-workspace access accepted.';

    EXCEPTION

        WHEN SQLSTATE '42501' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 22: Unauthorized cross-workspace access rejected.';


    -- ========================================================
    -- TEST 23: CROSS-WORKSPACE RECORD IDENTITY
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_owner_id,
            v_owner_session,
            gen_random_uuid(),
            'category',
            v_other_category_id,
            'Cross-workspace record identity mismatch',
            0
        );

        RAISE EXCEPTION
            'TEST 23 FAILED: Cross-workspace identity accepted.';

    EXCEPTION

        WHEN SQLSTATE 'P0002' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 23: Cross-workspace record identity rejected.';


    -- ========================================================
    -- TEST 24: REQUEST REPLAY BY ANOTHER ACTOR
    -- ========================================================

    BEGIN

        PERFORM public.archive_inventory_record(
            v_workspace_id,
            v_admin_id,
            v_admin_session,
            v_archive_request,
            'category',
            v_category_id,
            'Owner archive authorization',
            0
        );

        RAISE EXCEPTION
            'TEST 24 FAILED: Cross-actor replay accepted.';

    EXCEPTION

        WHEN SQLSTATE '42501' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 24: Another actor cannot replay the owner request.';


    -- ========================================================
    -- TEST 25: DIRECT LIFECYCLE MODIFICATION
    -- ========================================================

    BEGIN

        UPDATE public.inventory_categories
        SET archived_at = NULL
        WHERE workspace_id = v_workspace_id
          AND id = v_category_id;

        RAISE EXCEPTION
            'TEST 25 FAILED: Direct restoration accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 25: Direct lifecycle modification rejected.';


    -- ========================================================
    -- TEST 26: DIRECT PERMANENT DELETION
    -- ========================================================

    BEGIN

        DELETE FROM public.inventory_categories
        WHERE workspace_id = v_workspace_id
          AND id = v_category_id;

        RAISE EXCEPTION
            'TEST 26 FAILED: Direct deletion accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 26: Direct permanent deletion rejected.';


    -- ========================================================
    -- TEST 27: LIFECYCLE HISTORY UPDATE PROTECTION
    -- ========================================================

    BEGIN

        UPDATE public.inventory_lifecycle_operations
        SET reason = 'Unauthorized history alteration'
        WHERE workspace_id = v_workspace_id
          AND request_id = v_archive_request;

        RAISE EXCEPTION
            'TEST 27 FAILED: Lifecycle history modified.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 27: Lifecycle history modification rejected.';


    -- ========================================================
    -- TEST 28: LIFECYCLE HISTORY DELETE PROTECTION
    -- ========================================================

    BEGIN

        DELETE FROM public.inventory_lifecycle_operations
        WHERE workspace_id = v_workspace_id
          AND request_id = v_archive_request;

        RAISE EXCEPTION
            'TEST 28 FAILED: Lifecycle history deleted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 28: Lifecycle history deletion rejected.';


    -- ========================================================
    -- TEST 29: CORE AUDIT UPDATE PROTECTION
    -- ========================================================

    BEGIN

        UPDATE public.opossum_audit_log
        SET new_data = '{}'::jsonb
        WHERE workspace_id = v_workspace_id
          AND id =
              (v_archive_result->>'operationId')::uuid;

        RAISE EXCEPTION
            'TEST 29 FAILED: Lifecycle audit modified.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 29: Lifecycle audit modification rejected.';


    -- ========================================================
    -- TEST 30: CORE AUDIT DELETE PROTECTION
    -- ========================================================

    BEGIN

        DELETE FROM public.opossum_audit_log
        WHERE workspace_id = v_workspace_id
          AND id =
              (v_archive_result->>'operationId')::uuid;

        RAISE EXCEPTION
            'TEST 30 FAILED: Lifecycle audit deleted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 30: Lifecycle audit deletion rejected.';


    -- ========================================================
    -- TEST 31: ADMIN PERMANENT DELETION AUTHORIZATION
    -- ========================================================

    v_result :=
        public.delete_inventory_record(
            v_workspace_id,
            v_admin_id,
            v_admin_session,
            gen_random_uuid(),
            'category',
            v_category_id,
            'Authorized administrator deletion',
            v_revision
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'deleted'
    THEN
        RAISE EXCEPTION 'TEST 31 FAILED.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_categories
        WHERE workspace_id = v_workspace_id
          AND id = v_category_id
    ) THEN

        RAISE EXCEPTION
            'TEST 31 FAILED: Deleted category remains.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 31: Administrator can permanently delete eligible records.';


    -- ========================================================
    -- TEST 32: OWNER PERMANENT DELETION AUTHORIZATION
    -- ========================================================

    PERFORM public.archive_inventory_record(
        v_other_workspace_id,
        v_owner_id,
        v_owner_session,
        gen_random_uuid(),
        'category',
        v_other_category_id,
        'Owner deletion preparation',
        0
    );

    v_result :=
        public.delete_inventory_record(
            v_other_workspace_id,
            v_owner_id,
            v_owner_session,
            gen_random_uuid(),
            'category',
            v_other_category_id,
            'Authorized owner deletion',
            1
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'deleted'
    THEN
        RAISE EXCEPTION 'TEST 32 FAILED.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_categories
        WHERE workspace_id = v_other_workspace_id
          AND id = v_other_category_id
    ) THEN

        RAISE EXCEPTION
            'TEST 32 FAILED: Deleted category remains.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 32: Owner can permanently delete eligible records.';


    -- ========================================================
    -- TEST 33: FINAL LIFECYCLE HISTORY INTEGRITY
    -- ========================================================

    SELECT count(*)
    INTO v_history_after
    FROM public.inventory_lifecycle_operations
    WHERE workspace_id IN (
        v_workspace_id,
        v_other_workspace_id
    );

    SELECT count(*)
    INTO v_audit_after
    FROM public.opossum_audit_log
    WHERE workspace_id IN (
        v_workspace_id,
        v_other_workspace_id
    )
      AND action LIKE 'inventory.lifecycle.%';

    IF v_history_after <> 10
       OR v_audit_after <> 10
    THEN

        RAISE EXCEPTION
            'TEST 33 FAILED: History %, audit %.',
            v_history_after,
            v_audit_after;

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations h
        WHERE h.workspace_id IN (
            v_workspace_id,
            v_other_workspace_id
        )
          AND NOT EXISTS (
              SELECT 1
              FROM public.opossum_audit_log a
              WHERE a.id = h.id
                AND a.workspace_id = h.workspace_id
                AND a.actor_user_id = h.actor_user_id
                AND a.record_id = h.record_id
                AND a.new_data = h.operation_result
          )
    ) THEN

        RAISE EXCEPTION
            'TEST 33 FAILED: Lifecycle audit mismatch.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 33: Lifecycle and audit histories remain consistent.';


    -- ========================================================
    -- TEST 34: TRANSACTION AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'TEST 34 FAILED: Residual lifecycle authorizations.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 34: Transaction authorizations cleared.';


    IF v_tests <> 34 THEN

        RAISE EXCEPTION
            'Unexpected lifecycle security test count: %.',
            v_tests;

    END IF;

    RAISE NOTICE
        'PASS: All % lifecycle security tests.',
        v_tests;

END;
$$;


SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 35: Deferred security and transaction integrity.

ROLLBACK;

\echo PASS: All lifecycle security test changes rolled back.
\echo PASS: Migration 024 lifecycle security suite completed.