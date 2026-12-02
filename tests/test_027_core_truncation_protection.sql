-- ============================================================
-- OPOSSUM CORE
-- Migration 027 Truncation Protection Tests
-- ============================================================

DO $$
BEGIN
    IF current_database() <>
       'opossum_dev_migration_test' THEN
        RAISE EXCEPTION
            'Incorrect migration testing database.';
    END IF;

    IF (
        SELECT max(version)
        FROM public.schema_migrations
    ) IS DISTINCT FROM '027' THEN
        RAISE EXCEPTION
            'Migration 027 checkpoint required.';
    END IF;
END;
$$;

\echo PASS 01: Database and migration checkpoint verified.


-- ============================================================
-- READ COMMITTED
-- ============================================================

BEGIN ISOLATION LEVEL READ COMMITTED;

DO $$
BEGIN
    BEGIN
        TRUNCATE TABLE public.opossum_records CASCADE;

        RAISE EXCEPTION
            'READ COMMITTED truncation unexpectedly accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            IF SQLERRM IS DISTINCT FROM
                'CORE truncation is prohibited. Use controlled record lifecycle operations.'
            THEN
                RAISE;
            END IF;
    END;
END;
$$;

ROLLBACK;

\echo PASS 02: READ COMMITTED CORE truncation rejected.


-- ============================================================
-- REPEATABLE READ
-- ============================================================

BEGIN ISOLATION LEVEL REPEATABLE READ;

SELECT count(*)
FROM public.opossum_core_identity_registry;

DO $$
BEGIN
    BEGIN
        TRUNCATE TABLE public.opossum_records CASCADE;

        RAISE EXCEPTION
            'REPEATABLE READ truncation unexpectedly accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            IF SQLERRM IS DISTINCT FROM
                'CORE truncation is prohibited. Use controlled record lifecycle operations.'
            THEN
                RAISE;
            END IF;
    END;
END;
$$;

ROLLBACK;

\echo PASS 03: REPEATABLE READ CORE truncation rejected.


-- ============================================================
-- SERIALIZABLE
-- ============================================================

BEGIN ISOLATION LEVEL SERIALIZABLE;

SELECT count(*)
FROM public.opossum_core_identity_registry;

DO $$
BEGIN
    BEGIN
        TRUNCATE TABLE public.opossum_records CASCADE;

        RAISE EXCEPTION
            'SERIALIZABLE truncation unexpectedly accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            IF SQLERRM IS DISTINCT FROM
                'CORE truncation is prohibited. Use controlled record lifecycle operations.'
            THEN
                RAISE;
            END IF;
    END;
END;
$$;

ROLLBACK;

\echo PASS 04: SERIALIZABLE CORE truncation rejected.


-- ============================================================
-- REGISTRY TRUNCATION
-- ============================================================

BEGIN;

DO $$
BEGIN
    BEGIN
        TRUNCATE TABLE public.opossum_core_identity_registry;

        RAISE EXCEPTION
            'Registry truncation unexpectedly accepted.';

    EXCEPTION
        WHEN SQLSTATE '55000' THEN
            IF SQLERRM IS DISTINCT FROM
                'Inventory history is append-only: public.opossum_core_identity_registry'
            THEN
                RAISE;
            END IF;
    END;
END;
$$;

ROLLBACK;

\echo PASS 05: Identity registry truncation remains prohibited.


-- ============================================================
-- ORDINARY CORE RECORD OPERATIONS
-- ============================================================

BEGIN;

DO $$
DECLARE
    v_workspace uuid := gen_random_uuid();
    v_record uuid := gen_random_uuid();
BEGIN
    INSERT INTO public.workspaces (
        id,
        name,
        slug,
        status
    )
    VALUES (
        v_workspace,
        'Migration 027 Test Workspace',
        'migration027-' || v_workspace,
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
        v_record,
        v_workspace,
        'projects',
        'project',
        'active'
    );

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_core_identity_registry
        WHERE record_id = v_record
          AND identity_status = 'occupied'
    ) THEN
        RAISE EXCEPTION
            'Ordinary CORE registration failed.';
    END IF;

    RAISE NOTICE
        'PASS 06: Ordinary CORE creation remains functional.';

    DELETE FROM public.opossum_records
    WHERE id = v_record;

    IF EXISTS (
        SELECT 1
        FROM public.opossum_core_identity_registry
        WHERE record_id = v_record
    ) THEN
        RAISE EXCEPTION
            'Ordinary CORE identity release failed.';
    END IF;

    RAISE NOTICE
        'PASS 07: Existing non-inventory deletion semantics preserved.';
END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;

ROLLBACK;

\echo PASS 08: Deferred registry integrity validated.


-- ============================================================
-- GLOBAL REGISTRY INTEGRITY
-- ============================================================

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
            'CORE registry inconsistency detected.';
    END IF;

    RAISE NOTICE
        'PASS 09: Global CORE registry integrity preserved.';

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN
        RAISE EXCEPTION
            'Residual lifecycle authorizations detected.';
    END IF;

    RAISE NOTICE
        'PASS 10: Lifecycle authorization cleanup verified.';
END;
$$;

\echo TOTAL PASSED: 10
\echo PASS: Migration 027 validation suite completed.