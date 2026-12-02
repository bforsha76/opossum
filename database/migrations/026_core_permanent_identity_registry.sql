-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- Migration 026
-- CORE Permanent Identity Registry
--
-- Objectives:
--   1. Shared global CORE identity protection.
--   2. Native unique-index concurrency enforcement.
--   3. Preserve permanent Inventory retirement.
--   4. Restore ordinary CORE isolation compatibility.
--   5. Preserve existing business records.
--   6. Preserve existing non-inventory deletion semantics.
-- ============================================================


-- ============================================================
-- SECTION 01: MIGRATION PREREQUISITES
-- ============================================================

DO $$
BEGIN

    IF (
        SELECT max(version)
        FROM public.schema_migrations
    ) IS DISTINCT FROM '025' THEN

        RAISE EXCEPTION
            'Migration 025 checkpoint required.';

    END IF;

    IF to_regclass(
        'public.opossum_core_identity_registry'
    ) IS NOT NULL THEN

        RAISE EXCEPTION
            'CORE identity registry already exists.';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid =
            'public.opossum_records'::regclass
          AND contype = 'p'
          AND pg_get_constraintdef(oid, true)
              = 'PRIMARY KEY (id)'
    ) THEN

        RAISE EXCEPTION
            'Unexpected CORE primary key architecture.';

    END IF;

    IF to_regprocedure(
        'public.guard_inventory_deleted_identity()'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Existing CORE identity guard is missing.';

    END IF;

    RAISE NOTICE
        'PASS: Migration 026 prerequisites verified.';

END;
$$;


-- ============================================================
-- SECTION 02: STABILIZE CORE IDENTITY ARCHITECTURE
-- ============================================================

LOCK TABLE

    public.opossum_records,
    public.inventory_lifecycle_authorizations,
    public.inventory_lifecycle_operations

IN ACCESS EXCLUSIVE MODE;


-- ============================================================
-- SECTION 03: HISTORICAL COMPATIBILITY
-- ============================================================

DO $$
BEGIN

    IF EXISTS (
        SELECT 1

        FROM public.inventory_lifecycle_operations

        WHERE operation_kind = 'delete'

          AND record_type IN (
              'item',
              'material_profile'
          )

        GROUP BY record_id

        HAVING count(*) > 1
    ) THEN

        RAISE EXCEPTION
            'Duplicate permanent CORE retirement identities detected.';

    END IF;


    IF EXISTS (
        SELECT 1

        FROM public.opossum_records r

        JOIN public.inventory_lifecycle_operations h

          ON h.record_id = r.id

        WHERE h.operation_kind = 'delete'

          AND h.record_type IN (
              'item',
              'material_profile'
          )
    ) THEN

        RAISE EXCEPTION
            'Existing CORE records conflict with permanent retirement history.';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'Residual lifecycle authorizations detected.';

    END IF;


    RAISE NOTICE
        'PASS: Historical CORE identities are compatible.';

END;
$$;


-- ============================================================
-- SECTION 04: CREATE CORE PERMANENT IDENTITY REGISTRY
-- ============================================================

CREATE TABLE public.opossum_core_identity_registry (

    record_id uuid PRIMARY KEY,

    workspace_id uuid NOT NULL,

    module_key varchar(50) NOT NULL,

    record_type varchar(100) NOT NULL,

    identity_status varchar(20) NOT NULL,

    registered_at timestamptz NOT NULL,

    retired_at timestamptz,

    retirement_operation_id uuid,


    CONSTRAINT core_identity_registry_status_check

        CHECK (
            identity_status IN (
                'occupied',
                'retired'
            )
        ),


    CONSTRAINT core_identity_registry_state_check

        CHECK (

            (
                identity_status = 'occupied'

                AND retired_at IS NULL

                AND retirement_operation_id IS NULL
            )

            OR

            (
                identity_status = 'retired'

                AND retired_at IS NOT NULL

                AND retirement_operation_id IS NOT NULL
            )

        ),


    CONSTRAINT core_identity_registry_retirement_unique

        UNIQUE (
            retirement_operation_id
        )

);


COMMENT ON TABLE
    public.opossum_core_identity_registry

IS

    'Shared CORE UUID occupancy and permanent identity retirement registry.';


COMMENT ON COLUMN
    public.opossum_core_identity_registry.identity_status

IS

    'Identity occupancy status, independent of business record lifecycle status.';


CREATE INDEX core_identity_registry_workspace_idx

ON public.opossum_core_identity_registry (
    workspace_id,
    identity_status
);


CREATE INDEX core_identity_registry_module_idx

ON public.opossum_core_identity_registry (
    module_key,
    record_type,
    identity_status
);


-- ============================================================
-- SECTION 05: BACKFILL EXISTING CORE IDENTITIES
-- ============================================================

INSERT INTO public.opossum_core_identity_registry (

    record_id,

    workspace_id,

    module_key,

    record_type,

    identity_status,

    registered_at

)

SELECT

    id,

    workspace_id,

    module_key,

    record_type,

    'occupied',

    created_at

FROM public.opossum_records;


-- ============================================================
-- SECTION 06: BACKFILL EXISTING RETIREMENT HISTORY
-- ============================================================

INSERT INTO public.opossum_core_identity_registry (

    record_id,

    workspace_id,

    module_key,

    record_type,

    identity_status,

    registered_at,

    retired_at,

    retirement_operation_id

)

SELECT

    h.record_id,

    h.workspace_id,

    'inventory',

    h.record_type,

    'retired',

    (
        SELECT min(previous.created_at)

        FROM public.inventory_lifecycle_operations previous

        WHERE previous.workspace_id = h.workspace_id

          AND previous.record_type = h.record_type

          AND previous.record_id = h.record_id
    ),

    h.created_at,

    h.id

FROM public.inventory_lifecycle_operations h

WHERE h.operation_kind = 'delete'

  AND h.record_type IN (
      'item',
      'material_profile'
  );


-- ============================================================
-- SECTION 07: VERIFY BACKFILLED IDENTITIES
-- ============================================================

DO $$
DECLARE

    v_core_count bigint;

    v_registry_count bigint;

    v_retired_count bigint;

BEGIN

    SELECT count(*)

    INTO v_core_count

    FROM public.opossum_records;


    SELECT count(*)

    INTO v_registry_count

    FROM public.opossum_core_identity_registry

    WHERE identity_status = 'occupied';


    SELECT count(*)

    INTO v_retired_count

    FROM public.opossum_core_identity_registry

    WHERE identity_status = 'retired';


    IF v_core_count IS DISTINCT FROM v_registry_count THEN

        RAISE EXCEPTION
            'CORE identity registry backfill count mismatch.';

    END IF;


    IF EXISTS (
        SELECT 1

        FROM public.opossum_records r

        LEFT JOIN public.opossum_core_identity_registry i

          ON i.record_id = r.id

        WHERE i.record_id IS NULL

           OR i.identity_status <> 'occupied'

           OR i.workspace_id IS DISTINCT FROM r.workspace_id

           OR i.module_key IS DISTINCT FROM r.module_key

           OR i.record_type IS DISTINCT FROM r.record_type
    ) THEN

        RAISE EXCEPTION
            'CORE identity registry backfill relationship mismatch.';

    END IF;


    RAISE NOTICE
        'PASS: % occupied CORE identities backfilled.',
        v_registry_count;


    RAISE NOTICE
        'PASS: % permanently retired CORE identities backfilled.',
        v_retired_count;

END;
$$;


-- ============================================================
-- SECTION 08: REGISTRY WRITE PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_core_identity_registry_write()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
BEGIN

    IF TG_TABLE_SCHEMA <> 'public'

       OR TG_TABLE_NAME <> 'opossum_core_identity_registry'

       OR TG_WHEN <> 'BEFORE'

       OR TG_LEVEL <> 'ROW'

    THEN

        RAISE EXCEPTION
            'Unexpected CORE identity registry guard invocation.'

            USING ERRCODE = '55000';

    END IF;


    -- Ordinary direct registry writes are prohibited.
    -- Registry synchronization runs from CORE triggers.

    IF pg_trigger_depth() < 2 THEN

        RAISE EXCEPTION
            'Direct CORE identity registry modification is prohibited.'

            USING ERRCODE = '55000';

    END IF;


    IF TG_OP = 'INSERT' THEN

        IF NEW.identity_status <> 'occupied'

           OR NEW.retired_at IS NOT NULL

           OR NEW.retirement_operation_id IS NOT NULL

        THEN

            RAISE EXCEPTION
                'New CORE identities must begin occupied.'

                USING ERRCODE = '55000';

        END IF;

        RETURN NEW;

    END IF;


    IF OLD.identity_status = 'retired' THEN

        RAISE EXCEPTION
            'Permanently retired CORE identities are immutable.'

            USING ERRCODE = '55000';

    END IF;


    IF TG_OP = 'DELETE' THEN

        IF OLD.module_key = 'inventory'

           AND OLD.record_type IN (
               'item',
               'material_profile'
           )

        THEN

            RAISE EXCEPTION
                'Protected inventory identities require permanent retirement.'

                USING ERRCODE = '55000';

        END IF;

        RETURN OLD;

    END IF;


    IF NEW.record_id IS DISTINCT FROM OLD.record_id

       OR NEW.registered_at IS DISTINCT FROM OLD.registered_at

    THEN

        RAISE EXCEPTION
            'CORE registry UUID and registration timestamp are immutable.'

            USING ERRCODE = '55000';

    END IF;


    IF NEW.identity_status = 'retired' THEN

        IF OLD.module_key <> 'inventory'

           OR OLD.record_type NOT IN (
               'item',
               'material_profile'
           )

           OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id

           OR NEW.module_key IS DISTINCT FROM OLD.module_key

           OR NEW.record_type IS DISTINCT FROM OLD.record_type

        THEN

            RAISE EXCEPTION
                'Invalid permanent CORE identity retirement.'

                USING ERRCODE = '55000';

        END IF;

    END IF;


    RETURN NEW;

END;
$function$;


CREATE TRIGGER core_identity_registry_write_guard

BEFORE INSERT OR UPDATE OR DELETE

ON public.opossum_core_identity_registry

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_core_identity_registry_write();


CREATE TRIGGER core_identity_registry_no_truncate

BEFORE TRUNCATE

ON public.opossum_core_identity_registry

FOR EACH STATEMENT

EXECUTE FUNCTION
    public.reject_inventory_history_mutation();


-- ============================================================
-- SECTION 09: REPLACE SNAPSHOT-DEPENDENT CORE INSERT GUARD
-- ============================================================

CREATE OR REPLACE FUNCTION
    public.guard_inventory_deleted_identity()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
BEGIN

    IF TG_TABLE_SCHEMA <> 'public'

       OR TG_TABLE_NAME <> 'opossum_records'

       OR TG_WHEN <> 'BEFORE'

       OR TG_LEVEL <> 'ROW'

       OR TG_OP NOT IN (
           'INSERT',
           'UPDATE'
       )

    THEN

        RAISE EXCEPTION
            'Unexpected CORE identity guard invocation.'

            USING ERRCODE = '55000';

    END IF;


    IF TG_OP = 'UPDATE' THEN

        IF NEW.id IS NOT DISTINCT FROM OLD.id THEN

            RETURN NEW;

        END IF;

    END IF;


    -- Preserve the existing explicit retirement error when
    -- the retirement is visible to the current transaction.
    --
    -- This lookup is supplementary. Native registry uniqueness
    -- enforcement remains authoritative for concurrent conflicts.

    IF EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry i

        WHERE i.record_id = NEW.id

          AND i.identity_status = 'retired'
    ) THEN

        RAISE EXCEPTION
            'Permanently deleted CORE identity cannot be reused.'

            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;
$function$;


-- ============================================================
-- SECTION 10: ATOMIC CORE REGISTRY SYNCHRONIZATION
-- ============================================================

CREATE FUNCTION public.synchronize_core_identity_registry()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
DECLARE

    v_authorization
        public.inventory_lifecycle_authorizations%ROWTYPE;

    v_affected bigint;

BEGIN

    IF TG_TABLE_SCHEMA <> 'public'

       OR TG_TABLE_NAME <> 'opossum_records'

       OR TG_WHEN <> 'AFTER'

       OR TG_LEVEL <> 'ROW'

    THEN

        RAISE EXCEPTION
            'Unexpected CORE registry synchronization invocation.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- NEW CORE IDENTITY
    -- ========================================================

    IF TG_OP = 'INSERT' THEN

        -- Do not use ON CONFLICT DO NOTHING.
        -- Every physical CORE creation must successfully claim
        -- its unique registry identity.

        INSERT INTO public.opossum_core_identity_registry (

            record_id,

            workspace_id,

            module_key,

            record_type,

            identity_status,

            registered_at

        )

        VALUES (

            NEW.id,

            NEW.workspace_id,

            NEW.module_key,

            NEW.record_type,

            'occupied',

            NEW.created_at

        );


        RETURN NEW;

    END IF;


    -- ========================================================
    -- PHYSICAL CORE DELETION
    -- ========================================================

    IF TG_OP = 'DELETE' THEN

        IF OLD.module_key = 'inventory'

           AND OLD.record_type IN (
               'item',
               'material_profile'
           )

        THEN

            v_authorization :=

                public.require_inventory_lifecycle_authorization(

                    OLD.workspace_id,

                    OLD.record_type::text,

                    OLD.id,

                    OLD.lifecycle_status::text,

                    'deleted'

                );


            UPDATE public.opossum_core_identity_registry

            SET

                identity_status = 'retired',

                retired_at = v_authorization.created_at,

                retirement_operation_id =
                    v_authorization.authorization_id

            WHERE record_id = OLD.id

              AND workspace_id = OLD.workspace_id

              AND module_key = OLD.module_key

              AND record_type = OLD.record_type

              AND identity_status = 'occupied';


        ELSE

            -- Preserve existing non-inventory deletion policy.

            DELETE FROM public.opossum_core_identity_registry

            WHERE record_id = OLD.id

              AND workspace_id = OLD.workspace_id

              AND module_key = OLD.module_key

              AND record_type = OLD.record_type

              AND identity_status = 'occupied';

        END IF;


        GET DIAGNOSTICS v_affected = ROW_COUNT;


        IF v_affected <> 1 THEN

            RAISE EXCEPTION
                'CORE registry deletion synchronization failed.'

                USING ERRCODE = '55000';

        END IF;


        RETURN OLD;

    END IF;


    -- ========================================================
    -- CORE IDENTITY UPDATE
    -- ========================================================

    IF TG_OP = 'UPDATE' THEN

        IF NEW.id IS DISTINCT FROM OLD.id THEN

            -- Inventory identity changes remain prohibited by
            -- the existing Inventory lifecycle guard.

            DELETE FROM public.opossum_core_identity_registry

            WHERE record_id = OLD.id

              AND workspace_id = OLD.workspace_id

              AND module_key = OLD.module_key

              AND record_type = OLD.record_type

              AND identity_status = 'occupied';


            GET DIAGNOSTICS v_affected = ROW_COUNT;


            IF v_affected <> 1 THEN

                RAISE EXCEPTION
                    'Previous CORE identity could not be released.'

                    USING ERRCODE = '55000';

            END IF;


            INSERT INTO public.opossum_core_identity_registry (

                record_id,

                workspace_id,

                module_key,

                record_type,

                identity_status,

                registered_at

            )

            VALUES (

                NEW.id,

                NEW.workspace_id,

                NEW.module_key,

                NEW.record_type,

                'occupied',

                NEW.created_at

            );


        ELSIF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id

           OR NEW.module_key IS DISTINCT FROM OLD.module_key

           OR NEW.record_type IS DISTINCT FROM OLD.record_type

        THEN

            UPDATE public.opossum_core_identity_registry

            SET

                workspace_id = NEW.workspace_id,

                module_key = NEW.module_key,

                record_type = NEW.record_type

            WHERE record_id = OLD.id

              AND workspace_id = OLD.workspace_id

              AND module_key = OLD.module_key

              AND record_type = OLD.record_type

              AND identity_status = 'occupied';


            GET DIAGNOSTICS v_affected = ROW_COUNT;


            IF v_affected <> 1 THEN

                RAISE EXCEPTION
                    'CORE registry metadata synchronization failed.'

                    USING ERRCODE = '55000';

            END IF;

        END IF;


        RETURN NEW;

    END IF;


    RAISE EXCEPTION
        'Unsupported CORE identity synchronization operation.'

        USING ERRCODE = '55000';

END;
$function$;


-- ============================================================
-- SECTION 11: INSTALL SYNCHRONIZATION TRIGGERS
-- ============================================================

CREATE TRIGGER core_identity_registry_insert_sync

AFTER INSERT

ON public.opossum_records

FOR EACH ROW

EXECUTE FUNCTION
    public.synchronize_core_identity_registry();


CREATE TRIGGER core_identity_registry_delete_sync

AFTER DELETE

ON public.opossum_records

FOR EACH ROW

EXECUTE FUNCTION
    public.synchronize_core_identity_registry();


CREATE TRIGGER core_identity_registry_update_sync

AFTER UPDATE OF

    id,

    workspace_id,

    module_key,

    record_type

ON public.opossum_records

FOR EACH ROW

EXECUTE FUNCTION
    public.synchronize_core_identity_registry();


-- ============================================================
-- SECTION 12: PROTECT AGAINST CORE TRUNCATION
-- ============================================================

CREATE FUNCTION public.guard_core_identity_registry_truncate()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
BEGIN

    IF TG_TABLE_SCHEMA <> 'public'

       OR TG_TABLE_NAME <> 'opossum_records'

       OR TG_OP <> 'TRUNCATE'

    THEN

        RAISE EXCEPTION
            'Unexpected CORE truncate guard invocation.'

            USING ERRCODE = '55000';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM public.opossum_core_identity_registry
    ) THEN

        RAISE EXCEPTION
            'CORE truncation would violate permanent identity registry integrity.'

            USING ERRCODE = '55000';

    END IF;


    RETURN NULL;

END;
$function$;


CREATE TRIGGER core_identity_registry_truncate_guard

BEFORE TRUNCATE

ON public.opossum_records

FOR EACH STATEMENT

EXECUTE FUNCTION
    public.guard_core_identity_registry_truncate();


-- ============================================================
-- SECTION 13: DEFERRED REGISTRY RELATIONSHIP VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_core_identity_registry_state()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
DECLARE

    v_record_id uuid;

    v_registry
        public.opossum_core_identity_registry%ROWTYPE;

BEGIN

    IF TG_TABLE_SCHEMA <> 'public'

       OR TG_TABLE_NAME <> 'opossum_core_identity_registry'

       OR TG_WHEN <> 'AFTER'

       OR TG_LEVEL <> 'ROW'

    THEN

        RAISE EXCEPTION
            'Unexpected deferred registry validation invocation.'

            USING ERRCODE = '55000';

    END IF;


    IF TG_OP = 'DELETE' THEN

        v_record_id := OLD.record_id;

    ELSE

        v_record_id := NEW.record_id;

    END IF;


    -- Inspect the final transaction state rather than assuming
    -- every intermediate registry event remains current.

    SELECT *

    INTO v_registry

    FROM public.opossum_core_identity_registry

    WHERE record_id = v_record_id;


    IF NOT FOUND THEN

        IF EXISTS (
            SELECT 1

            FROM public.opossum_records

            WHERE id = v_record_id
        ) THEN

            RAISE EXCEPTION
                'CORE record is missing its required registry identity.'

                USING ERRCODE = '55000';

        END IF;


        IF EXISTS (
            SELECT 1

            FROM public.inventory_lifecycle_operations h

            WHERE h.record_id = v_record_id

              AND h.operation_kind = 'delete'

              AND h.record_type IN (
                  'item',
                  'material_profile'
              )
        ) THEN

            RAISE EXCEPTION
                'Permanently retired CORE registry identity is missing.'

                USING ERRCODE = '55000';

        END IF;


        RETURN NULL;

    END IF;


    IF v_registry.identity_status = 'occupied' THEN

        IF NOT EXISTS (
            SELECT 1

            FROM public.opossum_records r

            WHERE r.id = v_registry.record_id

              AND r.workspace_id = v_registry.workspace_id

              AND r.module_key = v_registry.module_key

              AND r.record_type = v_registry.record_type
        ) THEN

            RAISE EXCEPTION
                'Occupied CORE registry identity has no matching physical record.'

                USING ERRCODE = '55000';

        END IF;


    ELSIF v_registry.identity_status = 'retired' THEN

        IF EXISTS (
            SELECT 1

            FROM public.opossum_records

            WHERE id = v_registry.record_id
        ) THEN

            RAISE EXCEPTION
                'Permanently retired CORE identity has a physical record.'

                USING ERRCODE = '55000';

        END IF;


        IF NOT EXISTS (
            SELECT 1

            FROM public.inventory_lifecycle_operations h

            WHERE h.id =
                v_registry.retirement_operation_id

              AND h.record_id = v_registry.record_id

              AND h.workspace_id = v_registry.workspace_id

              AND h.record_type = v_registry.record_type

              AND h.operation_kind = 'delete'

              AND h.resulting_status = 'deleted'

              AND h.created_at = v_registry.retired_at
        ) THEN

            RAISE EXCEPTION
                'CORE identity retirement history is missing.'

                USING ERRCODE = '55000';

        END IF;

    END IF;


    RETURN NULL;

END;
$function$;


CREATE CONSTRAINT TRIGGER core_identity_registry_final_integrity

AFTER INSERT OR UPDATE OR DELETE

ON public.opossum_core_identity_registry

DEFERRABLE INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION
    public.validate_core_identity_registry_state();


-- ============================================================
-- SECTION 14: VERIFY PERMANENT RETIREMENT HISTORY
-- ============================================================

CREATE FUNCTION public.guard_core_identity_retirement_history()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
BEGIN

    IF NEW.operation_kind = 'delete'

       AND NEW.record_type IN (
           'item',
           'material_profile'
       )

    THEN

        IF NOT EXISTS (
            SELECT 1

            FROM public.opossum_core_identity_registry i

            WHERE i.record_id = NEW.record_id

              AND i.workspace_id = NEW.workspace_id

              AND i.module_key = 'inventory'

              AND i.record_type = NEW.record_type

              AND i.identity_status = 'retired'

              AND i.retirement_operation_id = NEW.id

              AND i.retired_at = NEW.created_at
        ) THEN

            RAISE EXCEPTION
                'Permanent CORE retirement registry entry is missing.'

                USING ERRCODE = '55000';

        END IF;

    END IF;


    RETURN NEW;

END;
$function$;


CREATE TRIGGER core_identity_retirement_history_guard

AFTER INSERT

ON public.inventory_lifecycle_operations

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_core_identity_retirement_history();


-- ============================================================
-- SECTION 15: FUNCTION AND TABLE PERMISSIONS
-- ============================================================

REVOKE ALL

ON TABLE public.opossum_core_identity_registry

FROM PUBLIC;


REVOKE ALL

ON FUNCTION public.guard_core_identity_registry_write()

FROM PUBLIC;


REVOKE ALL

ON FUNCTION public.guard_inventory_deleted_identity()

FROM PUBLIC;


REVOKE ALL

ON FUNCTION public.synchronize_core_identity_registry()

FROM PUBLIC;


REVOKE ALL

ON FUNCTION public.guard_core_identity_registry_truncate()

FROM PUBLIC;


REVOKE ALL

ON FUNCTION public.validate_core_identity_registry_state()

FROM PUBLIC;


REVOKE ALL

ON FUNCTION public.guard_core_identity_retirement_history()

FROM PUBLIC;


-- ============================================================
-- SECTION 16: FINAL MIGRATION ARCHITECTURE VALIDATION
-- ============================================================

DO $$
DECLARE

    v_core_count bigint;

    v_registry_count bigint;

    v_history_count bigint;

    v_retired_count bigint;

BEGIN

    SELECT count(*)

    INTO v_core_count

    FROM public.opossum_records;


    SELECT count(*)

    INTO v_registry_count

    FROM public.opossum_core_identity_registry

    WHERE identity_status = 'occupied';


    IF v_core_count IS DISTINCT FROM v_registry_count THEN

        RAISE EXCEPTION
            'Final occupied CORE identity count mismatch.';

    END IF;


    SELECT count(*)

    INTO v_history_count

    FROM public.inventory_lifecycle_operations

    WHERE operation_kind = 'delete'

      AND record_type IN (
          'item',
          'material_profile'
      );


    SELECT count(*)

    INTO v_retired_count

    FROM public.opossum_core_identity_registry

    WHERE identity_status = 'retired';


    IF v_history_count IS DISTINCT FROM v_retired_count THEN

        RAISE EXCEPTION
            'Final retired CORE identity count mismatch.';

    END IF;


    IF EXISTS (
        SELECT 1

        FROM public.opossum_records r

        LEFT JOIN public.opossum_core_identity_registry i

          ON i.record_id = r.id

        WHERE i.record_id IS NULL

           OR i.identity_status <> 'occupied'

           OR i.workspace_id IS DISTINCT FROM r.workspace_id

           OR i.module_key IS DISTINCT FROM r.module_key

           OR i.record_type IS DISTINCT FROM r.record_type
    ) THEN

        RAISE EXCEPTION
            'Final CORE identity relationship verification failed.';

    END IF;


    IF EXISTS (
        SELECT 1

        FROM public.opossum_core_identity_registry i

        WHERE i.identity_status = 'retired'

          AND NOT EXISTS (
              SELECT 1

              FROM public.inventory_lifecycle_operations h

              WHERE h.id = i.retirement_operation_id

                AND h.workspace_id = i.workspace_id

                AND h.record_id = i.record_id

                AND h.record_type = i.record_type

                AND h.operation_kind = 'delete'

                AND h.created_at = i.retired_at
          )
    ) THEN

        RAISE EXCEPTION
            'Final permanent CORE retirement history mismatch.';

    END IF;


    IF NOT EXISTS (
        SELECT 1

        FROM pg_trigger t

        WHERE t.tgrelid =
            'public.opossum_core_identity_registry'::regclass

          AND t.tgname =
            'core_identity_registry_final_integrity'

          AND t.tgdeferrable

          AND t.tginitdeferred

          AND t.tgenabled = 'O'
    ) THEN

        RAISE EXCEPTION
            'Deferred CORE registry integrity trigger missing.';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'Residual inventory lifecycle authorizations detected.';

    END IF;


    RAISE NOTICE
        'PASS: CORE record count: %.',
        v_core_count;


    RAISE NOTICE
        'PASS: Occupied registry identities: %.',
        v_registry_count;


    RAISE NOTICE
        'PASS: Retired registry identities: %.',
        v_retired_count;


    RAISE NOTICE
        'PASS: Existing Inventory lifecycle authorization preserved.';


    RAISE NOTICE
        'PASS: CORE registry relationship integrity verified.';


    RAISE NOTICE
        'PASS: Migration 026 CORE permanent identity registry completed.';

END;
$$;


-- ============================================================
-- END OF MIGRATION 026
-- OPOSSUM CORE
-- CORE Permanent Identity Registry
-- ============================================================