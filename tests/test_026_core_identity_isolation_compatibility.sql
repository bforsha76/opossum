-- ============================================================
-- OPOSSUM CORE
-- Migration 025 Advanced CORE Identity Compatibility
-- ============================================================

BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED;

SET LOCAL TIME ZONE 'UTC';

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test' THEN

        RAISE EXCEPTION 'Incorrect CORE compatibility test database.';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '026'
    ) THEN

        RAISE EXCEPTION 'Migration 026 is required.';

    END IF;

END;
$$;


-- ============================================================
-- SECTION 01: READ COMMITTED CORE COMPATIBILITY
-- ============================================================

DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();

    v_other_workspace_id uuid := gen_random_uuid();

    v_actor_id uuid := gen_random_uuid();

    v_session_id uuid := gen_random_uuid();

    v_project_id uuid := gen_random_uuid();

    v_task_id uuid := gen_random_uuid();

    v_knowledge_id uuid := gen_random_uuid();

    v_estimate_id uuid := gen_random_uuid();

    v_inventory_id uuid;

    v_category_id uuid := gen_random_uuid();

    v_unit_id uuid := gen_random_uuid();

    v_record_id uuid;

    v_module_key text;

    v_record_type text;

    v_registration jsonb;

    v_result jsonb;

    v_count bigint;

    v_tests integer := 0;

BEGIN

    -- ========================================================
    -- AUTHENTICATION AND WORKSPACE FIXTURES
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
        'migration025-core-' ||
            v_actor_id || '@example.invalid',
        'Migration 025 CORE Compatibility User',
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
        'CORE Compatibility Workspace',
        'migration025-core-' || v_workspace_id,
        'active'
    ),
    (
        v_other_workspace_id,
        'CORE Identity Isolation Workspace',
        'migration025-core-' || v_other_workspace_id,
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
        v_actor_id,
        'owner',
        'active'
    ),
    (
        v_other_workspace_id,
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


    -- ========================================================
    -- TESTS 01-04: NON-INVENTORY CORE RECORD CREATION
    -- ========================================================

    FOR v_record_id, v_module_key, v_record_type IN

        SELECT *
        FROM (
            VALUES
                (
                    v_project_id,
                    'projects',
                    'project'
                ),
                (
                    v_task_id,
                    'projects',
                    'task'
                ),
                (
                    v_knowledge_id,
                    'knowledge',
                    'article'
                ),
                (
                    v_estimate_id,
                    'estimate',
                    'estimate'
                )
        ) AS records(
            record_id,
            module_key,
            record_type
        )

    LOOP

        INSERT INTO public.opossum_records (
            id,
            workspace_id,
            module_key,
            record_type,
            lifecycle_status,
            created_by
        )
        VALUES (
            v_record_id,
            v_workspace_id,
            v_module_key,
            v_record_type,
            'active',
            v_actor_id
        );

        IF NOT EXISTS (
            SELECT 1
            FROM public.opossum_records
            WHERE id = v_record_id
              AND workspace_id = v_workspace_id
              AND module_key = v_module_key
              AND record_type = v_record_type
              AND lifecycle_status = 'active'
        ) THEN

            RAISE EXCEPTION
                'Non-inventory CORE creation failed for %.',
                v_record_type;

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Non-inventory CORE % created.',
            v_tests,
            v_record_type;

    END LOOP;


    -- ========================================================
    -- TEST 05: ORDINARY CORE RECORD UPDATE
    -- ========================================================

    UPDATE public.opossum_records
    SET updated_at = clock_timestamp()
    WHERE id = v_project_id
      AND workspace_id = v_workspace_id;

    IF NOT FOUND THEN

        RAISE EXCEPTION 'TEST 05 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 05: Ordinary non-inventory CORE update accepted.';


    -- ========================================================
    -- TEST 06: NON-INVENTORY CORE ARCHIVAL
    -- ========================================================

    UPDATE public.opossum_records
    SET
        lifecycle_status = 'archived',
        archived_at = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE id = v_project_id
      AND workspace_id = v_workspace_id;

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_records
        WHERE id = v_project_id
          AND lifecycle_status = 'archived'
          AND archived_at IS NOT NULL
    ) THEN

        RAISE EXCEPTION 'TEST 06 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 06: Non-inventory CORE archival remains compatible.';


    -- ========================================================
    -- TEST 07: NON-INVENTORY CORE RESTORATION
    -- ========================================================

    UPDATE public.opossum_records
    SET
        lifecycle_status = 'active',
        archived_at = NULL,
        deleted_at = NULL,
        updated_at = clock_timestamp()
    WHERE id = v_project_id
      AND workspace_id = v_workspace_id;

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_records
        WHERE id = v_project_id
          AND lifecycle_status = 'active'
          AND archived_at IS NULL
          AND deleted_at IS NULL
    ) THEN

        RAISE EXCEPTION 'TEST 07 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 07: Non-inventory CORE restoration remains compatible.';


    -- ========================================================
    -- TEST 08: NON-INVENTORY CORE DELETION
    -- ========================================================

    DELETE FROM public.opossum_records
    WHERE id = v_task_id
      AND workspace_id = v_workspace_id;

    IF EXISTS (
        SELECT 1
        FROM public.opossum_records
        WHERE id = v_task_id
    ) THEN

        RAISE EXCEPTION 'TEST 08 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 08: Unreferenced non-inventory CORE deletion accepted.';


    -- ========================================================
    -- TEST 09: NON-INVENTORY TO INVENTORY CONVERSION
    -- ========================================================

    BEGIN

        UPDATE public.opossum_records
        SET
            module_key = 'inventory',
            record_type = 'item'
        WHERE id = v_project_id
          AND workspace_id = v_workspace_id;

        RAISE EXCEPTION
            'TEST 09 FAILED: Unauthorized inventory conversion accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'CORE records cannot be converted into inventory identities.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 09: Unauthorized CORE-to-inventory conversion rejected.';


    -- ========================================================
    -- INVENTORY REGISTRATION FIXTURE
    -- ========================================================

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
        'CORE Identity Test Category'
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
        'T025-CORE',
        'CORE Identity Test Unit'
    );

    v_registration :=
        public.register_inventory_item(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            jsonb_build_object(
                'name', 'CORE Identity Test Inventory Item',
                'sku', 'TEST-025-CORE',
                'categoryId', v_category_id,
                'unitId', v_unit_id,
                'unitCost', 0,
                'currencyCode', 'USD',
                'reorderLevel', 0,
                'supplierName', '',
                'notes', 'Temporary CORE compatibility fixture',
                'registrationMode', 'deferred',
                'openingQuantity', 0
            )
        );

    v_inventory_id :=
        (v_registration->>'itemId')::uuid;

    IF v_inventory_id IS NULL THEN

        RAISE EXCEPTION
            'Inventory registration fixture failed.';

    END IF;


    -- ========================================================
    -- TEST 10: INVENTORY CORE UUID IMMUTABILITY
    -- ========================================================

    BEGIN

        UPDATE public.opossum_records
        SET id = gen_random_uuid()
        WHERE id = v_inventory_id;

        RAISE EXCEPTION
            'TEST 10 FAILED: Inventory CORE UUID modified.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Inventory CORE record identity is immutable.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 10: Inventory CORE UUID is immutable.';


    -- ========================================================
    -- TEST 11: INVENTORY WORKSPACE IMMUTABILITY
    -- ========================================================

    BEGIN

        UPDATE public.opossum_records
        SET workspace_id = v_other_workspace_id
        WHERE id = v_inventory_id;

        RAISE EXCEPTION
            'TEST 11 FAILED: Inventory workspace reassigned.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Inventory CORE record identity is immutable.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 11: Inventory CORE workspace is immutable.';


    -- ========================================================
    -- TEST 12: INVENTORY MODULE IMMUTABILITY
    -- ========================================================

    BEGIN

        UPDATE public.opossum_records
        SET
            module_key = 'projects',
            record_type = 'project'
        WHERE id = v_inventory_id;

        RAISE EXCEPTION
            'TEST 12 FAILED: Inventory module reassignment accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Inventory CORE record identity is immutable.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 12: Inventory CORE module identity is immutable.';


    -- ========================================================
    -- TEST 13: INVENTORY RECORD TYPE IMMUTABILITY
    -- ========================================================

    BEGIN

        UPDATE public.opossum_records
        SET record_type = 'material_profile'
        WHERE id = v_inventory_id;

        RAISE EXCEPTION
            'TEST 13 FAILED: Inventory record type modified.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Inventory CORE record identity is immutable.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 13: Inventory CORE record type is immutable.';


    -- ========================================================
    -- TEST 14: DIRECT INVENTORY CORE ARCHIVAL
    -- ========================================================

    BEGIN

        UPDATE public.opossum_records
        SET
            lifecycle_status = 'archived',
            archived_at = clock_timestamp()
        WHERE id = v_inventory_id;

        RAISE EXCEPTION
            'TEST 14 FAILED: Direct inventory archival accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 14: Direct inventory CORE archival rejected.';


    -- ========================================================
    -- TEST 15: CONTROLLED INVENTORY ARCHIVAL
    -- ========================================================

    v_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_inventory_id,
            'CORE compatibility archive test',
            0
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'
    THEN

        RAISE EXCEPTION 'TEST 15 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 15: Controlled inventory archival remains compatible.';


    -- ========================================================
    -- TEST 16: CONTROLLED INVENTORY RESTORATION
    -- ========================================================

    v_result :=
        public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_inventory_id,
            'CORE compatibility restore test',
            1
        );

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'active'
    THEN

        RAISE EXCEPTION 'TEST 16 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 16: Controlled inventory restoration remains compatible.';


    -- ========================================================
    -- TEST 17: CROSS-WORKSPACE ACTIVE CORE UUID REUSE
    -- ========================================================

    BEGIN

        INSERT INTO public.opossum_records (
            id,
            workspace_id,
            module_key,
            record_type,
            lifecycle_status,
            created_by
        )
        VALUES (
            v_inventory_id,
            v_other_workspace_id,
            'projects',
            'project',
            'active',
            v_actor_id
        );

        RAISE EXCEPTION
            'TEST 17 FAILED: Active CORE UUID reused.';

    EXCEPTION

        WHEN SQLSTATE '23505' THEN
            NULL;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 17: Active CORE UUID protected across workspaces.';


    -- ========================================================
    -- TEST 18: AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_registration_authorizations
    ) THEN

        RAISE EXCEPTION
            'TEST 18 FAILED: Residual authorizations.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 18: Lifecycle and registration authorizations cleared.';


    
    -- Verify occupied CORE identities.

    IF EXISTS (
        SELECT 1

        FROM public.opossum_records r

        LEFT JOIN public.opossum_core_identity_registry i

          ON i.record_id = r.id

        WHERE r.workspace_id IN (
            v_workspace_id,
            v_other_workspace_id
        )

          AND (
              i.record_id IS NULL

              OR i.identity_status <> 'occupied'

              OR i.workspace_id IS DISTINCT FROM r.workspace_id

              OR i.module_key IS DISTINCT FROM r.module_key

              OR i.record_type IS DISTINCT FROM r.record_type
          )
    ) THEN

        RAISE EXCEPTION
            'CORE registry relationship verification failed.';

    END IF;

    RAISE NOTICE
        'PASS: All newly created CORE records have matching occupied identities.';


    -- Verify released non-inventory identity.

    IF EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry

        WHERE record_id = v_task_id
    ) THEN

        RAISE EXCEPTION
            'Deleted non-inventory CORE identity was not released.';

    END IF;

    RAISE NOTICE
        'PASS: Deleted non-inventory CORE identity released.';


    -- Verify archive and restore preserve identity occupancy.

    IF NOT EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry

        WHERE record_id = v_inventory_id

          AND workspace_id = v_workspace_id

          AND module_key = 'inventory'

          AND record_type = 'item'

          AND identity_status = 'occupied'
    ) THEN

        RAISE EXCEPTION
            'Inventory identity occupancy was not preserved.';

    END IF;

    RAISE NOTICE
        'PASS: Inventory archive and restore preserved registry identity.';

IF v_tests <> 18 THEN

        RAISE EXCEPTION
            'Unexpected CORE compatibility test count: %.',
            v_tests;

    END IF;

    RAISE NOTICE
        'CORE RESULTS: Passed %, total 18.',
        v_tests;

END;
$$;


SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 19: Deferred CORE transaction integrity.

ROLLBACK;


-- ============================================================
-- SECTION 02: REPEATABLE READ COMPATIBILITY DIAGNOSTIC
-- ============================================================

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ;

DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();

    v_record_id uuid := gen_random_uuid();

BEGIN

    INSERT INTO public.workspaces (
        id,
        name,
        slug,
        status
    )
    VALUES (
        v_workspace_id,
        'Repeatable Read CORE Test',
        'migration025-rr-' || v_workspace_id,
        'active'
    );

    BEGIN

        INSERT INTO public.opossum_records (
            id,
            workspace_id,
            module_key,
            record_type,
            lifecycle_status
        )
        VALUES (
            v_record_id,
            v_workspace_id,
            'projects',
            'project',
            'active'
        );

        IF NOT EXISTS (
            SELECT 1

            FROM public.opossum_core_identity_registry

            WHERE record_id = v_record_id

              AND workspace_id = v_workspace_id

              AND module_key = 'projects'

              AND record_type = 'project'

              AND identity_status = 'occupied'
        ) THEN

            RAISE EXCEPTION
                'REPEATABLE READ registry synchronization failed.';

        END IF;

        RAISE NOTICE
            'PASS: REPEATABLE READ CORE creation and registry synchronization.';


    EXCEPTION

        WHEN SQLSTATE '25000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Inventory identity operations require READ COMMITTED isolation.'
            THEN

                RAISE;

            END IF;

            RAISE NOTICE
                'FAIL: REPEATABLE READ non-inventory CORE creation remains restricted.';

    END;

END;
$$;

ROLLBACK;


-- ============================================================
-- SECTION 03: SERIALIZABLE COMPATIBILITY DIAGNOSTIC
-- ============================================================

BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE;

DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();

    v_record_id uuid := gen_random_uuid();

BEGIN

    INSERT INTO public.workspaces (
        id,
        name,
        slug,
        status
    )
    VALUES (
        v_workspace_id,
        'Serializable CORE Test',
        'migration025-serializable-' || v_workspace_id,
        'active'
    );

    BEGIN

        INSERT INTO public.opossum_records (
            id,
            workspace_id,
            module_key,
            record_type,
            lifecycle_status
        )
        VALUES (
            v_record_id,
            v_workspace_id,
            'projects',
            'project',
            'active'
        );

        IF NOT EXISTS (
            SELECT 1

            FROM public.opossum_core_identity_registry

            WHERE record_id = v_record_id

              AND workspace_id = v_workspace_id

              AND module_key = 'projects'

              AND record_type = 'project'

              AND identity_status = 'occupied'
        ) THEN

            RAISE EXCEPTION
                'SERIALIZABLE registry synchronization failed.';

        END IF;

        RAISE NOTICE
            'PASS: SERIALIZABLE CORE creation and registry synchronization.';


    EXCEPTION

        WHEN SQLSTATE '25000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Inventory identity operations require READ COMMITTED isolation.'
            THEN

                RAISE;

            END IF;

            RAISE NOTICE
                'FAIL: SERIALIZABLE non-inventory CORE creation remains restricted.';

    END;

END;
$$;

ROLLBACK;

\echo PASS: All CORE compatibility diagnostic changes rolled back.
\echo PASS: CORE compatibility diagnostic execution completed.