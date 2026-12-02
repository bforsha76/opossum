-- ============================================================
-- OPOSSUM CORE
-- Migration 019: Historical Request Collision Rejection
--
-- Isolated migration test database only.
-- All temporary modifications must be rolled back.
-- ============================================================

\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = '120s';


-- ============================================================
-- SECTION 1: DATABASE SAFETY VERIFICATION
-- ============================================================

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test'
       OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'
       OR inet_server_port() IS DISTINCT FROM 5432
    THEN

        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Isolated database required.';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '018'
    )
    OR EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '019'
    )
    THEN

        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Incorrect migration baseline.';

    END IF;

    IF to_regclass(
        'public.inventory_request_registry'
    ) IS NOT NULL
    THEN

        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Request registry already exists.';

    END IF;

    RAISE NOTICE
        'PASS: Isolated database and Migration 018 verified.';

END;
$$;


-- ============================================================
-- SECTION 2: LOCK HISTORICAL TRANSACTION TABLES
-- ============================================================

LOCK TABLE
    public.inventory_stock_movements,
    public.inventory_stock_transfers,
    public.inventory_stock_reversals
IN SHARE ROW EXCLUSIVE MODE;


-- ============================================================
-- SECTION 3: PRESERVE ORIGINAL DATABASE BASELINE
-- ============================================================

SELECT

    (
        SELECT count(*)
        FROM public.inventory_stock_movements
    ) AS baseline_movements,

    (
        SELECT count(*)
        FROM public.inventory_stock_transfers
    ) AS baseline_transfers,

    (
        SELECT count(*)
        FROM public.inventory_stock_reversals
    ) AS baseline_reversals,

    (
        SELECT count(*)
        FROM public.inventory_stock_balances
    ) AS baseline_balances,

    (
        SELECT count(*)
        FROM public.opossum_audit_log
    ) AS baseline_audits,

    (
        SELECT count(*)
        FROM public.schema_migrations
    ) AS baseline_migrations,

    md5(
        pg_get_functiondef(
            'public.guard_inventory_request_identity()'
                ::regprocedure
        )
    ) AS baseline_guard_hash,

    (
        SELECT md5(
            coalesce(
                string_agg(
                    to_jsonb(m)::text,
                    ''
                    ORDER BY m.id
                ),
                ''
            )
        )
        FROM public.inventory_stock_movements m
    ) AS baseline_movement_hash,

    (
        SELECT md5(
            coalesce(
                string_agg(
                    to_jsonb(t)::text,
                    ''
                    ORDER BY t.id
                ),
                ''
            )
        )
        FROM public.inventory_stock_transfers t
    ) AS baseline_transfer_hash,

    (
        SELECT md5(
            coalesce(
                string_agg(
                    to_jsonb(r)::text,
                    ''
                    ORDER BY r.id
                ),
                ''
            )
        )
        FROM public.inventory_stock_reversals r
    ) AS baseline_reversal_hash

\gset


-- ============================================================
-- SECTION 4: SELECT HISTORICAL COLLISION FIXTURE
-- ============================================================

CREATE TEMP TABLE qa_019_collision_fixture AS

SELECT

    t.workspace_id,

    t.id AS transfer_id,

    t.request_id AS original_transfer_request,

    m.id AS movement_id,

    m.request_id AS conflicting_request

FROM public.inventory_stock_transfers t

JOIN public.inventory_stock_movements m
  ON m.workspace_id = t.workspace_id

WHERE m.request_id <> t.request_id

  AND NOT EXISTS (
      SELECT 1
      FROM public.inventory_stock_transfers other
      WHERE other.workspace_id = t.workspace_id
        AND other.request_id = m.request_id
  )

ORDER BY t.id, m.id

LIMIT 1;


DO $$
BEGIN

    IF (
        SELECT count(*)
        FROM pg_temp.qa_019_collision_fixture
    ) <> 1
    THEN

        RAISE EXCEPTION
            'FAIL: No suitable historical collision fixture found.';

    END IF;

    RAISE NOTICE
        'PASS: Suitable historical collision fixture identified.';

END;
$$;


-- ============================================================
-- SECTION 5: INTRODUCE CONTROLLED HISTORICAL COLLISION
-- ============================================================

-- Deliberately bypass the immutable-history trigger inside
-- this isolated, rollback-only QA transaction.
--
-- Never perform this operation against production or the
-- primary development database.

ALTER TABLE public.inventory_stock_transfers
DISABLE TRIGGER inventory_transfers_immutable;


UPDATE public.inventory_stock_transfers t

SET request_id = f.conflicting_request

FROM pg_temp.qa_019_collision_fixture f

WHERE t.workspace_id = f.workspace_id
  AND t.id = f.transfer_id;


ALTER TABLE public.inventory_stock_transfers
ENABLE TRIGGER inventory_transfers_immutable;


-- ============================================================
-- SECTION 6: VERIFY THE COLLISION EXISTS
-- ============================================================

DO $$
DECLARE

    v_collisions bigint;

BEGIN

    SELECT count(*)
    INTO v_collisions

    FROM (

        SELECT workspace_id, request_id

        FROM (

            SELECT workspace_id, request_id
            FROM public.inventory_stock_movements

            UNION ALL

            SELECT workspace_id, request_id
            FROM public.inventory_stock_transfers

            UNION ALL

            SELECT workspace_id, request_id
            FROM public.inventory_stock_reversals

        ) identities

        GROUP BY workspace_id, request_id

        HAVING count(*) > 1

    ) collisions;


    IF v_collisions <> 1 THEN

        RAISE EXCEPTION
            'FAIL: Expected exactly one historical collision, found %.',
            v_collisions;

    END IF;

    RAISE NOTICE
        'PASS: Exactly one historical request collision established.';

END;
$$;


-- ============================================================
-- SECTION 7: ATTEMPT MIGRATION 019
-- ============================================================

-- Disable automatic termination temporarily because this
-- migration execution is deliberately expected to fail.

SAVEPOINT qa_019_migration_attempt;

\set ON_ERROR_STOP off

\ir ../database/migrations/019_inventory_request_registry.sql

\set migration_attempt_state :SQLSTATE

\set ON_ERROR_STOP on


-- Restore the transaction to the state immediately before
-- the attempted migration.

ROLLBACK TO SAVEPOINT qa_019_migration_attempt;


-- ============================================================
-- SECTION 8: VERIFY MIGRATION REJECTION
-- ============================================================

SELECT (

    :'migration_attempt_state' <> '00000'

    AND to_regclass(
        'public.inventory_request_registry'
    ) IS NULL

    AND to_regprocedure(
        'public.guard_inventory_registry_insert()'
    ) IS NULL

    AND to_regprocedure(
        'public.validate_inventory_registry_relationship()'
    ) IS NULL

    AND md5(
        pg_get_functiondef(
            'public.guard_inventory_request_identity()'
                ::regprocedure
        )
    ) = :'baseline_guard_hash'

) AS migration_rejected

\gset


\if :migration_rejected

    \echo PASS: Migration 019 rejected the invalid historical data.
    \echo PASS: No partial request registry installation remains.
    \echo PASS: Original request identity guard preserved.

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'FAIL: Historical collision rejection verification failed.';

    END;
    $$;

\endif


-- ============================================================
-- SECTION 9: FINAL ROLLBACK
-- ============================================================

ROLLBACK;


-- ============================================================
-- SECTION 10: VERIFY EXACT HISTORICAL RESTORATION
-- ============================================================

SELECT (

    current_database() =
        'opossum_dev_migration_test'

    AND to_regclass(
        'public.inventory_request_registry'
    ) IS NULL

    AND (
        SELECT count(*)
        FROM public.inventory_stock_movements
    ) = :baseline_movements

    AND (
        SELECT count(*)
        FROM public.inventory_stock_transfers
    ) = :baseline_transfers

    AND (
        SELECT count(*)
        FROM public.inventory_stock_reversals
    ) = :baseline_reversals

    AND (
        SELECT count(*)
        FROM public.inventory_stock_balances
    ) = :baseline_balances

    AND (
        SELECT count(*)
        FROM public.opossum_audit_log
    ) = :baseline_audits

    AND (
        SELECT count(*)
        FROM public.schema_migrations
    ) = :baseline_migrations

    AND md5(
        pg_get_functiondef(
            'public.guard_inventory_request_identity()'
                ::regprocedure
        )
    ) = :'baseline_guard_hash'

    AND (
        SELECT md5(
            coalesce(
                string_agg(
                    to_jsonb(m)::text,
                    ''
                    ORDER BY m.id
                ),
                ''
            )
        )
        FROM public.inventory_stock_movements m
    ) = :'baseline_movement_hash'

    AND (
        SELECT md5(
            coalesce(
                string_agg(
                    to_jsonb(t)::text,
                    ''
                    ORDER BY t.id
                ),
                ''
            )
        )
        FROM public.inventory_stock_transfers t
    ) = :'baseline_transfer_hash'

    AND (
        SELECT md5(
            coalesce(
                string_agg(
                    to_jsonb(r)::text,
                    ''
                    ORDER BY r.id
                ),
                ''
            )
        )
        FROM public.inventory_stock_reversals r
    ) = :'baseline_reversal_hash'

    AND EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgrelid =
            'public.inventory_stock_transfers'::regclass
          AND tgname =
            'inventory_transfers_immutable'
          AND tgenabled = 'O'
    )

    AND NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '019'
    )

) AS baseline_restored

\gset


\if :baseline_restored

    \echo PASS: Original historical movement records restored.
    \echo PASS: Original historical transfer records restored.
    \echo PASS: Original historical reversal records restored.
    \echo PASS: Original immutable-history protection verified.
    \echo PASS: Original database baseline restored.
    \echo SUCCESS: Migration 019 historical collision test completed.

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'FAIL: Original historical database baseline not restored.';

    END;
    $$;

\endif