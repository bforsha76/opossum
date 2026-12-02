-- ============================================================
-- OPOSSUM CORE
-- Migration 026 Permanent CORE Identity Retirement Tests
-- ============================================================

BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED;

SET LOCAL TIME ZONE 'UTC';

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test' THEN

        RAISE EXCEPTION 'Incorrect CORE retirement test database.';

    END IF;

    IF (
        SELECT max(version)
        FROM public.schema_migrations
    ) IS DISTINCT FROM '026' THEN

        RAISE EXCEPTION 'Migration 026 checkpoint required.';

    END IF;

END;
$$;


DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();
    v_other_workspace_id uuid := gen_random_uuid();

    v_actor_id uuid := gen_random_uuid();
    v_session_id uuid := gen_random_uuid();

    v_category_id uuid := gen_random_uuid();
    v_unit_id uuid := gen_random_uuid();

    v_item_id uuid := gen_random_uuid();

    v_project_id uuid := gen_random_uuid();
    v_new_project_id uuid := gen_random_uuid();

    v_delete_request uuid := gen_random_uuid();

    v_result jsonb;
    v_delete_result jsonb;

    v_registry_before jsonb;
    v_registry_after jsonb;

    v_module_key text;
    v_record_type text;

    v_module_count integer := 0;
    v_tests integer := 0;

    v_count bigint;

    v_insert_trigger text;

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
        'migration026-retirement-' ||
            v_actor_id || '@example.invalid',
        'CORE Permanent Identity Retirement Test',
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
        'CORE Retirement Test Workspace',
        'migration026-retirement-' || v_workspace_id,
        'active'
    ),
    (
        v_other_workspace_id,
        'CORE Retirement Isolation Workspace',
        'migration026-retirement-' || v_other_workspace_id,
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
        'CORE Retirement Test Category'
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
        'T026-RETIRE',
        'CORE Retirement Test Unit'
    );


    -- ========================================================
    -- CREATE SYNTHETIC LEGACY INVENTORY FIXTURE
    -- ========================================================
    --
    -- Ordinary registered items retain registration history
    -- and are not eligible for permanent deletion.
    --
    -- A synthetic legacy item is therefore required.
    --
    -- Temporarily disable only the controlled item insertion
    -- trigger. All other guards remain enabled.
    -- ========================================================

    SELECT t.tgname

    INTO STRICT v_insert_trigger

    FROM pg_trigger t

    WHERE t.tgrelid =
        'public.inventory_items'::regclass

      AND NOT t.tgisinternal

      AND t.tgname LIKE '%controlled_insert%'

      AND t.tgenabled = 'O';


    INSERT INTO public.opossum_records (
        id,
        workspace_id,
        module_key,
        record_type,
        lifecycle_status,
        created_by
    )
    VALUES (
        v_item_id,
        v_workspace_id,
        'inventory',
        'item',
        'active',
        v_actor_id
    );


    EXECUTE format(
        'ALTER TABLE public.inventory_items DISABLE TRIGGER %I',
        v_insert_trigger
    );


    INSERT INTO public.inventory_items (
        record_id,
        workspace_id,
        category_id,
        unit_id,
        reference_number,
        name,
        sku,
        unit_cost,
        currency_code,
        reorder_level,
        supplier_name,
        notes
    )
    VALUES (
        v_item_id,
        v_workspace_id,
        v_category_id,
        v_unit_id,
        'INV-000001',
        'Synthetic Legacy CORE Retirement Item',
        'TEST-026-LEGACY',
        0,
        'USD',
        0,
        '',
        'Temporary legacy identity fixture'
    );


    EXECUTE format(
        'ALTER TABLE public.inventory_items ENABLE TRIGGER %I',
        v_insert_trigger
    );


    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgrelid =
            'public.inventory_items'::regclass
          AND tgname = v_insert_trigger
          AND tgenabled = 'O'
    ) THEN

        RAISE EXCEPTION
            'Controlled insertion guard was not restored.';

    END IF;


    -- ========================================================
    -- TEST 01: OCCUPIED LEGACY CORE IDENTITY
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry

        WHERE record_id = v_item_id

          AND workspace_id = v_workspace_id

          AND module_key = 'inventory'

          AND record_type = 'item'

          AND identity_status = 'occupied'

          AND retired_at IS NULL

          AND retirement_operation_id IS NULL
    ) THEN

        RAISE EXCEPTION
            'TEST 01 FAILED: Occupied identity missing.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 01: Legacy inventory CORE identity occupied.';


    SELECT to_jsonb(i)
    INTO v_registry_before
    FROM public.opossum_core_identity_registry i
    WHERE record_id = v_item_id;


    -- ========================================================
    -- TEST 02: ARCHIVAL PRESERVES REGISTRY
    -- ========================================================

    v_result :=
        public.archive_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_item_id,
            'CORE retirement archival test',
            0
        );

    SELECT to_jsonb(i)
    INTO v_registry_after
    FROM public.opossum_core_identity_registry i
    WHERE record_id = v_item_id;

    IF v_result->>'resultingStatus'
        IS DISTINCT FROM 'archived'

       OR v_registry_after
          IS DISTINCT FROM v_registry_before

    THEN

        RAISE EXCEPTION 'TEST 02 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 02: Archival preserved occupied CORE registry.';


    -- ========================================================
    -- TEST 03: RETIREMENT SUBTRANSACTION ROLLBACK
    -- ========================================================

    BEGIN

        v_result :=
            public.delete_inventory_record(
                v_workspace_id,
                v_actor_id,
                v_session_id,
                gen_random_uuid(),
                'item',
                v_item_id,
                'Temporary retirement rollback test',
                1
            );

        IF NOT EXISTS (
            SELECT 1
            FROM public.opossum_core_identity_registry
            WHERE record_id = v_item_id
              AND identity_status = 'retired'
        ) THEN

            RAISE EXCEPTION
                'TEST 03 FAILED: Temporary retirement missing.';

        END IF;

        RAISE EXCEPTION
            'Intentional retirement subtransaction rollback.'

            USING ERRCODE = 'P9999';

    EXCEPTION

        WHEN SQLSTATE 'P9999' THEN
            NULL;

    END;


    IF NOT EXISTS (
        SELECT 1

        FROM public.opossum_records

        WHERE id = v_item_id

          AND lifecycle_status = 'archived'
    ) THEN

        RAISE EXCEPTION
            'TEST 03 FAILED: Archived CORE record was not restored.';

    END IF;


    SELECT to_jsonb(i)

    INTO v_registry_after

    FROM public.opossum_core_identity_registry i

    WHERE record_id = v_item_id;


    IF v_registry_after IS DISTINCT FROM v_registry_before THEN

        RAISE EXCEPTION
            'TEST 03 FAILED: Registry rollback mismatch.';

    END IF;


    IF EXISTS (
        SELECT 1

        FROM public.inventory_lifecycle_operations

        WHERE record_id = v_item_id

          AND operation_kind = 'delete'
    ) THEN

        RAISE EXCEPTION
            'TEST 03 FAILED: Retirement history survived rollback.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 03: Retirement rollback restored original CORE identity.';


    -- ========================================================
    -- TEST 04: CONTROLLED PERMANENT ITEM DELETION
    -- ========================================================

    v_delete_result :=
        public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_delete_request,
            'item',
            v_item_id,
            'Permanent CORE identity retirement test',
            1
        );


    IF v_delete_result->>'resultingStatus'
        IS DISTINCT FROM 'deleted'

       OR EXISTS (
           SELECT 1

           FROM public.opossum_records

           WHERE id = v_item_id
       )

       OR EXISTS (
           SELECT 1

           FROM public.inventory_items

           WHERE record_id = v_item_id
       )

    THEN

        RAISE EXCEPTION 'TEST 04 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 04: Eligible legacy item permanently deleted.';


    -- ========================================================
    -- TEST 05: PERMANENT REGISTRY RETIREMENT
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry

        WHERE record_id = v_item_id

          AND workspace_id = v_workspace_id

          AND module_key = 'inventory'

          AND record_type = 'item'

          AND identity_status = 'retired'

          AND retired_at IS NOT NULL

          AND retirement_operation_id =
              (v_delete_result->>'operationId')::uuid
    ) THEN

        RAISE EXCEPTION 'TEST 05 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 05: Permanent CORE retirement registered.';


    -- ========================================================
    -- TEST 06: RETIREMENT HISTORY CONSISTENCY
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry i

        JOIN public.inventory_lifecycle_operations h

          ON h.id = i.retirement_operation_id

        WHERE i.record_id = v_item_id

          AND i.workspace_id = h.workspace_id

          AND i.record_id = h.record_id

          AND i.record_type = h.record_type

          AND i.retired_at = h.created_at

          AND h.operation_kind = 'delete'

          AND h.resulting_status = 'deleted'

          AND h.resulting_revision = 2
    ) THEN

        RAISE EXCEPTION 'TEST 06 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 06: Registry and lifecycle retirement history match.';


    -- ========================================================
    -- TEST 07: PERMANENT DELETION REPLAY
    -- ========================================================

    v_result :=
        public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_delete_request,
            'item',
            v_item_id,
            'Permanent CORE identity retirement test',
            1
        );

    IF v_result->>'replayed' IS DISTINCT FROM 'true'

       OR v_result->>'operationId'
          IS DISTINCT FROM
          v_delete_result->>'operationId'

    THEN

        RAISE EXCEPTION 'TEST 07 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 07: Permanent retirement replay verified.';


    SELECT to_jsonb(i)

    INTO v_registry_before

    FROM public.opossum_core_identity_registry i

    WHERE record_id = v_item_id;


    -- ========================================================
    -- TESTS 08-15: CROSS-MODULE UUID REUSE PROTECTION
    -- ========================================================

    FOR v_module_key IN

        SELECT module_key

        FROM public.opossum_modules

        ORDER BY module_key

    LOOP

        v_record_type := CASE v_module_key

            WHEN 'core' THEN 'record'

            WHEN 'projects' THEN 'project'

            WHEN 'knowledge' THEN 'article'

            WHEN 'estimate' THEN 'estimate'

            WHEN 'inventory' THEN 'item'

            WHEN 'maker' THEN 'production'

            WHEN 'suppliers' THEN 'supplier'

            WHEN 'market' THEN 'listing'

            ELSE 'identity_test'

        END;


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
                v_item_id,
                v_workspace_id,
                v_module_key,
                v_record_type,
                'active',
                v_actor_id
            );

            RAISE EXCEPTION
                'Retired UUID reuse accepted by module %.',
                v_module_key;

        EXCEPTION

            WHEN SQLSTATE '55000' THEN

                IF SQLERRM IS DISTINCT FROM
                    'Permanently deleted CORE identity cannot be reused.'

                   AND NOT (
                       v_module_key = 'inventory'

                       AND SQLERRM =
                           'Permanently deleted inventory identity cannot be reused.'
                   )

                THEN

                    RAISE;

                END IF;

        END;


        v_module_count := v_module_count + 1;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Retired CORE UUID rejected by module %.',
            v_tests,
            v_module_key;

    END LOOP;


    IF v_module_count <> 8 THEN

        RAISE EXCEPTION
            'Unexpected registered module count: %.',
            v_module_count;

    END IF;


    -- ========================================================
    -- TEST 16: CROSS-WORKSPACE RETIRED IDENTITY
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
            v_item_id,
            v_other_workspace_id,
            'projects',
            'project',
            'active',
            v_actor_id
        );

        RAISE EXCEPTION
            'TEST 16 FAILED: Cross-workspace UUID reuse accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Permanently deleted CORE identity cannot be reused.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 16: Cross-workspace retired CORE UUID rejected.';


    -- ========================================================
    -- TEST 17: NON-INVENTORY UUID REASSIGNMENT
    -- ========================================================

    INSERT INTO public.opossum_records (
        id,
        workspace_id,
        module_key,
        record_type,
        lifecycle_status,
        created_by
    )
    VALUES (
        v_project_id,
        v_other_workspace_id,
        'projects',
        'project',
        'active',
        v_actor_id
    );


    BEGIN

        UPDATE public.opossum_records

        SET id = v_item_id

        WHERE id = v_project_id;

        RAISE EXCEPTION
            'TEST 17 FAILED: Retired UUID reassignment accepted.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            IF SQLERRM IS DISTINCT FROM
                'Permanently deleted CORE identity cannot be reused.'
            THEN

                RAISE;

            END IF;

    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 17: Retired UUID reassignment rejected.';


    -- ========================================================
    -- TEST 18: FAILED REASSIGNMENT PRESERVES ORIGINAL UUID
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1

        FROM public.opossum_records r

        JOIN public.opossum_core_identity_registry i

          ON i.record_id = r.id

        WHERE r.id = v_project_id

          AND i.identity_status = 'occupied'

          AND r.workspace_id = i.workspace_id
    ) THEN

        RAISE EXCEPTION 'TEST 18 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 18: Failed UUID reassignment preserved original identity.';


    -- ========================================================
    -- TEST 19: VALID NON-INVENTORY UUID REASSIGNMENT
    -- ========================================================

    UPDATE public.opossum_records

    SET id = v_new_project_id

    WHERE id = v_project_id;


    IF EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry

        WHERE record_id = v_project_id
    )

    OR NOT EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry

        WHERE record_id = v_new_project_id

          AND identity_status = 'occupied'

          AND module_key = 'projects'
    )

    THEN

        RAISE EXCEPTION 'TEST 19 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 19: Valid non-inventory identity reassignment synchronized.';


    -- ========================================================
    -- TEST 20: NON-INVENTORY IDENTITY RELEASE
    -- ========================================================

    DELETE FROM public.opossum_records

    WHERE id = v_new_project_id;


    IF EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry

        WHERE record_id = v_new_project_id
    ) THEN

        RAISE EXCEPTION 'TEST 20 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 20: Eligible non-inventory identity released.';


    -- ========================================================
    -- TEST 21: EXISTING NON-INVENTORY UUID REUSE POLICY
    -- ========================================================

    INSERT INTO public.opossum_records (
        id,
        workspace_id,
        module_key,
        record_type,
        lifecycle_status,
        created_by
    )
    VALUES (
        v_new_project_id,
        v_other_workspace_id,
        'projects',
        'project',
        'active',
        v_actor_id
    );


    IF NOT EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry

        WHERE record_id = v_new_project_id

          AND identity_status = 'occupied'
    ) THEN

        RAISE EXCEPTION 'TEST 21 FAILED.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 21: Existing non-inventory identity reuse policy preserved.';


    -- ========================================================
    -- TEST 22: RETIRED REGISTRY IMMUTABILITY
    -- ========================================================

    SELECT to_jsonb(i)

    INTO v_registry_after

    FROM public.opossum_core_identity_registry i

    WHERE record_id = v_item_id;


    IF v_registry_before IS DISTINCT FROM v_registry_after THEN

        RAISE EXCEPTION
            'TEST 22 FAILED: Retired registry record changed.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 22: Retirement record unchanged after all reuse attempts.';


    -- ========================================================
    -- TEST 23: RETIRED INVENTORY REFERENCE PRESERVATION
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1

        FROM public.inventory_retired_references

        WHERE workspace_id = v_workspace_id

          AND reference_number = 'INV-000001'
    ) THEN

        RAISE EXCEPTION
            'TEST 23 FAILED: Retired inventory reference missing.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 23: Inventory reference retirement remains intact.';


    -- ========================================================
    -- TEST 24: AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
        SELECT 1

        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'TEST 24 FAILED: Residual lifecycle authorizations.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 24: Lifecycle authorization cleanup verified.';


    IF v_tests <> 24 THEN

        RAISE EXCEPTION
            'Unexpected retirement test count: %.',
            v_tests;

    END IF;

    RAISE NOTICE
        'CORE RETIREMENT RESULTS: Passed 24, total 24.';

END;
$$;


SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 25: Deferred permanent identity retirement integrity.

ROLLBACK;


-- ============================================================
-- TEST 26: REPEATABLE READ DEFERRED REGISTRY INTEGRITY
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
        'Repeatable Read Registry Integrity',
        'migration026-rr-' || v_workspace_id,
        'active'
    );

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
          AND identity_status = 'occupied'
    ) THEN

        RAISE EXCEPTION
            'REPEATABLE READ registry synchronization failed.';

    END IF;

END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 26: REPEATABLE READ deferred registry integrity.

ROLLBACK;


-- ============================================================
-- TEST 27: SERIALIZABLE DEFERRED REGISTRY INTEGRITY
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
        'Serializable Registry Integrity',
        'migration026-serializable-' || v_workspace_id,
        'active'
    );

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
          AND identity_status = 'occupied'
    ) THEN

        RAISE EXCEPTION
            'SERIALIZABLE registry synchronization failed.';

    END IF;

END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 27: SERIALIZABLE deferred registry integrity.

ROLLBACK;

\echo PASS: All CORE retirement test changes rolled back.
\echo PASS: Migration 026 permanent CORE identity retirement suite completed.