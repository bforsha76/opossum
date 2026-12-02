-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- Migration 025
-- Inventory Permanent Identity Integrity
--
-- Corrects workspace-scoped configuration identity protection.
--
-- Design principles:
--   1. Permanently deleted identities cannot be reassigned.
--   2. Protection scope follows primary key identity scope.
--   3. Creation and deletion share advisory lock namespaces.
--   4. Historical records remain immutable.
--   5. Existing migrations remain unchanged.
-- ============================================================


-- ============================================================
-- SECTION 01: MIGRATION PREREQUISITES
-- ============================================================

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '024'
    ) THEN

        RAISE EXCEPTION
            'Migration 024 is required before Migration 025.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '025'
    ) THEN

        RAISE EXCEPTION
            'Migration 025 is already installed.';

    END IF;

    IF to_regprocedure(
        'public.lock_inventory_permanent_identity(uuid,text,uuid)'
    ) IS NULL

    OR to_regprocedure(
        'public.guard_inventory_configuration_lifecycle()'
    ) IS NULL

    THEN

        RAISE EXCEPTION
            'Required permanent identity architecture is missing.';

    END IF;

    RAISE NOTICE
        'PASS: Migration 025 prerequisites verified.';

END;
$$;


-- ============================================================
-- SECTION 02: STABILIZE IDENTITY ARCHITECTURE
-- ============================================================

LOCK TABLE

    public.opossum_records,
    public.inventory_categories,
    public.inventory_units,
    public.inventory_warehouses,
    public.inventory_locations,
    public.inventory_lots,
    public.inventory_lifecycle_authorizations,
    public.inventory_lifecycle_operations

IN ACCESS EXCLUSIVE MODE;


-- ============================================================
-- SECTION 03: HISTORICAL IDENTITY COMPATIBILITY
-- ============================================================

DO $$
DECLARE

    v_table text;
    v_record_type text;
    v_conflict boolean;

BEGIN

    -- Verify that configuration primary keys are global
    -- within their respective tables.

    FOREACH v_table IN ARRAY ARRAY[
        'inventory_categories',
        'inventory_units',
        'inventory_warehouses',
        'inventory_locations',
        'inventory_lots'
    ]
    LOOP

        IF NOT EXISTS (
            SELECT 1
            FROM pg_constraint c

            WHERE c.conrelid =
                format('public.%I', v_table)::regclass

              AND c.contype = 'p'

              AND pg_get_constraintdef(c.oid, true)
                  = 'PRIMARY KEY (id)'
        ) THEN

            RAISE EXCEPTION
                'Unexpected configuration primary key: %.',
                v_table;

        END IF;

    END LOOP;


    -- Reject existing duplicate permanent identities.
    -- Never rewrite or silently merge historical identities.

    IF EXISTS (
        SELECT 1

        FROM public.inventory_lifecycle_operations

        WHERE operation_kind = 'delete'

          AND record_type IN (
              'category',
              'unit',
              'warehouse',
              'location',
              'lot'
          )

        GROUP BY record_type, record_id

        HAVING count(*) > 1
    ) THEN

        RAISE EXCEPTION
            'Duplicate global configuration retirement identities detected.';

    END IF;


    -- Detect current records using previously retired UUIDs.

    FOR v_table, v_record_type IN

        SELECT *
        FROM (
            VALUES
                ('inventory_categories', 'category'),
                ('inventory_units', 'unit'),
                ('inventory_warehouses', 'warehouse'),
                ('inventory_locations', 'location'),
                ('inventory_lots', 'lot')
        ) AS mapping(table_name, record_type)

    LOOP

        EXECUTE format(
            $query$

            SELECT EXISTS (
                SELECT 1

                FROM public.%I c

                JOIN public.inventory_lifecycle_operations h

                  ON h.record_id = c.id

                WHERE h.record_type = $1

                  AND h.operation_kind = 'delete'
            )

            $query$,
            v_table
        )

        INTO v_conflict

        USING v_record_type;


        IF v_conflict THEN

            RAISE EXCEPTION
                'Existing % identity conflicts with permanent retirement history.',
                v_record_type;

        END IF;

    END LOOP;


    RAISE NOTICE
        'PASS: Configuration primary key scope verified.';

    RAISE NOTICE
        'PASS: No duplicate global retired identities.';

    RAISE NOTICE
        'PASS: No current and retired identity conflicts.';

END;
$$;


-- ============================================================
-- SECTION 04: GLOBAL CONFIGURATION RETIREMENT UNIQUENESS
-- ============================================================

CREATE UNIQUE INDEX
    inventory_lifecycle_deleted_configuration_identity_unique

ON public.inventory_lifecycle_operations (
    record_type,
    record_id
)

WHERE operation_kind = 'delete'

  AND record_type IN (
      'category',
      'unit',
      'warehouse',
      'location',
      'lot'
  );


-- ============================================================
-- SECTION 05: CORRECT PERMANENT IDENTITY LOCKING
-- ============================================================

CREATE OR REPLACE FUNCTION
    public.lock_inventory_permanent_identity(
        p_workspace_id uuid,
        p_record_type text,
        p_record_id uuid
    )

RETURNS void

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
DECLARE

    v_lock_key text;

BEGIN

    IF p_workspace_id IS NULL

       OR p_record_id IS NULL

       OR p_record_type IS NULL

    THEN

        RAISE EXCEPTION
            'Permanent identity locking requires a valid identity.'

            USING ERRCODE = '22023';

    END IF;


    IF current_setting('transaction_isolation')

        IS DISTINCT FROM 'read committed'

    THEN

        RAISE EXCEPTION
            'Inventory identity operations require READ COMMITTED isolation.'

            USING ERRCODE = '25000';

    END IF;


    -- CORE IDs share one global identity namespace.
    -- Preserve the existing CORE lock namespace.

    IF p_record_type IN (
        'core',
        'item',
        'material_profile'
    ) THEN

        v_lock_key :=
            'opossum.inventory.identity:core:'
            || p_record_id::text;


    -- Configuration IDs are globally unique per table.
    -- Workspace ownership must not affect identity locking.

    ELSIF p_record_type IN (
        'category',
        'unit',
        'warehouse',
        'location',
        'lot'
    ) THEN

        v_lock_key :=
            'opossum.inventory.identity:configuration:'
            || p_record_type
            || ':'
            || p_record_id::text;

    ELSE

        RAISE EXCEPTION
            'Unsupported permanent identity type.'

            USING ERRCODE = '22023';

    END IF;


    PERFORM pg_advisory_xact_lock(
        hashtextextended(v_lock_key, 0)
    );

END;
$function$;


REVOKE ALL

ON FUNCTION public.lock_inventory_permanent_identity(
    uuid,
    text,
    uuid
)

FROM PUBLIC;


-- ============================================================
-- SECTION 06: GLOBAL CONFIGURATION IDENTITY GUARD
-- ============================================================

CREATE OR REPLACE FUNCTION
    public.guard_inventory_configuration_lifecycle()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
DECLARE

    v_record_type text;

    v_previous_status text;

    v_resulting_status text;

    v_authorization
        public.inventory_lifecycle_authorizations%ROWTYPE;

BEGIN

    v_record_type := CASE TG_TABLE_NAME

        WHEN 'inventory_categories' THEN 'category'

        WHEN 'inventory_units' THEN 'unit'

        WHEN 'inventory_warehouses' THEN 'warehouse'

        WHEN 'inventory_locations' THEN 'location'

        WHEN 'inventory_lots' THEN 'lot'

    END;


    IF TG_TABLE_SCHEMA <> 'public'

       OR v_record_type IS NULL

       OR TG_WHEN <> 'BEFORE'

       OR TG_LEVEL <> 'ROW'

    THEN

        RAISE EXCEPTION
            'Unsupported lifecycle guard invocation.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- CONTROLLED IDENTITY CREATION
    -- ========================================================

    IF TG_OP = 'INSERT' THEN

        PERFORM public.lock_inventory_permanent_identity(
            NEW.workspace_id,
            v_record_type,
            NEW.id
        );


        IF NEW.archived_at IS NOT NULL THEN

            RAISE EXCEPTION
                'New inventory configuration records must begin active.'

                USING ERRCODE = '55000';

        END IF;


        -- Retirement protection is global per record type.
        -- Do not restrict this lookup to the new workspace.

        IF EXISTS (
            SELECT 1

            FROM public.inventory_lifecycle_operations h

            WHERE h.record_type = v_record_type

              AND h.record_id = NEW.id

              AND h.operation_kind = 'delete'
        ) THEN

            RAISE EXCEPTION
                'Permanently deleted inventory identity cannot be reused.'

                USING ERRCODE = '55000';

        END IF;


        RETURN NEW;

    END IF;


    -- ========================================================
    -- EXISTING RECORD STATE
    -- ========================================================

    v_previous_status := CASE

        WHEN OLD.archived_at IS NULL THEN 'active'

        ELSE 'archived'

    END;


    -- ========================================================
    -- CONTROLLED PERMANENT DELETION
    -- ========================================================

    IF TG_OP = 'DELETE' THEN

        PERFORM public.require_inventory_lifecycle_authorization(
            OLD.workspace_id,
            v_record_type,
            OLD.id,
            v_previous_status,
            'deleted'
        );

        RETURN OLD;

    END IF;


    -- ========================================================
    -- IMMUTABLE RECORD IDENTITY
    -- ========================================================

    IF NEW.id IS DISTINCT FROM OLD.id

       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id

    THEN

        RAISE EXCEPTION
            'Inventory configuration identity is immutable.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- CONTROLLED ARCHIVAL AND RESTORATION
    -- ========================================================

    IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN

        v_resulting_status := CASE

            WHEN NEW.archived_at IS NULL THEN 'active'

            ELSE 'archived'

        END;


        v_authorization :=

            public.require_inventory_lifecycle_authorization(
                OLD.workspace_id,
                v_record_type,
                OLD.id,
                v_previous_status,
                v_resulting_status
            );


        IF v_resulting_status = 'archived'

           AND NEW.archived_at

               IS DISTINCT FROM v_authorization.created_at

        THEN

            RAISE EXCEPTION
                'Invalid configuration archive timestamp.'

                USING ERRCODE = '55000';

        END IF;


        IF (
            to_jsonb(NEW) - 'archived_at'
        )

        IS DISTINCT FROM

        (
            to_jsonb(OLD) - 'archived_at'
        )

        THEN

            RAISE EXCEPTION
                'Lifecycle operations cannot modify configuration definitions.'

                USING ERRCODE = '55000';

        END IF;

    END IF;


    RETURN NEW;

END;
$function$;


REVOKE ALL

ON FUNCTION
    public.guard_inventory_configuration_lifecycle()

FROM PUBLIC;


-- ============================================================
-- SECTION 07: FINAL CONFIGURATION INSERT PROTECTION
-- ============================================================

CREATE FUNCTION
    public.guard_inventory_configuration_identity_final()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
DECLARE

    v_record_type text;

BEGIN

    v_record_type := CASE TG_TABLE_NAME

        WHEN 'inventory_categories' THEN 'category'

        WHEN 'inventory_units' THEN 'unit'

        WHEN 'inventory_warehouses' THEN 'warehouse'

        WHEN 'inventory_locations' THEN 'location'

        WHEN 'inventory_lots' THEN 'lot'

    END;


    IF TG_TABLE_SCHEMA <> 'public'

       OR TG_OP <> 'INSERT'

       OR TG_WHEN <> 'AFTER'

       OR TG_LEVEL <> 'ROW'

       OR v_record_type IS NULL

    THEN

        RAISE EXCEPTION
            'Unexpected final configuration identity guard invocation.'

            USING ERRCODE = '55000';

    END IF;


    PERFORM public.lock_inventory_permanent_identity(
        NEW.workspace_id,
        v_record_type,
        NEW.id
    );


    IF EXISTS (
        SELECT 1

        FROM public.inventory_lifecycle_operations h

        WHERE h.record_type = v_record_type

          AND h.record_id = NEW.id

          AND h.operation_kind = 'delete'
    ) THEN

        RAISE EXCEPTION
            'Permanently deleted inventory identity cannot be reused.'

            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;
$function$;


REVOKE ALL

ON FUNCTION
    public.guard_inventory_configuration_identity_final()

FROM PUBLIC;


-- ============================================================
-- SECTION 08: INSTALL FINAL IDENTITY GUARDS
-- ============================================================

CREATE TRIGGER inventory_categories_identity_final_guard

AFTER INSERT

ON public.inventory_categories

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_configuration_identity_final();


CREATE TRIGGER inventory_units_identity_final_guard

AFTER INSERT

ON public.inventory_units

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_configuration_identity_final();


CREATE TRIGGER inventory_warehouses_identity_final_guard

AFTER INSERT

ON public.inventory_warehouses

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_configuration_identity_final();


CREATE TRIGGER inventory_locations_identity_final_guard

AFTER INSERT

ON public.inventory_locations

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_configuration_identity_final();


CREATE TRIGGER inventory_lots_identity_final_guard

AFTER INSERT

ON public.inventory_lots

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_configuration_identity_final();


-- ============================================================
-- SECTION 09: EMBEDDED GLOBAL LOCK NAMESPACE TESTS
-- ============================================================

DO $$
DECLARE

    v_workspace_a uuid := gen_random_uuid();

    v_workspace_b uuid := gen_random_uuid();

    v_record_id uuid := gen_random_uuid();

    v_record_type text;

    v_lock_count_before bigint;

    v_lock_count_after bigint;

    v_tests integer := 0;

BEGIN

    -- Each configuration type must acquire exactly one
    -- advisory lock for the same identity across workspaces.

    FOREACH v_record_type IN ARRAY ARRAY[
        'category',
        'unit',
        'warehouse',
        'location',
        'lot'
    ]
    LOOP

        PERFORM public.lock_inventory_permanent_identity(
            v_workspace_a,
            v_record_type,
            v_record_id
        );


        SELECT count(*)

        INTO v_lock_count_before

        FROM pg_locks

        WHERE pid = pg_backend_pid()

          AND locktype = 'advisory'

          AND granted;


        PERFORM public.lock_inventory_permanent_identity(
            v_workspace_b,
            v_record_type,
            v_record_id
        );


        SELECT count(*)

        INTO v_lock_count_after

        FROM pg_locks

        WHERE pid = pg_backend_pid()

          AND locktype = 'advisory'

          AND granted;


        IF v_lock_count_before
            IS DISTINCT FROM v_lock_count_after
        THEN

            RAISE EXCEPTION
                'Cross-workspace lock namespace mismatch for %.',
                v_record_type;

        END IF;


        v_tests := v_tests + 1;

        RAISE NOTICE
            'PASS: Global % lock namespace verified.',
            v_record_type;

    END LOOP;


    -- CORE identity aliases must retain a common namespace.

    PERFORM public.lock_inventory_permanent_identity(
        v_workspace_a,
        'core',
        v_record_id
    );

    SELECT count(*)

    INTO v_lock_count_before

    FROM pg_locks

    WHERE pid = pg_backend_pid()

      AND locktype = 'advisory'

      AND granted;


    PERFORM public.lock_inventory_permanent_identity(
        v_workspace_b,
        'item',
        v_record_id
    );

    PERFORM public.lock_inventory_permanent_identity(
        v_workspace_b,
        'material_profile',
        v_record_id
    );


    SELECT count(*)

    INTO v_lock_count_after

    FROM pg_locks

    WHERE pid = pg_backend_pid()

      AND locktype = 'advisory'

      AND granted;


    IF v_lock_count_before
        IS DISTINCT FROM v_lock_count_after
    THEN

        RAISE EXCEPTION
            'CORE identity alias namespace mismatch.';

    END IF;


    v_tests := v_tests + 1;

    RAISE NOTICE
        'PASS: Shared CORE identity namespace preserved.';


    IF v_tests <> 6 THEN

        RAISE EXCEPTION
            'Unexpected identity namespace test count.';

    END IF;


    RAISE NOTICE
        'PASS: All six embedded identity namespace tests.';

END;
$$;


-- ============================================================
-- SECTION 10: ARCHITECTURAL VERIFICATION
-- ============================================================

DO $$
DECLARE

    v_count bigint;

BEGIN

    IF NOT EXISTS (
        SELECT 1

        FROM pg_index i

        JOIN pg_class c

          ON c.oid = i.indexrelid

        WHERE i.indrelid =
            'public.inventory_lifecycle_operations'::regclass

          AND c.relname =
            'inventory_lifecycle_deleted_configuration_identity_unique'

          AND i.indisunique

          AND i.indisvalid

          AND i.indisready
    ) THEN

        RAISE EXCEPTION
            'Global configuration retirement uniqueness verification failed.';

    END IF;


    SELECT count(*)

    INTO v_count

    FROM pg_trigger t

    JOIN pg_class c

      ON c.oid = t.tgrelid

    JOIN pg_namespace n

      ON n.oid = c.relnamespace

    JOIN pg_proc p

      ON p.oid = t.tgfoid

    WHERE n.nspname = 'public'

      AND c.relname IN (
          'inventory_categories',
          'inventory_units',
          'inventory_warehouses',
          'inventory_locations',
          'inventory_lots'
      )

      AND p.proname =
          'guard_inventory_configuration_identity_final'

      AND NOT t.tgisinternal

      AND t.tgenabled = 'O';


    IF v_count <> 5 THEN

        RAISE EXCEPTION
            'Expected five enabled final configuration identity guards; found %.',
            v_count;

    END IF;


    SELECT count(*)

    INTO v_count

    FROM pg_trigger t

    JOIN pg_class c

      ON c.oid = t.tgrelid

    JOIN pg_namespace n

      ON n.oid = c.relnamespace

    JOIN pg_proc p

      ON p.oid = t.tgfoid

    WHERE n.nspname = 'public'

      AND c.relname IN (
          'inventory_categories',
          'inventory_units',
          'inventory_warehouses',
          'inventory_locations',
          'inventory_lots'
      )

      AND p.proname =
          'guard_inventory_configuration_lifecycle'

      AND NOT t.tgisinternal

      AND t.tgenabled = 'O';


    IF v_count <> 5 THEN

        RAISE EXCEPTION
            'Existing configuration lifecycle guards were not preserved.';

    END IF;


    IF EXISTS (
        SELECT 1

        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'Residual lifecycle transaction authorizations detected.';

    END IF;


    RAISE NOTICE
        'PASS: Global retirement uniqueness verified.';

    RAISE NOTICE
        'PASS: Five existing lifecycle guards preserved.';

    RAISE NOTICE
        'PASS: Five final identity guards installed.';

    RAISE NOTICE
        'PASS: Lifecycle transaction authorizations clear.';

    RAISE NOTICE
        'PASS: Migration 025 permanent identity integrity completed.';

END;
$$;

-- ============================================================
-- END OF MIGRATION 025
-- OPOSSUM CORE
-- Inventory Permanent Identity Integrity
-- ============================================================