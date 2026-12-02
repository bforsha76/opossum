-- ============================================================
-- OPOSSUM CORE
-- Optimized Processes & Smart Management
--
-- MIGRATION 021
-- Inventory Formula Precision
--
-- PURPOSE:
-- Replace intermediate decimal arithmetic with exact rational
-- arithmetic and controlled final quantity rounding.
--
-- DEPENDENCY:
-- 020_inventory_item_registration.sql
--
-- HISTORICAL POLICY:
-- Existing registration records and measurement snapshots
-- must remain unchanged.
-- ============================================================


-- ============================================================
-- SECTION 01: MIGRATION PREREQUISITES
-- ============================================================

DO $$
BEGIN

    IF NOT EXISTS (

        SELECT 1

        FROM public.schema_migrations

        WHERE version = '020'

    ) THEN

        RAISE EXCEPTION

            'Migration 021 requires installed Migration 020.'

            USING ERRCODE = '55000';

    END IF;


    IF to_regprocedure(

        'public.evaluate_inventory_formula(text,jsonb)'

    ) IS NULL THEN

        RAISE EXCEPTION

            'Existing Inventory formula evaluator not found.'

            USING ERRCODE = '55000';

    END IF;


    IF to_regprocedure(

        'public.validate_inventory_measurements(uuid,uuid,integer,uuid,uuid,jsonb,integer)'

    ) IS NULL THEN

        RAISE EXCEPTION

            'Existing Inventory measurement validator not found.'

            USING ERRCODE = '55000';

    END IF;


    IF to_regprocedure(

        'pg_catalog.gcd(numeric,numeric)'

    ) IS NULL

    OR to_regprocedure(

        'pg_catalog.div(numeric,numeric)'

    ) IS NULL

    OR to_regprocedure(

        'pg_catalog.mod(numeric,numeric)'

    ) IS NULL THEN

        RAISE EXCEPTION

            'Required PostgreSQL arithmetic functions unavailable.'

            USING ERRCODE = '55000';

    END IF;

END;
$$;


-- ============================================================
-- SECTION 02: EXACT RATIONAL NORMALIZATION
-- ============================================================

CREATE FUNCTION public.normalize_inventory_rational(

    p_numerator numeric,

    p_denominator numeric

)

RETURNS numeric[]

LANGUAGE plpgsql

IMMUTABLE

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$

DECLARE

    v_numerator numeric;

    v_denominator numeric;

    v_gcd numeric;

    v_integer_limit CONSTANT numeric := power(

        10::numeric,

        4096::numeric

    );

BEGIN

    -- Reject missing or unsupported numeric values.

    IF p_numerator IS NULL

       OR p_denominator IS NULL

       OR p_numerator::text IN (

           'NaN',

           'Infinity',

           '-Infinity'

       )

       OR p_denominator::text IN (

           'NaN',

           'Infinity',

           '-Infinity'

       )

    THEN

        RAISE EXCEPTION

            'Invalid Inventory rational value.'

            USING ERRCODE = '22023';

    END IF;


    -- Both components must be exact integers.

    IF p_numerator <> trunc(p_numerator)

       OR p_denominator <> trunc(p_denominator)

    THEN

        RAISE EXCEPTION

            'Inventory rational components must be integers.'

            USING ERRCODE = '22023';

    END IF;


    IF p_denominator = 0 THEN

        RAISE EXCEPTION

            'Division by zero in Inventory formula.'

            USING ERRCODE = '22012';

    END IF;


    -- Bound computational resource consumption.

    IF abs(p_numerator) >= v_integer_limit

       OR abs(p_denominator) >= v_integer_limit

    THEN

        RAISE EXCEPTION

            'Inventory rational arithmetic exceeds supported complexity.'

            USING ERRCODE = '22003';

    END IF;


    v_numerator := trim_scale(p_numerator);

    v_denominator := trim_scale(p_denominator);


    -- Normalize all zero values to 0/1.

    IF v_numerator = 0 THEN

        RETURN ARRAY[

            0::numeric,

            1::numeric

        ];

    END IF;


    -- Denominators must always remain positive.

    IF v_denominator < 0 THEN

        v_numerator := -v_numerator;

        v_denominator := -v_denominator;

    END IF;


    -- Reduce the fraction using exact integer arithmetic.

    v_gcd := gcd(

        abs(v_numerator),

        v_denominator

    );


    IF v_gcd IS NULL OR v_gcd <= 0 THEN

        RAISE EXCEPTION

            'Inventory rational normalization failed.'

            USING ERRCODE = '55000';

    END IF;


    v_numerator := div(

        v_numerator,

        v_gcd

    );


    v_denominator := div(

        v_denominator,

        v_gcd

    );


    RETURN ARRAY[

        trim_scale(v_numerator),

        trim_scale(v_denominator)

    ];

END;

$function$;


REVOKE ALL

ON FUNCTION public.normalize_inventory_rational(

    numeric,

    numeric

)

FROM PUBLIC;


COMMENT ON FUNCTION public.normalize_inventory_rational(

    numeric,

    numeric

)

IS

'Normalizes exact Inventory rational values using integer GCD reduction and positive denominators.';


-- ============================================================
-- SECTION 03: DECIMAL TO EXACT RATIONAL CONVERSION
-- ============================================================

CREATE FUNCTION public.inventory_numeric_to_rational(

    p_value numeric

)

RETURNS numeric[]

LANGUAGE plpgsql

IMMUTABLE

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$

DECLARE

    v_value numeric;

    v_scale integer;

    v_numerator numeric;

    v_denominator numeric;

BEGIN

    IF p_value IS NULL

       OR p_value::text IN (

           'NaN',

           'Infinity',

           '-Infinity'

       )

    THEN

        RAISE EXCEPTION

            'Invalid Inventory numeric value.'

            USING ERRCODE = '22023';

    END IF;


    v_value := trim_scale(p_value);


    IF abs(v_value) > 1e30::numeric THEN

        RAISE EXCEPTION

            'Inventory numeric value exceeds supported range.'

            USING ERRCODE = '22003';

    END IF;


    v_scale := scale(v_value);


    -- Protect against excessively large decimal denominators.

    IF v_scale > 120 THEN

        RAISE EXCEPTION

            'Inventory numeric value exceeds supported decimal precision.'

            USING ERRCODE = '22003';

    END IF;


    v_denominator := power(

        10::numeric,

        v_scale::numeric

    );


    v_numerator :=

        v_value * v_denominator;


    RETURN public.normalize_inventory_rational(

        v_numerator,

        v_denominator

    );

END;

$function$;


REVOKE ALL

ON FUNCTION public.inventory_numeric_to_rational(

    numeric

)

FROM PUBLIC;


COMMENT ON FUNCTION public.inventory_numeric_to_rational(

    numeric

)

IS

'Converts a finite decimal NUMERIC into an exact reduced numerator and denominator.';


-- ============================================================
-- SECTION 04: EXACT RATIONAL ARITHMETIC
-- ============================================================

CREATE FUNCTION public.apply_inventory_rational_operator(

    p_left numeric[],

    p_right numeric[],

    p_operator text

)

RETURNS numeric[]

LANGUAGE plpgsql

IMMUTABLE

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$

DECLARE

    v_left numeric[];

    v_right numeric[];

    v_result numeric[];

    v_a numeric;

    v_b numeric;

    v_c numeric;

    v_d numeric;

    v_numerator numeric;

    v_denominator numeric;

    v_gcd_1 numeric;

    v_gcd_2 numeric;

BEGIN

    IF p_left IS NULL

       OR p_right IS NULL

       OR cardinality(p_left) <> 2

       OR cardinality(p_right) <> 2

       OR array_ndims(p_left) <> 1

       OR array_ndims(p_right) <> 1

       OR array_lower(p_left, 1) <> 1

       OR array_lower(p_right, 1) <> 1

    THEN

        RAISE EXCEPTION

            'Invalid Inventory rational operands.'

            USING ERRCODE = '22023';

    END IF;


    v_left := public.normalize_inventory_rational(

        p_left[1],

        p_left[2]

    );


    v_right := public.normalize_inventory_rational(

        p_right[1],

        p_right[2]

    );


    v_a := v_left[1];

    v_b := v_left[2];

    v_c := v_right[1];

    v_d := v_right[2];


    CASE p_operator


        -- ====================================================
        -- ADDITION
        -- ====================================================

        WHEN '+' THEN

            v_gcd_1 := gcd(v_b, v_d);

            v_numerator :=

                v_a * div(v_d, v_gcd_1)

                +

                v_c * div(v_b, v_gcd_1);


            v_denominator :=

                div(v_b, v_gcd_1) * v_d;


        -- ====================================================
        -- SUBTRACTION
        -- ====================================================

        WHEN '-' THEN

            v_gcd_1 := gcd(v_b, v_d);

            v_numerator :=

                v_a * div(v_d, v_gcd_1)

                -

                v_c * div(v_b, v_gcd_1);


            v_denominator :=

                div(v_b, v_gcd_1) * v_d;


        -- ====================================================
        -- MULTIPLICATION
        -- ====================================================

        WHEN '*' THEN

            -- Cross-cancel before multiplication.

            v_gcd_1 := gcd(abs(v_a), v_d);

            v_gcd_2 := gcd(abs(v_c), v_b);


            v_numerator :=

                div(v_a, v_gcd_1)

                *

                div(v_c, v_gcd_2);


            v_denominator :=

                div(v_b, v_gcd_2)

                *

                div(v_d, v_gcd_1);


        -- ====================================================
        -- DIVISION
        -- ====================================================

        WHEN '/' THEN

            IF v_c = 0 THEN

                RAISE EXCEPTION

                    'Division by zero in Inventory formula.'

                    USING ERRCODE = '22012';

            END IF;


            -- Cross-cancel before reciprocal multiplication.

            v_gcd_1 := gcd(abs(v_a), abs(v_c));

            v_gcd_2 := gcd(v_d, v_b);


            v_numerator :=

                div(v_a, v_gcd_1)

                *

                div(v_d, v_gcd_2);


            v_denominator :=

                div(v_b, v_gcd_2)

                *

                div(v_c, v_gcd_1);


        ELSE

            RAISE EXCEPTION

                'Unsupported Inventory rational operator.'

                USING ERRCODE = '22023';


    END CASE;


    v_result := public.normalize_inventory_rational(

        v_numerator,

        v_denominator

    );


    -- Preserve the existing intermediate magnitude limit.
    -- Compare exact integers without decimal division.

    IF abs(v_result[1])

        > v_result[2] * 1e30::numeric

    THEN

        RAISE EXCEPTION

            'Inventory formula result exceeds supported range.'

            USING ERRCODE = '22003';

    END IF;


    RETURN v_result;

END;

$function$;


REVOKE ALL

ON FUNCTION public.apply_inventory_rational_operator(

    numeric[],

    numeric[],

    text

)

FROM PUBLIC;


COMMENT ON FUNCTION public.apply_inventory_rational_operator(

    numeric[],

    numeric[],

    text

)

IS

'Performs exact rational addition, subtraction, multiplication and division with cross-cancellation and bounded resource consumption.';


-- ============================================================
-- SECTION 05: EXACT DECIMAL ROUNDING
-- ============================================================

CREATE FUNCTION public.round_inventory_rational(

    p_numerator numeric,

    p_denominator numeric,

    p_decimal_places integer

)

RETURNS numeric

LANGUAGE plpgsql

IMMUTABLE

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$

DECLARE

    v_fraction numeric[];

    v_numerator numeric;

    v_denominator numeric;

    v_multiplier numeric;

    v_scaled_numerator numeric;

    v_quotient numeric;

    v_remainder numeric;

    v_digits text;

    v_decimal_text text;

    v_result numeric;

BEGIN

    IF p_decimal_places IS NULL

       OR p_decimal_places < 0

       OR p_decimal_places > 120

    THEN

        RAISE EXCEPTION

            'Invalid Inventory decimal rounding precision.'

            USING ERRCODE = '22023';

    END IF;


    v_fraction := public.normalize_inventory_rational(

        p_numerator,

        p_denominator

    );


    v_numerator := v_fraction[1];

    v_denominator := v_fraction[2];


    v_multiplier := power(

        10::numeric,

        p_decimal_places::numeric

    );


    v_scaled_numerator :=

        abs(v_numerator) * v_multiplier;


    v_quotient := div(

        v_scaled_numerator,

        v_denominator

    );


    v_remainder := mod(

        v_scaled_numerator,

        v_denominator

    );


    -- Exact midpoint detection.
    -- Round ties away from zero, matching PostgreSQL NUMERIC.

    IF v_remainder * 2 >= v_denominator THEN

        v_quotient := v_quotient + 1;

    END IF;


    -- Construct the decimal without using approximate division.

    v_digits := trim_scale(v_quotient)::text;


    IF p_decimal_places = 0 THEN

        v_decimal_text := v_digits;

    ELSE

        v_digits := lpad(

            v_digits,

            greatest(

                length(v_digits),

                p_decimal_places + 1

            ),

            '0'

        );


        v_decimal_text :=

            substring(

                v_digits

                FROM 1

                FOR length(v_digits) - p_decimal_places

            )

            || '.'

            || substring(

                v_digits

                FROM length(v_digits) - p_decimal_places + 1

            );

    END IF;


    IF v_numerator < 0 THEN

        v_decimal_text := '-' || v_decimal_text;

    END IF;


    v_result := v_decimal_text::numeric;


    RETURN v_result;

END;

$function$;


REVOKE ALL

ON FUNCTION public.round_inventory_rational(

    numeric,

    numeric,

    integer

)

FROM PUBLIC;


COMMENT ON FUNCTION public.round_inventory_rational(

    numeric,

    numeric,

    integer

)

IS

'Converts an exact fraction into a decimal using integer quotient and remainder arithmetic with ties rounded away from zero.';


-- ============================================================
-- SECTION 06: RATIONAL ARITHMETIC FOUNDATION SELF-TEST
-- ============================================================

DO $$
DECLARE

    v_result numeric[];

    v_index integer;

BEGIN

    -- Fraction reduction.

    IF public.normalize_inventory_rational(48,18)

        IS DISTINCT FROM ARRAY[8::numeric,3::numeric]

    THEN

        RAISE EXCEPTION

            'FAIL: Rational fraction reduction.';

    END IF;


    -- Negative denominator normalization.

    IF public.normalize_inventory_rational(2,-4)

        IS DISTINCT FROM ARRAY[-1::numeric,2::numeric]

    THEN

        RAISE EXCEPTION

            'FAIL: Rational denominator normalization.';

    END IF;


    -- Zero normalization.

    IF public.normalize_inventory_rational(0,100)

        IS DISTINCT FROM ARRAY[0::numeric,1::numeric]

    THEN

        RAISE EXCEPTION

            'FAIL: Rational zero normalization.';

    END IF;


    -- Exact decimal conversion.

    IF public.inventory_numeric_to_rational(0.125)

        IS DISTINCT FROM ARRAY[1::numeric,8::numeric]

    THEN

        RAISE EXCEPTION

            'FAIL: Decimal to rational conversion.';

    END IF;


    -- Addition.

    IF public.apply_inventory_rational_operator(

        ARRAY[1::numeric,3::numeric],

        ARRAY[1::numeric,6::numeric],

        '+'

    ) IS DISTINCT FROM ARRAY[1::numeric,2::numeric]

    THEN

        RAISE EXCEPTION 'FAIL: Rational addition.';

    END IF;


    -- Subtraction.

    IF public.apply_inventory_rational_operator(

        ARRAY[3::numeric,4::numeric],

        ARRAY[1::numeric,4::numeric],

        '-'

    ) IS DISTINCT FROM ARRAY[1::numeric,2::numeric]

    THEN

        RAISE EXCEPTION 'FAIL: Rational subtraction.';

    END IF;


    -- Multiplication.

    IF public.apply_inventory_rational_operator(

        ARRAY[2::numeric,3::numeric],

        ARRAY[9::numeric,4::numeric],

        '*'

    ) IS DISTINCT FROM ARRAY[3::numeric,2::numeric]

    THEN

        RAISE EXCEPTION 'FAIL: Rational multiplication.';

    END IF;


    -- Division.

    IF public.apply_inventory_rational_operator(

        ARRAY[2::numeric,3::numeric],

        ARRAY[4::numeric,5::numeric],

        '/'

    ) IS DISTINCT FROM ARRAY[5::numeric,6::numeric]

    THEN

        RAISE EXCEPTION 'FAIL: Rational division.';

    END IF;


    -- Exact extreme intermediate recovery.

    v_result := ARRAY[1::numeric,1::numeric];


    FOR v_index IN 1..5 LOOP

        v_result := public.apply_inventory_rational_operator(

            v_result,

            ARRAY[1000000000::numeric,1::numeric],

            '/'

        );

    END LOOP;


    IF v_result IS DISTINCT FROM ARRAY[

        1::numeric,

        power(10::numeric,45::numeric)

    ] THEN

        RAISE EXCEPTION

            'FAIL: Extreme rational intermediate precision.';

    END IF;


    FOR v_index IN 1..5 LOOP

        v_result := public.apply_inventory_rational_operator(

            v_result,

            ARRAY[1000000000::numeric,1::numeric],

            '*'

        );

    END LOOP;


    IF v_result

        IS DISTINCT FROM ARRAY[1::numeric,1::numeric]

    THEN

        RAISE EXCEPTION

            'FAIL: Extreme rational intermediate recovery.';

    END IF;


    -- Repeating decimal rounding.

    IF public.round_inventory_rational(2,3,6)

        IS DISTINCT FROM 0.666667::numeric

    THEN

        RAISE EXCEPTION

            'FAIL: Repeating decimal rounding.';

    END IF;


    -- Positive midpoint rounding.

    IF public.round_inventory_rational(1,2000000,6)

        IS DISTINCT FROM 0.000001::numeric

    THEN

        RAISE EXCEPTION

            'FAIL: Positive midpoint rounding.';

    END IF;


    -- Negative midpoint rounding.

    IF public.round_inventory_rational(-1,2000000,6)

        IS DISTINCT FROM -0.000001::numeric

    THEN

        RAISE EXCEPTION

            'FAIL: Negative midpoint rounding.';

    END IF;


    -- Below-midpoint rounding.

    IF public.round_inventory_rational(1,2000001,6)

        IS DISTINCT FROM 0.000000::numeric

    THEN

        RAISE EXCEPTION

            'FAIL: Below-midpoint rounding.';

    END IF;


    -- Above-midpoint rounding.

    IF public.round_inventory_rational(1,1999999,6)

        IS DISTINCT FROM 0.000001::numeric

    THEN

        RAISE EXCEPTION

            'FAIL: Above-midpoint rounding.';

    END IF;


    -- Preserve six decimal places.

    IF scale(

        public.round_inventory_rational(1,1,6)

    ) <> 6 THEN

        RAISE EXCEPTION

            'FAIL: Inventory decimal scale preservation.';

    END IF;


    -- Exact rough-lumber total:
    -- 40/3 board feet per piece multiplied by five pieces.

    IF public.round_inventory_rational(200,3,6)

        IS DISTINCT FROM 66.666667::numeric

    THEN

        RAISE EXCEPTION

            'FAIL: Exact rough-lumber quantity rounding.';

    END IF;


    -- Division-by-zero protection.

    BEGIN

        PERFORM public.apply_inventory_rational_operator(

            ARRAY[1::numeric,1::numeric],

            ARRAY[0::numeric,1::numeric],

            '/'

        );

        RAISE EXCEPTION

            'FAIL: Rational division by zero was accepted.';

    EXCEPTION

        WHEN division_by_zero THEN

            NULL;

    END;


    RAISE NOTICE

        'PASS: Exact rational arithmetic foundation verified.';

END;
$$;


-- ============================================================
-- END OF PART 01
--
-- NEXT:
-- SECTION 07: Exact rational formula evaluator
-- SECTION 08: Compatibility decimal evaluator
-- SECTION 09: Measurement validation integration
-- SECTION 10: Final migration verification
-- ============================================================
-- ============================================================
-- SECTION 07: EXACT RATIONAL FORMULA EVALUATOR
-- ============================================================

CREATE FUNCTION public.evaluate_inventory_formula_rational(

    p_formula text,

    p_variables jsonb

)

RETURNS numeric[]

LANGUAGE plpgsql

IMMUTABLE

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$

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

    v_numerators numeric[] := ARRAY[]::numeric[];

    v_denominators numeric[] := ARRAY[]::numeric[];

    v_operators text[] := ARRAY[]::text[];

    v_value_count integer;

    v_operator_count integer;

    v_left numeric[];

    v_right numeric[];

    v_result numeric[];

    v_numeric numeric;

    v_expect_operand boolean := true;

    v_reduce boolean;

    v_reduction_count integer := 0;

BEGIN

    -- ========================================================
    -- VALIDATE FORMULA INPUT
    -- ========================================================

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


    IF p_formula ~ '[^0-9A-D.()+*/[:space:]-]' THEN

        RAISE EXCEPTION

            'Inventory formula contains unsupported characters.'

            USING ERRCODE = '22023';

    END IF;


    IF EXISTS (

        SELECT 1

        FROM jsonb_each(p_variables) AS x(key,value)

        WHERE x.key NOT IN ('A','B','C','D')

           OR jsonb_typeof(x.value) <> 'number'

    ) THEN

        RAISE EXCEPTION

            'Invalid Inventory formula variable.'

            USING ERRCODE = '22023';

    END IF;


    v_formula := p_formula;

    v_length := length(v_formula);


    -- ========================================================
    -- MAIN TOKEN PROCESSING LOOP
    -- ========================================================

    WHILE v_position <= v_length + 1 LOOP


        IF v_position = v_length + 1 THEN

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


            v_numeric := v_token::numeric;


            v_result := public.inventory_numeric_to_rational(

                v_numeric

            );


            v_numerators := array_append(

                v_numerators,

                v_result[1]

            );


            v_denominators := array_append(

                v_denominators,

                v_result[2]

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


            v_numeric := (

                p_variables ->> v_char

            )::numeric;


            v_result := public.inventory_numeric_to_rational(

                v_numeric

            );


            v_numerators := array_append(

                v_numerators,

                v_result[1]

            );


            v_denominators := array_append(

                v_denominators,

                v_result[2]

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
        -- UNARY OPERATORS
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


        -- ====================================================
        -- BINARY OPERATOR PRECEDENCE
        -- ====================================================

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
        -- REDUCE OPERATOR STACK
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


            v_reduction_count := v_reduction_count + 1;


            IF v_reduction_count > 120 THEN

                RAISE EXCEPTION

                    'Inventory formula exceeds supported operation count.'

                    USING ERRCODE = '22003';

            END IF;


            v_operators :=

                v_operators[1:v_operator_count - 1];


            v_value_count := cardinality(v_numerators);


            IF v_value_count

                IS DISTINCT FROM cardinality(v_denominators)

            THEN

                RAISE EXCEPTION

                    'Inventory rational stack consistency failure.'

                    USING ERRCODE = '55000';

            END IF;


            -- ================================================
            -- UNARY REDUCTION
            -- ================================================

            IF v_top_operator IN ('u+','u-') THEN


                IF v_value_count < 1 THEN

                    RAISE EXCEPTION

                        'Missing unary operand.'

                        USING ERRCODE = '22023';

                END IF;


                IF v_top_operator = 'u-' THEN

                    v_numerators[v_value_count] :=

                        -v_numerators[v_value_count];

                END IF;


            ELSE


                -- ============================================
                -- BINARY RATIONAL REDUCTION
                -- ============================================

                IF v_value_count < 2 THEN

                    RAISE EXCEPTION

                        'Missing binary operand.'

                        USING ERRCODE = '22023';

                END IF;


                v_right := ARRAY[

                    v_numerators[v_value_count],

                    v_denominators[v_value_count]

                ];


                v_left := ARRAY[

                    v_numerators[v_value_count - 1],

                    v_denominators[v_value_count - 1]

                ];


                v_numerators :=

                    v_numerators[1:v_value_count - 2];


                v_denominators :=

                    v_denominators[1:v_value_count - 2];


                v_result := public.apply_inventory_rational_operator(

                    v_left,

                    v_right,

                    v_top_operator

                );


                v_numerators := array_append(

                    v_numerators,

                    v_result[1]

                );


                v_denominators := array_append(

                    v_denominators,

                    v_result[2]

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
    -- FINAL RATIONAL RESULT VALIDATION
    -- ========================================================

    IF cardinality(v_numerators) <> 1

       OR cardinality(v_denominators) <> 1

    THEN

        RAISE EXCEPTION

            'Invalid Inventory formula result.'

            USING ERRCODE = '22023';

    END IF;


    v_result := public.normalize_inventory_rational(

        v_numerators[1],

        v_denominators[1]

    );


    IF abs(v_result[1])

        > v_result[2] * 1e30::numeric

    THEN

        RAISE EXCEPTION

            'Inventory formula result exceeds supported range.'

            USING ERRCODE = '22003';

    END IF;


    RETURN v_result;


END;

$function$;


REVOKE ALL

ON FUNCTION public.evaluate_inventory_formula_rational(

    text,

    jsonb

)

FROM PUBLIC;


COMMENT ON FUNCTION public.evaluate_inventory_formula_rational(

    text,

    jsonb

)

IS

'Evaluates bounded Inventory mathematical expressions using exact rational arithmetic without intermediate decimal rounding or dynamic SQL.';


-- ============================================================
-- SECTION 08: COMPATIBILITY DECIMAL EVALUATOR
-- ============================================================

CREATE OR REPLACE FUNCTION public.evaluate_inventory_formula(

    p_formula text,

    p_variables jsonb

)

RETURNS numeric

LANGUAGE plpgsql

IMMUTABLE

SECURITY INVOKER

SET search_path = pg_catalog

AS $function$

DECLARE

    v_result numeric[];

BEGIN

    v_result := public.evaluate_inventory_formula_rational(

        p_formula,

        p_variables

    );


    RETURN public.round_inventory_rational(

        v_result[1],

        v_result[2],

        120

    );


END;

$function$;


REVOKE ALL

ON FUNCTION public.evaluate_inventory_formula(

    text,

    jsonb

)

FROM PUBLIC;


COMMENT ON FUNCTION public.evaluate_inventory_formula(

    text,

    jsonb

)

IS

'Compatibility decimal evaluator backed by exact rational arithmetic. Decimal conversion occurs only after formula evaluation.';


-- ============================================================
-- SECTION 08A: FORMULA EVALUATOR SELF-TEST
-- ============================================================

DO $$

DECLARE

    v_test record;

    v_result numeric[];

    v_passed integer := 0;

BEGIN


    FOR v_test IN

        SELECT *

        FROM (

            VALUES

            (
                'Operator precedence',
                '2+3*4',
                '{}'::jsonb,
                14::numeric,
                1::numeric
            ),

            (
                'Parenthetical precedence',
                '(2+3)*4',
                '{}'::jsonb,
                20::numeric,
                1::numeric
            ),

            (
                'Nested unary operators',
                '-(-5)',
                '{}'::jsonb,
                5::numeric,
                1::numeric
            ),

            (
                'Repeated unary operators',
                '---5',
                '{}'::jsonb,
                -5::numeric,
                1::numeric
            ),

            (
                'Negative multiplication',
                '2*-3',
                '{}'::jsonb,
                -6::numeric,
                1::numeric
            ),

            (
                'Exact decimal addition',
                '0.1+0.2',
                '{}'::jsonb,
                3::numeric,
                10::numeric
            ),

            (
                'Exact repeating decimal recovery',
                '1/3*3',
                '{}'::jsonb,
                1::numeric,
                1::numeric
            ),

            (
                'Rational subtraction',
                '1/3-1/6',
                '{}'::jsonb,
                1::numeric,
                6::numeric
            ),

            (
                'Left-associative division',
                '12/3/2',
                '{}'::jsonb,
                2::numeric,
                1::numeric
            ),

            (
                'Left-associative subtraction',
                '10-3-2',
                '{}'::jsonb,
                5::numeric,
                1::numeric
            ),

            (
                'Zero cancellation',
                '1/3-1/3',
                '{}'::jsonb,
                0::numeric,
                1::numeric
            ),

            (
                'Standard rough lumber',
                'A*B*C/12',
                '{"A":2,"B":8,"C":10}'::jsonb,
                40::numeric,
                3::numeric
            ),

            (
                'Extreme intermediate value',
                '1/A/A/A/A/A',
                '{"A":1000000000}'::jsonb,
                1::numeric,
                power(10::numeric,45::numeric)
            ),

            (
                'Extreme intermediate recovery',
                '1/A/A/A/A/A/1*A*A*A*A*A',
                '{"A":1000000000}'::jsonb,
                1::numeric,
                1::numeric
            ),

            (
                'Whitespace preservation',
                ' 2 + 3 * 4 ',
                '{}'::jsonb,
                14::numeric,
                1::numeric
            ),

            (
                'Nested rational division',
                '(2/3)/(4/5)',
                '{}'::jsonb,
                5::numeric,
                6::numeric
            ),

            (
                'Negative denominator',
                '1/(-2)',
                '{}'::jsonb,
                -1::numeric,
                2::numeric
            ),

            (
                'Decimal literal notation',
                '.125+0.375',
                '{}'::jsonb,
                1::numeric,
                2::numeric
            ),

            (
                'Variable decimal conversion',
                'A+B',
                '{"A":0.125,"B":0.375}'::jsonb,
                1::numeric,
                2::numeric
            ),

            (
                'Intermediate precision cancellation',
                '(1/A/A/A/A/A+1)-1',
                '{"A":1000000000}'::jsonb,
                1::numeric,
                power(10::numeric,45::numeric)
            )

        ) AS tests(

            test_name,

            formula,

            variables,

            expected_numerator,

            expected_denominator

        )

    LOOP


        v_result := public.evaluate_inventory_formula_rational(

            v_test.formula,

            v_test.variables

        );


        IF v_result IS DISTINCT FROM ARRAY[

            v_test.expected_numerator,

            v_test.expected_denominator

        ] THEN

            RAISE EXCEPTION

                'FAIL: % - Expected %/%, received %/%',

                v_test.test_name,

                v_test.expected_numerator,

                v_test.expected_denominator,

                v_result[1],

                v_result[2];

        END IF;


        v_passed := v_passed + 1;


    END LOOP;


    IF v_passed <> 20 THEN

        RAISE EXCEPTION

            'Unexpected formula self-test count.';

    END IF;


    -- Verify that the original public function signature
    -- now recovers the previously failing expression.

    IF public.evaluate_inventory_formula(

        '1/A/A/A/A/A/1*A*A*A*A*A',

        '{"A":1000000000}'::jsonb

    ) IS DISTINCT FROM 1::numeric THEN

        RAISE EXCEPTION

            'FAIL: Compatibility evaluator extreme precision recovery.';

    END IF;


    RAISE NOTICE

        'PASS: All % exact rational formula tests.',

        v_passed;


    RAISE NOTICE

        'PASS: Compatibility evaluator precision recovery.';


END;

$$;


-- ============================================================
-- END OF PART 02
--
-- NEXT:
-- SECTION 09: Measurement validation integration
-- SECTION 10: Mathematical rejection tests
-- SECTION 11: Historical snapshot compatibility
-- SECTION 12: Final migration integrity verification
-- ============================================================


-- ============================================================
-- SECTION 09: MEASUREMENT VALIDATION INTEGRATION
--
-- Preserve existing validation and locking behavior.
-- Replace decimal intermediate calculations with exact
-- rational arithmetic and single final quantity rounding.
-- ============================================================

CREATE OR REPLACE FUNCTION public.validate_inventory_measurements(p_workspace_id uuid, p_profile_id uuid, p_profile_version integer, p_category_id uuid, p_unit_id uuid, p_dimensions jsonb, p_pieces integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$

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

    v_rational_result numeric[];

    v_calculated_numerator numeric;

    v_calculated_denominator numeric;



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



    v_rational_result :=

        public.evaluate_inventory_formula_rational(

            v_version.formula,

            v_variables

        );


    v_calculated_numerator := v_rational_result[1];

    v_calculated_denominator := v_rational_result[2];


    v_quantity_per_piece :=

        public.round_inventory_rational(

            v_calculated_numerator,

            v_calculated_denominator,

            120

        );





    IF v_calculated_numerator IS NULL

       OR v_calculated_denominator IS NULL

       OR v_calculated_numerator <= 0

       OR v_calculated_denominator <= 0



    THEN



        RAISE EXCEPTION

            'Calculated quantity per piece must be positive.'

            USING ERRCODE = '22023';



    END IF;





    -- ========================================================

    -- CALCULATE TOTAL WITHOUT PREMATURE ROUNDING

    -- ========================================================



    v_total_quantity :=

        public.round_inventory_rational(

            v_calculated_numerator * p_pieces::numeric,

            v_calculated_denominator,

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

        2,


        'calculationEngine',

        'rational-v1',


        'calculatedNumerator',

        trim_scale(v_calculated_numerator)::text,


        'calculatedDenominator',

        trim_scale(v_calculated_denominator)::text,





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

$function$;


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


COMMENT ON FUNCTION public.validate_inventory_measurements(

    uuid,

    uuid,

    integer,

    uuid,

    uuid,

    jsonb,

    integer

)

IS

'Validates Inventory measurements and calculates exact rational quantities with immutable version 2 calculation snapshots.';


-- ============================================================
-- END OF PART 03
-- ============================================================
-- ============================================================
-- SECTION 10: MATHEMATICAL REJECTION AND BOUNDARY TESTS
-- ============================================================

DO $$
DECLARE

    v_test record;

    v_actual_state text;

    v_passed integer := 0;

    v_result numeric[];

BEGIN

    -- ========================================================
    -- INVALID FORMULA REJECTION
    -- ========================================================

    FOR v_test IN

        SELECT *

        FROM (

            VALUES

            (
                'Empty formula',
                '',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Null formula',
                NULL::text,
                '{}'::jsonb,
                '22023'
            ),

            (
                'Whitespace-only formula',
                '   ',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Unsupported variable',
                'E+1',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Missing variable',
                'A+1',
                '{}'::jsonb,
                '22023'
            ),

            (
                'String variable',
                'A+1',
                '{"A":"5"}'::jsonb,
                '22023'
            ),

            (
                'Null variable',
                'A+1',
                '{"A":null}'::jsonb,
                '22023'
            ),

            (
                'Boolean variable',
                'A+1',
                '{"A":true}'::jsonb,
                '22023'
            ),

            (
                'Unsupported variable key',
                'A+1',
                '{"A":5,"E":2}'::jsonb,
                '22023'
            ),

            (
                'Array variable container',
                '1+1',
                '[]'::jsonb,
                '22023'
            ),

            (
                'Null variable container',
                '1+1',
                NULL::jsonb,
                '22023'
            ),

            (
                'Invalid decimal literal',
                '1.2.3',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Separated numeric literals',
                '1 2',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Implicit multiplication',
                '2(3+4)',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Adjacent parentheses',
                '(2)(3)',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Missing opening parenthesis',
                '2+3)',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Missing closing parenthesis',
                '(2+3',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Empty parentheses',
                '()',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Missing final operand',
                '2+',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Unsupported exponentiation',
                '2^3',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Unsupported function call',
                'sqrt(4)',
                '{}'::jsonb,
                '22023'
            ),

            (
                'SQL statement injection attempt',
                '1; SELECT 1',
                '{}'::jsonb,
                '22023'
            ),

            (
                'Literal division by zero',
                '1/0',
                '{}'::jsonb,
                '22012'
            ),

            (
                'Calculated division by zero',
                '1/(2-2)',
                '{}'::jsonb,
                '22012'
            ),

            (
                'Variable division by zero',
                '1/A',
                '{"A":0}'::jsonb,
                '22012'
            ),

            (
                'Exact rational division by zero',
                '1/(1/3-1/3)',
                '{}'::jsonb,
                '22012'
            ),

            (
                'Excessive formula length',
                repeat('1',121),
                '{}'::jsonb,
                '22023'
            ),

            (
                'Excessive constant length',
                repeat('0',41),
                '{}'::jsonb,
                '22003'
            ),

            (
                'Excessive constant magnitude',
                '10000000000000000000000000000000',
                '{}'::jsonb,
                '22003'
            ),

            (
                'Excessive variable magnitude',
                'A',
                '{"A":1e31}'::jsonb,
                '22003'
            ),

            (
                'Excessive intermediate magnitude',
                'A*A',
                '{"A":1e20}'::jsonb,
                '22003'
            ),

            (
                'Excessive input decimal scale',
                'A',
                '{"A":1e-121}'::jsonb,
                '22003'
            ),

            (
                'Excessive rational complexity',
                '1' || repeat('/A',35),
                '{"A":1e-120}'::jsonb,
                '22003'
            )

        ) AS tests(

            test_name,

            formula,

            variables,

            expected_state

        )

    LOOP

        v_actual_state := NULL;

        BEGIN

            PERFORM public.evaluate_inventory_formula_rational(

                v_test.formula,

                v_test.variables

            );

        EXCEPTION

            WHEN OTHERS THEN

                GET STACKED DIAGNOSTICS

                    v_actual_state = RETURNED_SQLSTATE;

        END;


        IF v_actual_state

            IS DISTINCT FROM v_test.expected_state

        THEN

            RAISE EXCEPTION

                'FAIL: % - Expected SQLSTATE %, received %',

                v_test.test_name,

                v_test.expected_state,

                coalesce(v_actual_state,'SUCCESS');

        END IF;


        v_passed := v_passed + 1;

    END LOOP;


    IF v_passed <> 33 THEN

        RAISE EXCEPTION

            'Unexpected mathematical rejection test count.';

    END IF;


    RAISE NOTICE

        'PASS: All % invalid formula and rejection tests.',

        v_passed;


    -- ========================================================
    -- VALID MATHEMATICAL BOUNDARIES
    -- ========================================================

    -- Maximum permitted constant magnitude.

    v_result := public.evaluate_inventory_formula_rational(

        '1000000000000000000000000000000',

        '{}'::jsonb

    );


    IF v_result IS DISTINCT FROM ARRAY[

        1e30::numeric,

        1::numeric

    ] THEN

        RAISE EXCEPTION

            'FAIL: Maximum supported constant magnitude.';

    END IF;


    -- Maximum permitted variable magnitude.

    v_result := public.evaluate_inventory_formula_rational(

        'A',

        '{"A":1e30}'::jsonb

    );


    IF v_result IS DISTINCT FROM ARRAY[

        1e30::numeric,

        1::numeric

    ] THEN

        RAISE EXCEPTION

            'FAIL: Maximum supported variable magnitude.';

    END IF;


    -- Maximum supported input decimal scale.

    v_result := public.evaluate_inventory_formula_rational(

        'A',

        '{"A":1e-120}'::jsonb

    );


    IF v_result IS DISTINCT FROM ARRAY[

        1::numeric,

        power(10::numeric,120::numeric)

    ] THEN

        RAISE EXCEPTION

            'FAIL: Maximum supported input decimal scale.';

    END IF;


    -- Exact maximum formula length.

    IF public.evaluate_inventory_formula(

        repeat(' ',119) || '1',

        '{}'::jsonb

    ) IS DISTINCT FROM 1::numeric THEN

        RAISE EXCEPTION

            'FAIL: Maximum supported formula length.';

    END IF;


    -- Maximum intermediate magnitude without overflow.

    IF public.evaluate_inventory_formula(

        'A*B',

        '{"A":1e15,"B":1e15}'::jsonb

    ) IS DISTINCT FROM 1e30::numeric THEN

        RAISE EXCEPTION

            'FAIL: Maximum supported intermediate magnitude.';

    END IF;


    -- Exact recovery of an extremely small value.

    IF public.evaluate_inventory_formula(

        'A/A',

        '{"A":1e-120}'::jsonb

    ) IS DISTINCT FROM 1::numeric THEN

        RAISE EXCEPTION

            'FAIL: Minimum-scale rational recovery.';

    END IF;


    -- Repeating fractions must cancel exactly.

    IF public.evaluate_inventory_formula(

        '(1/7)*7',

        '{}'::jsonb

    ) IS DISTINCT FROM 1::numeric THEN

        RAISE EXCEPTION

            'FAIL: Repeating fraction recovery.';

    END IF;


    RAISE NOTICE

        'PASS: All seven valid mathematical boundary tests.';

END;
$$;


-- ============================================================
-- SECTION 10A: EXACT QUANTITY ROUNDING BOUNDARIES
-- ============================================================

DO $$
DECLARE

    v_test record;

    v_actual numeric;

    v_passed integer := 0;

BEGIN

    FOR v_test IN

        SELECT *

        FROM (

            VALUES

            (
                'Zero quantity',
                0::numeric,
                1::numeric,
                6,
                0.000000::numeric
            ),

            (
                'Positive exact midpoint',
                1::numeric,
                2000000::numeric,
                6,
                0.000001::numeric
            ),

            (
                'Negative exact midpoint',
                -1::numeric,
                2000000::numeric,
                6,
                -0.000001::numeric
            ),

            (
                'Below exact midpoint',
                1::numeric,
                2000001::numeric,
                6,
                0.000000::numeric
            ),

            (
                'Above exact midpoint',
                1::numeric,
                1999999::numeric,
                6,
                0.000001::numeric
            ),

            (
                'Rough lumber five pieces',
                200::numeric,
                3::numeric,
                6,
                66.666667::numeric
            ),

            (
                'One-third multiplied by three pieces',
                3::numeric,
                3::numeric,
                6,
                1.000000::numeric
            ),

            (
                'One-third multiplied by one million pieces',
                1000000::numeric,
                3::numeric,
                6,
                333333.333333::numeric
            ),

            (
                'Maximum Inventory storage quantity',
                99999999999999999999::numeric,
                1000000::numeric,
                6,
                99999999999999.999999::numeric
            ),

            (
                'Rounding carry to next whole number',
                19999995::numeric,
                10000000::numeric,
                6,
                2.000000::numeric
            ),

            (
                'Whole-number positive midpoint',
                5::numeric,
                2::numeric,
                0,
                3::numeric
            ),

            (
                'Whole-number negative midpoint',
                -5::numeric,
                2::numeric,
                0,
                -3::numeric
            ),

            (
                'Extreme decimal precision',
                1::numeric,
                power(10::numeric,120::numeric),
                120,
                1e-120::numeric
            )

        ) AS tests(

            test_name,

            numerator,

            denominator,

            decimal_places,

            expected

        )

    LOOP

        v_actual := public.round_inventory_rational(

            v_test.numerator,

            v_test.denominator,

            v_test.decimal_places

        );


        IF v_actual IS DISTINCT FROM v_test.expected

        THEN

            RAISE EXCEPTION

                'FAIL: % - Expected %, received %',

                v_test.test_name,

                v_test.expected,

                v_actual;

        END IF;


        IF scale(v_actual) <> v_test.decimal_places THEN

            RAISE EXCEPTION

                'FAIL: % - Decimal scale mismatch.',

                v_test.test_name;

        END IF;


        v_passed := v_passed + 1;

    END LOOP;


    IF v_passed <> 13 THEN

        RAISE EXCEPTION

            'Unexpected quantity rounding test count.';

    END IF;


    RAISE NOTICE

        'PASS: All % exact quantity rounding tests.',

        v_passed;

END;
$$;


-- ============================================================
-- END OF PART 04
--
-- NEXT:
-- Historical snapshot compatibility
-- Final migration integrity verification
-- ============================================================
-- ============================================================
-- SECTION 11: COMPUTATIONAL RESOURCE SAFEGUARDS
-- ============================================================

DO $$
DECLARE

    v_result numeric[];

    v_actual_state text;

BEGIN

    -- Verify the maximum supported integer size independently
    -- of the intermediate formula magnitude restriction.

    v_result := public.normalize_inventory_rational(

        power(10::numeric,4095::numeric),

        power(10::numeric,4095::numeric)

    );

    IF v_result IS DISTINCT FROM
        ARRAY[1::numeric,1::numeric]
    THEN

        RAISE EXCEPTION
            'FAIL: Supported rational integer boundary.';

    END IF;


    -- Reject excessive numerator size.

    v_actual_state := NULL;

    BEGIN

        PERFORM public.normalize_inventory_rational(

            power(10::numeric,4096::numeric),

            1

        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_actual_state = RETURNED_SQLSTATE;

    END;

    IF v_actual_state IS DISTINCT FROM '22003' THEN

        RAISE EXCEPTION
            'FAIL: Excessive numerator protection.';

    END IF;


    -- Reject excessive denominator size.

    v_actual_state := NULL;

    BEGIN

        PERFORM public.normalize_inventory_rational(

            1,

            power(10::numeric,4096::numeric)

        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_actual_state = RETURNED_SQLSTATE;

    END;

    IF v_actual_state IS DISTINCT FROM '22003' THEN

        RAISE EXCEPTION
            'FAIL: Excessive denominator protection.';

    END IF;


    -- Verify complexity rejection within the permitted
    -- mathematical magnitude range.

    v_actual_state := NULL;

    BEGIN

        PERFORM public.evaluate_inventory_formula_rational(

            '1' || repeat('*A',35),

            '{"A":1e-120}'::jsonb

        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_actual_state = RETURNED_SQLSTATE;

    END;

    IF v_actual_state IS DISTINCT FROM '22003' THEN

        RAISE EXCEPTION
            'FAIL: Formula complexity protection.';

    END IF;


    -- Reject excessive rounding precision.

    v_actual_state := NULL;

    BEGIN

        PERFORM public.round_inventory_rational(

            1,

            3,

            121

        );

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_actual_state = RETURNED_SQLSTATE;

    END;

    IF v_actual_state IS DISTINCT FROM '22023' THEN

        RAISE EXCEPTION
            'FAIL: Excessive rounding precision protection.';

    END IF;


    RAISE NOTICE
        'PASS: All five computational resource safeguard tests.';

END;
$$;


-- ============================================================
-- SECTION 12: FINAL FUNCTION INTEGRITY VERIFICATION
-- ============================================================

DO $$
DECLARE

    v_signature text;

    v_function_oid oid;

    v_function record;

    v_function_count integer := 0;

BEGIN

    FOREACH v_signature IN ARRAY ARRAY[

        'public.normalize_inventory_rational(numeric,numeric)',

        'public.inventory_numeric_to_rational(numeric)',

        'public.apply_inventory_rational_operator(numeric[],numeric[],text)',

        'public.round_inventory_rational(numeric,numeric,integer)',

        'public.evaluate_inventory_formula_rational(text,jsonb)',

        'public.evaluate_inventory_formula(text,jsonb)',

        'public.validate_inventory_measurements(uuid,uuid,integer,uuid,uuid,jsonb,integer)'

    ]

    LOOP

        v_function_oid := to_regprocedure(v_signature);

        IF v_function_oid IS NULL THEN

            RAISE EXCEPTION
                'Required Inventory function missing: %',
                v_signature;

        END IF;


        SELECT

            p.prosecdef,

            p.provolatile,

            p.proconfig,

            p.proacl,

            p.proowner

        INTO v_function

        FROM pg_catalog.pg_proc p

        WHERE p.oid = v_function_oid;


        -- All functions must use invoker privileges.

        IF v_function.prosecdef THEN

            RAISE EXCEPTION
                'Unexpected SECURITY DEFINER function: %',
                v_signature;

        END IF;


        -- All functions must restrict their search path.

        IF NOT (

            'search_path=pg_catalog' = ANY(

                coalesce(
                    v_function.proconfig,
                    ARRAY[]::text[]
                )

            )

        ) THEN

            RAISE EXCEPTION
                'Unsafe function search path: %',
                v_signature;

        END IF;


        -- PUBLIC must not possess execution privileges.

        IF EXISTS (

            SELECT 1

            FROM pg_catalog.aclexplode(

                coalesce(

                    v_function.proacl,

                    pg_catalog.acldefault(
                        'f',
                        v_function.proowner
                    )

                )

            ) AS privileges

            WHERE privileges.grantee = 0

              AND privileges.privilege_type = 'EXECUTE'

        ) THEN

            RAISE EXCEPTION
                'Unexpected PUBLIC execution privilege: %',
                v_signature;

        END IF;


        -- Pure mathematical functions must be immutable.
        -- Measurement validation reads and locks records.

        IF v_signature LIKE
            'public.validate_inventory_measurements(%'
        THEN

            IF v_function.provolatile <> 'v' THEN

                RAISE EXCEPTION
                    'Unexpected measurement validator volatility.';

            END IF;

        ELSE

            IF v_function.provolatile <> 'i' THEN

                RAISE EXCEPTION
                    'Mathematical function is not immutable: %',
                    v_signature;

            END IF;

        END IF;


        v_function_count := v_function_count + 1;

    END LOOP;


    IF v_function_count <> 7 THEN

        RAISE EXCEPTION
            'Unexpected Inventory mathematical function count.';

    END IF;


    RAISE NOTICE
        'PASS: All seven mathematical and measurement functions verified.';

END;
$$;


-- ============================================================
-- SECTION 13: FINAL AUTHORIZATION INTEGRITY
-- ============================================================

DO $$
BEGIN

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

    THEN

        RAISE EXCEPTION
            'Residual Inventory authorization records detected.'

            USING ERRCODE = '55000';

    END IF;


    RAISE NOTICE
        'PASS: All four Inventory authorization tables are empty.';


    RAISE NOTICE
        'PASS: Migration 021 mathematical integrity checks completed.';

END;
$$;


-- ============================================================
-- END OF MIGRATION 021
--
-- OPOSSUM CORE
-- Inventory Formula Precision
--
-- Exact rational arithmetic.
-- Controlled decimal conversion.
-- Single final quantity rounding.
-- Historical measurement records preserved.
-- ============================================================