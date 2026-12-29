import {
    serializeVendorCanonicalContent,
    VendorFingerprintError,
} from "../provenance/fingerprint";

export const VENDOR_VALIDATION_VERSION = "1.0.0" as const;

export type VendorValidationPath = readonly (string | number)[];
export type VendorValidationCode =
    | "INVALID_PAYLOAD"
    | "LIMIT_EXCEEDED"
    | "INVALID_TYPE"
    | "MISSING_FIELD"
    | "UNKNOWN_FIELD"
    | "INVALID_VALUE"
    | "INVALID_FORMAT"
    | "OUT_OF_RANGE"
    | "SCOPE_MISMATCH"
    | "CONFLICT";

export interface VendorValidationIssue {
    readonly code: VendorValidationCode;
    /** JSON Pointer. Empty string is the root. */
    readonly path: string;
}

export class VendorValidationError extends Error {
    readonly issue: VendorValidationIssue;

    constructor(code: VendorValidationCode, path: VendorValidationPath) {
        const pointer = path.map(part =>
            "/" + String(part).replace(/~/gu, "~0").replace(/\//gu, "~1"),
        ).join("");
        super("Vendor validation failed: " + code + (pointer ? " at " + pointer : ""));
        this.name = "VendorValidationError";
        this.issue = Object.freeze({ code, path: pointer });
    }
}

export type VendorDecoder<T> = (value: unknown, path: VendorValidationPath) => T;

export type VendorValidationResult<T> =
    | Readonly<{ ok: true; data: T }>
    | Readonly<{ ok: false; issue: VendorValidationIssue }>;

export function rejectVendorValue(
    code: VendorValidationCode,
    path: VendorValidationPath,
): never {
    throw new VendorValidationError(code, path);
}

export function vendorPath(path: VendorValidationPath, part: string | number): VendorValidationPath {
    return [...path, part];
}

/**
 * Public validation boundary. Accept parsed JSON or trusted connector-built
 * data, never executable objects such as JS proxies from an untrusted plugin.
 * Existing canonical serialization rejects accessors, unsupported types,
 * cycles and oversized inputs before a decoder is invoked.
 *
 * Raw input is not logged, retained, or modified. Programming errors in a
 * decoder propagate rather than being disguised as invalid vendor data.
 */
export function validateVendorPayload<T>(
    value: unknown,
    decoder: VendorDecoder<T>,
): VendorValidationResult<T> {
    let snapshot: unknown;
    try {
        snapshot = JSON.parse(serializeVendorCanonicalContent(value)) as unknown;
    } catch (error) {
        if (!(error instanceof VendorFingerprintError)) {
            throw error;
        }
        const code = error.code === "MAXIMUM_DEPTH_EXCEEDED" ||
            error.code === "MAXIMUM_NODES_EXCEEDED" ||
            error.code === "MAXIMUM_BYTES_EXCEEDED"
            ? "LIMIT_EXCEEDED"
            : "INVALID_PAYLOAD";
        return Object.freeze({
            ok: false,
            issue: new VendorValidationError(code, []).issue,
        });
    }

    try {
        return Object.freeze({ ok: true, data: decoder(snapshot, []) });
    } catch (error) {
        if (!(error instanceof VendorValidationError)) {
            throw error;
        }
        return Object.freeze({ ok: false, issue: error.issue });
    }
}

/** Field descriptors are trusted application schema declarations. */
export interface VendorRequiredField<T> {
    readonly optional: false;
    readonly decoder: VendorDecoder<T>;
}
export interface VendorOptionalField<T> {
    readonly optional: true;
    readonly decoder: VendorDecoder<T>;
}

export function requiredVendorField<T>(decoder: VendorDecoder<T>): VendorRequiredField<T> {
    return Object.freeze({ optional: false, decoder });
}
export function optionalVendorField<T>(decoder: VendorDecoder<T>): VendorOptionalField<T> {
    return Object.freeze({ optional: true, decoder });
}

type VendorField = VendorRequiredField<unknown> | VendorOptionalField<unknown>;
type VendorSchema = Readonly<Record<string, VendorField>>;
type FieldOutput<F extends VendorField> = ReturnType<F["decoder"]>;

export type VendorObjectOutput<S extends VendorSchema> = {
    readonly [K in keyof S as S[K]["optional"] extends true ? never : K]: FieldOutput<S[K]>;
} & {
    readonly [K in keyof S as S[K]["optional"] extends true ? K : never]?: FieldOutput<S[K]>;
};

function isSafeObject(value: unknown): value is object {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

/**
 * Decode an exact object shape. Unknown properties never get silently
 * dropped, absent optionals remain absent, and inherited fields never count.
 * The output is a fresh frozen object; nested schema decoders freeze their
 * own outputs. A trusted schema may not define prototype-sensitive names.
 */
export function vendorObject<S extends VendorSchema>(schema: S): VendorDecoder<VendorObjectOutput<S>> {
    const entries = Object.entries(schema);
    const keys = new Set(entries.map(([key]) => key));
    for (const key of keys) {
        if (key === "__proto__" || key === "constructor" || key === "prototype") {
            throw new Error("Unsafe vendor schema field.");
        }
    }
    return (value, path) => {
        if (!isSafeObject(value)) {
            return rejectVendorValue("INVALID_TYPE", path);
        }
        for (const key of Reflect.ownKeys(value)) {
            if (typeof key !== "string" || !keys.has(key)) {
                // Never echo unknown vendor-controlled field names.
                return rejectVendorValue("UNKNOWN_FIELD", path);
            }
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
                return rejectVendorValue("INVALID_PAYLOAD", vendorPath(path, key));
            }
        }
        const output: Record<string, unknown> = {};
        for (const [key, field] of entries) {
            const fieldPath = vendorPath(path, key);
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            if (!descriptor) {
                if (field.optional) {
                    continue;
                }
                return rejectVendorValue("MISSING_FIELD", fieldPath);
            }
            // Explicit undefined is never treated as an omitted field.
            if (descriptor.value === undefined) {
                return rejectVendorValue("INVALID_PAYLOAD", fieldPath);
            }
            output[key] = field.decoder(descriptor.value, fieldPath);
        }
        return Object.freeze(output) as VendorObjectOutput<S>;
    };
}

export function vendorArray<T>(
    item: VendorDecoder<T>,
    maximum = 10000,
    minimum = 0,
): VendorDecoder<readonly T[]> {
    assertBounds(0, minimum);
    assertBounds(minimum, maximum);
    return (value, path) => {
        if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
            return rejectVendorValue("INVALID_TYPE", path);
        }
        if (value.length < minimum || value.length > maximum) {
            return rejectVendorValue("OUT_OF_RANGE", path);
        }
        if (Reflect.ownKeys(value).length !== value.length + 1) {
            return rejectVendorValue("INVALID_PAYLOAD", path);
        }
        const output: T[] = [];
        for (let index = 0; index < value.length; index++) {
            const itemPath = vendorPath(path, index);
            const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
            if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
                return rejectVendorValue("INVALID_PAYLOAD", itemPath);
            }
            output.push(item(descriptor.value, itemPath));
        }
        return Object.freeze(output);
    };
}

function assertBounds(minimum: number, maximum: number): void {
    if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum) || minimum > maximum) {
        throw new Error("Invalid vendor validation bounds.");
    }
}

export interface VendorTextOptions {
    readonly maximumLength?: number;
    readonly allowEmpty?: boolean;
}

export function vendorText(options: VendorTextOptions = {}): VendorDecoder<string> {
    const maximum = options.maximumLength ?? 16384;
    assertBounds(0, maximum);
    const allowEmpty = options.allowEmpty ?? false;
    return (value, path) => {
        if (typeof value !== "string") {
            return rejectVendorValue("INVALID_TYPE", path);
        }
        if (value.length > maximum || (!allowEmpty && value.trim().length === 0)) {
            return rejectVendorValue("OUT_OF_RANGE", path);
        }
        return value;
    };
}

/** Same opaque identifier rules as the verified identity implementation. */
export const vendorIdentifier: VendorDecoder<string> = (value, path) => {
    const text = vendorText({ maximumLength: 512 })(value, path);
    if (text.trim() !== text || /[\u0000-\u001f\u007f]/u.test(text)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return text;
};

export const vendorBoolean: VendorDecoder<boolean> = (value, path) =>
    typeof value === "boolean" ? value : rejectVendorValue("INVALID_TYPE", path);

export function vendorInteger(minimum = 0, maximum = Number.MAX_SAFE_INTEGER): VendorDecoder<number> {
    assertBounds(minimum, maximum);
    return (value, path) => {
        if (typeof value !== "number") {
            return rejectVendorValue("INVALID_TYPE", path);
        }
        if (!Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum || value > maximum) {
            return rejectVendorValue("OUT_OF_RANGE", path);
        }
        return value;
    };
}

export function vendorLiteral<const T extends string>(literal: T): VendorDecoder<T> {
    return (value, path) => value === literal
        ? literal
        : rejectVendorValue("INVALID_VALUE", path);
}

export function vendorEnum<const T extends string>(values: readonly T[]): VendorDecoder<T> {
    const allowed = new Set<string>(values);
    if (allowed.size === 0 || allowed.size !== values.length) {
        throw new Error("Invalid vendor enum schema.");
    }
    return (value, path) => typeof value === "string" && allowed.has(value)
        ? value as T
        : rejectVendorValue("INVALID_VALUE", path);
}

export interface VendorDecimalOptions {
    readonly allowNegative?: boolean;
    readonly strictlyPositive?: boolean;
    readonly maximumIntegerDigits?: number;
    readonly maximumFractionDigits?: number;
}

/**
 * Decimal lexemes are never coerced, rounded, converted to Number, or
 * stripped of zeros. The configured precision ceiling is a validation
 * policy, not a unit or currency conversion.
 */
export function vendorDecimal(options: VendorDecimalOptions = {}): VendorDecoder<string> {
    const integerDigits = options.maximumIntegerDigits ?? 38;
    const fractionDigits = options.maximumFractionDigits ?? 18;
    assertBounds(1, integerDigits);
    assertBounds(0, fractionDigits);
    if (integerDigits > 512 || fractionDigits > 512) {
        throw new Error("Vendor decimal schema exceeds precision ceiling.");
    }
    const allowNegative = options.allowNegative ?? false;
    const strictlyPositive = options.strictlyPositive ?? false;
    return (value, path) => {
        if (typeof value !== "string") {
            return rejectVendorValue("INVALID_TYPE", path);
        }
        if (value.length > integerDigits + fractionDigits + 2) {
            return rejectVendorValue("OUT_OF_RANGE", path);
        }
        const match = /^(-?)([0-9]+)(?:\.([0-9]+))?$/u.exec(value);
        if (!match || match[0] !== value) {
            return rejectVendorValue("INVALID_FORMAT", path);
        }
        const [, sign, integer, fraction = ""] = match;
        if (integer.length > integerDigits || fraction.length > fractionDigits ||
            (sign === "-" && !allowNegative) ||
            (strictlyPositive && (sign === "-" || !/[1-9]/u.test(integer + fraction)))) {
            return rejectVendorValue("OUT_OF_RANGE", path);
        }
        return value;
    };
}

/** Exact comparison within the shared maximum precision; never uses Number. */
export function compareVendorDecimals(left: string, right: string): -1 | 0 | 1 {
    const decoder = vendorDecimal({
        allowNegative: true,
        maximumIntegerDigits: 512,
        maximumFractionDigits: 512,
    });
    const a = decoder(left, []);
    const b = decoder(right, []);
    const scale = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
    function scaled(value: string): bigint {
        const negative = value.startsWith("-");
        const [integer, fraction = ""] = (negative ? value.slice(1) : value).split(".");
        const magnitude = BigInt(integer + fraction.padEnd(scale, "0"));
        return negative ? -magnitude : magnitude;
    }
    const x = scaled(a);
    const y = scaled(b);
    return x < y ? -1 : x > y ? 1 : 0;
}

function validDate(year: number, month: number, day: number): boolean {
    if (year < 1 || month < 1 || month > 12 || day < 1) {
        return false;
    }
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= days[month - 1];
}

/** Date-only source values stay date-only. */
export const vendorDate: VendorDecoder<string> = (value, path) => {
    if (typeof value !== "string") {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/u.exec(value);
    if (!match || match[0] !== value || !validDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return value;
};

/**
 * RFC 3339-style explicit-offset timestamp, with 1-9 fractional digits.
 * Leap seconds and 24:00 are intentionally not accepted. The source
 * offset and fractional precision are preserved without conversion.
 */
export const vendorTimestamp: VendorDecoder<string> = (value, path) => {
    if (typeof value !== "string") {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,9})?(?:Z|[+-]([0-9]{2}):([0-9]{2}))$/u.exec(value);
    if (!match || match[0] !== value ||
        !validDate(Number(match[1]), Number(match[2]), Number(match[3])) ||
        Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59 ||
        (match[7] !== undefined && (Number(match[7]) > 23 || Number(match[8]) > 59))) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return value;
};
