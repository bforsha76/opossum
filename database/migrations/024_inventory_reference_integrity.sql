-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- Migration 024
-- Inventory Reference Integrity
--
-- Corrective migration for permanent inventory reference
-- retirement and numeric-equivalent reference protection.
--
-- Dependencies:
-- Migration 020: Atomic Inventory Registration
-- Migration 023: Inventory Lifecycle Management
--
-- Principles:
--   1. Historical references are never reassigned.
--   2. Numeric-equivalent references represent one identity.
--   3. Reference allocation remains monotonic.
--   4. Retirement preserves the original reference string.
--   5. Existing inventory records remain unchanged.
--   6. Migration 023 remains unchanged.
-- ============================================================


-- ============================================================
-- SECTION 01: MIGRATION PREREQUISITES
-- ============================================================

DO $$
DECLARE
    v_count bigint;
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE version = '023'
    ) THEN

        RAISE EXCEPTION
            'Migration 023 must be installed before Migration 024.';

    END IF;

    IF to_regclass(
        'public.inventory_items'
    ) IS NULL

    OR to_regclass(
        'public.inventory_retired_references'
    ) IS NULL

    OR to_regclass(
        'public.inventory_reference_sequences'
    ) IS NULL

    OR to_regclass(
        'public.inventory_registration_authorizations'
    ) IS NULL

    THEN

        RAISE EXCEPTION
            'Required inventory reference architecture is missing.';

    END IF;

    SELECT count(*)
    INTO v_count
    FROM pg_trigger t
    WHERE t.tgrelid =
        'public.inventory_items'::regclass
      AND t.tgname IN (
          'inventory_items_retired_reference_guard',
          'inventory_items_retired_reference_final_guard',
          'inventory_items_retire_reference'
      )
      AND NOT t.tgisinternal
      AND t.tgenabled = 'O';

    IF v_count <> 3 THEN

        RAISE EXCEPTION
            'Migration 023 reference retirement triggers are missing or disabled.';

    END IF;

    RAISE NOTICE
        'PASS: Migration 024 prerequisites verified.';

END;
$$;


-- ============================================================
-- SECTION 02: STABILIZE REFERENCE DATA DURING MIGRATION
-- ============================================================

LOCK TABLE public.inventory_items
    IN ACCESS EXCLUSIVE MODE;

LOCK TABLE public.inventory_retired_references
    IN ACCESS EXCLUSIVE MODE;

LOCK TABLE public.inventory_reference_sequences
    IN ACCESS EXCLUSIVE MODE;


-- ============================================================
-- SECTION 03: HISTORICAL REFERENCE COMPATIBILITY
-- ============================================================

DO $$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM public.inventory_items
        WHERE reference_number::text
            !~ '^INV-[0-9]+$'
    ) THEN

        RAISE EXCEPTION
            'Existing inventory contains unsupported reference formats.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_retired_references
        WHERE reference_number
            !~ '^INV-[0-9]+$'
    ) THEN

        RAISE EXCEPTION
            'Retired references contain unsupported reference formats.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_retired_references
        GROUP BY
            workspace_id,
            substring(reference_number FROM 5)::numeric
        HAVING count(*) > 1
    ) THEN

        RAISE EXCEPTION
            'Duplicate numeric-equivalent retired references exist.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_items i
        JOIN public.inventory_retired_references r
          ON r.workspace_id = i.workspace_id
         AND substring(
                 r.reference_number FROM 5
             )::numeric
             =
             substring(
                 i.reference_number FROM 5
             )::numeric
    ) THEN

        RAISE EXCEPTION
            'Existing inventory references conflict with retired references.';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_items
        WHERE substring(
            reference_number FROM 5
        )::numeric > 9223372036854775807::numeric
    )

    OR EXISTS (
        SELECT 1
        FROM public.inventory_retired_references
        WHERE substring(
            reference_number FROM 5
        )::numeric > 9223372036854775807::numeric
    ) THEN

        RAISE EXCEPTION
            'Historical inventory reference exceeds allocator capacity.';

    END IF;

    RAISE NOTICE
        'PASS: Historical reference compatibility verified.';

END;
$$;


-- ============================================================
-- SECTION 04: RETIRED REFERENCE FORMAT CONSTRAINT
-- ============================================================

ALTER TABLE public.inventory_retired_references

    ADD CONSTRAINT
        inventory_retired_references_format_check

    CHECK (
        reference_number ~ '^INV-[0-9]+$'
    );


-- ============================================================
-- SECTION 05: NORMALIZED RETIRED REFERENCE UNIQUENESS
-- ============================================================

CREATE UNIQUE INDEX
    inventory_retired_references_numeric_unique

ON public.inventory_retired_references (
    workspace_id,
    (
        substring(reference_number FROM 5)::numeric
    )
);


-- ============================================================
-- SECTION 06: REFERENCE NORMALIZATION FUNCTION
-- ============================================================

CREATE FUNCTION public.normalize_inventory_reference(
    p_reference text
)

RETURNS numeric

LANGUAGE plpgsql

IMMUTABLE

STRICT

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
BEGIN

    IF p_reference !~ '^INV-[0-9]+$' THEN

        RAISE EXCEPTION
            'Invalid inventory reference format.'

            USING ERRCODE = '22023';

    END IF;

    RETURN substring(
        p_reference FROM 5
    )::numeric;

END;
$function$;

REVOKE ALL

ON FUNCTION public.normalize_inventory_reference(text)

FROM PUBLIC;


-- ============================================================
-- SECTION 07: CORRECT RETIRED REFERENCE REUSE GUARD
-- ============================================================

CREATE OR REPLACE FUNCTION
    public.guard_inventory_retired_reference_reuse()

RETURNS trigger

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
DECLARE

    v_normalized_reference numeric;

BEGIN

    IF current_setting('transaction_isolation')
        IS DISTINCT FROM 'read committed'
    THEN

        RAISE EXCEPTION
            'Inventory reference assignment requires READ COMMITTED isolation.'

            USING ERRCODE = '25000';

    END IF;

    v_normalized_reference :=
        public.normalize_inventory_reference(
            NEW.reference_number::text
        );

    IF EXISTS (
        SELECT 1

        FROM public.inventory_retired_references r

        WHERE r.workspace_id = NEW.workspace_id

          AND substring(
              r.reference_number FROM 5
          )::numeric = v_normalized_reference
    ) THEN

        RAISE EXCEPTION
            'Permanently retired inventory reference numbers cannot be reused.'

            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$function$;

REVOKE ALL

ON FUNCTION
    public.guard_inventory_retired_reference_reuse()

FROM PUBLIC;


-- ============================================================
-- SECTION 08: REFERENCE ALLOCATION INCLUDING RETIRED RECORDS
-- ============================================================

CREATE OR REPLACE FUNCTION
    public.generate_inventory_reference(
        p_workspace_id uuid,
        p_registration_id uuid
    )

RETURNS character varying

LANGUAGE plpgsql

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$
DECLARE

    v_number bigint;

    v_reference varchar(40);

    v_existing_max numeric;

    v_retired_max numeric;

    v_allocation_floor numeric;

    v_sequence_number bigint;

BEGIN

    IF p_workspace_id IS NULL

       OR p_registration_id IS NULL

    THEN

        RAISE EXCEPTION
            'Invalid Inventory reference allocation request.'

            USING ERRCODE = '22023';

    END IF;


    -- Preserve controlled registration authorization.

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


    -- Include all current inventory references.

    SELECT coalesce(
        max(
            substring(
                reference_number FROM 5
            )::numeric
        ),
        0
    )

    INTO v_existing_max

    FROM public.inventory_items

    WHERE workspace_id = p_workspace_id;


    -- Include permanently retired references.

    SELECT coalesce(
        max(
            substring(
                reference_number FROM 5
            )::numeric
        ),
        0
    )

    INTO v_retired_max

    FROM public.inventory_retired_references

    WHERE workspace_id = p_workspace_id;


    -- An existing sequence may already exceed both maxima.

    SELECT last_number

    INTO v_sequence_number

    FROM public.inventory_reference_sequences

    WHERE workspace_id = p_workspace_id;


    v_allocation_floor := greatest(
        v_existing_max,
        v_retired_max,
        coalesce(v_sequence_number, 0)::numeric
    );


    IF v_allocation_floor >=
        9223372036854775807::numeric
    THEN

        RAISE EXCEPTION
            'Inventory reference number capacity exhausted.'

            USING ERRCODE = '22003';

    END IF;


    -- Preserve atomic workspace-scoped sequence allocation.
    -- ON CONFLICT obtains the sequence row lock and evaluates
    -- against the latest committed sequence value.

    INSERT INTO public.inventory_reference_sequences (
        workspace_id,
        last_number
    )

    VALUES (
        p_workspace_id,
        v_allocation_floor::bigint + 1
    )

    ON CONFLICT (workspace_id)

    DO UPDATE

    SET last_number = (
        greatest(
            public.inventory_reference_sequences.last_number::numeric,
            v_allocation_floor
        ) + 1
    )::bigint,

    updated_at = clock_timestamp()

    RETURNING last_number

    INTO v_number;


    -- Preserve minimum six-digit formatting without
    -- truncating values greater than six digits.

    v_reference := 'INV-' ||

        lpad(
            v_number::text,
            greatest(
                6,
                length(v_number::text)
            ),
            '0'
        );


    -- Preserve registration authorization linkage.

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
$function$;

REVOKE ALL

ON FUNCTION public.generate_inventory_reference(uuid, uuid)

FROM PUBLIC;


-- ============================================================
-- SECTION 09: ARCHITECTURE VERIFICATION
-- ============================================================

DO $$
DECLARE

    v_count bigint;

BEGIN

    IF NOT EXISTS (
        SELECT 1

        FROM pg_constraint

        WHERE conrelid =
            'public.inventory_retired_references'::regclass

          AND conname =
            'inventory_retired_references_format_check'

          AND convalidated
    ) THEN

        RAISE EXCEPTION
            'Retired reference format constraint verification failed.';

    END IF;


    IF NOT EXISTS (
        SELECT 1

        FROM pg_index i

        JOIN pg_class c

          ON c.oid = i.indexrelid

        WHERE i.indrelid =
            'public.inventory_retired_references'::regclass

          AND c.relname =
            'inventory_retired_references_numeric_unique'

          AND i.indisunique

          AND i.indisvalid

          AND i.indisready
    ) THEN

        RAISE EXCEPTION
            'Normalized retired reference index verification failed.';

    END IF;


    SELECT count(*)

    INTO v_count

    FROM pg_trigger t

    JOIN pg_proc p

      ON p.oid = t.tgfoid

    WHERE t.tgrelid =
        'public.inventory_items'::regclass

      AND t.tgname IN (
          'inventory_items_retired_reference_guard',
          'inventory_items_retired_reference_final_guard'
      )

      AND p.proname =
          'guard_inventory_retired_reference_reuse'

      AND NOT t.tgisinternal

      AND t.tgenabled = 'O';


    IF v_count <> 2 THEN

        RAISE EXCEPTION
            'Retired reference reuse trigger verification failed.';

    END IF;


    RAISE NOTICE
        'PASS: Retired reference format constraint verified.';

    RAISE NOTICE
        'PASS: Normalized retired reference uniqueness verified.';

    RAISE NOTICE
        'PASS: Both retired reference reuse guards remain enabled.';

END;
$$;


-- ============================================================
-- SECTION 10: EMBEDDED NORMALIZATION TESTS
-- ============================================================

DO $$
DECLARE

    v_tests integer := 0;

BEGIN

    -- TEST 01: Canonical reference.

    IF public.normalize_inventory_reference(
        'INV-000001'
    ) IS DISTINCT FROM 1::numeric
    THEN

        RAISE EXCEPTION
            'Normalization TEST 01 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 02: Unpadded equivalent reference.

    IF public.normalize_inventory_reference(
        'INV-1'
    ) IS DISTINCT FROM 1::numeric
    THEN

        RAISE EXCEPTION
            'Normalization TEST 02 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 03: Additional leading zeros.

    IF public.normalize_inventory_reference(
        'INV-00000001'
    ) IS DISTINCT FROM 1::numeric
    THEN

        RAISE EXCEPTION
            'Normalization TEST 03 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 04: Distinct reference.

    IF public.normalize_inventory_reference(
        'INV-000002'
    ) IS DISTINCT FROM 2::numeric
    THEN

        RAISE EXCEPTION
            'Normalization TEST 04 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 05: Reference exceeding six digits.

    IF public.normalize_inventory_reference(
        'INV-1000000'
    ) IS DISTINCT FROM 1000000::numeric
    THEN

        RAISE EXCEPTION
            'Normalization TEST 05 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 06: Maximum bigint reference.

    IF public.normalize_inventory_reference(
        'INV-9223372036854775807'
    ) IS DISTINCT FROM
        9223372036854775807::numeric
    THEN

        RAISE EXCEPTION
            'Normalization TEST 06 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 07: Numeric comparison beyond bigint capacity.

    IF public.normalize_inventory_reference(
        'INV-9223372036854775808'
    ) IS DISTINCT FROM
        9223372036854775808::numeric
    THEN

        RAISE EXCEPTION
            'Normalization TEST 07 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 08: Missing prefix rejected.

    BEGIN

        PERFORM public.normalize_inventory_reference(
            '000001'
        );

        RAISE EXCEPTION
            'Normalization TEST 08 failed.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN

            NULL;

    END;

    v_tests := v_tests + 1;


    -- TEST 09: Invalid numeric portion rejected.

    BEGIN

        PERFORM public.normalize_inventory_reference(
            'INV-ABC123'
        );

        RAISE EXCEPTION
            'Normalization TEST 09 failed.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN

            NULL;

    END;

    v_tests := v_tests + 1;


    -- TEST 10: Negative reference rejected.

    BEGIN

        PERFORM public.normalize_inventory_reference(
            'INV--1'
        );

        RAISE EXCEPTION
            'Normalization TEST 10 failed.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN

            NULL;

    END;

    v_tests := v_tests + 1;


    -- TEST 11: Empty numeric portion rejected.

    BEGIN

        PERFORM public.normalize_inventory_reference(
            'INV-'
        );

        RAISE EXCEPTION
            'Normalization TEST 11 failed.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN

            NULL;

    END;

    v_tests := v_tests + 1;


    -- TEST 12: Whitespace rejected.

    BEGIN

        PERFORM public.normalize_inventory_reference(
            ' INV-000001 '
        );

        RAISE EXCEPTION
            'Normalization TEST 12 failed.';

    EXCEPTION

        WHEN SQLSTATE '22023' THEN

            NULL;

    END;

    v_tests := v_tests + 1;


    -- TEST 13: Zero normalization.

    IF public.normalize_inventory_reference(
        'INV-000000'
    ) IS DISTINCT FROM 0::numeric
    THEN

        RAISE EXCEPTION
            'Normalization TEST 13 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 14: Equivalent padded references.

    IF public.normalize_inventory_reference(
        'INV-000000000001'
    )

    IS DISTINCT FROM

    public.normalize_inventory_reference(
        'INV-1'
    )

    THEN

        RAISE EXCEPTION
            'Normalization TEST 14 failed.';

    END IF;

    v_tests := v_tests + 1;


    -- TEST 15: NULL handling.

    IF public.normalize_inventory_reference(
        NULL
    ) IS NOT NULL
    THEN

        RAISE EXCEPTION
            'Normalization TEST 15 failed.';

    END IF;

    v_tests := v_tests + 1;


    IF v_tests <> 15 THEN

        RAISE EXCEPTION
            'Unexpected normalization test count: %.',
            v_tests;

    END IF;

    RAISE NOTICE
        'PASS: All % embedded normalization tests.',
        v_tests;

END;
$$;


-- ============================================================
-- SECTION 11: FINAL HISTORICAL INTEGRITY VERIFICATION
-- ============================================================

DO $$
BEGIN

    IF EXISTS (
        SELECT 1

        FROM public.inventory_items i

        JOIN public.inventory_retired_references r

          ON r.workspace_id = i.workspace_id

         AND substring(
             r.reference_number FROM 5
         )::numeric

         = substring(
             i.reference_number FROM 5
         )::numeric
    ) THEN

        RAISE EXCEPTION
            'Final inventory reference integrity verification failed.';

    END IF;

    RAISE NOTICE
        'PASS: No conflicts between existing and retired references.';

    RAISE NOTICE
        'PASS: Migration 024 inventory reference integrity completed.';

END;
$$;

-- ============================================================
-- END OF MIGRATION 024
-- ============================================================