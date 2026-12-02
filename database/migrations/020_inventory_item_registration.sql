-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- Migration: 020_inventory_item_registration.sql
--
-- Purpose:
-- Establish controlled, atomic Inventory item registration.
--
-- Dependencies:
-- 015 - Inventory Foundation
-- 016 - Inventory Stock Posting
-- 017 - Inventory Transfers and Reversals
-- 018 - Inventory Workspace Initialization
-- 019 - Inventory Request Registry
--
-- Transaction management is handled by run-migrations.mjs.
-- ============================================================


-- ============================================================
-- SECTION 01: MIGRATION PREREQUISITES
-- ============================================================

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '019'
    ) THEN

        RAISE EXCEPTION
            'Migration 019 must be installed before Migration 020.'
            USING ERRCODE = '55000';

    END IF;

    IF to_regclass(
        'public.inventory_reference_sequences'
    ) IS NOT NULL

    OR to_regclass(
        'public.inventory_item_registrations'
    ) IS NOT NULL

    OR to_regclass(
        'public.inventory_registration_authorizations'
    ) IS NOT NULL THEN

        RAISE EXCEPTION
            'Unexpected existing Inventory registration architecture.'
            USING ERRCODE = '55000';

    END IF;

END;
$$;


SET LOCAL lock_timeout = '15s';


LOCK TABLE
    public.inventory_items,
    public.inventory_stock_movements,
    public.inventory_stock_transfers,
    public.inventory_stock_reversals,
    public.inventory_request_registry
IN SHARE ROW EXCLUSIVE MODE;


-- ============================================================
-- SECTION 02: HISTORICAL REFERENCE VALIDATION
-- ============================================================

DO $$
BEGIN

    IF EXISTS (

        SELECT 1

        FROM public.inventory_items

        WHERE reference_number !~ '^INV-[0-9]+$'

    ) THEN

        RAISE EXCEPTION
            'Invalid historical Inventory reference detected.'
            USING ERRCODE = '23514';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM public.inventory_items

        WHERE substring(
            reference_number FROM 5
        )::numeric < 1

        OR substring(
            reference_number FROM 5
        )::numeric > 9223372036854775807

    ) THEN

        RAISE EXCEPTION
            'Historical Inventory reference exceeds supported range.'
            USING ERRCODE = '22003';

    END IF;


    IF EXISTS (

        SELECT
            workspace_id,
            substring(
                reference_number FROM 5
            )::numeric

        FROM public.inventory_items

        GROUP BY
            workspace_id,
            substring(
                reference_number FROM 5
            )::numeric

        HAVING count(*) > 1

    ) THEN

        RAISE EXCEPTION
            'Historical numerical Inventory reference collision detected.'
            USING ERRCODE = '23505';

    END IF;

END;
$$;


-- ============================================================
-- SECTION 03: WORKSPACE REFERENCE COUNTERS
-- ============================================================

CREATE TABLE public.inventory_reference_sequences (

    workspace_id uuid PRIMARY KEY

        REFERENCES public.workspaces(id)
        ON DELETE RESTRICT,

    last_number bigint NOT NULL DEFAULT 0,

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    updated_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    CONSTRAINT inventory_reference_sequences_number_check
        CHECK (last_number >= 0)

);


REVOKE ALL
ON public.inventory_reference_sequences
FROM PUBLIC;


-- Initialize counters using existing item references.
-- Historical item records are not modified.

INSERT INTO public.inventory_reference_sequences (

    workspace_id,

    last_number

)

SELECT

    workspace_id,

    max(
        substring(
            reference_number FROM 5
        )::numeric
    )::bigint

FROM public.inventory_items

GROUP BY workspace_id;


-- Enforce numerical uniqueness regardless of leading zeroes.

CREATE UNIQUE INDEX inventory_items_numeric_reference_unique

ON public.inventory_items (

    workspace_id,

    (
        substring(
            reference_number FROM 5
        )::numeric
    )

);


-- ============================================================
-- SECTION 04: REFERENCE COUNTER PROTECTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_reference_sequence()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
BEGIN

    IF TG_OP = 'DELETE'

       OR TG_OP = 'TRUNCATE'

    THEN

        RAISE EXCEPTION
            'Inventory reference counters cannot be removed.'
            USING ERRCODE = '55000';

    END IF;


    IF TG_OP = 'UPDATE' THEN

        IF NEW.workspace_id
            IS DISTINCT FROM OLD.workspace_id

        OR NEW.created_at
            IS DISTINCT FROM OLD.created_at

        OR NEW.last_number <= OLD.last_number

        THEN

            RAISE EXCEPTION
                'Inventory reference counters must advance monotonically.'
                USING ERRCODE = '55000';

        END IF;

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_reference_sequences_guard

BEFORE UPDATE OR DELETE

ON public.inventory_reference_sequences

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_reference_sequence();


CREATE TRIGGER inventory_reference_sequences_no_truncate

BEFORE TRUNCATE

ON public.inventory_reference_sequences

FOR EACH STATEMENT

EXECUTE FUNCTION
    public.guard_inventory_reference_sequence();


REVOKE ALL

ON FUNCTION
    public.guard_inventory_reference_sequence()

FROM PUBLIC;


-- ============================================================
-- SECTION 05: ITEM REFERENCE IMMUTABILITY
-- ============================================================

CREATE FUNCTION public.guard_inventory_item_reference()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
BEGIN

    IF NEW.reference_number
        IS DISTINCT FROM OLD.reference_number

    OR NEW.workspace_id
        IS DISTINCT FROM OLD.workspace_id

    OR NEW.record_id
        IS DISTINCT FROM OLD.record_id

    THEN

        RAISE EXCEPTION
            'Inventory item identity and reference number are immutable.'
            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_items_reference_immutable

BEFORE UPDATE

ON public.inventory_items

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_item_reference();


REVOKE ALL

ON FUNCTION
    public.guard_inventory_item_reference()

FROM PUBLIC;


-- ============================================================
-- SECTION 06: IMMUTABLE REGISTRATION HISTORY
-- ============================================================

CREATE TABLE public.inventory_item_registrations (

    id uuid PRIMARY KEY,

    workspace_id uuid NOT NULL

        REFERENCES public.workspaces(id)
        ON DELETE RESTRICT,

    request_id uuid NOT NULL,

    item_id uuid NOT NULL,

    reference_number varchar(40) NOT NULL,

    actor_user_id uuid NOT NULL,

    registration_mode varchar(20) NOT NULL,

    registration_payload jsonb NOT NULL,

    measurement_snapshot jsonb,

    opening_quantity numeric(20,6) NOT NULL
        DEFAULT 0,

    opening_movement_id uuid,

    opening_location_id uuid,

    opening_lot_id uuid,

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),


    CONSTRAINT inventory_item_registrations_request_unique

        UNIQUE (
            workspace_id,
            request_id
        ),


    CONSTRAINT inventory_item_registrations_item_unique

        UNIQUE (
            workspace_id,
            item_id
        ),


    CONSTRAINT inventory_item_registrations_reference_unique

        UNIQUE (
            workspace_id,
            reference_number
        ),


    CONSTRAINT inventory_item_registrations_workspace_id_unique

        UNIQUE (
            workspace_id,
            id
        ),


    CONSTRAINT inventory_item_registrations_mode_check

        CHECK (

            registration_mode IN (
                'manual',
                'calculated',
                'deferred'
            )

        ),


    CONSTRAINT inventory_item_registrations_reference_check

        CHECK (

            reference_number ~ '^INV-[0-9]+$'

        ),


    CONSTRAINT inventory_item_registrations_payload_check

        CHECK (

            jsonb_typeof(
                registration_payload
            ) = 'object'

        ),


    CONSTRAINT inventory_item_registrations_snapshot_check

        CHECK (

            measurement_snapshot IS NULL

            OR jsonb_typeof(
                measurement_snapshot
            ) = 'object'

        ),


    CONSTRAINT inventory_item_registrations_quantity_check

        CHECK (

            opening_quantity >= 0

            AND opening_quantity <> 'NaN'::numeric

        ),


    CONSTRAINT inventory_item_registrations_opening_check

        CHECK (

            (

                opening_quantity = 0

                AND opening_movement_id IS NULL

                AND opening_location_id IS NULL

                AND opening_lot_id IS NULL

            )

            OR

            (

                opening_quantity > 0

                AND opening_movement_id IS NOT NULL

                AND opening_location_id IS NOT NULL

            )

        ),


    CONSTRAINT inventory_item_registrations_deferred_check

        CHECK (

            registration_mode <> 'deferred'

            OR opening_quantity = 0

        )

);


REVOKE ALL

ON public.inventory_item_registrations

FROM PUBLIC;


CREATE INDEX inventory_item_registrations_created_idx

ON public.inventory_item_registrations (

    workspace_id,

    created_at DESC

);


CREATE UNIQUE INDEX
    inventory_item_registrations_opening_movement_unique

ON public.inventory_item_registrations (

    workspace_id,

    opening_movement_id

)

WHERE opening_movement_id IS NOT NULL;


CREATE TRIGGER inventory_item_registrations_immutable

BEFORE UPDATE OR DELETE

ON public.inventory_item_registrations

FOR EACH ROW

EXECUTE FUNCTION
    public.reject_inventory_history_mutation();


CREATE TRIGGER inventory_item_registrations_no_truncate

BEFORE TRUNCATE

ON public.inventory_item_registrations

FOR EACH STATEMENT

EXECUTE FUNCTION
    public.reject_inventory_history_mutation();


-- ============================================================
-- SECTION 07: REGISTRATION AUTHORIZATION GATES
-- ============================================================

CREATE TABLE public.inventory_registration_authorizations (

    transaction_id xid8 NOT NULL,

    workspace_id uuid NOT NULL,

    registration_id uuid NOT NULL,

    item_id uuid NOT NULL,

    request_id uuid NOT NULL,

    actor_user_id uuid NOT NULL,

    reference_number varchar(40),

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),


    CONSTRAINT inventory_registration_authorizations_pkey

        PRIMARY KEY (

            transaction_id,

            workspace_id,

            registration_id

        ),


    CONSTRAINT inventory_registration_authorizations_item_unique

        UNIQUE (

            transaction_id,

            workspace_id,

            item_id

        ),


    CONSTRAINT inventory_registration_authorizations_request_unique

        UNIQUE (

            transaction_id,

            workspace_id,

            request_id

        ),


    CONSTRAINT inventory_registration_authorizations_membership_fkey

        FOREIGN KEY (

            workspace_id,

            actor_user_id

        )

        REFERENCES public.workspace_members (

            workspace_id,

            user_id

        )

        ON DELETE RESTRICT

);


REVOKE ALL

ON public.inventory_registration_authorizations

FROM PUBLIC;


-- ============================================================
-- SECTION 08: REGISTRATION AUTHENTICATION
-- ============================================================

CREATE FUNCTION public.authorize_inventory_registration (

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


    IF NOT FOUND THEN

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

       OR v_role NOT IN (

           'owner',

           'admin',

           'manager'

       )

    THEN

        RAISE EXCEPTION
            'Inventory registration permission denied.'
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


    IF v_session_expires <= clock_timestamp()

    THEN

        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';

    END IF;


    RETURN v_session_expires;

END;
$$;


REVOKE ALL

ON FUNCTION public.authorize_inventory_registration(

    uuid,

    uuid,

    uuid

)

FROM PUBLIC;


-- ============================================================
-- SECTION 09: ATOMIC WORKSPACE REFERENCE ALLOCATION
-- ============================================================

CREATE FUNCTION public.generate_inventory_reference (

    p_workspace_id uuid,

    p_registration_id uuid

)

RETURNS varchar

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
DECLARE

    v_number bigint;

    v_reference varchar(40);

    v_existing_max bigint;

BEGIN

    IF p_workspace_id IS NULL

       OR p_registration_id IS NULL

    THEN

        RAISE EXCEPTION
            'Invalid Inventory reference allocation request.'
            USING ERRCODE = '22023';

    END IF;


    PERFORM 1

    FROM public.inventory_registration_authorizations

    WHERE transaction_id = pg_current_xact_id()

      AND workspace_id = p_workspace_id

      AND registration_id = p_registration_id

      AND reference_number IS NULL

    FOR UPDATE;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Inventory reference allocation is not authorized.'
            USING ERRCODE = '55000';

    END IF;


    -- Include existing references for compatibility with
    -- historical items during the allocator transition.

    SELECT coalesce(

        max(

            substring(
                reference_number FROM 5
            )::numeric

        ),

        0

    )::bigint

    INTO v_existing_max

    FROM public.inventory_items

    WHERE workspace_id = p_workspace_id;


    INSERT INTO public.inventory_reference_sequences (

        workspace_id,

        last_number

    )

    VALUES (

        p_workspace_id,

        v_existing_max + 1

    )

    ON CONFLICT (workspace_id)

    DO UPDATE

    SET last_number = greatest(

        public.inventory_reference_sequences.last_number,

        v_existing_max

    ) + 1,

    updated_at = clock_timestamp()

    RETURNING last_number

    INTO v_number;


    -- LPAD must never truncate numbers exceeding six digits.

    v_reference := 'INV-' ||

        lpad(

            v_number::text,

            greatest(
                6,
                length(v_number::text)
            ),

            '0'

        );


    UPDATE public.inventory_registration_authorizations

    SET reference_number = v_reference

    WHERE transaction_id = pg_current_xact_id()

      AND workspace_id = p_workspace_id

      AND registration_id = p_registration_id

      AND reference_number IS NULL;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Inventory reference authorization update failed.'
            USING ERRCODE = '55000';

    END IF;


    RETURN v_reference;

END;
$$;


REVOKE ALL

ON FUNCTION public.generate_inventory_reference(

    uuid,

    uuid

)

FROM PUBLIC;


-- ============================================================
-- SECTION 10: CONTROLLED REGISTRATION HISTORY INSERTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_registration_insert()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
BEGIN

    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_registration_authorizations a

        WHERE a.transaction_id = pg_current_xact_id()

          AND a.workspace_id = NEW.workspace_id

          AND a.registration_id = NEW.id

          AND a.item_id = NEW.item_id

          AND a.request_id = NEW.request_id

          AND a.actor_user_id = NEW.actor_user_id

          AND a.reference_number = NEW.reference_number

    ) THEN

        RAISE EXCEPTION
            'Direct Inventory registration insertion is prohibited.'
            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_item_registrations_controlled_insert

BEFORE INSERT

ON public.inventory_item_registrations

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_registration_insert();


REVOKE ALL

ON FUNCTION
    public.guard_inventory_registration_insert()

FROM PUBLIC;


-- ============================================================
-- SECTION 11: SHARED REQUEST REGISTRY EXTENSION
-- ============================================================

ALTER TABLE public.inventory_request_registry

DROP CONSTRAINT

    inventory_request_registry_operation_type_check;


ALTER TABLE public.inventory_request_registry

ADD CONSTRAINT

    inventory_request_registry_operation_type_check

CHECK (

    operation_type IN (

        'stock_movement',

        'stock_transfer',

        'stock_reversal',

        'item_registration'

    )

);


ALTER TABLE public.inventory_item_registrations

ADD CONSTRAINT

    inventory_registrations_request_registry_fkey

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
-- SECTION 12: REGISTRY RELATIONSHIP VALIDATION
-- ============================================================

CREATE OR REPLACE FUNCTION
    public.validate_inventory_registry_relationship()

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


        WHEN 'item_registration' THEN

            SELECT EXISTS (

                SELECT 1

                FROM public.inventory_item_registrations r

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


REVOKE ALL

ON FUNCTION
    public.validate_inventory_registry_relationship()

FROM PUBLIC;


-- ============================================================
-- FOUNDATION IMPLEMENTATION CHECKPOINT
--
-- Remaining sections:
--
-- 13. Controlled registration request reservation
-- 14. Controlled Inventory item insertion
-- 15. Restricted mathematical expression parser
-- 16. Material profile measurement validation
-- 17. Atomic registration function
-- 18. Opening stock and lot integration
-- 19. Audit and authorization cleanup
-- 20. Migration integrity verification
--
-- DO NOT APPLY THIS INCOMPLETE MIGRATION.
-- ============================================================
-- ============================================================
-- SECTION 13: RESTRICTED MATHEMATICAL FORMULA EVALUATOR
-- ============================================================

CREATE FUNCTION public.evaluate_inventory_formula (

    p_formula text,

    p_variables jsonb

)

RETURNS numeric

LANGUAGE plpgsql

IMMUTABLE

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
DECLARE

    v_formula text;

    v_length integer;

    v_position integer := 1;

    v_start integer;

    v_char text;

    v_token text;

    v_operator text;

    v_top_operator text;

    v_precedence integer;

    v_top_precedence integer;

    v_values numeric[] := ARRAY[]::numeric[];

    v_operators text[] := ARRAY[]::text[];

    v_value_count integer;

    v_operator_count integer;

    v_left numeric;

    v_right numeric;

    v_result numeric;

    v_expect_operand boolean := true;

    v_reduce boolean;

BEGIN

    -- Validate the input structure.

    IF p_formula IS NULL

       OR length(p_formula) > 120

       OR btrim(p_formula) = ''

    THEN

        RAISE EXCEPTION
            'Invalid Inventory formula length.'
            USING ERRCODE = '22023';

    END IF;


    IF p_variables IS NULL

       OR jsonb_typeof(p_variables) <> 'object'

    THEN

        RAISE EXCEPTION
            'Inventory formula variables must be a JSON object.'
            USING ERRCODE = '22023';

    END IF;


    IF p_formula ~ '[^0-9A-D.()+*/[:space:]-]'

    THEN

        RAISE EXCEPTION
            'Inventory formula contains unsupported characters.'
            USING ERRCODE = '22023';

    END IF;


    -- Preserve whitespace boundaries during tokenization.
    -- Do not merge separated numeric literals.

    v_formula := p_formula;

    v_length := length(v_formula);


    -- Reject unsupported variable names or types.

    IF EXISTS (

        SELECT 1

        FROM jsonb_each(p_variables) AS x(key, value)

        WHERE x.key NOT IN ('A','B','C','D')

           OR jsonb_typeof(x.value) <> 'number'

    ) THEN

        RAISE EXCEPTION
            'Invalid Inventory formula variable.'
            USING ERRCODE = '22023';

    END IF;


    -- Main token-processing loop.

    WHILE v_position <= v_length + 1 LOOP

        IF v_position = v_length + 1 THEN

            -- Internal end-of-expression marker.

            v_char := '#';

        ELSE

            v_char := substring(
                v_formula FROM v_position FOR 1
            );

        END IF;


        IF v_char ~ '[[:space:]]' THEN

            v_position := v_position + 1;

            CONTINUE;

        END IF;


        -- ====================================================
        -- NUMERIC CONSTANTS
        -- ====================================================

        IF v_char ~ '^[0-9.]$' THEN

            IF NOT v_expect_operand THEN

                RAISE EXCEPTION
                    'Missing operator in Inventory formula.'
                    USING ERRCODE = '22023';

            END IF;


            v_start := v_position;


            WHILE v_position <= v_length LOOP

                EXIT WHEN substring(

                    v_formula FROM v_position FOR 1

                ) !~ '^[0-9.]$';


                v_position := v_position + 1;

            END LOOP;


            v_token := substring(

                v_formula

                FROM v_start

                FOR v_position - v_start

            );


            IF v_token !~

                '^([0-9]+([.][0-9]*)?|[.][0-9]+)$'

            THEN

                RAISE EXCEPTION
                    'Invalid numeric constant in Inventory formula.'
                    USING ERRCODE = '22023';

            END IF;


            IF length(v_token) > 40 THEN

                RAISE EXCEPTION
                    'Inventory formula constant exceeds supported length.'
                    USING ERRCODE = '22003';

            END IF;


            v_result := v_token::numeric;


            IF abs(v_result) > 1e30::numeric THEN

                RAISE EXCEPTION
                    'Inventory formula constant exceeds supported range.'
                    USING ERRCODE = '22003';

            END IF;


            v_values := array_append(

                v_values,

                v_result

            );


            v_expect_operand := false;

            CONTINUE;

        END IF;


        -- ====================================================
        -- VARIABLES A THROUGH D
        -- ====================================================

        IF v_char IN ('A','B','C','D') THEN

            IF NOT v_expect_operand THEN

                RAISE EXCEPTION
                    'Missing operator before Inventory formula variable.'
                    USING ERRCODE = '22023';

            END IF;


            IF NOT (p_variables ? v_char) THEN

                RAISE EXCEPTION
                    'Missing Inventory formula variable: %.',
                    v_char
                    USING ERRCODE = '22023';

            END IF;


            v_result := (

                p_variables ->> v_char

            )::numeric;


            IF abs(v_result) > 1e30::numeric THEN

                RAISE EXCEPTION
                    'Inventory formula variable exceeds supported range.'
                    USING ERRCODE = '22003';

            END IF;


            v_values := array_append(

                v_values,

                v_result

            );


            v_expect_operand := false;

            v_position := v_position + 1;

            CONTINUE;

        END IF;


        -- ====================================================
        -- OPENING PARENTHESES
        -- ====================================================

        IF v_char = '(' THEN

            IF NOT v_expect_operand THEN

                RAISE EXCEPTION
                    'Implicit multiplication is not supported.'
                    USING ERRCODE = '22023';

            END IF;


            v_operators := array_append(

                v_operators,

                '('

            );


            v_position := v_position + 1;

            CONTINUE;

        END IF;


        -- ====================================================
        -- IDENTIFY OPERATORS
        -- ====================================================

        IF v_expect_operand THEN

            IF v_char = '+' THEN

                v_operators := array_append(

                    v_operators,

                    'u+'

                );


                v_position := v_position + 1;

                CONTINUE;


            ELSIF v_char = '-' THEN

                v_operators := array_append(

                    v_operators,

                    'u-'

                );


                v_position := v_position + 1;

                CONTINUE;


            ELSE

                RAISE EXCEPTION
                    'Expected an operand in Inventory formula.'
                    USING ERRCODE = '22023';

            END IF;

        END IF;


        v_operator := v_char;


        v_precedence := CASE v_operator

            WHEN '+' THEN 1

            WHEN '-' THEN 1

            WHEN '*' THEN 2

            WHEN '/' THEN 2

            WHEN ')' THEN 0

            WHEN '#' THEN 0

            ELSE -1

        END;


        IF v_precedence < 0 THEN

            RAISE EXCEPTION
                'Unsupported Inventory formula operator.'
                USING ERRCODE = '22023';

        END IF;


        -- ====================================================
        -- REDUCE THE OPERATOR STACK
        -- ====================================================

        LOOP

            v_operator_count := cardinality(

                v_operators

            );


            EXIT WHEN v_operator_count = 0;


            v_top_operator :=

                v_operators[v_operator_count];


            EXIT WHEN v_top_operator = '(';


            v_top_precedence := CASE v_top_operator

                WHEN '+' THEN 1

                WHEN '-' THEN 1

                WHEN '*' THEN 2

                WHEN '/' THEN 2

                WHEN 'u+' THEN 3

                WHEN 'u-' THEN 3

                ELSE -1

            END;


            v_reduce :=

                v_operator IN (')','#')

                OR v_top_precedence >= v_precedence;


            EXIT WHEN NOT v_reduce;


            v_operators :=

                v_operators[1:v_operator_count - 1];


            v_value_count := cardinality(v_values);


            IF v_top_operator IN ('u+','u-') THEN

                IF v_value_count < 1 THEN

                    RAISE EXCEPTION
                        'Missing unary operand.'
                        USING ERRCODE = '22023';

                END IF;


                v_result := v_values[v_value_count];


                IF v_top_operator = 'u-' THEN

                    v_result := -v_result;

                END IF;


                v_values[v_value_count] := v_result;


            ELSE

                IF v_value_count < 2 THEN

                    RAISE EXCEPTION
                        'Missing binary operand.'
                        USING ERRCODE = '22023';

                END IF;


                v_right :=

                    v_values[v_value_count];


                v_left :=

                    v_values[v_value_count - 1];


                v_values :=

                    v_values[1:v_value_count - 2];


                CASE v_top_operator

                    WHEN '+' THEN

                        v_result := v_left + v_right;


                    WHEN '-' THEN

                        v_result := v_left - v_right;


                    WHEN '*' THEN

                        v_result := v_left * v_right;


                    WHEN '/' THEN

                        IF v_right = 0 THEN

                            RAISE EXCEPTION
                                'Division by zero in Inventory formula.'
                                USING ERRCODE = '22012';

                        END IF;


                        -- Preserve additional decimal precision
                        -- for subsequent arithmetic operations.

                        v_result :=

                            round(v_left, 40)

                            / v_right;


                    ELSE

                        RAISE EXCEPTION
                            'Unexpected formula operator.'
                            USING ERRCODE = '55000';

                END CASE;


                IF abs(v_result) > 1e30::numeric THEN

                    RAISE EXCEPTION
                        'Inventory formula result exceeds supported range.'
                        USING ERRCODE = '22003';

                END IF;


                v_values := array_append(

                    v_values,

                    v_result

                );

            END IF;

        END LOOP;


        -- ====================================================
        -- CLOSING PARENTHESES
        -- ====================================================

        IF v_operator = ')' THEN

            v_operator_count := cardinality(

                v_operators

            );


            IF v_operator_count = 0

               OR v_operators[v_operator_count] <> '('

            THEN

                RAISE EXCEPTION
                    'Unmatched closing parenthesis.'
                    USING ERRCODE = '22023';

            END IF;


            v_operators :=

                v_operators[1:v_operator_count - 1];


            v_expect_operand := false;


        -- ====================================================
        -- END OF EXPRESSION
        -- ====================================================

        ELSIF v_operator = '#' THEN

            IF cardinality(v_operators) <> 0 THEN

                RAISE EXCEPTION
                    'Unmatched opening parenthesis.'
                    USING ERRCODE = '22023';

            END IF;


            EXIT;


        ELSE

            v_operators := array_append(

                v_operators,

                v_operator

            );


            v_expect_operand := true;

        END IF;


        v_position := v_position + 1;

    END LOOP;


    -- ========================================================
    -- FINAL RESULT VALIDATION
    -- ========================================================

    IF cardinality(v_values) <> 1 THEN

        RAISE EXCEPTION
            'Invalid Inventory formula result.'
            USING ERRCODE = '22023';

    END IF;


    v_result := v_values[1];


    IF v_result IS NULL

       OR v_result = 'NaN'::numeric

       OR abs(v_result) > 1e30::numeric

    THEN

        RAISE EXCEPTION
            'Invalid Inventory formula result.'
            USING ERRCODE = '22003';

    END IF;


    RETURN v_result;

END;
$$;


REVOKE ALL

ON FUNCTION public.evaluate_inventory_formula(

    text,

    jsonb

)

FROM PUBLIC;


-- ============================================================
-- MATHEMATICAL EVALUATOR CHECKPOINT
--
-- Migration remains incomplete.
-- DO NOT APPLY.
-- ============================================================
-- ============================================================
-- SECTION 14: MATERIAL PROFILE MEASUREMENT VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_measurements (

    p_workspace_id uuid,

    p_profile_id uuid,

    p_profile_version integer,

    p_category_id uuid,

    p_unit_id uuid,

    p_dimensions jsonb,

    p_pieces integer

)

RETURNS jsonb

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
DECLARE

    v_profile record;

    v_version record;

    v_field jsonb;

    v_field_key text;

    v_field_label text;

    v_required boolean;

    v_dimension numeric;

    v_field_keys text[] := ARRAY[]::text[];

    v_variables jsonb := '{}'::jsonb;

    v_normalized_dimensions jsonb := '{}'::jsonb;

    v_quantity_per_piece numeric;

    v_total_quantity numeric;

    v_snapshot jsonb;

BEGIN

    -- ========================================================
    -- VALIDATE REQUIRED PARAMETERS
    -- ========================================================

    IF p_workspace_id IS NULL

       OR p_profile_id IS NULL

       OR p_profile_version IS NULL

       OR p_profile_version < 1

       OR p_category_id IS NULL

       OR p_unit_id IS NULL

    THEN

        RAISE EXCEPTION
            'Invalid Inventory material profile selection.'
            USING ERRCODE = '22023';

    END IF;


    IF p_pieces IS NULL

       OR p_pieces < 1

       OR p_pieces > 1000000

    THEN

        RAISE EXCEPTION
            'Inventory piece count must be between 1 and 1000000.'
            USING ERRCODE = '22023';

    END IF;


    IF p_dimensions IS NULL

       OR jsonb_typeof(p_dimensions) <> 'object'

    THEN

        RAISE EXCEPTION
            'Inventory dimensions must be a JSON object.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- VALIDATE ACTIVE MATERIAL PROFILE
    -- ========================================================

    SELECT

        p.record_id,

        p.workspace_id,

        p.name,

        p.template_key

    INTO v_profile

    FROM public.inventory_material_profiles p

    JOIN public.opossum_records r

      ON r.workspace_id = p.workspace_id

     AND r.id = p.record_id

     AND r.module_key = 'inventory'

     AND r.record_type = 'material_profile'

    WHERE p.workspace_id = p_workspace_id

      AND p.record_id = p_profile_id

      AND r.lifecycle_status = 'active'

    FOR SHARE OF p, r;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Active Inventory material profile not found.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- LOAD IMMUTABLE PROFILE VERSION
    -- ========================================================

    SELECT

        v.profile_id,

        v.version_number,

        v.profile_name_snapshot,

        v.category_id,

        v.output_unit_id,

        v.description,

        v.field_definitions,

        v.formula,

        v.created_at

    INTO v_version

    FROM public.inventory_material_profile_versions v

    WHERE v.workspace_id = p_workspace_id

      AND v.profile_id = p_profile_id

      AND v.version_number = p_profile_version

    FOR SHARE OF v;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Inventory material profile version not found.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- VALIDATE PROFILE CATEGORY
    -- ========================================================

    IF v_version.category_id
        IS DISTINCT FROM p_category_id

    THEN

        RAISE EXCEPTION
            'Inventory category does not match material profile.'
            USING ERRCODE = '22023';

    END IF;


    PERFORM 1

    FROM public.inventory_categories c

    WHERE c.workspace_id = p_workspace_id

      AND c.id = p_category_id

      AND c.archived_at IS NULL

    FOR SHARE OF c;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Active Inventory category not found.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- VALIDATE PROFILE OUTPUT UNIT
    -- ========================================================

    IF v_version.output_unit_id
        IS DISTINCT FROM p_unit_id

    THEN

        RAISE EXCEPTION
            'Inventory unit does not match material profile.'
            USING ERRCODE = '22023';

    END IF;


    PERFORM 1

    FROM public.inventory_units u

    WHERE u.workspace_id = p_workspace_id

      AND u.id = p_unit_id

      AND u.archived_at IS NULL

    FOR SHARE OF u;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Active Inventory measurement unit not found.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- VALIDATE CALCULATED PROFILE STRUCTURE
    -- ========================================================

    IF jsonb_typeof(
        v_version.field_definitions
    ) <> 'array'

    THEN

        RAISE EXCEPTION
            'Invalid material profile field definitions.'
            USING ERRCODE = '55000';

    END IF;


    IF jsonb_array_length(
        v_version.field_definitions
    ) < 1

    OR jsonb_array_length(
        v_version.field_definitions
    ) > 4

    OR btrim(v_version.formula) = ''

    THEN

        RAISE EXCEPTION
            'Selected material profile does not support calculated quantities.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- VALIDATE EACH MEASUREMENT FIELD
    -- ========================================================

    FOR v_field IN

        SELECT value

        FROM jsonb_array_elements(
            v_version.field_definitions
        )

    LOOP

        IF jsonb_typeof(v_field) <> 'object' THEN

            RAISE EXCEPTION
                'Invalid material profile field definition.'
                USING ERRCODE = '55000';

        END IF;


        v_field_key := v_field ->> 'key';

        v_field_label := v_field ->> 'label';


        IF v_field_key IS NULL

           OR v_field_key NOT IN (
               'A',
               'B',
               'C',
               'D'
           )

           OR v_field_label IS NULL

           OR btrim(v_field_label) = ''

           OR jsonb_typeof(
               v_field -> 'required'
           ) IS DISTINCT FROM 'boolean'

        THEN

            RAISE EXCEPTION
                'Invalid material profile measurement field.'
                USING ERRCODE = '55000';

        END IF;


        IF v_field_key = ANY(v_field_keys) THEN

            RAISE EXCEPTION
                'Duplicate material profile measurement field.'
                USING ERRCODE = '55000';

        END IF;


        v_field_keys := array_append(

            v_field_keys,

            v_field_key

        );


        v_required := (
            v_field ->> 'required'
        )::boolean;


        -- Required fields must be present.

        IF NOT (p_dimensions ? v_field_key) THEN

            IF v_required THEN

                RAISE EXCEPTION
                    'Required Inventory measurement is missing: %.',
                    v_field_label
                    USING ERRCODE = '22023';

            END IF;


            CONTINUE;

        END IF;


        -- Optional fields may explicitly contain JSON null.

        IF jsonb_typeof(
            p_dimensions -> v_field_key
        ) = 'null'

        THEN

            IF v_required THEN

                RAISE EXCEPTION
                    'Required Inventory measurement is missing: %.',
                    v_field_label
                    USING ERRCODE = '22023';

            END IF;


            CONTINUE;

        END IF;


        IF jsonb_typeof(
            p_dimensions -> v_field_key
        ) <> 'number'

        THEN

            RAISE EXCEPTION
                'Inventory measurement must be numeric: %.',
                v_field_label
                USING ERRCODE = '22023';

        END IF;


        v_dimension := (
            p_dimensions ->> v_field_key
        )::numeric;


        IF v_dimension = 'NaN'::numeric

           OR v_dimension <= 0

           OR v_dimension > 1000000000

           OR scale(trim_scale(v_dimension)) > 12

        THEN

            RAISE EXCEPTION
                'Inventory measurement is outside the supported range: %.',
                v_field_label
                USING ERRCODE = '22023';

        END IF;


        v_variables := v_variables ||

            jsonb_build_object(

                v_field_key,

                v_dimension

            );


        v_normalized_dimensions :=

            v_normalized_dimensions ||

            jsonb_build_object(

                v_field_key,

                v_dimension

            );

    END LOOP;


    -- ========================================================
    -- REJECT UNDECLARED MEASUREMENT FIELDS
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM jsonb_object_keys(
            p_dimensions
        ) AS x(key)

        WHERE NOT (
            x.key = ANY(v_field_keys)
        )

    ) THEN

        RAISE EXCEPTION
            'Unsupported Inventory measurement field.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- EVALUATE MATERIAL FORMULA
    -- ========================================================

    v_quantity_per_piece :=

        public.evaluate_inventory_formula(

            v_version.formula,

            v_variables

        );


    IF v_quantity_per_piece IS NULL

       OR v_quantity_per_piece <= 0

       OR v_quantity_per_piece = 'NaN'::numeric

    THEN

        RAISE EXCEPTION
            'Calculated quantity per piece must be positive.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- CALCULATE TOTAL WITHOUT PREMATURE ROUNDING
    -- ========================================================

    v_total_quantity := round(

        v_quantity_per_piece

        * p_pieces::numeric,

        6

    );


    IF v_total_quantity <= 0

       OR v_total_quantity >
          99999999999999.999999::numeric

    THEN

        RAISE EXCEPTION
            'Calculated Inventory quantity exceeds supported storage precision.'
            USING ERRCODE = '22003';

    END IF;


    -- ========================================================
    -- CONSTRUCT IMMUTABLE MEASUREMENT SNAPSHOT
    -- ========================================================

    v_snapshot := jsonb_build_object(

        'snapshotVersion',

        1,


        'profileId',

        v_profile.record_id,


        'profileVersion',

        v_version.version_number,


        'profileName',

        v_version.profile_name_snapshot,


        'templateKey',

        v_profile.template_key,


        'categoryId',

        v_version.category_id,


        'outputUnitId',

        v_version.output_unit_id,


        'description',

        v_version.description,


        'formula',

        v_version.formula,


        'fieldDefinitions',

        v_version.field_definitions,


        'dimensions',

        v_normalized_dimensions,


        'pieces',

        p_pieces,


        'calculatedPerPiece',

        trim_scale(
            v_quantity_per_piece
        )::text,


        'calculatedTotal',

        v_total_quantity::text,


        'quantityScale',

        6

    );


    RETURN v_snapshot;

END;
$$;


REVOKE ALL

ON FUNCTION public.validate_inventory_measurements(

    uuid,

    uuid,

    integer,

    uuid,

    uuid,

    jsonb,

    integer

)

FROM PUBLIC;


-- ============================================================
-- MEASUREMENT VALIDATION CHECKPOINT
--
-- Remaining implementation:
--
-- Controlled request reservation
-- Controlled item and lot insertion
-- Atomic registration operation
-- Opening stock posting
-- Historical relationship verification
-- Audit logging and authorization cleanup
-- Migration integrity verification
--
-- DO NOT APPLY THIS INCOMPLETE MIGRATION.
-- ============================================================
-- ============================================================
-- SECTION 15: CONTROLLED REGISTRATION REQUEST RESERVATION
-- ============================================================

CREATE FUNCTION public.reserve_inventory_registration_request()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
BEGIN

    IF TG_TABLE_SCHEMA <> 'public'

       OR TG_TABLE_NAME <>
          'inventory_registration_authorizations'

       OR TG_OP <> 'INSERT'

       OR TG_WHEN <> 'AFTER'

       OR TG_LEVEL <> 'ROW'

    THEN

        RAISE EXCEPTION
            'Unexpected Inventory registration reservation invocation.'
            USING ERRCODE = '55000';

    END IF;


    IF NEW.transaction_id
        IS DISTINCT FROM pg_current_xact_id()

    THEN

        RAISE EXCEPTION
            'Invalid Inventory registration transaction.'
            USING ERRCODE = '55000';

    END IF;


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

        'item_registration',

        NEW.registration_id,

        NEW.created_at

    );


    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_registration_request_reservation

AFTER INSERT

ON public.inventory_registration_authorizations

FOR EACH ROW

EXECUTE FUNCTION
    public.reserve_inventory_registration_request();


REVOKE ALL

ON FUNCTION
    public.reserve_inventory_registration_request()

FROM PUBLIC;


-- ============================================================
-- SECTION 16: CONTROLLED INVENTORY ITEM INSERTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_item_insert()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
BEGIN

    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_registration_authorizations a

        WHERE a.transaction_id = pg_current_xact_id()

          AND a.workspace_id = NEW.workspace_id

          AND a.item_id = NEW.record_id

          AND a.reference_number = NEW.reference_number

    ) THEN

        RAISE EXCEPTION
            'Direct Inventory item insertion is prohibited.'
            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_items_controlled_insert

BEFORE INSERT

ON public.inventory_items

FOR EACH ROW

EXECUTE FUNCTION
    public.guard_inventory_item_insert();


REVOKE ALL

ON FUNCTION
    public.guard_inventory_item_insert()

FROM PUBLIC;


-- Remove automatic use of the legacy global sequence.
-- Preserve the sequence itself and all historical references.

ALTER TABLE public.inventory_items

ALTER COLUMN reference_number

DROP DEFAULT;


-- ============================================================
-- SECTION 17: REGISTRATION HISTORY RELATIONSHIP VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_registration_relationship()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
BEGIN

    -- Validate the newly registered item and its central identity.

    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_items i

        JOIN public.opossum_records r

          ON r.workspace_id = i.workspace_id

         AND r.id = i.record_id

        WHERE i.workspace_id = NEW.workspace_id

          AND i.record_id = NEW.item_id

          AND i.reference_number = NEW.reference_number

          AND r.module_key = 'inventory'

          AND r.record_type = 'item'

          AND r.created_by = NEW.actor_user_id

          AND i.measurement_snapshot

              IS NOT DISTINCT FROM

              NEW.measurement_snapshot

    ) THEN

        RAISE EXCEPTION
            'Inventory registration has no matching item record.'
            USING ERRCODE = '23503';

    END IF;


    -- Validate exact request registry association.

    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_request_registry r

        WHERE r.workspace_id = NEW.workspace_id

          AND r.request_id = NEW.request_id

          AND r.operation_type = 'item_registration'

          AND r.operation_id = NEW.id

          AND r.created_at = NEW.created_at

    ) THEN

        RAISE EXCEPTION
            'Inventory registration request relationship is invalid.'
            USING ERRCODE = '23503';

    END IF;


    -- Verify opening stock movement when applicable.

    IF NEW.opening_quantity > 0 THEN

        IF NOT EXISTS (

            SELECT 1

            FROM public.inventory_stock_movements m

            WHERE m.workspace_id = NEW.workspace_id

              AND m.id = NEW.opening_movement_id

              AND m.item_id = NEW.item_id

              AND m.location_id = NEW.opening_location_id

              AND EXISTS (

                  SELECT 1

                  FROM public.inventory_stock_balances b

                  WHERE b.workspace_id = m.workspace_id

                    AND b.id = m.balance_id

                    AND b.item_id = m.item_id

                    AND b.location_id = m.location_id

                    AND b.lot_id IS NOT DISTINCT FROM NEW.opening_lot_id

              )

              AND m.kind = 'received'

              AND m.quantity_before = 0

              AND m.quantity_after = NEW.opening_quantity

              AND m.quantity_change = NEW.opening_quantity

              AND m.actor_user_id = NEW.actor_user_id

        ) THEN

            RAISE EXCEPTION
                'Inventory registration opening stock relationship is invalid.'
                USING ERRCODE = '23503';

        END IF;

    END IF;


    RETURN NEW;

END;
$$;


CREATE TRIGGER inventory_item_registrations_relationship

AFTER INSERT

ON public.inventory_item_registrations

FOR EACH ROW

EXECUTE FUNCTION
    public.validate_inventory_registration_relationship();


REVOKE ALL

ON FUNCTION
    public.validate_inventory_registration_relationship()

FROM PUBLIC;


-- ============================================================
-- SECTION 18: REGISTRATION AUTHORIZATION CLEANUP VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_registration_cleanup()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
BEGIN

    IF EXISTS (

        SELECT 1

        FROM public.inventory_registration_authorizations a

        WHERE a.transaction_id = NEW.transaction_id

          AND a.workspace_id = NEW.workspace_id

          AND a.registration_id = NEW.registration_id

    ) THEN

        RAISE EXCEPTION
            'Inventory registration authorization was not cleared.'
            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;
$$;


CREATE CONSTRAINT TRIGGER
    inventory_registration_authorization_cleanup_constraint

AFTER INSERT

ON public.inventory_registration_authorizations

DEFERRABLE INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION
    public.validate_inventory_registration_cleanup();


REVOKE ALL

ON FUNCTION
    public.validate_inventory_registration_cleanup()

FROM PUBLIC;


-- ============================================================
-- CONTROLLED REGISTRATION CHECKPOINT
--
-- Remaining implementation:
--
-- 19. Atomic item registration function
-- 20. Manual and calculated quantity handling
-- 21. Optional lot and opening stock creation
-- 22. Idempotent registration replay
-- 23. Audit logging
-- 24. Migration integrity verification
--
-- DO NOT APPLY THIS INCOMPLETE MIGRATION.
-- ============================================================
-- ============================================================
-- SECTION 19: ATOMIC INVENTORY ITEM REGISTRATION
-- ============================================================

CREATE FUNCTION public.register_inventory_item (

    p_workspace_id uuid,

    p_actor_user_id uuid,

    p_session_id uuid,

    p_request_id uuid,

    p_payload jsonb

)

RETURNS jsonb

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $$
DECLARE

    v_session_expires timestamptz;

    v_registration_id uuid;

    v_item_id uuid;

    v_reference varchar(40);

    v_created_at timestamptz;

    v_existing record;

    v_registry record;

    v_payload jsonb;

    v_snapshot jsonb;

    v_name text;

    v_sku text;

    v_category_id uuid;

    v_unit_id uuid;

    v_unit_cost numeric;

    v_reorder_level numeric;

    v_supplier_name text;

    v_notes text;

    v_mode text;

    v_profile_id uuid;

    v_profile_version integer;

    v_dimensions jsonb;

    v_pieces integer;

    v_opening_quantity numeric := 0;

    v_opening_location_id uuid;

    v_opening_request_id uuid;

    v_opening_movement_id uuid;

    v_opening_result jsonb;

    v_lot_id uuid;

    v_lot_code text;

    v_supplier_lot_code text;

    v_lot_notes text;

    v_result jsonb;

BEGIN

    -- ========================================================
    -- AUTHENTICATION AND PERMISSIONS
    -- ========================================================

    v_session_expires :=

        public.authorize_inventory_registration(

            p_workspace_id,

            p_actor_user_id,

            p_session_id

        );


    -- ========================================================
    -- VALIDATE REQUEST STRUCTURE
    -- ========================================================

    IF p_request_id IS NULL THEN

        RAISE EXCEPTION
            'Inventory registration request ID is required.'
            USING ERRCODE = '22023';

    END IF;


    IF p_payload IS NULL

       OR jsonb_typeof(p_payload) <> 'object'

       OR octet_length(p_payload::text) > 65536

    THEN

        RAISE EXCEPTION
            'Invalid Inventory registration payload.'
            USING ERRCODE = '22023';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM jsonb_object_keys(p_payload) AS x(key)

        WHERE x.key NOT IN (

            'name',

            'sku',

            'categoryId',

            'unitId',

            'unitCost',

            'currencyCode',

            'reorderLevel',

            'supplierName',

            'notes',

            'registrationMode',

            'profileId',

            'profileVersion',

            'dimensions',

            'pieces',

            'openingQuantity',

            'openingLocationId',

            'lotCode',

            'supplierLotCode',

            'lotNotes'

        )

    ) THEN

        RAISE EXCEPTION
            'Unsupported Inventory registration field.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- SERIALIZE REQUEST IDENTITY
    -- ========================================================

    PERFORM pg_advisory_xact_lock(

        hashtextextended(

            'opossum.inventory.request:'

            || p_workspace_id::text

            || ':'

            || p_request_id::text,

            0

        )

    );


    IF v_session_expires <= clock_timestamp() THEN

        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';

    END IF;


    -- ========================================================
    -- EXISTING REQUEST CLASSIFICATION
    -- ========================================================

    SELECT

        operation_type,

        operation_id

    INTO v_registry

    FROM public.inventory_request_registry

    WHERE workspace_id = p_workspace_id

      AND request_id = p_request_id;


    IF FOUND THEN

        IF v_registry.operation_type
            <> 'item_registration'

        THEN

            RAISE EXCEPTION
                'Inventory request ID belongs to another operation.'
                USING ERRCODE = '23505';

        END IF;


        SELECT *

        INTO v_existing

        FROM public.inventory_item_registrations

        WHERE workspace_id = p_workspace_id

          AND id = v_registry.operation_id

          AND request_id = p_request_id;


        IF NOT FOUND THEN

            RAISE EXCEPTION
                'Inventory registration history is inconsistent.'
                USING ERRCODE = '55000';

        END IF;


        IF v_existing.registration_payload

            IS DISTINCT FROM p_payload

        THEN

            RAISE EXCEPTION
                'Inventory registration request payload conflicts with original request.'
                USING ERRCODE = '23505';

        END IF;


        IF v_existing.actor_user_id

            IS DISTINCT FROM p_actor_user_id

        THEN

            RAISE EXCEPTION
                'Inventory registration replay permission denied.'
                USING ERRCODE = '42501';

        END IF;


        RETURN jsonb_build_object(

            'registrationId',

            v_existing.id,

            'requestId',

            v_existing.request_id,

            'workspaceId',

            v_existing.workspace_id,

            'itemId',

            v_existing.item_id,

            'referenceNumber',

            v_existing.reference_number,

            'registrationMode',

            v_existing.registration_mode,

            'measurementSnapshot',

            v_existing.measurement_snapshot,

            'openingQuantity',

            v_existing.opening_quantity::text,

            'openingMovementId',

            v_existing.opening_movement_id,

            'openingLocationId',

            v_existing.opening_location_id,

            'openingLotId',

            v_existing.opening_lot_id,

            'createdAt',

            v_existing.created_at,

            'replayed',

            true

        );

    END IF;


    -- ========================================================
    -- EXTRACT AND VALIDATE FIELD TYPES
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM jsonb_each(p_payload) AS x(key,value)

        WHERE

            (

                x.key IN (

                    'name',

                    'sku',

                    'categoryId',

                    'unitId',

                    'currencyCode',

                    'supplierName',

                    'notes',

                    'registrationMode',

                    'profileId',

                    'openingLocationId',

                    'lotCode',

                    'supplierLotCode',

                    'lotNotes'

                )

                AND jsonb_typeof(x.value)

                    NOT IN ('string','null')

            )

            OR

            (

                x.key IN (

                    'unitCost',

                    'reorderLevel',

                    'profileVersion',

                    'pieces',

                    'openingQuantity'

                )

                AND jsonb_typeof(x.value)

                    NOT IN ('number','null')

            )

            OR

            (

                x.key = 'dimensions'

                AND jsonb_typeof(x.value)

                    NOT IN ('object','null')

            )

    ) THEN

        RAISE EXCEPTION
            'Invalid Inventory registration field type.'
            USING ERRCODE = '22023';

    END IF;


    v_payload := p_payload;


    v_name := btrim(

        coalesce(p_payload ->> 'name','')

    );


    v_sku := btrim(

        coalesce(p_payload ->> 'sku','')

    );


    v_mode := lower(

        btrim(

            coalesce(

                p_payload ->> 'registrationMode',

                ''

            )

        )

    );


    v_supplier_name := btrim(

        coalesce(p_payload ->> 'supplierName','')

    );


    v_notes := coalesce(

        p_payload ->> 'notes',

        ''

    );


    v_lot_code := nullif(

        btrim(

            coalesce(p_payload ->> 'lotCode','')

        ),

        ''

    );


    v_supplier_lot_code := btrim(

        coalesce(

            p_payload ->> 'supplierLotCode',

            ''

        )

    );


    v_lot_notes := coalesce(

        p_payload ->> 'lotNotes',

        ''

    );


    -- ========================================================
    -- VALIDATE TEXT LENGTHS
    -- ========================================================

    IF v_name = ''

       OR length(v_name) > 200

       OR length(v_sku) > 100

       OR length(v_supplier_name) > 500

       OR length(v_notes) > 10000

       OR length(v_lot_code) > 100

       OR length(v_supplier_lot_code) > 100

       OR length(v_lot_notes) > 10000

    THEN

        RAISE EXCEPTION
            'Inventory registration text exceeds supported limits.'
            USING ERRCODE = '22023';

    END IF;


    IF v_mode NOT IN (

        'manual',

        'calculated',

        'deferred'

    ) THEN

        RAISE EXCEPTION
            'Unsupported Inventory registration mode.'
            USING ERRCODE = '22023';

    END IF;


    IF coalesce(

        p_payload ->> 'currencyCode',

        'USD'

    ) <> 'USD'

    THEN

        RAISE EXCEPTION
            'Inventory registration currently supports USD only.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- CONVERT IDENTIFIERS AND NUMERIC VALUES
    -- ========================================================

    BEGIN

        v_category_id :=

            (p_payload ->> 'categoryId')::uuid;


        v_unit_id :=

            (p_payload ->> 'unitId')::uuid;


        v_profile_id :=

            (p_payload ->> 'profileId')::uuid;


        v_opening_location_id :=

            (p_payload ->> 'openingLocationId')::uuid;


        v_unit_cost := coalesce(

            (p_payload ->> 'unitCost')::numeric,

            0

        );


        v_reorder_level := coalesce(

            (p_payload ->> 'reorderLevel')::numeric,

            0

        );


        v_opening_quantity := coalesce(

            (p_payload ->> 'openingQuantity')::numeric,

            0

        );


        IF p_payload ->> 'profileVersion'
            IS NOT NULL

        THEN

            IF (p_payload ->> 'profileVersion')::numeric

                <> trunc(

                    (p_payload ->> 'profileVersion')::numeric

                )

            THEN

                RAISE EXCEPTION
                    'Material profile version must be an integer.'
                    USING ERRCODE = '22023';

            END IF;


            v_profile_version :=

                (p_payload ->> 'profileVersion')::numeric::integer;

        END IF;


        IF p_payload ->> 'pieces' IS NOT NULL THEN

            IF (p_payload ->> 'pieces')::numeric

                <> trunc(

                    (p_payload ->> 'pieces')::numeric

                )

            THEN

                RAISE EXCEPTION
                    'Inventory piece count must be an integer.'
                    USING ERRCODE = '22023';

            END IF;


            v_pieces :=

                (p_payload ->> 'pieces')::numeric::integer;

        END IF;


    EXCEPTION

        WHEN invalid_text_representation

        THEN

            RAISE EXCEPTION
                'Invalid Inventory registration identifier or number.'
                USING ERRCODE = '22023';

    END;


    -- ========================================================
    -- VALIDATE NUMERIC STORAGE LIMITS
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM unnest(

            ARRAY[

                v_unit_cost,

                v_reorder_level,

                v_opening_quantity

            ]

        ) AS x(value)

        WHERE x.value < 0

           OR x.value = 'NaN'::numeric

           OR x.value >

              99999999999999.999999::numeric

           OR scale(trim_scale(x.value)) > 6

    ) THEN

        RAISE EXCEPTION
            'Inventory registration quantity or cost exceeds supported precision.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- REGISTRATION MODE VALIDATION
    -- ========================================================

    IF v_mode = 'calculated' THEN

        IF v_profile_id IS NULL

           OR v_profile_version IS NULL

           OR v_pieces IS NULL

           OR p_payload ->> 'openingQuantity'
              IS NOT NULL

        THEN

            RAISE EXCEPTION
                'Calculated registration requires a profile, version and piece count without a manual opening quantity.'
                USING ERRCODE = '22023';

        END IF;


        v_dimensions := p_payload -> 'dimensions';


        v_snapshot :=

            public.validate_inventory_measurements(

                p_workspace_id,

                v_profile_id,

                v_profile_version,

                v_category_id,

                v_unit_id,

                v_dimensions,

                v_pieces

            );


        v_opening_quantity :=

            (v_snapshot ->> 'calculatedTotal')::numeric;


    ELSE

        IF v_profile_id IS NOT NULL

           OR v_profile_version IS NOT NULL

           OR v_pieces IS NOT NULL

           OR p_payload ->> 'dimensions'
              IS NOT NULL

        THEN

            RAISE EXCEPTION
                'Measurement profiles require calculated registration.'
                USING ERRCODE = '22023';

        END IF;


        IF v_mode = 'manual'

           AND v_opening_quantity <= 0

        THEN

            RAISE EXCEPTION
                'Manual registration requires positive opening stock.'
                USING ERRCODE = '22023';

        END IF;


        IF v_mode = 'deferred'

           AND v_opening_quantity <> 0

        THEN

            RAISE EXCEPTION
                'Deferred registration cannot include opening stock.'
                USING ERRCODE = '22023';

        END IF;

    END IF;


    -- ========================================================
    -- ACTIVE CATEGORY AND UNIT VALIDATION
    -- ========================================================

    PERFORM 1

    FROM public.inventory_categories c

    WHERE c.workspace_id = p_workspace_id

      AND c.id = v_category_id

      AND c.archived_at IS NULL

    FOR SHARE OF c;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Active Inventory category not found.'
            USING ERRCODE = '22023';

    END IF;


    PERFORM 1

    FROM public.inventory_units u

    WHERE u.workspace_id = p_workspace_id

      AND u.id = v_unit_id

      AND u.archived_at IS NULL

    FOR SHARE OF u;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Active Inventory measurement unit not found.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- OPENING STOCK AND LOCATION VALIDATION
    -- ========================================================

    IF v_opening_quantity > 0 THEN

        IF v_opening_location_id IS NULL THEN

            RAISE EXCEPTION
                'Opening stock location is required.'
                USING ERRCODE = '22023';

        END IF;


        PERFORM 1

        FROM public.inventory_locations l

        JOIN public.inventory_warehouses w

          ON w.workspace_id = l.workspace_id

         AND w.id = l.warehouse_id

        WHERE l.workspace_id = p_workspace_id

          AND l.id = v_opening_location_id

          AND l.archived_at IS NULL

          AND w.archived_at IS NULL

        FOR SHARE OF l, w;


        IF NOT FOUND THEN

            RAISE EXCEPTION
                'Active Inventory opening stock location not found.'
                USING ERRCODE = '22023';

        END IF;


    ELSE

        IF v_opening_location_id IS NOT NULL

           OR v_lot_code IS NOT NULL

        THEN

            RAISE EXCEPTION
                'Opening stock location and lot require positive stock.'
                USING ERRCODE = '22023';

        END IF;

    END IF;


    IF v_lot_code IS NULL

       AND (

           v_supplier_lot_code <> ''

           OR v_lot_notes <> ''

       )

    THEN

        RAISE EXCEPTION
            'Lot details require a lot code.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- ALLOCATE IDENTITIES
    -- ========================================================

    v_registration_id := gen_random_uuid();

    v_item_id := gen_random_uuid();

    v_created_at := clock_timestamp();


    -- ========================================================
    -- RESERVE REGISTRATION REQUEST
    -- ========================================================

    INSERT INTO public.inventory_registration_authorizations (

        transaction_id,

        workspace_id,

        registration_id,

        item_id,

        request_id,

        actor_user_id,

        created_at

    )

    VALUES (

        pg_current_xact_id(),

        p_workspace_id,

        v_registration_id,

        v_item_id,

        p_request_id,

        p_actor_user_id,

        v_created_at

    );


    -- Registry reservation occurs through the authorization
    -- table AFTER INSERT trigger.


    -- ========================================================
    -- ALLOCATE WORKSPACE REFERENCE
    -- ========================================================

    v_reference :=

        public.generate_inventory_reference(

            p_workspace_id,

            v_registration_id

        );


    IF v_session_expires <= clock_timestamp() THEN

        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';

    END IF;


    -- ========================================================
    -- CREATE CENTRAL CORE RECORD
    -- ========================================================

    INSERT INTO public.opossum_records (

        id,

        workspace_id,

        module_key,

        record_type,

        created_by

    )

    VALUES (

        v_item_id,

        p_workspace_id,

        'inventory',

        'item',

        p_actor_user_id

    );


    -- ========================================================
    -- CREATE INVENTORY ITEM
    -- ========================================================

    INSERT INTO public.inventory_items (

        record_id,

        workspace_id,

        reference_number,

        name,

        sku,

        category_id,

        unit_id,

        unit_cost,

        currency_code,

        reorder_level,

        supplier_name,

        notes,

        material_profile_id,

        material_profile_version,

        measurement_snapshot

    )

    VALUES (

        v_item_id,

        p_workspace_id,

        v_reference,

        v_name,

        v_sku,

        v_category_id,

        v_unit_id,

        v_unit_cost,

        'USD',

        v_reorder_level,

        v_supplier_name,

        v_notes,

        v_profile_id,

        v_profile_version,

        v_snapshot

    );


    -- ========================================================
    -- OPTIONAL LOT CREATION
    -- ========================================================

    IF v_lot_code IS NOT NULL THEN

        v_lot_id := gen_random_uuid();


        INSERT INTO public.inventory_lots (

            id,

            workspace_id,

            item_id,

            lot_code,

            supplier_lot_code,

            notes

        )

        VALUES (

            v_lot_id,

            p_workspace_id,

            v_item_id,

            v_lot_code,

            v_supplier_lot_code,

            v_lot_notes

        );

    END IF;


    -- ========================================================
    -- OPTIONAL OPENING STOCK POSTING
    -- ========================================================

    IF v_opening_quantity > 0 THEN

        v_opening_request_id := gen_random_uuid();


        v_opening_result :=

            public.post_inventory_stock(

                p_workspace_id,

                p_actor_user_id,

                p_session_id,

                v_opening_request_id,

                v_item_id,

                v_opening_location_id,

                v_lot_id,

                'received',

                v_opening_quantity,

                'Opening stock from Inventory item registration'

            );


        v_opening_movement_id :=

            (v_opening_result ->> 'movementId')::uuid;


        IF v_opening_movement_id IS NULL

           OR (v_opening_result ->> 'replayed')::boolean

               IS DISTINCT FROM false

           OR (v_opening_result ->> 'quantityAfter')::numeric

               IS DISTINCT FROM v_opening_quantity

        THEN

            RAISE EXCEPTION
                'Inventory opening stock posting failed validation.'
                USING ERRCODE = '55000';

        END IF;

    END IF;


    -- ========================================================
    -- CREATE IMMUTABLE REGISTRATION HISTORY
    -- ========================================================

    INSERT INTO public.inventory_item_registrations (

        id,

        workspace_id,

        request_id,

        item_id,

        reference_number,

        actor_user_id,

        registration_mode,

        registration_payload,

        measurement_snapshot,

        opening_quantity,

        opening_movement_id,

        opening_location_id,

        opening_lot_id,

        created_at

    )

    VALUES (

        v_registration_id,

        p_workspace_id,

        p_request_id,

        v_item_id,

        v_reference,

        p_actor_user_id,

        v_mode,

        v_payload,

        v_snapshot,

        v_opening_quantity,

        v_opening_movement_id,

        v_opening_location_id,

        v_lot_id,

        v_created_at

    );


    -- ========================================================
    -- CONSTRUCT REGISTRATION RESULT
    -- ========================================================

    v_result := jsonb_build_object(

        'registrationId',

        v_registration_id,

        'requestId',

        p_request_id,

        'workspaceId',

        p_workspace_id,

        'itemId',

        v_item_id,

        'referenceNumber',

        v_reference,

        'registrationMode',

        v_mode,

        'measurementSnapshot',

        v_snapshot,

        'openingQuantity',

        v_opening_quantity::numeric(20,6)::text,

        'openingMovementId',

        v_opening_movement_id,

        'openingLocationId',

        v_opening_location_id,

        'openingLotId',

        v_lot_id,

        'createdAt',

        v_created_at,

        'replayed',

        false

    );


    -- ========================================================
    -- CREATE AUDIT RECORD
    -- ========================================================

    INSERT INTO public.opossum_audit_log (

        workspace_id,

        actor_user_id,

        record_id,

        module_key,

        action,

        previous_data,

        new_data

    )

    VALUES (

        p_workspace_id,

        p_actor_user_id,

        v_item_id,

        'inventory',

        'inventory.item.registered',

        NULL,

        jsonb_build_object(

            'registration',

            v_result,

            'item',

            v_payload

        )

    );


    -- ========================================================
    -- REMOVE TRANSACTION AUTHORIZATION
    -- ========================================================

    DELETE FROM

        public.inventory_registration_authorizations

    WHERE transaction_id = pg_current_xact_id()

      AND workspace_id = p_workspace_id

      AND registration_id = v_registration_id

      AND item_id = v_item_id

      AND request_id = p_request_id;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Inventory registration authorization cleanup failed.'
            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- FINAL SESSION VALIDATION
    -- ========================================================

    IF v_session_expires <= clock_timestamp() THEN

        RAISE EXCEPTION
            'Authentication required.'
            USING ERRCODE = '28000';

    END IF;


    RETURN v_result;

END;
$$;


REVOKE ALL

ON FUNCTION public.register_inventory_item(

    uuid,

    uuid,

    uuid,

    uuid,

    jsonb

)

FROM PUBLIC;


-- ============================================================
-- ATOMIC REGISTRATION ENGINE CHECKPOINT
--
-- Remaining implementation:
--
-- Migration integrity verification
-- Functional regression tests
-- Historical reference preservation tests
-- Concurrent registration tests
-- Cross-operation collision tests
-- Backward compatibility adjustments
--
-- DO NOT APPLY UNTIL FINAL MIGRATION REVIEW.
-- ============================================================
-- ============================================================
-- SECTION 20: FINAL MIGRATION INTEGRITY VERIFICATION
-- ============================================================

DO $$
DECLARE

    v_missing_count integer;

    v_reference_discrepancies integer;

    v_registry_discrepancies integer;

BEGIN

    -- ========================================================
    -- VERIFY REQUIRED TABLES
    -- ========================================================

    SELECT count(*)

    INTO v_missing_count

    FROM unnest(

        ARRAY[

            'inventory_reference_sequences',

            'inventory_item_registrations',

            'inventory_registration_authorizations'

        ]

    ) AS x(table_name)

    WHERE to_regclass(

        'public.' || x.table_name

    ) IS NULL;


    IF v_missing_count <> 0 THEN

        RAISE EXCEPTION

            'Inventory registration tables are incomplete.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Inventory registration tables verified.';


    -- ========================================================
    -- VERIFY REQUIRED FUNCTIONS
    -- ========================================================

    SELECT count(*)

    INTO v_missing_count

    FROM unnest(

        ARRAY[

            'public.authorize_inventory_registration(uuid,uuid,uuid)',

            'public.generate_inventory_reference(uuid,uuid)',

            'public.evaluate_inventory_formula(text,jsonb)',

            'public.validate_inventory_measurements(uuid,uuid,integer,uuid,uuid,jsonb,integer)',

            'public.register_inventory_item(uuid,uuid,uuid,uuid,jsonb)',

            'public.reserve_inventory_registration_request()',

            'public.guard_inventory_item_insert()',

            'public.guard_inventory_item_reference()',

            'public.guard_inventory_registration_insert()',

            'public.validate_inventory_registration_relationship()',

            'public.validate_inventory_registration_cleanup()'

        ]

    ) AS x(function_signature)

    WHERE to_regprocedure(

        x.function_signature

    ) IS NULL;


    IF v_missing_count <> 0 THEN

        RAISE EXCEPTION

            'Inventory registration functions are incomplete.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Inventory registration functions verified.';


    -- ========================================================
    -- VERIFY HISTORICAL REFERENCE COUNTERS
    -- ========================================================

    SELECT count(*)

    INTO v_reference_discrepancies

    FROM (

        SELECT

            workspace_id,

            max(

                substring(

                    reference_number FROM 5

                )::numeric

            ) AS highest_reference

        FROM public.inventory_items

        GROUP BY workspace_id

    ) AS existing

    LEFT JOIN public.inventory_reference_sequences s

      ON s.workspace_id = existing.workspace_id

    WHERE s.workspace_id IS NULL

       OR s.last_number < existing.highest_reference;


    IF v_reference_discrepancies <> 0 THEN

        RAISE EXCEPTION

            'Historical Inventory reference counter discrepancies detected.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Historical Inventory reference counters reconciled.';


    -- ========================================================
    -- VERIFY NUMERICAL REFERENCE UNIQUENESS
    -- ========================================================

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

            'Duplicate numerical Inventory references detected.'

            USING ERRCODE = '23505';

    END IF;


    RAISE NOTICE

        'PASS: Numerical Inventory reference uniqueness verified.';


    -- ========================================================
    -- VERIFY LEGACY DEFAULT REMOVAL
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM information_schema.columns

        WHERE table_schema = 'public'

          AND table_name = 'inventory_items'

          AND column_name = 'reference_number'

          AND column_default IS NOT NULL

    ) THEN

        RAISE EXCEPTION

            'Legacy Inventory reference default remains active.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Legacy automatic reference allocation disabled.';


    -- ========================================================
    -- VERIFY REGISTRY RELATIONSHIPS
    -- ========================================================

    WITH operations AS (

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


        UNION ALL


        SELECT

            workspace_id,

            request_id,

            'item_registration'::text,

            id,

            created_at

        FROM public.inventory_item_registrations

    )

    SELECT count(*)

    INTO v_registry_discrepancies

    FROM operations o

    FULL OUTER JOIN public.inventory_request_registry r

      ON r.workspace_id = o.workspace_id

     AND r.request_id = o.request_id

    WHERE o.request_id IS NULL

       OR r.request_id IS NULL

       OR o.operation_type

          IS DISTINCT FROM r.operation_type

       OR o.operation_id

          IS DISTINCT FROM r.operation_id

       OR o.created_at

          IS DISTINCT FROM r.created_at;


    IF v_registry_discrepancies <> 0 THEN

        RAISE EXCEPTION

            'Inventory request registry discrepancies detected: %',

            v_registry_discrepancies

            USING ERRCODE = '23503';

    END IF;


    RAISE NOTICE

        'PASS: Shared Inventory request registry reconciled.';


    -- ========================================================
    -- VERIFY AUTHORIZATION TABLES ARE EMPTY
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM public.inventory_registration_authorizations

    )

    OR EXISTS (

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

            'Residual Inventory transaction authorizations detected.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: All Inventory authorization tables are empty.';


    -- ========================================================
    -- VERIFY NO AUTOMATIC ITEM REGISTRATION
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM public.inventory_item_registrations

    ) THEN

        RAISE EXCEPTION

            'Unexpected automatic Inventory registration detected.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: No automatic Inventory registration performed.';


    -- ========================================================
    -- BASIC MATHEMATICAL EVALUATOR SMOKE TESTS
    -- ========================================================

    IF public.evaluate_inventory_formula(

        '2 + 3 * 4',

        '{}'::jsonb

    ) IS DISTINCT FROM 14::numeric

    THEN

        RAISE EXCEPTION

            'Inventory formula operator precedence test failed.';

    END IF;


    IF public.evaluate_inventory_formula(

        '(2 + 3) * 4',

        '{}'::jsonb

    ) IS DISTINCT FROM 20::numeric

    THEN

        RAISE EXCEPTION

            'Inventory formula parentheses test failed.';

    END IF;


    IF round(

        public.evaluate_inventory_formula(

            'A * B * C / 12',

            '{"A":2,"B":8,"C":10}'::jsonb

        ) * 5,

        6

    ) IS DISTINCT FROM 66.666667::numeric

    THEN

        RAISE EXCEPTION

            'Inventory material quantity precision test failed.';

    END IF;


    IF public.evaluate_inventory_formula(

        '-(-5)',

        '{}'::jsonb

    ) IS DISTINCT FROM 5::numeric

    THEN

        RAISE EXCEPTION

            'Inventory formula unary operator test failed.';

    END IF;


    RAISE NOTICE

        'PASS: Inventory mathematical evaluator smoke tests passed.';


    RAISE NOTICE

        'SUCCESS: Migration 020 structural verification completed.';

END;
$$;


-- ============================================================
-- SECTION 21: ARCHITECTURAL DOCUMENTATION
-- ============================================================

COMMENT ON TABLE public.inventory_reference_sequences

IS 'Persistent workspace-specific Inventory reference counters. Committed counters advance monotonically independently of item lifecycle.';


COMMENT ON TABLE public.inventory_item_registrations

IS 'Immutable Inventory item registration history, retained independently of future controlled item deletion.';


COMMENT ON TABLE public.inventory_registration_authorizations

IS 'Transaction-scoped authorization gates for controlled atomic Inventory item registration. Must be empty after successful transactions.';


COMMENT ON FUNCTION public.evaluate_inventory_formula(

    text,

    jsonb

)

IS 'Restricted Inventory arithmetic expression evaluator using PostgreSQL NUMERIC arithmetic without dynamic SQL.';


COMMENT ON FUNCTION public.register_inventory_item(

    uuid,

    uuid,

    uuid,

    uuid,

    jsonb

)

IS 'Authenticated atomic Inventory item registration with request replay, workspace reference allocation, measurement snapshots, optional opening stock and audit history.';


-- ============================================================
-- END MIGRATION 020
-- ============================================================