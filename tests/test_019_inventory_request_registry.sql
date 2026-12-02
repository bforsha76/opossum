-- ============================================================
-- OPOSSUM CORE
-- Migration 019: Shared Inventory Request Registry
-- Functional Regression Test Suite
--
-- Isolated local migration test database only.
-- All schema changes and fictional records are rolled back.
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
            'SAFETY CHECK FAILED: Isolated test database required.';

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
        'PASS: Isolated database and Migration 018 baseline verified.';

END;
$$;


-- ============================================================
-- SECTION 2: PRESERVE ORIGINAL DATABASE BASELINE
-- ============================================================

CREATE TEMP TABLE qa_019_baseline AS
SELECT

    (SELECT count(*) FROM public.workspaces)
        AS workspaces,

    (SELECT count(*) FROM public.users)
        AS users,

    (SELECT count(*) FROM public.user_sessions)
        AS sessions,

    (SELECT count(*) FROM public.workspace_members)
        AS members,

    (SELECT count(*) FROM public.opossum_records)
        AS records,

    (SELECT count(*) FROM public.inventory_items)
        AS items,

    (SELECT count(*) FROM public.inventory_categories)
        AS categories,

    (SELECT count(*) FROM public.inventory_units)
        AS units,

    (SELECT count(*) FROM public.inventory_warehouses)
        AS warehouses,

    (SELECT count(*) FROM public.inventory_locations)
        AS locations,

    (SELECT count(*) FROM public.inventory_stock_balances)
        AS balances,

    (SELECT count(*) FROM public.inventory_stock_movements)
        AS movements,

    (SELECT count(*) FROM public.inventory_stock_transfers)
        AS transfers,

    (SELECT count(*) FROM public.inventory_stock_reversals)
        AS reversals,

    (SELECT count(*) FROM public.opossum_audit_log)
        AS audits,

    (SELECT count(*) FROM public.schema_migrations)
        AS migrations,

    md5(
        pg_get_functiondef(
            'public.guard_inventory_request_identity()'::regprocedure
        )
    ) AS original_guard_hash;


CREATE TEMP TABLE qa_019_original_movements AS
SELECT *
FROM public.inventory_stock_movements;


CREATE TEMP TABLE qa_019_original_transfers AS
SELECT *
FROM public.inventory_stock_transfers;


CREATE TEMP TABLE qa_019_original_reversals AS
SELECT *
FROM public.inventory_stock_reversals;


CREATE TEMP TABLE qa_019_original_balances AS
SELECT *
FROM public.inventory_stock_balances;


-- ============================================================
-- SECTION 3: SHARED ASSERTION HELPERS
-- ============================================================

CREATE FUNCTION pg_temp.assert_true(
    p_condition boolean,
    p_label text
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN

    IF p_condition IS DISTINCT FROM true THEN

        RAISE EXCEPTION
            'FAIL: %',
            p_label;

    END IF;

    RAISE NOTICE
        'PASS: %',
        p_label;

END;
$$;


CREATE FUNCTION pg_temp.expect_rejection(
    p_label text,
    p_expected_state text,
    p_statement text
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN

    BEGIN

        EXECUTE p_statement;

    EXCEPTION WHEN OTHERS THEN

        IF SQLSTATE <> p_expected_state THEN

            RAISE EXCEPTION
                'FAIL: % | Expected %, received %: %',
                p_label,
                p_expected_state,
                SQLSTATE,
                SQLERRM;

        END IF;

        RAISE NOTICE
            'PASS: % [%]',
            p_label,
            p_expected_state;

        RETURN;

    END;

    RAISE EXCEPTION
        'FAIL: % unexpectedly succeeded.',
        p_label;

END;
$$;


-- ============================================================
-- SECTION 4: TEMPORARILY INSTALL MIGRATION 019
-- ============================================================

\ir ../database/migrations/019_inventory_request_registry.sql


-- ============================================================
-- SECTION 5: HISTORICAL BACKFILL VERIFICATION
-- ============================================================

DO $$
DECLARE

    v_expected bigint;
    v_actual bigint;

BEGIN

    SELECT
        movements + transfers + reversals
    INTO v_expected
    FROM pg_temp.qa_019_baseline;


    SELECT count(*)
    INTO v_actual
    FROM public.inventory_request_registry;


    PERFORM pg_temp.assert_true(
        v_actual = v_expected,
        'Historical request registry count reconciled'
    );


    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1

            FROM pg_temp.qa_019_original_movements m

            LEFT JOIN public.inventory_request_registry r
              ON r.workspace_id = m.workspace_id
             AND r.request_id = m.request_id

            WHERE r.request_id IS NULL
               OR r.operation_type
                    IS DISTINCT FROM 'stock_movement'
               OR r.operation_id
                    IS DISTINCT FROM m.id
               OR r.created_at
                    IS DISTINCT FROM m.created_at
        ),
        'Historical movement identities preserved'
    );


    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1

            FROM pg_temp.qa_019_original_transfers t

            LEFT JOIN public.inventory_request_registry r
              ON r.workspace_id = t.workspace_id
             AND r.request_id = t.request_id

            WHERE r.request_id IS NULL
               OR r.operation_type
                    IS DISTINCT FROM 'stock_transfer'
               OR r.operation_id
                    IS DISTINCT FROM t.id
               OR r.created_at
                    IS DISTINCT FROM t.created_at
        ),
        'Historical transfer identities preserved'
    );


    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1

            FROM pg_temp.qa_019_original_reversals s

            LEFT JOIN public.inventory_request_registry r
              ON r.workspace_id = s.workspace_id
             AND r.request_id = s.request_id

            WHERE r.request_id IS NULL
               OR r.operation_type
                    IS DISTINCT FROM 'stock_reversal'
               OR r.operation_id
                    IS DISTINCT FROM s.id
               OR r.created_at
                    IS DISTINCT FROM s.created_at
        ),
        'Historical reversal identities preserved'
    );


    PERFORM pg_temp.assert_true(
        NOT EXISTS (

            (
                SELECT *
                FROM pg_temp.qa_019_original_movements

                EXCEPT

                SELECT *
                FROM public.inventory_stock_movements
            )

            UNION ALL

            (
                SELECT *
                FROM public.inventory_stock_movements

                EXCEPT

                SELECT *
                FROM pg_temp.qa_019_original_movements
            )

        ),
        'Historical movement records unchanged'
    );


    PERFORM pg_temp.assert_true(
        NOT EXISTS (

            (
                SELECT *
                FROM pg_temp.qa_019_original_transfers

                EXCEPT

                SELECT *
                FROM public.inventory_stock_transfers
            )

            UNION ALL

            (
                SELECT *
                FROM public.inventory_stock_transfers

                EXCEPT

                SELECT *
                FROM pg_temp.qa_019_original_transfers
            )

        ),
        'Historical transfer records unchanged'
    );


    PERFORM pg_temp.assert_true(
        NOT EXISTS (

            (
                SELECT *
                FROM pg_temp.qa_019_original_reversals

                EXCEPT

                SELECT *
                FROM public.inventory_stock_reversals
            )

            UNION ALL

            (
                SELECT *
                FROM public.inventory_stock_reversals

                EXCEPT

                SELECT *
                FROM pg_temp.qa_019_original_reversals
            )

        ),
        'Historical reversal records unchanged'
    );


    PERFORM pg_temp.assert_true(
        NOT EXISTS (

            (
                SELECT *
                FROM pg_temp.qa_019_original_balances

                EXCEPT

                SELECT *
                FROM public.inventory_stock_balances
            )

            UNION ALL

            (
                SELECT *
                FROM public.inventory_stock_balances

                EXCEPT

                SELECT *
                FROM pg_temp.qa_019_original_balances
            )

        ),
        'Historical stock balances unchanged'
    );


    RAISE NOTICE
        'Historical request identities verified: %',
        v_actual;

END;
$$;


-- ============================================================
-- SECTION 6: FICTIONAL TEST FIXTURES
-- ============================================================

CREATE TEMP TABLE qa_019_fixtures (
    fixture_key text PRIMARY KEY,
    fixture_id uuid NOT NULL DEFAULT gen_random_uuid()
);


INSERT INTO qa_019_fixtures (fixture_key)
VALUES

    ('workspace_a'),
    ('workspace_b'),

    ('owner'),

    ('owner_session'),

    ('item_a'),
    ('item_b'),

    ('destination_a'),
    ('destination_b'),

    ('receipt_request'),
    ('transfer_request'),
    ('reversal_request'),
    ('consumption_request'),
    ('movement_reversal_request'),

    ('failure_request'),
    ('immediate_request'),

    ('invalid_registry_request'),
    ('invalid_registry_operation');


CREATE FUNCTION pg_temp.qa_id(
    p_key text
)
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT fixture_id
    FROM pg_temp.qa_019_fixtures
    WHERE fixture_key = p_key;
$$;


INSERT INTO public.workspaces (
    id,
    name,
    slug
)
SELECT

    fixture_id,

    'Inventory 019 QA ' || fixture_key,

    'inv019-qa-' || fixture_id::text

FROM pg_temp.qa_019_fixtures

WHERE fixture_key IN (
    'workspace_a',
    'workspace_b'
);


INSERT INTO public.users (
    id,
    email,
    display_name
)
VALUES (

    pg_temp.qa_id('owner'),

    pg_temp.qa_id('owner')::text || '@example.invalid',

    'Inventory 019 QA Owner'

);


INSERT INTO public.workspace_members (
    workspace_id,
    user_id,
    role
)
SELECT

    fixture_id,

    pg_temp.qa_id('owner'),

    'owner'

FROM pg_temp.qa_019_fixtures

WHERE fixture_key IN (
    'workspace_a',
    'workspace_b'
);


INSERT INTO public.user_sessions (
    id,
    user_id,
    token_hash,
    expires_at
)
VALUES (

    pg_temp.qa_id('owner_session'),

    pg_temp.qa_id('owner'),

    md5(pg_temp.qa_id('owner_session')::text)
    ||
    md5(pg_temp.qa_id('owner_session')::text),

    clock_timestamp() + interval '1 hour'

);


-- Initialize each fictional Inventory workspace
-- through the controlled Migration 018 operation.

SELECT public.initialize_inventory_workspace(
    pg_temp.qa_id('workspace_a'),
    pg_temp.qa_id('owner'),
    pg_temp.qa_id('owner_session')
);


SELECT public.initialize_inventory_workspace(
    pg_temp.qa_id('workspace_b'),
    pg_temp.qa_id('owner'),
    pg_temp.qa_id('owner_session')
);


-- Establish independent destination locations.

INSERT INTO public.inventory_locations (
    id,
    workspace_id,
    warehouse_id,
    code,
    name
)
SELECT

    pg_temp.qa_id('destination_a'),

    workspace_id,

    id,

    'SECONDARY',

    'Secondary Storage'

FROM public.inventory_warehouses

WHERE workspace_id = pg_temp.qa_id('workspace_a')
  AND code = 'MAIN';


INSERT INTO public.inventory_locations (
    id,
    workspace_id,
    warehouse_id,
    code,
    name
)
SELECT

    pg_temp.qa_id('destination_b'),

    workspace_id,

    id,

    'SECONDARY',

    'Secondary Storage'

FROM public.inventory_warehouses

WHERE workspace_id = pg_temp.qa_id('workspace_b')
  AND code = 'MAIN';


-- Establish central Inventory record identities.

INSERT INTO public.opossum_records (
    id,
    workspace_id,
    module_key,
    record_type,
    created_by
)
VALUES

(
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('workspace_a'),
    'inventory',
    'item',
    pg_temp.qa_id('owner')
),

(
    pg_temp.qa_id('item_b'),
    pg_temp.qa_id('workspace_b'),
    'inventory',
    'item',
    pg_temp.qa_id('owner')
);


-- Establish fictional Inventory item master records.

INSERT INTO public.inventory_items (
    record_id,
    workspace_id,
    reference_number,
    name,
    sku,
    category_id,
    unit_id,
    unit_cost
)
SELECT

    pg_temp.qa_id('item_a'),

    c.workspace_id,

    'INV-000001',

    'QA Registry Item A',

    'QA-019-A',

    c.id,

    u.id,

    2.50

FROM public.inventory_categories c

JOIN public.inventory_units u
  ON u.workspace_id = c.workspace_id

WHERE c.workspace_id = pg_temp.qa_id('workspace_a')
  AND c.name = 'Hardware'
  AND u.code = 'each';


INSERT INTO public.inventory_items (
    record_id,
    workspace_id,
    reference_number,
    name,
    sku,
    category_id,
    unit_id,
    unit_cost
)
SELECT

    pg_temp.qa_id('item_b'),

    c.workspace_id,

    'INV-000001',

    'QA Registry Item B',

    'QA-019-B',

    c.id,

    u.id,

    2.50

FROM public.inventory_categories c

JOIN public.inventory_units u
  ON u.workspace_id = c.workspace_id

WHERE c.workspace_id = pg_temp.qa_id('workspace_b')
  AND c.name = 'Hardware'
  AND u.code = 'each';


-- ============================================================
-- SECTION 7: SHARED TRANSACTION HELPERS
-- ============================================================

CREATE FUNCTION pg_temp.qa_location(
    p_workspace text
)
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT id
    FROM public.inventory_locations
    WHERE workspace_id = pg_temp.qa_id(p_workspace)
      AND code = 'GENERAL';
$$;


CREATE TEMP TABLE qa_019_results (
    result_key text PRIMARY KEY,
    result_data jsonb NOT NULL
);


CREATE FUNCTION pg_temp.qa_result(
    p_key text
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    SELECT result_data
    FROM pg_temp.qa_019_results
    WHERE result_key = p_key;
$$;


CREATE FUNCTION pg_temp.qa_post(
    p_workspace text,
    p_item text,
    p_request text,
    p_kind text,
    p_quantity numeric
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT public.post_inventory_stock(

        pg_temp.qa_id(p_workspace),

        pg_temp.qa_id('owner'),

        pg_temp.qa_id('owner_session'),

        pg_temp.qa_id(p_request),

        pg_temp.qa_id(p_item),

        pg_temp.qa_location(p_workspace),

        NULL::uuid,

        p_kind,

        p_quantity,

        'Migration 019 regression'

    );
$$;


CREATE FUNCTION pg_temp.qa_transfer(
    p_request text
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT public.transfer_inventory_stock(

        pg_temp.qa_id('workspace_a'),

        pg_temp.qa_id('owner'),

        pg_temp.qa_id('owner_session'),

        pg_temp.qa_id(p_request),

        pg_temp.qa_id('item_a'),

        pg_temp.qa_location('workspace_a'),

        pg_temp.qa_id('destination_a'),

        NULL::uuid,

        25::numeric,

        'Migration 019 transfer regression'

    );
$$;


CREATE FUNCTION pg_temp.qa_reverse_transfer(
    p_request text
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT public.reverse_inventory_stock(

        pg_temp.qa_id('workspace_a'),

        pg_temp.qa_id('owner'),

        pg_temp.qa_id('owner_session'),

        pg_temp.qa_id(p_request),

        NULL::uuid,

        (
            pg_temp.qa_result('transfer')
            ->>'transferId'
        )::uuid,

        'Migration 019 transfer reversal regression'

    );
$$;


CREATE FUNCTION pg_temp.qa_reverse_movement(
    p_request text
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT public.reverse_inventory_stock(

        pg_temp.qa_id('workspace_a'),

        pg_temp.qa_id('owner'),

        pg_temp.qa_id('owner_session'),

        pg_temp.qa_id(p_request),

        (
            pg_temp.qa_result('consumption')
            ->>'movementId'
        )::uuid,

        NULL::uuid,

        'Migration 019 movement reversal regression'

    );
$$;


CREATE FUNCTION pg_temp.qa_registry_count(
    p_workspace text
)
RETURNS bigint
LANGUAGE sql
AS $$
    SELECT count(*)
    FROM public.inventory_request_registry
    WHERE workspace_id = pg_temp.qa_id(p_workspace);
$$;


CREATE FUNCTION pg_temp.qa_snapshot(
    p_workspace text
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT jsonb_build_object(

        'registry', (
            SELECT jsonb_agg(
                to_jsonb(r)
                ORDER BY r.request_id
            )
            FROM public.inventory_request_registry r
            WHERE r.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'balances', (
            SELECT jsonb_agg(
                to_jsonb(b)
                ORDER BY b.id
            )
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'movements', (
            SELECT jsonb_agg(
                to_jsonb(m)
                ORDER BY m.id
            )
            FROM public.inventory_stock_movements m
            WHERE m.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'transfers', (
            SELECT jsonb_agg(
                to_jsonb(t)
                ORDER BY t.id
            )
            FROM public.inventory_stock_transfers t
            WHERE t.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'reversals', (
            SELECT jsonb_agg(
                to_jsonb(s)
                ORDER BY s.id
            )
            FROM public.inventory_stock_reversals s
            WHERE s.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'audits', (
            SELECT jsonb_agg(
                to_jsonb(a)
                ORDER BY a.id
            )
            FROM public.opossum_audit_log a
            WHERE a.workspace_id =
                pg_temp.qa_id(p_workspace)
        )

    );
$$;


-- ============================================================
-- SECTION 8: STOCK MOVEMENT REGISTRATION
-- ============================================================

INSERT INTO qa_019_results
VALUES (
    'receipt',
    pg_temp.qa_post(
        'workspace_a',
        'item_a',
        'receipt_request',
        'received',
        100
    )
);


SELECT pg_temp.assert_true(

    pg_temp.qa_registry_count('workspace_a') = 1,

    'Receipt creates exactly one registry identity'

);


SELECT pg_temp.assert_true(

    EXISTS (
        SELECT 1
        FROM public.inventory_request_registry
        WHERE workspace_id = pg_temp.qa_id('workspace_a')
          AND request_id = pg_temp.qa_id('receipt_request')
          AND operation_type = 'stock_movement'
          AND operation_id = (
              pg_temp.qa_result('receipt')
              ->>'movementId'
          )::uuid
    ),

    'Receipt request references exact stock movement'

);


-- ============================================================
-- SECTION 9: IDENTICAL MOVEMENT REQUEST REPLAY
-- ============================================================

DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

    v_replay jsonb;

BEGIN

    v_replay := pg_temp.qa_post(
        'workspace_a',
        'item_a',
        'receipt_request',
        'received',
        100
    );


    PERFORM pg_temp.assert_true(

        (v_replay->>'replayed')::boolean = true,

        'Identical stock request correctly replayed'

    );


    PERFORM pg_temp.assert_true(

        v_replay->>'movementId' =
        pg_temp.qa_result('receipt')->>'movementId',

        'Replay returns original stock movement identity'

    );


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Stock replay creates no duplicate registry entries'

    );

END;
$$;


SELECT pg_temp.expect_rejection(

    'Conflicting stock request payload rejected',

    '23505',

    'SELECT pg_temp.qa_post(
        ''workspace_a'',
        ''item_a'',
        ''receipt_request'',
        ''received'',
        101
    )'

);


-- ============================================================
-- SECTION 10: TRANSFER REQUEST REGISTRATION
-- ============================================================

INSERT INTO qa_019_results
VALUES (
    'transfer',
    pg_temp.qa_transfer('transfer_request')
);


SELECT pg_temp.assert_true(

    pg_temp.qa_registry_count('workspace_a') = 4,

    'Transfer registers parent and two movement identities'

);


SELECT pg_temp.assert_true(

    EXISTS (
        SELECT 1
        FROM public.inventory_request_registry
        WHERE workspace_id = pg_temp.qa_id('workspace_a')
          AND request_id = pg_temp.qa_id('transfer_request')
          AND operation_type = 'stock_transfer'
          AND operation_id = (
              pg_temp.qa_result('transfer')
              ->>'transferId'
          )::uuid
    ),

    'Transfer registry references exact parent transaction'

);


SELECT pg_temp.assert_true(

    (
        SELECT count(*)
        FROM public.inventory_request_registry
        WHERE workspace_id = pg_temp.qa_id('workspace_a')
          AND operation_type = 'stock_movement'
          AND operation_id IN (

              (
                  pg_temp.qa_result('transfer')
                  ->>'outgoingMovementId'
              )::uuid,

              (
                  pg_temp.qa_result('transfer')
                  ->>'incomingMovementId'
              )::uuid

          )
    ) = 2,

    'Transfer movement identities registered independently'

);


-- ============================================================
-- SECTION 11: TRANSFER REQUEST REPLAY
-- ============================================================

DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

    v_replay jsonb;

BEGIN

    v_replay :=
        pg_temp.qa_transfer('transfer_request');


    PERFORM pg_temp.assert_true(

        (v_replay->>'replayed')::boolean = true,

        'Identical transfer request replayed'

    );


    PERFORM pg_temp.assert_true(

        v_replay->>'transferId' =
        pg_temp.qa_result('transfer')->>'transferId',

        'Transfer replay returns original identity'

    );


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Transfer replay creates no additional records'

    );

END;
$$;


-- ============================================================
-- SECTION 12: TRANSFER REVERSAL REGISTRATION
-- ============================================================

INSERT INTO qa_019_results
VALUES (
    'transfer_reversal',
    pg_temp.qa_reverse_transfer('reversal_request')
);


SELECT pg_temp.assert_true(

    pg_temp.qa_registry_count('workspace_a') = 7,

    'Transfer reversal registers parent and corrective movements'

);


SELECT pg_temp.assert_true(

    EXISTS (
        SELECT 1
        FROM public.inventory_request_registry
        WHERE workspace_id = pg_temp.qa_id('workspace_a')
          AND request_id = pg_temp.qa_id('reversal_request')
          AND operation_type = 'stock_reversal'
          AND operation_id = (
              pg_temp.qa_result('transfer_reversal')
              ->>'reversalId'
          )::uuid
    ),

    'Transfer reversal registry references exact reversal'

);


DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

    v_replay jsonb;

BEGIN

    v_replay :=
        pg_temp.qa_reverse_transfer('reversal_request');


    PERFORM pg_temp.assert_true(

        (v_replay->>'replayed')::boolean = true,

        'Identical reversal request replayed'

    );


    PERFORM pg_temp.assert_true(

        v_replay->>'reversalId' =
        pg_temp.qa_result('transfer_reversal')->>'reversalId',

        'Reversal replay returns original identity'

    );


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Reversal replay creates no additional records'

    );

END;
$$;


-- ============================================================
-- SECTION 13: ORDINARY MOVEMENT REVERSAL
-- ============================================================

INSERT INTO qa_019_results
VALUES (
    'consumption',
    pg_temp.qa_post(
        'workspace_a',
        'item_a',
        'consumption_request',
        'consumed',
        10
    )
);


INSERT INTO qa_019_results
VALUES (
    'movement_reversal',
    pg_temp.qa_reverse_movement(
        'movement_reversal_request'
    )
);


SELECT pg_temp.assert_true(

    pg_temp.qa_registry_count('workspace_a') = 10,

    'Ordinary movement reversal registers parent and correction'

);


SELECT pg_temp.assert_true(

    (
        SELECT sum(quantity)
        FROM public.inventory_stock_balances
        WHERE workspace_id =
            pg_temp.qa_id('workspace_a')
          AND item_id = pg_temp.qa_id('item_a')
    ) = 100,

    'Stock quantity reconciles following both reversals'

);


-- ============================================================
-- SECTION 14: CROSS-OPERATION REQUEST COLLISIONS
-- ============================================================

DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

BEGIN

    PERFORM pg_temp.expect_rejection(

        'Movement request cannot become transfer request',

        '23505',

        'SELECT pg_temp.qa_transfer(
            ''receipt_request''
        )'

    );


    PERFORM pg_temp.expect_rejection(

        'Transfer request cannot become movement request',

        '23505',

        'SELECT pg_temp.qa_post(
            ''workspace_a'',
            ''item_a'',
            ''transfer_request'',
            ''received'',
            5
        )'

    );


    PERFORM pg_temp.expect_rejection(

        'Reversal request cannot become movement request',

        '23505',

        'SELECT pg_temp.qa_post(
            ''workspace_a'',
            ''item_a'',
            ''reversal_request'',
            ''received'',
            5
        )'

    );


    PERFORM pg_temp.expect_rejection(

        'Reversal request cannot become transfer request',

        '23505',

        'SELECT pg_temp.qa_transfer(
            ''reversal_request''
        )'

    );


    PERFORM pg_temp.expect_rejection(

        'Transfer request cannot become reversal request',

        '23505',

        'SELECT pg_temp.qa_reverse_movement(
            ''transfer_request''
        )'

    );


    PERFORM pg_temp.expect_rejection(

        'Movement request cannot become reversal request',

        '23505',

        'SELECT pg_temp.qa_reverse_movement(
            ''receipt_request''
        )'

    );


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Cross-operation collisions preserve all transaction records'

    );

END;
$$;


-- ============================================================
-- SECTION 15: CROSS-WORKSPACE REQUEST IDENTITY
-- ============================================================

INSERT INTO qa_019_results
VALUES (
    'workspace_b_receipt',
    pg_temp.qa_post(
        'workspace_b',
        'item_b',
        'receipt_request',
        'received',
        50
    )
);


SELECT pg_temp.assert_true(

    (
        SELECT count(*)
        FROM public.inventory_request_registry
        WHERE request_id =
            pg_temp.qa_id('receipt_request')
          AND workspace_id IN (
              pg_temp.qa_id('workspace_a'),
              pg_temp.qa_id('workspace_b')
          )
    ) = 2,

    'Identical request ID permitted in independent workspaces'

);


SELECT pg_temp.assert_true(

    pg_temp.qa_registry_count('workspace_a') = 10

    AND

    pg_temp.qa_registry_count('workspace_b') = 1,

    'Independent workspace registry counts verified'

);


-- ============================================================
-- SECTION 16: DIRECT REGISTRY MUTATION PROTECTION
-- ============================================================
-- Execute pending relationship validations before
-- testing registry truncation protection.

SET CONSTRAINTS
    public.inventory_request_registry_relationship_constraint
IMMEDIATE;

SET CONSTRAINTS
    public.inventory_request_registry_relationship_constraint
DEFERRED;
DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

BEGIN

    PERFORM pg_temp.expect_rejection(

        'Direct registry insertion rejected',

        '55000',

        'INSERT INTO public.inventory_request_registry(
            workspace_id,
            request_id,
            operation_type,
            operation_id,
            created_at
         )
         VALUES(
            pg_temp.qa_id(''workspace_a''),
            gen_random_uuid(),
            ''stock_movement'',
            gen_random_uuid(),
            clock_timestamp()
         )'

    );


    PERFORM pg_temp.expect_rejection(

        'Registry update rejected',

        '55000',

        'UPDATE public.inventory_request_registry
         SET created_at = clock_timestamp()
         WHERE workspace_id =
             pg_temp.qa_id(''workspace_a'')'

    );


    PERFORM pg_temp.expect_rejection(

        'Registry deletion rejected',

        '55000',

        'DELETE FROM public.inventory_request_registry
         WHERE workspace_id =
             pg_temp.qa_id(''workspace_a'')'

    );


    PERFORM pg_temp.expect_rejection(

        'Registry truncation rejected by dependency protection',

        '0A000',

        'TRUNCATE public.inventory_request_registry'

    );


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Rejected registry mutations preserve history'

    );

END;
$$;


-- ============================================================
-- SECTION 17: FORCE DEFERRED CONSTRAINT VALIDATION
-- ============================================================

-- Because the regression transaction will eventually be
-- rolled back, explicitly execute queued deferred checks.

SET CONSTRAINTS
    public.inventory_request_registry_relationship_constraint
IMMEDIATE;


SELECT pg_temp.assert_true(

    true,

    'All legitimate deferred registry relationships validated'

);


SET CONSTRAINTS
    public.inventory_request_registry_relationship_constraint
DEFERRED;


-- ============================================================
-- SECTION 18: ORPHANED REGISTRY PROTECTION
-- ============================================================

-- This fictional QA trigger intentionally attempts to insert
-- a registry entry without its corresponding transaction.
--
-- Nested trigger depth permits the insertion attempt, but
-- the deferred relationship constraint must reject it.

CREATE TEMP TABLE qa_019_registry_probe (
    workspace_id uuid NOT NULL,
    request_id uuid NOT NULL,
    operation_type text NOT NULL,
    operation_id uuid NOT NULL,
    created_at timestamptz NOT NULL
);


CREATE FUNCTION pg_temp.qa_insert_registry_probe()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN

    INSERT INTO public.inventory_request_registry (

        workspace_id,

        request_id,

        operation_type,

        operation_id,

        created_at

    )
    VALUES (

        NEW.workspace_id,

        NEW.request_id,

        NEW.operation_type,

        NEW.operation_id,

        NEW.created_at

    );

    RETURN NEW;

END;
$$;


CREATE TRIGGER qa_019_registry_probe_insert
AFTER INSERT
ON pg_temp.qa_019_registry_probe
FOR EACH ROW
EXECUTE FUNCTION pg_temp.qa_insert_registry_probe();


DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

BEGIN

    BEGIN

        INSERT INTO pg_temp.qa_019_registry_probe
        VALUES (

            pg_temp.qa_id('workspace_a'),

            pg_temp.qa_id('invalid_registry_request'),

            'stock_movement',

            pg_temp.qa_id('invalid_registry_operation'),

            clock_timestamp()

        );


        SET CONSTRAINTS
            public.inventory_request_registry_relationship_constraint
        IMMEDIATE;


        RAISE EXCEPTION
            'FAIL: Orphaned registry entry unexpectedly accepted.';

    EXCEPTION WHEN foreign_key_violation THEN

        RAISE NOTICE
            'PASS: Deferred constraint rejected orphaned registry identity [23503]';

    END;


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Orphaned registry attempt completely rolled back'

    );

END;
$$;


-- ============================================================
-- SECTION 19: INCORRECT OPERATION ASSOCIATION
-- ============================================================

DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

    v_existing_movement uuid :=
        (
            pg_temp.qa_result('receipt')
            ->>'movementId'
        )::uuid;

    v_created_at timestamptz;

BEGIN

    SELECT created_at
    INTO v_created_at
    FROM public.inventory_stock_movements
    WHERE id = v_existing_movement;


    BEGIN

        INSERT INTO pg_temp.qa_019_registry_probe
        VALUES (

            pg_temp.qa_id('workspace_a'),

            gen_random_uuid(),

            'stock_transfer',

            v_existing_movement,

            v_created_at

        );


        SET CONSTRAINTS
            public.inventory_request_registry_relationship_constraint
        IMMEDIATE;


        RAISE EXCEPTION
            'FAIL: Incorrect operation classification accepted.';

    EXCEPTION WHEN foreign_key_violation THEN

        RAISE NOTICE
            'PASS: Incorrect operation classification rejected [23503]';

    END;


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Incorrect operation association leaves history unchanged'

    );

END;
$$;


-- ============================================================
-- SECTION 20: IMMEDIATE CONSTRAINT TIMING
-- ============================================================

-- The current implementation registers the request before
-- inserting its corresponding transaction record.
--
-- Immediate timing is therefore expected to reject a new
-- posting. The operation must roll back without side effects.

DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

BEGIN

    BEGIN

        SET CONSTRAINTS
            public.inventory_request_registry_relationship_constraint
        IMMEDIATE;


        PERFORM pg_temp.qa_post(

            'workspace_a',

            'item_a',

            'immediate_request',

            'received',

            5

        );


        RAISE EXCEPTION
            'FAIL: Immediate constraint behavior differed from expected design.';

    EXCEPTION WHEN foreign_key_violation THEN

        RAISE NOTICE
            'PASS: Immediate constraint timing rejected incomplete relationship';

    END;


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Immediate constraint rejection leaves no partial transaction'

    );

END;
$$;


SET CONSTRAINTS
    public.inventory_request_registry_relationship_constraint
DEFERRED;


-- ============================================================
-- SECTION 21: FORCED STOCK AUDIT FAILURE
-- ============================================================

CREATE FUNCTION public.inventory_019_qa_fail_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN

    IF NEW.workspace_id =
        pg_temp.qa_id('workspace_a')

       AND NEW.module_key = 'inventory'
    THEN

        RAISE EXCEPTION
            'QA forced Inventory audit failure'
            USING ERRCODE = 'P0001';

    END IF;

    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_019_qa_fail_audit
BEFORE INSERT
ON public.opossum_audit_log
FOR EACH ROW
EXECUTE FUNCTION public.inventory_019_qa_fail_audit();


DO $$
DECLARE

    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

BEGIN

    PERFORM pg_temp.expect_rejection(

        'Forced Inventory audit failure',

        'P0001',

        'SELECT pg_temp.qa_post(
            ''workspace_a'',
            ''item_a'',
            ''failure_request'',
            ''received'',
            10
        )'

    );


    PERFORM pg_temp.assert_true(

        pg_temp.qa_snapshot('workspace_a') = v_before,

        'Audit failure rolls back stock and registry records'

    );


    PERFORM pg_temp.assert_true(

        NOT EXISTS (
            SELECT 1
            FROM public.inventory_request_registry
            WHERE workspace_id =
                pg_temp.qa_id('workspace_a')
              AND request_id =
                pg_temp.qa_id('failure_request')
        ),

        'Failed stock request leaves no orphaned registry identity'

    );

END;
$$;


DROP TRIGGER inventory_019_qa_fail_audit
ON public.opossum_audit_log;


DROP FUNCTION public.inventory_019_qa_fail_audit();


-- Retry the exact request following the induced failure.

INSERT INTO qa_019_results
VALUES (
    'failure_recovery',
    pg_temp.qa_post(
        'workspace_a',
        'item_a',
        'failure_request',
        'received',
        10
    )
);


SELECT pg_temp.assert_true(

    (
        pg_temp.qa_result('failure_recovery')
        ->>'replayed'
    )::boolean = false,

    'Failed request can be successfully retried'

);


SELECT pg_temp.assert_true(

    pg_temp.qa_registry_count('workspace_a') = 11,

    'Successful retry creates one registry identity'

);


-- ============================================================
-- SECTION 22: FINAL REGISTRY RELATIONSHIP VALIDATION
-- ============================================================

SET CONSTRAINTS ALL IMMEDIATE;


DO $$
DECLARE

    v_original_count bigint;

    v_registry_count bigint;

    v_transaction_count bigint;

    v_discrepancies bigint;

BEGIN

    SELECT movements + transfers + reversals
    INTO v_original_count
    FROM pg_temp.qa_019_baseline;


    SELECT count(*)
    INTO v_registry_count
    FROM public.inventory_request_registry;


    SELECT

        (SELECT count(*)
         FROM public.inventory_stock_movements)

        +

        (SELECT count(*)
         FROM public.inventory_stock_transfers)

        +

        (SELECT count(*)
         FROM public.inventory_stock_reversals)

    INTO v_transaction_count;


    PERFORM pg_temp.assert_true(

        v_registry_count = v_original_count + 12,

        'Historical and newly registered identities reconcile'

    );


    PERFORM pg_temp.assert_true(

        v_registry_count = v_transaction_count,

        'Global registry count equals total transaction count'

    );


    SELECT count(*)
    INTO v_discrepancies

    FROM (

        SELECT

            workspace_id,

            request_id,

            'stock_movement'::text AS operation_type,

            id AS operation_id,

            created_at

        FROM public.inventory_stock_movements

        UNION ALL

        SELECT

            workspace_id,

            request_id,

            'stock_transfer'::text,

            id,

            created_at

        FROM public.inventory_stock_transfers

        UNION ALL

        SELECT

            workspace_id,

            request_id,

            'stock_reversal'::text,

            id,

            created_at

        FROM public.inventory_stock_reversals

    ) t

    FULL OUTER JOIN public.inventory_request_registry r

      ON r.workspace_id = t.workspace_id
     AND r.request_id = t.request_id

    WHERE r.request_id IS NULL

       OR t.request_id IS NULL

       OR r.operation_type
           IS DISTINCT FROM t.operation_type

       OR r.operation_id
           IS DISTINCT FROM t.operation_id

       OR r.created_at
           IS DISTINCT FROM t.created_at;


    PERFORM pg_temp.assert_true(

        v_discrepancies = 0,

        'Global registry relationship reconciliation passed'

    );


    PERFORM pg_temp.assert_true(

        (
            SELECT sum(quantity)
            FROM public.inventory_stock_balances
            WHERE workspace_id =
                pg_temp.qa_id('workspace_a')
              AND item_id = pg_temp.qa_id('item_a')
        ) = 110,

        'Workspace A final stock quantity reconciled'

    );


    PERFORM pg_temp.assert_true(

        (
            SELECT sum(quantity)
            FROM public.inventory_stock_balances
            WHERE workspace_id =
                pg_temp.qa_id('workspace_b')
              AND item_id = pg_temp.qa_id('item_b')
        ) = 50,

        'Workspace B final stock quantity reconciled'

    );


    PERFORM pg_temp.assert_true(

        NOT EXISTS (
            SELECT 1
            FROM public.inventory_post_authorizations
        )

        AND NOT EXISTS (
            SELECT 1
            FROM public.inventory_operation_authorizations
        )

        AND NOT EXISTS (
            SELECT 1
            FROM public.inventory_initialization_authorizations
        ),

        'All transaction authorization tables are empty'

    );


    RAISE NOTICE
        '==========================================';

    RAISE NOTICE
        'MIGRATION 019 REGRESSION RESULTS';

    RAISE NOTICE
        '==========================================';

    RAISE NOTICE
        'Historical request identities: %',
        v_original_count;

    RAISE NOTICE
        'New request identities: 12';

    RAISE NOTICE
        'Total registry identities: %',
        v_registry_count;

    RAISE NOTICE
        'Total transaction records: %',
        v_transaction_count;

    RAISE NOTICE
        'Registry relationship discrepancies: %',
        v_discrepancies;

    RAISE NOTICE
        'Workspace A final stock: 110';

    RAISE NOTICE
        'Workspace B final stock: 50';

    RAISE NOTICE
        'Residual transaction authorizations: 0';

    RAISE NOTICE
        '==========================================';

END;
$$;


-- ============================================================
-- SECTION 23: PRESERVE BASELINE BEFORE ROLLBACK
-- ============================================================

SELECT

    workspaces AS baseline_workspaces,

    users AS baseline_users,

    sessions AS baseline_sessions,

    members AS baseline_members,

    records AS baseline_records,

    items AS baseline_items,

    categories AS baseline_categories,

    units AS baseline_units,

    warehouses AS baseline_warehouses,

    locations AS baseline_locations,

    balances AS baseline_balances,

    movements AS baseline_movements,

    transfers AS baseline_transfers,

    reversals AS baseline_reversals,

    audits AS baseline_audits,

    migrations AS baseline_migrations,

    original_guard_hash AS baseline_guard_hash

FROM pg_temp.qa_019_baseline

\gset


-- ============================================================
-- SECTION 24: ROLLBACK
-- ============================================================

ROLLBACK;


-- ============================================================
-- SECTION 25: ORIGINAL DATABASE VERIFICATION
-- ============================================================

SELECT (

    current_database() =
        'opossum_dev_migration_test'

    AND to_regclass(
        'public.inventory_request_registry'
    ) IS NULL

    AND to_regprocedure(
        'public.guard_inventory_registry_insert()'
    ) IS NULL

    AND to_regprocedure(
        'public.validate_inventory_registry_relationship()'
    ) IS NULL

    AND to_regprocedure(
        'public.inventory_019_qa_fail_audit()'
    ) IS NULL

    AND md5(
        pg_get_functiondef(
            'public.guard_inventory_request_identity()'::regprocedure
        )
    ) = :'baseline_guard_hash'

    AND (
        SELECT count(*) FROM public.workspaces
    ) = :baseline_workspaces

    AND (
        SELECT count(*) FROM public.users
    ) = :baseline_users

    AND (
        SELECT count(*) FROM public.user_sessions
    ) = :baseline_sessions

    AND (
        SELECT count(*) FROM public.workspace_members
    ) = :baseline_members

    AND (
        SELECT count(*) FROM public.opossum_records
    ) = :baseline_records

    AND (
        SELECT count(*) FROM public.inventory_items
    ) = :baseline_items

    AND (
        SELECT count(*) FROM public.inventory_categories
    ) = :baseline_categories

    AND (
        SELECT count(*) FROM public.inventory_units
    ) = :baseline_units

    AND (
        SELECT count(*) FROM public.inventory_warehouses
    ) = :baseline_warehouses

    AND (
        SELECT count(*) FROM public.inventory_locations
    ) = :baseline_locations

    AND (
        SELECT count(*) FROM public.inventory_stock_balances
    ) = :baseline_balances

    AND (
        SELECT count(*) FROM public.inventory_stock_movements
    ) = :baseline_movements

    AND (
        SELECT count(*) FROM public.inventory_stock_transfers
    ) = :baseline_transfers

    AND (
        SELECT count(*) FROM public.inventory_stock_reversals
    ) = :baseline_reversals

    AND (
        SELECT count(*) FROM public.opossum_audit_log
    ) = :baseline_audits

    AND (
        SELECT count(*) FROM public.schema_migrations
    ) = :baseline_migrations

    AND NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '019'
    )

) AS baseline_restored

\gset


\if :baseline_restored

    \echo PASS: Original database baseline restored.
    \echo PASS: Original request identity guard restored.
    \echo PASS: Migration 019 and QA fixtures rolled back.
    \echo SUCCESS: Migration 019 regression tests completed.

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'FAIL: Original database baseline not restored.';

    END;
    $$;

\endif