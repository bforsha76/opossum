-- OPOSSUM CORE
-- Migration 017: Inventory Transfers and Reversals
-- Rollback-only functional regression tests.
-- Requires Migration 016 installed and Migration 017 unapplied.
-- Existing committed inventory history must remain unchanged.

\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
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
            'SAFETY CHECK FAILED: Isolated local test database required.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '016'
    )
    OR EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '017'
    )
    THEN
        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Incorrect migration baseline.';
    END IF;

    IF to_regclass('public.inventory_stock_transfers') IS NOT NULL
       OR to_regclass('public.inventory_stock_reversals') IS NOT NULL
       OR to_regclass('public.inventory_operation_authorizations') IS NOT NULL
    THEN
        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Migration 017 objects already exist.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_post_authorizations
    ) THEN
        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Residual stock authorizations detected.';
    END IF;

    RAISE NOTICE
        'PASS: Isolated database and migration baseline verified.';

END;
$$;

-- ============================================================
-- SECTION 2: PRESERVE EXISTING DATABASE BASELINE
-- ============================================================

CREATE TEMP TABLE qa_017_baseline AS
SELECT
    (SELECT count(*) FROM public.workspaces)
        AS workspace_count,

    (SELECT count(*) FROM public.users)
        AS user_count,

    (SELECT count(*) FROM public.opossum_records)
        AS record_count,

    (SELECT count(*) FROM public.inventory_stock_balances)
        AS balance_count,

    (SELECT count(*) FROM public.inventory_stock_movements)
        AS movement_count,

    (SELECT count(*) FROM public.opossum_audit_log)
        AS audit_count,

    (SELECT count(*) FROM public.schema_migrations)
        AS migration_count;

-- Temporarily install Migration 017 within this transaction.

\ir ../database/migrations/017_inventory_transfers_and_reversals.sql

-- ============================================================
-- SECTION 3: SHARED NEGATIVE TEST ASSERTION
-- ============================================================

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
                'FAIL: % | Expected SQLSTATE %, received %: %',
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
-- SECTION 4: REGRESSION TEST FIXTURE INITIALIZATION
-- ============================================================

CREATE TEMP TABLE qa_017_fixtures (
    fixture_key text PRIMARY KEY,
    fixture_id uuid NOT NULL DEFAULT gen_random_uuid()
);

INSERT INTO qa_017_fixtures (fixture_key)
VALUES
    ('workspace'),
    ('foreign_workspace'),
    ('owner'),
    ('member'),
    ('viewer'),
    ('outsider'),
    ('owner_session'),
    ('member_session'),
    ('viewer_session'),
    ('outsider_session'),
    ('category'),
    ('unit'),
    ('warehouse_a'),
    ('warehouse_b'),
    ('foreign_warehouse'),
    ('location_a'),
    ('location_b'),
    ('location_c'),
    ('foreign_location'),
    ('item_a'),
    ('item_b'),
    ('item_c'),
    ('lot_a'),
    ('lot_b');

CREATE FUNCTION pg_temp.qa_id(p_key text)
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT fixture_id
    FROM pg_temp.qa_017_fixtures
    WHERE fixture_key = p_key;
$$;

-- Create isolated workspaces.

INSERT INTO public.workspaces (
    id,
    name,
    slug
)
VALUES
    (
        pg_temp.qa_id('workspace'),
        'Inventory 017 QA',
        'inv017-qa-' || pg_temp.qa_id('workspace')::text
    ),
    (
        pg_temp.qa_id('foreign_workspace'),
        'Inventory 017 Foreign QA',
        'inv017-qa-' || pg_temp.qa_id('foreign_workspace')::text
    );

-- Create fictional users.

INSERT INTO public.users (
    id,
    email,
    display_name
)
SELECT
    fixture_id,
    fixture_id::text || '@example.invalid',
    'Inventory QA ' || fixture_key
FROM pg_temp.qa_017_fixtures
WHERE fixture_key IN (
    'owner',
    'member',
    'viewer',
    'outsider'
);

-- Establish workspace roles.

INSERT INTO public.workspace_members (
    workspace_id,
    user_id,
    role
)
VALUES
    (
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('owner'),
        'owner'
    ),
    (
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('member'),
        'member'
    ),
    (
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('viewer'),
        'viewer'
    ),
    (
        pg_temp.qa_id('foreign_workspace'),
        pg_temp.qa_id('outsider'),
        'owner'
    );

-- Establish temporary authenticated sessions.

INSERT INTO public.user_sessions (
    id,
    user_id,
    token_hash,
    expires_at
)
SELECT
    fixture_id,
    pg_temp.qa_id(
        replace(fixture_key, '_session', '')
    ),
    md5(fixture_id::text) || md5(fixture_id::text),
    clock_timestamp() + interval '1 hour'
FROM pg_temp.qa_017_fixtures
WHERE fixture_key IN (
    'owner_session',
    'member_session',
    'viewer_session',
    'outsider_session'
);

-- Create Inventory configuration.

INSERT INTO public.inventory_categories (
    id,
    workspace_id,
    name
)
VALUES (
    pg_temp.qa_id('category'),
    pg_temp.qa_id('workspace'),
    'QA Hardwood'
);

INSERT INTO public.inventory_units (
    id,
    workspace_id,
    code,
    name
)
VALUES (
    pg_temp.qa_id('unit'),
    pg_temp.qa_id('workspace'),
    'board ft',
    'Board Feet'
);

-- Create warehouses.

INSERT INTO public.inventory_warehouses (
    id,
    workspace_id,
    code,
    name
)
VALUES
    (
        pg_temp.qa_id('warehouse_a'),
        pg_temp.qa_id('workspace'),
        'QA-A',
        'Primary Warehouse'
    ),
    (
        pg_temp.qa_id('warehouse_b'),
        pg_temp.qa_id('workspace'),
        'QA-B',
        'Secondary Warehouse'
    ),
    (
        pg_temp.qa_id('foreign_warehouse'),
        pg_temp.qa_id('foreign_workspace'),
        'QA-F',
        'Foreign Warehouse'
    );

-- Create storage locations.

INSERT INTO public.inventory_locations (
    id,
    workspace_id,
    warehouse_id,
    code,
    name
)
VALUES
    (
        pg_temp.qa_id('location_a'),
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('warehouse_a'),
        'A',
        'Primary Rack'
    ),
    (
        pg_temp.qa_id('location_b'),
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('warehouse_a'),
        'B',
        'Secondary Rack'
    ),
    (
        pg_temp.qa_id('location_c'),
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('warehouse_b'),
        'C',
        'Remote Rack'
    ),
    (
        pg_temp.qa_id('foreign_location'),
        pg_temp.qa_id('foreign_workspace'),
        pg_temp.qa_id('foreign_warehouse'),
        'F',
        'Foreign Rack'
    );

-- Create central record identities.

INSERT INTO public.opossum_records (
    id,
    workspace_id,
    module_key,
    record_type,
    created_by
)
SELECT
    fixture_id,
    pg_temp.qa_id('workspace'),
    'inventory',
    'item',
    pg_temp.qa_id('owner')
FROM pg_temp.qa_017_fixtures
WHERE fixture_key IN (
    'item_a',
    'item_b',
    'item_c'
);

-- Create Inventory item records.

INSERT INTO public.inventory_items (
    record_id,
    workspace_id,
    name,
    sku,
    category_id,
    unit_id,
    unit_cost
)
SELECT
    fixture_id,
    pg_temp.qa_id('workspace'),
    'QA Hardwood ' || fixture_key,
    'QA-' || fixture_key,
    pg_temp.qa_id('category'),
    pg_temp.qa_id('unit'),
    4.125678
FROM pg_temp.qa_017_fixtures
WHERE fixture_key IN (
    'item_a',
    'item_b',
    'item_c'
);

-- Create separate material lots.

INSERT INTO public.inventory_lots (
    id,
    workspace_id,
    item_id,
    lot_code
)
VALUES
    (
        pg_temp.qa_id('lot_a'),
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('item_a'),
        'QA-LOT-A'
    ),
    (
        pg_temp.qa_id('lot_b'),
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('item_b'),
        'QA-LOT-B'
    );

DO $$
BEGIN
    RAISE NOTICE
        'PASS: Isolated Inventory 017 fixtures initialized.';
END;
$$;
-- ============================================================
-- SECTION 5: SHARED TEST HELPERS
-- ============================================================

CREATE TEMP TABLE qa_017_results (
    result_key text PRIMARY KEY,
    result_data jsonb NOT NULL
);


CREATE FUNCTION pg_temp.assert_balance(
    p_label text,
    p_item_id uuid,
    p_location_id uuid,
    p_lot_id uuid,
    p_expected_quantity numeric
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_quantity numeric;
    v_count integer;
BEGIN

    SELECT count(*), sum(b.quantity)
    INTO v_count, v_quantity
    FROM public.inventory_stock_balances b
    WHERE b.workspace_id = pg_temp.qa_id('workspace')
      AND b.item_id = p_item_id
      AND b.location_id = p_location_id
      AND b.lot_id IS NOT DISTINCT FROM p_lot_id;

    IF v_count <> 1
       OR v_quantity IS DISTINCT FROM p_expected_quantity
    THEN

        RAISE EXCEPTION
            'FAIL: % | Expected quantity %, received %, balance count %',
            p_label,
            p_expected_quantity,
            v_quantity,
            v_count;

    END IF;

    RAISE NOTICE
        'PASS: % | Quantity: %',
        p_label,
        v_quantity;

END;
$$;


CREATE FUNCTION pg_temp.assert_item_total(
    p_label text,
    p_item_id uuid,
    p_expected_quantity numeric
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_quantity numeric;
BEGIN

    SELECT coalesce(sum(b.quantity), 0)
    INTO v_quantity
    FROM public.inventory_stock_balances b
    WHERE b.workspace_id = pg_temp.qa_id('workspace')
      AND b.item_id = p_item_id;

    IF v_quantity IS DISTINCT FROM p_expected_quantity THEN

        RAISE EXCEPTION
            'FAIL: % | Expected total %, received %',
            p_label,
            p_expected_quantity,
            v_quantity;

    END IF;

    RAISE NOTICE
        'PASS: % | Total: %',
        p_label,
        v_quantity;

END;
$$;


CREATE FUNCTION pg_temp.qa_result(p_key text)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    SELECT result_data
    FROM pg_temp.qa_017_results
    WHERE result_key = p_key;
$$;


-- ============================================================
-- SECTION 6: OPENING STOCK INITIALIZATION
-- ============================================================

INSERT INTO qa_017_fixtures (fixture_key)
VALUES
    ('opening_receipt_a'),
    ('opening_receipt_b'),
    ('opening_receipt_c'),
    ('opening_lot_receipt_a'),
    ('opening_lot_receipt_b');


-- Item A: Primary location, untracked stock.

INSERT INTO pg_temp.qa_017_results
VALUES (
    'opening_receipt_a',

    public.post_inventory_stock(
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('owner'),
        pg_temp.qa_id('owner_session'),
        pg_temp.qa_id('opening_receipt_a'),
        pg_temp.qa_id('item_a'),
        pg_temp.qa_id('location_a'),
        NULL,
        'received',
        100.125000,
        'QA opening stock',
        'QA Hardwood Supplier',
        'QA-INVOICE-001',
        4.125678
    )
);


-- Item A: Secondary location, untracked stock.

INSERT INTO pg_temp.qa_017_results
VALUES (
    'opening_receipt_b',

    public.post_inventory_stock(
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('owner'),
        pg_temp.qa_id('owner_session'),
        pg_temp.qa_id('opening_receipt_b'),
        pg_temp.qa_id('item_a'),
        pg_temp.qa_id('location_b'),
        NULL,
        'received',
        20,
        'QA secondary stock'
    )
);


-- Item B: Independent untracked stock.

INSERT INTO pg_temp.qa_017_results
VALUES (
    'opening_receipt_c',

    public.post_inventory_stock(
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('owner'),
        pg_temp.qa_id('owner_session'),
        pg_temp.qa_id('opening_receipt_c'),
        pg_temp.qa_id('item_b'),
        pg_temp.qa_id('location_a'),
        NULL,
        'received',
        50,
        'QA independent stock'
    )
);


-- Item A: Tracked material lot.

INSERT INTO pg_temp.qa_017_results
VALUES (
    'opening_lot_receipt_a',

    public.post_inventory_stock(
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('owner'),
        pg_temp.qa_id('owner_session'),
        pg_temp.qa_id('opening_lot_receipt_a'),
        pg_temp.qa_id('item_a'),
        pg_temp.qa_id('location_a'),
        pg_temp.qa_id('lot_a'),
        'received',
        40.123456,
        'QA tracked material lot A'
    )
);


-- Item B: Independent material lot.

INSERT INTO pg_temp.qa_017_results
VALUES (
    'opening_lot_receipt_b',

    public.post_inventory_stock(
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('owner'),
        pg_temp.qa_id('owner_session'),
        pg_temp.qa_id('opening_lot_receipt_b'),
        pg_temp.qa_id('item_b'),
        pg_temp.qa_id('location_a'),
        pg_temp.qa_id('lot_b'),
        'received',
        25,
        'QA tracked material lot B'
    )
);


-- ============================================================
-- SECTION 7: OPENING STOCK VERIFICATION
-- ============================================================

SELECT pg_temp.assert_balance(
    'Item A primary opening stock',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_a'),
    NULL,
    100.125000
);

SELECT pg_temp.assert_balance(
    'Item A secondary opening stock',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_b'),
    NULL,
    20
);

SELECT pg_temp.assert_balance(
    'Item A tracked lot opening stock',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_a'),
    pg_temp.qa_id('lot_a'),
    40.123456
);

SELECT pg_temp.assert_balance(
    'Item B independent opening stock',
    pg_temp.qa_id('item_b'),
    pg_temp.qa_id('location_a'),
    NULL,
    50
);

SELECT pg_temp.assert_balance(
    'Item B tracked lot opening stock',
    pg_temp.qa_id('item_b'),
    pg_temp.qa_id('location_a'),
    pg_temp.qa_id('lot_b'),
    25
);

SELECT pg_temp.assert_item_total(
    'Item A total opening stock',
    pg_temp.qa_id('item_a'),
    160.248456
);

SELECT pg_temp.assert_item_total(
    'Item B total opening stock',
    pg_temp.qa_id('item_b'),
    75
);

SELECT pg_temp.assert_item_total(
    'Item C has no opening stock',
    pg_temp.qa_id('item_c'),
    0
);
-- ============================================================
-- SECTION 8: SUCCESSFUL STOCK TRANSFERS
-- ============================================================

CREATE FUNCTION pg_temp.qa_transfer(
    p_request uuid,
    p_item text,
    p_source text,
    p_destination text,
    p_amount numeric,
    p_lot text DEFAULT NULL,
    p_actor text DEFAULT 'owner',
    p_reason text DEFAULT 'QA transfer'
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT public.transfer_inventory_stock(
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id(p_actor),
        pg_temp.qa_id(p_actor || '_session'),
        p_request,
        pg_temp.qa_id(p_item),
        pg_temp.qa_id(p_source),
        pg_temp.qa_id(p_destination),
        pg_temp.qa_id(p_lot),
        p_amount,
        p_reason
    );
$$;


CREATE FUNCTION pg_temp.qa_reverse(
    p_request uuid,
    p_movement uuid,
    p_transfer uuid,
    p_actor text DEFAULT 'owner',
    p_reason text DEFAULT 'QA reversal'
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT public.reverse_inventory_stock(
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id(p_actor),
        pg_temp.qa_id(p_actor || '_session'),
        p_request,
        p_movement,
        p_transfer,
        p_reason
    );
$$;


CREATE FUNCTION pg_temp.qa_post(
    p_request uuid,
    p_item text,
    p_location text,
    p_kind text,
    p_amount numeric,
    p_lot text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT public.post_inventory_stock(
        pg_temp.qa_id('workspace'),
        pg_temp.qa_id('owner'),
        pg_temp.qa_id('owner_session'),
        p_request,
        pg_temp.qa_id(p_item),
        pg_temp.qa_id(p_location),
        pg_temp.qa_id(p_lot),
        p_kind,
        p_amount,
        'QA stock posting'
    );
$$;


CREATE FUNCTION pg_temp.qa_snapshot()
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT jsonb_build_object(
        'balances', (
            SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id)
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id = pg_temp.qa_id('workspace')
        ),
        'movements', (
            SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id)
            FROM public.inventory_stock_movements m
            WHERE m.workspace_id = pg_temp.qa_id('workspace')
        ),
        'transfers', (
            SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id)
            FROM public.inventory_stock_transfers t
            WHERE t.workspace_id = pg_temp.qa_id('workspace')
        ),
        'reversals', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id)
            FROM public.inventory_stock_reversals r
            WHERE r.workspace_id = pg_temp.qa_id('workspace')
        ),
        'audits', (
            SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id)
            FROM public.opossum_audit_log a
            WHERE a.workspace_id = pg_temp.qa_id('workspace')
              AND a.module_key = 'inventory'
        )
    );
$$;


INSERT INTO qa_017_fixtures (fixture_key)
VALUES
    ('transfer_a'),
    ('transfer_b'),
    ('transfer_lot'),
    ('receipt_reversal_request'),
    ('consumption_request'),
    ('consumption_reversal_request'),
    ('adjustment_request'),
    ('adjustment_reversal_request'),
    ('transfer_reversal_request'),
    ('lot_reversal_request'),
    ('extra_receipt_request');


-- Standard transfer within one warehouse.

INSERT INTO qa_017_results
VALUES (
    'transfer_a',
    pg_temp.qa_transfer(
        pg_temp.qa_id('transfer_a'),
        'item_a',
        'location_a',
        'location_b',
        30.125000
    )
);

SELECT pg_temp.assert_balance(
    'Standard transfer source',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_a'),
    NULL,
    70
);

SELECT pg_temp.assert_balance(
    'Standard transfer destination',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_b'),
    NULL,
    50.125000
);

SELECT pg_temp.assert_item_total(
    'Standard transfer conserves stock',
    pg_temp.qa_id('item_a'),
    160.248456
);


-- Cross-warehouse transfer performed by an ordinary member.

INSERT INTO qa_017_results
VALUES (
    'transfer_b',
    pg_temp.qa_transfer(
        pg_temp.qa_id('transfer_b'),
        'item_a',
        'location_b',
        'location_c',
        10.000001,
        NULL,
        'member'
    )
);

SELECT pg_temp.assert_balance(
    'Cross-warehouse source',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_b'),
    NULL,
    40.124999
);

SELECT pg_temp.assert_balance(
    'Cross-warehouse destination',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_c'),
    NULL,
    10.000001
);


-- Transfer tracked material with six-decimal precision.

INSERT INTO qa_017_results
VALUES (
    'transfer_lot',
    pg_temp.qa_transfer(
        pg_temp.qa_id('transfer_lot'),
        'item_a',
        'location_a',
        'location_c',
        15.123456,
        'lot_a'
    )
);

SELECT pg_temp.assert_balance(
    'Tracked lot source',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_a'),
    pg_temp.qa_id('lot_a'),
    25
);

SELECT pg_temp.assert_balance(
    'Tracked lot destination',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_c'),
    pg_temp.qa_id('lot_a'),
    15.123456
);

SELECT pg_temp.assert_item_total(
    'All transfers conserve total inventory',
    pg_temp.qa_id('item_a'),
    160.248456
);


DO $$
BEGIN

    IF (
        SELECT count(*)
        FROM public.inventory_stock_transfers
        WHERE workspace_id = pg_temp.qa_id('workspace')
    ) <> 3 THEN
        RAISE EXCEPTION 'FAIL: Expected three transfer records.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_stock_movements
        WHERE workspace_id = pg_temp.qa_id('workspace')
          AND kind IN ('transfer_out', 'transfer_in')
          AND (
              purchase_unit_cost IS NOT NULL
              OR purchase_total_cost IS NOT NULL
              OR purchase_currency_code IS NOT NULL
              OR supplier_name <> ''
              OR purchase_reference <> ''
          )
    ) THEN
        RAISE EXCEPTION
            'FAIL: Transfer incorrectly recorded as a purchase.';
    END IF;

    RAISE NOTICE
        'PASS: Transfer records and purchase isolation verified.';

END;
$$;


-- ============================================================
-- SECTION 9: TRANSFER REQUEST REPLAY AND REJECTIONS
-- ============================================================

DO $$
DECLARE
    v_original jsonb;
    v_replay jsonb;
    v_before jsonb;
BEGIN

    v_original := pg_temp.qa_result('transfer_a');
    v_before := pg_temp.qa_snapshot();

    v_replay := pg_temp.qa_transfer(
        pg_temp.qa_id('transfer_a'),
        'item_a',
        'location_a',
        'location_b',
        30.125000
    );

    IF v_replay IS DISTINCT FROM
       (v_original || '{"replayed":true}'::jsonb)
    THEN
        RAISE EXCEPTION 'FAIL: Transfer replay mismatch.';
    END IF;

    IF pg_temp.qa_snapshot() IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION 'FAIL: Transfer replay modified history.';
    END IF;

    RAISE NOTICE 'PASS: Identical transfer request replay.';

    PERFORM pg_temp.expect_rejection(
        'Transfer request with changed quantity',
        '23505',
        'SELECT pg_temp.qa_transfer(
            pg_temp.qa_id(''transfer_a''),
            ''item_a'', ''location_a'', ''location_b'', 31
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Transfer request with different actor',
        '23505',
        'SELECT pg_temp.qa_transfer(
            pg_temp.qa_id(''transfer_a''),
            ''item_a'', ''location_a'', ''location_b'',
            30.125000, NULL, ''member''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Insufficient transfer stock',
        '23514',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'', 1000
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Transfer from nonexistent balance',
        '23514',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_c'', ''location_a'', ''location_b'', 1
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Transfer to same location',
        '22023',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_a'', 1
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Zero transfer quantity',
        '22023',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'', 0
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Negative transfer quantity',
        '22023',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'', -1
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Excess transfer precision',
        '22023',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            0.0000001
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'NaN transfer quantity',
        '22023',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            ''NaN''::numeric
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Infinite transfer quantity',
        '22023',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            ''Infinity''::numeric
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Wrong material lot',
        '55000',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, ''lot_b''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Cross-workspace destination',
        '55000',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''foreign_location'', 1
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Blank transfer reason',
        '22023',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, NULL, ''owner'', '' ''
        )'
    );

    IF pg_temp.qa_snapshot() IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION
            'FAIL: Rejected transfers modified protected records.';
    END IF;

    RAISE NOTICE
        'PASS: All rejected transfers preserved existing stock.';

END;
$$;


-- ============================================================
-- SECTION 10: INDIVIDUAL MOVEMENT REVERSALS
-- ============================================================

-- Additional receipt for an independent reversal test.

INSERT INTO qa_017_results
VALUES (
    'extra_receipt',
    pg_temp.qa_post(
        pg_temp.qa_id('extra_receipt_request'),
        'item_b',
        'location_a',
        'received',
        12.345678
    )
);

SELECT pg_temp.assert_balance(
    'Additional receipt before reversal',
    pg_temp.qa_id('item_b'),
    pg_temp.qa_id('location_a'),
    NULL,
    62.345678
);


-- Reverse that receipt.

INSERT INTO qa_017_results
VALUES (
    'receipt_reversal',
    pg_temp.qa_reverse(
        pg_temp.qa_id('receipt_reversal_request'),
        (
            pg_temp.qa_result('extra_receipt')->>'movementId'
        )::uuid,
        NULL
    )
);

SELECT pg_temp.assert_balance(
    'Receipt reversal restores previous stock',
    pg_temp.qa_id('item_b'),
    pg_temp.qa_id('location_a'),
    NULL,
    50
);


-- Consume stock.

INSERT INTO qa_017_results
VALUES (
    'consumption',
    pg_temp.qa_post(
        pg_temp.qa_id('consumption_request'),
        'item_b',
        'location_a',
        'consumed',
        7.123456
    )
);

SELECT pg_temp.assert_balance(
    'Stock after consumption',
    pg_temp.qa_id('item_b'),
    pg_temp.qa_id('location_a'),
    NULL,
    42.876544
);


-- Reverse consumption.

INSERT INTO qa_017_results
VALUES (
    'consumption_reversal',
    pg_temp.qa_reverse(
        pg_temp.qa_id('consumption_reversal_request'),
        (
            pg_temp.qa_result('consumption')->>'movementId'
        )::uuid,
        NULL
    )
);

SELECT pg_temp.assert_balance(
    'Consumption reversal restores quantity',
    pg_temp.qa_id('item_b'),
    pg_temp.qa_id('location_a'),
    NULL,
    50
);


-- Increase stock by physical-count adjustment.

INSERT INTO qa_017_results
VALUES (
    'adjustment',
    pg_temp.qa_post(
        pg_temp.qa_id('adjustment_request'),
        'item_b',
        'location_a',
        'adjustment',
        60
    )
);


-- Post another receipt after the adjustment.

SELECT pg_temp.qa_post(
    gen_random_uuid(),
    'item_b',
    'location_a',
    'received',
    5
);


-- Reverse only the adjustment's original +10 change.

INSERT INTO qa_017_results
VALUES (
    'adjustment_reversal',
    pg_temp.qa_reverse(
        pg_temp.qa_id('adjustment_reversal_request'),
        (
            pg_temp.qa_result('adjustment')->>'movementId'
        )::uuid,
        NULL
    )
);

SELECT pg_temp.assert_balance(
    'Adjustment reversal preserves intervening receipt',
    pg_temp.qa_id('item_b'),
    pg_temp.qa_id('location_a'),
    NULL,
    55
);


-- ============================================================
-- SECTION 11: COMPLETE TRANSFER REVERSALS
-- ============================================================

INSERT INTO qa_017_results
VALUES (
    'transfer_reversal',
    pg_temp.qa_reverse(
        pg_temp.qa_id('transfer_reversal_request'),
        NULL,
        (
            pg_temp.qa_result('transfer_b')->>'transferId'
        )::uuid
    )
);

SELECT pg_temp.assert_balance(
    'Transfer reversal restores original source',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_b'),
    NULL,
    50.125000
);

SELECT pg_temp.assert_balance(
    'Transfer reversal empties original destination',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_c'),
    NULL,
    0
);


-- Reverse the tracked-lot transfer.

INSERT INTO qa_017_results
VALUES (
    'lot_reversal',
    pg_temp.qa_reverse(
        pg_temp.qa_id('lot_reversal_request'),
        NULL,
        (
            pg_temp.qa_result('transfer_lot')->>'transferId'
        )::uuid
    )
);

SELECT pg_temp.assert_balance(
    'Tracked lot reversal restores source',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_a'),
    pg_temp.qa_id('lot_a'),
    40.123456
);

SELECT pg_temp.assert_balance(
    'Tracked lot reversal empties destination',
    pg_temp.qa_id('item_a'),
    pg_temp.qa_id('location_c'),
    pg_temp.qa_id('lot_a'),
    0
);

SELECT pg_temp.assert_item_total(
    'Transfer reversals conserve stock',
    pg_temp.qa_id('item_a'),
    160.248456
);


-- ============================================================
-- SECTION 12: REVERSAL REQUEST SAFEGUARDS
-- ============================================================

DO $$
DECLARE
    v_replay jsonb;
    v_original jsonb;
    v_before jsonb;
BEGIN

    v_before := pg_temp.qa_snapshot();

    v_original := pg_temp.qa_result('transfer_reversal');

    v_replay := pg_temp.qa_reverse(
        pg_temp.qa_id('transfer_reversal_request'),
        NULL,
        (
            pg_temp.qa_result('transfer_b')->>'transferId'
        )::uuid
    );

    IF v_replay IS DISTINCT FROM
       (v_original || '{"replayed":true}'::jsonb)
    THEN
        RAISE EXCEPTION 'FAIL: Reversal replay mismatch.';
    END IF;

    RAISE NOTICE 'PASS: Identical reversal request replay.';

    PERFORM pg_temp.expect_rejection(
        'Duplicate movement reversal',
        '23505',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            (pg_temp.qa_result(''extra_receipt'')->>''movementId'')::uuid,
            NULL
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Duplicate complete transfer reversal',
        '23505',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            NULL,
            (pg_temp.qa_result(''transfer_b'')->>''transferId'')::uuid
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Individual transfer leg reversal',
        '55000',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            (pg_temp.qa_result(''transfer_a'')->>''outgoingMovementId'')::uuid,
            NULL
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal of a reversal',
        '55000',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            (pg_temp.qa_result(''receipt_reversal'')->>''reversalMovementId'')::uuid,
            NULL
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal without original transaction',
        '22023',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(), NULL, NULL
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal with two original targets',
        '22023',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            gen_random_uuid(),
            gen_random_uuid()
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Unknown original transaction',
        'P0002',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(), gen_random_uuid(), NULL
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal with insufficient remaining stock',
        '23514',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            (pg_temp.qa_result(''opening_receipt_a'')->>''movementId'')::uuid,
            NULL
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal request with changed reason',
        '23505',
        'SELECT pg_temp.qa_reverse(
            pg_temp.qa_id(''transfer_reversal_request''),
            NULL,
            (pg_temp.qa_result(''transfer_b'')->>''transferId'')::uuid,
            ''owner'',
            ''Changed reason''
        )'
    );

    IF pg_temp.qa_snapshot() IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION
            'FAIL: Rejected reversals modified protected records.';
    END IF;

    RAISE NOTICE
        'PASS: Rejected reversals preserved complete history.';

END;
$$;


-- ============================================================
-- SECTION 13: AUTHORIZATION AND LIFECYCLE TESTS
-- ============================================================

DO $$
DECLARE
    v_before jsonb := pg_temp.qa_snapshot();
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Viewer cannot transfer',
        '42501',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, NULL, ''viewer''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Member cannot reverse',
        '42501',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            NULL,
            (pg_temp.qa_result(''transfer_a'')->>''transferId'')::uuid,
            ''member''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Outside workspace actor cannot transfer',
        '42501',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, NULL, ''outsider''
        )'
    );

    UPDATE public.user_sessions
    SET revoked_at = clock_timestamp()
    WHERE id = pg_temp.qa_id('member_session');

    PERFORM pg_temp.expect_rejection(
        'Revoked session cannot transfer',
        '28000',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, NULL, ''member''
        )'
    );

    UPDATE public.user_sessions
    SET revoked_at = NULL
    WHERE id = pg_temp.qa_id('member_session');

    UPDATE public.workspace_members
    SET status = 'suspended'
    WHERE workspace_id = pg_temp.qa_id('workspace')
      AND user_id = pg_temp.qa_id('member');

    PERFORM pg_temp.expect_rejection(
        'Suspended member cannot transfer',
        '42501',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, NULL, ''member''
        )'
    );

    UPDATE public.workspace_members
    SET status = 'active'
    WHERE workspace_id = pg_temp.qa_id('workspace')
      AND user_id = pg_temp.qa_id('member');

    UPDATE public.users
    SET status = 'disabled'
    WHERE id = pg_temp.qa_id('member');

    PERFORM pg_temp.expect_rejection(
        'Disabled actor cannot transfer',
        '42501',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, NULL, ''member''
        )'
    );

    UPDATE public.users
    SET status = 'active'
    WHERE id = pg_temp.qa_id('member');

    UPDATE public.opossum_records
    SET lifecycle_status = 'archived',
        archived_at = clock_timestamp()
    WHERE id = pg_temp.qa_id('item_a');

    PERFORM pg_temp.expect_rejection(
        'Archived item cannot transfer',
        '55000',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'', 1
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Archived item cannot reverse transfer',
        '55000',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            NULL,
            (pg_temp.qa_result(''transfer_a'')->>''transferId'')::uuid
        )'
    );

    UPDATE public.opossum_records
    SET lifecycle_status = 'active',
        archived_at = NULL
    WHERE id = pg_temp.qa_id('item_a');

    UPDATE public.inventory_locations
    SET archived_at = clock_timestamp()
    WHERE id = pg_temp.qa_id('location_c');

    PERFORM pg_temp.expect_rejection(
        'Archived destination rejects transfer',
        '55000',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_c'', 1
        )'
    );

    UPDATE public.inventory_locations
    SET archived_at = NULL
    WHERE id = pg_temp.qa_id('location_c');

    UPDATE public.inventory_lots
    SET archived_at = clock_timestamp()
    WHERE id = pg_temp.qa_id('lot_a');

    PERFORM pg_temp.expect_rejection(
        'Archived material lot rejects transfer',
        '55000',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, ''lot_a''
        )'
    );

    UPDATE public.inventory_lots
    SET archived_at = NULL
    WHERE id = pg_temp.qa_id('lot_a');

    IF pg_temp.qa_snapshot() IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION
            'FAIL: Authorization failures changed stock history.';
    END IF;

    RAISE NOTICE
        'PASS: Authorization and lifecycle safeguards verified.';

END;
$$;


-- ============================================================
-- SECTION 14: CROSS-OPERATION REQUEST IDENTITY
-- ============================================================

DO $$
DECLARE
    v_before jsonb := pg_temp.qa_snapshot();
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Receipt request cannot become transfer',
        '23505',
        'SELECT pg_temp.qa_transfer(
            pg_temp.qa_id(''opening_receipt_a''),
            ''item_a'', ''location_a'', ''location_b'', 1
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Transfer request cannot become receipt',
        '23505',
        'SELECT pg_temp.qa_post(
            pg_temp.qa_id(''transfer_a''),
            ''item_a'', ''location_a'', ''received'', 1
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Receipt request cannot become reversal',
        '23505',
        'SELECT pg_temp.qa_reverse(
            pg_temp.qa_id(''opening_receipt_a''),
            NULL,
            (pg_temp.qa_result(''transfer_a'')->>''transferId'')::uuid
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal request cannot become receipt',
        '23505',
        'SELECT pg_temp.qa_post(
            pg_temp.qa_id(''receipt_reversal_request''),
            ''item_a'', ''location_a'', ''received'', 1
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Transfer request cannot become reversal',
        '23505',
        'SELECT pg_temp.qa_reverse(
            pg_temp.qa_id(''transfer_a''),
            NULL,
            (pg_temp.qa_result(''transfer_a'')->>''transferId'')::uuid
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal request cannot become transfer',
        '23505',
        'SELECT pg_temp.qa_transfer(
            pg_temp.qa_id(''receipt_reversal_request''),
            ''item_a'', ''location_a'', ''location_b'', 1
        )'
    );

    IF pg_temp.qa_snapshot() IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION
            'FAIL: Request conflicts modified protected records.';
    END IF;

    RAISE NOTICE
        'PASS: Cross-operation request uniqueness verified.';

END;
$$;


-- ============================================================
-- SECTION 15: FAULT INJECTION AND ATOMIC ROLLBACK
-- ============================================================

CREATE FUNCTION public.inventory_017_qa_fail_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN

    IF NEW.module_key = 'inventory'
       AND NEW.workspace_id = pg_temp.qa_id('workspace')
       AND NEW.new_data->>'reason' = 'QA force second leg failure'
       AND NEW.action IN (
           'inventory.stock.transfer_in',
           'inventory.stock.reversal_in'
       )
    THEN
        RAISE EXCEPTION
            'QA forced second movement failure'
            USING ERRCODE = 'P0001';
    END IF;

    IF NEW.module_key = 'inventory'
       AND NEW.workspace_id = pg_temp.qa_id('workspace')
       AND NEW.new_data->>'reason' = 'QA force parent audit failure'
       AND NEW.action IN (
           'inventory.stock.transfer',
           'inventory.stock.reversal'
       )
    THEN
        RAISE EXCEPTION
            'QA forced parent audit failure'
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_017_qa_fail_audit
BEFORE INSERT ON public.opossum_audit_log
FOR EACH ROW
EXECUTE FUNCTION public.inventory_017_qa_fail_audit();


DO $$
DECLARE
    v_before jsonb := pg_temp.qa_snapshot();
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Forced transfer second-leg failure',
        'P0001',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, NULL, ''owner'',
            ''QA force second leg failure''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Forced transfer parent audit failure',
        'P0001',
        'SELECT pg_temp.qa_transfer(
            gen_random_uuid(),
            ''item_a'', ''location_a'', ''location_b'',
            1, NULL, ''owner'',
            ''QA force parent audit failure''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Forced reversal second-leg failure',
        'P0001',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            NULL,
            (pg_temp.qa_result(''transfer_a'')->>''transferId'')::uuid,
            ''owner'',
            ''QA force second leg failure''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Forced reversal parent audit failure',
        'P0001',
        'SELECT pg_temp.qa_reverse(
            gen_random_uuid(),
            NULL,
            (pg_temp.qa_result(''transfer_a'')->>''transferId'')::uuid,
            ''owner'',
            ''QA force parent audit failure''
        )'
    );

    IF pg_temp.qa_snapshot() IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION
            'FAIL: Fault injection left partial transaction changes.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.inventory_post_authorizations
    )
    OR EXISTS (
        SELECT 1 FROM public.inventory_operation_authorizations
    )
    THEN
        RAISE EXCEPTION
            'FAIL: Fault injection left residual authorizations.';
    END IF;

    RAISE NOTICE
        'PASS: All forced failures rolled back atomically.';

END;
$$;


DROP TRIGGER inventory_017_qa_fail_audit
ON public.opossum_audit_log;

DROP FUNCTION public.inventory_017_qa_fail_audit();


-- ============================================================
-- SECTION 16: HISTORICAL RECORD PROTECTION
-- ============================================================

DO $$
DECLARE
    v_before jsonb := pg_temp.qa_snapshot();
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Transfer history cannot be updated',
        '55000',
        'UPDATE public.inventory_stock_transfers
         SET reason = ''Forbidden modification''
         WHERE workspace_id = pg_temp.qa_id(''workspace'')'
    );

    PERFORM pg_temp.expect_rejection(
        'Transfer history cannot be deleted',
        '55000',
        'DELETE FROM public.inventory_stock_transfers
         WHERE workspace_id = pg_temp.qa_id(''workspace'')'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal history cannot be updated',
        '55000',
        'UPDATE public.inventory_stock_reversals
         SET reason = ''Forbidden modification''
         WHERE workspace_id = pg_temp.qa_id(''workspace'')'
    );

    PERFORM pg_temp.expect_rejection(
        'Reversal history cannot be deleted',
        '55000',
        'DELETE FROM public.inventory_stock_reversals
         WHERE workspace_id = pg_temp.qa_id(''workspace'')'
    );

    PERFORM pg_temp.expect_rejection(
        'Stock movement history cannot be modified',
        '55000',
        'UPDATE public.inventory_stock_movements
         SET reason = ''Forbidden modification''
         WHERE workspace_id = pg_temp.qa_id(''workspace'')'
    );

    PERFORM pg_temp.expect_rejection(
        'Direct transfer record insertion',
        '55000',
        'INSERT INTO public.inventory_stock_transfers
         SELECT gen_random_uuid(), workspace_id,
                gen_random_uuid(), item_id, unit_id,
                lot_id, source_location_id,
                destination_location_id, quantity,
                outgoing_movement_id, incoming_movement_id,
                reason, actor_user_id, created_at
         FROM public.inventory_stock_transfers
         WHERE workspace_id = pg_temp.qa_id(''workspace'')
         LIMIT 1'
    );

    PERFORM pg_temp.expect_rejection(
        'Direct reversal record insertion',
        '55000',
        'INSERT INTO public.inventory_stock_reversals
         SELECT gen_random_uuid(), workspace_id,
                gen_random_uuid(), original_movement_id,
                original_transfer_id, reversal_movement_id,
                reversal_outgoing_movement_id,
                reversal_incoming_movement_id,
                reason, actor_user_id, created_at
         FROM public.inventory_stock_reversals
         WHERE workspace_id = pg_temp.qa_id(''workspace'')
         LIMIT 1'
    );

    PERFORM pg_temp.expect_rejection(
        'Direct shared movement engine invocation',
        '55000',
        'SELECT public.apply_inventory_operation_movement(
            pg_temp.qa_id(''workspace''),
            gen_random_uuid(),
            ''transfer'',
            pg_temp.qa_id(''owner''),
            pg_temp.qa_id(''item_a''),
            pg_temp.qa_id(''location_a''),
            NULL,
            ''transfer_out'',
            1,
            ''Unauthorized movement''
        )'
    );

    IF pg_temp.qa_snapshot() IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION
            'FAIL: Historical record protection failed.';
    END IF;

    RAISE NOTICE
        'PASS: Historical records remain immutable.';

END;
$$;


-- ============================================================
-- SECTION 17: FINAL LEDGER AND AUDIT RECONCILIATION
-- ============================================================

DO $$
DECLARE
    v_workspace uuid := pg_temp.qa_id('workspace');

    v_balances integer;
    v_movements integer;
    v_transfers integer;
    v_reversals integer;
    v_audits integer;
    v_discrepancies integer;
BEGIN

    -- Every balance must agree with its complete movement ledger.

    SELECT count(*)
    INTO v_discrepancies
    FROM public.inventory_stock_balances b
    LEFT JOIN (
        SELECT balance_id,
               sum(quantity_change) AS net_quantity
        FROM public.inventory_stock_movements
        WHERE workspace_id = v_workspace
        GROUP BY balance_id
    ) m
        ON m.balance_id = b.id
    WHERE b.workspace_id = v_workspace
      AND b.quantity IS DISTINCT FROM m.net_quantity;

    IF v_discrepancies <> 0 THEN
        RAISE EXCEPTION
            'FAIL: % ledger discrepancies detected.',
            v_discrepancies;
    END IF;

    -- No negative stock.

    IF EXISTS (
        SELECT 1
        FROM public.inventory_stock_balances
        WHERE workspace_id = v_workspace
          AND quantity < 0
    ) THEN
        RAISE EXCEPTION 'FAIL: Negative stock detected.';
    END IF;

    -- Each transfer must have exactly compensating legs.

    IF EXISTS (
        SELECT 1
        FROM public.inventory_stock_transfers t
        JOIN public.inventory_stock_movements mo
          ON mo.workspace_id = t.workspace_id
         AND mo.id = t.outgoing_movement_id
        JOIN public.inventory_stock_movements mi
          ON mi.workspace_id = t.workspace_id
         AND mi.id = t.incoming_movement_id
        WHERE t.workspace_id = v_workspace
          AND (
              mo.quantity_change <> -t.quantity
              OR mi.quantity_change <> t.quantity
              OR mo.quantity_change + mi.quantity_change <> 0
          )
    ) THEN
        RAISE EXCEPTION
            'FAIL: Transfer quantity conservation violation.';
    END IF;

    -- All internal movements must remain purchase-neutral.

    IF EXISTS (
        SELECT 1
        FROM public.inventory_stock_movements
        WHERE workspace_id = v_workspace
          AND kind IN (
              'transfer_out',
              'transfer_in',
              'reversal_out',
              'reversal_in'
          )
          AND (
              purchase_unit_cost IS NOT NULL
              OR purchase_total_cost IS NOT NULL
              OR purchase_currency_code IS NOT NULL
          )
    ) THEN
        RAISE EXCEPTION
            'FAIL: Internal movement generated purchase metadata.';
    END IF;

    -- Original purchase data must remain intact.

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_stock_movements
        WHERE workspace_id = v_workspace
          AND request_id = pg_temp.qa_id('opening_receipt_a')
          AND kind = 'received'
          AND purchase_unit_cost = 4.125678
          AND purchase_total_cost =
              round(100.125000 * 4.125678, 2)
          AND purchase_reference = 'QA-INVOICE-001'
    ) THEN
        RAISE EXCEPTION
            'FAIL: Original purchase information was not preserved.';
    END IF;

    -- Verify no residual transaction authorization records.

    IF EXISTS (
        SELECT 1 FROM public.inventory_post_authorizations
    )
    OR EXISTS (
        SELECT 1 FROM public.inventory_operation_authorizations
    )
    THEN
        RAISE EXCEPTION
            'FAIL: Residual transaction authorizations detected.';
    END IF;

    SELECT count(*) INTO v_balances
    FROM public.inventory_stock_balances
    WHERE workspace_id = v_workspace;

    SELECT count(*) INTO v_movements
    FROM public.inventory_stock_movements
    WHERE workspace_id = v_workspace;

    SELECT count(*) INTO v_transfers
    FROM public.inventory_stock_transfers
    WHERE workspace_id = v_workspace;

    SELECT count(*) INTO v_reversals
    FROM public.inventory_stock_reversals
    WHERE workspace_id = v_workspace;

    SELECT count(*) INTO v_audits
    FROM public.opossum_audit_log
    WHERE workspace_id = v_workspace
      AND module_key = 'inventory';

    IF v_balances <> 7
       OR v_movements <> 22
       OR v_transfers <> 3
       OR v_reversals <> 5
       OR v_audits <> 30
    THEN
        RAISE EXCEPTION
            'FAIL: Unexpected counts: balances %, movements %, transfers %, reversals %, audits %',
            v_balances,
            v_movements,
            v_transfers,
            v_reversals,
            v_audits;
    END IF;

    RAISE NOTICE '========================================';
    RAISE NOTICE 'MIGRATION 017 REGRESSION RESULTS';
    RAISE NOTICE '========================================';
    RAISE NOTICE 'Stock balances: %', v_balances;
    RAISE NOTICE 'Stock movements: %', v_movements;
    RAISE NOTICE 'Stock transfers: %', v_transfers;
    RAISE NOTICE 'Stock reversals: %', v_reversals;
    RAISE NOTICE 'Audit records: %', v_audits;
    RAISE NOTICE 'Ledger discrepancies: %', v_discrepancies;
    RAISE NOTICE 'Residual authorizations: 0';
    RAISE NOTICE '========================================';

    RAISE NOTICE
        'PASS: Final ledger and audit reconciliation.';

END;
$$;


SELECT pg_temp.assert_item_total(
    'Final Item A total',
    pg_temp.qa_id('item_a'),
    160.248456
);

SELECT pg_temp.assert_item_total(
    'Final Item B total',
    pg_temp.qa_id('item_b'),
    80
);

SELECT pg_temp.assert_item_total(
    'Final Item C total',
    pg_temp.qa_id('item_c'),
    0
);


-- Preserve baseline counts in psql variables before rollback.

SELECT
    workspace_count AS baseline_workspaces,
    user_count AS baseline_users,
    record_count AS baseline_records,
    balance_count AS baseline_balances,
    movement_count AS baseline_movements,
    audit_count AS baseline_audits,
    migration_count AS baseline_migrations
FROM pg_temp.qa_017_baseline
\gset


-- ============================================================
-- SECTION 18: FINAL ROLLBACK AND BASELINE VERIFICATION
-- ============================================================

ROLLBACK;


SELECT (
    current_database() = 'opossum_dev_migration_test'

    AND to_regclass(
        'public.inventory_stock_transfers'
    ) IS NULL

    AND to_regclass(
        'public.inventory_stock_reversals'
    ) IS NULL

    AND to_regclass(
        'public.inventory_operation_authorizations'
    ) IS NULL

    AND to_regprocedure(
        'public.inventory_017_qa_fail_audit()'
    ) IS NULL

    AND (
        SELECT count(*) FROM public.workspaces
    ) = :baseline_workspaces

    AND (
        SELECT count(*) FROM public.users
    ) = :baseline_users

    AND (
        SELECT count(*) FROM public.opossum_records
    ) = :baseline_records

    AND (
        SELECT count(*) FROM public.inventory_stock_balances
    ) = :baseline_balances

    AND (
        SELECT count(*) FROM public.inventory_stock_movements
    ) = :baseline_movements

    AND (
        SELECT count(*) FROM public.opossum_audit_log
    ) = :baseline_audits

    AND (
        SELECT count(*) FROM public.schema_migrations
    ) = :baseline_migrations

    AND NOT EXISTS (
        SELECT 1 FROM public.schema_migrations
        WHERE version = '017'
    )

    AND NOT EXISTS (
        SELECT 1 FROM public.inventory_post_authorizations
    )

) AS baseline_restored
\gset


\if :baseline_restored

    \echo PASS: Original database baseline restored.
    \echo PASS: Migration 017 and temporary QA fixtures rolled back.
    \echo SUCCESS: Migration 017 regression tests completed.

\else

    DO $$
    BEGIN
        RAISE EXCEPTION
            'FAIL: Regression rollback baseline not restored.';
    END;
    $$;

\endif