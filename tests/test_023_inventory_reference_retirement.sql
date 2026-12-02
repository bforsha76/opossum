-- ============================================================
-- OPOSSUM CORE
-- Migration 023 Permanent Reference Retirement Tests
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
        WHERE version = '024'
    ) THEN
        RAISE EXCEPTION 'Migration 024 is required.';
    END IF;

END;
$$;

DO $$
DECLARE

    v_workspace_id uuid := gen_random_uuid();
    v_category_id uuid := gen_random_uuid();
    v_unit_id uuid := gen_random_uuid();
    v_reuse_id uuid;
    v_reuse_reference text;
    v_rejection_message text;
    v_trigger_count bigint;
    v_enabled_count bigint;
    v_new_registration jsonb;
    v_new_reference text;
    v_new_item_id uuid;
    v_allocation_floor numeric;
    v_actor_id uuid := gen_random_uuid();
    v_session_id uuid := gen_random_uuid();

    v_item_id uuid;
    v_reference text;
    v_initial_status text;
    v_revision bigint;

    v_request_id uuid := gen_random_uuid();
    v_operation_id uuid;

    v_sequence_before bigint;
    v_sequence_after bigint;

    v_archive_result jsonb;
    v_delete_result jsonb;
    v_replay_result jsonb;

    v_count bigint;
    v_tests integer := 0;

BEGIN

    -- ========================================================
    -- CREATE A DEDICATED SYNTHETIC LEGACY FIXTURE
    -- ========================================================

    IF current_database() <> 'opossum_dev_migration_test' THEN
        RAISE EXCEPTION 'Synthetic fixture database mismatch.';
    END IF;

    v_item_id := gen_random_uuid();
    v_initial_status := 'active';
    v_reference := 'INV-000001';

    -- Create dedicated authenticated workspace.

    INSERT INTO public.users (
        id,
        email,
        display_name,
        status,
        email_verified_at
    )
    VALUES (
        v_actor_id,
        'migration023-retirement-' || v_actor_id ||
            '@example.invalid',
        'Migration 023 Reference Retirement Test User',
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
        'Migration 023 Reference Retirement Workspace',
        'migration023-retirement-' || v_workspace_id,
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
        name,
        description
    )
    VALUES (
        v_category_id,
        v_workspace_id,
        'Legacy Retirement Test Category',
        'Temporary reference retirement category'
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
        'T023-RET',
        'Legacy Retirement Test Unit'
    );

    -- Verify all inventory item triggers before fixture creation.

    SELECT
        count(*),
        count(*) FILTER (WHERE tgenabled = 'O')
    INTO
        v_trigger_count,
        v_enabled_count
    FROM pg_trigger
    WHERE tgrelid = 'public.inventory_items'::regclass
      AND NOT tgisinternal;

    IF v_trigger_count <> 8
       OR v_enabled_count <> 8
    THEN
        RAISE EXCEPTION
            'Unexpected inventory item trigger configuration.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        JOIN pg_proc p
          ON p.oid = t.tgfoid
        WHERE t.tgrelid =
            'public.inventory_items'::regclass
          AND t.tgname =
            'inventory_items_controlled_insert'
          AND p.proname =
            'guard_inventory_item_insert'
          AND t.tgenabled = 'O'
    ) THEN
        RAISE EXCEPTION
            'Controlled registration trigger mismatch.';
    END IF;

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

    -- Temporarily bypass only the registration insertion guard.
    -- All deletion and reference retirement protections remain enabled.
    -- This exception is exclusively for legacy fixture preparation.

    ALTER TABLE public.inventory_items
        DISABLE TRIGGER inventory_items_controlled_insert;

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
        v_item_id,
        v_workspace_id,
        v_reference,
        'Synthetic Legacy Retirement Item',
        'TEST-023-LEGACY',
        v_category_id,
        v_unit_id
    );

    ALTER TABLE public.inventory_items
        ENABLE TRIGGER inventory_items_controlled_insert;

    -- Confirm production protections are restored.

    SELECT
        count(*),
        count(*) FILTER (WHERE tgenabled = 'O')
    INTO
        v_trigger_count,
        v_enabled_count
    FROM pg_trigger
    WHERE tgrelid = 'public.inventory_items'::regclass
      AND NOT tgisinternal;

    IF v_trigger_count <> 8
       OR v_enabled_count <> 8
    THEN
        RAISE EXCEPTION
            'Inventory trigger restoration failed.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_item_registrations
        WHERE workspace_id = v_workspace_id
          AND item_id = v_item_id
    ) THEN
        RAISE EXCEPTION
            'Synthetic item unexpectedly has registration history.';
    END IF;

    PERFORM public.validate_inventory_initialization_retention(
        v_workspace_id,
        v_item_id
    );

    PERFORM public.validate_inventory_delete_dependencies(
        v_workspace_id,
        'item',
        v_item_id
    );

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 01: Dedicated eligible legacy fixture created.';

    RAISE NOTICE
        'PASS: All eight inventory item triggers enabled.';

    SELECT last_number
    INTO v_sequence_before
    FROM public.inventory_reference_sequences
    WHERE workspace_id = v_workspace_id;

    -- ========================================================
    -- TEST 02: INITIAL REFERENCE STATUS
    -- ========================================================

    IF EXISTS (
        SELECT 1
        FROM public.inventory_retired_references
        WHERE workspace_id = v_workspace_id
          AND item_id = v_item_id
    ) THEN

        RAISE EXCEPTION
            'TEST 02 FAILED: Reference already retired.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 02: Existing reference is not retired.';

    -- ========================================================
    -- TEST 03: ESTABLISH ARCHIVED STATE
    -- ========================================================

    v_revision := 0;

    IF v_initial_status = 'active' THEN

        v_archive_result :=
            public.archive_inventory_record(
                v_workspace_id,
                v_actor_id,
                v_session_id,
                gen_random_uuid(),
                'item',
                v_item_id,
                'Reference retirement test archive',
                v_revision
            );

        IF v_archive_result->>'resultingStatus'
            IS DISTINCT FROM 'archived'
        THEN

            RAISE EXCEPTION
                'TEST 03 FAILED: Archive result mismatch.';

        END IF;

        v_revision := 1;

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_records
        WHERE workspace_id = v_workspace_id
          AND id = v_item_id
          AND lifecycle_status = 'archived'
          AND archived_at IS NOT NULL
    ) THEN

        RAISE EXCEPTION
            'TEST 03 FAILED: Item is not archived.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 03: Archived state established.';

    -- ========================================================
    -- TEST 04: CONTROLLED PERMANENT ITEM DELETION
    -- ========================================================

    v_delete_result :=
        public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_request_id,
            'item',
            v_item_id,
            'Permanent reference retirement test',
            v_revision
        );

    IF v_delete_result->>'resultingStatus'
           IS DISTINCT FROM 'deleted'
       OR
       (v_delete_result->>'resultingRevision')::bigint
           IS DISTINCT FROM v_revision + 1
    THEN

        RAISE EXCEPTION
            'TEST 04 FAILED: Permanent deletion result mismatch.';

    END IF;

    v_operation_id :=
        (v_delete_result->>'operationId')::uuid;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 04: Controlled permanent item deletion.';

    -- ========================================================
    -- TEST 05: PHYSICAL RECORD REMOVAL
    -- ========================================================

    IF EXISTS (
        SELECT 1
        FROM public.inventory_items
        WHERE workspace_id = v_workspace_id
          AND record_id = v_item_id
    )
    OR EXISTS (
        SELECT 1
        FROM public.opossum_records
        WHERE id = v_item_id
    ) THEN

        RAISE EXCEPTION
            'TEST 05 FAILED: Item records remain.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 05: Item and CORE records physically removed.';

    -- ========================================================
    -- TEST 06: AUTOMATIC REFERENCE RETIREMENT
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_retired_references
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id
      AND reference_number = v_reference
      AND lifecycle_operation_id = v_operation_id;

    IF v_count <> 1 THEN

        RAISE EXCEPTION
            'TEST 06 FAILED: Reference retirement mismatch.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 06: Original inventory reference permanently retired.';

    -- ========================================================
    -- TEST 07: RETIREMENT HISTORY LINKAGE
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_retired_references rr

        JOIN public.inventory_lifecycle_operations h
          ON h.workspace_id = rr.workspace_id
         AND h.id = rr.lifecycle_operation_id

        WHERE rr.workspace_id = v_workspace_id
          AND rr.item_id = v_item_id
          AND h.record_id = v_item_id
          AND h.record_type = 'item'
          AND h.operation_kind = 'delete'
          AND h.resulting_status = 'deleted'
          AND h.created_at = rr.retired_at
    ) THEN

        RAISE EXCEPTION
            'TEST 07 FAILED: Retirement history linkage.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 07: Reference retirement linked to lifecycle history.';

    -- ========================================================
    -- TEST 08: RETIRED REFERENCE UPDATE PROTECTION
    -- ========================================================

    BEGIN

        UPDATE public.inventory_retired_references
        SET reference_number = reference_number || '-modified'
        WHERE workspace_id = v_workspace_id
          AND item_id = v_item_id;

        RAISE EXCEPTION
            'TEST 08 FAILED: Retired reference modified.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 08: Retired reference modification rejected.';

    -- ========================================================
    -- TEST 09: RETIRED REFERENCE DELETE PROTECTION
    -- ========================================================

    BEGIN

        DELETE FROM public.inventory_retired_references
        WHERE workspace_id = v_workspace_id
          AND item_id = v_item_id;

        RAISE EXCEPTION
            'TEST 09 FAILED: Retired reference deleted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 09: Retired reference deletion rejected.';

    -- ========================================================
    -- TEST 10: IDEMPOTENT PERMANENT DELETION REPLAY
    -- ========================================================

    v_replay_result :=
        public.delete_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            v_request_id,
            'item',
            v_item_id,
            'Permanent reference retirement test',
            v_revision
        );

    IF v_replay_result IS DISTINCT FROM (
        v_delete_result ||
        jsonb_build_object('replayed', true)
    ) THEN

        RAISE EXCEPTION
            'TEST 10 FAILED: Permanent deletion replay mismatch.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 10: Permanent item deletion replay successful.';

    -- ========================================================
    -- TEST 11: DUPLICATE RETIREMENT PREVENTION
    -- ========================================================

    SELECT count(*)
    INTO v_count
    FROM public.inventory_retired_references
    WHERE workspace_id = v_workspace_id
      AND item_id = v_item_id;

    IF v_count <> 1 THEN

        RAISE EXCEPTION
            'TEST 11 FAILED: Duplicate reference retirement.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 11: Replay did not duplicate retired references.';

    -- ========================================================
    -- TEST 12: PERMANENT CORE IDENTITY REUSE PROTECTION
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
            v_workspace_id,
            'inventory',
            'item',
            'active',
            v_actor_id
        );

        RAISE EXCEPTION
            'TEST 12 FAILED: Deleted CORE identity reused.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 12: Permanently deleted CORE identity cannot be reused.';

    -- ========================================================
    -- TEST 13: REFERENCE SEQUENCE PRESERVATION
    -- ========================================================

    SELECT last_number
    INTO v_sequence_after
    FROM public.inventory_reference_sequences
    WHERE workspace_id = v_workspace_id;

    IF v_sequence_after IS DISTINCT FROM v_sequence_before THEN

        RAISE EXCEPTION
            'TEST 13 FAILED: Reference sequence changed during deletion.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 13: Reference sequence preserved during deletion.';

    -- ========================================================
    -- TEST 14: PERMANENT LIFECYCLE HISTORY
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations
        WHERE workspace_id = v_workspace_id
          AND id = v_operation_id
          AND request_id = v_request_id
          AND record_id = v_item_id
          AND operation_kind = 'delete'
          AND resulting_status = 'deleted'
          AND operation_result = v_delete_result
    ) THEN

        RAISE EXCEPTION
            'TEST 14 FAILED: Permanent lifecycle history missing.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 14: Lifecycle history survives physical deletion.';

    -- ========================================================
    -- TEST 15: PERMANENT AUDIT HISTORY
    -- ========================================================

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_audit_log
        WHERE workspace_id = v_workspace_id
          AND id = v_operation_id
          AND record_id = v_item_id
          AND actor_user_id = v_actor_id
          AND module_key = 'inventory'
          AND action = 'inventory.lifecycle.delete'
          AND new_data = v_delete_result
    ) THEN

        RAISE EXCEPTION
            'TEST 15 FAILED: Permanent audit history missing.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 15: CORE audit history survives physical deletion.';

    -- ========================================================
    -- TEST 16: RESTORATION OF DELETED RECORD REJECTED
    -- ========================================================

    BEGIN

        PERFORM public.restore_inventory_record(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            'item',
            v_item_id,
            'Invalid restoration of permanently deleted item',
            v_revision + 1
        );

        RAISE EXCEPTION
            'TEST 16 FAILED: Deleted item restored.';

    EXCEPTION
        WHEN SQLSTATE 'P0002' THEN
            NULL;
    END;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 16: Permanently deleted item cannot be restored.';

    -- ========================================================
    -- TEST 17: TRANSACTION AUTHORIZATION CLEANUP
    -- ========================================================

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'TEST 17 FAILED: Residual lifecycle authorizations.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 17: Lifecycle authorizations cleared.';

    -- ========================================================
    -- TESTS 18-20: EXACT AND NUMERIC-EQUIVALENT REFERENCE REUSE
    -- ========================================================

    FOREACH v_reuse_reference IN ARRAY ARRAY[
        v_reference,
        'INV-' || ltrim(substring(v_reference FROM 5), '0'),
        'INV-00000001'
    ]
    LOOP

        v_reuse_id := gen_random_uuid();

        INSERT INTO public.opossum_records (
            id,
            workspace_id,
            module_key,
            record_type,
            lifecycle_status,
            created_by
        )
        VALUES (
            v_reuse_id,
            v_workspace_id,
            'inventory',
            'item',
            'active',
            v_actor_id
        );

        -- Isolate the retired-reference guard from the
        -- registration insertion guard for this assertion.

        ALTER TABLE public.inventory_items
            DISABLE TRIGGER inventory_items_controlled_insert;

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
                v_reuse_id,
                v_workspace_id,
                v_reuse_reference,
                'Retired Reference Reuse Attempt',
                '',
                v_category_id,
                v_unit_id
            );

            RAISE EXCEPTION
                'Retired reference reuse incorrectly accepted.';

        EXCEPTION
            WHEN SQLSTATE '55000' THEN

                GET STACKED DIAGNOSTICS
                    v_rejection_message = MESSAGE_TEXT;

                IF v_rejection_message IS DISTINCT FROM
                    'Permanently retired inventory reference numbers cannot be reused.'
                THEN

                    RAISE EXCEPTION
                        'Unexpected reference rejection: %',
                        v_rejection_message;

                END IF;

        END;

        ALTER TABLE public.inventory_items
            ENABLE TRIGGER inventory_items_controlled_insert;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_items
            WHERE workspace_id = v_workspace_id
              AND record_id = v_reuse_id
        ) THEN

            RAISE EXCEPTION
                'Rejected reference reuse left an item record.';

        END IF;

        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS %: Retired reference reuse rejected for %.',
            v_tests,
            v_reuse_reference;

    END LOOP;

    -- ========================================================
    -- TEST 21: FINAL TRIGGER RESTORATION VERIFICATION
    -- ========================================================

    SELECT
        count(*),
        count(*) FILTER (WHERE tgenabled = 'O')
    INTO
        v_trigger_count,
        v_enabled_count
    FROM pg_trigger
    WHERE tgrelid = 'public.inventory_items'::regclass
      AND NOT tgisinternal;

    IF v_trigger_count <> 8
       OR v_enabled_count <> 8
    THEN

        RAISE EXCEPTION
            'TEST 21 FAILED: Inventory trigger state mismatch.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS 21: All eight inventory item triggers enabled.';

    -- ========================================================
    -- AUTOMATIC ALLOCATION FOLLOWING REFERENCE RETIREMENT
    -- ========================================================

    SELECT greatest(
        public.normalize_inventory_reference(v_reference),
        coalesce(
            (
                SELECT last_number
                FROM public.inventory_reference_sequences
                WHERE workspace_id = v_workspace_id
            ),
            0
        )::numeric
    )
    INTO v_allocation_floor;

    v_new_registration :=
        public.register_inventory_item(
            v_workspace_id,
            v_actor_id,
            v_session_id,
            gen_random_uuid(),
            jsonb_build_object(
                'name', 'Post Retirement Registration Test',
                'sku', 'TEST-024-ALLOC',
                'categoryId', v_category_id,
                'unitId', v_unit_id,
                'unitCost', 0,
                'currencyCode', 'USD',
                'reorderLevel', 0,
                'supplierName', '',
                'notes', 'Reference continuity test',
                'registrationMode', 'deferred',
                'openingQuantity', 0
            )
        );

    v_new_reference :=
        v_new_registration->>'referenceNumber';

    v_new_item_id :=
        (v_new_registration->>'itemId')::uuid;

    IF v_new_item_id IS NULL
       OR v_new_reference IS NULL
    THEN

        RAISE EXCEPTION
            'Post-retirement registration result is incomplete.';

    END IF;

    IF public.normalize_inventory_reference(v_new_reference)
        IS DISTINCT FROM v_allocation_floor + 1
    THEN

        RAISE EXCEPTION
            'Automatic allocation did not advance beyond retired reference.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS %: Automatic allocation advanced to %.',
        v_tests,
        v_new_reference;

    -- Verify physical item identity and assigned reference.

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_items
        WHERE workspace_id = v_workspace_id
          AND record_id = v_new_item_id
          AND reference_number = v_new_reference
    ) THEN

        RAISE EXCEPTION
            'Post-retirement item reference mismatch.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS %: New inventory item reference verified.',
        v_tests;

    -- Verify reference sequence matches allocated reference.

    SELECT last_number
    INTO v_sequence_after
    FROM public.inventory_reference_sequences
    WHERE workspace_id = v_workspace_id;

    IF v_sequence_after::numeric
        IS DISTINCT FROM
        public.normalize_inventory_reference(v_new_reference)
    THEN

        RAISE EXCEPTION
            'Post-retirement reference sequence mismatch.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS %: Reference sequence continuity verified.',
        v_tests;

    -- Verify the original retired reference remains intact.

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_retired_references
        WHERE workspace_id = v_workspace_id
          AND item_id = v_item_id
          AND reference_number = v_reference
          AND lifecycle_operation_id = v_operation_id
    ) THEN

        RAISE EXCEPTION
            'New registration altered retired reference history.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS %: Retired reference history preserved.',
        v_tests;

    -- Verify normalized references never overlap.

    IF EXISTS (
        SELECT 1
        FROM public.inventory_items i
        JOIN public.inventory_retired_references r
          ON r.workspace_id = i.workspace_id
         AND public.normalize_inventory_reference(
                 r.reference_number
             )
             =
             public.normalize_inventory_reference(
                 i.reference_number::text
             )
        WHERE i.workspace_id = v_workspace_id
    ) THEN

        RAISE EXCEPTION
            'Existing reference overlaps retired reference.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS %: No normalized reference conflicts.',
        v_tests;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_registration_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'Residual registration or lifecycle authorizations.';

    END IF;

    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS %: Registration and lifecycle authorizations cleared.',
        v_tests;

    IF v_tests <> 27 THEN

        RAISE EXCEPTION
            'Unexpected reference retirement test count: %.',
            v_tests;

    END IF;

    RAISE NOTICE
        'PASS: All % reference retirement tests.',
        v_tests;

END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;

\echo PASS 28: Deferred reference retirement integrity.

ROLLBACK;

\echo PASS: All reference retirement test changes rolled back.
\echo PASS: Migration 023 reference retirement suite completed.