-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- Migration 028
-- Controlled Inventory Configuration Management
--
-- SECTION A: Configuration History and Authorization
-- ============================================================


-- ============================================================
-- 01: VERIFY PREREQUISITE ARCHITECTURE
-- ============================================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '027'
    ) THEN
        RAISE EXCEPTION
            'Migration 027 is required.';
    END IF;

    IF to_regclass(
        'public.inventory_configuration_operations'
    ) IS NOT NULL
    OR to_regclass(
        'public.inventory_configuration_authorizations'
    ) IS NOT NULL
    THEN
        RAISE EXCEPTION
            'Configuration management architecture already exists.';
    END IF;

    IF to_regclass(
        'public.opossum_core_identity_registry'
    ) IS NULL THEN
        RAISE EXCEPTION
            'CORE identity registry is required.';
    END IF;
END;
$$;


-- ============================================================
-- 02: PERMANENT CONFIGURATION OPERATION HISTORY
-- ============================================================

CREATE TABLE public.inventory_configuration_operations (

    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id uuid NOT NULL
        REFERENCES public.workspaces(id)
        ON DELETE RESTRICT,

    request_id uuid NOT NULL,

    record_id uuid NOT NULL,

    record_type varchar(30) NOT NULL,

    actor_user_id uuid NOT NULL,

    operation_kind varchar(20) NOT NULL,

    expected_revision bigint NOT NULL,

    resulting_revision bigint NOT NULL,

    expected_lifecycle_revision bigint NOT NULL,

    operation_payload jsonb NOT NULL,

    previous_definition jsonb,

    resulting_definition jsonb NOT NULL,

    operation_result jsonb NOT NULL,

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    CONSTRAINT inventory_configuration_operation_type_check
        CHECK (
            record_type IN (
                'category',
                'unit',
                'warehouse',
                'location',
                'lot'
            )
        ),

    CONSTRAINT inventory_configuration_operation_kind_check
        CHECK (
            operation_kind IN (
                'create',
                'update'
            )
        ),

    CONSTRAINT inventory_configuration_revision_check
        CHECK (
            expected_revision >= 0
            AND resulting_revision = expected_revision + 1
            AND expected_lifecycle_revision >= 0
        ),

    CONSTRAINT inventory_configuration_definition_check
        CHECK (
            jsonb_typeof(operation_payload) = 'object'
            AND jsonb_typeof(resulting_definition) = 'object'
            AND jsonb_typeof(operation_result) = 'object'
            AND (
                previous_definition IS NULL
                OR jsonb_typeof(previous_definition) = 'object'
            )
        ),

    CONSTRAINT inventory_configuration_creation_check
        CHECK (
            (
                operation_kind = 'create'
                AND expected_revision = 0
                AND resulting_revision = 1
                AND expected_lifecycle_revision = 0
                AND previous_definition IS NULL
            )
            OR
            (
                operation_kind = 'update'
                AND previous_definition IS NOT NULL
            )
        ),

    CONSTRAINT inventory_configuration_request_unique
        UNIQUE (
            workspace_id,
            request_id
        ),

    CONSTRAINT inventory_configuration_revision_unique
        UNIQUE (
            workspace_id,
            record_type,
            record_id,
            resulting_revision
        )
);


-- ============================================================
-- 03: TRANSACTION-SCOPED CONFIGURATION AUTHORIZATION
-- ============================================================

CREATE TABLE public.inventory_configuration_authorizations (

    transaction_id xid8 NOT NULL,

    workspace_id uuid NOT NULL,

    authorization_id uuid NOT NULL,

    request_id uuid NOT NULL,

    record_id uuid NOT NULL,

    record_type varchar(30) NOT NULL,

    actor_user_id uuid NOT NULL,

    operation_kind varchar(20) NOT NULL,

    expected_revision bigint NOT NULL,

    resulting_revision bigint NOT NULL,

    expected_lifecycle_revision bigint NOT NULL,

    operation_payload jsonb NOT NULL,

    previous_definition jsonb,

    resulting_definition jsonb NOT NULL,

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    PRIMARY KEY (
        transaction_id,
        authorization_id
    ),

    CONSTRAINT inventory_configuration_gate_record_unique
        UNIQUE (
            transaction_id,
            workspace_id,
            record_type,
            record_id
        ),

    CONSTRAINT inventory_configuration_gate_request_unique
        UNIQUE (
            transaction_id,
            workspace_id,
            request_id
        ),

    CONSTRAINT inventory_configuration_gate_type_check
        CHECK (
            record_type IN (
                'category',
                'unit',
                'warehouse',
                'location',
                'lot'
            )
        ),

    CONSTRAINT inventory_configuration_gate_kind_check
        CHECK (
            operation_kind IN (
                'create',
                'update'
            )
        ),

    CONSTRAINT inventory_configuration_gate_revision_check
        CHECK (
            expected_revision >= 0
            AND resulting_revision = expected_revision + 1
            AND expected_lifecycle_revision >= 0
        ),

    CONSTRAINT inventory_configuration_gate_definition_check
        CHECK (
            jsonb_typeof(operation_payload) = 'object'
            AND jsonb_typeof(resulting_definition) = 'object'
            AND (
                previous_definition IS NULL
                OR jsonb_typeof(previous_definition) = 'object'
            )
        ),

    CONSTRAINT inventory_configuration_gate_creation_check
        CHECK (
            (
                operation_kind = 'create'
                AND expected_revision = 0
                AND resulting_revision = 1
                AND expected_lifecycle_revision = 0
                AND previous_definition IS NULL
            )
            OR
            (
                operation_kind = 'update'
                AND previous_definition IS NOT NULL
            )
        )
);


-- ============================================================
-- 04: CONFIGURATION HISTORY INDEXES
-- ============================================================

CREATE INDEX inventory_configuration_history_record_idx
ON public.inventory_configuration_operations (
    workspace_id,
    record_type,
    record_id,
    created_at DESC
);

CREATE INDEX inventory_configuration_history_actor_idx
ON public.inventory_configuration_operations (
    workspace_id,
    actor_user_id,
    created_at DESC
);

CREATE UNIQUE INDEX inventory_configuration_creation_unique
ON public.inventory_configuration_operations (
    workspace_id,
    record_type,
    record_id
)
WHERE operation_kind = 'create';


-- ============================================================
-- 05: PERMANENT HISTORY PROTECTION
-- ============================================================

CREATE TRIGGER inventory_configuration_history_immutable
BEFORE UPDATE OR DELETE
ON public.inventory_configuration_operations
FOR EACH ROW
EXECUTE FUNCTION public.reject_inventory_history_mutation();

CREATE TRIGGER inventory_configuration_history_no_truncate
BEFORE TRUNCATE
ON public.inventory_configuration_operations
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_inventory_history_mutation();

CREATE TRIGGER inventory_configuration_gate_no_update
BEFORE UPDATE
ON public.inventory_configuration_authorizations
FOR EACH ROW
EXECUTE FUNCTION public.reject_inventory_history_mutation();

CREATE TRIGGER inventory_configuration_gate_no_truncate
BEFORE TRUNCATE
ON public.inventory_configuration_authorizations
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_inventory_history_mutation();


-- ============================================================
-- 06: RESTRICT PUBLIC ACCESS
-- ============================================================

REVOKE ALL
ON public.inventory_configuration_operations
FROM PUBLIC;

REVOKE ALL
ON public.inventory_configuration_authorizations
FROM PUBLIC;


-- ============================================================
-- 07: ARCHITECTURE DOCUMENTATION
-- ============================================================

COMMENT ON TABLE
public.inventory_configuration_operations IS
'Permanent configuration creation and modification history. Independent of physical configuration record retention.';

COMMENT ON TABLE
public.inventory_configuration_authorizations IS
'Temporary transaction-scoped authorization for controlled inventory configuration operations.';

COMMENT ON COLUMN
public.inventory_configuration_operations.expected_revision IS
'Configuration definition revision before the requested operation.';

COMMENT ON COLUMN
public.inventory_configuration_operations.expected_lifecycle_revision IS
'Lifecycle revision observed when the configuration modification was requested.';

COMMENT ON COLUMN
public.inventory_configuration_operations.previous_definition IS
'Complete configuration definition before modification.';

COMMENT ON COLUMN
public.inventory_configuration_operations.resulting_definition IS
'Complete configuration definition after the controlled operation.';


-- ============================================================
-- END SECTION A
-- SECTION B: CONTROLLED CONFIGURATION EXECUTION ENGINE
-- ============================================================


-- ============================================================
-- SECTION B
-- CONTROLLED CONFIGURATION EXECUTION ENGINE
-- ============================================================


-- ============================================================
-- 08: CONFIGURATION TABLE RESOLUTION
-- ============================================================

CREATE FUNCTION public.inventory_configuration_table(
    p_record_type text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_table text;
BEGIN

    v_table := CASE p_record_type
        WHEN 'category' THEN 'inventory_categories'
        WHEN 'unit' THEN 'inventory_units'
        WHEN 'warehouse' THEN 'inventory_warehouses'
        WHEN 'location' THEN 'inventory_locations'
        WHEN 'lot' THEN 'inventory_lots'
    END;

    IF v_table IS NULL THEN
        RAISE EXCEPTION
            'Unsupported inventory configuration type.'
            USING ERRCODE = '22023';
    END IF;

    RETURN v_table;

END;
$function$;


-- ============================================================
-- 09: CONFIGURATION AUTHENTICATION
-- ============================================================

CREATE FUNCTION public.authorize_inventory_configuration(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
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
            'Configuration authentication required.'
            USING ERRCODE = '28000';
    END IF;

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
            'Invalid or expired configuration session.'
            USING ERRCODE = '28000';
    END IF;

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

    IF NOT FOUND
       OR v_role NOT IN ('owner', 'admin', 'manager')
    THEN
        RAISE EXCEPTION
            'Inventory configuration management permission denied.'
            USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations
        WHERE workspace_id = p_workspace_id
    ) THEN
        RAISE EXCEPTION
            'Inventory workspace must be initialized.'
            USING ERRCODE = '55000';
    END IF;

    IF v_expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION
            'Configuration session expired during authorization.'
            USING ERRCODE = '28000';
    END IF;

END;
$function$;


-- ============================================================
-- 10: CONFIGURATION PAYLOAD VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_configuration_payload(
    p_record_type text,
    p_operation_kind text,
    p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_allowed text[];
    v_required text[];
    v_key text;
    v_value text;
    v_result jsonb := '{}'::jsonb;
    v_limit integer;
    v_parent uuid;
BEGIN

    PERFORM public.inventory_configuration_table(
        p_record_type
    );

    IF p_operation_kind IS NULL
       OR p_operation_kind NOT IN ('create', 'update')
    THEN
        RAISE EXCEPTION
            'Unsupported configuration operation.'
            USING ERRCODE = '22023';
    END IF;

    IF p_payload IS NULL
       OR jsonb_typeof(p_payload) <> 'object'
       OR p_payload = '{}'::jsonb
    THEN
        RAISE EXCEPTION
            'Configuration payload must be a nonempty object.'
            USING ERRCODE = '22023';
    END IF;

    CASE p_record_type

        WHEN 'category' THEN

            v_allowed := ARRAY['name', 'description'];
            v_required := ARRAY['name'];

        WHEN 'unit', 'warehouse' THEN

            v_allowed := ARRAY['code', 'name'];
            v_required := ARRAY['code', 'name'];

        WHEN 'location' THEN

            v_allowed := ARRAY['code', 'name'];
            v_required := ARRAY['code', 'name'];

            IF p_operation_kind = 'create' THEN

                v_allowed :=
                    v_allowed || ARRAY['warehouseId'];

                v_required :=
                    v_required || ARRAY['warehouseId'];

            END IF;

        WHEN 'lot' THEN

            v_allowed := ARRAY[
                'lotCode',
                'supplierLotCode',
                'notes'
            ];

            v_required := ARRAY['lotCode'];

            IF p_operation_kind = 'create' THEN

                v_allowed :=
                    v_allowed || ARRAY['itemId'];

                v_required :=
                    v_required || ARRAY['itemId'];

            END IF;

    END CASE;

    FOR v_key IN
        SELECT jsonb_object_keys(p_payload)
    LOOP

        IF NOT (v_key = ANY(v_allowed)) THEN
            RAISE EXCEPTION
                'Unsupported configuration property: %.',
                v_key
                USING ERRCODE = '22023';
        END IF;

        IF jsonb_typeof(p_payload -> v_key)
            IS DISTINCT FROM 'string'
        THEN
            RAISE EXCEPTION
                'Configuration property % must be a string.',
                v_key
                USING ERRCODE = '22023';
        END IF;

        v_value := p_payload ->> v_key;

        IF v_key IN ('warehouseId', 'itemId') THEN

            BEGIN
                v_parent := v_value::uuid;
            EXCEPTION
                WHEN invalid_text_representation THEN
                    RAISE EXCEPTION
                        'Invalid configuration parent identity.'
                        USING ERRCODE = '22023';
            END;

            v_result := v_result ||
                jsonb_build_object(
                    v_key,
                    v_parent::text
                );

            CONTINUE;

        END IF;

        IF v_key NOT IN ('description', 'notes') THEN
            v_value := btrim(v_value);
        END IF;

        v_limit := CASE

            WHEN v_key = 'name'
                 AND p_record_type IN ('warehouse', 'location')
                THEN 150

            WHEN v_key = 'name' THEN 100

            WHEN v_key = 'code'
                 AND p_record_type = 'unit'
                THEN 30

            WHEN v_key = 'code' THEN 50

            WHEN v_key IN (
                'lotCode',
                'supplierLotCode'
            ) THEN 100

            ELSE 10000

        END;

        IF length(v_value) > v_limit THEN
            RAISE EXCEPTION
                'Configuration property % exceeds supported length.',
                v_key
                USING ERRCODE = '22023';
        END IF;

        IF v_key IN ('name', 'code', 'lotCode')
           AND v_value = ''
        THEN
            RAISE EXCEPTION
                'Configuration property % cannot be empty.',
                v_key
                USING ERRCODE = '22023';
        END IF;

        v_result := v_result ||
            jsonb_build_object(v_key, v_value);

    END LOOP;

    IF p_operation_kind = 'create' THEN

        FOREACH v_key IN ARRAY v_required
        LOOP

            IF NOT (v_result ? v_key) THEN
                RAISE EXCEPTION
                    'Configuration property % is required.',
                    v_key
                    USING ERRCODE = '22023';
            END IF;

        END LOOP;

        IF p_record_type = 'category' THEN

            v_result :=
                jsonb_build_object('description', '')
                || v_result;

        ELSIF p_record_type = 'lot' THEN

            v_result :=
                jsonb_build_object(
                    'supplierLotCode', '',
                    'notes', ''
                )
                || v_result;

        END IF;

    END IF;

    RETURN v_result;

END;
$function$;


-- ============================================================
-- 11: CONFIGURATION AND LIFECYCLE REVISION INSPECTION
-- ============================================================

CREATE FUNCTION public.get_inventory_configuration_revisions(
    p_workspace_id uuid,
    p_record_type text,
    p_record_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_configuration_revision bigint;
    v_lifecycle_revision bigint;
BEGIN

    SELECT coalesce(max(resulting_revision), 0)
    INTO v_configuration_revision
    FROM public.inventory_configuration_operations
    WHERE workspace_id = p_workspace_id
      AND record_type = p_record_type
      AND record_id = p_record_id;

    SELECT coalesce(max(resulting_revision), 0)
    INTO v_lifecycle_revision
    FROM public.inventory_lifecycle_operations
    WHERE workspace_id = p_workspace_id
      AND record_type = p_record_type
      AND record_id = p_record_id;

    RETURN jsonb_build_object(
        'configurationRevision',
        v_configuration_revision,
        'lifecycleRevision',
        v_lifecycle_revision
    );

END;
$function$;


-- ============================================================
-- 12: HISTORICAL DEFINITION PROTECTION
-- ============================================================

CREATE FUNCTION public.validate_inventory_configuration_change(
    p_workspace_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_previous jsonb,
    p_resulting jsonb
)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
BEGIN

    IF p_record_type = 'unit'
       AND (
           p_previous -> 'code'
               IS DISTINCT FROM p_resulting -> 'code'
           OR p_previous -> 'name'
               IS DISTINCT FROM p_resulting -> 'name'
       )
    THEN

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
        )
        THEN
            RAISE EXCEPTION
                'Referenced measurement unit definitions cannot be changed.'
                USING ERRCODE = '55000';
        END IF;

    ELSIF p_record_type = 'warehouse'
       AND p_previous -> 'code'
           IS DISTINCT FROM p_resulting -> 'code'
    THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_locations
            WHERE workspace_id = p_workspace_id
              AND warehouse_id = p_record_id
        ) THEN
            RAISE EXCEPTION
                'Referenced warehouse codes cannot be changed.'
                USING ERRCODE = '55000';
        END IF;

    ELSIF p_record_type = 'location'
       AND p_previous -> 'code'
           IS DISTINCT FROM p_resulting -> 'code'
    THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_stock_balances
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
        )
        THEN
            RAISE EXCEPTION
                'Historically referenced location codes cannot be changed.'
                USING ERRCODE = '55000';
        END IF;

    ELSIF p_record_type = 'lot'
       AND (
           p_previous -> 'lot_code'
               IS DISTINCT FROM p_resulting -> 'lot_code'
           OR p_previous -> 'supplier_lot_code'
               IS DISTINCT FROM p_resulting -> 'supplier_lot_code'
       )
    THEN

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
        )
        THEN
            RAISE EXCEPTION
                'Historically referenced lot codes cannot be changed.'
                USING ERRCODE = '55000';
        END IF;

    END IF;

END;
$function$;


-- ============================================================
-- 13: CENTRAL CONFIGURATION EXECUTOR
-- ============================================================

CREATE FUNCTION public.execute_inventory_configuration(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_operation_kind text,
    p_expected_revision bigint,
    p_expected_lifecycle_revision bigint,
    p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_table text;

    v_operation_id uuid := gen_random_uuid();

    v_record_id uuid;

    v_existing
        public.inventory_configuration_operations%ROWTYPE;

    v_payload jsonb;
    v_previous jsonb;
    v_resulting jsonb;
    v_written jsonb;

    v_revisions jsonb;

    v_current_revision bigint;
    v_lifecycle_revision bigint;
    v_next_revision bigint;

    v_created_at timestamptz;

    v_result jsonb;
    v_affected bigint;

BEGIN

    IF current_setting('transaction_isolation')
        IS DISTINCT FROM 'read committed'
    THEN
        RAISE EXCEPTION
            'Configuration operations require READ COMMITTED isolation.'
            USING ERRCODE = '25000';
    END IF;

    PERFORM public.authorize_inventory_configuration(
        p_workspace_id,
        p_actor_user_id,
        p_session_id
    );

    v_table :=
        public.inventory_configuration_table(
            p_record_type
        );

    v_payload :=
        public.validate_inventory_configuration_payload(
            p_record_type,
            p_operation_kind,
            p_payload
        );

    IF p_request_id IS NULL
       OR p_expected_revision IS NULL
       OR p_expected_revision < 0
       OR p_expected_lifecycle_revision IS NULL
       OR p_expected_lifecycle_revision < 0
    THEN
        RAISE EXCEPTION
            'Invalid configuration request or revision.'
            USING ERRCODE = '22023';
    END IF;

    IF p_operation_kind = 'create'
       AND (
           p_record_id IS NOT NULL
           OR p_expected_revision <> 0
           OR p_expected_lifecycle_revision <> 0
       )
    THEN
        RAISE EXCEPTION
            'Configuration creation requires a new identity and zero revisions.'
            USING ERRCODE = '22023';
    END IF;

    IF p_operation_kind = 'update'
       AND p_record_id IS NULL
    THEN
        RAISE EXCEPTION
            'Configuration update requires an existing identity.'
            USING ERRCODE = '22023';
    END IF;

    -- Serialize request replay.

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'opossum.inventory.configuration:'
            || p_workspace_id::text
            || ':'
            || p_request_id::text,
            0
        )
    );

    PERFORM public.authorize_inventory_configuration(
        p_workspace_id,
        p_actor_user_id,
        p_session_id
    );

    SELECT *
    INTO v_existing
    FROM public.inventory_configuration_operations
    WHERE workspace_id = p_workspace_id
      AND request_id = p_request_id;

    IF FOUND THEN

        IF v_existing.actor_user_id
            IS DISTINCT FROM p_actor_user_id
        THEN
            RAISE EXCEPTION
                'Configuration request belongs to another actor.'
                USING ERRCODE = '42501';
        END IF;

        IF v_existing.record_type
                IS DISTINCT FROM p_record_type
           OR v_existing.operation_kind
                IS DISTINCT FROM p_operation_kind
           OR v_existing.operation_payload
                IS DISTINCT FROM v_payload
           OR v_existing.expected_revision
                IS DISTINCT FROM p_expected_revision
           OR v_existing.expected_lifecycle_revision
                IS DISTINCT FROM p_expected_lifecycle_revision
           OR (
                p_operation_kind = 'update'
                AND v_existing.record_id
                    IS DISTINCT FROM p_record_id
           )
        THEN
            RAISE EXCEPTION
                'Configuration request identity conflict.'
                USING ERRCODE = '23505';
        END IF;

        RETURN v_existing.operation_result
            || jsonb_build_object('replayed', true);

    END IF;

    -- Establish identity and coordinate with lifecycle writes.

    v_record_id := coalesce(
        p_record_id,
        gen_random_uuid()
    );

    PERFORM public.lock_inventory_permanent_identity(
        p_workspace_id,
        p_record_type,
        v_record_id
    );

    v_created_at := clock_timestamp();

    IF p_operation_kind = 'create' THEN

        v_current_revision := 0;
        v_lifecycle_revision := 0;

        v_resulting := jsonb_build_object(
            'id', v_record_id,
            'workspace_id', p_workspace_id,
            'archived_at', NULL,
            'created_at', v_created_at
        );

    ELSE

        EXECUTE format(
            'SELECT to_jsonb(t)
             FROM public.%I t
             WHERE workspace_id = $1
               AND id = $2
             FOR UPDATE',
            v_table
        )
        INTO v_previous
        USING p_workspace_id, v_record_id;

        IF v_previous IS NULL THEN
            RAISE EXCEPTION
                'Inventory configuration record not found.'
                USING ERRCODE = '22023';
        END IF;

        IF v_previous ->> 'archived_at' IS NOT NULL THEN
            RAISE EXCEPTION
                'Archived configuration records must be restored before editing.'
                USING ERRCODE = '55000';
        END IF;

        v_revisions :=
            public.get_inventory_configuration_revisions(
                p_workspace_id,
                p_record_type,
                v_record_id
            );

        v_current_revision :=
            (v_revisions ->> 'configurationRevision')::bigint;

        v_lifecycle_revision :=
            (v_revisions ->> 'lifecycleRevision')::bigint;

        IF v_current_revision
                IS DISTINCT FROM p_expected_revision
           OR v_lifecycle_revision
                IS DISTINCT FROM p_expected_lifecycle_revision
        THEN
            RAISE EXCEPTION
                'Stale configuration or lifecycle revision.'
                USING ERRCODE = '40001';
        END IF;

        v_resulting := v_previous;

    END IF;

    -- Construct the complete intended row.

    IF v_payload ? 'name' THEN
        v_resulting := v_resulting ||
            jsonb_build_object(
                'name',
                v_payload -> 'name'
            );
    END IF;

    IF v_payload ? 'description' THEN
        v_resulting := v_resulting ||
            jsonb_build_object(
                'description',
                v_payload -> 'description'
            );
    END IF;

    IF v_payload ? 'code' THEN
        v_resulting := v_resulting ||
            jsonb_build_object(
                'code',
                v_payload -> 'code'
            );
    END IF;

    IF v_payload ? 'warehouseId' THEN
        v_resulting := v_resulting ||
            jsonb_build_object(
                'warehouse_id',
                v_payload -> 'warehouseId'
            );
    END IF;

    IF v_payload ? 'itemId' THEN
        v_resulting := v_resulting ||
            jsonb_build_object(
                'item_id',
                v_payload -> 'itemId'
            );
    END IF;

    IF v_payload ? 'lotCode' THEN
        v_resulting := v_resulting ||
            jsonb_build_object(
                'lot_code',
                v_payload -> 'lotCode'
            );
    END IF;

    IF v_payload ? 'supplierLotCode' THEN
        v_resulting := v_resulting ||
            jsonb_build_object(
                'supplier_lot_code',
                v_payload -> 'supplierLotCode'
            );
    END IF;

    IF v_payload ? 'notes' THEN
        v_resulting := v_resulting ||
            jsonb_build_object(
                'notes',
                v_payload -> 'notes'
            );
    END IF;

    IF p_operation_kind = 'update' THEN

        IF v_previous IS NOT DISTINCT FROM v_resulting THEN
            RAISE EXCEPTION
                'Configuration update contains no changes.'
                USING ERRCODE = '22023';
        END IF;

        PERFORM public.validate_inventory_configuration_change(
            p_workspace_id,
            p_record_type,
            v_record_id,
            v_previous,
            v_resulting
        );

    END IF;

    v_next_revision := v_current_revision + 1;

    PERFORM public.authorize_inventory_configuration(
        p_workspace_id,
        p_actor_user_id,
        p_session_id
    );

    -- Establish exact transaction-scoped authorization.

    INSERT INTO public.inventory_configuration_authorizations (
        transaction_id,
        workspace_id,
        authorization_id,
        request_id,
        record_id,
        record_type,
        actor_user_id,
        operation_kind,
        expected_revision,
        resulting_revision,
        expected_lifecycle_revision,
        operation_payload,
        previous_definition,
        resulting_definition,
        created_at
    )
    VALUES (
        pg_current_xact_id(),
        p_workspace_id,
        v_operation_id,
        p_request_id,
        v_record_id,
        p_record_type,
        p_actor_user_id,
        p_operation_kind,
        v_current_revision,
        v_next_revision,
        v_lifecycle_revision,
        v_payload,
        v_previous,
        v_resulting,
        v_created_at
    );

    -- Perform the controlled physical write.

    IF p_operation_kind = 'create' THEN

        EXECUTE format(
            'INSERT INTO public.%I AS t
             SELECT *
             FROM jsonb_populate_record(
                 NULL::public.%I,
                 $1
             )
             RETURNING to_jsonb(t)',
            v_table,
            v_table
        )
        INTO v_written
        USING v_resulting;

    ELSE

        CASE p_record_type

            WHEN 'category' THEN

                UPDATE public.inventory_categories AS t
                SET name = v_resulting ->> 'name',
                    description = v_resulting ->> 'description'
                WHERE workspace_id = p_workspace_id
                  AND id = v_record_id
                RETURNING to_jsonb(t)
                INTO v_written;

            WHEN 'unit' THEN

                UPDATE public.inventory_units AS t
                SET code = v_resulting ->> 'code',
                    name = v_resulting ->> 'name'
                WHERE workspace_id = p_workspace_id
                  AND id = v_record_id
                RETURNING to_jsonb(t)
                INTO v_written;

            WHEN 'warehouse' THEN

                UPDATE public.inventory_warehouses AS t
                SET code = v_resulting ->> 'code',
                    name = v_resulting ->> 'name'
                WHERE workspace_id = p_workspace_id
                  AND id = v_record_id
                RETURNING to_jsonb(t)
                INTO v_written;

            WHEN 'location' THEN

                UPDATE public.inventory_locations AS t
                SET code = v_resulting ->> 'code',
                    name = v_resulting ->> 'name'
                WHERE workspace_id = p_workspace_id
                  AND id = v_record_id
                RETURNING to_jsonb(t)
                INTO v_written;

            WHEN 'lot' THEN

                UPDATE public.inventory_lots AS t
                SET lot_code = v_resulting ->> 'lot_code',
                    supplier_lot_code =
                        v_resulting ->> 'supplier_lot_code',
                    notes = v_resulting ->> 'notes'
                WHERE workspace_id = p_workspace_id
                  AND id = v_record_id
                RETURNING to_jsonb(t)
                INTO v_written;

        END CASE;

    END IF;

    IF v_written IS DISTINCT FROM v_resulting THEN
        RAISE EXCEPTION
            'Controlled configuration write differs from authorized definition.'
            USING ERRCODE = '55000';
    END IF;

    -- Construct canonical operation response.

    v_result := jsonb_build_object(
        'operationId', v_operation_id,
        'requestId', p_request_id,
        'workspaceId', p_workspace_id,
        'recordId', v_record_id,
        'recordType', p_record_type,
        'operationKind', p_operation_kind,
        'configurationRevision', v_next_revision,
        'lifecycleRevision', v_lifecycle_revision,
        'definition', v_written,
        'createdAt', v_created_at,
        'replayed', false
    );

    -- Append permanent configuration history.

    INSERT INTO public.inventory_configuration_operations (
        id,
        workspace_id,
        request_id,
        record_id,
        record_type,
        actor_user_id,
        operation_kind,
        expected_revision,
        resulting_revision,
        expected_lifecycle_revision,
        operation_payload,
        previous_definition,
        resulting_definition,
        operation_result,
        created_at
    )
    VALUES (
        v_operation_id,
        p_workspace_id,
        p_request_id,
        v_record_id,
        p_record_type,
        p_actor_user_id,
        p_operation_kind,
        v_current_revision,
        v_next_revision,
        v_lifecycle_revision,
        v_payload,
        v_previous,
        v_written,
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
        v_record_id,
        'inventory',
        'inventory.configuration.' || p_operation_kind,
        v_previous,
        v_result,
        v_created_at
    );

    -- Remove transaction authorization.

    DELETE FROM public.inventory_configuration_authorizations
    WHERE transaction_id = pg_current_xact_id()
      AND workspace_id = p_workspace_id
      AND authorization_id = v_operation_id;

    GET DIAGNOSTICS v_affected = ROW_COUNT;

    IF v_affected <> 1 THEN
        RAISE EXCEPTION
            'Configuration authorization cleanup failed.'
            USING ERRCODE = '55000';
    END IF;

    PERFORM public.authorize_inventory_configuration(
        p_workspace_id,
        p_actor_user_id,
        p_session_id
    );

    RETURN v_result;

END;
$function$;


-- ============================================================
-- 14: PUBLIC CONTROLLED CREATION ENTRY POINT
-- ============================================================

CREATE FUNCTION public.create_inventory_configuration(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_record_type text,
    p_payload jsonb
)
RETURNS jsonb
LANGUAGE sql
SET search_path TO 'pg_catalog'
AS $function$

    SELECT public.execute_inventory_configuration(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_request_id,
        p_record_type,
        NULL::uuid,
        'create',
        0::bigint,
        0::bigint,
        p_payload
    );

$function$;


-- ============================================================
-- 15: PUBLIC CONTROLLED UPDATE ENTRY POINT
-- ============================================================

CREATE FUNCTION public.update_inventory_configuration(
    p_workspace_id uuid,
    p_actor_user_id uuid,
    p_session_id uuid,
    p_request_id uuid,
    p_record_type text,
    p_record_id uuid,
    p_expected_revision bigint,
    p_expected_lifecycle_revision bigint,
    p_payload jsonb
)
RETURNS jsonb
LANGUAGE sql
SET search_path TO 'pg_catalog'
AS $function$

    SELECT public.execute_inventory_configuration(
        p_workspace_id,
        p_actor_user_id,
        p_session_id,
        p_request_id,
        p_record_type,
        p_record_id,
        'update',
        p_expected_revision,
        p_expected_lifecycle_revision,
        p_payload
    );

$function$;


-- ============================================================
-- 16: RESTRICT FUNCTION ACCESS
-- ============================================================

REVOKE ALL ON FUNCTION
public.inventory_configuration_table(text)
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.authorize_inventory_configuration(uuid, uuid, uuid)
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.validate_inventory_configuration_payload(
    text, text, jsonb
)
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.get_inventory_configuration_revisions(
    uuid, text, uuid
)
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.validate_inventory_configuration_change(
    uuid, text, uuid, jsonb, jsonb
)
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.execute_inventory_configuration(
    uuid, uuid, uuid, uuid,
    text, uuid, text, bigint, bigint, jsonb
)
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.create_inventory_configuration(
    uuid, uuid, uuid, uuid, text, jsonb
)
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.update_inventory_configuration(
    uuid, uuid, uuid, uuid,
    text, uuid, bigint, bigint, jsonb
)
FROM PUBLIC;


-- ============================================================
-- END SECTION B
-- SECTION C: CONTROLLED PHYSICAL WRITES AND FINAL VERIFICATION
-- ============================================================


-- ============================================================
-- SECTION C1
-- CONTROLLED PHYSICAL CONFIGURATION WRITES
-- ============================================================


-- ============================================================
-- 17: PROTECT INSTALLATION AGAINST COMPETING WRITES
-- ============================================================

LOCK TABLE
    public.inventory_categories,
    public.inventory_units,
    public.inventory_warehouses,
    public.inventory_locations,
    public.inventory_lots,
    public.inventory_initialization_authorizations,
    public.inventory_registration_authorizations
IN ACCESS EXCLUSIVE MODE;


-- ============================================================
-- 18: INITIALIZATION AUTHORIZATION INTEGRATION
-- ============================================================

DO $migration$
DECLARE
    v_definition text;
    v_authorization text;
    v_anchor text;
    v_updated text;
BEGIN

    SELECT pg_get_functiondef(
        'public.initialize_inventory_workspace(uuid,uuid,uuid)'
        ::regprocedure
    )
    INTO v_definition;

    v_authorization := substring(
        v_definition
        FROM
        'INSERT INTO public[.]inventory_initialization_authorizations[[:space:]]*[(][^;]+;'
    );

    IF v_authorization IS NULL THEN

        RAISE EXCEPTION
            'Initialization authorization source anchor missing.';

    END IF;

    IF (
        length(v_definition)
        - length(
            replace(
                v_definition,
                v_authorization,
                ''
            )
        )
    ) <> length(v_authorization) THEN

        RAISE EXCEPTION
            'Initialization authorization source anchor is ambiguous.';

    END IF;

    v_anchor :=
        'INSERT INTO public.inventory_categories (';

    IF (
        length(v_definition)
        - length(
            replace(
                v_definition,
                v_anchor,
                ''
            )
        )
    ) <> length(v_anchor) THEN

        RAISE EXCEPTION
            'Initialization category insertion anchor mismatch.';

    END IF;

    IF strpos(v_definition, v_authorization)
        <= strpos(v_definition, v_anchor)
    THEN

        RAISE EXCEPTION
            'Unexpected initialization authorization placement.';

    END IF;

    -- Preserve the complete existing initializer.
    -- Move only its transaction authorization insertion.

    v_updated := replace(
        v_definition,
        v_authorization,
        ''
    );

    v_updated := replace(
        v_updated,
        v_anchor,
        v_authorization
        || chr(10)
        || chr(10)
        || '    '
        || v_anchor
    );

    IF strpos(v_updated, v_authorization)
        >= strpos(v_updated, v_anchor)
    THEN

        RAISE EXCEPTION
            'Initialization authorization relocation failed.';

    END IF;

    EXECUTE v_updated;

END;
$migration$;


-- ============================================================
-- 19: INITIALIZATION AUTHORIZATION PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_initialization_gate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
BEGIN

    IF NEW.transaction_id
        IS DISTINCT FROM pg_current_xact_id()
    THEN

        RAISE EXCEPTION
            'Initialization authorization belongs to another transaction.'
            USING ERRCODE = '55000';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations i
        WHERE i.workspace_id = NEW.workspace_id
    ) THEN

        RAISE EXCEPTION
            'Initialized workspaces cannot establish another initialization authorization.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$function$;


CREATE TRIGGER inventory_initialization_gate_insert_guard
BEFORE INSERT
ON public.inventory_initialization_authorizations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_initialization_gate();


CREATE TRIGGER inventory_initialization_gate_no_update
BEFORE UPDATE
ON public.inventory_initialization_authorizations
FOR EACH ROW
EXECUTE FUNCTION public.reject_inventory_history_mutation();


CREATE TRIGGER inventory_initialization_gate_no_truncate
BEFORE TRUNCATE
ON public.inventory_initialization_authorizations
FOR EACH STATEMENT
EXECUTE FUNCTION public.reject_inventory_history_mutation();


-- ============================================================
-- 20: INITIALIZATION DEFERRED CLEANUP PROTECTION
-- ============================================================

CREATE FUNCTION public.validate_inventory_initialization_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM public.inventory_initialization_authorizations a
        WHERE a.transaction_id = NEW.transaction_id
          AND a.workspace_id = NEW.workspace_id
          AND a.initialization_id = NEW.initialization_id
    ) THEN

        RAISE EXCEPTION
            'Inventory initialization authorization was not cleared.'
            USING ERRCODE = '55000';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations i
        WHERE i.workspace_id = NEW.workspace_id
          AND i.initialization_id = NEW.initialization_id
          AND i.initialized_by = NEW.actor_user_id
    ) THEN

        RAISE EXCEPTION
            'Initialization authorization lacks corresponding history.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NULL;

END;
$function$;


CREATE CONSTRAINT TRIGGER inventory_initialization_gate_cleanup
AFTER INSERT
ON public.inventory_initialization_authorizations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.validate_inventory_initialization_cleanup();


-- ============================================================
-- 21: CONFIGURATION PHYSICAL WRITE GUARD
-- ============================================================

CREATE FUNCTION public.guard_inventory_configuration_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
DECLARE

    v_record_type text;

    v_previous jsonb;
    v_resulting jsonb;

    v_authorization
        public.inventory_configuration_authorizations%ROWTYPE;

BEGIN

    v_record_type := CASE TG_TABLE_NAME

        WHEN 'inventory_categories' THEN 'category'

        WHEN 'inventory_units' THEN 'unit'

        WHEN 'inventory_warehouses' THEN 'warehouse'

        WHEN 'inventory_locations' THEN 'location'

        WHEN 'inventory_lots' THEN 'lot'

    END;

    IF TG_TABLE_SCHEMA <> 'public'
       OR TG_WHEN <> 'BEFORE'
       OR TG_LEVEL <> 'ROW'
       OR TG_OP NOT IN ('INSERT', 'UPDATE')
       OR v_record_type IS NULL
    THEN

        RAISE EXCEPTION
            'Unexpected configuration write guard invocation.'
            USING ERRCODE = '55000';

    END IF;

    IF current_setting('transaction_isolation')
        IS DISTINCT FROM 'read committed'
    THEN

        RAISE EXCEPTION
            'Inventory configuration writes require READ COMMITTED isolation.'
            USING ERRCODE = '25000';

    END IF;

    v_resulting := to_jsonb(NEW);

    -- ========================================================
    -- EXISTING RECORD MODIFICATIONS
    -- ========================================================

    IF TG_OP = 'UPDATE' THEN

        v_previous := to_jsonb(OLD);

        IF NEW.id IS DISTINCT FROM OLD.id

           OR NEW.workspace_id
                IS DISTINCT FROM OLD.workspace_id

           OR NEW.created_at
                IS DISTINCT FROM OLD.created_at

        THEN

            RAISE EXCEPTION
                'Inventory configuration identity and creation timestamp are immutable.'
                USING ERRCODE = '55000';

        END IF;

        IF v_record_type = 'location'
           AND v_previous -> 'warehouse_id'
               IS DISTINCT FROM v_resulting -> 'warehouse_id'
        THEN

            RAISE EXCEPTION
                'Storage location warehouse reassignment is prohibited.'
                USING ERRCODE = '55000';

        END IF;

        IF v_record_type = 'lot'
           AND v_previous -> 'item_id'
               IS DISTINCT FROM v_resulting -> 'item_id'
        THEN

            RAISE EXCEPTION
                'Inventory lot item reassignment is prohibited.'
                USING ERRCODE = '55000';

        END IF;

        -- Lifecycle changes remain governed by the
        -- existing lifecycle authorization guard.

        IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN

            IF (
                v_previous - 'archived_at'
            )
            IS DISTINCT FROM (
                v_resulting - 'archived_at'
            )
            THEN

                RAISE EXCEPTION
                    'Lifecycle operations cannot modify configuration definitions.'
                    USING ERRCODE = '55000';

            END IF;

            RETURN NEW;

        END IF;

        IF OLD.archived_at IS NOT NULL THEN

            RAISE EXCEPTION
                'Archived configuration records cannot be edited.'
                USING ERRCODE = '55000';

        END IF;

        SELECT a.*
        INTO v_authorization
        FROM public.inventory_configuration_authorizations a
        WHERE a.transaction_id = pg_current_xact_id()
          AND a.workspace_id = NEW.workspace_id
          AND a.record_type = v_record_type
          AND a.record_id = NEW.id
          AND a.operation_kind = 'update';

        IF NOT FOUND

           OR v_authorization.previous_definition
                IS DISTINCT FROM v_previous

           OR v_authorization.resulting_definition
                IS DISTINCT FROM v_resulting

        THEN

            RAISE EXCEPTION
                'Direct inventory configuration modification is prohibited.'
                USING ERRCODE = '55000';

        END IF;

        PERFORM public.validate_inventory_configuration_change(
            NEW.workspace_id,
            v_record_type,
            NEW.id,
            v_previous,
            v_resulting
        );

        RETURN NEW;

    END IF;

    -- ========================================================
    -- CONTROLLED CONFIGURATION CREATION
    -- ========================================================

    SELECT a.*
    INTO v_authorization
    FROM public.inventory_configuration_authorizations a
    WHERE a.transaction_id = pg_current_xact_id()
      AND a.workspace_id = NEW.workspace_id
      AND a.record_type = v_record_type
      AND a.record_id = NEW.id
      AND a.operation_kind = 'create';

    IF FOUND THEN

        IF v_authorization.resulting_definition
            IS DISTINCT FROM v_resulting
        THEN

            RAISE EXCEPTION
                'Configuration creation differs from its authorization.'
                USING ERRCODE = '55000';

        END IF;

        RETURN NEW;

    END IF;

    -- ========================================================
    -- EXISTING WORKSPACE INITIALIZATION
    -- ========================================================

    IF v_record_type IN (
        'category',
        'unit',
        'warehouse',
        'location'
    )
    AND EXISTS (
        SELECT 1
        FROM public.inventory_initialization_authorizations a
        WHERE a.transaction_id = pg_current_xact_id()
          AND a.workspace_id = NEW.workspace_id
    )
    AND NOT EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations i
        WHERE i.workspace_id = NEW.workspace_id
    )
    THEN

        RETURN NEW;

    END IF;

    -- ========================================================
    -- EXISTING INVENTORY ITEM REGISTRATION
    -- ========================================================

    IF v_record_type = 'lot' THEN

        IF EXISTS (
            SELECT 1
            FROM public.inventory_registration_authorizations a
            WHERE a.transaction_id = pg_current_xact_id()
              AND a.workspace_id = NEW.workspace_id
              AND a.item_id = (
                  v_resulting ->> 'item_id'
              )::uuid
        )
        THEN

            RETURN NEW;

        END IF;

    END IF;

    RAISE EXCEPTION
        'Direct inventory configuration creation is prohibited.'
        USING ERRCODE = '55000';

END;
$function$;


-- ============================================================
-- 22: ATTACH CONFIGURATION WRITE GUARDS
-- ============================================================

DO $migration$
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
             BEFORE INSERT OR UPDATE
             ON public.%I
             FOR EACH ROW
             EXECUTE FUNCTION
                 public.guard_inventory_configuration_write()',
            v_table || '_controlled_write',
            v_table
        );

    END LOOP;

END;
$migration$;


-- ============================================================
-- 23: CONFIGURATION AUTHORIZATION INSERT PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_configuration_gate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
DECLARE

    v_table text;
    v_actual jsonb;
    v_revisions jsonb;

BEGIN

    IF NEW.transaction_id
        IS DISTINCT FROM pg_current_xact_id()
    THEN

        RAISE EXCEPTION
            'Configuration authorization belongs to another transaction.'
            USING ERRCODE = '55000';

    END IF;

    IF current_setting('transaction_isolation')
        IS DISTINCT FROM 'read committed'
    THEN

        RAISE EXCEPTION
            'Configuration authorizations require READ COMMITTED isolation.'
            USING ERRCODE = '25000';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.workspace_members m
        JOIN public.workspaces w
          ON w.id = m.workspace_id
        JOIN public.users u
          ON u.id = m.user_id
        WHERE m.workspace_id = NEW.workspace_id
          AND m.user_id = NEW.actor_user_id
          AND m.status = 'active'
          AND m.role IN ('owner', 'admin', 'manager')
          AND w.status = 'active'
          AND u.status = 'active'
    ) THEN

        RAISE EXCEPTION
            'Configuration authorization actor is not permitted.'
            USING ERRCODE = '42501';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_workspace_initializations
        WHERE workspace_id = NEW.workspace_id
    ) THEN

        RAISE EXCEPTION
            'Inventory workspace must be initialized.'
            USING ERRCODE = '55000';

    END IF;

    PERFORM public.lock_inventory_permanent_identity(
        NEW.workspace_id,
        NEW.record_type::text,
        NEW.record_id
    );

    v_table :=
        public.inventory_configuration_table(
            NEW.record_type::text
        );

    EXECUTE format(
        'SELECT to_jsonb(t)
         FROM public.%I t
         WHERE workspace_id = $1
           AND id = $2
         FOR UPDATE',
        v_table
    )
    INTO v_actual
    USING NEW.workspace_id, NEW.record_id;

    IF v_actual
        IS DISTINCT FROM NEW.previous_definition
    THEN

        RAISE EXCEPTION
            'Configuration authorization previous definition mismatch.'
            USING ERRCODE = '55000';

    END IF;

    IF NEW.operation_kind = 'update'
       AND v_actual ->> 'archived_at' IS NOT NULL
    THEN

        RAISE EXCEPTION
            'Archived configuration records cannot be edited.'
            USING ERRCODE = '55000';

    END IF;

    v_revisions :=
        public.get_inventory_configuration_revisions(
            NEW.workspace_id,
            NEW.record_type::text,
            NEW.record_id
        );

    IF NEW.expected_revision
            IS DISTINCT FROM (
                v_revisions ->> 'configurationRevision'
            )::bigint

       OR NEW.expected_lifecycle_revision
            IS DISTINCT FROM (
                v_revisions ->> 'lifecycleRevision'
            )::bigint

    THEN

        RAISE EXCEPTION
            'Configuration authorization revision mismatch.'
            USING ERRCODE = '40001';

    END IF;

    RETURN NEW;

END;
$function$;


CREATE TRIGGER inventory_configuration_gate_insert_guard
BEFORE INSERT
ON public.inventory_configuration_authorizations
FOR EACH ROW
EXECUTE FUNCTION public.guard_inventory_configuration_gate();


-- ============================================================
-- 24: RESTRICT INTERNAL FUNCTION ACCESS
-- ============================================================

REVOKE ALL ON FUNCTION
public.guard_inventory_initialization_gate()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.validate_inventory_initialization_cleanup()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.guard_inventory_configuration_write()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public.guard_inventory_configuration_gate()
FROM PUBLIC;


-- ============================================================
-- END SECTION C1
-- SECTION C2
-- FINAL ARCHITECTURE VERIFICATION
-- ============================================================


-- ============================================================
-- 25: VERIFY CONTROLLED CONFIGURATION WRITE GUARDS
-- ============================================================

DO $migration$
DECLARE
    v_count bigint;
    v_definition text;
    v_authorization text;
    v_category_insert text;
BEGIN

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    JOIN pg_class c
      ON c.oid = t.tgrelid
    JOIN pg_namespace n
      ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
          'inventory_categories',
          'inventory_units',
          'inventory_warehouses',
          'inventory_locations',
          'inventory_lots'
      )
      AND t.tgname = c.relname || '_controlled_write'
      AND t.tgfoid =
          'public.guard_inventory_configuration_write()'::regprocedure
      AND t.tgtype = 23
      AND t.tgenabled = 'O'
      AND NOT t.tgisinternal;

    IF v_count <> 5 THEN
        RAISE EXCEPTION
            'Expected five enabled controlled configuration write guards; found %.',
            v_count;
    END IF;

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    JOIN pg_class c
      ON c.oid = t.tgrelid
    JOIN pg_namespace n
      ON n.oid = c.relnamespace
    JOIN pg_proc p
      ON p.oid = t.tgfoid
    WHERE n.nspname = 'public'
      AND c.relname IN (
          'inventory_categories',
          'inventory_units',
          'inventory_warehouses',
          'inventory_locations',
          'inventory_lots'
      )
      AND p.proname = 'guard_inventory_configuration_lifecycle'
      AND t.tgenabled = 'O'
      AND NOT t.tgisinternal;

    IF v_count <> 5 THEN
        RAISE EXCEPTION
            'Existing configuration lifecycle guards were not preserved.';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    WHERE t.tgrelid =
          'public.inventory_configuration_authorizations'::regclass
      AND t.tgname = 'inventory_configuration_gate_insert_guard'
      AND t.tgfoid =
          'public.guard_inventory_configuration_gate()'::regprocedure
      AND t.tgtype = 7
      AND t.tgenabled = 'O'
      AND NOT t.tgisinternal;

    IF v_count <> 1 THEN
        RAISE EXCEPTION
            'Configuration authorization insert guard is missing or invalid.';
    END IF;

    SELECT pg_get_functiondef(
        'public.initialize_inventory_workspace(uuid,uuid,uuid)'::regprocedure
    )
    INTO v_definition;

    v_authorization :=
        'INSERT INTO public.inventory_initialization_authorizations (';
    v_category_insert :=
        'INSERT INTO public.inventory_categories (';

    IF (
        length(v_definition)
        - length(replace(v_definition, v_authorization, ''))
    ) <> length(v_authorization) THEN
        RAISE EXCEPTION
            'Workspace initializer must create exactly one initialization authorization.';
    END IF;

    IF (
        length(v_definition)
        - length(replace(v_definition, v_category_insert, ''))
    ) <> length(v_category_insert) THEN
        RAISE EXCEPTION
            'Workspace initializer category insertion anchor is missing or ambiguous.';
    END IF;

    IF strpos(v_definition, v_authorization)
       >= strpos(v_definition, v_category_insert) THEN
        RAISE EXCEPTION
            'Workspace initialization authorization must precede configuration writes.';
    END IF;

    RAISE NOTICE
        'PASS: Five controlled configuration write guards are enabled.';
    RAISE NOTICE
        'PASS: Existing configuration lifecycle guards are preserved.';
    RAISE NOTICE
        'PASS: Configuration authorization gate is enabled.';
    RAISE NOTICE
        'PASS: Workspace initialization authorization precedes configuration writes.';

END;
$migration$;


-- ============================================================
-- 26: VERIFY TRANSACTION AUTHORIZATION CLEANUP PROTECTIONS
-- ============================================================

DO $migration$
DECLARE
    v_count bigint;
BEGIN

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    WHERE t.tgrelid =
          'public.inventory_initialization_authorizations'::regclass
      AND t.tgname = 'inventory_initialization_gate_cleanup'
      AND t.tgfoid =
          'public.validate_inventory_initialization_cleanup()'::regprocedure
      AND t.tgtype = 5
      AND t.tgdeferrable
      AND t.tginitdeferred
      AND t.tgenabled = 'O'
      AND NOT t.tgisinternal;

    IF v_count <> 1 THEN
        RAISE EXCEPTION
            'Deferred initialization authorization cleanup guard is missing or invalid.';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    WHERE t.tgrelid =
          'public.inventory_initialization_authorizations'::regclass
      AND t.tgname IN (
          'inventory_initialization_gate_insert_guard',
          'inventory_initialization_gate_no_update',
          'inventory_initialization_gate_no_truncate'
      )
      AND (
          (t.tgname = 'inventory_initialization_gate_insert_guard'
           AND t.tgtype = 7)
          OR
          (t.tgname = 'inventory_initialization_gate_no_update'
           AND t.tgtype = 19)
          OR
          (t.tgname = 'inventory_initialization_gate_no_truncate'
           AND t.tgtype = 34)
      )
      AND t.tgenabled = 'O'
      AND NOT t.tgisinternal;

    IF v_count <> 3 THEN
        RAISE EXCEPTION
            'Initialization authorization protection is incomplete.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_initialization_authorizations
    ) THEN
        RAISE EXCEPTION
            'Residual inventory initialization authorizations detected.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_configuration_authorizations
    ) THEN
        RAISE EXCEPTION
            'Residual inventory configuration authorizations detected.';
    END IF;

    RAISE NOTICE
        'PASS: Deferred authorization cleanup protection is enabled.';
    RAISE NOTICE
        'PASS: No residual transaction-scoped authorizations remain.';

END;
$migration$;


-- ============================================================
-- 27: VERIFY IMMUTABLE CONFIGURATION HISTORY
-- ============================================================

DO $migration$
DECLARE
    v_count bigint;
BEGIN

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    WHERE t.tgrelid =
          'public.inventory_configuration_operations'::regclass
      AND t.tgname IN (
          'inventory_configuration_history_immutable',
          'inventory_configuration_history_no_truncate'
      )
      AND t.tgfoid =
          'public.reject_inventory_history_mutation()'::regprocedure
      AND (
          (t.tgname = 'inventory_configuration_history_immutable'
           AND t.tgtype = 27)
          OR
          (t.tgname = 'inventory_configuration_history_no_truncate'
           AND t.tgtype = 34)
      )
      AND t.tgenabled = 'O'
      AND NOT t.tgisinternal;

    IF v_count <> 2 THEN
        RAISE EXCEPTION
            'Immutable configuration history protections are incomplete.';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    WHERE t.tgrelid =
          'public.inventory_configuration_authorizations'::regclass
      AND t.tgname IN (
          'inventory_configuration_gate_no_update',
          'inventory_configuration_gate_no_truncate'
      )
      AND t.tgfoid =
          'public.reject_inventory_history_mutation()'::regprocedure
      AND (
          (t.tgname = 'inventory_configuration_gate_no_update'
           AND t.tgtype = 19)
          OR
          (t.tgname = 'inventory_configuration_gate_no_truncate'
           AND t.tgtype = 34)
      )
      AND t.tgenabled = 'O'
      AND NOT t.tgisinternal;

    IF v_count <> 2 THEN
        RAISE EXCEPTION
            'Configuration authorization mutation protections are incomplete.';
    END IF;

    IF has_table_privilege(
        'public',
        'public.inventory_configuration_operations',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) OR has_table_privilege(
        'public',
        'public.inventory_configuration_authorizations',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) THEN
        RAISE EXCEPTION
            'Configuration history tables must remain inaccessible to PUBLIC.';
    END IF;

    RAISE NOTICE
        'PASS: Configuration operation history is immutable and inaccessible to PUBLIC.';
    RAISE NOTICE
        'PASS: Transaction authorization mutation protections are enabled.';

END;
$migration$;


-- ============================================================
-- 28: VERIFY CONTROLLED FUNCTION ACCESS
-- ============================================================

DO $migration$
DECLARE
    v_function text;
    v_functions text[] := ARRAY[
        'public.inventory_configuration_table(text)',
        'public.authorize_inventory_configuration(uuid,uuid,uuid)',
        'public.validate_inventory_configuration_payload(text,text,jsonb)',
        'public.get_inventory_configuration_revisions(uuid,text,uuid)',
        'public.validate_inventory_configuration_change(uuid,text,uuid,jsonb,jsonb)',
        'public.execute_inventory_configuration(uuid,uuid,uuid,uuid,text,uuid,text,bigint,bigint,jsonb)',
        'public.create_inventory_configuration(uuid,uuid,uuid,uuid,text,jsonb)',
        'public.update_inventory_configuration(uuid,uuid,uuid,uuid,text,uuid,bigint,bigint,jsonb)',
        'public.guard_inventory_initialization_gate()',
        'public.validate_inventory_initialization_cleanup()',
        'public.guard_inventory_configuration_write()',
        'public.guard_inventory_configuration_gate()'
    ];
BEGIN

    FOREACH v_function IN ARRAY v_functions
    LOOP
        IF has_function_privilege(
            'public',
            v_function,
            'EXECUTE'
        ) THEN
            RAISE EXCEPTION
                'Internal inventory configuration function remains executable by PUBLIC: %.',
                v_function;
        END IF;
    END LOOP;

    RAISE NOTICE
        'PASS: Internal inventory configuration functions are not executable by PUBLIC.';

END;
$migration$;


-- ============================================================
-- END SECTION C2
-- END OF MIGRATION 028
-- ============================================================
-- ============================================================
