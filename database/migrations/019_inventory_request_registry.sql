-- ============================================================
-- OPOSSUM CORE
-- Migration 019: Inventory Shared Request Registry
--
-- Purpose:
-- Establish database-enforced request identity uniqueness
-- across all Inventory transaction classifications.
--
-- Preserve historical transaction records, existing posting
-- functions, authorization safeguards and idempotent replay.
--
-- Executed transactionally by the OPOSSUM migration runner.
-- ============================================================


-- ============================================================
-- SECTION 1: MIGRATION PREREQUISITES
-- ============================================================

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '018'
    )
    THEN

        RAISE EXCEPTION
            'Migration 019 requires Migration 018.'
            USING ERRCODE = '55000';

    END IF;

    IF to_regclass(
        'public.inventory_request_registry'
    ) IS NOT NULL
    THEN

        RAISE EXCEPTION
            'Inventory request registry already exists.'
            USING ERRCODE = '55000';

    END IF;

    IF to_regprocedure(
        'public.guard_inventory_request_identity()'
    ) IS NULL
    THEN

        RAISE EXCEPTION
            'Existing Inventory request identity guard is missing.'
            USING ERRCODE = '55000';

    END IF;

END;
$$;


-- ============================================================
-- SECTION 2: PROTECT HISTORICAL BACKFILL
-- ============================================================

-- Prevent concurrent transaction-table modifications while
-- historical request identities are inspected and registered.
--
-- Existing SELECT operations remain permitted.

SET LOCAL lock_timeout = '15s';

LOCK TABLE
    public.inventory_stock_movements,
    public.inventory_stock_transfers,
    public.inventory_stock_reversals
IN SHARE ROW EXCLUSIVE MODE;


-- ============================================================
-- SECTION 3: DETECT HISTORICAL REQUEST COLLISIONS
-- ============================================================

DO $$
DECLARE

    v_collision_count bigint;

BEGIN

    SELECT count(*)
    INTO v_collision_count
    FROM (

        SELECT
            identities.workspace_id,
            identities.request_id

        FROM (

            SELECT workspace_id, request_id
            FROM public.inventory_stock_movements

            UNION ALL

            SELECT workspace_id, request_id
            FROM public.inventory_stock_transfers

            UNION ALL

            SELECT workspace_id, request_id
            FROM public.inventory_stock_reversals

        ) AS identities

        GROUP BY
            identities.workspace_id,
            identities.request_id

        HAVING count(*) > 1

    ) AS collisions;

    IF v_collision_count > 0 THEN

        RAISE EXCEPTION
            'Historical Inventory request collisions detected: %. Migration aborted.',
            v_collision_count
            USING ERRCODE = '23505';

    END IF;

    RAISE NOTICE
        'Inventory request identity collision inspection passed.';

END;
$$;


-- ============================================================
-- SECTION 4: SHARED REQUEST REGISTRY
-- ============================================================

CREATE TABLE public.inventory_request_registry (

    workspace_id uuid NOT NULL,

    request_id uuid NOT NULL,

    operation_type varchar(30) NOT NULL,

    operation_id uuid NOT NULL,

    created_at timestamptz NOT NULL,

    CONSTRAINT inventory_request_registry_pkey
        PRIMARY KEY (
            workspace_id,
            request_id
        ),

    CONSTRAINT inventory_request_registry_operation_unique
        UNIQUE (
            workspace_id,
            operation_type,
            operation_id
        ),

    CONSTRAINT inventory_request_registry_workspace_fkey
        FOREIGN KEY (workspace_id)
        REFERENCES public.workspaces(id)
        ON DELETE RESTRICT,

    CONSTRAINT inventory_request_registry_operation_type_check
        CHECK (
            operation_type IN (
                'stock_movement',
                'stock_transfer',
                'stock_reversal'
            )
        )

);


REVOKE ALL ON TABLE
    public.inventory_request_registry
FROM PUBLIC;


CREATE INDEX inventory_request_registry_created_idx
ON public.inventory_request_registry (
    workspace_id,
    created_at DESC
);


-- ============================================================
-- SECTION 5: BACKFILL EXISTING STOCK MOVEMENT REQUESTS
-- ============================================================

INSERT INTO public.inventory_request_registry (

    workspace_id,
    request_id,
    operation_type,
    operation_id,
    created_at

)
SELECT

    m.workspace_id,
    m.request_id,
    'stock_movement',
    m.id,
    m.created_at

FROM public.inventory_stock_movements m;


-- ============================================================
-- SECTION 6: BACKFILL EXISTING TRANSFER REQUESTS
-- ============================================================

INSERT INTO public.inventory_request_registry (

    workspace_id,
    request_id,
    operation_type,
    operation_id,
    created_at

)
SELECT

    t.workspace_id,
    t.request_id,
    'stock_transfer',
    t.id,
    t.created_at

FROM public.inventory_stock_transfers t;


-- ============================================================
-- SECTION 7: BACKFILL EXISTING REVERSAL REQUESTS
-- ============================================================

INSERT INTO public.inventory_request_registry (

    workspace_id,
    request_id,
    operation_type,
    operation_id,
    created_at

)
SELECT

    r.workspace_id,
    r.request_id,
    'stock_reversal',
    r.id,
    r.created_at

FROM public.inventory_stock_reversals r;


-- ============================================================
-- SECTION 8: IMMUTABLE REQUEST HISTORY
-- ============================================================

CREATE TRIGGER inventory_request_registry_immutable
BEFORE UPDATE OR DELETE
ON public.inventory_request_registry
FOR EACH ROW
EXECUTE FUNCTION
    public.reject_inventory_history_mutation();


CREATE TRIGGER inventory_request_registry_no_truncate
BEFORE TRUNCATE
ON public.inventory_request_registry
FOR EACH STATEMENT
EXECUTE FUNCTION
    public.reject_inventory_history_mutation();


-- ============================================================
-- SECTION 9: CONTROLLED REQUEST REGISTRATION
-- ============================================================

-- Registry entries can only be created during a nested
-- database trigger execution.
--
-- The deferred relationship validation below additionally
-- requires a corresponding committed transaction record.
--
-- This is an integrity safeguard within the existing trusted
-- database-owner architecture, not a privilege boundary
-- against database owners.


CREATE FUNCTION public.guard_inventory_registry_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN

    IF pg_trigger_depth() < 2 THEN

        RAISE EXCEPTION
            'Inventory request registry requires controlled transaction registration.'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$$;


REVOKE ALL ON FUNCTION
    public.guard_inventory_registry_insert()
FROM PUBLIC;


CREATE TRIGGER inventory_request_registry_controlled_insert
BEFORE INSERT
ON public.inventory_request_registry
FOR EACH ROW
EXECUTE FUNCTION
    public.guard_inventory_registry_insert();


-- ============================================================
-- SECTION 10: REPLACE EXISTING REQUEST IDENTITY GUARD
-- ============================================================

-- Preserve the existing trigger function identity.
--
-- Existing movement, transfer and reversal triggers continue
-- invoking this function without requiring reconstruction.
--
-- The registry primary key replaces cross-table existence
-- checks as the final request uniqueness safeguard.
--
-- Existing operation-level advisory locks remain unchanged.


CREATE OR REPLACE FUNCTION
    public.guard_inventory_request_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE

    v_operation_type text;

BEGIN

    IF TG_TABLE_SCHEMA <> 'public'
       OR TG_OP <> 'INSERT'
       OR TG_WHEN <> 'BEFORE'
       OR TG_LEVEL <> 'ROW'
    THEN

        RAISE EXCEPTION
            'Unexpected Inventory request guard invocation.'
            USING ERRCODE = '55000';

    END IF;


    CASE TG_TABLE_NAME

        WHEN 'inventory_stock_movements' THEN

            v_operation_type := 'stock_movement';

        WHEN 'inventory_stock_transfers' THEN

            v_operation_type := 'stock_transfer';

        WHEN 'inventory_stock_reversals' THEN

            v_operation_type := 'stock_reversal';

        ELSE

            RAISE EXCEPTION
                'Unsupported Inventory transaction classification.'
                USING ERRCODE = '55000';

    END CASE;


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
        v_operation_type,
        NEW.id,
        NEW.created_at

    );


    RETURN NEW;

END;
$$;


REVOKE ALL ON FUNCTION
    public.guard_inventory_request_identity()
FROM PUBLIC;


-- ============================================================
-- SECTION 11: DEFERRED REGISTRY RELATIONSHIP VALIDATION
-- ============================================================

-- The registry entry is created by a BEFORE INSERT trigger.
-- Its corresponding transaction record does not yet exist
-- at the moment of registration.
--
-- A deferred constraint trigger verifies the relationship
-- before the transaction is allowed to commit.


CREATE FUNCTION public.validate_inventory_registry_relationship()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE

    v_valid boolean := false;

BEGIN

    CASE NEW.operation_type

        WHEN 'stock_movement' THEN

            SELECT EXISTS (

                SELECT 1

                FROM public.inventory_stock_movements m

                WHERE m.workspace_id = NEW.workspace_id
                  AND m.request_id = NEW.request_id
                  AND m.id = NEW.operation_id
                  AND m.created_at = NEW.created_at

            )
            INTO v_valid;


        WHEN 'stock_transfer' THEN

            SELECT EXISTS (

                SELECT 1

                FROM public.inventory_stock_transfers t

                WHERE t.workspace_id = NEW.workspace_id
                  AND t.request_id = NEW.request_id
                  AND t.id = NEW.operation_id
                  AND t.created_at = NEW.created_at

            )
            INTO v_valid;


        WHEN 'stock_reversal' THEN

            SELECT EXISTS (

                SELECT 1

                FROM public.inventory_stock_reversals r

                WHERE r.workspace_id = NEW.workspace_id
                  AND r.request_id = NEW.request_id
                  AND r.id = NEW.operation_id
                  AND r.created_at = NEW.created_at

            )
            INTO v_valid;


        ELSE

            RAISE EXCEPTION
                'Unsupported Inventory registry operation type.'
                USING ERRCODE = '55000';

    END CASE;


    IF v_valid IS DISTINCT FROM true THEN

        RAISE EXCEPTION
            'Inventory request registry has no matching transaction record.'
            USING ERRCODE = '23503';

    END IF;


    RETURN NEW;

END;
$$;


REVOKE ALL ON FUNCTION
    public.validate_inventory_registry_relationship()
FROM PUBLIC;


CREATE CONSTRAINT TRIGGER
    inventory_request_registry_relationship_constraint

AFTER INSERT
ON public.inventory_request_registry

DEFERRABLE INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION
    public.validate_inventory_registry_relationship();


-- ============================================================
-- SECTION 12: TRANSACTION-TO-REGISTRY RELATIONSHIPS
-- ============================================================

-- Every transaction must have a matching registry identity.
--
-- The deferred registry constraint validates the reverse
-- relationship, including operation classification and ID.


ALTER TABLE public.inventory_stock_movements

ADD CONSTRAINT inventory_movements_request_registry_fkey

FOREIGN KEY (
    workspace_id,
    request_id
)

REFERENCES public.inventory_request_registry (
    workspace_id,
    request_id
)

ON DELETE RESTRICT;


ALTER TABLE public.inventory_stock_transfers

ADD CONSTRAINT inventory_transfers_request_registry_fkey

FOREIGN KEY (
    workspace_id,
    request_id
)

REFERENCES public.inventory_request_registry (
    workspace_id,
    request_id
)

ON DELETE RESTRICT;


ALTER TABLE public.inventory_stock_reversals

ADD CONSTRAINT inventory_reversals_request_registry_fkey

FOREIGN KEY (
    workspace_id,
    request_id
)

REFERENCES public.inventory_request_registry (
    workspace_id,
    request_id
)

ON DELETE RESTRICT;


-- ============================================================
-- SECTION 13: HISTORICAL REQUEST RECONCILIATION
-- ============================================================

DO $$
DECLARE

    v_movements bigint;
    v_transfers bigint;
    v_reversals bigint;

    v_registry bigint;

    v_registered_movements bigint;
    v_registered_transfers bigint;
    v_registered_reversals bigint;

BEGIN

    SELECT count(*)
    INTO v_movements
    FROM public.inventory_stock_movements;


    SELECT count(*)
    INTO v_transfers
    FROM public.inventory_stock_transfers;


    SELECT count(*)
    INTO v_reversals
    FROM public.inventory_stock_reversals;


    SELECT count(*)
    INTO v_registry
    FROM public.inventory_request_registry;


    SELECT count(*)
    INTO v_registered_movements
    FROM public.inventory_request_registry
    WHERE operation_type = 'stock_movement';


    SELECT count(*)
    INTO v_registered_transfers
    FROM public.inventory_request_registry
    WHERE operation_type = 'stock_transfer';


    SELECT count(*)
    INTO v_registered_reversals
    FROM public.inventory_request_registry
    WHERE operation_type = 'stock_reversal';


    IF v_registry <>
        v_movements + v_transfers + v_reversals

        OR v_registered_movements <> v_movements

        OR v_registered_transfers <> v_transfers

        OR v_registered_reversals <> v_reversals

    THEN

        RAISE EXCEPTION
            'Inventory historical request registry count reconciliation failed.'
            USING ERRCODE = '55000';

    END IF;


    -- Verify every historical stock movement identity.

    IF EXISTS (

        SELECT 1

        FROM public.inventory_stock_movements m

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

    )
    THEN

        RAISE EXCEPTION
            'Historical stock movement request reconciliation failed.'
            USING ERRCODE = '55000';

    END IF;


    -- Verify every historical transfer identity.

    IF EXISTS (

        SELECT 1

        FROM public.inventory_stock_transfers t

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

    )
    THEN

        RAISE EXCEPTION
            'Historical stock transfer request reconciliation failed.'
            USING ERRCODE = '55000';

    END IF;


    -- Verify every historical reversal identity.

    IF EXISTS (

        SELECT 1

        FROM public.inventory_stock_reversals s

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

    )
    THEN

        RAISE EXCEPTION
            'Historical stock reversal request reconciliation failed.'
            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE
        '==========================================';

    RAISE NOTICE
        'INVENTORY REQUEST REGISTRY RECONCILIATION';

    RAISE NOTICE
        '==========================================';

    RAISE NOTICE
        'Historical stock movements: %',
        v_movements;

    RAISE NOTICE
        'Historical stock transfers: %',
        v_transfers;

    RAISE NOTICE
        'Historical stock reversals: %',
        v_reversals;

    RAISE NOTICE
        'Registered movement requests: %',
        v_registered_movements;

    RAISE NOTICE
        'Registered transfer requests: %',
        v_registered_transfers;

    RAISE NOTICE
        'Registered reversal requests: %',
        v_registered_reversals;

    RAISE NOTICE
        'Total registered request identities: %',
        v_registry;

    RAISE NOTICE
        'Historical identity discrepancies: 0';

    RAISE NOTICE
        '==========================================';

END;
$$;


-- ============================================================
-- SECTION 14: DATABASE DOCUMENTATION
-- ============================================================

COMMENT ON TABLE public.inventory_request_registry IS
    'Immutable workspace-scoped request identities shared across Inventory stock movements, transfers and reversals.';

COMMENT ON COLUMN
    public.inventory_request_registry.workspace_id IS
    'Workspace owning the request identity.';

COMMENT ON COLUMN
    public.inventory_request_registry.request_id IS
    'Request identifier unique across supported Inventory transaction classifications within the workspace.';

COMMENT ON COLUMN
    public.inventory_request_registry.operation_type IS
    'Classification of the transaction record associated with the request.';

COMMENT ON COLUMN
    public.inventory_request_registry.operation_id IS
    'Immutable identifier of the associated Inventory transaction record.';

COMMENT ON COLUMN
    public.inventory_request_registry.created_at IS
    'Original transaction creation timestamp preserved during registration or historical backfill.';

COMMENT ON FUNCTION
    public.guard_inventory_request_identity() IS
    'Registers Inventory transaction request identities using database-enforced cross-operation uniqueness.';

COMMENT ON FUNCTION
    public.guard_inventory_registry_insert() IS
    'Rejects standalone registry inserts outside nested trigger execution. Not a privileged-user security boundary.';

COMMENT ON FUNCTION
    public.validate_inventory_registry_relationship() IS
    'Deferred validation of the exact transaction associated with a registered Inventory request identity.';


-- ============================================================
-- END MIGRATION 019
-- ============================================================