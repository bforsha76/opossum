-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- Migration 020 - Historical Reference Collision Rejection
--
-- ISOLATED MIGRATION TEST DATABASE ONLY
-- All changes must be rolled back.
-- ============================================================

\set ON_ERROR_STOP on
\set VERBOSITY verbose

BEGIN;

SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = '120s';


-- ============================================================
-- SECTION 01: DATABASE SAFETY
-- ============================================================

DO $$
BEGIN

    IF current_database() <> 'opossum_dev_migration_test'

       OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'

       OR inet_server_port() IS DISTINCT FROM 5432

    THEN

        RAISE EXCEPTION
            'DATABASE SAFETY CHECK FAILED.';

    END IF;


    IF NOT EXISTS (

        SELECT 1

        FROM public.schema_migrations

        WHERE version = '019'

    )

    OR EXISTS (

        SELECT 1

        FROM public.schema_migrations

        WHERE version = '020'

    )

    THEN

        RAISE EXCEPTION
            'Unexpected migration baseline.';

    END IF;


    IF to_regclass(
        'public.inventory_reference_sequences'
    ) IS NOT NULL

    OR to_regclass(
        'public.inventory_item_registrations'
    ) IS NOT NULL

    OR to_regclass(
        'public.inventory_registration_authorizations'
    ) IS NOT NULL

    THEN

        RAISE EXCEPTION
            'Unexpected Migration 020 architecture exists.';

    END IF;


    RAISE NOTICE
        'PASS: Isolated database and Migration 019 verified.';

END;
$$;


-- ============================================================
-- SECTION 02: LOCK HISTORICAL TABLES
-- ============================================================

LOCK TABLE

    public.inventory_items,

    public.inventory_stock_balances,

    public.inventory_stock_movements,

    public.inventory_stock_transfers,

    public.inventory_stock_reversals,

    public.inventory_request_registry,

    public.opossum_records,

    public.opossum_audit_log

IN SHARE ROW EXCLUSIVE MODE;


-- ============================================================
-- SECTION 03: CAPTURE ORIGINAL DATABASE BASELINE
-- ============================================================

SELECT

    (SELECT count(*)
     FROM public.inventory_items)
        AS original_items,

    (SELECT count(*)
     FROM public.opossum_records)
        AS original_records,

    (SELECT count(*)
     FROM public.inventory_stock_balances)
        AS original_balances,

    (SELECT count(*)
     FROM public.inventory_stock_movements)
        AS original_movements,

    (SELECT count(*)
     FROM public.inventory_stock_transfers)
        AS original_transfers,

    (SELECT count(*)
     FROM public.inventory_stock_reversals)
        AS original_reversals,

    (SELECT count(*)
     FROM public.inventory_request_registry)
        AS original_registry,

    (SELECT count(*)
     FROM public.opossum_audit_log)
        AS original_audits,

    (SELECT count(*)
     FROM public.workspaces)
        AS original_workspaces,

    (SELECT count(*)
     FROM public.users)
        AS original_users,

    (SELECT count(*)
     FROM public.user_sessions)
        AS original_sessions,

    (SELECT count(*)
     FROM public.inventory_workspace_initializations)
        AS original_initializations

\gset


\echo Original inventory items: :original_items
\echo Original central records: :original_records
\echo Original registry identities: :original_registry


-- ============================================================
-- SECTION 04: CAPTURE HISTORICAL CHECKSUMS
-- ============================================================

SELECT

    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(i)
                    ORDER BY i.record_id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_items i

    ) AS original_item_hash,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.id
                )::text,

                '[]'

            )

        )

        FROM public.opossum_records r

    ) AS original_record_hash,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(b)
                    ORDER BY b.id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_stock_balances b

    ) AS original_balance_hash,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(m)
                    ORDER BY m.id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_stock_movements m

    ) AS original_movement_hash,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(t)
                    ORDER BY t.id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_stock_transfers t

    ) AS original_transfer_hash,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_stock_reversals r

    ) AS original_reversal_hash,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.workspace_id, r.request_id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_request_registry r

    ) AS original_registry_hash,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(a)
                    ORDER BY a.id
                )::text,

                '[]'

            )

        )

        FROM public.opossum_audit_log a

    ) AS original_audit_hash,


    md5(

        pg_get_functiondef(

            'public.validate_inventory_registry_relationship()'
            ::regprocedure

        )

    ) AS original_validator_hash,


    (
        SELECT column_default

        FROM information_schema.columns

        WHERE table_schema = 'public'

          AND table_name = 'inventory_items'

          AND column_name = 'reference_number'

    ) AS original_reference_default

\gset


-- ============================================================
-- SECTION 05: VERIFY ORIGINAL REFERENCES ARE VALID
-- ============================================================

DO $$
BEGIN

    IF EXISTS (

        SELECT

            workspace_id,

            substring(reference_number FROM 5)::numeric

        FROM public.inventory_items

        GROUP BY

            workspace_id,

            substring(reference_number FROM 5)::numeric

        HAVING count(*) > 1

    ) THEN

        RAISE EXCEPTION
            'Original database already contains numerical reference collisions.';

    END IF;


    RAISE NOTICE
        'PASS: Original historical reference baseline is valid.';

END;
$$;


-- ============================================================
-- SECTION 06: CREATE FICTIONAL COLLISION FIXTURE
-- ============================================================

CREATE TEMP TABLE collision_qa (

    workspace_id uuid NOT NULL,

    owner_id uuid NOT NULL,

    session_id uuid NOT NULL,

    item_a uuid NOT NULL,

    item_b uuid NOT NULL

);


INSERT INTO collision_qa

VALUES (

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid()

);


DO $$
DECLARE

    f collision_qa%ROWTYPE;

    v_category uuid;

    v_unit uuid;

BEGIN

    SELECT *

    INTO f

    FROM collision_qa;


    INSERT INTO public.users (

        id,

        email,

        display_name

    )

    VALUES (

        f.owner_id,

        f.owner_id::text || '@example.invalid',

        'Inventory 020 Reference Collision QA'

    );


    INSERT INTO public.user_sessions (

        id,

        user_id,

        token_hash,

        expires_at

    )

    VALUES (

        f.session_id,

        f.owner_id,

        md5(f.session_id::text)

        || md5(f.session_id::text),

        clock_timestamp() + interval '2 hours'

    );


    INSERT INTO public.workspaces (

        id,

        name,

        slug

    )

    VALUES (

        f.workspace_id,

        'Inventory 020 Historical Collision QA',

        'inv020-collision-' || f.workspace_id::text

    );


    INSERT INTO public.workspace_members (

        workspace_id,

        user_id,

        role

    )

    VALUES (

        f.workspace_id,

        f.owner_id,

        'owner'

    );


    PERFORM public.initialize_inventory_workspace(

        f.workspace_id,

        f.owner_id,

        f.session_id

    );


    SELECT id

    INTO STRICT v_category

    FROM public.inventory_categories

    WHERE workspace_id = f.workspace_id

      AND name = 'Hardware';


    SELECT id

    INTO STRICT v_unit

    FROM public.inventory_units

    WHERE workspace_id = f.workspace_id

      AND code = 'each';


    -- Create two valid central identities.

    INSERT INTO public.opossum_records (

        id,

        workspace_id,

        module_key,

        record_type,

        created_by

    )

    VALUES

        (

            f.item_a,

            f.workspace_id,

            'inventory',

            'item',

            f.owner_id

        ),

        (

            f.item_b,

            f.workspace_id,

            'inventory',

            'item',

            f.owner_id

        );


    -- Migration 019 permits these distinct reference strings.
    -- Migration 020 must reject their numerical equivalence.

    INSERT INTO public.inventory_items (

        record_id,

        workspace_id,

        reference_number,

        name,

        sku,

        category_id,

        unit_id

    )

    VALUES

        (

            f.item_a,

            f.workspace_id,

            'INV-1',

            'Historical Collision Item A',

            'QA-COLLISION-A',

            v_category,

            v_unit

        ),

        (

            f.item_b,

            f.workspace_id,

            'INV-000001',

            'Historical Collision Item B',

            'QA-COLLISION-B',

            v_category,

            v_unit

        );


    RAISE NOTICE
        'PASS: Fictional historical collision fixture created.';

END;
$$;


-- ============================================================
-- SECTION 07: VERIFY EXACTLY ONE NUMERICAL COLLISION
-- ============================================================

DO $$
DECLARE

    f collision_qa%ROWTYPE;

    v_collision_count bigint;

    v_fixture_count bigint;

BEGIN

    SELECT *

    INTO f

    FROM collision_qa;


    SELECT count(*)

    INTO v_collision_count

    FROM (

        SELECT

            workspace_id,

            substring(reference_number FROM 5)::numeric

        FROM public.inventory_items

        GROUP BY

            workspace_id,

            substring(reference_number FROM 5)::numeric

        HAVING count(*) > 1

    ) AS collisions;


    IF v_collision_count IS DISTINCT FROM 1::bigint THEN

        RAISE EXCEPTION
            'Expected exactly one historical numerical collision.';

    END IF;


    SELECT count(*)

    INTO v_fixture_count

    FROM public.inventory_items

    WHERE workspace_id = f.workspace_id

      AND reference_number IN (

          'INV-1',

          'INV-000001'

      );


    IF v_fixture_count IS DISTINCT FROM 2::bigint THEN

        RAISE EXCEPTION
            'Historical collision fixture is incomplete.';

    END IF;


    RAISE NOTICE
        'PASS: Exactly one numerical reference collision established.';

END;
$$;


SELECT

    i.record_id,

    i.reference_number,

    substring(i.reference_number FROM 5)::numeric

        AS numerical_reference

FROM public.inventory_items i

JOIN collision_qa f

  ON f.workspace_id = i.workspace_id

ORDER BY i.reference_number;


-- ============================================================
-- SECTION 08: ATTEMPT MIGRATION INSTALLATION
-- ============================================================

SAVEPOINT before_migration_020;


\echo
\echo EXPECTED FAILURE: Historical numerical reference collision.
\echo Expected first SQLSTATE: 23505
\echo


\set ON_ERROR_STOP off

\ir ../database/migrations/020_inventory_item_registration.sql

\set migration_last_state :SQLSTATE

\set ON_ERROR_STOP on


ROLLBACK TO SAVEPOINT before_migration_020;


-- ============================================================
-- SECTION 09: VERIFY MIGRATION INSTALLATION FAILED
-- ============================================================

SELECT (

    :'migration_last_state' <> '00000'

) AS migration_failed

\gset


\if :migration_failed

    \echo PASS: Migration 020 execution failed as required.

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'Migration 020 unexpectedly accepted conflicting references.';

    END;
    $$;

\endif


-- ============================================================
-- SECTION 10: VERIFY NO PARTIAL INSTALLATION
-- ============================================================

DO $$
BEGIN

    IF to_regclass(
        'public.inventory_reference_sequences'
    ) IS NOT NULL

    OR to_regclass(
        'public.inventory_item_registrations'
    ) IS NOT NULL

    OR to_regclass(
        'public.inventory_registration_authorizations'
    ) IS NOT NULL

    OR to_regclass(
        'public.inventory_items_numeric_reference_unique'
    ) IS NOT NULL

    OR to_regprocedure(
        'public.register_inventory_item(uuid,uuid,uuid,uuid,jsonb)'
    ) IS NOT NULL

    OR to_regprocedure(
        'public.evaluate_inventory_formula(text,jsonb)'
    ) IS NOT NULL

    THEN

        RAISE EXCEPTION
            'Partial Migration 020 architecture remains.';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM public.schema_migrations

        WHERE version = '020'

    ) THEN

        RAISE EXCEPTION
            'Migration 020 was incorrectly marked installed.';

    END IF;


    RAISE NOTICE
        'PASS: No partial Migration 020 installation remains.';

END;
$$;


-- ============================================================
-- SECTION 11: VERIFY ORIGINAL ARCHITECTURE PRESERVED
-- ============================================================

SELECT (

    md5(

        pg_get_functiondef(

            'public.validate_inventory_registry_relationship()'
            ::regprocedure

        )

    ) = :'original_validator_hash'

    AND (

        SELECT column_default

        FROM information_schema.columns

        WHERE table_schema = 'public'

          AND table_name = 'inventory_items'

          AND column_name = 'reference_number'

    ) IS NOT DISTINCT FROM :'original_reference_default'

) AS original_architecture_preserved

\gset


\if :original_architecture_preserved

    \echo PASS: Original registry validator preserved.
    \echo PASS: Original reference default preserved.

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'Original database architecture was modified.';

    END;
    $$;

\endif


-- ============================================================
-- SECTION 12: VERIFY CONFLICTING RECORDS WERE NOT MODIFIED
-- ============================================================

DO $$
DECLARE

    f collision_qa%ROWTYPE;

BEGIN

    SELECT *

    INTO f

    FROM collision_qa;


    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_items

        WHERE record_id = f.item_a

          AND workspace_id = f.workspace_id

          AND reference_number = 'INV-1'

          AND sku = 'QA-COLLISION-A'

    ) THEN

        RAISE EXCEPTION
            'Historical collision item A was modified.';

    END IF;


    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_items

        WHERE record_id = f.item_b

          AND workspace_id = f.workspace_id

          AND reference_number = 'INV-000001'

          AND sku = 'QA-COLLISION-B'

    ) THEN

        RAISE EXCEPTION
            'Historical collision item B was modified.';

    END IF;


    RAISE NOTICE
        'PASS: Both conflicting historical items preserved.';

    RAISE NOTICE
        'PASS: No automatic historical renumbering occurred.';

END;
$$;


-- ============================================================
-- SECTION 13: REMOVE ALL FICTIONAL QA DATA
-- ============================================================

ROLLBACK;


-- ============================================================
-- SECTION 14: VERIFY ORIGINAL DATABASE COUNTS
-- ============================================================

SELECT (

    (SELECT count(*)
     FROM public.inventory_items)
        = :original_items

    AND

    (SELECT count(*)
     FROM public.opossum_records)
        = :original_records

    AND

    (SELECT count(*)
     FROM public.inventory_stock_balances)
        = :original_balances

    AND

    (SELECT count(*)
     FROM public.inventory_stock_movements)
        = :original_movements

    AND

    (SELECT count(*)
     FROM public.inventory_stock_transfers)
        = :original_transfers

    AND

    (SELECT count(*)
     FROM public.inventory_stock_reversals)
        = :original_reversals

    AND

    (SELECT count(*)
     FROM public.inventory_request_registry)
        = :original_registry

    AND

    (SELECT count(*)
     FROM public.opossum_audit_log)
        = :original_audits

    AND

    (SELECT count(*)
     FROM public.workspaces)
        = :original_workspaces

    AND

    (SELECT count(*)
     FROM public.users)
        = :original_users

    AND

    (SELECT count(*)
     FROM public.user_sessions)
        = :original_sessions

    AND

    (SELECT count(*)
     FROM public.inventory_workspace_initializations)
        = :original_initializations

) AS original_counts_restored

\gset


\if :original_counts_restored

    \echo PASS: Original database counts restored.

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'Original database counts were not restored.';

    END;
    $$;

\endif


-- ============================================================
-- SECTION 15: VERIFY HISTORICAL CHECKSUMS
-- ============================================================

SELECT

    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(i)
                    ORDER BY i.record_id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_items i

    ) = :'original_item_hash'

        AS items_preserved,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.id
                )::text,

                '[]'

            )

        )

        FROM public.opossum_records r

    ) = :'original_record_hash'

        AS records_preserved,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(b)
                    ORDER BY b.id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_stock_balances b

    ) = :'original_balance_hash'

        AS balances_preserved,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(m)
                    ORDER BY m.id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_stock_movements m

    ) = :'original_movement_hash'

        AS movements_preserved,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(t)
                    ORDER BY t.id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_stock_transfers t

    ) = :'original_transfer_hash'

        AS transfers_preserved,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_stock_reversals r

    ) = :'original_reversal_hash'

        AS reversals_preserved,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.workspace_id, r.request_id
                )::text,

                '[]'

            )

        )

        FROM public.inventory_request_registry r

    ) = :'original_registry_hash'

        AS registry_preserved,


    (
        SELECT md5(

            coalesce(

                jsonb_agg(
                    to_jsonb(a)
                    ORDER BY a.id
                )::text,

                '[]'

            )

        )

        FROM public.opossum_audit_log a

    ) = :'original_audit_hash'

        AS audits_preserved

\gset


\if :items_preserved
    \echo PASS: Historical Inventory item checksum preserved.
\else
    \quit 1
\endif


\if :records_preserved
    \echo PASS: Historical central record checksum preserved.
\else
    \quit 1
\endif


\if :balances_preserved
    \echo PASS: Historical stock balance checksum preserved.
\else
    \quit 1
\endif


\if :movements_preserved
    \echo PASS: Historical movement checksum preserved.
\else
    \quit 1
\endif


\if :transfers_preserved
    \echo PASS: Historical transfer checksum preserved.
\else
    \quit 1
\endif


\if :reversals_preserved
    \echo PASS: Historical reversal checksum preserved.
\else
    \quit 1
\endif


\if :registry_preserved
    \echo PASS: Historical request registry checksum preserved.
\else
    \quit 1
\endif


\if :audits_preserved
    \echo PASS: Historical audit checksum preserved.
\else
    \quit 1
\endif


-- ============================================================
-- SECTION 16: FINAL DATABASE VERIFICATION
-- ============================================================

DO $$
BEGIN

    IF EXISTS (

        SELECT 1

        FROM public.schema_migrations

        WHERE version = '020'

    )

    OR to_regclass(

        'public.inventory_item_registrations'

    ) IS NOT NULL

    OR to_regclass(

        'public.inventory_reference_sequences'

    ) IS NOT NULL

    OR to_regclass(

        'public.inventory_registration_authorizations'

    ) IS NOT NULL

    THEN

        RAISE EXCEPTION
            'Unexpected Migration 020 architecture remains.';

    END IF;


    IF EXISTS (

        SELECT

            workspace_id,

            substring(reference_number FROM 5)::numeric

        FROM public.inventory_items

        GROUP BY

            workspace_id,

            substring(reference_number FROM 5)::numeric

        HAVING count(*) > 1

    ) THEN

        RAISE EXCEPTION
            'Fictional historical collision was not removed.';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM public.inventory_post_authorizations

    )

    OR EXISTS (

        SELECT 1

        FROM public.inventory_operation_authorizations

    )

    OR EXISTS (

        SELECT 1

        FROM public.inventory_initialization_authorizations

    ) THEN

        RAISE EXCEPTION
            'Residual transaction authorizations detected.';

    END IF;


    RAISE NOTICE
        'PASS: Fictional historical collision removed.';

    RAISE NOTICE
        'PASS: Original authorization tables are empty.';

    RAISE NOTICE
        'PASS: Original Migration 019 architecture restored.';

END;
$$;


\echo
\echo ==========================================
\echo MIGRATION 020 HISTORICAL COLLISION RESULTS
\echo ==========================================
\echo PASS: Historical numerical collision established.
\echo PASS: Migration installation rejected.
\echo PASS: No partial installation remains.
\echo PASS: Historical references were not renumbered.
\echo PASS: Original database counts restored.
\echo PASS: Historical checksums preserved.
\echo PASS: Fictional QA data removed.
\echo ==========================================
\echo SUCCESS: Migration 020 historical collision test completed.


-- ============================================================
-- END HISTORICAL REFERENCE COLLISION TEST
-- ============================================================