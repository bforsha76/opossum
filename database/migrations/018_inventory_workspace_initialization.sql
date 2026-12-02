-- ============================================================
-- OPOSSUM CORE
-- Migration 018: Inventory Workspace Initialization
--
-- Explicit, authenticated, transactional workspace initialization.
-- No automatic seeding of existing workspaces.
-- No stock postings or cross-module business integration.
-- ============================================================


-- ============================================================
-- SECTION 1: WORKSPACE INITIALIZATION HISTORY
-- ============================================================

CREATE TABLE public.inventory_workspace_initializations (
    workspace_id uuid PRIMARY KEY
        REFERENCES public.workspaces(id)
        ON DELETE RESTRICT,

    initialization_id uuid NOT NULL UNIQUE
        DEFAULT gen_random_uuid(),

    template_version integer NOT NULL DEFAULT 1
        CHECK (template_version > 0),

    initialized_by uuid NOT NULL,

    initialized_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    initialization_summary jsonb NOT NULL
        CHECK (
            jsonb_typeof(initialization_summary) = 'object'
        ),

    FOREIGN KEY (workspace_id, initialized_by)
        REFERENCES public.workspace_members(
            workspace_id,
            user_id
        )
        ON DELETE RESTRICT
);

REVOKE ALL ON TABLE
    public.inventory_workspace_initializations
FROM PUBLIC;

-- ============================================================
-- SECTION 1A: TRANSACTION-SCOPED INITIALIZATION AUTHORIZATION
-- ============================================================

CREATE TABLE public.inventory_initialization_authorizations (
    transaction_id xid8 NOT NULL,

    workspace_id uuid NOT NULL,

    initialization_id uuid NOT NULL,

    actor_user_id uuid NOT NULL,

    PRIMARY KEY (
        transaction_id,
        workspace_id,
        initialization_id
    ),

    FOREIGN KEY (workspace_id, actor_user_id)
        REFERENCES public.workspace_members(
            workspace_id,
            user_id
        )
        ON DELETE RESTRICT
);

REVOKE ALL ON TABLE
    public.inventory_initialization_authorizations
FROM PUBLIC;
-- ============================================================
-- SECTION 2: INITIALIZATION HISTORY PROTECTION
-- ============================================================

CREATE TRIGGER inventory_initialization_immutable
BEFORE UPDATE OR DELETE
ON public.inventory_workspace_initializations
FOR EACH ROW
EXECUTE FUNCTION public.reject_inventory_history_mutation();

CREATE TRIGGER inventory_initialization_no_truncate
BEFORE TRUNCATE
ON public.inventory_workspace_initializations
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_inventory_history_mutation();

-- ============================================================
-- SECTION 2A: CONTROLLED INITIALIZATION HISTORY INSERTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_initialization_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_initialization_authorizations a
        WHERE a.transaction_id = pg_current_xact_id()
          AND a.workspace_id = NEW.workspace_id
          AND a.initialization_id = NEW.initialization_id
          AND a.actor_user_id = NEW.initialized_by
    )
    THEN

        RAISE EXCEPTION
            'Inventory initialization history requires an authorized initialization operation.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$$;

REVOKE ALL ON FUNCTION
    public.guard_inventory_initialization_insert()
FROM PUBLIC;


CREATE TRIGGER inventory_initialization_controlled_insert
BEFORE INSERT
ON public.inventory_workspace_initializations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_initialization_insert();
-- ============================================================
-- SECTION 3: INITIALIZATION AUTHORIZATION
-- ============================================================

CREATE FUNCTION public.authorize_inventory_initialization(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
    v_session_expires timestamptz;
    v_role text;
BEGIN

    IF p_workspace_id IS NULL
       OR p_actor_user_id IS NULL
       OR p_session_id IS NULL
    THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;

    SELECT s.expires_at
    INTO v_session_expires
    FROM public.user_sessions s
    WHERE s.id = p_session_id
      AND s.user_id = p_actor_user_id
      AND s.revoked_at IS NULL
      AND s.expires_at > clock_timestamp()
    FOR SHARE OF s;

    IF NOT FOUND
       OR v_session_expires <= clock_timestamp()
    THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;

    SELECT wm.role
    INTO v_role
    FROM public.workspace_members wm
    JOIN public.workspaces w
      ON w.id = wm.workspace_id
    JOIN public.users u
      ON u.id = wm.user_id
    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = p_actor_user_id
      AND wm.status = 'active'
      AND w.status = 'active'
      AND u.status = 'active'
    FOR SHARE OF wm, w, u;

    IF NOT FOUND
       OR v_role NOT IN ('owner', 'admin')
    THEN
        RAISE EXCEPTION
            'Inventory initialization requires an owner or administrator.'
            USING ERRCODE = '42501';
    END IF;

    IF v_session_expires <= clock_timestamp()
    THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;

    RETURN v_session_expires;

END;
$$;

REVOKE ALL ON FUNCTION
    public.authorize_inventory_initialization(
        uuid, uuid, uuid
    )
FROM PUBLIC;


-- ============================================================
-- SECTION 4: DEFAULT MATERIAL PROFILE TEMPLATE CATALOG
-- ============================================================

CREATE FUNCTION public.inventory_default_material_templates()
RETURNS TABLE (
    template_key text,
    profile_name text,
    category_name text,
    unit_code text,
    profile_description text,
    field_definitions jsonb,
    formula text
)
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
    VALUES

    (
        'rough-lumber',
        'Rough Lumber',
        'Lumber',
        'board ft',
        'Calculate board feet from actual thickness, width, and length.',
        '[
            {
                "key":"A",
                "label":"Thickness",
                "unit":"in",
                "required":true
            },
            {
                "key":"B",
                "label":"Width",
                "unit":"in",
                "required":true
            },
            {
                "key":"C",
                "label":"Length",
                "unit":"ft",
                "required":true
            }
        ]'::jsonb,
        'A * B * C / 12'
    ),

    (
        'hardwood-slab',
        'Live-Edge Slab',
        'Slabs',
        'board ft',
        'Uses the average of minimum and maximum measured widths.',
        '[
            {
                "key":"A",
                "label":"Thickness",
                "unit":"in",
                "required":true
            },
            {
                "key":"B",
                "label":"Minimum width",
                "unit":"in",
                "required":true
            },
            {
                "key":"C",
                "label":"Maximum width",
                "unit":"in",
                "required":true
            },
            {
                "key":"D",
                "label":"Length",
                "unit":"ft",
                "required":true
            }
        ]'::jsonb,
        'A * (B + C) * D / 24'
    ),

    (
        'sheet-goods',
        'Plywood / Sheet Goods',
        'Sheet Goods',
        'square ft',
        'Surface area in square feet; thickness is stored as a specification.',
        '[
            {
                "key":"A",
                "label":"Width",
                "unit":"ft",
                "required":true
            },
            {
                "key":"B",
                "label":"Length",
                "unit":"ft",
                "required":true
            },
            {
                "key":"C",
                "label":"Thickness",
                "unit":"in",
                "required":false
            }
        ]'::jsonb,
        'A * B'
    ),

    (
        'steel-tubing',
        'Steel Tubing',
        'Metals',
        'linear ft',
        'Track footage; cross-section and wall are optional specifications.',
        '[
            {
                "key":"A",
                "label":"Length",
                "unit":"ft",
                "required":true
            },
            {
                "key":"B",
                "label":"Profile width",
                "unit":"in",
                "required":false
            },
            {
                "key":"C",
                "label":"Profile height",
                "unit":"in",
                "required":false
            },
            {
                "key":"D",
                "label":"Wall thickness",
                "unit":"in",
                "required":false
            }
        ]'::jsonb,
        'A'
    ),

    (
        'steel-bar',
        'Solid Metal Bar',
        'Metals',
        'linear ft',
        'Track linear footage with an optional diameter or width.',
        '[
            {
                "key":"A",
                "label":"Length",
                "unit":"ft",
                "required":true
            },
            {
                "key":"B",
                "label":"Diameter / width",
                "unit":"in",
                "required":false
            }
        ]'::jsonb,
        'A'
    ),

    (
        'sheet-metal',
        'Sheet Metal',
        'Metals',
        'square ft',
        'Calculate sheet area and record optional thickness.',
        '[
            {
                "key":"A",
                "label":"Width",
                "unit":"ft",
                "required":true
            },
            {
                "key":"B",
                "label":"Length",
                "unit":"ft",
                "required":true
            },
            {
                "key":"C",
                "label":"Thickness",
                "unit":"in",
                "required":false
            }
        ]'::jsonb,
        'A * B'
    ),

    (
        'fabric',
        'Fabric / Textile',
        'Fabric',
        'square ft',
        'Calculate fabric area using width and length in feet.',
        '[
            {
                "key":"A",
                "label":"Width",
                "unit":"ft",
                "required":true
            },
            {
                "key":"B",
                "label":"Length",
                "unit":"ft",
                "required":true
            }
        ]'::jsonb,
        'A * B'
    ),

    (
        'hardware',
        'Hardware / Components',
        'Hardware',
        'each',
        'Enter counted quantities directly.',
        '[]'::jsonb,
        ''
    ),

    (
        'finishes',
        'Finishes / Liquids',
        'Finishes',
        'gallon',
        'Enter volume directly; change the unit as needed.',
        '[]'::jsonb,
        ''
    ),

    (
        'finished-product',
        'Finished Product',
        'Finished Products',
        'each',
        'Count finished units.',
        '[]'::jsonb,
        ''
    ),

    (
        'manual',
        'Manual / Other',
        'Other',
        'each',
        'Enter your own inventory quantity and unit.',
        '[]'::jsonb,
        ''
    );

$$;

REVOKE ALL ON FUNCTION
    public.inventory_default_material_templates()
FROM PUBLIC;


-- ============================================================
-- SECTION 5: TRANSACTIONAL WORKSPACE INITIALIZATION
-- ============================================================

CREATE FUNCTION public.initialize_inventory_workspace(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
    v_session_expires timestamptz;

    v_existing
        public.inventory_workspace_initializations%ROWTYPE;

    v_template record;

    v_profile_id uuid;
    v_category_id uuid;
    v_unit_id uuid;
    v_warehouse_id uuid;
    v_location_id uuid;

    v_initialization_id uuid := gen_random_uuid();
    v_initialized_at timestamptz;

    v_categories_created integer := 0;
    v_units_created integer := 0;
    v_warehouses_created integer := 0;
    v_locations_created integer := 0;
    v_profiles_created integer := 0;
    v_versions_created integer := 0;
    v_profiles_preserved integer := 0;
    v_profiles_skipped integer := 0;

    v_skipped_templates jsonb := '[]'::jsonb;

    v_summary jsonb;

BEGIN

    -- --------------------------------------------------------
    -- 5A: Authenticate and authorize.
    -- --------------------------------------------------------

    v_session_expires :=
        public.authorize_inventory_initialization(
            p_workspace_id,
            p_actor_user_id,
            p_session_id
        );


    -- --------------------------------------------------------
    -- 5B: Serialize initialization within this workspace.
    -- --------------------------------------------------------

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'opossum.inventory.initialization:'
                || p_workspace_id::text,
            0
        )
    );

    IF v_session_expires <= clock_timestamp()
    THEN
        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';
    END IF;


    -- --------------------------------------------------------
    -- 5C: Safe replay.
    -- Never modify an already initialized workspace.
    -- --------------------------------------------------------

    SELECT *
    INTO v_existing
    FROM public.inventory_workspace_initializations
    WHERE workspace_id = p_workspace_id;

    IF FOUND THEN

        RETURN jsonb_build_object(
            'workspaceId', p_workspace_id,
            'initializationId',
                v_existing.initialization_id,
            'templateVersion',
                v_existing.template_version,
            'initializedAt',
                v_existing.initialized_at,
            'summary',
                v_existing.initialization_summary,
            'replayed', true
        );

    END IF;


    -- --------------------------------------------------------
    -- 5D: Establish default categories.
    -- Existing names, descriptions and lifecycle states
    -- are preserved.
    -- --------------------------------------------------------

    INSERT INTO public.inventory_categories (
        workspace_id,
        name
    )
    SELECT
        p_workspace_id,
        defaults.name
    FROM (
        VALUES
            ('Lumber'),
            ('Slabs'),
            ('Sheet Goods'),
            ('Metals'),
            ('Fabric'),
            ('Components'),
            ('Hardware'),
            ('Finishes'),
            ('Shop Supplies'),
            ('Finished Products'),
            ('Other')
    ) AS defaults(name)

    ON CONFLICT (
        workspace_id,
        lower(btrim(name))
    )
    DO NOTHING;

    GET DIAGNOSTICS
        v_categories_created = ROW_COUNT;


    -- --------------------------------------------------------
    -- 5E: Establish default measurement units.
    -- Preserve original browser-based unit codes.
    -- --------------------------------------------------------

    INSERT INTO public.inventory_units (
        workspace_id,
        code,
        name
    )
    SELECT
        p_workspace_id,
        defaults.code,
        defaults.name
    FROM (
        VALUES
            ('each',      'Each'),
            ('board ft',  'Board Foot'),
            ('linear ft', 'Linear Foot'),
            ('square ft', 'Square Foot'),
            ('cubic ft',  'Cubic Foot'),
            ('sheet',     'Sheet'),
            ('pair',      'Pair'),
            ('pack',      'Pack'),
            ('set',       'Set'),
            ('gallon',    'Gallon'),
            ('quart',     'Quart'),
            ('pint',      'Pint'),
            ('ounce',     'Ounce'),
            ('pound',     'Pound'),
            ('kilogram',  'Kilogram'),
            ('meter',     'Meter'),
            ('liter',     'Liter')
    ) AS defaults(code, name)

    ON CONFLICT (
        workspace_id,
        lower(btrim(code))
    )
    DO NOTHING;

    GET DIAGNOSTICS
        v_units_created = ROW_COUNT;


    -- --------------------------------------------------------
    -- 5F: Establish default warehouse.
    -- Never rename or reactivate an existing warehouse.
    -- --------------------------------------------------------

    INSERT INTO public.inventory_warehouses (
        workspace_id,
        code,
        name
    )
    VALUES (
        p_workspace_id,
        'MAIN',
        'Main Warehouse'
    )

    ON CONFLICT (
        workspace_id,
        lower(btrim(code))
    )
    DO NOTHING;

    GET DIAGNOSTICS
        v_warehouses_created = ROW_COUNT;


    SELECT id
    INTO v_warehouse_id
    FROM public.inventory_warehouses
    WHERE workspace_id = p_workspace_id
      AND lower(btrim(code)) = 'main'
      AND archived_at IS NULL
    FOR SHARE;


    -- --------------------------------------------------------
    -- 5G: Establish default storage location.
    -- Skip if the default warehouse is archived.
    -- --------------------------------------------------------

    IF v_warehouse_id IS NOT NULL THEN

        INSERT INTO public.inventory_locations (
            workspace_id,
            warehouse_id,
            code,
            name
        )
        VALUES (
            p_workspace_id,
            v_warehouse_id,
            'GENERAL',
            'General Storage'
        )

        ON CONFLICT (
            workspace_id,
            warehouse_id,
            lower(btrim(code))
        )
        DO NOTHING;

        GET DIAGNOSTICS
            v_locations_created = ROW_COUNT;

        SELECT id
        INTO v_location_id
        FROM public.inventory_locations
        WHERE workspace_id = p_workspace_id
          AND warehouse_id = v_warehouse_id
          AND lower(btrim(code)) = 'general'
          AND archived_at IS NULL
        FOR SHARE;

    END IF;


    -- --------------------------------------------------------
    -- 5H: Establish default material profiles.
    -- --------------------------------------------------------

    FOR v_template IN

        SELECT *
        FROM public.inventory_default_material_templates()
        ORDER BY template_key

    LOOP

        -- Preserve an existing template identity or
        -- a customized profile using the same name.

        IF EXISTS (
            SELECT 1
            FROM public.inventory_material_profiles p
            WHERE p.workspace_id = p_workspace_id
              AND (
                  p.template_key = v_template.template_key

                  OR lower(btrim(p.name)) =
                     lower(btrim(v_template.profile_name))
              )
        ) THEN

            v_profiles_preserved :=
                v_profiles_preserved + 1;

            CONTINUE;

        END IF;


        -- Resolve active category and measurement unit.

        SELECT id
        INTO v_category_id
        FROM public.inventory_categories
        WHERE workspace_id = p_workspace_id
          AND lower(btrim(name)) =
              lower(btrim(v_template.category_name))
          AND archived_at IS NULL
        FOR SHARE;

        SELECT id
        INTO v_unit_id
        FROM public.inventory_units
        WHERE workspace_id = p_workspace_id
          AND lower(btrim(code)) =
              lower(btrim(v_template.unit_code))
          AND archived_at IS NULL
        FOR SHARE;


        -- Do not reactivate archived dependencies.

        IF v_category_id IS NULL
           OR v_unit_id IS NULL
        THEN

            v_profiles_skipped :=
                v_profiles_skipped + 1;

            v_skipped_templates :=
                v_skipped_templates ||
                jsonb_build_array(
                    jsonb_build_object(
                        'templateKey',
                            v_template.template_key,
                        'reason',
                            'Inactive category or measurement unit'
                    )
                );

            CONTINUE;

        END IF;


        -- Create stable central record identity.

        v_profile_id := gen_random_uuid();

        INSERT INTO public.opossum_records (
            id,
            workspace_id,
            module_key,
            record_type,
            created_by
        )
        VALUES (
            v_profile_id,
            p_workspace_id,
            'inventory',
            'material_profile',
            p_actor_user_id
        );


        -- Create workspace-owned profile.

        INSERT INTO public.inventory_material_profiles (
            record_id,
            workspace_id,
            name,
            template_key
        )
        VALUES (
            v_profile_id,
            p_workspace_id,
            v_template.profile_name,
            v_template.template_key
        );

        v_profiles_created :=
            v_profiles_created + 1;


        -- Create immutable initial profile version.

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
            p_workspace_id,
            v_profile_id,
            1,
            v_template.profile_name,
            v_category_id,
            v_unit_id,
            v_template.profile_description,
            v_template.field_definitions,
            v_template.formula
        );

        v_versions_created :=
            v_versions_created + 1;

    END LOOP;


    -- --------------------------------------------------------
    -- 5I: Build initialization summary.
    -- --------------------------------------------------------

    v_initialized_at := clock_timestamp();

    v_summary := jsonb_build_object(
        'categoriesCreated', v_categories_created,
        'unitsCreated', v_units_created,
        'warehousesCreated', v_warehouses_created,
        'locationsCreated', v_locations_created,
        'profilesCreated', v_profiles_created,
        'profileVersionsCreated', v_versions_created,
        'profilesPreserved', v_profiles_preserved,
        'profilesSkipped', v_profiles_skipped,
        'skippedTemplates', v_skipped_templates,
        'defaultWarehouseId', v_warehouse_id,
        'defaultLocationId', v_location_id,
        'warehouseAvailable',
            v_warehouse_id IS NOT NULL,
        'locationAvailable',
            v_location_id IS NOT NULL
    );


    -- --------------------------------------------------------
    -- 5J: Record immutable initialization history.
    -- --------------------------------------------------------
    -- Authorize only this initialization record
    -- within the current database transaction.

    INSERT INTO public.inventory_initialization_authorizations (
        transaction_id,
        workspace_id,
        initialization_id,
        actor_user_id
    )
    VALUES (
        pg_current_xact_id(),
        p_workspace_id,
        v_initialization_id,
        p_actor_user_id
    );
    INSERT INTO public.inventory_workspace_initializations (
        workspace_id,
        initialization_id,
        template_version,
        initialized_by,
        initialized_at,
        initialization_summary
    )
    VALUES (
        p_workspace_id,
        v_initialization_id,
        1,
        p_actor_user_id,
        v_initialized_at,
        v_summary
    );


    -- --------------------------------------------------------
    -- 5K: Record permanent audit history.
    -- --------------------------------------------------------

    INSERT INTO public.opossum_audit_log (
        workspace_id,
        actor_user_id,
        module_key,
        action,
        previous_data,
        new_data
    )
    VALUES (
        p_workspace_id,
        p_actor_user_id,
        'inventory',
        'inventory.workspace.initialized',
        NULL,
        jsonb_build_object(
            'initialization_id', v_initialization_id,
            'template_version', 1,
            'initialized_at', v_initialized_at,
            'summary', v_summary
        )
    );

    -- --------------------------------------------------------
    -- 5K.1: Remove transaction-scoped authorization.
    -- --------------------------------------------------------

    DELETE FROM public.inventory_initialization_authorizations
    WHERE transaction_id = pg_current_xact_id()
      AND workspace_id = p_workspace_id
      AND initialization_id = v_initialization_id
      AND actor_user_id = p_actor_user_id;

    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Inventory initialization authorization cleanup failed.'
            USING ERRCODE = '55000';

    END IF;
    -- --------------------------------------------------------
    -- 5L: Final authorization expiration check.
    -- --------------------------------------------------------

    IF v_session_expires <= clock_timestamp()
    THEN

        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';

    END IF;


    -- --------------------------------------------------------
    -- 5M: Return initialization results.
    -- --------------------------------------------------------

    RETURN jsonb_build_object(
        'workspaceId', p_workspace_id,
        'initializationId', v_initialization_id,
        'templateVersion', 1,
        'initializedAt', v_initialized_at,
        'summary', v_summary,
        'replayed', false
    );

END;
$$;


-- ============================================================
-- SECTION 6: FUNCTION PRIVILEGE RESTRICTIONS
-- ============================================================

REVOKE ALL ON FUNCTION
    public.initialize_inventory_workspace(
        uuid,
        uuid,
        uuid
    )
FROM PUBLIC;


-- ============================================================
-- SECTION 7: DATABASE DOCUMENTATION
-- ============================================================

COMMENT ON TABLE
    public.inventory_workspace_initializations
IS
    'Immutable history of explicit Inventory workspace initialization.';

COMMENT ON FUNCTION
    public.initialize_inventory_workspace(
        uuid, uuid, uuid
    )
IS
    'Owner/admin-only transactional Inventory initialization with safe replay and preservation of existing configuration.';

COMMENT ON FUNCTION
    public.inventory_default_material_templates()
IS
    'Version-one default Inventory material profile definitions derived from the original Inventory interface.';

COMMENT ON FUNCTION
    public.authorize_inventory_initialization(
        uuid, uuid, uuid
    )
IS
    'Validates and locks authenticated owner or administrator access for Inventory initialization.';