-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- Migration 027
-- Unconditional CORE Truncation Protection
--
-- Objectives:
--   1. Eliminate snapshot-dependent CORE truncation checks.
--   2. Protect CORE identity registry consistency.
--   3. Preserve controlled record lifecycle operations.
--   4. Preserve all existing business records.
-- ============================================================

DO $$
BEGIN
    IF (
        SELECT max(version)
        FROM public.schema_migrations
    ) IS DISTINCT FROM '026' THEN
        RAISE EXCEPTION
            'Migration 026 checkpoint required.';
    END IF;

    IF to_regclass(
        'public.opossum_core_identity_registry'
    ) IS NULL THEN
        RAISE EXCEPTION
            'CORE identity registry is missing.';
    END IF;

    IF to_regprocedure(
        'public.guard_core_identity_registry_truncate()'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Existing CORE truncation guard is missing.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgrelid = 'public.opossum_records'::regclass
          AND tgname = 'core_identity_registry_truncate_guard'
          AND tgfoid =
              'public.guard_core_identity_registry_truncate()'::regprocedure
          AND tgenabled = 'O'
    ) THEN
        RAISE EXCEPTION
            'Existing CORE truncation trigger is missing.';
    END IF;

    RAISE NOTICE
        'PASS: Migration 027 prerequisites verified.';
END;
$$;


LOCK TABLE
    public.opossum_records,
    public.opossum_core_identity_registry
IN ACCESS EXCLUSIVE MODE;


CREATE OR REPLACE FUNCTION
    public.guard_core_identity_registry_truncate()

RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog

AS $function$
BEGIN
    IF TG_TABLE_SCHEMA <> 'public'
       OR TG_TABLE_NAME <> 'opossum_records'
       OR TG_OP <> 'TRUNCATE'
       OR TG_WHEN <> 'BEFORE'
       OR TG_LEVEL <> 'STATEMENT'
    THEN
        RAISE EXCEPTION
            'Unexpected CORE truncate guard invocation.'
            USING ERRCODE = '55000';
    END IF;

    -- CORE records must never be removed through TRUNCATE.
    -- This prohibition is independent of transaction snapshots,
    -- table occupancy, workspace, module or isolation level.

    RAISE EXCEPTION
        'CORE truncation is prohibited. Use controlled record lifecycle operations.'
        USING ERRCODE = '55000';
END;
$function$;


REVOKE ALL
ON FUNCTION public.guard_core_identity_registry_truncate()
FROM PUBLIC;


COMMENT ON FUNCTION
    public.guard_core_identity_registry_truncate()

IS
    'Unconditional CORE truncation prohibition independent of MVCC snapshots.';


DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.opossum_records r
        FULL JOIN public.opossum_core_identity_registry i
            ON i.record_id = r.id
        WHERE (
            r.id IS NOT NULL
            AND (
                i.record_id IS NULL
                OR i.identity_status <> 'occupied'
                OR i.workspace_id IS DISTINCT FROM r.workspace_id
                OR i.module_key IS DISTINCT FROM r.module_key
                OR i.record_type IS DISTINCT FROM r.record_type
            )
        )
        OR (
            r.id IS NULL
            AND i.identity_status = 'occupied'
        )
    ) THEN
        RAISE EXCEPTION
            'CORE identity integrity verification failed.';
    END IF;

    RAISE NOTICE
        'PASS: Existing CORE identity relationships preserved.';

    RAISE NOTICE
        'PASS: Unconditional CORE truncation protection established.';

    RAISE NOTICE
        'PASS: Migration 027 completed.';
END;
$$;

-- ============================================================
-- END OF MIGRATION 027
-- ============================================================