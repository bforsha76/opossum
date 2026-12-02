-- ============================================================
-- OPOSSUM CORE
-- Migration 024 Permanent Identity Integrity Diagnostics
-- ============================================================

BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED;

SET LOCAL TIME ZONE 'UTC';

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test' THEN
        RAISE EXCEPTION 'Incorrect identity test database.';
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


-- ============================================================
-- PERMANENT CONFIGURATION IDENTITY PROTECTION
-- ============================================================

DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();
    v_other_workspace_id uuid := gen_random_uuid();

    v_actor_id uuid := gen_random_uuid();
    v_session_id uuid := gen_random_uuid();

    v_category_id uuid := gen_random_uuid();
    v_unit_id uuid := gen_random_uuid();
    v_warehouse_id uuid := gen_random_uuid();
    v_location_id uuid := gen_random_uuid();

    v_other_warehouse_id uuid := gen_random_uuid();

    v_record_id uuid;
    v_record_type text;

    v_result jsonb;

    v_passed integer := 0;
    v_gaps integer := 0;

    v_error_state text;
    v_error_message text;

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
        'migration024-identity-' ||
            v_actor_id || '@example.invalid',
        'Inventory Identity Integrity User',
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
        'Inventory Identity Test Workspace',
        'migration024-identity-' || v_workspace_id,
        'active'
    ),
    (
        v_other_workspace_id,
        'Inventory Identity Isolation Workspace',
        'migration024-identity-' || v_other_workspace_id,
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

    PERFORM public.initialize_inventory_workspace(
        v_other_workspace_id,
        v_actor_id,
        v_session_id
    );


    -- ========================================================
    -- CONFIGURATION RECORD FIXTURES
    -- ========================================================

    INSERT INTO public.inventory_categories (
        id,
        workspace_id,
        name
    )
    VALUES (
        v_category_id,
        v_workspace_id,
        'Permanent Identity Test Category'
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
        'T024-ID',
        'Permanent Identity Test Unit'
    );

    INSERT INTO public.inventory_warehouses (
        id,
        workspace_id,
        code,
        name
    )
    VALUES
    (
        v_warehouse_id,
        v_workspace_id,
        'T024-ID-WH',
        'Permanent Identity Test Warehouse'
    ),
    (
        v_other_warehouse_id,
        v_other_workspace_id,
        'T024-ID-WH',
        'Identity Isolation Warehouse'
    );

    INSERT INTO public.inventory_locations (
        id,
        workspace_id,
        warehouse_id,
        code,
        name
    )
    VALUES (
        v_location_id,
        v_workspace_id,
        v_warehouse_id,
        'T024-ID-LOC',
        'Permanent Identity Test Location'
    );

    RAISE NOTICE
        'PASS: Identity integrity fixtures initialized.';


    -- ========================================================
    -- ARCHIVE AND PERMANENTLY DELETE ELIGIBLE RECORDS
    -- ========================================================

    FOREACH v_record_type IN ARRAY ARRAY[
        'location',
        'warehouse',
        'category',
        'unit'
    ]
    LOOP

        v_record_id := CASE v_record_type

            WHEN 'location' THEN v_location_id

            WHEN 'warehouse' THEN v_warehouse_id

            WHEN 'category' THEN v_category_id

            WHEN 'unit' THEN v_unit_id

        END;


        v_result :=
            public.archive_inventory_record(
                v_workspace_id,
                v_actor_id,
                v_session_id,
                gen_random_uuid(),
                v_record_type,
                v_record_id,
                'Permanent identity archive test',
                0
            );

        IF v_result->>'resultingStatus'
            IS DISTINCT FROM 'archived'
        THEN

            RAISE EXCEPTION
                'Archive failed for %.',
                v_record_type;

        END IF;

        v_passed := v_passed + 1;

        RAISE NOTICE
            'PASS: % archived.',
            v_record_type;


        v_result :=
            public.delete_inventory_record(
                v_workspace_id,
                v_actor_id,
                v_session_id,
                gen_random_uuid(),
                v_record_type,
                v_record_id,
                'Permanent identity deletion test',
                1
            );

        IF v_result->>'resultingStatus'
            IS DISTINCT FROM 'deleted'
        THEN

            RAISE EXCEPTION
                'Permanent deletion failed for %.',
                v_record_type;

        END IF;

        v_passed := v_passed + 1;

        RAISE NOTICE
            'PASS: % permanently deleted.',
            v_record_type;


        IF NOT EXISTS (
            SELECT 1
            FROM public.inventory_lifecycle_operations
            WHERE workspace_id = v_workspace_id
              AND record_type = v_record_type
              AND record_id = v_record_id
              AND resulting_status = 'deleted'
        ) THEN

            RAISE EXCEPTION
                'Permanent identity history missing for %.',
                v_record_type;

        END IF;

        v_passed := v_passed + 1;

        RAISE NOTICE
            'PASS: % permanent identity history retained.',
            v_record_type;

    END LOOP;


    -- ========================================================
    -- SAME-WORKSPACE IDENTITY REUSE
    -- ========================================================

    FOREACH v_record_type IN ARRAY ARRAY[
        'category',
        'unit',
        'warehouse',
        'location'
    ]
    LOOP

        BEGIN

            CASE v_record_type

                WHEN 'category' THEN

                    INSERT INTO public.inventory_categories (
                        id,
                        workspace_id,
                        name
                    )
                    VALUES (
                        v_category_id,
                        v_workspace_id,
                        'Reused Category Identity'
                    );

                WHEN 'unit' THEN

                    INSERT INTO public.inventory_units (
                        id,
                        workspace_id,
                        code,
                        name
                    )
                    VALUES (
                        v_unit_id,
                        v_workspace_id,
                        'T024-REUSE',
                        'Reused Unit Identity'
                    );

                WHEN 'warehouse' THEN

                    INSERT INTO public.inventory_warehouses (
                        id,
                        workspace_id,
                        code,
                        name
                    )
                    VALUES (
                        v_warehouse_id,
                        v_workspace_id,
                        'T024-REUSE',
                        'Reused Warehouse Identity'
                    );

                WHEN 'location' THEN

                    -- Create an eligible temporary warehouse
                    -- to isolate the location identity test.

                    INSERT INTO public.inventory_warehouses (
                        id,
                        workspace_id,
                        code,
                        name
                    )
                    VALUES (
                        gen_random_uuid(),
                        v_workspace_id,
                        'T024-LOCATION-PARENT',
                        'Temporary Location Parent'
                    )
                    RETURNING id INTO v_record_id;

                    INSERT INTO public.inventory_locations (
                        id,
                        workspace_id,
                        warehouse_id,
                        code,
                        name
                    )
                    VALUES (
                        v_location_id,
                        v_workspace_id,
                        v_record_id,
                        'T024-REUSE',
                        'Reused Location Identity'
                    );

            END CASE;

            RAISE EXCEPTION
                'IDENTITY_REUSE_ACCEPTED'
                USING ERRCODE = 'P9999';

        EXCEPTION

            WHEN SQLSTATE '55000' THEN

                GET STACKED DIAGNOSTICS
                    v_error_message = MESSAGE_TEXT;

                v_passed := v_passed + 1;

                RAISE NOTICE
                    'PASS: Same-workspace % reuse rejected: %.',
                    v_record_type,
                    v_error_message;

            WHEN SQLSTATE 'P9999' THEN

                v_gaps := v_gaps + 1;

                RAISE NOTICE
                    'GAP: Same-workspace % identity reuse accepted.',
                    v_record_type;

        END;

    END LOOP;


    -- ========================================================
    -- CROSS-WORKSPACE IDENTITY REUSE
    -- ========================================================

    FOREACH v_record_type IN ARRAY ARRAY[
        'category',
        'unit',
        'warehouse',
        'location'
    ]
    LOOP

        BEGIN

            CASE v_record_type

                WHEN 'category' THEN

                    INSERT INTO public.inventory_categories (
                        id,
                        workspace_id,
                        name
                    )
                    VALUES (
                        v_category_id,
                        v_other_workspace_id,
                        'Cross Workspace Category Identity'
                    );

                WHEN 'unit' THEN

                    INSERT INTO public.inventory_units (
                        id,
                        workspace_id,
                        code,
                        name
                    )
                    VALUES (
                        v_unit_id,
                        v_other_workspace_id,
                        'T024-CROSS',
                        'Cross Workspace Unit Identity'
                    );

                WHEN 'warehouse' THEN

                    INSERT INTO public.inventory_warehouses (
                        id,
                        workspace_id,
                        code,
                        name
                    )
                    VALUES (
                        v_warehouse_id,
                        v_other_workspace_id,
                        'T024-CROSS',
                        'Cross Workspace Warehouse Identity'
                    );

                WHEN 'location' THEN

                    INSERT INTO public.inventory_locations (
                        id,
                        workspace_id,
                        warehouse_id,
                        code,
                        name
                    )
                    VALUES (
                        v_location_id,
                        v_other_workspace_id,
                        v_other_warehouse_id,
                        'T024-CROSS',
                        'Cross Workspace Location Identity'
                    );

            END CASE;

            RAISE EXCEPTION
                'CROSS_WORKSPACE_REUSE_ACCEPTED'
                USING ERRCODE = 'P9999';

        EXCEPTION

            WHEN SQLSTATE '55000' THEN

                GET STACKED DIAGNOSTICS
                    v_error_message = MESSAGE_TEXT;

                v_passed := v_passed + 1;

                RAISE NOTICE
                    'PASS: Cross-workspace % reuse rejected: %.',
                    v_record_type,
                    v_error_message;

            WHEN SQLSTATE 'P9999' THEN

                v_gaps := v_gaps + 1;

                RAISE NOTICE
                    'GAP: Cross-workspace % identity reuse accepted.',
                    v_record_type;

        END;

    END LOOP;


    -- ========================================================
    -- IMMUTABLE CONFIGURATION RECORD IDENTITY
    -- ========================================================

    BEGIN

        UPDATE public.inventory_warehouses
        SET id = gen_random_uuid()
        WHERE workspace_id = v_other_workspace_id
          AND id = v_other_warehouse_id;

        RAISE EXCEPTION
            'CONFIGURATION_IDENTITY_UPDATE_ACCEPTED'
            USING ERRCODE = 'P9999';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed := v_passed + 1;

            RAISE NOTICE
                'PASS: Configuration UUID modification rejected.';

        WHEN SQLSTATE 'P9999' THEN

            v_gaps := v_gaps + 1;

            RAISE NOTICE
                'GAP: Configuration UUID modification accepted.';

    END;


    -- ========================================================
    -- IMMUTABLE CONFIGURATION WORKSPACE OWNERSHIP
    -- ========================================================

    BEGIN

        UPDATE public.inventory_warehouses
        SET workspace_id = v_workspace_id
        WHERE workspace_id = v_other_workspace_id
          AND id = v_other_warehouse_id;

        RAISE EXCEPTION
            'CONFIGURATION_WORKSPACE_UPDATE_ACCEPTED'
            USING ERRCODE = 'P9999';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed := v_passed + 1;

            RAISE NOTICE
                'PASS: Configuration workspace modification rejected.';

        WHEN SQLSTATE 'P9999' THEN

            v_gaps := v_gaps + 1;

            RAISE NOTICE
                'GAP: Configuration workspace modification accepted.';

    END;


    -- ========================================================
    -- DIRECT LIFECYCLE HISTORY TRUNCATION
    -- ========================================================

    BEGIN

        TRUNCATE TABLE public.inventory_lifecycle_operations
            RESTRICT;

        RAISE EXCEPTION
            'LIFECYCLE_TRUNCATION_ACCEPTED'
            USING ERRCODE = 'P9999';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed := v_passed + 1;

            RAISE NOTICE
                'PASS: Lifecycle history truncation rejected.';

        WHEN SQLSTATE '0A000' THEN

            v_passed := v_passed + 1;

            RAISE NOTICE
                'PASS: Lifecycle truncation rejected by dependencies.';

        WHEN SQLSTATE 'P9999' THEN

            v_gaps := v_gaps + 1;

            RAISE NOTICE
                'GAP: Lifecycle history truncation accepted.';

    END;


    -- ========================================================
    -- RETIRED REFERENCE TRUNCATION
    -- ========================================================

    BEGIN

        TRUNCATE TABLE public.inventory_retired_references
            RESTRICT;

        RAISE EXCEPTION
            'REFERENCE_TRUNCATION_ACCEPTED'
            USING ERRCODE = 'P9999';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed := v_passed + 1;

            RAISE NOTICE
                'PASS: Retired reference truncation rejected.';

        WHEN SQLSTATE '0A000' THEN

            v_passed := v_passed + 1;

            RAISE NOTICE
                'PASS: Retired reference truncation rejected by dependencies.';

        WHEN SQLSTATE 'P9999' THEN

            v_gaps := v_gaps + 1;

            RAISE NOTICE
                'GAP: Retired reference truncation accepted.';

    END;


    -- ========================================================
    -- FINAL HISTORY PRESERVATION
    -- ========================================================

    IF (
        SELECT count(*)
        FROM public.inventory_lifecycle_operations
        WHERE workspace_id = v_workspace_id
    ) <> 8
    THEN

        RAISE EXCEPTION
            'Permanent identity lifecycle history count mismatch.';

    END IF;

    v_passed := v_passed + 1;

    RAISE NOTICE
        'PASS: All eight lifecycle history records preserved.';


    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'Residual lifecycle authorization records detected.';

    END IF;

    v_passed := v_passed + 1;

    RAISE NOTICE
        'PASS: Lifecycle authorization records clear.';


    -- ========================================================
    -- DIAGNOSTIC RESULTS
    -- ========================================================

    IF v_passed + v_gaps <> 26 THEN

        RAISE EXCEPTION
            'Unexpected diagnostic count: passed %, gaps %.',
            v_passed,
            v_gaps;

    END IF;

    RAISE NOTICE
        'IDENTITY RESULTS: Passed %, gaps %, total %.',
        v_passed,
        v_gaps,
        v_passed + v_gaps;

END;
$$;


SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS: Deferred identity transaction integrity verified.

ROLLBACK;

\echo PASS: All identity diagnostic changes rolled back.
\echo PASS: Identity integrity diagnostic execution completed.