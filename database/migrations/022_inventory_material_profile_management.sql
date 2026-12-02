-- ============================================================
-- OPOSSUM CORE
-- Migration 022
-- Controlled Inventory Material Profile Management
-- ============================================================
--
-- Objectives:
--
-- 1. Controlled material profile creation.
-- 2. Immutable material profile version publication.
-- 3. Workspace-scoped publication request identity.
-- 4. Optimistic version conflict detection.
-- 5. Transaction-scoped write authorization.
-- 6. Exact rational formula validation.
-- 7. Historical measurement preservation.
-- 8. Backward-compatible workspace initialization.
--
-- ============================================================


-- ============================================================
-- SECTION 01
-- MIGRATION PREREQUISITES
-- ============================================================

DO $$
BEGIN

    IF NOT EXISTS (

        SELECT 1
        FROM public.schema_migrations
        WHERE version = '021'

    ) THEN

        RAISE EXCEPTION
            'Migration 022 requires Migration 021.'
            USING ERRCODE = '55000';

    END IF;


    IF to_regclass(
        'public.inventory_material_profiles'
    ) IS NULL

    OR to_regclass(
        'public.inventory_material_profile_versions'
    ) IS NULL

    OR to_regclass(
        'public.inventory_initialization_authorizations'
    ) IS NULL

    THEN

        RAISE EXCEPTION
            'Required Inventory profile architecture is missing.'
            USING ERRCODE = '55000';

    END IF;


    IF to_regprocedure(
        'public.evaluate_inventory_formula_rational(text,jsonb)'
    ) IS NULL

    THEN

        RAISE EXCEPTION
            'Required exact rational calculation engine is missing.'
            USING ERRCODE = '55000';

    END IF;


    IF to_regclass(
        'public.inventory_material_profile_authorizations'
    ) IS NOT NULL

    OR to_regclass(
        'public.inventory_material_profile_publications'
    ) IS NOT NULL

    THEN

        RAISE EXCEPTION
            'Unexpected existing Migration 022 architecture.'
            USING ERRCODE = '55000';

    END IF;

END;
$$;


-- ============================================================
-- SECTION 01A
-- PROTECT EXISTING ARCHITECTURE DURING INSTALLATION
-- ============================================================

LOCK TABLE

    public.inventory_material_profiles,

    public.inventory_material_profile_versions

IN SHARE ROW EXCLUSIVE MODE;


-- ============================================================
-- SECTION 01B
-- HISTORICAL PROFILE INTEGRITY
-- ============================================================

DO $$
BEGIN

    -- Every existing profile must have Version 1.

    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profiles p

        WHERE NOT EXISTS (

            SELECT 1

            FROM public.inventory_material_profile_versions v

            WHERE v.workspace_id = p.workspace_id

              AND v.profile_id = p.record_id

              AND v.version_number = 1

        )

    ) THEN

        RAISE EXCEPTION
            'Historical material profile missing initial version.'
            USING ERRCODE = '55000';

    END IF;


    -- Existing version sequences must not contain gaps.

    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profile_versions

        GROUP BY workspace_id, profile_id

        HAVING count(*) <> max(version_number)

    ) THEN

        RAISE EXCEPTION
            'Historical material profile version sequence gap detected.'
            USING ERRCODE = '55000';

    END IF;


    -- The current profile name must match its latest version.

    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profiles p

        JOIN LATERAL (

            SELECT v.profile_name_snapshot

            FROM public.inventory_material_profile_versions v

            WHERE v.workspace_id = p.workspace_id

              AND v.profile_id = p.record_id

            ORDER BY v.version_number DESC

            LIMIT 1

        ) latest ON true

        WHERE p.name IS DISTINCT FROM
            latest.profile_name_snapshot

    ) THEN

        RAISE EXCEPTION
            'Historical material profile name discrepancy detected.'
            USING ERRCODE = '55000';

    END IF;


    -- Verify that existing profile identities are mapped
    -- to their appropriate CORE records.

    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profiles p

        WHERE NOT EXISTS (

            SELECT 1

            FROM public.opossum_records r

            WHERE r.workspace_id = p.workspace_id

              AND r.id = p.record_id

              AND r.module_key = 'inventory'

              AND r.record_type = 'material_profile'

        )

    ) THEN

        RAISE EXCEPTION
            'Historical material profile CORE mapping discrepancy.'
            USING ERRCODE = '55000';

    END IF;

END;
$$;


-- ============================================================
-- SECTION 02
-- IMMUTABLE MATERIAL PROFILE PUBLICATION HISTORY
-- ============================================================

CREATE TABLE public.inventory_material_profile_publications (

    id uuid PRIMARY KEY,

    workspace_id uuid NOT NULL,

    request_id uuid NOT NULL,

    profile_id uuid NOT NULL,

    version_number integer NOT NULL,

    actor_user_id uuid NOT NULL,

    publication_kind varchar(20) NOT NULL,

    expected_version integer NOT NULL,

    publication_payload jsonb NOT NULL,

    publication_result jsonb NOT NULL,

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),


    CONSTRAINT inventory_profile_publications_workspace_fk

        FOREIGN KEY (workspace_id)

        REFERENCES public.workspaces(id)

        ON DELETE RESTRICT,


    CONSTRAINT inventory_profile_publications_actor_fk

        FOREIGN KEY (workspace_id, actor_user_id)

        REFERENCES public.workspace_members(
            workspace_id,
            user_id
        )

        ON DELETE RESTRICT,


    CONSTRAINT inventory_profile_publications_version_fk

        FOREIGN KEY (
            workspace_id,
            profile_id,
            version_number
        )

        REFERENCES public.inventory_material_profile_versions(
            workspace_id,
            profile_id,
            version_number
        )

        ON DELETE RESTRICT,


    CONSTRAINT inventory_profile_publications_request_unique

        UNIQUE (
            workspace_id,
            request_id
        ),


    CONSTRAINT inventory_profile_publications_identity_unique

        UNIQUE (
            workspace_id,
            id
        ),


    CONSTRAINT inventory_profile_publications_version_unique

        UNIQUE (
            workspace_id,
            profile_id,
            version_number
        ),


    CONSTRAINT inventory_profile_publications_kind_check

        CHECK (

            publication_kind IN (

                'create',

                'publish'

            )

        ),


    CONSTRAINT inventory_profile_publications_version_check

        CHECK (

            version_number > 0

            AND expected_version >= 0

        ),


    CONSTRAINT inventory_profile_publications_transition_check

        CHECK (

            (

                publication_kind = 'create'

                AND expected_version = 0

                AND version_number = 1

            )

            OR

            (

                publication_kind = 'publish'

                AND expected_version > 0

                AND version_number::bigint =
                    expected_version::bigint + 1

            )

        ),


    CONSTRAINT inventory_profile_publications_payload_check

        CHECK (

            jsonb_typeof(publication_payload) = 'object'

        ),


    CONSTRAINT inventory_profile_publications_result_check

        CHECK (

            jsonb_typeof(publication_result) = 'object'

        )

);


-- ============================================================
-- SECTION 02A
-- PUBLICATION HISTORY INDEXES
-- ============================================================

CREATE INDEX inventory_profile_publications_actor_idx

ON public.inventory_material_profile_publications (

    workspace_id,

    actor_user_id,

    created_at DESC

);


CREATE INDEX inventory_profile_publications_created_idx

ON public.inventory_material_profile_publications (

    workspace_id,

    created_at DESC

);


-- ============================================================
-- SECTION 02B
-- IMMUTABLE PUBLICATION HISTORY PROTECTION
-- ============================================================

CREATE TRIGGER inventory_profile_publications_immutable

BEFORE UPDATE OR DELETE

ON public.inventory_material_profile_publications

FOR EACH ROW

EXECUTE FUNCTION public.reject_inventory_history_mutation();


CREATE TRIGGER inventory_profile_publications_no_truncate

BEFORE TRUNCATE

ON public.inventory_material_profile_publications

FOR EACH STATEMENT

EXECUTE FUNCTION public.reject_inventory_history_mutation();


-- ============================================================
-- SECTION 02C
-- TRANSACTION-SCOPED PROFILE AUTHORIZATION
-- ============================================================

CREATE TABLE public.inventory_material_profile_authorizations (

    transaction_id xid8 NOT NULL,

    workspace_id uuid NOT NULL,

    authorization_id uuid NOT NULL,

    profile_id uuid NOT NULL,

    actor_user_id uuid NOT NULL,

    operation_kind varchar(20) NOT NULL,

    expected_version integer NOT NULL,

    target_version integer NOT NULL,

    request_id uuid,

    profile_name varchar(80) NOT NULL,

    template_key varchar(80),

    profile_definition jsonb NOT NULL,

    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),


    CONSTRAINT inventory_profile_authorizations_pkey

        PRIMARY KEY (

            transaction_id,

            workspace_id,

            authorization_id

        ),


    CONSTRAINT inventory_profile_authorizations_profile_unique

        UNIQUE (

            transaction_id,

            workspace_id,

            profile_id

        ),


    CONSTRAINT inventory_profile_authorizations_request_unique

        UNIQUE (

            transaction_id,

            workspace_id,

            request_id

        ),


    CONSTRAINT inventory_profile_authorizations_actor_fk

        FOREIGN KEY (

            workspace_id,

            actor_user_id

        )

        REFERENCES public.workspace_members (

            workspace_id,

            user_id

        )

        ON DELETE RESTRICT,


    CONSTRAINT inventory_profile_authorizations_kind_check

        CHECK (

            operation_kind IN (

                'initialize',

                'create',

                'publish'

            )

        ),


    CONSTRAINT inventory_profile_authorizations_version_check

        CHECK (

            expected_version >= 0

            AND target_version > 0

        ),


    CONSTRAINT inventory_profile_authorizations_transition_check

        CHECK (

            (

                operation_kind = 'initialize'

                AND expected_version = 0

                AND target_version = 1

                AND request_id IS NULL

                AND template_key IS NOT NULL

            )

            OR

            (

                operation_kind = 'create'

                AND expected_version = 0

                AND target_version = 1

                AND request_id IS NOT NULL

                AND template_key IS NULL

            )

            OR

            (

                operation_kind = 'publish'

                AND expected_version > 0

                AND target_version::bigint =
                    expected_version::bigint + 1

                AND request_id IS NOT NULL

            )

        ),


    CONSTRAINT inventory_profile_authorizations_name_check

        CHECK (

            btrim(profile_name) <> ''

            AND profile_name = btrim(profile_name)

        ),


    CONSTRAINT inventory_profile_authorizations_template_check

        CHECK (

            template_key IS NULL

            OR btrim(template_key) <> ''

        ),


    CONSTRAINT inventory_profile_authorizations_definition_check

        CHECK (

            jsonb_typeof(profile_definition) = 'object'

        )

);


-- ============================================================
-- SECTION 02D
-- RESTRICT PUBLIC TABLE PRIVILEGES
-- ============================================================

REVOKE ALL

ON TABLE public.inventory_material_profile_publications

FROM PUBLIC;


REVOKE ALL

ON TABLE public.inventory_material_profile_authorizations

FROM PUBLIC;


-- ============================================================
-- END OF SECTIONS 01 AND 02
-- ============================================================
-- ============================================================
-- SECTION 03
-- MATERIAL PROFILE DEFINITION VALIDATION
-- ============================================================

CREATE FUNCTION public.validate_inventory_profile_definition (

    p_profile_name text,

    p_category_id uuid,

    p_output_unit_id uuid,

    p_description text,

    p_field_definitions jsonb,

    p_formula text

)

RETURNS jsonb

LANGUAGE plpgsql

IMMUTABLE

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

DECLARE

    v_name text;

    v_description text;

    v_formula text;

    v_field jsonb;

    v_key text;

    v_label text;

    v_unit text;

    v_required boolean;

    v_field_keys text[] := ARRAY[]::text[];

    v_required_keys text[] := ARRAY[]::text[];

    v_formula_keys text[];

    v_normalized_fields jsonb := '[]'::jsonb;

    v_test_variables jsonb := '{}'::jsonb;

    v_test_result numeric[];

    v_test_case jsonb;

    v_positive_result_found boolean := false;

    v_evaluation_completed boolean := false;

    v_last_numeric_error text;


BEGIN

    -- ========================================================
    -- 03A: VALIDATE PROFILE NAME
    -- ========================================================

    v_name := btrim(p_profile_name);

    IF v_name IS NULL

       OR v_name = ''

       OR char_length(v_name) > 80

       OR v_name ~ '[[:cntrl:]]'

    THEN

        RAISE EXCEPTION
            'Material profile name must contain between 1 and 80 valid characters.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 03B: VALIDATE REQUIRED IDENTITIES
    -- ========================================================

    IF p_category_id IS NULL

       OR p_output_unit_id IS NULL

    THEN

        RAISE EXCEPTION
            'Material profile category and output unit are required.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 03C: VALIDATE DESCRIPTION
    -- ========================================================

    v_description := coalesce(p_description, '');

    IF char_length(v_description) > 10000 THEN

        RAISE EXCEPTION
            'Material profile description exceeds 10000 characters.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 03D: VALIDATE FORMULA LENGTH
    -- ========================================================

    v_formula := btrim(coalesce(p_formula, ''));

    IF char_length(v_formula) > 120 THEN

        RAISE EXCEPTION
            'Material profile formula exceeds 120 characters.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 03E: VALIDATE FIELD DEFINITION STRUCTURE
    -- ========================================================

    IF p_field_definitions IS NULL

       OR jsonb_typeof(p_field_definitions)
          IS DISTINCT FROM 'array'

    THEN

        RAISE EXCEPTION
            'Material profile fields must be a JSON array.'
            USING ERRCODE = '22023';

    END IF;


    IF pg_column_size(p_field_definitions) > 16384 THEN

        RAISE EXCEPTION
            'Material profile field definitions exceed supported size.'
            USING ERRCODE = '22023';

    END IF;


    IF jsonb_array_length(p_field_definitions) > 4 THEN

        RAISE EXCEPTION
            'Material profiles support a maximum of four measurement fields.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 03F: MANUAL PROFILE VALIDATION
    -- ========================================================

    IF jsonb_array_length(p_field_definitions) = 0 THEN

        IF v_formula <> '' THEN

            RAISE EXCEPTION
                'Manual material profiles cannot contain a formula.'
                USING ERRCODE = '22023';

        END IF;


        RETURN jsonb_build_object(

            'name',
            v_name,

            'categoryId',
            p_category_id,

            'outputUnitId',
            p_output_unit_id,

            'description',
            v_description,

            'fieldDefinitions',
            '[]'::jsonb,

            'formula',
            '',

            'calculationMode',
            'manual'

        );

    END IF;


    -- ========================================================
    -- 03G: CALCULATED PROFILE VALIDATION
    -- ========================================================

    IF v_formula = '' THEN

        RAISE EXCEPTION
            'Calculated material profiles require a formula.'
            USING ERRCODE = '22023';

    END IF;


    IF v_formula ~ '[^0-9A-D.()+*/[:space:]-]' THEN

        RAISE EXCEPTION
            'Material profile formula contains unsupported characters.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 03H: VALIDATE INDIVIDUAL MEASUREMENT FIELDS
    -- ========================================================

    FOR v_field IN

        SELECT value

        FROM jsonb_array_elements(
            p_field_definitions
        )

    LOOP

        IF jsonb_typeof(v_field)
            IS DISTINCT FROM 'object'

        THEN

            RAISE EXCEPTION
                'Each material profile field must be a JSON object.'
                USING ERRCODE = '22023';

        END IF;


        -- Reject unknown field properties.

        IF EXISTS (

            SELECT 1

            FROM jsonb_object_keys(v_field) AS x(key)

            WHERE x.key NOT IN (

                'key',

                'label',

                'unit',

                'required'

            )

        ) THEN

            RAISE EXCEPTION
                'Material profile field contains unsupported properties.'
                USING ERRCODE = '22023';

        END IF;


        -- Validate JSON property types.

        IF jsonb_typeof(v_field -> 'key')
            IS DISTINCT FROM 'string'

        OR jsonb_typeof(v_field -> 'label')
            IS DISTINCT FROM 'string'

        OR jsonb_typeof(v_field -> 'unit')
            IS DISTINCT FROM 'string'

        OR jsonb_typeof(v_field -> 'required')
            IS DISTINCT FROM 'boolean'

        THEN

            RAISE EXCEPTION
                'Invalid material profile field property types.'
                USING ERRCODE = '22023';

        END IF;


        v_key := v_field ->> 'key';

        v_label := btrim(v_field ->> 'label');

        v_unit := btrim(v_field ->> 'unit');

        v_required := (
            v_field ->> 'required'
        )::boolean;


        -- Validate measurement variable identity.

        IF v_key NOT IN ('A', 'B', 'C', 'D') THEN

            RAISE EXCEPTION
                'Unsupported material profile variable: %.',
                v_key
                USING ERRCODE = '22023';

        END IF;


        -- Prevent duplicate variables.

        IF v_key = ANY(v_field_keys) THEN

            RAISE EXCEPTION
                'Duplicate material profile variable: %.',
                v_key
                USING ERRCODE = '22023';

        END IF;


        -- Validate measurement label.

        IF v_label = ''

           OR char_length(v_label) > 80

           OR v_label ~ '[[:cntrl:]]'

        THEN

            RAISE EXCEPTION
                'Invalid measurement field label for variable %.',
                v_key
                USING ERRCODE = '22023';

        END IF;


        -- Validate descriptive measurement unit.

        IF v_unit = ''

           OR char_length(v_unit) > 30

           OR v_unit ~ '[[:cntrl:]]'

        THEN

            RAISE EXCEPTION
                'Invalid measurement unit for variable %.',
                v_key
                USING ERRCODE = '22023';

        END IF;


        v_field_keys := array_append(

            v_field_keys,

            v_key

        );


        IF v_required THEN

            v_required_keys := array_append(

                v_required_keys,

                v_key

            );

        END IF;


        -- Normalize field definitions without changing
        -- their configured display order.

        v_normalized_fields :=

            v_normalized_fields ||

            jsonb_build_array(

                jsonb_build_object(

                    'key',
                    v_key,

                    'label',
                    v_label,

                    'unit',
                    v_unit,

                    'required',
                    v_required

                )

            );


    END LOOP;


    -- ========================================================
    -- 03I: IDENTIFY FORMULA VARIABLES
    -- ========================================================

    SELECT coalesce(

        array_agg(

            DISTINCT m[1]

            ORDER BY m[1]

        ),

        ARRAY[]::text[]

    )

    INTO v_formula_keys

    FROM regexp_matches(

        v_formula,

        '[A-D]',

        'g'

    ) AS matches(m);


    IF cardinality(v_formula_keys) = 0 THEN

        RAISE EXCEPTION
            'Calculated material profile formulas must reference a measurement variable.'
            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 03J: VERIFY FORMULA VARIABLE DECLARATIONS
    -- ========================================================

    FOREACH v_key IN ARRAY v_formula_keys

    LOOP

        IF NOT (v_key = ANY(v_field_keys)) THEN

            RAISE EXCEPTION
                'Formula references undeclared variable: %.',
                v_key
                USING ERRCODE = '22023';

        END IF;


        IF NOT (v_key = ANY(v_required_keys)) THEN

            RAISE EXCEPTION
                'Formula references optional measurement variable: %.',
                v_key
                USING ERRCODE = '22023';

        END IF;

    END LOOP;


    -- ========================================================
    -- 03K: REPRESENTATIVE FORMULA INPUTS
    -- ========================================================

    FOR v_test_case IN

        SELECT value

        FROM jsonb_array_elements(

            '[

                {"A":11,"B":7,"C":3,"D":2},

                {"A":2,"B":3,"C":7,"D":11},

                {"A":5,"B":5,"C":5,"D":5},

                {"A":0.25,"B":0.5,"C":0.75,"D":1.25},

                {"A":96,"B":48,"C":24,"D":12},

                {"A":3,"B":17,"C":2,"D":13}

            ]'::jsonb

        )

    LOOP

        v_test_variables := '{}'::jsonb;

        FOREACH v_key IN ARRAY v_required_keys

        LOOP

            v_test_variables :=

                v_test_variables ||

                jsonb_build_object(

                    v_key,

                    v_test_case -> v_key

                );

        END LOOP;


        -- ====================================================
        -- 03L: EXACT RATIONAL REPRESENTATIVE EVALUATION
        -- ====================================================

        BEGIN

            v_test_result :=

                public.evaluate_inventory_formula_rational(

                    v_formula,

                    v_test_variables

                );


        EXCEPTION

            WHEN division_by_zero

              OR numeric_value_out_of_range

            THEN

                v_last_numeric_error := SQLSTATE;

                CONTINUE;

        END;


        IF v_test_result IS NULL

           OR cardinality(v_test_result) <> 2

           OR v_test_result[1] IS NULL

           OR v_test_result[2] IS NULL

           OR v_test_result[2] <= 0

        THEN

            RAISE EXCEPTION

                'Material profile formula returned an invalid rational result.'

                USING ERRCODE = '22023';

        END IF;


        v_evaluation_completed := true;


        IF v_test_result[1] > 0 THEN

            v_positive_result_found := true;

            EXIT;

        END IF;


    END LOOP;


    IF NOT v_positive_result_found THEN

        IF NOT v_evaluation_completed

           AND v_last_numeric_error IS NOT NULL

        THEN

            RAISE EXCEPTION

                'Material profile formula failed all representative evaluations.'

                USING ERRCODE = v_last_numeric_error;

        END IF;


        RAISE EXCEPTION

            'Material profile formula must produce a positive quantity for at least one representative input.'

            USING ERRCODE = '22023';

    END IF;


    -- ========================================================

    -- 03M: RETURN NORMALIZED PROFILE DEFINITION
    -- ========================================================

    RETURN jsonb_build_object(

        'name',
        v_name,

        'categoryId',
        p_category_id,

        'outputUnitId',
        p_output_unit_id,

        'description',
        v_description,

        'fieldDefinitions',
        v_normalized_fields,

        'formula',
        v_formula,

        'calculationMode',
        'calculated'

    );


END;

$function$;


-- ============================================================
-- SECTION 03N
-- RESTRICT PUBLIC FUNCTION EXECUTION
-- ============================================================

REVOKE ALL ON FUNCTION

    public.validate_inventory_profile_definition(

        text,

        uuid,

        uuid,

        text,

        jsonb,

        text

    )

FROM PUBLIC;


-- ============================================================
-- END OF SECTION 03
-- ============================================================
-- ============================================================
-- SECTION 04
-- MATERIAL PROFILE MANAGEMENT AUTHORIZATION
-- ============================================================

CREATE FUNCTION public.authorize_inventory_profile_management (

    p_workspace_id uuid,

    p_actor_user_id uuid,

    p_session_id uuid

)

RETURNS timestamptz

LANGUAGE plpgsql

VOLATILE

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

DECLARE

    v_session_expires timestamptz;

    v_role text;


BEGIN

    -- ========================================================
    -- 04A: VALIDATE AUTHENTICATION PARAMETERS
    -- ========================================================

    IF p_workspace_id IS NULL

       OR p_actor_user_id IS NULL

       OR p_session_id IS NULL

    THEN

        RAISE EXCEPTION

            'Authentication required.'

            USING ERRCODE = '28000';

    END IF;


    -- ========================================================
    -- 04B: AUTHENTICATE AND LOCK USER SESSION
    -- ========================================================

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


    -- ========================================================
    -- 04C: VERIFY ACTIVE WORKSPACE MEMBERSHIP
    -- ========================================================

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


    IF NOT FOUND THEN

        RAISE EXCEPTION

            'Inventory material profile management permission denied.'

            USING ERRCODE = '42501';

    END IF;


    -- ========================================================
    -- 04D: VERIFY AUTHORIZED MANAGEMENT ROLE
    -- ========================================================

    IF v_role IS NULL

       OR v_role NOT IN (

           'owner',

           'admin',

           'manager'

       )

    THEN

        RAISE EXCEPTION

            'Inventory material profile management requires an owner, administrator, or manager.'

            USING ERRCODE = '42501';

    END IF;


    -- ========================================================
    -- 04E: VERIFY INVENTORY WORKSPACE INITIALIZATION
    -- ========================================================

    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_workspace_initializations

        WHERE workspace_id = p_workspace_id

    ) THEN

        RAISE EXCEPTION

            'Inventory workspace must be initialized.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- 04F: RECHECK SESSION EXPIRATION
    -- ========================================================

    IF v_session_expires <= clock_timestamp() THEN

        RAISE EXCEPTION

            'Authentication required.'

            USING ERRCODE = '28000';

    END IF;


    RETURN v_session_expires;


END;

$function$;


-- ============================================================
-- SECTION 04G
-- VALIDATE WORKSPACE PROFILE DEPENDENCIES
-- ============================================================

CREATE FUNCTION public.validate_inventory_profile_dependencies (

    p_workspace_id uuid,

    p_category_id uuid,

    p_output_unit_id uuid

)

RETURNS void

LANGUAGE plpgsql

VOLATILE

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

BEGIN

    -- ========================================================
    -- VALIDATE REQUIRED IDENTITIES
    -- ========================================================

    IF p_workspace_id IS NULL

       OR p_category_id IS NULL

       OR p_output_unit_id IS NULL

    THEN

        RAISE EXCEPTION

            'Material profile workspace, category, and output unit are required.'

            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- VERIFY AND LOCK ACTIVE CATEGORY
    -- ========================================================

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
    -- VERIFY AND LOCK ACTIVE OUTPUT UNIT
    -- ========================================================

    PERFORM 1

    FROM public.inventory_units u

    WHERE u.workspace_id = p_workspace_id

      AND u.id = p_output_unit_id

      AND u.archived_at IS NULL

    FOR SHARE OF u;


    IF NOT FOUND THEN

        RAISE EXCEPTION

            'Active Inventory measurement unit not found.'

            USING ERRCODE = '22023';

    END IF;


END;

$function$;


-- ============================================================
-- SECTION 04H
-- RESTRICT PUBLIC FUNCTION EXECUTION
-- ============================================================

REVOKE ALL ON FUNCTION

    public.authorize_inventory_profile_management(

        uuid,

        uuid,

        uuid

    )

FROM PUBLIC;


REVOKE ALL ON FUNCTION

    public.validate_inventory_profile_dependencies(

        uuid,

        uuid,

        uuid

    )

FROM PUBLIC;


-- ============================================================
-- END OF SECTION 04
-- ============================================================
-- ============================================================
-- SECTION 05
-- CONTROLLED MATERIAL PROFILE WRITE GUARDS
-- ============================================================

CREATE FUNCTION public.guard_inventory_material_profile_write()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

DECLARE

    v_authorization
        public.inventory_material_profile_authorizations%ROWTYPE;

BEGIN

    -- ========================================================
    -- 05A: PROTECT PERMANENT PROFILE IDENTITIES
    -- ========================================================

    IF TG_OP = 'DELETE' THEN

        RAISE EXCEPTION

            'Material profile deletion requires a controlled lifecycle operation.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- 05B: REQUIRE TRANSACTION-SCOPED AUTHORIZATION
    -- ========================================================

    SELECT *

    INTO v_authorization

    FROM public.inventory_material_profile_authorizations a

    WHERE a.transaction_id = pg_current_xact_id()

      AND a.workspace_id = NEW.workspace_id

      AND a.profile_id = NEW.record_id;


    IF NOT FOUND THEN

        RAISE EXCEPTION

            'Unauthorized material profile write.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- 05C: VALIDATE AUTHORIZED PROFILE METADATA
    -- ========================================================

    IF NEW.name IS DISTINCT FROM
        v_authorization.profile_name

    OR NEW.template_key IS DISTINCT FROM
        v_authorization.template_key

    OR NEW.module_key IS DISTINCT FROM
        'inventory'

    OR NEW.record_type IS DISTINCT FROM
        'material_profile'

    THEN

        RAISE EXCEPTION

            'Material profile metadata does not match its authorization.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- 05D: CONTROL PROFILE CREATION
    -- ========================================================

    IF TG_OP = 'INSERT' THEN

        IF v_authorization.operation_kind NOT IN (

            'initialize',

            'create'

        )

        OR v_authorization.expected_version <> 0

        OR v_authorization.target_version <> 1

        THEN

            RAISE EXCEPTION

                'Invalid material profile creation authorization.'

                USING ERRCODE = '55000';

        END IF;


        IF NOT EXISTS (

            SELECT 1

            FROM public.opossum_records r

            WHERE r.workspace_id = NEW.workspace_id

              AND r.id = NEW.record_id

              AND r.module_key = 'inventory'

              AND r.record_type = 'material_profile'

              AND r.lifecycle_status = 'active'

              AND r.created_by =
                  v_authorization.actor_user_id

        ) THEN

            RAISE EXCEPTION

                'Material profile CORE record does not match its authorization.'

                USING ERRCODE = '55000';

        END IF;


        IF NEW.created_at IS DISTINCT FROM
            v_authorization.created_at

        OR NEW.updated_at IS DISTINCT FROM
            v_authorization.created_at

        THEN

            RAISE EXCEPTION

                'Invalid initial material profile timestamps.'

                USING ERRCODE = '55000';

        END IF;


        RETURN NEW;

    END IF;


    -- ========================================================
    -- 05E: CONTROL PROFILE METADATA UPDATES
    -- ========================================================

    IF TG_OP = 'UPDATE' THEN

        IF v_authorization.operation_kind <> 'publish' THEN

            RAISE EXCEPTION

                'Material profile updates require publication authorization.'

                USING ERRCODE = '55000';

        END IF;


        IF NEW.record_id IS DISTINCT FROM OLD.record_id

        OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id

        OR NEW.module_key IS DISTINCT FROM OLD.module_key

        OR NEW.record_type IS DISTINCT FROM OLD.record_type

        OR NEW.template_key IS DISTINCT FROM OLD.template_key

        OR NEW.created_at IS DISTINCT FROM OLD.created_at

        THEN

            RAISE EXCEPTION

                'Permanent material profile identity cannot be modified.'

                USING ERRCODE = '55000';

        END IF;


        IF NEW.updated_at IS DISTINCT FROM
            v_authorization.created_at

        OR NEW.updated_at < OLD.updated_at

        THEN

            RAISE EXCEPTION

                'Invalid material profile publication timestamp.'

                USING ERRCODE = '55000';

        END IF;


        RETURN NEW;

    END IF;


    RAISE EXCEPTION

        'Unsupported material profile write operation.'

        USING ERRCODE = '55000';

END;

$function$;


-- ============================================================
-- SECTION 05F
-- CONTROL MATERIAL PROFILE VERSION INSERTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_material_profile_version_insert()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

DECLARE

    v_authorization
        public.inventory_material_profile_authorizations%ROWTYPE;

    v_current_version integer;

    v_expected_definition jsonb;

BEGIN

    -- Require an exact transaction authorization.

    SELECT *

    INTO v_authorization

    FROM public.inventory_material_profile_authorizations a

    WHERE a.transaction_id = pg_current_xact_id()

      AND a.workspace_id = NEW.workspace_id

      AND a.profile_id = NEW.profile_id

      AND a.target_version = NEW.version_number;


    IF NOT FOUND THEN

        RAISE EXCEPTION

            'Unauthorized material profile version insertion.'

            USING ERRCODE = '55000';

    END IF;


    -- Verify the normalized profile definition.

    v_expected_definition := jsonb_build_object(

        'name',
        NEW.profile_name_snapshot,

        'categoryId',
        NEW.category_id,

        'outputUnitId',
        NEW.output_unit_id,

        'description',
        NEW.description,

        'fieldDefinitions',
        NEW.field_definitions,

        'formula',
        NEW.formula,

        'calculationMode',

        CASE

            WHEN NEW.formula = ''
                THEN 'manual'

            ELSE 'calculated'

        END

    );


    IF v_expected_definition IS DISTINCT FROM
        v_authorization.profile_definition

    THEN

        RAISE EXCEPTION

            'Material profile version definition does not match its authorization.'

            USING ERRCODE = '55000';

    END IF;


    -- Verify the current stable profile identity.

    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_material_profiles p

        JOIN public.opossum_records r

          ON r.workspace_id = p.workspace_id

         AND r.id = p.record_id

         AND r.module_key = 'inventory'

         AND r.record_type = 'material_profile'

        WHERE p.workspace_id = NEW.workspace_id

          AND p.record_id = NEW.profile_id

          AND p.name = NEW.profile_name_snapshot

          AND p.template_key IS NOT DISTINCT FROM
              v_authorization.template_key

          AND r.lifecycle_status = 'active'

    ) THEN

        RAISE EXCEPTION

            'Active material profile identity does not match its authorized version.'

            USING ERRCODE = '55000';

    END IF;


    -- Enforce sequential version publication.

    SELECT coalesce(max(version_number), 0)

    INTO v_current_version

    FROM public.inventory_material_profile_versions

    WHERE workspace_id = NEW.workspace_id

      AND profile_id = NEW.profile_id;


    IF v_current_version IS DISTINCT FROM
        v_authorization.expected_version

    OR NEW.version_number::bigint <>
        v_current_version::bigint + 1

    THEN

        RAISE EXCEPTION

            'Invalid material profile version progression.'

            USING ERRCODE = '55000';

    END IF;


    -- Verify publication timestamp.

    IF NEW.created_at IS DISTINCT FROM
        v_authorization.created_at

    THEN

        RAISE EXCEPTION

            'Invalid material profile version timestamp.'

            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;

$function$;


-- ============================================================
-- SECTION 05G
-- CONTROL IMMUTABLE PUBLICATION HISTORY INSERTION
-- ============================================================

CREATE FUNCTION public.guard_inventory_profile_publication_insert()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

DECLARE

    v_authorization
        public.inventory_material_profile_authorizations%ROWTYPE;

    v_expected_result jsonb;

BEGIN

    SELECT *

    INTO v_authorization

    FROM public.inventory_material_profile_authorizations a

    WHERE a.transaction_id = pg_current_xact_id()

      AND a.workspace_id = NEW.workspace_id

      AND a.authorization_id = NEW.id

      AND a.profile_id = NEW.profile_id

      AND a.request_id = NEW.request_id

      AND a.actor_user_id = NEW.actor_user_id

      AND a.target_version = NEW.version_number

      AND a.expected_version = NEW.expected_version

      AND a.operation_kind = NEW.publication_kind;


    IF NOT FOUND THEN

        RAISE EXCEPTION

            'Unauthorized material profile publication history insertion.'

            USING ERRCODE = '55000';

    END IF;


    IF NEW.created_at IS DISTINCT FROM
        v_authorization.created_at

    THEN

        RAISE EXCEPTION

            'Material profile publication timestamp mismatch.'

            USING ERRCODE = '55000';

    END IF;


    -- Verify the permanent version exists.

    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_material_profile_versions v

        WHERE v.workspace_id = NEW.workspace_id

          AND v.profile_id = NEW.profile_id

          AND v.version_number = NEW.version_number

          AND v.created_at = NEW.created_at

    ) THEN

        RAISE EXCEPTION

            'Material profile publication version relationship is invalid.'

            USING ERRCODE = '55000';

    END IF;


    -- Verify the complete stored publication result.

    v_expected_result := jsonb_build_object(

        'publicationId',
        NEW.id,

        'requestId',
        NEW.request_id,

        'workspaceId',
        NEW.workspace_id,

        'profileId',
        NEW.profile_id,

        'versionNumber',
        NEW.version_number,

        'expectedVersion',
        NEW.expected_version,

        'publicationKind',
        NEW.publication_kind,

        'definition',
        v_authorization.profile_definition,

        'templateKey',
        v_authorization.template_key,

        'createdAt',
        NEW.created_at,

        'replayed',
        false

    );


    IF NEW.publication_result IS DISTINCT FROM
        v_expected_result

    THEN

        RAISE EXCEPTION

            'Material profile publication result does not match its authorization.'

            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;

$function$;


-- ============================================================
-- SECTION 05H
-- ENFORCE TRANSACTION AUTHORIZATION CLEANUP
-- ============================================================

CREATE FUNCTION public.validate_inventory_profile_authorization_cleanup()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

BEGIN

    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profile_authorizations a

        WHERE a.transaction_id = NEW.transaction_id

          AND a.workspace_id = NEW.workspace_id

          AND a.authorization_id = NEW.authorization_id

    ) THEN

        RAISE EXCEPTION

            'Material profile transaction authorization was not cleaned up.'

            USING ERRCODE = '55000';

    END IF;


    -- Every completed authorization must leave its
    -- corresponding immutable version behind.

    IF NOT EXISTS (

        SELECT 1

        FROM public.inventory_material_profile_versions v

        WHERE v.workspace_id = NEW.workspace_id

          AND v.profile_id = NEW.profile_id

          AND v.version_number = NEW.target_version

          AND v.created_at = NEW.created_at

    ) THEN

        RAISE EXCEPTION

            'Material profile authorization completed without its required version.'

            USING ERRCODE = '55000';

    END IF;


    -- Custom creation and publication must also
    -- leave permanent publication history.

    IF NEW.operation_kind IN ('create', 'publish') THEN

        IF NOT EXISTS (

            SELECT 1

            FROM public.inventory_material_profile_publications p

            WHERE p.workspace_id = NEW.workspace_id

              AND p.id = NEW.authorization_id

              AND p.profile_id = NEW.profile_id

              AND p.request_id = NEW.request_id

              AND p.actor_user_id = NEW.actor_user_id

              AND p.version_number = NEW.target_version

              AND p.created_at = NEW.created_at

        ) THEN

            RAISE EXCEPTION

                'Material profile authorization completed without publication history.'

                USING ERRCODE = '55000';

        END IF;

    END IF;


    RETURN NULL;

END;

$function$;


-- ============================================================
-- SECTION 05I
-- INSTALL CONTROLLED WRITE TRIGGERS
-- ============================================================

CREATE TRIGGER inventory_material_profiles_controlled_write

BEFORE INSERT OR UPDATE OR DELETE

ON public.inventory_material_profiles

FOR EACH ROW

EXECUTE FUNCTION public.guard_inventory_material_profile_write();


CREATE TRIGGER inventory_material_profiles_no_truncate

BEFORE TRUNCATE

ON public.inventory_material_profiles

FOR EACH STATEMENT

EXECUTE FUNCTION public.reject_inventory_history_mutation();


CREATE TRIGGER inventory_profile_versions_controlled_insert

BEFORE INSERT

ON public.inventory_material_profile_versions

FOR EACH ROW

EXECUTE FUNCTION public.guard_inventory_material_profile_version_insert();


CREATE TRIGGER inventory_profile_publications_controlled_insert

BEFORE INSERT

ON public.inventory_material_profile_publications

FOR EACH ROW

EXECUTE FUNCTION public.guard_inventory_profile_publication_insert();


CREATE CONSTRAINT TRIGGER inventory_profile_authorization_cleanup

AFTER INSERT

ON public.inventory_material_profile_authorizations

DEFERRABLE INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION public.validate_inventory_profile_authorization_cleanup();


-- ============================================================
-- SECTION 05J
-- RESTRICT PUBLIC FUNCTION EXECUTION
-- ============================================================

REVOKE ALL ON FUNCTION

    public.guard_inventory_material_profile_write()

FROM PUBLIC;


REVOKE ALL ON FUNCTION

    public.guard_inventory_material_profile_version_insert()

FROM PUBLIC;


REVOKE ALL ON FUNCTION

    public.guard_inventory_profile_publication_insert()

FROM PUBLIC;


REVOKE ALL ON FUNCTION

    public.validate_inventory_profile_authorization_cleanup()

FROM PUBLIC;


-- ============================================================
-- END OF SECTION 05
-- ============================================================
-- ============================================================
-- SECTION 06
-- ATOMIC MATERIAL PROFILE PUBLICATION ENGINE
-- ============================================================

CREATE FUNCTION public.execute_inventory_profile_publication (

    p_workspace_id uuid,

    p_actor_user_id uuid,

    p_session_id uuid,

    p_request_id uuid,

    p_profile_id uuid,

    p_expected_version integer,

    p_payload jsonb

)

RETURNS jsonb

LANGUAGE plpgsql

VOLATILE

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

DECLARE

    v_session_expires timestamptz;

    v_publication_id uuid := gen_random_uuid();

    v_profile_id uuid;

    v_operation_kind text;

    v_current_version integer;

    v_target_version integer;

    v_category_id uuid;

    v_output_unit_id uuid;

    v_template_key text;

    v_definition jsonb;

    v_previous_definition jsonb;

    v_publication_result jsonb;

    v_existing
        public.inventory_material_profile_publications%ROWTYPE;

    v_profile
        public.inventory_material_profiles%ROWTYPE;

    v_previous_version
        public.inventory_material_profile_versions%ROWTYPE;

    v_created_at timestamptz;

    v_rows integer;


BEGIN

    -- ========================================================
    -- 06A: AUTHENTICATE AND AUTHORIZE
    -- ========================================================

    v_session_expires :=

        public.authorize_inventory_profile_management(

            p_workspace_id,

            p_actor_user_id,

            p_session_id

        );


    -- ========================================================
    -- 06B: VALIDATE REQUEST IDENTITY
    -- ========================================================

    IF p_request_id IS NULL THEN

        RAISE EXCEPTION

            'Material profile publication request ID is required.'

            USING ERRCODE = '22023';

    END IF;


    IF p_expected_version IS NULL

       OR p_expected_version < 0

    THEN

        RAISE EXCEPTION

            'Invalid expected material profile version.'

            USING ERRCODE = '22023';

    END IF;


    IF p_profile_id IS NULL THEN

        v_operation_kind := 'create';

        IF p_expected_version <> 0 THEN

            RAISE EXCEPTION

                'New material profiles must begin at Version 1.'

                USING ERRCODE = '22023';

        END IF;

    ELSE

        v_operation_kind := 'publish';

        IF p_expected_version < 1 THEN

            RAISE EXCEPTION

                'Material profile publication requires an expected version.'

                USING ERRCODE = '22023';

        END IF;

    END IF;


    -- ========================================================
    -- 06C: VALIDATE PUBLICATION PAYLOAD
    -- ========================================================

    IF p_payload IS NULL

       OR jsonb_typeof(p_payload)
          IS DISTINCT FROM 'object'

    THEN

        RAISE EXCEPTION

            'Material profile publication payload must be a JSON object.'

            USING ERRCODE = '22023';

    END IF;


    IF pg_column_size(p_payload) > 65536 THEN

        RAISE EXCEPTION

            'Material profile publication payload exceeds supported size.'

            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 06D: SERIALIZE IDENTICAL PUBLICATION REQUESTS
    -- ========================================================

    PERFORM pg_advisory_xact_lock(

        hashtextextended(

            'opossum.inventory.profile.publication:'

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
    -- 06E: IDEMPOTENT PUBLICATION REPLAY
    -- ========================================================

    SELECT *

    INTO v_existing

    FROM public.inventory_material_profile_publications

    WHERE workspace_id = p_workspace_id

      AND request_id = p_request_id;


    IF FOUND THEN

        IF v_existing.publication_kind
            IS DISTINCT FROM v_operation_kind

        OR v_existing.expected_version
            IS DISTINCT FROM p_expected_version

        OR v_existing.publication_payload
            IS DISTINCT FROM p_payload

        OR (

            v_operation_kind = 'publish'

            AND v_existing.profile_id
                IS DISTINCT FROM p_profile_id

        )

        THEN

            RAISE EXCEPTION

                'Material profile request ID has already been used for a different publication.'

                USING ERRCODE = '23505';

        END IF;


        IF v_existing.actor_user_id
            IS DISTINCT FROM p_actor_user_id

        THEN

            RAISE EXCEPTION

                'Material profile publication replay permission denied.'

                USING ERRCODE = '42501';

        END IF;


        IF v_session_expires <= clock_timestamp() THEN

            RAISE EXCEPTION

                'Authentication required.'

                USING ERRCODE = '28000';

        END IF;


        RETURN v_existing.publication_result

            || jsonb_build_object(

                'replayed',

                true

            );

    END IF;


    -- ========================================================
    -- 06F: VALIDATE SUPPORTED PAYLOAD PROPERTIES
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM jsonb_object_keys(p_payload) AS x(key)

        WHERE x.key NOT IN (

            'name',

            'categoryId',

            'outputUnitId',

            'description',

            'fieldDefinitions',

            'formula'

        )

    ) THEN

        RAISE EXCEPTION

            'Material profile payload contains unsupported properties.'

            USING ERRCODE = '22023';

    END IF;


    IF jsonb_typeof(p_payload -> 'name')

        IS DISTINCT FROM 'string'

    OR jsonb_typeof(p_payload -> 'categoryId')

        IS DISTINCT FROM 'string'

    OR jsonb_typeof(p_payload -> 'outputUnitId')

        IS DISTINCT FROM 'string'

    OR jsonb_typeof(p_payload -> 'fieldDefinitions')

        IS DISTINCT FROM 'array'

    THEN

        RAISE EXCEPTION

            'Invalid required material profile payload properties.'

            USING ERRCODE = '22023';

    END IF;


    IF p_payload ? 'description'

       AND jsonb_typeof(p_payload -> 'description')

           NOT IN ('string', 'null')

    THEN

        RAISE EXCEPTION

            'Material profile description must be a string.'

            USING ERRCODE = '22023';

    END IF;


    IF p_payload ? 'formula'

       AND jsonb_typeof(p_payload -> 'formula')

           NOT IN ('string', 'null')

    THEN

        RAISE EXCEPTION

            'Material profile formula must be a string.'

            USING ERRCODE = '22023';

    END IF;


    -- ========================================================
    -- 06G: RESOLVE CATEGORY AND OUTPUT UNIT IDENTITIES
    -- ========================================================

    BEGIN

        v_category_id :=

            (p_payload ->> 'categoryId')::uuid;

        v_output_unit_id :=

            (p_payload ->> 'outputUnitId')::uuid;

    EXCEPTION

        WHEN invalid_text_representation THEN

            RAISE EXCEPTION

                'Invalid material profile category or output unit identity.'

                USING ERRCODE = '22023';

    END;


    -- ========================================================
    -- 06H: VALIDATE AND NORMALIZE PROFILE DEFINITION
    -- ========================================================

    v_definition :=

        public.validate_inventory_profile_definition(

            p_payload ->> 'name',

            v_category_id,

            v_output_unit_id,

            p_payload ->> 'description',

            p_payload -> 'fieldDefinitions',

            p_payload ->> 'formula'

        );


    -- ========================================================
    -- 06I: RESOLVE PROFILE IDENTITY AND VERSION
    -- ========================================================

    IF v_operation_kind = 'create' THEN

        v_profile_id := gen_random_uuid();

        v_current_version := 0;

        v_target_version := 1;

        v_template_key := NULL;

        v_previous_definition := NULL;


    ELSE

        -- Lock the stable profile and central lifecycle record.

        SELECT p.*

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

        FOR UPDATE OF p, r;


        IF NOT FOUND THEN

            RAISE EXCEPTION

                'Active material profile not found.'

                USING ERRCODE = '22023';

        END IF;


        v_profile_id := v_profile.record_id;

        v_template_key := v_profile.template_key;


        -- Load the latest immutable version after acquiring
        -- the profile write lock.

        SELECT *

        INTO v_previous_version

        FROM public.inventory_material_profile_versions

        WHERE workspace_id = p_workspace_id

          AND profile_id = v_profile_id

        ORDER BY version_number DESC

        LIMIT 1;


        IF NOT FOUND THEN

            RAISE EXCEPTION

                'Material profile has no published version.'

                USING ERRCODE = '55000';

        END IF;


        v_current_version :=

            v_previous_version.version_number;


        -- Optimistic version conflict protection.

        IF v_current_version
            IS DISTINCT FROM p_expected_version

        THEN

            RAISE EXCEPTION

                'Material profile version conflict. Expected %, current %.',

                p_expected_version,

                v_current_version

                USING ERRCODE = '40001';

        END IF;


        IF v_current_version >= 2147483647 THEN

            RAISE EXCEPTION

                'Material profile version limit exceeded.'

                USING ERRCODE = '22003';

        END IF;


        v_target_version :=

            v_current_version + 1;


        v_previous_definition := jsonb_build_object(

            'name',

            v_previous_version.profile_name_snapshot,

            'categoryId',

            v_previous_version.category_id,

            'outputUnitId',

            v_previous_version.output_unit_id,

            'description',

            v_previous_version.description,

            'fieldDefinitions',

            v_previous_version.field_definitions,

            'formula',

            v_previous_version.formula,

            'calculationMode',

            CASE

                WHEN v_previous_version.formula = ''

                    THEN 'manual'

                ELSE 'calculated'

            END

        );

    END IF;


    -- ========================================================
    -- 06J: VALIDATE ACTIVE WORKSPACE DEPENDENCIES
    -- ========================================================

    PERFORM public.validate_inventory_profile_dependencies(

        p_workspace_id,

        v_category_id,

        v_output_unit_id

    );


    IF v_session_expires <= clock_timestamp() THEN

        RAISE EXCEPTION

            'Authentication required.'

            USING ERRCODE = '28000';

    END IF;


    -- ========================================================
    -- 06K: ESTABLISH TRANSACTION AUTHORIZATION
    -- ========================================================

    v_created_at := clock_timestamp();


    INSERT INTO public.inventory_material_profile_authorizations (

        transaction_id,

        workspace_id,

        authorization_id,

        profile_id,

        actor_user_id,

        operation_kind,

        expected_version,

        target_version,

        request_id,

        profile_name,

        template_key,

        profile_definition,

        created_at

    )

    VALUES (

        pg_current_xact_id(),

        p_workspace_id,

        v_publication_id,

        v_profile_id,

        p_actor_user_id,

        v_operation_kind,

        v_current_version,

        v_target_version,

        p_request_id,

        v_definition ->> 'name',

        v_template_key,

        v_definition,

        v_created_at

    );


    -- ========================================================
    -- 06L: CREATE OR UPDATE STABLE PROFILE
    -- ========================================================

    IF v_operation_kind = 'create' THEN

        INSERT INTO public.opossum_records (

            id,

            workspace_id,

            module_key,

            record_type,

            created_by,

            created_at,

            updated_at

        )

        VALUES (

            v_profile_id,

            p_workspace_id,

            'inventory',

            'material_profile',

            p_actor_user_id,

            v_created_at,

            v_created_at

        );


        INSERT INTO public.inventory_material_profiles (

            record_id,

            workspace_id,

            name,

            template_key,

            created_at,

            updated_at

        )

        VALUES (

            v_profile_id,

            p_workspace_id,

            v_definition ->> 'name',

            NULL,

            v_created_at,

            v_created_at

        );


    ELSE

        UPDATE public.inventory_material_profiles

        SET

            name = v_definition ->> 'name',

            updated_at = v_created_at

        WHERE workspace_id = p_workspace_id

          AND record_id = v_profile_id;


        GET DIAGNOSTICS v_rows = ROW_COUNT;


        IF v_rows <> 1 THEN

            RAISE EXCEPTION

                'Material profile update failed.'

                USING ERRCODE = '55000';

        END IF;


        UPDATE public.opossum_records

        SET updated_at = v_created_at

        WHERE workspace_id = p_workspace_id

          AND id = v_profile_id

          AND module_key = 'inventory'

          AND record_type = 'material_profile'

          AND lifecycle_status = 'active';


        GET DIAGNOSTICS v_rows = ROW_COUNT;


        IF v_rows <> 1 THEN

            RAISE EXCEPTION

                'Material profile CORE record update failed.'

                USING ERRCODE = '55000';

        END IF;

    END IF;


    -- ========================================================
    -- 06M: INSERT IMMUTABLE PROFILE VERSION
    -- ========================================================

    INSERT INTO public.inventory_material_profile_versions (

        workspace_id,

        profile_id,

        version_number,

        profile_name_snapshot,

        category_id,

        output_unit_id,

        description,

        field_definitions,

        formula,

        created_at

    )

    VALUES (

        p_workspace_id,

        v_profile_id,

        v_target_version,

        v_definition ->> 'name',

        v_category_id,

        v_output_unit_id,

        v_definition ->> 'description',

        v_definition -> 'fieldDefinitions',

        v_definition ->> 'formula',

        v_created_at

    );


    -- ========================================================
    -- 06N: CONSTRUCT IMMUTABLE PUBLICATION RESULT
    -- ========================================================

    v_publication_result := jsonb_build_object(

        'publicationId',

        v_publication_id,

        'requestId',

        p_request_id,

        'workspaceId',

        p_workspace_id,

        'profileId',

        v_profile_id,

        'versionNumber',

        v_target_version,

        'expectedVersion',

        v_current_version,

        'publicationKind',

        v_operation_kind,

        'definition',

        v_definition,

        'templateKey',

        v_template_key,

        'createdAt',

        v_created_at,

        'replayed',

        false

    );


    -- ========================================================
    -- 06O: RECORD IMMUTABLE PUBLICATION HISTORY
    -- ========================================================

    INSERT INTO public.inventory_material_profile_publications (

        id,

        workspace_id,

        request_id,

        profile_id,

        version_number,

        actor_user_id,

        publication_kind,

        expected_version,

        publication_payload,

        publication_result,

        created_at

    )

    VALUES (

        v_publication_id,

        p_workspace_id,

        p_request_id,

        v_profile_id,

        v_target_version,

        p_actor_user_id,

        v_operation_kind,

        v_current_version,

        p_payload,

        v_publication_result,

        v_created_at

    );


    -- ========================================================
    -- 06P: CREATE PERMANENT AUDIT RECORD
    -- ========================================================

    INSERT INTO public.opossum_audit_log (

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

        p_workspace_id,

        p_actor_user_id,

        v_profile_id,

        'inventory',

        CASE

            WHEN v_operation_kind = 'create'

                THEN 'inventory.material_profile.created'

            ELSE

                'inventory.material_profile.version_published'

        END,

        CASE

            WHEN v_operation_kind = 'create'

                THEN NULL

            ELSE jsonb_build_object(

                'profileId',

                v_profile_id,

                'versionNumber',

                v_current_version,

                'definition',

                v_previous_definition

            )

        END,

        v_publication_result,

        v_created_at

    );


    -- ========================================================
    -- 06Q: REMOVE TRANSACTION AUTHORIZATION
    -- ========================================================

    DELETE FROM public.inventory_material_profile_authorizations

    WHERE transaction_id = pg_current_xact_id()

      AND workspace_id = p_workspace_id

      AND authorization_id = v_publication_id

      AND profile_id = v_profile_id

      AND actor_user_id = p_actor_user_id;


    GET DIAGNOSTICS v_rows = ROW_COUNT;


    IF v_rows <> 1 THEN

        RAISE EXCEPTION

            'Material profile authorization cleanup failed.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- 06R: FINAL AUTHENTICATION CHECK
    -- ========================================================

    IF v_session_expires <= clock_timestamp() THEN

        RAISE EXCEPTION

            'Authentication required.'

            USING ERRCODE = '28000';

    END IF;


    RETURN v_publication_result;


END;

$function$;


-- ============================================================
-- SECTION 06S
-- PUBLIC ENTRY POINT: CREATE CUSTOM MATERIAL PROFILE
-- ============================================================

CREATE FUNCTION public.create_inventory_material_profile (

    p_workspace_id uuid,

    p_actor_user_id uuid,

    p_session_id uuid,

    p_request_id uuid,

    p_payload jsonb

)

RETURNS jsonb

LANGUAGE sql

VOLATILE

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

    SELECT public.execute_inventory_profile_publication(

        p_workspace_id,

        p_actor_user_id,

        p_session_id,

        p_request_id,

        NULL::uuid,

        0,

        p_payload

    );

$function$;


-- ============================================================
-- SECTION 06T
-- PUBLIC ENTRY POINT: PUBLISH NEW PROFILE VERSION
-- ============================================================

CREATE FUNCTION public.publish_inventory_material_profile_version (

    p_workspace_id uuid,

    p_actor_user_id uuid,

    p_session_id uuid,

    p_request_id uuid,

    p_profile_id uuid,

    p_expected_version integer,

    p_payload jsonb

)

RETURNS jsonb

LANGUAGE plpgsql

VOLATILE

SECURITY INVOKER

SET search_path TO pg_catalog

AS $function$

BEGIN

    IF p_profile_id IS NULL

       OR p_expected_version IS NULL

       OR p_expected_version < 1

    THEN

        RAISE EXCEPTION

            'Profile identity and expected version are required for publication.'

            USING ERRCODE = '22023';

    END IF;


    RETURN public.execute_inventory_profile_publication(

        p_workspace_id,

        p_actor_user_id,

        p_session_id,

        p_request_id,

        p_profile_id,

        p_expected_version,

        p_payload

    );


END;

$function$;


-- ============================================================
-- SECTION 06U
-- RESTRICT PUBLIC FUNCTION EXECUTION
-- ============================================================

REVOKE ALL ON FUNCTION

    public.execute_inventory_profile_publication(

        uuid,

        uuid,

        uuid,

        uuid,

        uuid,

        integer,

        jsonb

    )

FROM PUBLIC;


REVOKE ALL ON FUNCTION

    public.create_inventory_material_profile(

        uuid,

        uuid,

        uuid,

        uuid,

        jsonb

    )

FROM PUBLIC;


REVOKE ALL ON FUNCTION

    public.publish_inventory_material_profile_version(

        uuid,

        uuid,

        uuid,

        uuid,

        uuid,

        integer,

        jsonb

    )

FROM PUBLIC;


-- ============================================================
-- END OF SECTION 06
-- ============================================================
-- ============================================================
-- SECTION 07
-- DEFAULT WORKSPACE INITIALIZATION COMPATIBILITY
-- ============================================================

DO $migration$

DECLARE

    v_function_definition text;

    v_original_definition text;

    v_anchor text;

    v_replacement text;

    v_match_count integer;


BEGIN

    -- ========================================================
    -- 07A: LOAD EXISTING INITIALIZATION FUNCTION
    -- ========================================================

    v_function_definition := pg_get_functiondef(

        'public.initialize_inventory_workspace(uuid,uuid,uuid)'::regprocedure

    );


    IF v_function_definition IS NULL THEN

        RAISE EXCEPTION

            'Existing Inventory initialization function not found.'

            USING ERRCODE = '55000';

    END IF;


    -- Normalize Windows and Unix line endings.

    v_function_definition := replace(

        v_function_definition,

        chr(13),

        ''

    );


    v_original_definition := v_function_definition;


    -- ========================================================
    -- 07B: ADD PROFILE AUTHORIZATION VARIABLES
    -- ========================================================

    v_anchor := '    v_template record;';


    v_replacement := $replacement$
    v_template record;

    v_profile_authorization_id uuid;

    v_profile_definition jsonb;

    v_profile_created_at timestamptz;

    v_profile_cleanup_rows integer;
$replacement$;


        SELECT count(*)

    INTO v_match_count

    FROM regexp_matches(

        v_function_definition,

        v_anchor,

        'g'

    );


    IF v_match_count <> 1 THEN

        RAISE EXCEPTION

            'Initialization declaration patch expected one match, found %.',

            v_match_count

            USING ERRCODE = '55000';

    END IF;


        v_function_definition := regexp_replace(

        v_function_definition,

        v_anchor,

        v_replacement

    );


    -- ========================================================
    -- 07C: AUTHORIZE DEFAULT MATERIAL PROFILE CREATION
    -- ========================================================

    v_anchor := $anchor$        v_profile_id := gen_random_uuid\(\);$anchor$;


    v_replacement := $replacement$
        v_profile_id := gen_random_uuid();

        v_profile_authorization_id := gen_random_uuid();

        v_profile_created_at := clock_timestamp();


        -- Validate the default material profile definition
        -- using the same rules as custom publications.

        v_profile_definition :=

            public.validate_inventory_profile_definition(

                v_template.profile_name,

                v_category_id,

                v_unit_id,

                v_template.profile_description,

                v_template.field_definitions,

                v_template.formula

            );


        -- Create an exact transaction-scoped authorization
        -- for this default material profile.

        INSERT INTO public.inventory_material_profile_authorizations (

            transaction_id,

            workspace_id,

            authorization_id,

            profile_id,

            actor_user_id,

            operation_kind,

            expected_version,

            target_version,

            request_id,

            profile_name,

            template_key,

            profile_definition,

            created_at

        )

        VALUES (

            pg_current_xact_id(),

            p_workspace_id,

            v_profile_authorization_id,

            v_profile_id,

            p_actor_user_id,

            'initialize',

            0,

            1,

            NULL,

            v_profile_definition ->> 'name',

            v_template.template_key,

            v_profile_definition,

            v_profile_created_at

        );
$replacement$;


        SELECT count(*)

    INTO v_match_count

    FROM regexp_matches(

        v_function_definition,

        v_anchor,

        'g'

    );


    IF v_match_count <> 1 THEN

        RAISE EXCEPTION

            'Initialization authorization patch expected one match, found %.',

            v_match_count

            USING ERRCODE = '55000';

    END IF;


        v_function_definition := regexp_replace(

        v_function_definition,

        v_anchor,

        v_replacement

    );


    -- ========================================================
    -- 07D: REPLACE DEFAULT PROFILE INSERTION
    -- ========================================================

    v_anchor := $anchor$INSERT[[:space:]]+INTO[[:space:]]+public\.inventory_material_profiles[[:space:]]+\([[:space:]]+record_id,[[:space:]]+workspace_id,[[:space:]]+name,[[:space:]]+template_key[[:space:]]+\)[[:space:]]+VALUES[[:space:]]+\([[:space:]]+v_profile_id,[[:space:]]+p_workspace_id,[[:space:]]+v_template\.profile_name,[[:space:]]+v_template\.template_key[[:space:]]+\);$anchor$;


    v_replacement := $replacement$
        INSERT INTO public.inventory_material_profiles (

            record_id,

            workspace_id,

            name,

            template_key,

            created_at,

            updated_at

        )

        VALUES (

            v_profile_id,

            p_workspace_id,

            v_profile_definition ->> 'name',

            v_template.template_key,

            v_profile_created_at,

            v_profile_created_at

        );
$replacement$;


        SELECT count(*)

    INTO v_match_count

    FROM regexp_matches(

        v_function_definition,

        v_anchor,

        'g'

    );


    IF v_match_count <> 1 THEN

        RAISE EXCEPTION

            'Initialization profile insertion patch expected one match, found %.',

            v_match_count

            USING ERRCODE = '55000';

    END IF;


        v_function_definition := regexp_replace(

        v_function_definition,

        v_anchor,

        v_replacement

    );


    -- ========================================================
    -- 07E: REPLACE DEFAULT PROFILE VERSION INSERTION
    -- ========================================================

    v_anchor := $anchor$INSERT[[:space:]]+INTO[[:space:]]+public\.inventory_material_profile_versions[[:space:]]+\([[:space:]]+workspace_id,[[:space:]]+profile_id,[[:space:]]+version_number,[[:space:]]+profile_name_snapshot,[[:space:]]+category_id,[[:space:]]+output_unit_id,[[:space:]]+description,[[:space:]]+field_definitions,[[:space:]]+formula[[:space:]]+\)[[:space:]]+VALUES[[:space:]]+\([[:space:]]+p_workspace_id,[[:space:]]+v_profile_id,[[:space:]]+1,[[:space:]]+v_template\.profile_name,[[:space:]]+v_category_id,[[:space:]]+v_unit_id,[[:space:]]+v_template\.profile_description,[[:space:]]+v_template\.field_definitions,[[:space:]]+v_template\.formula[[:space:]]+\);$anchor$;


    v_replacement := $replacement$
        INSERT INTO public.inventory_material_profile_versions (

            workspace_id,

            profile_id,

            version_number,

            profile_name_snapshot,

            category_id,

            output_unit_id,

            description,

            field_definitions,

            formula,

            created_at

        )

        VALUES (

            p_workspace_id,

            v_profile_id,

            1,

            v_profile_definition ->> 'name',

            v_category_id,

            v_unit_id,

            v_profile_definition ->> 'description',

            v_profile_definition -> 'fieldDefinitions',

            v_profile_definition ->> 'formula',

            v_profile_created_at

        );


        -- Remove authorization only after both the
        -- permanent profile and its initial version exist.

        DELETE FROM public.inventory_material_profile_authorizations

        WHERE transaction_id = pg_current_xact_id()

          AND workspace_id = p_workspace_id

          AND authorization_id = v_profile_authorization_id

          AND profile_id = v_profile_id

          AND actor_user_id = p_actor_user_id;


        GET DIAGNOSTICS

            v_profile_cleanup_rows = ROW_COUNT;


        IF v_profile_cleanup_rows <> 1 THEN

            RAISE EXCEPTION

                'Default material profile authorization cleanup failed.'

                USING ERRCODE = '55000';

        END IF;
$replacement$;


        SELECT count(*)

    INTO v_match_count

    FROM regexp_matches(

        v_function_definition,

        v_anchor,

        'g'

    );


    IF v_match_count <> 1 THEN

        RAISE EXCEPTION

            'Initialization version insertion patch expected one match, found %.',

            v_match_count

            USING ERRCODE = '55000';

    END IF;


        v_function_definition := regexp_replace(

        v_function_definition,

        v_anchor,

        v_replacement

    );


    -- ========================================================
    -- 07F: VERIFY MODIFIED FUNCTION DEFINITION
    -- ========================================================

    IF v_function_definition IS NOT DISTINCT FROM

        v_original_definition

    THEN

        RAISE EXCEPTION

            'Inventory initialization function was not modified.'

            USING ERRCODE = '55000';

    END IF;


    IF strpos(

        v_function_definition,

        'public.validate_inventory_profile_definition'

    ) = 0

    OR strpos(

        v_function_definition,

        'INSERT INTO public.inventory_material_profile_authorizations'

    ) = 0

    OR strpos(

        v_function_definition,

        'DELETE FROM public.inventory_material_profile_authorizations'

    ) = 0

    THEN

        RAISE EXCEPTION

            'Inventory initialization compatibility verification failed.'

            USING ERRCODE = '55000';

    END IF;


    -- ========================================================
    -- 07G: INSTALL UPDATED INITIALIZATION FUNCTION
    -- ========================================================

    EXECUTE v_function_definition;


    RAISE NOTICE

        'Inventory initialization successfully integrated with controlled material profile authorization.';


END;

$migration$;


-- ============================================================
-- SECTION 07H
-- PRESERVE INITIALIZATION FUNCTION PRIVILEGES
-- ============================================================

REVOKE ALL ON FUNCTION

    public.initialize_inventory_workspace(

        uuid,

        uuid,

        uuid

    )

FROM PUBLIC;


-- ============================================================
-- END OF SECTION 07
-- ============================================================
-- ============================================================
-- SECTION 08
-- EMBEDDED ARCHITECTURAL INTEGRITY ASSERTIONS
-- ============================================================

DO $verification$

DECLARE

    v_count bigint;

    v_template record;

    v_definition jsonb;

    v_category_id uuid := gen_random_uuid();

    v_unit_id uuid := gen_random_uuid();

    v_valid_fields jsonb := '[
        {
            "key": "A",
            "label": "Width",
            "unit": "ft",
            "required": true
        },
        {
            "key": "B",
            "label": "Length",
            "unit": "ft",
            "required": true
        }
    ]'::jsonb;

    v_optional_fields jsonb := '[
        {
            "key": "A",
            "label": "Length",
            "unit": "ft",
            "required": true
        },
        {
            "key": "B",
            "label": "Thickness",
            "unit": "in",
            "required": false
        }
    ]'::jsonb;

    v_case record;

    v_rejected boolean;

    v_validated_templates integer := 0;

    v_rejected_definitions integer := 0;


BEGIN

    -- ========================================================
    -- 08A: VERIFY NEW ARCHITECTURE TABLES
    -- ========================================================

    IF to_regclass(

        'public.inventory_material_profile_authorizations'

    ) IS NULL

    OR to_regclass(

        'public.inventory_material_profile_publications'

    ) IS NULL

    THEN

        RAISE EXCEPTION

            'Migration 022 architecture tables are missing.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Material profile management tables installed.';


    -- ========================================================
    -- 08B: VERIFY REQUIRED DATABASE FUNCTIONS
    -- ========================================================

    IF to_regprocedure(

        'public.validate_inventory_profile_definition(text,uuid,uuid,text,jsonb,text)'

    ) IS NULL

    OR to_regprocedure(

        'public.authorize_inventory_profile_management(uuid,uuid,uuid)'

    ) IS NULL

    OR to_regprocedure(

        'public.validate_inventory_profile_dependencies(uuid,uuid,uuid)'

    ) IS NULL

    OR to_regprocedure(

        'public.execute_inventory_profile_publication(uuid,uuid,uuid,uuid,uuid,integer,jsonb)'

    ) IS NULL

    OR to_regprocedure(

        'public.create_inventory_material_profile(uuid,uuid,uuid,uuid,jsonb)'

    ) IS NULL

    OR to_regprocedure(

        'public.publish_inventory_material_profile_version(uuid,uuid,uuid,uuid,uuid,integer,jsonb)'

    ) IS NULL

    THEN

        RAISE EXCEPTION

            'Migration 022 operational functions are missing.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Material profile management functions installed.';


    -- ========================================================
    -- 08C: VERIFY REQUIRED CONTROLLED WRITE TRIGGERS
    -- ========================================================

    SELECT count(*)

    INTO v_count

    FROM (

        VALUES

            (
                'inventory_material_profiles',
                'inventory_material_profiles_controlled_write'
            ),

            (
                'inventory_material_profiles',
                'inventory_material_profiles_no_truncate'
            ),

            (
                'inventory_material_profile_versions',
                'inventory_profile_versions_controlled_insert'
            ),

            (
                'inventory_material_profile_versions',
                'inventory_profile_versions_immutable'
            ),

            (
                'inventory_material_profile_versions',
                'inventory_profile_versions_no_truncate'
            ),

            (
                'inventory_material_profile_publications',
                'inventory_profile_publications_controlled_insert'
            ),

            (
                'inventory_material_profile_publications',
                'inventory_profile_publications_immutable'
            ),

            (
                'inventory_material_profile_publications',
                'inventory_profile_publications_no_truncate'
            ),

            (
                'inventory_material_profile_authorizations',
                'inventory_profile_authorization_cleanup'
            )

    ) AS expected(table_name, trigger_name)

    JOIN pg_class c

      ON c.relname = expected.table_name

    JOIN pg_namespace n

      ON n.oid = c.relnamespace

     AND n.nspname = 'public'

    JOIN pg_trigger t

      ON t.tgrelid = c.oid

     AND t.tgname = expected.trigger_name

    WHERE NOT t.tgisinternal

      AND t.tgenabled IN ('O', 'A');


    IF v_count <> 9 THEN

        RAISE EXCEPTION

            'Material profile trigger verification failed: % of 9.',

            v_count

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: All nine required profile protection triggers verified.';


    -- ========================================================
    -- 08D: VERIFY DEFERRED AUTHORIZATION CLEANUP
    -- ========================================================

    IF NOT EXISTS (

        SELECT 1

        FROM pg_trigger t

        WHERE t.tgrelid =

            'public.inventory_material_profile_authorizations'::regclass

          AND t.tgname =

            'inventory_profile_authorization_cleanup'

          AND t.tgdeferrable

          AND t.tginitdeferred

    ) THEN

        RAISE EXCEPTION

            'Material profile cleanup trigger must be initially deferred.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Deferred profile authorization cleanup verified.';


    -- ========================================================
    -- 08E: VALIDATE ALL DEFAULT MATERIAL TEMPLATES
    -- ========================================================

    FOR v_template IN

        SELECT *

        FROM public.inventory_default_material_templates()

    LOOP

        v_definition :=

            public.validate_inventory_profile_definition(

                v_template.profile_name,

                v_category_id,

                v_unit_id,

                v_template.profile_description,

                v_template.field_definitions,

                v_template.formula

            );


        IF v_definition ->> 'name'

            IS DISTINCT FROM v_template.profile_name

        OR v_definition -> 'fieldDefinitions'

            IS DISTINCT FROM v_template.field_definitions

        OR v_definition ->> 'formula'

            IS DISTINCT FROM v_template.formula

        THEN

            RAISE EXCEPTION

                'Default material template normalization mismatch: %.',

                v_template.template_key

                USING ERRCODE = '55000';

        END IF;


        v_validated_templates :=

            v_validated_templates + 1;

    END LOOP;


    IF v_validated_templates <> 11 THEN

        RAISE EXCEPTION

            'Expected eleven default material templates, found %.',

            v_validated_templates

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: All eleven default material templates validated.';


    -- ========================================================
    -- 08F: VALIDATE MANUAL PROFILE DEFINITION
    -- ========================================================

    v_definition :=

        public.validate_inventory_profile_definition(

            '  Manual Test Profile  ',

            v_category_id,

            v_unit_id,

            NULL,

            '[]'::jsonb,

            NULL

        );


    IF v_definition ->> 'name'

        IS DISTINCT FROM 'Manual Test Profile'

    OR v_definition ->> 'calculationMode'

        IS DISTINCT FROM 'manual'

    OR v_definition ->> 'description'

        IS DISTINCT FROM ''

    OR v_definition ->> 'formula'

        IS DISTINCT FROM ''

    OR v_definition -> 'fieldDefinitions'

        IS DISTINCT FROM '[]'::jsonb

    THEN

        RAISE EXCEPTION

            'Manual material profile definition verification failed.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Manual profile validation and normalization verified.';


    -- ========================================================
    -- 08G: VALIDATE CALCULATED PROFILE DEFINITION
    -- ========================================================

    v_definition :=

        public.validate_inventory_profile_definition(

            'Calculated Test Profile',

            v_category_id,

            v_unit_id,

            'Calculated area',

            v_valid_fields,

            'A * B'

        );


    IF v_definition ->> 'calculationMode'

        IS DISTINCT FROM 'calculated'

    OR v_definition -> 'fieldDefinitions'

        IS DISTINCT FROM v_valid_fields

    OR v_definition ->> 'formula'

        IS DISTINCT FROM 'A * B'

    THEN

        RAISE EXCEPTION

            'Calculated material profile definition verification failed.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Calculated profile validation verified.';


    -- ========================================================
    -- 08H: VALIDATE OPTIONAL MATERIAL SPECIFICATIONS
    -- ========================================================

    v_definition :=

        public.validate_inventory_profile_definition(

            'Optional Specification Test',

            v_category_id,

            v_unit_id,

            '',

            v_optional_fields,

            'A'

        );


    IF v_definition -> 'fieldDefinitions'

        IS DISTINCT FROM v_optional_fields

    THEN

        RAISE EXCEPTION

            'Optional material specification verification failed.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Optional non-calculation measurement fields supported.';


    -- ========================================================
    -- 08I: REJECT INVALID PROFILE DEFINITIONS
    -- ========================================================

    FOR v_case IN

        SELECT *

        FROM (

            VALUES

                (
                    'Missing profile name',
                    NULL::text,
                    v_valid_fields,
                    'A * B',
                    '22023'
                ),

                (
                    'Empty profile name',
                    '',
                    v_valid_fields,
                    'A * B',
                    '22023'
                ),

                (
                    'Oversized profile name',
                    repeat('X', 81),
                    v_valid_fields,
                    'A * B',
                    '22023'
                ),

                (
                    'Null field definitions',
                    'Test',
                    NULL::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Non-array field definitions',
                    'Test',
                    '{}'::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Manual profile with formula',
                    'Test',
                    '[]'::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Calculated profile without formula',
                    'Test',
                    v_valid_fields,
                    '',
                    '22023'
                ),

                (
                    'Undeclared variable',
                    'Test',
                    v_valid_fields,
                    'A * C',
                    '22023'
                ),

                (
                    'Optional calculation variable',
                    'Test',
                    v_optional_fields,
                    'A * B',
                    '22023'
                ),

                (
                    'Unsupported formula character',
                    'Test',
                    v_valid_fields,
                    'A ^ B',
                    '22023'
                ),

                (
                    'Constant-only formula',
                    'Test',
                    v_valid_fields,
                    '10',
                    '22023'
                ),

                (
                    'Duplicate variable definitions',
                    'Test',
                    v_valid_fields || v_valid_fields,
                    'A * B',
                    '22023'
                ),

                (
                    'Invalid field key',
                    'Test',
                    '[
                        {
                            "key":"E",
                            "label":"Length",
                            "unit":"ft",
                            "required":true
                        }
                    ]'::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Missing field unit',
                    'Test',
                    '[
                        {
                            "key":"A",
                            "label":"Length",
                            "required":true
                        }
                    ]'::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Invalid required property type',
                    'Test',
                    '[
                        {
                            "key":"A",
                            "label":"Length",
                            "unit":"ft",
                            "required":"true"
                        }
                    ]'::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Unknown field property',
                    'Test',
                    '[
                        {
                            "key":"A",
                            "label":"Length",
                            "unit":"ft",
                            "required":true,
                            "unsupported":123
                        }
                    ]'::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Empty field label',
                    'Test',
                    '[
                        {
                            "key":"A",
                            "label":"",
                            "unit":"ft",
                            "required":true
                        }
                    ]'::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Empty field unit',
                    'Test',
                    '[
                        {
                            "key":"A",
                            "label":"Length",
                            "unit":"",
                            "required":true
                        }
                    ]'::jsonb,
                    'A',
                    '22023'
                ),

                (
                    'Oversized formula',
                    'Test',
                    v_valid_fields,
                    repeat('A+', 61) || 'A',
                    '22023'
                ),

                (
                    'Division by zero',
                    'Test',
                    v_valid_fields,
                    'A / (B-B)',
                    '22012'
                )

        ) AS invalid_cases(

            case_name,

            profile_name,

            field_definitions,

            formula,

            expected_sqlstate

        )

    LOOP

        v_rejected := false;


        BEGIN

            PERFORM

                public.validate_inventory_profile_definition(

                    v_case.profile_name,

                    v_category_id,

                    v_unit_id,

                    '',

                    v_case.field_definitions,

                    v_case.formula

                );


        EXCEPTION

            WHEN OTHERS THEN

                IF SQLSTATE IS DISTINCT FROM

                    v_case.expected_sqlstate

                THEN

                    RAISE EXCEPTION

                        'Invalid definition test failed: %. Expected SQLSTATE %, received %.',

                        v_case.case_name,

                        v_case.expected_sqlstate,

                        SQLSTATE

                        USING ERRCODE = '55000';

                END IF;


                v_rejected := true;

        END;


        IF NOT v_rejected THEN

            RAISE EXCEPTION

                'Invalid profile definition was accepted: %.',

                v_case.case_name

                USING ERRCODE = '55000';

        END IF;


        v_rejected_definitions :=

            v_rejected_definitions + 1;


    END LOOP;


    IF v_rejected_definitions <> 20 THEN

        RAISE EXCEPTION

            'Unexpected invalid definition test count: %.',

            v_rejected_definitions

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: All twenty invalid profile definitions rejected.';


    -- ========================================================
    -- 08I-1: EXPANDED MATHEMATICAL VERIFICATION
    -- ========================================================

    DECLARE

        v_math_case record;

        v_math_fields jsonb := '[
            {
                "key":"A",
                "label":"Dimension A",
                "unit":"in",
                "required":true
            },
            {
                "key":"B",
                "label":"Dimension B",
                "unit":"in",
                "required":true
            },
            {
                "key":"C",
                "label":"Dimension C",
                "unit":"in",
                "required":true
            }
        ]'::jsonb;

        v_math_result jsonb;

        v_math_sqlstate text;

        v_math_passed integer := 0;

    BEGIN

        FOR v_math_case IN

            SELECT *

            FROM (

                VALUES

                    ('A-B', NULL::text),

                    ('B-A', NULL::text),

                    ('A/3', NULL::text),

                    ('A/(B-C)', NULL::text),

                    ('A-A', '22023'),

                    ('A*0', '22023'),

                    ('-A', '22023'),

                    ('A/(B-B)', '22012')

            ) AS cases(

                formula,

                expected_sqlstate

            )

        LOOP

            v_math_sqlstate := NULL;

            v_math_result := NULL;

            BEGIN

                v_math_result :=

                    public.validate_inventory_profile_definition(

                        'Mathematical Verification Profile',

                        v_category_id,

                        v_unit_id,

                        '',

                        v_math_fields,

                        v_math_case.formula

                    );

            EXCEPTION

                WHEN OTHERS THEN

                    v_math_sqlstate := SQLSTATE;

            END;


            IF v_math_sqlstate IS DISTINCT FROM
                v_math_case.expected_sqlstate

            THEN

                RAISE EXCEPTION

                    'Mathematical test failed: %. Expected SQLSTATE %, received %.',

                    v_math_case.formula,

                    coalesce(
                        v_math_case.expected_sqlstate,
                        'SUCCESS'
                    ),

                    coalesce(
                        v_math_sqlstate,
                        'SUCCESS'
                    )

                    USING ERRCODE = '55000';

            END IF;


            IF v_math_case.expected_sqlstate IS NULL THEN

                IF v_math_result IS NULL

                OR (v_math_result ->> 'formula')

                    IS DISTINCT FROM v_math_case.formula

                OR (v_math_result ->> 'calculationMode')

                    IS DISTINCT FROM 'calculated'

                THEN

                    RAISE EXCEPTION

                        'Mathematical test returned an invalid definition: %.',

                        v_math_case.formula

                        USING ERRCODE = '55000';

                END IF;

            END IF;


            v_math_passed := v_math_passed + 1;


            RAISE NOTICE

                'PASS: Mathematical formula % - %',

                v_math_case.formula,

                CASE

                    WHEN v_math_sqlstate IS NULL

                        THEN 'accepted'

                    ELSE 'rejected correctly'

                END;

        END LOOP;


        IF v_math_passed <> 8 THEN

            RAISE EXCEPTION

                'Unexpected expanded mathematical test count: %.',

                v_math_passed

                USING ERRCODE = '55000';

        END IF;


        RAISE NOTICE

            'PASS: All eight expanded mathematical tests completed.';

    END;


    -- ========================================================

    -- 08J: VERIFY HISTORICAL PROFILE CONSISTENCY
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profiles p

        WHERE NOT EXISTS (

            SELECT 1

            FROM public.inventory_material_profile_versions v

            WHERE v.workspace_id = p.workspace_id

              AND v.profile_id = p.record_id

              AND v.version_number = 1

        )

    ) THEN

        RAISE EXCEPTION

            'Historical material profile initial version missing.'

            USING ERRCODE = '55000';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profile_versions

        GROUP BY workspace_id, profile_id

        HAVING count(*) <> max(version_number)

    ) THEN

        RAISE EXCEPTION

            'Historical material profile version gap detected.'

            USING ERRCODE = '55000';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profiles p

        JOIN LATERAL (

            SELECT v.profile_name_snapshot

            FROM public.inventory_material_profile_versions v

            WHERE v.workspace_id = p.workspace_id

              AND v.profile_id = p.record_id

            ORDER BY v.version_number DESC

            LIMIT 1

        ) latest ON true

        WHERE p.name IS DISTINCT FROM

            latest.profile_name_snapshot

    ) THEN

        RAISE EXCEPTION

            'Historical material profile name consistency failed.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Historical material profile consistency preserved.';


    -- ========================================================
    -- 08K: VERIFY NO FABRICATED PUBLICATION HISTORY
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM public.inventory_material_profile_publications

    ) THEN

        RAISE EXCEPTION

            'Unexpected preexisting material profile publication history.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: No fabricated historical publication records.';


    -- ========================================================
    -- 08L: VERIFY ALL AUTHORIZATION TABLES ARE EMPTY
    -- ========================================================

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

    THEN

        RAISE EXCEPTION

            'Residual Inventory authorization records detected.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: All five Inventory authorization tables are empty.';


    -- ========================================================
    -- 08M: VERIFY FUNCTION SECURITY CONFIGURATION
    -- ========================================================

    SELECT count(*)

    INTO v_count

    FROM pg_proc p

    JOIN pg_namespace n

      ON n.oid = p.pronamespace

    WHERE n.nspname = 'public'

      AND p.proname IN (

          'validate_inventory_profile_definition',

          'authorize_inventory_profile_management',

          'validate_inventory_profile_dependencies',

          'guard_inventory_material_profile_write',

          'guard_inventory_material_profile_version_insert',

          'guard_inventory_profile_publication_insert',

          'validate_inventory_profile_authorization_cleanup',

          'execute_inventory_profile_publication',

          'create_inventory_material_profile',

          'publish_inventory_material_profile_version'

      )

      AND NOT p.prosecdef

      AND p.proconfig @> ARRAY['search_path=pg_catalog']

      AND NOT EXISTS (

          SELECT 1

          FROM aclexplode(

              coalesce(

                  p.proacl,

                  acldefault('f', p.proowner)

              )

          ) AS acl

          WHERE acl.grantee = 0

            AND acl.privilege_type = 'EXECUTE'

      );


    IF v_count <> 10 THEN

        RAISE EXCEPTION

            'Material profile function security verification failed: % of 10.',

            v_count

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: All ten material profile function security configurations verified.';


    -- ========================================================
    -- 08N: VERIFY PUBLIC TABLE PRIVILEGES
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM pg_class c

        JOIN pg_namespace n

          ON n.oid = c.relnamespace

        CROSS JOIN LATERAL aclexplode(

            coalesce(

                c.relacl,

                acldefault('r', c.relowner)

            )

        ) AS acl

        WHERE n.nspname = 'public'

          AND c.relname IN (

              'inventory_material_profile_authorizations',

              'inventory_material_profile_publications'

          )

          AND acl.grantee = 0

    ) THEN

        RAISE EXCEPTION

            'Unexpected PUBLIC privileges on material profile management tables.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: Material profile management tables have no PUBLIC privileges.';


    -- ========================================================
    -- 08O: VERIFY ALL PUBLIC CONSTRAINTS ARE VALIDATED
    -- ========================================================

    IF EXISTS (

        SELECT 1

        FROM pg_constraint c

        JOIN pg_namespace n

          ON n.oid = c.connamespace

        WHERE n.nspname = 'public'

          AND NOT c.convalidated

    ) THEN

        RAISE EXCEPTION

            'Unvalidated public database constraints detected.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE

        'PASS: All public database constraints validated.';


    -- ========================================================
    -- 08P: FINAL EMBEDDED MIGRATION VERIFICATION
    -- ========================================================

    RAISE NOTICE

        '============================================================';

    RAISE NOTICE

        'PASS: MIGRATION 022 EMBEDDED ARCHITECTURAL VERIFICATION';

    RAISE NOTICE

        'Controlled material profile management architecture verified.';

    RAISE NOTICE

        'Default templates validated: %',

        v_validated_templates;

    RAISE NOTICE

        'Invalid definitions rejected: %',

        v_rejected_definitions;

    RAISE NOTICE

        '============================================================';


END;

$verification$;


-- ============================================================
-- END OF MIGRATION 022
-- CONTROLLED INVENTORY MATERIAL PROFILE MANAGEMENT
-- ============================================================