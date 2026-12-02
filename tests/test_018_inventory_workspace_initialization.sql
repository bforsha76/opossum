-- ============================================================
-- OPOSSUM CORE
-- Migration 018: Inventory Workspace Initialization
-- Functional regression testing
--
-- Isolated local migration test database only.
-- All schema changes and fictional records are rolled back.
-- ============================================================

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
            'SAFETY CHECK FAILED: Isolated test database required.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '017'
    )
    OR EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '018'
    )
    THEN
        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Incorrect migration baseline.';
    END IF;

    IF to_regclass(
        'public.inventory_workspace_initializations'
    ) IS NOT NULL
    THEN
        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Migration 018 already exists.';
    END IF;
    IF to_regclass(
        'public.inventory_initialization_authorizations'
    ) IS NOT NULL
    THEN

        RAISE EXCEPTION
            'SAFETY CHECK FAILED: Initialization authorization table already exists.';

    END IF;
    RAISE NOTICE
        'PASS: Isolated database and Migration 017 baseline verified.';

END;
$$;


-- ============================================================
-- SECTION 2: ORIGINAL DATABASE BASELINE
-- ============================================================

CREATE TEMP TABLE qa_018_baseline AS
SELECT
    (SELECT count(*) FROM public.workspaces)
        AS workspaces,

    (SELECT count(*) FROM public.users)
        AS users,

    (SELECT count(*) FROM public.opossum_records)
        AS records,

    (SELECT count(*) FROM public.inventory_categories)
        AS categories,

    (SELECT count(*) FROM public.inventory_units)
        AS units,

    (SELECT count(*) FROM public.inventory_warehouses)
        AS warehouses,

    (SELECT count(*) FROM public.inventory_locations)
        AS locations,

    (SELECT count(*) FROM public.inventory_material_profiles)
        AS profiles,

    (SELECT count(*) FROM public.inventory_material_profile_versions)
        AS versions,

    (SELECT count(*) FROM public.inventory_items)
        AS items,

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
        AS migrations;


-- Temporarily install Migration 018.

\ir ../database/migrations/018_inventory_workspace_initialization.sql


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
-- SECTION 4: FICTIONAL WORKSPACE FIXTURES
-- ============================================================

CREATE TEMP TABLE qa_018_fixtures (
    fixture_key text PRIMARY KEY,
    fixture_id uuid NOT NULL DEFAULT gen_random_uuid()
);

INSERT INTO qa_018_fixtures (fixture_key)
VALUES
    ('workspace_a'),
    ('workspace_b'),
    ('workspace_c'),
    ('workspace_d'),
    ('workspace_e'),

    ('owner'),
    ('admin'),
    ('manager'),
    ('member'),
    ('viewer'),
    ('outsider'),

    ('owner_session'),
    ('admin_session'),
    ('manager_session'),
    ('member_session'),
    ('viewer_session'),
    ('outsider_session'),

    ('custom_category'),
    ('archived_category'),
    ('custom_unit'),
    ('archived_unit'),
    ('custom_profile'),
    ('archived_profile'),
    ('archived_warehouse');


CREATE FUNCTION pg_temp.qa_id(p_key text)
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT fixture_id
    FROM pg_temp.qa_018_fixtures
    WHERE fixture_key = p_key;
$$;


-- Create independent workspaces.

INSERT INTO public.workspaces (
    id,
    name,
    slug
)
SELECT
    fixture_id,
    'Inventory 018 QA ' || fixture_key,
    'inv018-qa-' || fixture_id::text
FROM pg_temp.qa_018_fixtures
WHERE fixture_key IN (
    'workspace_a',
    'workspace_b',
    'workspace_c',
    'workspace_d',
    'workspace_e'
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
    'Inventory 018 QA ' || fixture_key
FROM pg_temp.qa_018_fixtures
WHERE fixture_key IN (
    'owner',
    'admin',
    'manager',
    'member',
    'viewer',
    'outsider'
);


-- Owner belongs to all test workspaces.

INSERT INTO public.workspace_members (
    workspace_id,
    user_id,
    role
)
SELECT
    fixture_id,
    pg_temp.qa_id('owner'),
    'owner'
FROM pg_temp.qa_018_fixtures
WHERE fixture_key IN (
    'workspace_a',
    'workspace_b',
    'workspace_c',
    'workspace_d',
    'workspace_e'
);


-- Establish additional roles in Workspace A.

INSERT INTO public.workspace_members (
    workspace_id,
    user_id,
    role
)
SELECT
    pg_temp.qa_id('workspace_a'),
    fixture_id,
    fixture_key
FROM pg_temp.qa_018_fixtures
WHERE fixture_key IN (
    'admin',
    'manager',
    'member',
    'viewer'
);


-- Administrator also belongs to Workspace B.

INSERT INTO public.workspace_members (
    workspace_id,
    user_id,
    role
)
VALUES (
    pg_temp.qa_id('workspace_b'),
    pg_temp.qa_id('admin'),
    'admin'
);


-- Outsider belongs only to Workspace E.

INSERT INTO public.workspace_members (
    workspace_id,
    user_id,
    role
)
VALUES (
    pg_temp.qa_id('workspace_e'),
    pg_temp.qa_id('outsider'),
    'owner'
);


-- Establish authenticated sessions.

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
FROM pg_temp.qa_018_fixtures
WHERE fixture_key IN (
    'owner_session',
    'admin_session',
    'manager_session',
    'member_session',
    'viewer_session',
    'outsider_session'
);

DO $$
BEGIN

    RAISE NOTICE
        'PASS: Independent fictional workspaces and users created.';

END;
$$;


-- ============================================================
-- SECTION 5: INITIALIZATION TEST HELPERS
-- ============================================================

CREATE TEMP TABLE qa_018_results (
    result_key text PRIMARY KEY,
    result_data jsonb NOT NULL
);


CREATE FUNCTION pg_temp.qa_initialize(
    p_workspace text,
    p_actor text DEFAULT 'owner'
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT public.initialize_inventory_workspace(
        pg_temp.qa_id(p_workspace),
        pg_temp.qa_id(p_actor),
        pg_temp.qa_id(p_actor || '_session')
    );
$$;


CREATE FUNCTION pg_temp.qa_result(p_key text)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    SELECT result_data
    FROM pg_temp.qa_018_results
    WHERE result_key = p_key;
$$;


CREATE FUNCTION pg_temp.qa_snapshot(
    p_workspace text
)
RETURNS jsonb
LANGUAGE sql
AS $$
    SELECT jsonb_build_object(

        'categories', (
            SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id)
            FROM public.inventory_categories c
            WHERE c.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'units', (
            SELECT jsonb_agg(to_jsonb(u) ORDER BY u.id)
            FROM public.inventory_units u
            WHERE u.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'warehouses', (
            SELECT jsonb_agg(to_jsonb(w) ORDER BY w.id)
            FROM public.inventory_warehouses w
            WHERE w.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'locations', (
            SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id)
            FROM public.inventory_locations l
            WHERE l.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'records', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id)
            FROM public.opossum_records r
            WHERE r.workspace_id =
                pg_temp.qa_id(p_workspace)
              AND r.module_key = 'inventory'
        ),

        'profiles', (
            SELECT jsonb_agg(
                to_jsonb(p) ORDER BY p.record_id
            )
            FROM public.inventory_material_profiles p
            WHERE p.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'versions', (
            SELECT jsonb_agg(
                to_jsonb(v)
                ORDER BY v.profile_id, v.version_number
            )
            FROM public.inventory_material_profile_versions v
            WHERE v.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'initializations', (
            SELECT jsonb_agg(
                to_jsonb(i)
                ORDER BY i.initialization_id
            )
            FROM public.inventory_workspace_initializations i
            WHERE i.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'audits', (
            SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id)
            FROM public.opossum_audit_log a
            WHERE a.workspace_id =
                pg_temp.qa_id(p_workspace)
              AND a.module_key = 'inventory'
        ),

        'items', (
            SELECT jsonb_agg(
                to_jsonb(i) ORDER BY i.record_id
            )
            FROM public.inventory_items i
            WHERE i.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'balances', (
            SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id)
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'movements', (
            SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id)
            FROM public.inventory_stock_movements m
            WHERE m.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'transfers', (
            SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id)
            FROM public.inventory_stock_transfers t
            WHERE t.workspace_id =
                pg_temp.qa_id(p_workspace)
        ),

        'reversals', (
            SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id)
            FROM public.inventory_stock_reversals r
            WHERE r.workspace_id =
                pg_temp.qa_id(p_workspace)
        )

    );
$$;


-- ============================================================
-- SECTION 6: EMPTY WORKSPACE INITIALIZATION
-- ============================================================

INSERT INTO qa_018_results
VALUES (
    'workspace_a_first',
    pg_temp.qa_initialize('workspace_a')
);


DO $$
DECLARE
    v_workspace uuid := pg_temp.qa_id('workspace_a');
    v_result jsonb :=
        pg_temp.qa_result('workspace_a_first');
    v_summary jsonb := v_result->'summary';
BEGIN

    PERFORM pg_temp.assert_true(
        (v_result->>'replayed')::boolean = false,
        'Initial request is not a replay'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'categoriesCreated')::integer = 11,
        'Eleven default categories created'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'unitsCreated')::integer = 17,
        'Seventeen default measurement units created'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'warehousesCreated')::integer = 1,
        'Default warehouse created'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'locationsCreated')::integer = 1,
        'Default storage location created'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'profilesCreated')::integer = 11,
        'Eleven material profiles created'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'profileVersionsCreated')::integer = 11,
        'Eleven initial profile versions created'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'profilesPreserved')::integer = 0
        AND
        (v_summary->>'profilesSkipped')::integer = 0,
        'No missing or skipped defaults'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.inventory_categories
            WHERE workspace_id = v_workspace
        ) = 11,
        'Actual category count verified'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.inventory_units
            WHERE workspace_id = v_workspace
        ) = 17,
        'Actual measurement unit count verified'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.opossum_records
            WHERE workspace_id = v_workspace
              AND module_key = 'inventory'
              AND record_type = 'material_profile'
              AND lifecycle_status = 'active'
        ) = 11,
        'Central material profile identities verified'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.inventory_material_profiles
            WHERE workspace_id = v_workspace
        ) = 11,
        'Actual material profile count verified'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.inventory_material_profile_versions
            WHERE workspace_id = v_workspace
              AND version_number = 1
        ) = 11,
        'Actual profile version count verified'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.inventory_workspace_initializations
            WHERE workspace_id = v_workspace
        ) = 1,
        'One initialization history record created'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.opossum_audit_log
            WHERE workspace_id = v_workspace
              AND action = 'inventory.workspace.initialized'
              AND module_key = 'inventory'
        ) = 1,
        'One initialization audit created'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_warehouses w
            JOIN public.inventory_locations l
              ON l.workspace_id = w.workspace_id
             AND l.warehouse_id = w.id
            WHERE w.workspace_id = v_workspace
              AND w.code = 'MAIN'
              AND w.name = 'Main Warehouse'
              AND l.code = 'GENERAL'
              AND l.name = 'General Storage'
              AND w.archived_at IS NULL
              AND l.archived_at IS NULL
        ),
        'Default warehouse and location relationship verified'
    );

END;
$$;


-- ============================================================
-- SECTION 7: MATERIAL PROFILE TEMPLATE VERIFICATION
-- ============================================================

DO $$
BEGIN

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.inventory_default_material_templates()
        ) = 11,
        'Template catalog contains eleven templates'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_material_profiles p
            JOIN public.inventory_material_profile_versions v
              ON v.workspace_id = p.workspace_id
             AND v.profile_id = p.record_id
             AND v.version_number = 1
            JOIN public.inventory_categories c
              ON c.workspace_id = v.workspace_id
             AND c.id = v.category_id
            JOIN public.inventory_units u
              ON u.workspace_id = v.workspace_id
             AND u.id = v.output_unit_id
            JOIN public.inventory_default_material_templates() t
              ON t.template_key = p.template_key
            WHERE p.workspace_id =
                pg_temp.qa_id('workspace_a')
              AND (
                  p.name IS DISTINCT FROM t.profile_name

                  OR v.profile_name_snapshot
                     IS DISTINCT FROM t.profile_name

                  OR v.formula
                     IS DISTINCT FROM t.formula

                  OR v.field_definitions
                     IS DISTINCT FROM t.field_definitions

                  OR v.description
                     IS DISTINCT FROM t.profile_description

                  OR c.name
                     IS DISTINCT FROM t.category_name

                  OR u.code
                     IS DISTINCT FROM t.unit_code
              )
        ),
        'Stored profiles match default template catalog'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM (
                VALUES
                    ('rough-lumber', 'A * B * C / 12'),
                    ('hardwood-slab', 'A * (B + C) * D / 24'),
                    ('sheet-goods', 'A * B'),
                    ('steel-tubing', 'A'),
                    ('steel-bar', 'A'),
                    ('sheet-metal', 'A * B'),
                    ('fabric', 'A * B'),
                    ('hardware', ''),
                    ('finishes', ''),
                    ('finished-product', ''),
                    ('manual', '')
            ) AS expected(template_key, formula)
            LEFT JOIN public.inventory_default_material_templates() t
              ON t.template_key = expected.template_key
            WHERE t.template_key IS NULL
               OR t.formula IS DISTINCT FROM expected.formula
        ),
        'Original eleven material formulas preserved'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_default_material_templates()
            WHERE template_key = 'rough-lumber'
              AND field_definitions = '[
                  {"key":"A","label":"Thickness","unit":"in","required":true},
                  {"key":"B","label":"Width","unit":"in","required":true},
                  {"key":"C","label":"Length","unit":"ft","required":true}
              ]'::jsonb
        ),
        'Rough lumber measurement definitions verified'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_default_material_templates()
            WHERE template_key = 'hardwood-slab'
              AND field_definitions = '[
                  {"key":"A","label":"Thickness","unit":"in","required":true},
                  {"key":"B","label":"Minimum width","unit":"in","required":true},
                  {"key":"C","label":"Maximum width","unit":"in","required":true},
                  {"key":"D","label":"Length","unit":"ft","required":true}
              ]'::jsonb
        ),
        'Live-edge slab measurement definitions verified'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.inventory_default_material_templates()
            WHERE formula = ''
              AND field_definitions = '[]'::jsonb
        ) = 4,
        'Four manual quantity templates verified'
    );

END;
$$;


-- ============================================================
-- SECTION 8: IDEMPOTENCY AND ADMINISTRATIVE REPLAY
-- ============================================================

DO $$
DECLARE
    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

    v_original jsonb :=
        pg_temp.qa_result('workspace_a_first');

    v_replay jsonb;
BEGIN

    v_replay :=
        pg_temp.qa_initialize('workspace_a');

    PERFORM pg_temp.assert_true(
        v_replay =
            (v_original || '{"replayed":true}'::jsonb),
        'Owner receives original initialization result'
    );

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_a') = v_before,
        'Owner replay creates no duplicate records'
    );

    v_replay :=
        pg_temp.qa_initialize('workspace_a', 'admin');

    PERFORM pg_temp.assert_true(
        v_replay =
            (v_original || '{"replayed":true}'::jsonb),
        'Administrator receives original initialization result'
    );

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_a') = v_before,
        'Administrator replay creates no duplicate records'
    );

END;
$$;


-- ============================================================
-- SECTION 9: PRESERVE POST-INITIALIZATION CUSTOMIZATION
-- ============================================================

UPDATE public.inventory_categories
SET description = 'Customized lumber category'
WHERE workspace_id = pg_temp.qa_id('workspace_a')
  AND name = 'Lumber';

UPDATE public.inventory_units
SET name = 'Custom Board Foot'
WHERE workspace_id = pg_temp.qa_id('workspace_a')
  AND code = 'board ft';

UPDATE public.inventory_warehouses
SET name = 'Customized Workshop'
WHERE workspace_id = pg_temp.qa_id('workspace_a')
  AND code = 'MAIN';

UPDATE public.inventory_locations
SET archived_at = clock_timestamp()
WHERE workspace_id = pg_temp.qa_id('workspace_a')
  AND code = 'GENERAL';

UPDATE public.inventory_material_profiles
SET name = 'Custom Lumber Calculator'
WHERE workspace_id = pg_temp.qa_id('workspace_a')
  AND template_key = 'rough-lumber';

UPDATE public.opossum_records
SET lifecycle_status = 'archived',
    archived_at = clock_timestamp()
WHERE id = (
    SELECT record_id
    FROM public.inventory_material_profiles
    WHERE workspace_id = pg_temp.qa_id('workspace_a')
      AND template_key = 'manual'
);


DO $$
DECLARE
    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');
BEGIN

    PERFORM pg_temp.qa_initialize('workspace_a');

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_a') = v_before,
        'Replay preserves renamed and archived configuration'
    );

END;
$$;


-- ============================================================
-- SECTION 10: PREEXISTING CONFIGURATION FIXTURES
-- ============================================================

-- Workspace B already contains customized defaults.

INSERT INTO public.inventory_categories (
    id,
    workspace_id,
    name,
    description
)
VALUES (
    pg_temp.qa_id('custom_category'),
    pg_temp.qa_id('workspace_b'),
    'Lumber',
    'Existing customized lumber category'
);


INSERT INTO public.inventory_categories (
    id,
    workspace_id,
    name,
    archived_at
)
VALUES (
    pg_temp.qa_id('archived_category'),
    pg_temp.qa_id('workspace_b'),
    'Metals',
    clock_timestamp()
);


INSERT INTO public.inventory_units (
    id,
    workspace_id,
    code,
    name
)
VALUES (
    pg_temp.qa_id('custom_unit'),
    pg_temp.qa_id('workspace_b'),
    'board ft',
    'Existing Custom Board Foot'
);


INSERT INTO public.inventory_units (
    id,
    workspace_id,
    code,
    name,
    archived_at
)
VALUES (
    pg_temp.qa_id('archived_unit'),
    pg_temp.qa_id('workspace_b'),
    'gallon',
    'Archived Gallon',
    clock_timestamp()
);


INSERT INTO public.inventory_warehouses (
    id,
    workspace_id,
    code,
    name,
    archived_at
)
VALUES (
    pg_temp.qa_id('archived_warehouse'),
    pg_temp.qa_id('workspace_b'),
    'MAIN',
    'Retired Warehouse',
    clock_timestamp()
);


-- Create an existing customized rough lumber profile.

INSERT INTO public.opossum_records (
    id,
    workspace_id,
    module_key,
    record_type,
    created_by
)
VALUES (
    pg_temp.qa_id('custom_profile'),
    pg_temp.qa_id('workspace_b'),
    'inventory',
    'material_profile',
    pg_temp.qa_id('owner')
);


INSERT INTO public.inventory_material_profiles (
    record_id,
    workspace_id,
    name,
    template_key
)
VALUES (
    pg_temp.qa_id('custom_profile'),
    pg_temp.qa_id('workspace_b'),
    'My Custom Lumber Profile',
    'rough-lumber'
);


INSERT INTO public.inventory_material_profile_versions (
    workspace_id,
    profile_id,
    version_number,
    profile_name_snapshot,
    category_id,
    output_unit_id,
    description,
    field_definitions,
    formula
)
VALUES (
    pg_temp.qa_id('workspace_b'),
    pg_temp.qa_id('custom_profile'),
    1,
    'My Custom Lumber Profile',
    pg_temp.qa_id('custom_category'),
    pg_temp.qa_id('custom_unit'),
    'Existing custom measurement rules',
    '[
        {"key":"A","label":"Custom Dimension","unit":"ft","required":true}
    ]'::jsonb,
    'A * 2'
);


-- Establish an archived slab profile.

INSERT INTO public.opossum_records (
    id,
    workspace_id,
    module_key,
    record_type,
    created_by,
    lifecycle_status,
    archived_at
)
VALUES (
    pg_temp.qa_id('archived_profile'),
    pg_temp.qa_id('workspace_b'),
    'inventory',
    'material_profile',
    pg_temp.qa_id('owner'),
    'archived',
    clock_timestamp()
);


INSERT INTO public.inventory_material_profiles (
    record_id,
    workspace_id,
    name,
    template_key
)
VALUES (
    pg_temp.qa_id('archived_profile'),
    pg_temp.qa_id('workspace_b'),
    'Retired Slab Profile',
    'hardwood-slab'
);


INSERT INTO public.inventory_material_profile_versions (
    workspace_id,
    profile_id,
    version_number,
    profile_name_snapshot,
    category_id,
    output_unit_id,
    description,
    field_definitions,
    formula
)
VALUES (
    pg_temp.qa_id('workspace_b'),
    pg_temp.qa_id('archived_profile'),
    1,
    'Retired Slab Profile',
    pg_temp.qa_id('custom_category'),
    pg_temp.qa_id('custom_unit'),
    'Archived custom measurement rules',
    '[]'::jsonb,
    ''
);


-- ============================================================
-- SECTION 11: INITIALIZE EXISTING CUSTOM CONFIGURATION
-- ============================================================

INSERT INTO qa_018_results
VALUES (
    'workspace_b_first',
    pg_temp.qa_initialize('workspace_b', 'admin')
);


DO $$
DECLARE
    v_workspace uuid := pg_temp.qa_id('workspace_b');
    v_summary jsonb :=
        pg_temp.qa_result('workspace_b_first')->'summary';
BEGIN

    PERFORM pg_temp.assert_true(
        (v_summary->>'categoriesCreated')::integer = 9,
        'Existing categories preserved during initialization'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'unitsCreated')::integer = 15,
        'Existing measurement units preserved'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'warehousesCreated')::integer = 0,
        'Existing archived warehouse not duplicated'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'locationsCreated')::integer = 0,
        'No default location created in archived warehouse'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'profilesPreserved')::integer = 2,
        'Customized and archived profiles preserved'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'profilesSkipped')::integer = 4,
        'Templates with archived dependencies skipped'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'profilesCreated')::integer = 5,
        'Only eligible missing templates created'
    );

    PERFORM pg_temp.assert_true(
        (v_summary->>'profileVersionsCreated')::integer = 5,
        'Only new profiles receive initial versions'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_categories
            WHERE id = pg_temp.qa_id('custom_category')
              AND description =
                  'Existing customized lumber category'
        ),
        'Original category description preserved'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_categories
            WHERE id = pg_temp.qa_id('archived_category')
              AND archived_at IS NOT NULL
        ),
        'Archived category remains archived'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_units
            WHERE id = pg_temp.qa_id('custom_unit')
              AND name = 'Existing Custom Board Foot'
        ),
        'Customized measurement unit name preserved'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_units
            WHERE id = pg_temp.qa_id('archived_unit')
              AND archived_at IS NOT NULL
        ),
        'Archived measurement unit remains archived'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_warehouses
            WHERE id = pg_temp.qa_id('archived_warehouse')
              AND name = 'Retired Warehouse'
              AND archived_at IS NOT NULL
        ),
        'Archived warehouse configuration preserved'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.inventory_material_profile_versions
            WHERE workspace_id = v_workspace
              AND profile_id =
                  pg_temp.qa_id('custom_profile')
              AND version_number = 1
              AND formula = 'A * 2'
        ),
        'Existing custom material formula preserved'
    );

    PERFORM pg_temp.assert_true(
        EXISTS (
            SELECT 1
            FROM public.opossum_records
            WHERE id = pg_temp.qa_id('archived_profile')
              AND lifecycle_status = 'archived'
              AND archived_at IS NOT NULL
        ),
        'Archived material profile remains archived'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT initialized_by
            FROM public.inventory_workspace_initializations
            WHERE workspace_id = v_workspace
        ) = pg_temp.qa_id('admin'),
        'Administrator can initialize an independent workspace'
    );

END;
$$;


-- ============================================================
-- SECTION 12: WORKSPACE ISOLATION
-- ============================================================

DO $$
DECLARE
    v_a_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

    v_b_before jsonb :=
        pg_temp.qa_snapshot('workspace_b');
BEGIN

    PERFORM pg_temp.qa_initialize('workspace_c');

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_a') = v_a_before,
        'Independent initialization preserves Workspace A'
    );

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_b') = v_b_before,
        'Independent initialization preserves Workspace B'
    );

    PERFORM pg_temp.assert_true(
        (
            SELECT count(*)
            FROM public.inventory_material_profiles
            WHERE workspace_id =
                pg_temp.qa_id('workspace_c')
        ) = 11,
        'Independent workspace receives its own profiles'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_material_profile_versions v
            JOIN public.inventory_categories c
              ON c.id = v.category_id
            JOIN public.inventory_units u
              ON u.id = v.output_unit_id
            WHERE v.workspace_id =
                pg_temp.qa_id('workspace_c')
              AND (
                  c.workspace_id <> v.workspace_id
                  OR u.workspace_id <> v.workspace_id
              )
        ),
        'Profile dependencies remain workspace-isolated'
    );

END;
$$;


-- ============================================================
-- SECTION 13: AUTHORIZATION REGRESSION TESTS
-- ============================================================

DO $$
DECLARE
    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');

    v_d_before jsonb :=
        pg_temp.qa_snapshot('workspace_d');
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Manager cannot initialize Inventory',
        '42501',
        'SELECT pg_temp.qa_initialize(
            ''workspace_a'', ''manager''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Member cannot initialize Inventory',
        '42501',
        'SELECT pg_temp.qa_initialize(
            ''workspace_a'', ''member''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Viewer cannot initialize Inventory',
        '42501',
        'SELECT pg_temp.qa_initialize(
            ''workspace_a'', ''viewer''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Outsider cannot initialize foreign workspace',
        '42501',
        'SELECT pg_temp.qa_initialize(
            ''workspace_a'', ''outsider''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Outsider cannot initialize empty foreign workspace',
        '42501',
        'SELECT pg_temp.qa_initialize(
            ''workspace_d'', ''outsider''
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Missing session rejected',
        '28000',
        'SELECT public.initialize_inventory_workspace(
            pg_temp.qa_id(''workspace_a''),
            pg_temp.qa_id(''owner''),
            NULL
        )'
    );

    PERFORM pg_temp.expect_rejection(
        'Mismatched user and session rejected',
        '28000',
        'SELECT public.initialize_inventory_workspace(
            pg_temp.qa_id(''workspace_a''),
            pg_temp.qa_id(''owner''),
            pg_temp.qa_id(''admin_session'')
        )'
    );


    -- Revoke administrator session.

    UPDATE public.user_sessions
    SET revoked_at = clock_timestamp()
    WHERE id = pg_temp.qa_id('admin_session');

    PERFORM pg_temp.expect_rejection(
        'Revoked session rejected',
        '28000',
        'SELECT pg_temp.qa_initialize(
            ''workspace_a'', ''admin''
        )'
    );

    UPDATE public.user_sessions
    SET revoked_at = NULL
    WHERE id = pg_temp.qa_id('admin_session');


    -- Expire administrator session.

   UPDATE public.user_sessions
SET
    created_at = clock_timestamp() - interval '2 hours',
    last_seen_at = clock_timestamp() - interval '90 minutes',
    expires_at = clock_timestamp() - interval '1 hour'
WHERE id = pg_temp.qa_id('admin_session');

    PERFORM pg_temp.expect_rejection(
        'Expired session rejected',
        '28000',
        'SELECT pg_temp.qa_initialize(
            ''workspace_a'', ''admin''
        )'
    );

    UPDATE public.user_sessions
    SET expires_at = clock_timestamp() + interval '1 hour'
    WHERE id = pg_temp.qa_id('admin_session');


    -- Suspend administrator membership.

    UPDATE public.workspace_members
    SET status = 'suspended'
    WHERE workspace_id = pg_temp.qa_id('workspace_a')
      AND user_id = pg_temp.qa_id('admin');

    PERFORM pg_temp.expect_rejection(
        'Suspended administrator rejected',
        '42501',
        'SELECT pg_temp.qa_initialize(
            ''workspace_a'', ''admin''
        )'
    );

    UPDATE public.workspace_members
    SET status = 'active'
    WHERE workspace_id = pg_temp.qa_id('workspace_a')
      AND user_id = pg_temp.qa_id('admin');


    -- Disable administrator account.

    UPDATE public.users
    SET status = 'disabled'
    WHERE id = pg_temp.qa_id('admin');

    PERFORM pg_temp.expect_rejection(
        'Disabled administrator rejected',
        '42501',
        'SELECT pg_temp.qa_initialize(
            ''workspace_a'', ''admin''
        )'
    );

    UPDATE public.users
    SET status = 'active'
    WHERE id = pg_temp.qa_id('admin');


    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_a') = v_before,
        'Authorization failures preserve initialized workspace'
    );

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_d') = v_d_before,
        'Unauthorized initialization creates no configuration'
    );

END;
$$;


-- ============================================================
-- SECTION 14: FORCED PROFILE CREATION FAILURE
-- ============================================================

CREATE FUNCTION public.inventory_018_qa_fail_profile()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN

    IF NEW.workspace_id = pg_temp.qa_id('workspace_d')
       AND NEW.template_key = 'steel-tubing'
    THEN

        RAISE EXCEPTION
            'QA forced material profile creation failure'
            USING ERRCODE = 'P0001';

    END IF;

    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_018_qa_fail_profile
BEFORE INSERT
ON public.inventory_material_profiles
FOR EACH ROW
EXECUTE FUNCTION public.inventory_018_qa_fail_profile();


DO $$
DECLARE
    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_d');
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Forced material profile creation failure',
        'P0001',
        'SELECT pg_temp.qa_initialize(''workspace_d'')'
    );

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_d') = v_before,
        'Profile failure rolls back all initialization records'
    );

END;
$$;


DROP TRIGGER inventory_018_qa_fail_profile
ON public.inventory_material_profiles;

DROP FUNCTION public.inventory_018_qa_fail_profile();


-- ============================================================
-- SECTION 15: FORCED INITIALIZATION AUDIT FAILURE
-- ============================================================

CREATE FUNCTION public.inventory_018_qa_fail_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN

    IF NEW.workspace_id = pg_temp.qa_id('workspace_d')
       AND NEW.module_key = 'inventory'
       AND NEW.action = 'inventory.workspace.initialized'
    THEN

        RAISE EXCEPTION
            'QA forced initialization audit failure'
            USING ERRCODE = 'P0001';

    END IF;

    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_018_qa_fail_audit
BEFORE INSERT
ON public.opossum_audit_log
FOR EACH ROW
EXECUTE FUNCTION public.inventory_018_qa_fail_audit();


DO $$
DECLARE
    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_d');
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Forced initialization audit failure',
        'P0001',
        'SELECT pg_temp.qa_initialize(''workspace_d'')'
    );

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_d') = v_before,
        'Audit failure rolls back the entire initialization'
    );

END;
$$;


DROP TRIGGER inventory_018_qa_fail_audit
ON public.opossum_audit_log;

DROP FUNCTION public.inventory_018_qa_fail_audit();


-- Retry after both deliberately induced failures.

INSERT INTO qa_018_results
VALUES (
    'workspace_d_recovery',
    pg_temp.qa_initialize('workspace_d')
);


SELECT pg_temp.assert_true(
    (
        pg_temp.qa_result(
            'workspace_d_recovery'
        )->'summary'->>'profilesCreated'
    )::integer = 11,
    'Initialization succeeds after failed attempts'
);


-- ============================================================
-- SECTION 16: INITIALIZATION HISTORY IMMUTABILITY
-- ============================================================

DO $$
DECLARE
    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_a');
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Initialization history cannot be updated',
        '55000',
        'UPDATE public.inventory_workspace_initializations
         SET template_version = 99
         WHERE workspace_id =
             pg_temp.qa_id(''workspace_a'')'
    );

    PERFORM pg_temp.expect_rejection(
        'Initialization history cannot be deleted',
        '55000',
        'DELETE FROM public.inventory_workspace_initializations
         WHERE workspace_id =
             pg_temp.qa_id(''workspace_a'')'
    );

    PERFORM pg_temp.expect_rejection(
        'Initialization history cannot be truncated',
        '55000',
        'TRUNCATE public.inventory_workspace_initializations'
    );

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_a') = v_before,
        'Initialization history remains unchanged'
    );

END;
$$;

-- ============================================================
-- SECTION 16A: CONTROLLED INITIALIZATION HISTORY INSERTION
-- ============================================================

DO $$
DECLARE
    v_before jsonb :=
        pg_temp.qa_snapshot('workspace_e');
BEGIN

    PERFORM pg_temp.expect_rejection(
        'Direct initialization history insertion rejected',
        '55000',
        'INSERT INTO public.inventory_workspace_initializations (
            workspace_id,
            initialization_id,
            template_version,
            initialized_by,
            initialized_at,
            initialization_summary
        )
        VALUES (
            pg_temp.qa_id(''workspace_e''),
            gen_random_uuid(),
            1,
            pg_temp.qa_id(''owner''),
            clock_timestamp(),
            ''{}''::jsonb
        )'
    );

    PERFORM pg_temp.assert_true(
        pg_temp.qa_snapshot('workspace_e') = v_before,
        'Unauthorized insertion preserves untouched workspace'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_initialization_authorizations
        ),
        'No residual initialization authorizations'
    );

END;
$$;
-- ============================================================
-- SECTION 17: FINAL DATABASE RECONCILIATION
-- ============================================================

DO $$
DECLARE
    v_workspaces uuid[] := ARRAY[
        pg_temp.qa_id('workspace_a'),
        pg_temp.qa_id('workspace_b'),
        pg_temp.qa_id('workspace_c'),
        pg_temp.qa_id('workspace_d'),
        pg_temp.qa_id('workspace_e')
    ];

    v_categories integer;
    v_units integer;
    v_warehouses integer;
    v_locations integer;
    v_records integer;
    v_profiles integer;
    v_versions integer;
    v_initializations integer;
    v_audits integer;
BEGIN

    SELECT count(*) INTO v_categories
    FROM public.inventory_categories
    WHERE workspace_id = ANY(v_workspaces);

    SELECT count(*) INTO v_units
    FROM public.inventory_units
    WHERE workspace_id = ANY(v_workspaces);

    SELECT count(*) INTO v_warehouses
    FROM public.inventory_warehouses
    WHERE workspace_id = ANY(v_workspaces);

    SELECT count(*) INTO v_locations
    FROM public.inventory_locations
    WHERE workspace_id = ANY(v_workspaces);

    SELECT count(*) INTO v_records
    FROM public.opossum_records
    WHERE workspace_id = ANY(v_workspaces)
      AND module_key = 'inventory';

    SELECT count(*) INTO v_profiles
    FROM public.inventory_material_profiles
    WHERE workspace_id = ANY(v_workspaces);

    SELECT count(*) INTO v_versions
    FROM public.inventory_material_profile_versions
    WHERE workspace_id = ANY(v_workspaces);

    SELECT count(*) INTO v_initializations
    FROM public.inventory_workspace_initializations
    WHERE workspace_id = ANY(v_workspaces);

    SELECT count(*) INTO v_audits
    FROM public.opossum_audit_log
    WHERE workspace_id = ANY(v_workspaces)
      AND module_key = 'inventory'
      AND action = 'inventory.workspace.initialized';


    PERFORM pg_temp.assert_true(
        v_categories = 44,
        'Final category count reconciled'
    );

    PERFORM pg_temp.assert_true(
        v_units = 68,
        'Final measurement unit count reconciled'
    );

    PERFORM pg_temp.assert_true(
        v_warehouses = 4,
        'Final warehouse count reconciled'
    );

    PERFORM pg_temp.assert_true(
        v_locations = 3,
        'Final storage location count reconciled'
    );

    PERFORM pg_temp.assert_true(
        v_records = 40,
        'Final central record count reconciled'
    );

    PERFORM pg_temp.assert_true(
        v_profiles = 40,
        'Final material profile count reconciled'
    );

    PERFORM pg_temp.assert_true(
        v_versions = 40,
        'Final material profile version count reconciled'
    );

    PERFORM pg_temp.assert_true(
        v_initializations = 4,
        'Exactly four workspaces initialized'
    );

    PERFORM pg_temp.assert_true(
        v_audits = v_initializations,
        'Exactly one initialization audit per workspace'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_workspace_initializations
            WHERE workspace_id =
                pg_temp.qa_id('workspace_e')
        ),
        'Uninitialized workspace remains untouched'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_items
            WHERE workspace_id = ANY(v_workspaces)
        ),
        'Initialization creates no fictional inventory items'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances
            WHERE workspace_id = ANY(v_workspaces)
        ),
        'Initialization creates no stock balances'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_stock_movements
            WHERE workspace_id = ANY(v_workspaces)
        ),
        'Initialization creates no stock movements'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_stock_transfers
            WHERE workspace_id = ANY(v_workspaces)
        ),
        'Initialization creates no transfers'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_stock_reversals
            WHERE workspace_id = ANY(v_workspaces)
        ),
        'Initialization creates no reversals'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_post_authorizations
        )
        AND NOT EXISTS (
            SELECT 1
            FROM public.inventory_operation_authorizations
        ),
        'No residual transaction authorizations'
    );

    PERFORM pg_temp.assert_true(
        NOT EXISTS (
            SELECT 1
            FROM public.inventory_initialization_authorizations
        ),
        'Initialization authorization cleanup verified'
    );
    RAISE NOTICE '==========================================';
    RAISE NOTICE 'MIGRATION 018 REGRESSION RESULTS';
    RAISE NOTICE '==========================================';
    RAISE NOTICE 'Initialized workspaces: %', v_initializations;
    RAISE NOTICE 'Categories: %', v_categories;
    RAISE NOTICE 'Measurement units: %', v_units;
    RAISE NOTICE 'Warehouses: %', v_warehouses;
    RAISE NOTICE 'Storage locations: %', v_locations;
    RAISE NOTICE 'Central records: %', v_records;
    RAISE NOTICE 'Material profiles: %', v_profiles;
    RAISE NOTICE 'Profile versions: %', v_versions;
    RAISE NOTICE 'Initialization audits: %', v_audits;
    RAISE NOTICE 'Stock movements created: 0';
    RAISE NOTICE '==========================================';

END;
$$;


-- ============================================================
-- SECTION 18: PRESERVE BASELINE BEFORE ROLLBACK
-- ============================================================

SELECT
    workspaces AS baseline_workspaces,
    users AS baseline_users,
    records AS baseline_records,
    categories AS baseline_categories,
    units AS baseline_units,
    warehouses AS baseline_warehouses,
    locations AS baseline_locations,
    profiles AS baseline_profiles,
    versions AS baseline_versions,
    items AS baseline_items,
    balances AS baseline_balances,
    movements AS baseline_movements,
    transfers AS baseline_transfers,
    reversals AS baseline_reversals,
    audits AS baseline_audits,
    migrations AS baseline_migrations
FROM pg_temp.qa_018_baseline
\gset


-- ============================================================
-- SECTION 19: FINAL ROLLBACK
-- ============================================================

ROLLBACK;


-- ============================================================
-- SECTION 20: ORIGINAL DATABASE BASELINE VERIFICATION
-- ============================================================

SELECT (

    current_database() = 'opossum_dev_migration_test'

    AND to_regclass(
        'public.inventory_workspace_initializations'
    ) IS NULL
    AND to_regclass(
        'public.inventory_initialization_authorizations'
    ) IS NULL

    AND to_regprocedure(
        'public.guard_inventory_initialization_insert()'
    ) IS NULL
    AND to_regprocedure(
        'public.initialize_inventory_workspace(uuid,uuid,uuid)'
    ) IS NULL

    AND to_regprocedure(
        'public.authorize_inventory_initialization(uuid,uuid,uuid)'
    ) IS NULL

    AND to_regprocedure(
        'public.inventory_default_material_templates()'
    ) IS NULL

    AND to_regprocedure(
        'public.inventory_018_qa_fail_profile()'
    ) IS NULL

    AND to_regprocedure(
        'public.inventory_018_qa_fail_audit()'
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
        SELECT count(*) FROM public.inventory_material_profiles
    ) = :baseline_profiles

    AND (
        SELECT count(*)
        FROM public.inventory_material_profile_versions
    ) = :baseline_versions

    AND (
        SELECT count(*) FROM public.inventory_items
    ) = :baseline_items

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
        WHERE version = '018'
    )

) AS baseline_restored
\gset


\if :baseline_restored

    \echo PASS: Original database baseline restored.
    \echo PASS: Migration 018 and QA fixtures rolled back.
    \echo SUCCESS: Migration 018 regression tests completed.

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'FAIL: Original database baseline not restored.';

    END;
    $$;

\endif