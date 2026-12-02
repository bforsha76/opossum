-- ============================================================
-- OPOSSUM CORE
-- Migration 023
-- Inventory Lifecycle Management
-- ============================================================
--
-- Optimized Processes & Smart Management
--
-- One ecosystem. Infinite possibilities.
--
-- ============================================================
-- DESIGN PRINCIPLES
-- ============================================================
--
-- 1. Active records support normal business operations.
-- 2. Archived records preserve historical information.
-- 3. Archived records may be restored when dependencies permit.
-- 4. Permanent deletion requires explicit authorization.
-- 5. Independent business history must never be cascade-deleted.
-- 6. Lifecycle operations must be atomic and auditable.
-- 7. Identical authorized requests must be replayable.
-- 8. Existing historical records must remain unchanged.
--
-- ============================================================
-- SECTION 01: MIGRATION PREREQUISITES
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '022'
    ) THEN
        RAISE EXCEPTION
            'Migration 022 is required before Migration 023.'
            USING ERRCODE = '55000';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '023'
    ) THEN
        RAISE EXCEPTION
            'Migration 023 is already installed.'
            USING ERRCODE = '55000';
    END IF;
END;
$$;

LOCK TABLE
    public.opossum_records,
    public.inventory_items,
    public.inventory_material_profiles,
    public.inventory_material_profile_versions,
    public.inventory_categories,
    public.inventory_units,
    public.inventory_warehouses,
    public.inventory_locations,
    public.inventory_lots,
    public.inventory_stock_balances
IN SHARE ROW EXCLUSIVE MODE;

-- ============================================================
-- SECTION 02: IMMUTABLE LIFECYCLE OPERATION HISTORY
-- ============================================================

CREATE TABLE public.inventory_lifecycle_operations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id uuid NOT NULL,

    request_id uuid NOT NULL,

    record_id uuid NOT NULL,

    record_type varchar(30) NOT NULL,

    actor_user_id uuid NOT NULL,

    operation_kind varchar(20) NOT NULL,

    previous_status varchar(20) NOT NULL,

    resulting_status varchar(20) NOT NULL,

    expected_revision bigint NOT NULL
        CHECK (expected_revision >= 0),

    resulting_revision bigint NOT NULL
        CHECK (resulting_revision = expected_revision + 1),

    reason text NOT NULL,

    operation_result jsonb NOT NULL,

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    CONSTRAINT inventory_lifecycle_workspace_fk
        FOREIGN KEY (workspace_id)
        REFERENCES public.workspaces(id)
        ON DELETE RESTRICT,

    CONSTRAINT inventory_lifecycle_actor_fk
        FOREIGN KEY (workspace_id, actor_user_id)
        REFERENCES public.workspace_members(
            workspace_id,
            user_id
        )
        ON DELETE RESTRICT,

    CONSTRAINT inventory_lifecycle_request_unique
        UNIQUE (workspace_id, request_id),

    CONSTRAINT inventory_lifecycle_identity_unique
        UNIQUE (workspace_id, id),

    CONSTRAINT inventory_lifecycle_record_type_check
        CHECK (
            record_type IN (
                'item',
                'material_profile',
                'category',
                'unit',
                'warehouse',
                'location',
                'lot'
            )
        ),

    CONSTRAINT inventory_lifecycle_operation_check
        CHECK (
            operation_kind IN (
                'archive',
                'restore',
                'delete'
            )
        ),

    CONSTRAINT inventory_lifecycle_transition_check
        CHECK (
            (
                operation_kind = 'archive'
                AND previous_status = 'active'
                AND resulting_status = 'archived'
            )
            OR
            (
                operation_kind = 'restore'
                AND previous_status = 'archived'
                AND resulting_status = 'active'
            )
            OR
            (
                operation_kind = 'delete'
                AND previous_status = 'archived'
                AND resulting_status = 'deleted'
            )
        ),

    CONSTRAINT inventory_lifecycle_reason_check
        CHECK (
            char_length(btrim(reason))
                BETWEEN 1 AND 2000
            AND reason = btrim(reason)
        ),

    CONSTRAINT inventory_lifecycle_result_check
        CHECK (
            jsonb_typeof(operation_result) = 'object'
        )
);

CREATE INDEX inventory_lifecycle_record_idx
ON public.inventory_lifecycle_operations (
    workspace_id,
    record_type,
    record_id,
    created_at DESC
);

CREATE INDEX inventory_lifecycle_actor_idx
ON public.inventory_lifecycle_operations (
    workspace_id,
    actor_user_id,
    created_at DESC
);

CREATE INDEX inventory_lifecycle_created_idx
ON public.inventory_lifecycle_operations (
    workspace_id,
    created_at DESC
);

CREATE UNIQUE INDEX inventory_lifecycle_deleted_record_unique
ON public.inventory_lifecycle_operations (
    workspace_id,
    record_type,
    record_id
)
WHERE operation_kind = 'delete';

CREATE TRIGGER inventory_lifecycle_operations_immutable
BEFORE UPDATE OR DELETE
ON public.inventory_lifecycle_operations
FOR EACH ROW
EXECUTE FUNCTION public.reject_inventory_history_mutation();

CREATE TRIGGER inventory_lifecycle_operations_no_truncate
BEFORE TRUNCATE
ON public.inventory_lifecycle_operations
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_inventory_history_mutation();

-- ============================================================
-- SECTION 03: TRANSACTION AUTHORIZATION SYSTEM
-- ============================================================

CREATE TABLE public.inventory_lifecycle_authorizations (
    transaction_id xid8 NOT NULL,

    workspace_id uuid NOT NULL,

    authorization_id uuid NOT NULL,

    request_id uuid NOT NULL,

    record_id uuid NOT NULL,

    record_type varchar(30) NOT NULL,

    actor_user_id uuid NOT NULL,

    operation_kind varchar(20) NOT NULL,

    previous_status varchar(20) NOT NULL,

    resulting_status varchar(20) NOT NULL,

    expected_revision bigint NOT NULL
        CHECK (expected_revision >= 0),

    resulting_revision bigint NOT NULL
        CHECK (resulting_revision = expected_revision + 1),

    reason text NOT NULL,

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    CONSTRAINT inventory_lifecycle_authorizations_pkey
        PRIMARY KEY (
            transaction_id,
            workspace_id,
            authorization_id
        ),

    CONSTRAINT inventory_lifecycle_auth_record_unique
        UNIQUE (
            transaction_id,
            workspace_id,
            record_type,
            record_id
        ),

    CONSTRAINT inventory_lifecycle_auth_request_unique
        UNIQUE (
            transaction_id,
            workspace_id,
            request_id
        ),

    CONSTRAINT inventory_lifecycle_auth_actor_fk
        FOREIGN KEY (
            workspace_id,
            actor_user_id
        )
        REFERENCES public.workspace_members(
            workspace_id,
            user_id
        )
        ON DELETE RESTRICT,

    CONSTRAINT inventory_lifecycle_auth_record_type_check
        CHECK (
            record_type IN (
                'item',
                'material_profile',
                'category',
                'unit',
                'warehouse',
                'location',
                'lot'
            )
        ),

    CONSTRAINT inventory_lifecycle_auth_operation_check
        CHECK (
            operation_kind IN (
                'archive',
                'restore',
                'delete'
            )
        ),

    CONSTRAINT inventory_lifecycle_auth_transition_check
        CHECK (
            (
                operation_kind = 'archive'
                AND previous_status = 'active'
                AND resulting_status = 'archived'
            )
            OR
            (
                operation_kind = 'restore'
                AND previous_status = 'archived'
                AND resulting_status = 'active'
            )
            OR
            (
                operation_kind = 'delete'
                AND previous_status = 'archived'
                AND resulting_status = 'deleted'
            )
        ),

    CONSTRAINT inventory_lifecycle_auth_reason_check
        CHECK (
            char_length(btrim(reason))
                BETWEEN 1 AND 2000
            AND reason = btrim(reason)
        )
);

REVOKE ALL
ON TABLE public.inventory_lifecycle_operations
FROM PUBLIC;

REVOKE ALL
ON TABLE public.inventory_lifecycle_authorizations
FROM PUBLIC;

-- ============================================================
-- SECTION 04: LIFECYCLE TRANSITION VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_lifecycle_transition(
    p_previous_status text,
    p_operation_kind text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN
    IF p_previous_status IS NULL
       OR p_operation_kind IS NULL
    THEN
        RAISE EXCEPTION
            'Lifecycle status and operation are required.'
            USING ERRCODE = '22023';
    END IF;

    IF p_previous_status NOT IN (
        'active',
        'archived',
        'deleted'
    ) THEN
        RAISE EXCEPTION
            'Invalid lifecycle status.'
            USING ERRCODE = '22023';
    END IF;

    IF p_operation_kind NOT IN (
        'archive',
        'restore',
        'delete'
    ) THEN
        RAISE EXCEPTION
            'Invalid lifecycle operation.'
            USING ERRCODE = '22023';
    END IF;

    IF p_previous_status = 'active'
       AND p_operation_kind = 'archive'
    THEN
        RETURN 'archived';

    ELSIF p_previous_status = 'archived'
          AND p_operation_kind = 'restore'
    THEN
        RETURN 'active';

    ELSIF p_previous_status = 'archived'
          AND p_operation_kind = 'delete'
    THEN
        RETURN 'deleted';

    ELSE
        RAISE EXCEPTION
            'Invalid lifecycle transition: % -> %',
            p_previous_status,
            p_operation_kind
            USING ERRCODE = '55000';
    END IF;
END;
$function$;

REVOKE ALL
ON FUNCTION public.validate_inventory_lifecycle_transition(
    text,
    text
)
FROM PUBLIC;

-- ============================================================
-- END OF IMPLEMENTATION PART A
-- ============================================================
-- ============================================================
-- SECTION 05: AUTHENTICATION AND LIFECYCLE AUTHORIZATION
-- ============================================================

CREATE FUNCTION public.authorize_inventory_lifecycle(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_operation_kind text
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_role text;
    v_expires_at timestamptz;
BEGIN
    IF p_workspace_id IS NULL
       OR p_actor_user_id IS NULL
       OR p_session_id IS NULL
    THEN
        RAISE EXCEPTION
            'Lifecycle authentication is required.'
            USING ERRCODE = '28000';
    END IF;

    IF p_operation_kind IS NULL
       OR p_operation_kind NOT IN (
           'archive',
           'restore',
           'delete'
       )
    THEN
        RAISE EXCEPTION
            'Invalid lifecycle operation.'
            USING ERRCODE = '22023';
    END IF;

    -- Authenticate and lock the session.

    SELECT s.expires_at
    INTO v_expires_at
    FROM public.user_sessions s
    WHERE s.id = p_session_id
      AND s.user_id = p_actor_user_id
      AND s.revoked_at IS NULL
      AND s.expires_at > clock_timestamp()
    FOR SHARE OF s;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Invalid or expired lifecycle session.'
            USING ERRCODE = '28000';
    END IF;

    -- Validate and lock active workspace membership.

    SELECT m.role
    INTO v_role
    FROM public.workspace_members m

    JOIN public.workspaces w
      ON w.id = m.workspace_id

    JOIN public.users u
      ON u.id = m.user_id

    WHERE m.workspace_id = p_workspace_id
      AND m.user_id = p_actor_user_id
      AND m.status = 'active'
      AND w.status = 'active'
      AND u.status = 'active'

    FOR SHARE OF m, w, u;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Active workspace membership is required.'
            USING ERRCODE = '42501';
    END IF;

    -- Apply the approved permission matrix.

    IF p_operation_kind = 'delete' THEN

        IF v_role NOT IN (
            'owner',
            'admin'
        ) THEN
            RAISE EXCEPTION
                'Permanent deletion requires owner or administrator permissions.'
                USING ERRCODE = '42501';
        END IF;

    ELSE

        IF v_role NOT IN (
            'owner',
            'admin',
            'manager'
        ) THEN
            RAISE EXCEPTION
                'Insufficient lifecycle management permissions.'
                USING ERRCODE = '42501';
        END IF;

    END IF;

    -- Require completed inventory initialization.

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations i
        WHERE i.workspace_id = p_workspace_id
    ) THEN
        RAISE EXCEPTION
            'Inventory workspace has not been initialized.'
            USING ERRCODE = '55000';
    END IF;

    -- Revalidate session expiration after acquiring locks.

    IF v_expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION
            'Lifecycle session expired during authorization.'
            USING ERRCODE = '28000';
    END IF;

END;
$function$;

REVOKE ALL
ON FUNCTION public.authorize_inventory_lifecycle(
    uuid,
    uuid,
    uuid,
    text
)
FROM PUBLIC;

-- ============================================================
-- SECTION 06: RECORD IDENTIFICATION AND LOCKING
-- ============================================================

CREATE FUNCTION public.lock_inventory_lifecycle_record(
    p_workspace_id uuid,
    p_record_type text,
    p_record_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_status text;
    v_archived_at timestamptz;
    v_table_name text;
    v_row_count bigint;
BEGIN
    IF p_workspace_id IS NULL
       OR p_record_id IS NULL
       OR p_record_type IS NULL
    THEN
        RAISE EXCEPTION
            'Lifecycle record identification is required.'
            USING ERRCODE = '22023';
    END IF;

    IF p_record_type NOT IN (
        'item',
        'material_profile',
        'category',
        'unit',
        'warehouse',
        'location',
        'lot'
    ) THEN
        RAISE EXCEPTION
            'Unsupported lifecycle record type.'
            USING ERRCODE = '22023';
    END IF;

    -- CORE-managed inventory items.

    IF p_record_type = 'item' THEN

        SELECT r.lifecycle_status
        INTO v_status
        FROM public.opossum_records r
        WHERE r.workspace_id = p_workspace_id
          AND r.id = p_record_id
          AND r.module_key = 'inventory'
          AND r.record_type = 'item'
        FOR UPDATE OF r;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Inventory item not found.'
                USING ERRCODE = 'P0002';
        END IF;

        PERFORM 1
        FROM public.inventory_items i
        WHERE i.workspace_id = p_workspace_id
          AND i.record_id = p_record_id
        FOR UPDATE OF i;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Inventory item detail record not found.'
                USING ERRCODE = '55000';
        END IF;

        RETURN v_status;

    END IF;

    -- CORE-managed material profiles.

    IF p_record_type = 'material_profile' THEN

        SELECT r.lifecycle_status
        INTO v_status
        FROM public.inventory_material_profiles p

        JOIN public.opossum_records r
          ON r.workspace_id = p.workspace_id
         AND r.id = p.record_id

        WHERE p.workspace_id = p_workspace_id
          AND p.record_id = p_record_id
          AND r.module_key = 'inventory'
          AND r.record_type = 'material_profile'

        FOR UPDATE OF p, r;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Inventory material profile not found.'
                USING ERRCODE = 'P0002';
        END IF;

        RETURN v_status;

    END IF;

    -- Configuration records use archive timestamps.

    v_table_name := CASE p_record_type

        WHEN 'category'
            THEN 'inventory_categories'

        WHEN 'unit'
            THEN 'inventory_units'

        WHEN 'warehouse'
            THEN 'inventory_warehouses'

        WHEN 'location'
            THEN 'inventory_locations'

        WHEN 'lot'
            THEN 'inventory_lots'

    END;

    -- Table names originate exclusively from the
    -- fixed whitelist above.

    EXECUTE format(
        'SELECT archived_at
         FROM public.%I
         WHERE workspace_id = $1
           AND id = $2
         FOR UPDATE',
        v_table_name
    )
    INTO v_archived_at
    USING p_workspace_id, p_record_id;

    GET DIAGNOSTICS v_row_count = ROW_COUNT;

    IF v_row_count = 0 THEN
        RAISE EXCEPTION
            'Inventory lifecycle record not found.'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_archived_at IS NULL THEN
        RETURN 'active';
    END IF;

    RETURN 'archived';

END;
$function$;

REVOKE ALL
ON FUNCTION public.lock_inventory_lifecycle_record(
    uuid,
    text,
    uuid
)
FROM PUBLIC;

-- ============================================================
-- END OF IMPLEMENTATION PART B
-- ============================================================
-- ============================================================
-- SECTION 07: ARCHIVE DEPENDENCY VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_archive_dependencies(
    p_workspace_id uuid,
    p_record_type text,
    p_record_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    -- ========================================================
    -- INVENTORY ITEMS
    -- ========================================================

    IF p_record_type = 'item' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id = p_workspace_id
              AND b.item_id = p_record_id
              AND b.quantity <> 0
        ) THEN
            RAISE EXCEPTION
                'Inventory items with nonzero stock cannot be archived.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_lots l
            WHERE l.workspace_id = p_workspace_id
              AND l.item_id = p_record_id
              AND l.archived_at IS NULL
        ) THEN
            RAISE EXCEPTION
                'Archive active inventory lots before archiving the item.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    -- ========================================================
    -- MATERIAL PROFILES
    -- ========================================================

    IF p_record_type = 'material_profile' THEN

        -- Existing item measurements and published versions
        -- remain intact when a profile is archived.
        --
        -- Archiving prevents future operational use but
        -- does not invalidate historical measurements.

        RETURN;

    END IF;

    -- ========================================================
    -- INVENTORY CATEGORIES
    -- ========================================================

    IF p_record_type = 'category' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_items i

            JOIN public.opossum_records r
              ON r.workspace_id = i.workspace_id
             AND r.id = i.record_id

            WHERE i.workspace_id = p_workspace_id
              AND i.category_id = p_record_id
              AND r.lifecycle_status = 'active'
        ) THEN
            RAISE EXCEPTION
                'Category is used by active inventory items.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_material_profile_versions v

            JOIN public.opossum_records r
              ON r.workspace_id = v.workspace_id
             AND r.id = v.profile_id

            WHERE v.workspace_id = p_workspace_id
              AND v.category_id = p_record_id
              AND r.lifecycle_status = 'active'
        ) THEN
            RAISE EXCEPTION
                'Category is referenced by an active material profile.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    -- ========================================================
    -- MEASUREMENT UNITS
    -- ========================================================

    IF p_record_type = 'unit' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_items i

            JOIN public.opossum_records r
              ON r.workspace_id = i.workspace_id
             AND r.id = i.record_id

            WHERE i.workspace_id = p_workspace_id
              AND i.unit_id = p_record_id
              AND r.lifecycle_status = 'active'
        ) THEN
            RAISE EXCEPTION
                'Measurement unit is used by active inventory items.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_material_profile_versions v

            JOIN public.opossum_records r
              ON r.workspace_id = v.workspace_id
             AND r.id = v.profile_id

            WHERE v.workspace_id = p_workspace_id
              AND v.output_unit_id = p_record_id
              AND r.lifecycle_status = 'active'
        ) THEN
            RAISE EXCEPTION
                'Measurement unit is referenced by an active material profile.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id = p_workspace_id
              AND b.unit_id = p_record_id
              AND b.quantity <> 0
        ) THEN
            RAISE EXCEPTION
                'Measurement unit has nonzero inventory balances.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    -- ========================================================
    -- WAREHOUSES
    -- ========================================================

    IF p_record_type = 'warehouse' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_locations l
            WHERE l.workspace_id = p_workspace_id
              AND l.warehouse_id = p_record_id
              AND l.archived_at IS NULL
        ) THEN
            RAISE EXCEPTION
                'Archive active storage locations before archiving the warehouse.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances b

            JOIN public.inventory_locations l
              ON l.workspace_id = b.workspace_id
             AND l.id = b.location_id

            WHERE b.workspace_id = p_workspace_id
              AND l.warehouse_id = p_record_id
              AND b.quantity <> 0
        ) THEN
            RAISE EXCEPTION
                'Warehouse contains nonzero inventory stock.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    -- ========================================================
    -- STORAGE LOCATIONS
    -- ========================================================

    IF p_record_type = 'location' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id = p_workspace_id
              AND b.location_id = p_record_id
              AND b.quantity <> 0
        ) THEN
            RAISE EXCEPTION
                'Storage location contains nonzero inventory stock.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    -- ========================================================
    -- INVENTORY LOTS
    -- ========================================================

    IF p_record_type = 'lot' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id = p_workspace_id
              AND b.lot_id = p_record_id
              AND b.quantity <> 0
        ) THEN
            RAISE EXCEPTION
                'Inventory lot contains nonzero inventory stock.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    RAISE EXCEPTION
        'Unsupported archive record type.'
        USING ERRCODE = '22023';

END;
$function$;

REVOKE ALL
ON FUNCTION public.validate_inventory_archive_dependencies(
    uuid,
    text,
    uuid
)
FROM PUBLIC;

-- ============================================================
-- SECTION 08: RESTORATION DEPENDENCY VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_restore_dependencies(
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
    v_version record;
BEGIN

    -- ========================================================
    -- INVENTORY ITEMS
    -- ========================================================

    IF p_record_type = 'item' THEN

        PERFORM 1
        FROM public.inventory_items i

        JOIN public.inventory_categories c
          ON c.workspace_id = i.workspace_id
         AND c.id = i.category_id

        JOIN public.inventory_units u
          ON u.workspace_id = i.workspace_id
         AND u.id = i.unit_id

        WHERE i.workspace_id = p_workspace_id
          AND i.record_id = p_record_id
          AND c.archived_at IS NULL
          AND u.archived_at IS NULL

        FOR SHARE OF c, u;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Restore the required category and measurement unit first.'
                USING ERRCODE = '55000';
        END IF;

        -- Historical material profile references do not
        -- require the profile to remain active.
        --
        -- Existing measurement snapshots remain valid.

        -- Legacy archived items containing stock may
        -- be restored, provided their stock dependencies
        -- remain operational.

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances b

            JOIN public.inventory_locations l
              ON l.workspace_id = b.workspace_id
             AND l.id = b.location_id

            JOIN public.inventory_warehouses w
              ON w.workspace_id = l.workspace_id
             AND w.id = l.warehouse_id

            LEFT JOIN public.inventory_lots lot
              ON lot.workspace_id = b.workspace_id
             AND lot.item_id = b.item_id
             AND lot.id = b.lot_id

            WHERE b.workspace_id = p_workspace_id
              AND b.item_id = p_record_id
              AND b.quantity <> 0
              AND (
                  l.archived_at IS NOT NULL
                  OR w.archived_at IS NOT NULL
                  OR lot.archived_at IS NOT NULL
              )
        ) THEN
            RAISE EXCEPTION
                'Restore the required stock dependencies first.'
                USING ERRCODE = '55000';
        END IF;

        PERFORM 1
        FROM public.inventory_stock_balances b

        JOIN public.inventory_locations l
          ON l.workspace_id = b.workspace_id
         AND l.id = b.location_id

        JOIN public.inventory_warehouses w
          ON w.workspace_id = l.workspace_id
         AND w.id = l.warehouse_id

        WHERE b.workspace_id = p_workspace_id
          AND b.item_id = p_record_id
          AND b.quantity <> 0

        FOR SHARE OF l, w;

        RETURN;

    END IF;

    -- ========================================================
    -- MATERIAL PROFILES
    -- ========================================================

    IF p_record_type = 'material_profile' THEN

        -- All published versions remain selectable under
        -- the current measurement registration architecture.
        --
        -- Validate dependencies across every version.

        FOR v_version IN

            SELECT
                v.category_id,
                v.output_unit_id
            FROM public.inventory_material_profile_versions v
            WHERE v.workspace_id = p_workspace_id
              AND v.profile_id = p_record_id
            ORDER BY
                v.category_id,
                v.output_unit_id,
                v.version_number

        LOOP

            PERFORM public.validate_inventory_profile_dependencies(
                p_workspace_id,
                v_version.category_id,
                v_version.output_unit_id
            );

        END LOOP;

        IF NOT EXISTS (
            SELECT 1
            FROM public.inventory_material_profile_versions v
            WHERE v.workspace_id = p_workspace_id
              AND v.profile_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Material profile has no published versions.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    -- ========================================================
    -- STORAGE LOCATIONS
    -- ========================================================

    IF p_record_type = 'location' THEN

        PERFORM 1
        FROM public.inventory_locations l

        JOIN public.inventory_warehouses w
          ON w.workspace_id = l.workspace_id
         AND w.id = l.warehouse_id

        WHERE l.workspace_id = p_workspace_id
          AND l.id = p_record_id
          AND w.archived_at IS NULL

        FOR SHARE OF w;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Restore the parent warehouse first.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    -- ========================================================
    -- INVENTORY LOTS
    -- ========================================================

    IF p_record_type = 'lot' THEN

        PERFORM 1
        FROM public.inventory_lots l

        JOIN public.inventory_items i
          ON i.workspace_id = l.workspace_id
         AND i.record_id = l.item_id

        JOIN public.opossum_records r
          ON r.workspace_id = i.workspace_id
         AND r.id = i.record_id

        WHERE l.workspace_id = p_workspace_id
          AND l.id = p_record_id
          AND r.lifecycle_status = 'active'

        FOR SHARE OF r, i;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Restore the parent inventory item first.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    -- ========================================================
    -- INDEPENDENT CONFIGURATION RECORDS
    -- ========================================================

    IF p_record_type IN (
        'category',
        'unit',
        'warehouse'
    ) THEN

        RETURN;

    END IF;

    RAISE EXCEPTION
        'Unsupported restoration record type.'
        USING ERRCODE = '22023';

END;
$function$;

REVOKE ALL
ON FUNCTION public.validate_inventory_restore_dependencies(
    uuid,
    text,
    uuid
)
FROM PUBLIC;

-- ============================================================
-- END OF IMPLEMENTATION PART C
-- ============================================================
-- ============================================================
-- SECTION 09: PERMANENT DELETION ELIGIBILITY
-- ============================================================

CREATE FUNCTION public.validate_inventory_delete_dependencies(
    p_workspace_id uuid,
    p_record_type text,
    p_record_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    IF p_record_type = 'item' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_item_registrations
            WHERE workspace_id = p_workspace_id
              AND item_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Inventory item has protected registration history.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances
            WHERE workspace_id = p_workspace_id
              AND item_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Inventory item has protected stock balance history.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_movements
            WHERE workspace_id = p_workspace_id
              AND item_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Inventory item has protected movement history.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_transfers
            WHERE workspace_id = p_workspace_id
              AND item_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Inventory item has protected transfer history.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.inventory_lots
            WHERE workspace_id = p_workspace_id
              AND item_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Inventory item has dependent inventory lots.'
                USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.opossum_relationships
            WHERE workspace_id = p_workspace_id
              AND (
                  source_record_id = p_record_id
                  OR target_record_id = p_record_id
              )
        ) THEN
            RAISE EXCEPTION
                'Inventory item has protected CORE relationships.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    IF p_record_type = 'material_profile' THEN

        RAISE EXCEPTION
            'Material profiles cannot be permanently deleted under the current version retention policy.'
            USING ERRCODE = '55000';

    END IF;

    IF p_record_type = 'category' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_items
            WHERE workspace_id = p_workspace_id
              AND category_id = p_record_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_material_profile_versions
            WHERE workspace_id = p_workspace_id
              AND category_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Category has protected inventory dependencies.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    IF p_record_type = 'unit' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_items
            WHERE workspace_id = p_workspace_id
              AND unit_id = p_record_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_material_profile_versions
            WHERE workspace_id = p_workspace_id
              AND output_unit_id = p_record_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances
            WHERE workspace_id = p_workspace_id
              AND unit_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Measurement unit has protected inventory dependencies.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    IF p_record_type = 'warehouse' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_locations
            WHERE workspace_id = p_workspace_id
              AND warehouse_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Warehouse has dependent storage locations.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    IF p_record_type = 'location' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances
            WHERE workspace_id = p_workspace_id
              AND location_id = p_record_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_stock_movements
            WHERE workspace_id = p_workspace_id
              AND location_id = p_record_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_stock_transfers
            WHERE workspace_id = p_workspace_id
              AND (
                  source_location_id = p_record_id
                  OR destination_location_id = p_record_id
              )
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_item_registrations
            WHERE workspace_id = p_workspace_id
              AND opening_location_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Storage location has protected inventory history.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    IF p_record_type = 'lot' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances
            WHERE workspace_id = p_workspace_id
              AND lot_id = p_record_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_stock_transfers
            WHERE workspace_id = p_workspace_id
              AND lot_id = p_record_id
        )
        OR EXISTS (
            SELECT 1
            FROM public.inventory_item_registrations
            WHERE workspace_id = p_workspace_id
              AND opening_lot_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Inventory lot has protected inventory history.'
                USING ERRCODE = '55000';
        END IF;

        RETURN;

    END IF;

    RAISE EXCEPTION
        'Unsupported permanent deletion record type.'
        USING ERRCODE = '22023';

END;
$function$;

REVOKE ALL
ON FUNCTION public.validate_inventory_delete_dependencies(
    uuid,
    text,
    uuid
)
FROM PUBLIC;

-- ============================================================
-- SECTION 10: LIFECYCLE AUTHORIZATION LOOKUP
-- ============================================================

CREATE FUNCTION public.require_inventory_lifecycle_authorization(
    p_workspace_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_previous_status text,
    p_resulting_status text
)
RETURNS public.inventory_lifecycle_authorizations
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_authorization public.inventory_lifecycle_authorizations%ROWTYPE;
BEGIN

    SELECT a.*
    INTO v_authorization
    FROM public.inventory_lifecycle_authorizations a
    WHERE a.transaction_id = pg_current_xact_id()
      AND a.workspace_id = p_workspace_id
      AND a.record_type = p_record_type
      AND a.record_id = p_record_id
      AND a.previous_status = p_previous_status
      AND a.resulting_status = p_resulting_status;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Controlled inventory lifecycle authorization required.'
            USING ERRCODE = '55000';
    END IF;

    RETURN v_authorization;

END;
$function$;

REVOKE ALL
ON FUNCTION public.require_inventory_lifecycle_authorization(
    uuid,
    text,
    uuid,
    text,
    text
)
FROM PUBLIC;

-- ============================================================
-- SECTION 11: CORE INVENTORY LIFECYCLE WRITE GUARD
-- ============================================================

CREATE FUNCTION public.guard_inventory_core_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_authorization public.inventory_lifecycle_authorizations%ROWTYPE;
BEGIN

    IF TG_OP = 'INSERT' THEN

        IF NEW.module_key = 'inventory'
           AND NEW.record_type IN (
               'item',
               'material_profile'
           )
        THEN

            IF NEW.lifecycle_status IS DISTINCT FROM 'active'
               OR NEW.archived_at IS NOT NULL
               OR NEW.deleted_at IS NOT NULL
            THEN
                RAISE EXCEPTION
                    'New inventory records must begin active.'
                    USING ERRCODE = '55000';
            END IF;

            IF EXISTS (
                SELECT 1
                FROM public.inventory_lifecycle_operations h
                WHERE h.workspace_id = NEW.workspace_id
                  AND h.record_type = NEW.record_type
                  AND h.record_id = NEW.id
                  AND h.operation_kind = 'delete'
            ) THEN
                RAISE EXCEPTION
                    'Permanently deleted inventory identity cannot be reused.'
                    USING ERRCODE = '55000';
            END IF;

        END IF;

        RETURN NEW;

    END IF;

    IF OLD.module_key <> 'inventory'
       OR OLD.record_type NOT IN (
           'item',
           'material_profile'
       )
    THEN

        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;

        IF NEW.module_key = 'inventory'
           AND NEW.record_type IN (
               'item',
               'material_profile'
           )
        THEN
            RAISE EXCEPTION
                'CORE records cannot be converted into inventory identities.'
                USING ERRCODE = '55000';
        END IF;

        RETURN NEW;

    END IF;

    IF TG_OP = 'DELETE' THEN

        PERFORM public.require_inventory_lifecycle_authorization(
            OLD.workspace_id,
            OLD.record_type::text,
            OLD.id,
            OLD.lifecycle_status::text,
            'deleted'
        );

        RETURN OLD;

    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
       OR NEW.module_key IS DISTINCT FROM OLD.module_key
       OR NEW.record_type IS DISTINCT FROM OLD.record_type
    THEN
        RAISE EXCEPTION
            'Inventory CORE record identity is immutable.'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status
       OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    THEN

        v_authorization :=
            public.require_inventory_lifecycle_authorization(
                OLD.workspace_id,
                OLD.record_type::text,
                OLD.id,
                OLD.lifecycle_status::text,
                NEW.lifecycle_status::text
            );

        IF NEW.lifecycle_status = 'archived' THEN

            IF NEW.archived_at
                IS DISTINCT FROM v_authorization.created_at
               OR NEW.deleted_at IS NOT NULL
            THEN
                RAISE EXCEPTION
                    'Invalid archive timestamp.'
                    USING ERRCODE = '55000';
            END IF;

        ELSIF NEW.lifecycle_status = 'active' THEN

            IF NEW.archived_at IS NOT NULL
               OR NEW.deleted_at IS NOT NULL
            THEN
                RAISE EXCEPTION
                    'Invalid restoration timestamps.'
                    USING ERRCODE = '55000';
            END IF;

        ELSE

            RAISE EXCEPTION
                'Inventory permanent deletion requires the controlled physical deletion operation.'
                USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;

END;
$function$;

CREATE TRIGGER inventory_core_lifecycle_guard
BEFORE INSERT OR UPDATE OR DELETE
ON public.opossum_records
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_core_lifecycle();

REVOKE ALL
ON FUNCTION public.guard_inventory_core_lifecycle()
FROM PUBLIC;

-- ============================================================
-- SECTION 12: INVENTORY ITEM DELETION GUARD
-- ============================================================

CREATE FUNCTION public.guard_inventory_item_deletion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    PERFORM public.require_inventory_lifecycle_authorization(
        OLD.workspace_id,
        'item',
        OLD.record_id,
        'archived',
        'deleted'
    );

    RETURN OLD;

END;
$function$;

CREATE TRIGGER inventory_items_controlled_delete
BEFORE DELETE
ON public.inventory_items
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_item_deletion();

CREATE TRIGGER inventory_items_no_truncate
BEFORE TRUNCATE
ON public.inventory_items
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_inventory_history_mutation();

REVOKE ALL
ON FUNCTION public.guard_inventory_item_deletion()
FROM PUBLIC;

-- ============================================================
-- SECTION 13: CONFIGURATION LIFECYCLE WRITE GUARD
-- ============================================================

CREATE FUNCTION public.guard_inventory_configuration_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_record_type text;
    v_previous_status text;
    v_resulting_status text;
    v_authorization public.inventory_lifecycle_authorizations%ROWTYPE;
BEGIN

    v_record_type := CASE TG_TABLE_NAME
        WHEN 'inventory_categories' THEN 'category'
        WHEN 'inventory_units' THEN 'unit'
        WHEN 'inventory_warehouses' THEN 'warehouse'
        WHEN 'inventory_locations' THEN 'location'
        WHEN 'inventory_lots' THEN 'lot'
    END;

    IF v_record_type IS NULL THEN
        RAISE EXCEPTION
            'Unsupported lifecycle guard table.'
            USING ERRCODE = '55000';
    END IF;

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


        IF EXISTS (
            SELECT 1
            FROM public.inventory_lifecycle_operations h
            WHERE h.workspace_id = NEW.workspace_id
              AND h.record_type = v_record_type
              AND h.record_id = NEW.id
              AND h.operation_kind = 'delete'
        ) THEN
            RAISE EXCEPTION
                'Permanently deleted inventory identity cannot be reused.'
                USING ERRCODE = '55000';
        END IF;

        RETURN NEW;

    END IF;

    v_previous_status := CASE
        WHEN OLD.archived_at IS NULL THEN 'active'
        ELSE 'archived'
    END;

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

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    THEN
        RAISE EXCEPTION
            'Inventory configuration identity is immutable.'
            USING ERRCODE = '55000';
    END IF;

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
        ) IS DISTINCT FROM (
            to_jsonb(OLD) - 'archived_at'
        ) THEN
            RAISE EXCEPTION
                'Lifecycle operations cannot modify configuration definitions.'
                USING ERRCODE = '55000';
        END IF;

    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_configuration_lifecycle()
FROM PUBLIC;

DO $$
DECLARE
    v_table text;
BEGIN

    FOREACH v_table IN ARRAY ARRAY[
        'inventory_categories',
        'inventory_units',
        'inventory_warehouses',
        'inventory_locations',
        'inventory_lots'
    ]
    LOOP

        EXECUTE format(
            'CREATE TRIGGER %I
             BEFORE INSERT OR UPDATE OR DELETE
             ON public.%I
             FOR EACH ROW
             EXECUTE FUNCTION
                 public.guard_inventory_configuration_lifecycle()',
            v_table || '_lifecycle_guard',
            v_table
        );

        EXECUTE format(
            'CREATE TRIGGER %I
             BEFORE TRUNCATE
             ON public.%I
             FOR EACH STATEMENT
             EXECUTE FUNCTION
                 public.reject_inventory_history_mutation()',
            v_table || '_no_truncate',
            v_table
        );

    END LOOP;

END;
$$;

-- ============================================================
-- SECTION 14: CONTROLLED LIFECYCLE HISTORY INSERTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_lifecycle_history_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_authorization public.inventory_lifecycle_authorizations%ROWTYPE;
    v_expected_result jsonb;
BEGIN

    v_authorization :=
        public.require_inventory_lifecycle_authorization(
            NEW.workspace_id,
            NEW.record_type::text,
            NEW.record_id,
            NEW.previous_status::text,
            NEW.resulting_status::text
        );

    IF NEW.id IS DISTINCT FROM v_authorization.authorization_id
       OR NEW.request_id IS DISTINCT FROM v_authorization.request_id
       OR NEW.actor_user_id IS DISTINCT FROM v_authorization.actor_user_id
       OR NEW.operation_kind IS DISTINCT FROM v_authorization.operation_kind
       OR NEW.reason IS DISTINCT FROM v_authorization.reason
       OR NEW.expected_revision
           IS DISTINCT FROM v_authorization.expected_revision
       OR NEW.resulting_revision
           IS DISTINCT FROM v_authorization.resulting_revision
       OR NEW.created_at IS DISTINCT FROM v_authorization.created_at
    THEN
        RAISE EXCEPTION
            'Lifecycle history does not match its transaction authorization.'
            USING ERRCODE = '55000';
    END IF;

    v_expected_result := jsonb_build_object(
        'operationId', NEW.id,
        'requestId', NEW.request_id,
        'workspaceId', NEW.workspace_id,
        'recordId', NEW.record_id,
        'recordType', NEW.record_type,
        'operationKind', NEW.operation_kind,
        'previousStatus', NEW.previous_status,
        'resultingStatus', NEW.resulting_status,
        'expectedRevision', NEW.expected_revision,
        'resultingRevision', NEW.resulting_revision,
        'reason', NEW.reason,
        'createdAt', NEW.created_at,
        'replayed', false
    );

    IF NEW.operation_result IS DISTINCT FROM v_expected_result THEN
        RAISE EXCEPTION
            'Invalid lifecycle operation result.'
            USING ERRCODE = '55000';
    END IF;

    RETURN NEW;

END;
$function$;

CREATE TRIGGER inventory_lifecycle_history_controlled_insert
BEFORE INSERT
ON public.inventory_lifecycle_operations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_lifecycle_history_insert();

REVOKE ALL
ON FUNCTION public.guard_inventory_lifecycle_history_insert()
FROM PUBLIC;

-- ============================================================
-- SECTION 15: DEFERRED AUTHORIZATION CLEANUP
-- ============================================================

CREATE FUNCTION public.validate_inventory_lifecycle_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations a
        WHERE a.transaction_id = NEW.transaction_id
          AND a.workspace_id = NEW.workspace_id
          AND a.authorization_id = NEW.authorization_id
    ) THEN
        RAISE EXCEPTION
            'Lifecycle transaction authorization was not cleared.'
            USING ERRCODE = '55000';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations h
        WHERE h.workspace_id = NEW.workspace_id
          AND h.id = NEW.authorization_id
          AND h.request_id = NEW.request_id
          AND h.record_type = NEW.record_type
          AND h.record_id = NEW.record_id
          AND h.actor_user_id = NEW.actor_user_id
          AND h.operation_kind = NEW.operation_kind
          AND h.previous_status = NEW.previous_status
          AND h.resulting_status = NEW.resulting_status
          AND h.expected_revision = NEW.expected_revision
          AND h.resulting_revision = NEW.resulting_revision
          AND h.reason = NEW.reason
          AND h.created_at = NEW.created_at
    ) THEN
        RAISE EXCEPTION
            'Lifecycle transaction history is missing.'
            USING ERRCODE = '55000';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.opossum_audit_log a
        WHERE a.id = NEW.authorization_id
          AND a.workspace_id = NEW.workspace_id
          AND a.actor_user_id = NEW.actor_user_id
          AND a.record_id = NEW.record_id
          AND a.module_key = 'inventory'
          AND a.action =
              'inventory.lifecycle.' || NEW.operation_kind
          AND a.created_at = NEW.created_at
          AND a.previous_data = jsonb_build_object(
              'recordId', NEW.record_id,
              'recordType', NEW.record_type,
              'lifecycleStatus', NEW.previous_status
          )
          AND a.new_data = (
              SELECT h.operation_result
              FROM public.inventory_lifecycle_operations h
              WHERE h.id = NEW.authorization_id
                AND h.workspace_id = NEW.workspace_id
          )
    ) THEN
        RAISE EXCEPTION
            'Lifecycle audit history is missing.'
            USING ERRCODE = '55000';
    END IF;

    RETURN NULL;

END;
$function$;

CREATE CONSTRAINT TRIGGER inventory_lifecycle_authorization_cleanup
AFTER INSERT
ON public.inventory_lifecycle_authorizations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.validate_inventory_lifecycle_cleanup();

REVOKE ALL
ON FUNCTION public.validate_inventory_lifecycle_cleanup()
FROM PUBLIC;

-- ============================================================
-- SECTION 16: ATOMIC LIFECYCLE EXECUTION
-- ============================================================

CREATE FUNCTION public.execute_inventory_lifecycle(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_operation_kind text,
    p_reason text,
    p_expected_revision bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_operation_id uuid := gen_random_uuid();

    v_existing public.inventory_lifecycle_operations%ROWTYPE;

    v_previous_status text;
    v_resulting_status text;
    v_reason text;
    v_current_revision bigint;
    v_next_revision bigint;
    v_table_name text;

    v_created_at timestamptz;

    v_result jsonb;

    v_affected bigint;
BEGIN

    IF current_setting('transaction_isolation')
       IS DISTINCT FROM 'read committed'
    THEN
        RAISE EXCEPTION
            'Inventory lifecycle operations require READ COMMITTED isolation.'
            USING ERRCODE = '25000';
    END IF;


    PERFORM public.authorize_inventory_lifecycle(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_operation_kind
    );

    IF p_request_id IS NULL
       OR p_record_id IS NULL
       OR p_record_type IS NULL
       OR p_record_type NOT IN (
           'item',
           'material_profile',
           'category',
           'unit',
           'warehouse',
           'location',
           'lot'
       )
    THEN
        RAISE EXCEPTION
            'Valid lifecycle request and record identity are required.'
            USING ERRCODE = '22023';
    END IF;

    IF p_reason IS NULL
       OR char_length(btrim(p_reason))
           NOT BETWEEN 1 AND 2000
    THEN
        RAISE EXCEPTION
            'A lifecycle reason is required.'
            USING ERRCODE = '22023';
    END IF;

    v_reason := btrim(p_reason);

    IF p_expected_revision IS NULL
       OR p_expected_revision < 0
    THEN
        RAISE EXCEPTION
            'A valid expected lifecycle revision is required.'
            USING ERRCODE = '22023';
    END IF;

    -- Serialize matching lifecycle request identities.

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'opossum.inventory.lifecycle:'
            || p_workspace_id::text
            || ':'
            || p_request_id::text,
            0
        )
    );

    -- Revalidate authorization after waiting for the lock.

    PERFORM public.authorize_inventory_lifecycle(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_operation_kind
    );

    -- Replay previously completed identical requests.

    SELECT h.*
    INTO v_existing
    FROM public.inventory_lifecycle_operations h
    WHERE h.workspace_id = p_workspace_id
      AND h.request_id = p_request_id;

    IF FOUND THEN

        IF v_existing.actor_user_id
            IS DISTINCT FROM p_actor_user_id
        THEN
            RAISE EXCEPTION
                'Lifecycle request belongs to another actor.'
                USING ERRCODE = '42501';
        END IF;

        IF v_existing.record_type
                IS DISTINCT FROM p_record_type
           OR v_existing.record_id
                IS DISTINCT FROM p_record_id
           OR v_existing.operation_kind
                IS DISTINCT FROM p_operation_kind
           OR v_existing.reason
                IS DISTINCT FROM v_reason
           OR v_existing.expected_revision
                IS DISTINCT FROM p_expected_revision
        THEN
            RAISE EXCEPTION
                'Lifecycle request identity conflict.'
                USING ERRCODE = '23505';
        END IF;

        RETURN v_existing.operation_result
            || jsonb_build_object(
                'replayed',
                true
            );

    END IF;

    -- Establish and lock the existing lifecycle state.

    PERFORM public.lock_inventory_permanent_identity(
        p_workspace_id,
        p_record_type,
        p_record_id
    );

    v_previous_status :=
        public.lock_inventory_lifecycle_record(
            p_workspace_id,
            p_record_type,
            p_record_id
        );

    SELECT COALESCE(max(h.resulting_revision), 0)
    INTO v_current_revision
    FROM public.inventory_lifecycle_operations h
    WHERE h.workspace_id = p_workspace_id
      AND h.record_type = p_record_type
      AND h.record_id = p_record_id;

    IF v_current_revision
        IS DISTINCT FROM p_expected_revision
    THEN
        RAISE EXCEPTION
            'Stale lifecycle revision: expected %, current %.',
            p_expected_revision,
            v_current_revision
            USING ERRCODE = '40001';
    END IF;

    v_next_revision := v_current_revision + 1;

    v_resulting_status :=
        public.validate_inventory_lifecycle_transition(
            v_previous_status,
            p_operation_kind
        );

    -- Validate the requested transition.

    CASE p_operation_kind

        WHEN 'archive' THEN

            PERFORM public.validate_inventory_archive_dependencies(
                p_workspace_id,
                p_record_type,
                p_record_id
            );

        WHEN 'restore' THEN

            PERFORM public.validate_inventory_restore_dependencies(
                p_workspace_id,
                p_record_type,
                p_record_id
            );

        WHEN 'delete' THEN

            PERFORM public.validate_inventory_initialization_retention(
                p_workspace_id,
                p_record_id
            );

            PERFORM public.validate_inventory_delete_dependencies(
                p_workspace_id,
                p_record_type,
                p_record_id
            );

        ELSE

            RAISE EXCEPTION
                'Unsupported lifecycle operation.'
                USING ERRCODE = '22023';

    END CASE;

    -- Revalidate authorization after dependency locking.

    PERFORM public.authorize_inventory_lifecycle(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_operation_kind
    );

    v_created_at := clock_timestamp();

    -- Establish transaction-scoped authorization.

    INSERT INTO public.inventory_lifecycle_authorizations (
        transaction_id,
        workspace_id,
        authorization_id,
        request_id,
        record_id,
        record_type,
        actor_user_id,
        operation_kind,
        previous_status,
        resulting_status,
        expected_revision,
        resulting_revision,
        reason,
        created_at
    )
    VALUES (
        pg_current_xact_id(),
        p_workspace_id,
        v_operation_id,
        p_request_id,
        p_record_id,
        p_record_type,
        p_actor_user_id,
        p_operation_kind,
        v_previous_status,
        v_resulting_status,
        v_current_revision,
        v_next_revision,
        v_reason,
        v_created_at
    );

    -- ========================================================
    -- CORE-MANAGED INVENTORY RECORDS
    -- ========================================================

    IF p_record_type IN (
        'item',
        'material_profile'
    ) THEN

        IF p_operation_kind = 'delete' THEN

            -- Material profile deletion has already been
            -- rejected by the dependency validation function.

            DELETE FROM public.inventory_items
            WHERE workspace_id = p_workspace_id
              AND record_id = p_record_id;

            GET DIAGNOSTICS v_affected = ROW_COUNT;

            IF v_affected <> 1 THEN
                RAISE EXCEPTION
                    'Inventory item deletion count mismatch.'
                    USING ERRCODE = '55000';
            END IF;

            DELETE FROM public.opossum_records
            WHERE workspace_id = p_workspace_id
              AND id = p_record_id
              AND module_key = 'inventory'
              AND record_type = p_record_type;

            GET DIAGNOSTICS v_affected = ROW_COUNT;

        ELSE

            UPDATE public.opossum_records
            SET lifecycle_status = v_resulting_status,
                archived_at = CASE
                    WHEN v_resulting_status = 'archived'
                        THEN v_created_at
                    ELSE NULL
                END,
                deleted_at = NULL,
                updated_at = v_created_at
            WHERE workspace_id = p_workspace_id
              AND id = p_record_id
              AND module_key = 'inventory'
              AND record_type = p_record_type;

            GET DIAGNOSTICS v_affected = ROW_COUNT;

        END IF;

    ELSE

        -- ====================================================
        -- CONFIGURATION RECORDS
        -- ====================================================

        v_table_name := CASE p_record_type
            WHEN 'category' THEN 'inventory_categories'
            WHEN 'unit' THEN 'inventory_units'
            WHEN 'warehouse' THEN 'inventory_warehouses'
            WHEN 'location' THEN 'inventory_locations'
            WHEN 'lot' THEN 'inventory_lots'
        END;

        IF v_table_name IS NULL THEN
            RAISE EXCEPTION
                'Invalid configuration lifecycle table.'
                USING ERRCODE = '55000';
        END IF;

        IF p_operation_kind = 'delete' THEN

            EXECUTE format(
                'DELETE FROM public.%I
                 WHERE workspace_id = $1
                   AND id = $2',
                v_table_name
            )
            USING
                p_workspace_id,
                p_record_id;

        ELSE

            EXECUTE format(
                'UPDATE public.%I
                 SET archived_at = $3
                 WHERE workspace_id = $1
                   AND id = $2',
                v_table_name
            )
            USING
                p_workspace_id,
                p_record_id,
                CASE
                    WHEN v_resulting_status = 'archived'
                        THEN v_created_at
                    ELSE NULL
                END;

        END IF;

        GET DIAGNOSTICS v_affected = ROW_COUNT;

    END IF;

    IF v_affected <> 1 THEN
        RAISE EXCEPTION
            'Lifecycle operation affected an unexpected number of records.'
            USING ERRCODE = '55000';
    END IF;

    -- Construct the canonical operation result.

    v_result := jsonb_build_object(
        'operationId', v_operation_id,
        'requestId', p_request_id,
        'workspaceId', p_workspace_id,
        'recordId', p_record_id,
        'recordType', p_record_type,
        'operationKind', p_operation_kind,
        'previousStatus', v_previous_status,
        'resultingStatus', v_resulting_status,
        'expectedRevision', v_current_revision,
        'resultingRevision', v_next_revision,
        'reason', v_reason,
        'createdAt', v_created_at,
        'replayed', false
    );

    -- Append immutable lifecycle history.

    INSERT INTO public.inventory_lifecycle_operations (
        id,
        workspace_id,
        request_id,
        record_id,
        record_type,
        actor_user_id,
        operation_kind,
        previous_status,
        resulting_status,
        expected_revision,
        resulting_revision,
        reason,
        operation_result,
        created_at
    )
    VALUES (
        v_operation_id,
        p_workspace_id,
        p_request_id,
        p_record_id,
        p_record_type,
        p_actor_user_id,
        p_operation_kind,
        v_previous_status,
        v_resulting_status,
        v_current_revision,
        v_next_revision,
        v_reason,
        v_result,
        v_created_at
    );

    -- Append corresponding CORE audit history.

    INSERT INTO public.opossum_audit_log (
        id,
        workspace_id,
        actor_user_id,
        record_id,
        module_key,
        action,
        previous_data,
        new_data,
        created_at
    )
    VALUES (
        v_operation_id,
        p_workspace_id,
        p_actor_user_id,
        p_record_id,
        'inventory',
        'inventory.lifecycle.' || p_operation_kind,
        jsonb_build_object(
            'recordId', p_record_id,
            'recordType', p_record_type,
            'lifecycleStatus', v_previous_status
        ),
        v_result,
        v_created_at
    );

    -- Remove temporary transaction authorization.

    DELETE FROM public.inventory_lifecycle_authorizations
    WHERE transaction_id = pg_current_xact_id()
      AND workspace_id = p_workspace_id
      AND authorization_id = v_operation_id;

    GET DIAGNOSTICS v_affected = ROW_COUNT;

    IF v_affected <> 1 THEN
        RAISE EXCEPTION
            'Lifecycle authorization cleanup failed.'
            USING ERRCODE = '55000';
    END IF;

    -- Final authorization and expiration check.

    PERFORM public.authorize_inventory_lifecycle(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_operation_kind
    );

    RETURN v_result;

END;
$function$;

REVOKE ALL
ON FUNCTION public.execute_inventory_lifecycle(
    uuid,
    uuid,
    uuid,
    uuid,
    text,
    uuid,
    text,
    text,
    bigint
)
FROM PUBLIC;

-- ============================================================
-- SECTION 17: PUBLIC APPLICATION OPERATION FUNCTIONS
-- ============================================================

CREATE FUNCTION public.archive_inventory_record(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_reason text,
    p_expected_revision bigint
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$

    SELECT public.execute_inventory_lifecycle(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_request_id,
        p_record_type,
        p_record_id,
        'archive',
        p_reason,
        p_expected_revision
    );

$function$;

CREATE FUNCTION public.restore_inventory_record(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_reason text,
    p_expected_revision bigint
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$

    SELECT public.execute_inventory_lifecycle(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_request_id,
        p_record_type,
        p_record_id,
        'restore',
        p_reason,
        p_expected_revision
    );

$function$;

CREATE FUNCTION public.delete_inventory_record(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_reason text,
    p_expected_revision bigint
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$

    SELECT public.execute_inventory_lifecycle(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_request_id,
        p_record_type,
        p_record_id,
        'delete',
        p_reason,
        p_expected_revision
    );

$function$;

REVOKE ALL
ON FUNCTION public.archive_inventory_record(
    uuid,
    uuid,
    uuid,
    uuid,
    text,
    uuid,
    text,
    bigint
)
FROM PUBLIC;

REVOKE ALL
ON FUNCTION public.restore_inventory_record(
    uuid,
    uuid,
    uuid,
    uuid,
    text,
    uuid,
    text,
    bigint
)
FROM PUBLIC;

REVOKE ALL
ON FUNCTION public.delete_inventory_record(
    uuid,
    uuid,
    uuid,
    uuid,
    text,
    uuid,
    text,
    bigint
)
FROM PUBLIC;

-- ============================================================
-- SECTION 18: DEPENDENCY VALIDATION INDEXES
-- ============================================================

CREATE INDEX inventory_lifecycle_balance_unit_idx
ON public.inventory_stock_balances (
    workspace_id,
    unit_id
)
WHERE quantity <> 0;

CREATE INDEX inventory_lifecycle_balance_item_idx
ON public.inventory_stock_balances (
    workspace_id,
    item_id
)
WHERE quantity <> 0;

CREATE INDEX inventory_lifecycle_balance_location_idx
ON public.inventory_stock_balances (
    workspace_id,
    location_id
)
WHERE quantity <> 0;

CREATE INDEX inventory_lifecycle_balance_lot_idx
ON public.inventory_stock_balances (
    workspace_id,
    lot_id
)
WHERE quantity <> 0;

CREATE INDEX inventory_lifecycle_active_lots_idx
ON public.inventory_lots (
    workspace_id,
    item_id
)
WHERE archived_at IS NULL;

CREATE INDEX inventory_lifecycle_active_locations_idx
ON public.inventory_locations (
    workspace_id,
    warehouse_id
)
WHERE archived_at IS NULL;

CREATE INDEX inventory_lifecycle_registration_location_idx
ON public.inventory_item_registrations (
    workspace_id,
    opening_location_id
)
WHERE opening_location_id IS NOT NULL;

CREATE INDEX inventory_lifecycle_registration_lot_idx
ON public.inventory_item_registrations (
    workspace_id,
    opening_lot_id
)
WHERE opening_lot_id IS NOT NULL;

-- ============================================================
-- SECTION 19: EMBEDDED TRANSITION VERIFICATION
-- ============================================================

DO $$
DECLARE
    v_state text;
    v_operation text;
    v_result text;
    v_expected text;
    v_passed integer := 0;
BEGIN

    FOREACH v_state IN ARRAY ARRAY[
        'active',
        'archived',
        'deleted'
    ]
    LOOP

        FOREACH v_operation IN ARRAY ARRAY[
            'archive',
            'restore',
            'delete'
        ]
        LOOP

            v_expected := CASE

                WHEN v_state = 'active'
                 AND v_operation = 'archive'
                    THEN 'archived'

                WHEN v_state = 'archived'
                 AND v_operation = 'restore'
                    THEN 'active'

                WHEN v_state = 'archived'
                 AND v_operation = 'delete'
                    THEN 'deleted'

                ELSE NULL

            END;

            BEGIN

                v_result :=
                    public.validate_inventory_lifecycle_transition(
                        v_state,
                        v_operation
                    );

                IF v_expected IS NULL
                   OR v_result IS DISTINCT FROM v_expected
                THEN
                    RAISE EXCEPTION
                        'Unexpected lifecycle transition result.'
                        USING ERRCODE = 'P0001';
                END IF;

            EXCEPTION

                WHEN SQLSTATE '55000' THEN

                    IF v_expected IS NOT NULL THEN
                        RAISE;
                    END IF;

            END;

            v_passed := v_passed + 1;

        END LOOP;

    END LOOP;

    BEGIN

        PERFORM public.validate_inventory_lifecycle_transition(
            NULL,
            'archive'
        );

        RAISE EXCEPTION
            'Null lifecycle status was accepted.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN
            v_passed := v_passed + 1;

    END;

    BEGIN

        PERFORM public.validate_inventory_lifecycle_transition(
            'active',
            NULL
        );

        RAISE EXCEPTION
            'Null lifecycle operation was accepted.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN
            v_passed := v_passed + 1;

    END;

    BEGIN

        PERFORM public.validate_inventory_lifecycle_transition(
            'invalid',
            'archive'
        );

        RAISE EXCEPTION
            'Invalid lifecycle status was accepted.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN
            v_passed := v_passed + 1;

    END;

    BEGIN

        PERFORM public.validate_inventory_lifecycle_transition(
            'active',
            'invalid'
        );

        RAISE EXCEPTION
            'Invalid lifecycle operation was accepted.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN
            v_passed := v_passed + 1;

    END;

    IF v_passed <> 13 THEN
        RAISE EXCEPTION
            'Lifecycle transition verification count mismatch.';
    END IF;

    RAISE NOTICE
        'PASS: All % lifecycle transition scenarios verified.',
        v_passed;

END;
$$;

-- ============================================================
-- SECTION 20: EMBEDDED ARCHITECTURE VERIFICATION
-- ============================================================

DO $$
DECLARE
    v_count bigint;
BEGIN

    SELECT count(*)
    INTO v_count
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN (
          'inventory_lifecycle_operations',
          'inventory_lifecycle_authorizations'
      );

    IF v_count <> 2 THEN
        RAISE EXCEPTION
            'Lifecycle infrastructure table verification failed.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations
    ) THEN
        RAISE EXCEPTION
            'Lifecycle history must be empty after initial installation.';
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
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_registration_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_material_profile_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN
        RAISE EXCEPTION
            'Residual inventory transaction authorizations detected.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_namespace n
          ON n.oid = c.connamespace
        WHERE n.nspname = 'public'
          AND NOT c.convalidated
    ) THEN
        RAISE EXCEPTION
            'Unvalidated database constraints detected.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.opossum_records r
        WHERE r.module_key = 'inventory'
          AND (
              (
                  r.lifecycle_status = 'active'
                  AND (
                      r.archived_at IS NOT NULL
                      OR r.deleted_at IS NOT NULL
                  )
              )
              OR
              (
                  r.lifecycle_status = 'archived'
                  AND (
                      r.archived_at IS NULL
                      OR r.deleted_at IS NOT NULL
                  )
              )
          )
    ) THEN
        RAISE EXCEPTION
            'Existing inventory lifecycle timestamps are inconsistent.';
    END IF;

    RAISE NOTICE
        'PASS: Lifecycle infrastructure tables verified.';

    RAISE NOTICE
        'PASS: All six transaction authorization systems are empty.';

    RAISE NOTICE
        'PASS: All public database constraints are validated.';

    RAISE NOTICE
        'PASS: Existing lifecycle timestamps preserved.';

    RAISE NOTICE
        'PASS: Migration 023 embedded architecture verification completed.';

END;
$$;

-- ============================================================

-- ============================================================
-- SECTION 21: OPERATIONAL DEPENDENCY HARDENING
-- ============================================================

CREATE FUNCTION public.guard_inventory_operational_dependencies()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_status text;
BEGIN

    IF current_setting('transaction_isolation')
       IS DISTINCT FROM 'read committed'
    THEN
        RAISE EXCEPTION
            'Inventory dependency writes require READ COMMITTED isolation.'
            USING ERRCODE = '25000';
    END IF;

    -- ========================================================
    -- STORAGE LOCATION DEPENDENCIES
    -- ========================================================

    IF TG_TABLE_NAME = 'inventory_locations' THEN

        IF TG_OP = 'UPDATE' THEN

            IF NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id THEN
                RAISE EXCEPTION
                    'Storage location warehouse reassignment is prohibited.'
                    USING ERRCODE = '55000';
            END IF;

            IF NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at THEN
                RETURN NEW;
            END IF;

        END IF;

        IF NEW.archived_at IS NULL THEN

            PERFORM 1
            FROM public.inventory_warehouses w
            WHERE w.workspace_id = NEW.workspace_id
              AND w.id = NEW.warehouse_id
              AND w.archived_at IS NULL
            FOR SHARE OF w;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Active storage locations require an active warehouse.'
                    USING ERRCODE = '55000';
            END IF;

        END IF;

        RETURN NEW;

    END IF;

    -- ========================================================
    -- INVENTORY LOT DEPENDENCIES
    -- ========================================================

    IF TG_TABLE_NAME = 'inventory_lots' THEN

        IF TG_OP = 'UPDATE' THEN

            IF NEW.item_id IS DISTINCT FROM OLD.item_id THEN
                RAISE EXCEPTION
                    'Inventory lot item reassignment is prohibited.'
                    USING ERRCODE = '55000';
            END IF;

            IF NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at THEN
                RETURN NEW;
            END IF;

        END IF;

        IF NEW.archived_at IS NULL THEN

            PERFORM 1
            FROM public.opossum_records r
            WHERE r.workspace_id = NEW.workspace_id
              AND r.id = NEW.item_id
              AND r.module_key = 'inventory'
              AND r.record_type = 'item'
              AND r.lifecycle_status = 'active'
            FOR SHARE OF r;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Active inventory lots require an active inventory item.'
                    USING ERRCODE = '55000';
            END IF;

            PERFORM 1
            FROM public.inventory_items i
            WHERE i.workspace_id = NEW.workspace_id
              AND i.record_id = NEW.item_id
            FOR SHARE OF i;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Inventory lot parent item does not exist.'
                    USING ERRCODE = '55000';
            END IF;

        END IF;

        RETURN NEW;

    END IF;

    -- ========================================================
    -- INVENTORY ITEM DEPENDENCIES
    -- ========================================================

    IF TG_TABLE_NAME = 'inventory_items' THEN

        IF TG_OP = 'UPDATE' THEN

            IF NEW.record_id IS DISTINCT FROM OLD.record_id
               OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
            THEN
                RAISE EXCEPTION
                    'Inventory item identity is immutable.'
                    USING ERRCODE = '55000';
            END IF;

            IF NEW.category_id IS NOT DISTINCT FROM OLD.category_id
               AND NEW.unit_id IS NOT DISTINCT FROM OLD.unit_id
            THEN
                RETURN NEW;
            END IF;

            RAISE EXCEPTION
                'Direct inventory item dependency reassignment is prohibited.'
                USING ERRCODE = '55000';

        END IF;

        SELECT r.lifecycle_status
        INTO v_status
        FROM public.opossum_records r
        WHERE r.workspace_id = NEW.workspace_id
          AND r.id = NEW.record_id
          AND r.module_key = 'inventory'
          AND r.record_type = 'item'
        FOR SHARE OF r;

        IF NOT FOUND OR v_status IS DISTINCT FROM 'active' THEN
            RAISE EXCEPTION
                'New inventory items require an active CORE record.'
                USING ERRCODE = '55000';
        END IF;

        PERFORM 1
        FROM public.inventory_categories c
        WHERE c.workspace_id = NEW.workspace_id
          AND c.id = NEW.category_id
          AND c.archived_at IS NULL
        FOR SHARE OF c;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'New inventory items require an active category.'
                USING ERRCODE = '55000';
        END IF;

        PERFORM 1
        FROM public.inventory_units u
        WHERE u.workspace_id = NEW.workspace_id
          AND u.id = NEW.unit_id
          AND u.archived_at IS NULL
        FOR SHARE OF u;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'New inventory items require an active measurement unit.'
                USING ERRCODE = '55000';
        END IF;

        RETURN NEW;

    END IF;

    RAISE EXCEPTION
        'Unsupported operational dependency guard table.'
        USING ERRCODE = '55000';

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_operational_dependencies()
FROM PUBLIC;

CREATE TRIGGER inventory_locations_operational_dependencies
BEFORE INSERT OR UPDATE
ON public.inventory_locations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_operational_dependencies();

CREATE TRIGGER inventory_lots_operational_dependencies
BEFORE INSERT OR UPDATE
ON public.inventory_lots
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_operational_dependencies();

CREATE TRIGGER inventory_items_operational_dependencies
BEFORE INSERT OR UPDATE
ON public.inventory_items
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_operational_dependencies();

-- ============================================================
-- SECTION 22: OPERATIONAL DEPENDENCY GUARD VERIFICATION
-- ============================================================

DO $$
DECLARE
    v_count bigint;
BEGIN

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    JOIN pg_class c
      ON c.oid = t.tgrelid
    JOIN pg_namespace n
      ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND NOT t.tgisinternal
      AND t.tgenabled = 'O'
      AND (
          (
              c.relname = 'inventory_locations'
              AND t.tgname =
                  'inventory_locations_operational_dependencies'
          )
          OR
          (
              c.relname = 'inventory_lots'
              AND t.tgname =
                  'inventory_lots_operational_dependencies'
          )
          OR
          (
              c.relname = 'inventory_items'
              AND t.tgname =
                  'inventory_items_operational_dependencies'
          )
      );

    IF v_count <> 3 THEN
        RAISE EXCEPTION
            'Operational dependency guard verification failed.';
    END IF;

    RAISE NOTICE
        'PASS: All three operational dependency guards installed.';

END;
$$;


-- ============================================================
-- SECTION 23: HISTORICAL INTEGRITY HARDENING
-- ============================================================

CREATE FUNCTION public.verify_inventory_lifecycle_state(
    p_workspace_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_expected_status text,
    p_expected_timestamp timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_status text;
    v_archived_at timestamptz;
    v_table_name text;
    v_count bigint;
BEGIN

    IF p_record_type IN (
        'item',
        'material_profile'
    ) THEN

        SELECT
            r.lifecycle_status,
            r.archived_at
        INTO
            v_status,
            v_archived_at
        FROM public.opossum_records r
        WHERE r.workspace_id = p_workspace_id
          AND r.id = p_record_id
          AND r.module_key = 'inventory'
          AND r.record_type = p_record_type;

        GET DIAGNOSTICS v_count = ROW_COUNT;

        IF p_expected_status = 'deleted' THEN

            IF v_count <> 0 THEN
                RAISE EXCEPTION
                    'Permanent deletion has not removed the CORE record.'
                    USING ERRCODE = '55000';
            END IF;

            IF p_record_type = 'item' THEN

                IF EXISTS (
                    SELECT 1
                    FROM public.inventory_items i
                    WHERE i.workspace_id = p_workspace_id
                      AND i.record_id = p_record_id
                ) THEN
                    RAISE EXCEPTION
                        'Permanent deletion has not removed item details.'
                        USING ERRCODE = '55000';
                END IF;

            ELSE

                RAISE EXCEPTION
                    'Material profile permanent deletion is prohibited.'
                    USING ERRCODE = '55000';

            END IF;

            RETURN;

        END IF;

        IF v_count <> 1 THEN
            RAISE EXCEPTION
                'Lifecycle target CORE record is missing.'
                USING ERRCODE = '55000';
        END IF;

        IF p_record_type = 'item' THEN

            IF NOT EXISTS (
                SELECT 1
                FROM public.inventory_items i
                WHERE i.workspace_id = p_workspace_id
                  AND i.record_id = p_record_id
            ) THEN
                RAISE EXCEPTION
                    'Lifecycle target item details are missing.'
                    USING ERRCODE = '55000';
            END IF;

        ELSE

            IF NOT EXISTS (
                SELECT 1
                FROM public.inventory_material_profiles p
                WHERE p.workspace_id = p_workspace_id
                  AND p.record_id = p_record_id
            ) THEN
                RAISE EXCEPTION
                    'Lifecycle target material profile is missing.'
                    USING ERRCODE = '55000';
            END IF;

        END IF;

    ELSE

        v_table_name := CASE p_record_type
            WHEN 'category' THEN 'inventory_categories'
            WHEN 'unit' THEN 'inventory_units'
            WHEN 'warehouse' THEN 'inventory_warehouses'
            WHEN 'location' THEN 'inventory_locations'
            WHEN 'lot' THEN 'inventory_lots'
        END;

        IF v_table_name IS NULL THEN
            RAISE EXCEPTION
                'Unsupported lifecycle verification record type.'
                USING ERRCODE = '22023';
        END IF;

        EXECUTE format(
            'SELECT archived_at
             FROM public.%I
             WHERE workspace_id = $1
               AND id = $2',
            v_table_name
        )
        INTO v_archived_at
        USING p_workspace_id, p_record_id;

        GET DIAGNOSTICS v_count = ROW_COUNT;

        IF p_expected_status = 'deleted' THEN

            IF v_count <> 0 THEN
                RAISE EXCEPTION
                    'Permanent deletion has not removed the configuration record.'
                    USING ERRCODE = '55000';
            END IF;

            RETURN;

        END IF;

        IF v_count <> 1 THEN
            RAISE EXCEPTION
                'Lifecycle target configuration record is missing.'
                USING ERRCODE = '55000';
        END IF;

        v_status := CASE
            WHEN v_archived_at IS NULL THEN 'active'
            ELSE 'archived'
        END;

    END IF;

    IF v_status IS DISTINCT FROM p_expected_status THEN

        RAISE EXCEPTION
            'Actual lifecycle status does not match the operation result.'
            USING ERRCODE = '55000';

    END IF;

    IF p_expected_status = 'archived'
       AND v_archived_at
           IS DISTINCT FROM p_expected_timestamp
    THEN

        RAISE EXCEPTION
            'Actual archive timestamp does not match lifecycle history.'
            USING ERRCODE = '55000';

    END IF;

    IF p_expected_status = 'active'
       AND v_archived_at IS NOT NULL
    THEN

        RAISE EXCEPTION
            'Restored lifecycle record retains an archive timestamp.'
            USING ERRCODE = '55000';

    END IF;

END;
$function$;

REVOKE ALL
ON FUNCTION public.verify_inventory_lifecycle_state(
    uuid,
    text,
    uuid,
    text,
    timestamptz
)
FROM PUBLIC;

-- ============================================================
-- SECTION 24: LIFECYCLE AUDIT PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_lifecycle_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_history public.inventory_lifecycle_operations%ROWTYPE;
BEGIN

    IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN

        IF OLD.module_key = 'inventory'
           AND OLD.action LIKE 'inventory.lifecycle.%'
        THEN

            RAISE EXCEPTION
                'Inventory lifecycle audit history is immutable.'
                USING ERRCODE = '55000';

        END IF;

        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;

    END IF;

    IF NEW.module_key = 'inventory'
       AND NEW.action LIKE 'inventory.lifecycle.%'
    THEN

        IF TG_OP <> 'INSERT' THEN

            RAISE EXCEPTION
                'Existing audit records cannot become lifecycle history.'
                USING ERRCODE = '55000';

        END IF;

        SELECT h.*
        INTO v_history
        FROM public.inventory_lifecycle_operations h
        WHERE h.workspace_id = NEW.workspace_id
          AND h.id = NEW.id;

        IF NOT FOUND THEN

            RAISE EXCEPTION
                'Lifecycle audit requires corresponding operation history.'
                USING ERRCODE = '55000';

        END IF;

        PERFORM public.require_inventory_lifecycle_authorization(
            v_history.workspace_id,
            v_history.record_type::text,
            v_history.record_id,
            v_history.previous_status::text,
            v_history.resulting_status::text
        );

        IF NEW.actor_user_id IS DISTINCT FROM v_history.actor_user_id
           OR NEW.record_id IS DISTINCT FROM v_history.record_id
           OR NEW.created_at IS DISTINCT FROM v_history.created_at
           OR NEW.action IS DISTINCT FROM (
               'inventory.lifecycle.' || v_history.operation_kind
           )
           OR NEW.new_data IS DISTINCT FROM v_history.operation_result
           OR NEW.previous_data IS DISTINCT FROM jsonb_build_object(
               'recordId', v_history.record_id,
               'recordType', v_history.record_type,
               'lifecycleStatus', v_history.previous_status
           )
        THEN

            RAISE EXCEPTION
                'Lifecycle audit data does not match operation history.'
                USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_lifecycle_audit()
FROM PUBLIC;

CREATE TRIGGER inventory_lifecycle_audit_guard
BEFORE INSERT OR UPDATE OR DELETE
ON public.opossum_audit_log
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_lifecycle_audit();

-- ============================================================
-- SECTION 25: HISTORICAL INITIALIZATION PROTECTION
-- ============================================================

CREATE FUNCTION public.validate_inventory_initialization_retention(
    p_workspace_id uuid,
    p_record_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM public.inventory_item_registrations r
        WHERE r.workspace_id = p_workspace_id
          AND strpos(
              to_jsonb(r)::text,
              p_record_id::text
          ) > 0
    ) THEN
        RAISE EXCEPTION
            'Inventory identity is retained by registration history.'
            USING ERRCODE = '55000';
    END IF;

    -- Conservatively protect identifiers retained anywhere
    -- within immutable workspace initialization records.

    IF EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations i
        WHERE i.workspace_id = p_workspace_id
          AND strpos(
              to_jsonb(i)::text,
              p_record_id::text
          ) > 0
    ) THEN

        RAISE EXCEPTION
            'Inventory identity is retained by workspace initialization history.'
            USING ERRCODE = '55000';

    END IF;

END;
$function$;

REVOKE ALL
ON FUNCTION public.validate_inventory_initialization_retention(
    uuid,
    uuid
)
FROM PUBLIC;

-- ============================================================
-- SECTION 26: LIFECYCLE HISTORY STATE VERIFICATION
-- ============================================================

CREATE FUNCTION public.guard_inventory_lifecycle_history_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    PERFORM public.verify_inventory_lifecycle_state(
        NEW.workspace_id,
        NEW.record_type::text,
        NEW.record_id,
        NEW.resulting_status::text,
        NEW.created_at
    );

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_lifecycle_history_state()
FROM PUBLIC;

CREATE TRIGGER inventory_lifecycle_history_state_guard
BEFORE INSERT
ON public.inventory_lifecycle_operations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_lifecycle_history_state();

-- ============================================================
-- SECTION 27: SHARED HISTORY TRUNCATION PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_shared_history_truncate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    IF TG_TABLE_NAME = 'opossum_audit_log' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_lifecycle_operations
        ) THEN

            RAISE EXCEPTION
                'CORE audit truncation would destroy protected lifecycle history.'
                USING ERRCODE = '55000';

        END IF;

    ELSIF TG_TABLE_NAME = 'opossum_records' THEN

        IF EXISTS (
            SELECT 1
            FROM public.opossum_records r
            WHERE r.module_key = 'inventory'
        ) THEN

            RAISE EXCEPTION
                'CORE truncation would destroy protected inventory identities.'
                USING ERRCODE = '55000';

        END IF;

    ELSE

        RAISE EXCEPTION
            'Unsupported shared history truncation guard.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NULL;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_shared_history_truncate()
FROM PUBLIC;

CREATE TRIGGER inventory_core_history_no_truncate
BEFORE TRUNCATE
ON public.opossum_records
FOR EACH STATEMENT
EXECUTE FUNCTION public.guard_inventory_shared_history_truncate();

CREATE TRIGGER inventory_lifecycle_audit_no_truncate
BEFORE TRUNCATE
ON public.opossum_audit_log
FOR EACH STATEMENT
EXECUTE FUNCTION public.guard_inventory_shared_history_truncate();


-- ============================================================
-- SECTION 28: PERMANENT IDENTITY AND REFERENCE PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_deleted_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    PERFORM public.lock_inventory_permanent_identity(
        NEW.workspace_id,
        'core',
        NEW.id
    );

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations h
        WHERE h.record_id = NEW.id
          AND h.record_type IN (
              'item',
              'material_profile'
          )
          AND h.operation_kind = 'delete'
    ) THEN
        RAISE EXCEPTION
            'Permanently deleted CORE identity cannot be reused.'
            USING ERRCODE = '55000';
    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_deleted_identity()
FROM PUBLIC;

CREATE TRIGGER inventory_deleted_core_identity_guard
BEFORE INSERT OR UPDATE OF id
ON public.opossum_records
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_deleted_identity();

-- ============================================================
-- SECTION 29: LIFECYCLE AUTHORIZATION INTEGRITY
-- ============================================================

CREATE FUNCTION public.guard_inventory_lifecycle_authorization()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    IF TG_OP = 'UPDATE' THEN

        RAISE EXCEPTION
            'Lifecycle transaction authorizations cannot be modified.'
            USING ERRCODE = '55000';

    END IF;

    IF NEW.transaction_id IS DISTINCT FROM pg_current_xact_id() THEN

        RAISE EXCEPTION
            'Lifecycle authorization belongs to another transaction.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_lifecycle_authorization()
FROM PUBLIC;

CREATE TRIGGER inventory_lifecycle_authorization_guard
BEFORE INSERT OR UPDATE
ON public.inventory_lifecycle_authorizations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_lifecycle_authorization();

CREATE TRIGGER inventory_lifecycle_authorization_no_truncate
BEFORE TRUNCATE
ON public.inventory_lifecycle_authorizations
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_inventory_history_mutation();

-- ============================================================
-- SECTION 30: FINAL SOURCE ARCHITECTURE ASSERTIONS
-- ============================================================

DO $$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    ) THEN

        RAISE EXCEPTION
            'Unexpected residual lifecycle authorizations.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations
    ) THEN

        RAISE EXCEPTION
            'Unexpected lifecycle operation history during installation.';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        WHERE t.tgrelid =
            'public.opossum_records'::regclass
          AND t.tgname =
            'inventory_deleted_core_identity_guard'
          AND NOT t.tgisinternal
          AND t.tgenabled = 'O'
    ) THEN

        RAISE EXCEPTION
            'Permanent CORE identity guard verification failed.';

    END IF;

    RAISE NOTICE
        'PASS: Permanent CORE identity protection installed.';

    RAISE NOTICE
        'PASS: Lifecycle authorization integrity guards installed.';

    RAISE NOTICE
        'PASS: Final lifecycle architecture assertions completed.';

END;
$$;


-- ============================================================
-- SECTION 31: LIFECYCLE REVISION PROTECTION
-- ============================================================

CREATE UNIQUE INDEX inventory_lifecycle_record_revision_unique
ON public.inventory_lifecycle_operations (
    workspace_id,
    record_type,
    record_id,
    resulting_revision
);

CREATE FUNCTION public.guard_inventory_lifecycle_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_revision bigint;
BEGIN

    SELECT COALESCE(max(h.resulting_revision), 0)
    INTO v_revision
    FROM public.inventory_lifecycle_operations h
    WHERE h.workspace_id = NEW.workspace_id
      AND h.record_type = NEW.record_type
      AND h.record_id = NEW.record_id;

    IF NEW.expected_revision IS DISTINCT FROM v_revision
       OR NEW.resulting_revision IS DISTINCT FROM v_revision + 1
    THEN

        RAISE EXCEPTION
            'Lifecycle history revision sequence is invalid.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_lifecycle_revision()
FROM PUBLIC;

CREATE TRIGGER inventory_lifecycle_revision_guard
BEFORE INSERT
ON public.inventory_lifecycle_operations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_lifecycle_revision();

-- ============================================================
-- SECTION 32: LIFECYCLE REVISION ARCHITECTURE VERIFICATION
-- ============================================================

DO $$
DECLARE
    v_count bigint;
BEGIN

    SELECT count(*)
    INTO v_count
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN (
          'inventory_lifecycle_operations',
          'inventory_lifecycle_authorizations'
      )
      AND column_name IN (
          'expected_revision',
          'resulting_revision'
      )
      AND data_type = 'bigint'
      AND is_nullable = 'NO';

    IF v_count <> 4 THEN

        RAISE EXCEPTION
            'Lifecycle revision column verification failed.';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        WHERE t.tgrelid =
            'public.inventory_lifecycle_operations'::regclass
          AND t.tgname =
            'inventory_lifecycle_revision_guard'
          AND t.tgenabled = 'O'
          AND NOT t.tgisinternal
    ) THEN

        RAISE EXCEPTION
            'Lifecycle revision guard verification failed.';

    END IF;

    RAISE NOTICE
        'PASS: Lifecycle revision columns verified.';

    RAISE NOTICE
        'PASS: Lifecycle revision sequence protection installed.';

    RAISE NOTICE
        'PASS: Lifecycle revision architecture verification completed.';

END;
$$;


-- ============================================================
-- SECTION 33: PERMANENT IDENTITY CONCURRENCY PROTECTION
-- ============================================================

CREATE FUNCTION public.lock_inventory_permanent_identity(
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

    IF p_record_type IN (
        'core',
        'item',
        'material_profile'
    ) THEN

        v_lock_key :=
            'opossum.inventory.identity:core:'
            || p_record_id::text;

    ELSIF p_record_type IN (
        'category',
        'unit',
        'warehouse',
        'location',
        'lot'
    ) THEN

        v_lock_key :=
            'opossum.inventory.identity:'
            || p_workspace_id::text
            || ':'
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

CREATE INDEX inventory_lifecycle_deleted_core_identity_idx
ON public.inventory_lifecycle_operations (
    record_id
)
WHERE operation_kind = 'delete'
  AND record_type IN (
      'item',
      'material_profile'
  );

DO $$
BEGIN

    IF to_regprocedure(
        'public.lock_inventory_permanent_identity(uuid,text,uuid)'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Permanent identity lock function verification failed.';

    END IF;

    RAISE NOTICE
        'PASS: Permanent identity concurrency protection installed.';

END;
$$;


-- ============================================================
-- SECTION 34: PERMANENT INVENTORY REFERENCE RETENTION
-- ============================================================

CREATE TABLE public.inventory_retired_references (
    workspace_id uuid NOT NULL,

    item_id uuid NOT NULL,

    reference_number text NOT NULL,

    lifecycle_operation_id uuid NOT NULL,

    retired_at timestamptz NOT NULL,

    CONSTRAINT inventory_retired_references_pkey
        PRIMARY KEY (
            workspace_id,
            reference_number
        ),

    CONSTRAINT inventory_retired_references_item_unique
        UNIQUE (
            workspace_id,
            item_id
        ),

    CONSTRAINT inventory_retired_references_operation_unique
        UNIQUE (
            lifecycle_operation_id
        ),

    CONSTRAINT inventory_retired_references_workspace_fk
        FOREIGN KEY (workspace_id)
        REFERENCES public.workspaces(id)
        ON DELETE RESTRICT,

    CONSTRAINT inventory_retired_references_operation_fk
        FOREIGN KEY (
            workspace_id,
            lifecycle_operation_id
        )
        REFERENCES public.inventory_lifecycle_operations(
            workspace_id,
            id
        )
        ON DELETE RESTRICT
        DEFERRABLE INITIALLY DEFERRED,

    CONSTRAINT inventory_retired_references_value_check
        CHECK (
            char_length(btrim(reference_number)) > 0
        )
);

REVOKE ALL
ON TABLE public.inventory_retired_references
FROM PUBLIC;

CREATE TRIGGER inventory_retired_references_immutable
BEFORE UPDATE OR DELETE
ON public.inventory_retired_references
FOR EACH ROW
EXECUTE FUNCTION public.reject_inventory_history_mutation();

CREATE TRIGGER inventory_retired_references_no_truncate
BEFORE TRUNCATE
ON public.inventory_retired_references
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_inventory_history_mutation();

-- ============================================================
-- SECTION 35: CONTROLLED REFERENCE RETIREMENT
-- ============================================================

CREATE FUNCTION public.guard_inventory_reference_retirement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_authorization
        public.inventory_lifecycle_authorizations%ROWTYPE;

    v_reference text;
BEGIN

    v_authorization :=
        public.require_inventory_lifecycle_authorization(
            NEW.workspace_id,
            'item',
            NEW.item_id,
            'archived',
            'deleted'
        );

    IF NEW.lifecycle_operation_id
        IS DISTINCT FROM v_authorization.authorization_id
       OR NEW.retired_at
        IS DISTINCT FROM v_authorization.created_at
    THEN

        RAISE EXCEPTION
            'Reference retirement does not match its lifecycle authorization.'
            USING ERRCODE = '55000';

    END IF;

    SELECT i.reference_number::text
    INTO v_reference
    FROM public.inventory_items i
    WHERE i.workspace_id = NEW.workspace_id
      AND i.record_id = NEW.item_id;

    IF NOT FOUND
       OR v_reference IS DISTINCT FROM NEW.reference_number
    THEN

        RAISE EXCEPTION
            'Retired reference does not match the original inventory item.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_reference_retirement()
FROM PUBLIC;

CREATE TRIGGER inventory_reference_retirement_guard
BEFORE INSERT
ON public.inventory_retired_references
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_reference_retirement();

CREATE FUNCTION public.retire_inventory_item_reference()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_authorization
        public.inventory_lifecycle_authorizations%ROWTYPE;
BEGIN

    v_authorization :=
        public.require_inventory_lifecycle_authorization(
            OLD.workspace_id,
            'item',
            OLD.record_id,
            'archived',
            'deleted'
        );

    INSERT INTO public.inventory_retired_references (
        workspace_id,
        item_id,
        reference_number,
        lifecycle_operation_id,
        retired_at
    )
    VALUES (
        OLD.workspace_id,
        OLD.record_id,
        OLD.reference_number::text,
        v_authorization.authorization_id,
        v_authorization.created_at
    );

    RETURN OLD;

END;
$function$;

REVOKE ALL
ON FUNCTION public.retire_inventory_item_reference()
FROM PUBLIC;

CREATE TRIGGER inventory_items_retire_reference
BEFORE DELETE
ON public.inventory_items
FOR EACH ROW
EXECUTE FUNCTION public.retire_inventory_item_reference();

-- ============================================================
-- SECTION 36: RETIRED REFERENCE REUSE PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_retired_reference_reuse()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN

    IF current_setting('transaction_isolation')
        IS DISTINCT FROM 'read committed'
    THEN

        RAISE EXCEPTION
            'Inventory reference assignment requires READ COMMITTED isolation.'
            USING ERRCODE = '25000';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_retired_references r
        WHERE r.workspace_id = NEW.workspace_id
          AND (
              r.reference_number = NEW.reference_number::text

              OR

              (
                  r.reference_number ~ '^[0-9]+$'
                  AND NEW.reference_number::text ~ '^[0-9]+$'
                  AND ltrim(r.reference_number, '0')
                      = ltrim(NEW.reference_number::text, '0')
              )
          )
    ) THEN

        RAISE EXCEPTION
            'Permanently retired inventory reference numbers cannot be reused.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_retired_reference_reuse()
FROM PUBLIC;

CREATE TRIGGER inventory_items_retired_reference_guard
BEFORE INSERT OR UPDATE OF reference_number
ON public.inventory_items
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_retired_reference_reuse();

-- Check again after uniqueness enforcement and insertion.
-- This closes the window in which a concurrent deletion
-- could commit after the initial reference check.

CREATE TRIGGER inventory_items_retired_reference_final_guard
AFTER INSERT OR UPDATE OF reference_number
ON public.inventory_items
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_retired_reference_reuse();

-- ============================================================
-- SECTION 37: REFERENCE RETENTION ARCHITECTURE VERIFICATION
-- ============================================================

DO $$
DECLARE
    v_count bigint;
BEGIN

    IF to_regclass(
        'public.inventory_retired_references'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Retired reference registry verification failed.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_retired_references
    ) THEN

        RAISE EXCEPTION
            'Retired reference registry must begin empty.';

    END IF;

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    WHERE t.tgrelid = 'public.inventory_items'::regclass
      AND t.tgname IN (
          'inventory_items_retire_reference',
          'inventory_items_retired_reference_guard',
          'inventory_items_retired_reference_final_guard'
      )
      AND NOT t.tgisinternal
      AND t.tgenabled = 'O';

    IF v_count <> 3 THEN

        RAISE EXCEPTION
            'Inventory reference retention trigger verification failed.';

    END IF;

    RAISE NOTICE
        'PASS: Immutable retired reference registry installed.';

    RAISE NOTICE
        'PASS: Controlled reference retirement protection installed.';

    RAISE NOTICE
        'PASS: Retired reference reuse guards installed.';

END;
$$;


-- ============================================================
-- SECTION 38: PREVIOUS LIFECYCLE STATE VERIFICATION
-- ============================================================

CREATE FUNCTION public.guard_inventory_lifecycle_previous_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_actual_status text;
    v_expected_status text;
    v_current_revision bigint;
BEGIN

    PERFORM public.lock_inventory_permanent_identity(
        NEW.workspace_id,
        NEW.record_type::text,
        NEW.record_id
    );

    v_actual_status :=
        public.lock_inventory_lifecycle_record(
            NEW.workspace_id,
            NEW.record_type::text,
            NEW.record_id
        );

    IF v_actual_status IS DISTINCT FROM NEW.previous_status THEN

        RAISE EXCEPTION
            'Lifecycle authorization does not match the actual previous state.'
            USING ERRCODE = '55000';

    END IF;

    v_expected_status :=
        public.validate_inventory_lifecycle_transition(
            v_actual_status,
            NEW.operation_kind::text
        );

    IF v_expected_status IS DISTINCT FROM NEW.resulting_status THEN

        RAISE EXCEPTION
            'Lifecycle authorization contains an invalid resulting state.'
            USING ERRCODE = '55000';

    END IF;

    SELECT COALESCE(max(h.resulting_revision), 0)
    INTO v_current_revision
    FROM public.inventory_lifecycle_operations h
    WHERE h.workspace_id = NEW.workspace_id
      AND h.record_type = NEW.record_type
      AND h.record_id = NEW.record_id;

    IF NEW.expected_revision IS DISTINCT FROM v_current_revision
       OR NEW.resulting_revision
           IS DISTINCT FROM v_current_revision + 1
    THEN

        RAISE EXCEPTION
            'Lifecycle authorization contains an invalid revision sequence.'
            USING ERRCODE = '55000';

    END IF;

    CASE NEW.operation_kind

        WHEN 'archive' THEN

            PERFORM public.validate_inventory_archive_dependencies(
                NEW.workspace_id,
                NEW.record_type::text,
                NEW.record_id
            );

        WHEN 'restore' THEN

            PERFORM public.validate_inventory_restore_dependencies(
                NEW.workspace_id,
                NEW.record_type::text,
                NEW.record_id
            );

        WHEN 'delete' THEN

            PERFORM public.validate_inventory_initialization_retention(
                NEW.workspace_id,
                NEW.record_id
            );

            PERFORM public.validate_inventory_delete_dependencies(
                NEW.workspace_id,
                NEW.record_type::text,
                NEW.record_id
            );

        ELSE

            RAISE EXCEPTION
                'Unsupported lifecycle authorization operation.'
                USING ERRCODE = '22023';

    END CASE;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.guard_inventory_lifecycle_previous_state()
FROM PUBLIC;

CREATE TRIGGER inventory_lifecycle_previous_state_guard
BEFORE INSERT
ON public.inventory_lifecycle_authorizations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_lifecycle_previous_state();

-- ============================================================
-- SECTION 39: PERMANENT DELETION REFERENCE VERIFICATION
-- ============================================================

CREATE FUNCTION public.verify_inventory_lifecycle_reference_retirement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_count bigint;
BEGIN

    SELECT count(*)
    INTO v_count
    FROM public.inventory_retired_references r
    WHERE r.workspace_id = NEW.workspace_id
      AND r.lifecycle_operation_id = NEW.id;

    IF NEW.record_type = 'item'
       AND NEW.operation_kind = 'delete'
    THEN

        IF v_count <> 1 THEN

            RAISE EXCEPTION
                'Permanent item deletion requires exactly one retired reference.'
                USING ERRCODE = '55000';

        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM public.inventory_retired_references r
            WHERE r.workspace_id = NEW.workspace_id
              AND r.lifecycle_operation_id = NEW.id
              AND r.item_id = NEW.record_id
              AND r.retired_at = NEW.created_at
        ) THEN

            RAISE EXCEPTION
                'Retired reference does not match permanent deletion history.'
                USING ERRCODE = '55000';

        END IF;

    ELSE

        IF v_count <> 0 THEN

            RAISE EXCEPTION
                'Reference retirement is only permitted for permanent item deletion.'
                USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL
ON FUNCTION public.verify_inventory_lifecycle_reference_retirement()
FROM PUBLIC;

CREATE TRIGGER inventory_lifecycle_reference_retirement_guard
BEFORE INSERT
ON public.inventory_lifecycle_operations
FOR EACH ROW
EXECUTE FUNCTION
    public.verify_inventory_lifecycle_reference_retirement();

-- ============================================================
-- SECTION 40: FINAL TRANSACTION INTEGRITY VERIFICATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_lifecycle_final_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_latest_revision bigint;
BEGIN

    SELECT max(h.resulting_revision)
    INTO v_latest_revision
    FROM public.inventory_lifecycle_operations h
    WHERE h.workspace_id = NEW.workspace_id
      AND h.record_type = NEW.record_type
      AND h.record_id = NEW.record_id;

    -- Multiple valid lifecycle operations may occur within
    -- one transaction. Only the latest revision must match
    -- the final physical record state.

    IF NEW.resulting_revision = v_latest_revision THEN

        PERFORM public.verify_inventory_lifecycle_state(
            NEW.workspace_id,
            NEW.record_type::text,
            NEW.record_id,
            NEW.resulting_status::text,
            NEW.created_at
        );

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations a
        WHERE a.transaction_id = pg_current_xact_id()
          AND a.workspace_id = NEW.workspace_id
          AND a.record_type = NEW.record_type
          AND a.record_id = NEW.record_id
    ) THEN

        RAISE EXCEPTION
            'Lifecycle operation retains an unresolved authorization.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NULL;

END;
$function$;

REVOKE ALL
ON FUNCTION public.validate_inventory_lifecycle_final_integrity()
FROM PUBLIC;

CREATE CONSTRAINT TRIGGER inventory_lifecycle_final_integrity
AFTER INSERT
ON public.inventory_lifecycle_operations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION
    public.validate_inventory_lifecycle_final_integrity();

-- ============================================================
-- SECTION 41: FINAL INTEGRITY ARCHITECTURE ASSERTIONS
-- ============================================================

DO $$
DECLARE
    v_count bigint;
BEGIN

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    WHERE NOT t.tgisinternal
      AND t.tgenabled = 'O'
      AND (
          (
              t.tgrelid =
                  'public.inventory_lifecycle_authorizations'::regclass
              AND t.tgname =
                  'inventory_lifecycle_previous_state_guard'
          )
          OR
          (
              t.tgrelid =
                  'public.inventory_lifecycle_operations'::regclass
              AND t.tgname =
                  'inventory_lifecycle_reference_retirement_guard'
          )
          OR
          (
              t.tgrelid =
                  'public.inventory_lifecycle_operations'::regclass
              AND t.tgname =
                  'inventory_lifecycle_final_integrity'
          )
      );

    IF v_count <> 3 THEN

        RAISE EXCEPTION
            'Final lifecycle integrity trigger verification failed.';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        WHERE t.tgrelid =
            'public.inventory_lifecycle_operations'::regclass
          AND t.tgname =
            'inventory_lifecycle_final_integrity'
          AND t.tgdeferrable
          AND t.tginitdeferred
    ) THEN

        RAISE EXCEPTION
            'Deferred lifecycle integrity verification failed.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_authorizations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations
    )
    OR EXISTS (
        SELECT 1
        FROM public.inventory_retired_references
    ) THEN

        RAISE EXCEPTION
            'Lifecycle infrastructure contains unexpected initial records.';

    END IF;

    RAISE NOTICE
        'PASS: Previous lifecycle state verification installed.';

    RAISE NOTICE
        'PASS: Permanent deletion reference verification installed.';

    RAISE NOTICE
        'PASS: Deferred final transaction integrity installed.';

    RAISE NOTICE
        'PASS: Final lifecycle integrity architecture verified.';

END;
$$;

-- END OF MIGRATION 023
-- OPOSSUM CORE
-- Inventory Lifecycle Management
-- ============================================================