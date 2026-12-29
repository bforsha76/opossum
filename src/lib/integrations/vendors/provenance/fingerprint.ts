import { createHash } from "node:crypto";

import type {
    VendorEvidenceFingerprint,
    VendorEvidenceFingerprintScope,
} from "../contracts/provenance";

/**
 * Deterministic vendor evidence fingerprinting.
 *
 * This module implements an application-specific,
 * versioned canonical serialization format.
 *
 * It is not an implementation of RFC 8785.
 *
 * Fingerprints establish content integrity information,
 * not source authenticity or operational authorization.
 */

export const VENDOR_FINGERPRINT_VERSION =
    "1.0.0" as const;

export const VENDOR_SERIALIZATION_VERSION =
    "1.0.0" as const;

export const VENDOR_SERIALIZATION_LIMITS =
    Object.freeze({
        maximumDepth: 64,
        maximumNodes: 100000,
        maximumBytes: 8 * 1024 * 1024,
    });

export type VendorFingerprintErrorCode =
    | "UNSUPPORTED_VALUE"
    | "INVALID_NUMBER"
    | "INVALID_OBJECT"
    | "INVALID_ARRAY"
    | "CIRCULAR_REFERENCE"
    | "MAXIMUM_DEPTH_EXCEEDED"
    | "MAXIMUM_NODES_EXCEEDED"
    | "MAXIMUM_BYTES_EXCEEDED"
    | "INVALID_FINGERPRINT_SCOPE"
    | "INVALID_FINGERPRINT";

export class VendorFingerprintError extends Error {
    readonly code: VendorFingerprintErrorCode;

    constructor(
        code: VendorFingerprintErrorCode,
        message: string,
    ) {
        super(message);
        this.name = "VendorFingerprintError";
        this.code = code;
    }
}

interface SerializationState {
    readonly ancestors: Set<object>;
    nodes: number;
    bytes: number;
}

function append(
    value: string,
    state: SerializationState,
): string {
    state.bytes += Buffer.byteLength(value, "utf8");

    if (
        state.bytes >
        VENDOR_SERIALIZATION_LIMITS.maximumBytes
    ) {
        throw new VendorFingerprintError(
            "MAXIMUM_BYTES_EXCEEDED",
            "Canonical serialization byte limit exceeded.",
        );
    }

    return value;
}

function serialize(
    value: unknown,
    state: SerializationState,
    depth: number,
): string {
    if (
        depth >
        VENDOR_SERIALIZATION_LIMITS.maximumDepth
    ) {
        throw new VendorFingerprintError(
            "MAXIMUM_DEPTH_EXCEEDED",
            "Canonical serialization depth limit exceeded.",
        );
    }

    state.nodes++;

    if (
        state.nodes >
        VENDOR_SERIALIZATION_LIMITS.maximumNodes
    ) {
        throw new VendorFingerprintError(
            "MAXIMUM_NODES_EXCEEDED",
            "Canonical serialization node limit exceeded.",
        );
    }

    if (value === null) {
        return append("null", state);
    }

    if (typeof value === "string") {
        if (
            value.length >
            VENDOR_SERIALIZATION_LIMITS.maximumBytes
        ) {
            throw new VendorFingerprintError(
                "MAXIMUM_BYTES_EXCEEDED",
                "Canonical string limit exceeded.",
            );
        }

        return append(
            JSON.stringify(value),
            state,
        );
    }

    if (typeof value === "boolean") {
        return append(
            value ? "true" : "false",
            state,
        );
    }

    if (typeof value === "number") {
        if (
            !Number.isFinite(value) ||
            Object.is(value, -0) ||
            (
                Number.isInteger(value) &&
                !Number.isSafeInteger(value)
            )
        ) {
            throw new VendorFingerprintError(
                "INVALID_NUMBER",
                "Unsupported canonical numeric value.",
            );
        }

        return append(
            JSON.stringify(value),
            state,
        );
    }

    if (typeof value !== "object") {
        throw new VendorFingerprintError(
            "UNSUPPORTED_VALUE",
            "Unsupported canonical serialization value.",
        );
    }

    if (state.ancestors.has(value)) {
        throw new VendorFingerprintError(
            "CIRCULAR_REFERENCE",
            "Circular canonical object reference.",
        );
    }

    state.ancestors.add(value);

    try {
        if (Array.isArray(value)) {
            return serializeArray(
                value,
                state,
                depth,
            );
        }

        return serializeObject(
            value,
            state,
            depth,
        );
    }
    finally {
        state.ancestors.delete(value);
    }
}

function serializeArray(
    value: readonly unknown[],
    state: SerializationState,
    depth: number,
): string {
    if (
        Object.getPrototypeOf(value) !==
        Array.prototype
    ) {
        throw new VendorFingerprintError(
            "INVALID_ARRAY",
            "Unsupported array prototype.",
        );
    }

    if (
        value.length >
        VENDOR_SERIALIZATION_LIMITS.maximumNodes
    ) {
        throw new VendorFingerprintError(
            "MAXIMUM_NODES_EXCEEDED",
            "Canonical array limit exceeded.",
        );
    }

    const keys = Reflect.ownKeys(value);

    if (keys.length !== value.length + 1) {
        throw new VendorFingerprintError(
            "INVALID_ARRAY",
            "Sparse or extended arrays are unsupported.",
        );
    }

    const parts: string[] = [
        append("[", state),
    ];

    for (
        let index = 0;
        index < value.length;
        index++
    ) {
        const descriptor =
            Object.getOwnPropertyDescriptor(
                value,
                String(index),
            );

        if (
            descriptor === undefined ||
            !("value" in descriptor) ||
            !descriptor.enumerable
        ) {
            throw new VendorFingerprintError(
                "INVALID_ARRAY",
                "Invalid canonical array element.",
            );
        }

        if (index > 0) {
            parts.push(
                append(",", state),
            );
        }

        parts.push(
            serialize(
                descriptor.value,
                state,
                depth + 1,
            ),
        );
    }

    parts.push(
        append("]", state),
    );

    return parts.join("");
}

function serializeObject(
    value: object,
    state: SerializationState,
    depth: number,
): string {
    const prototype =
        Object.getPrototypeOf(value);

    if (
        prototype !== Object.prototype &&
        prototype !== null
    ) {
        throw new VendorFingerprintError(
            "INVALID_OBJECT",
            "Unsupported canonical object prototype.",
        );
    }

    const ownKeys = Reflect.ownKeys(value);

    if (
        ownKeys.length >
        VENDOR_SERIALIZATION_LIMITS.maximumNodes
    ) {
        throw new VendorFingerprintError(
            "MAXIMUM_NODES_EXCEEDED",
            "Canonical object property limit exceeded.",
        );
    }

    const keys: string[] = [];

    for (const key of ownKeys) {
        if (typeof key !== "string") {
            throw new VendorFingerprintError(
                "INVALID_OBJECT",
                "Symbol object keys are unsupported.",
            );
        }

        keys.push(key);
    }

    keys.sort();

    const parts: string[] = [
        append("{", state),
    ];

    for (
        let index = 0;
        index < keys.length;
        index++
    ) {
        const key = keys[index];

        const descriptor =
            Object.getOwnPropertyDescriptor(
                value,
                key,
            );

        if (
            descriptor === undefined ||
            !descriptor.enumerable ||
            !("value" in descriptor)
        ) {
            throw new VendorFingerprintError(
                "INVALID_OBJECT",
                "Accessors and hidden properties are unsupported.",
            );
        }

        if (index > 0) {
            parts.push(
                append(",", state),
            );
        }

        parts.push(
            append(
                JSON.stringify(key),
                state,
            ),
        );

        parts.push(
            append(":", state),
        );

        parts.push(
            serialize(
                descriptor.value,
                state,
                depth + 1,
            ),
        );
    }

    parts.push(
        append("}", state),
    );

    return parts.join("");
}

/**
 * Serialize supported JSON-compatible data.
 *
 * Object property order is normalized.
 * Array order is preserved.
 * Undefined values and unsupported objects are rejected.
 *
 * Decimal strings and Unicode strings are preserved
 * without semantic normalization.
 */

export function serializeVendorCanonicalContent(
    value: unknown,
): string {
    return serialize(
        value,
        {
            ancestors: new Set<object>(),
            nodes: 0,
            bytes: 0,
        },
        0,
    );
}

function assertFingerprintScope(
    scope: unknown,
): asserts scope is VendorEvidenceFingerprintScope {
    if (
        scope !== "raw-response-bytes" &&
        scope !== "canonical-content" &&
        scope !== "external-document-bytes"
    ) {
        throw new VendorFingerprintError(
            "INVALID_FINGERPRINT_SCOPE",
            "Invalid vendor evidence fingerprint scope.",
        );
    }
}

/**
 * Domain-separated SHA-256.
 *
 * The digest includes a versioned evidence-domain prefix.
 * It is not the conventional SHA-256 of the source bytes
 * alone.
 */

function fingerprintBytes(
    bytes: Uint8Array,
    scope: VendorEvidenceFingerprintScope,
): VendorEvidenceFingerprint {
    assertFingerprintScope(scope);

    if (
        bytes.byteLength >
        VENDOR_SERIALIZATION_LIMITS.maximumBytes
    ) {
        throw new VendorFingerprintError(
            "MAXIMUM_BYTES_EXCEEDED",
            "Vendor evidence byte limit exceeded.",
        );
    }

    const prefix = JSON.stringify([
        "opossum-vendor-evidence",
        VENDOR_FINGERPRINT_VERSION,
        scope,
        scope === "canonical-content"
            ? VENDOR_SERIALIZATION_VERSION
            : null,
    ]);

    const digest = createHash("sha256")
        .update(prefix, "utf8")
        .update("\u0000", "utf8")
        .update(bytes)
        .digest("hex");

    return Object.freeze({
        algorithm: "sha256",
        scope,
        digest,
        fingerprintVersion:
            VENDOR_FINGERPRINT_VERSION,
    });
}

export function createVendorCanonicalFingerprint(
    value: unknown,
): VendorEvidenceFingerprint {
    const serialized =
        serializeVendorCanonicalContent(value);

    return fingerprintBytes(
        Buffer.from(serialized, "utf8"),
        "canonical-content",
    );
}

export function createVendorRawEvidenceFingerprint(
    bytes: Uint8Array,
    scope:
        | "raw-response-bytes"
        | "external-document-bytes",
): VendorEvidenceFingerprint {
    if (
        scope !== "raw-response-bytes" &&
        scope !== "external-document-bytes"
    ) {
        throw new VendorFingerprintError(
            "INVALID_FINGERPRINT_SCOPE",
            "Invalid raw evidence fingerprint scope.",
        );
    }

    if (!(bytes instanceof Uint8Array)) {
        throw new VendorFingerprintError(
            "UNSUPPORTED_VALUE",
            "Raw evidence must be supplied as bytes.",
        );
    }

    return fingerprintBytes(
        bytes,
        scope,
    );
}

/**
 * Validate the supported fingerprint representation.
 *
 * This validates metadata and digest format only.
 * It does not independently verify the underlying bytes.
 */

export function validateVendorFingerprint(
    fingerprint: VendorEvidenceFingerprint,
): void {
    if (
        typeof fingerprint !== "object" ||
        fingerprint === null ||
        fingerprint.algorithm !== "sha256" ||
        fingerprint.fingerprintVersion !==
            VENDOR_FINGERPRINT_VERSION ||
        typeof fingerprint.digest !== "string" ||
        !/^[a-f0-9]{64}$/u.test(
            fingerprint.digest,
        )
    ) {
        throw new VendorFingerprintError(
            "INVALID_FINGERPRINT",
            "Invalid vendor evidence fingerprint.",
        );
    }

    assertFingerprintScope(
        fingerprint.scope,
    );
}

export type VendorFingerprintComparison =
    | "match"
    | "different"
    | "incomparable-scope";

/**
 * Compare supported fingerprints without confusing
 * different evidence domains.
 */

export function compareVendorFingerprints(
    left: VendorEvidenceFingerprint,
    right: VendorEvidenceFingerprint,
): VendorFingerprintComparison {
    validateVendorFingerprint(left);
    validateVendorFingerprint(right);

    if (left.scope !== right.scope) {
        return "incomparable-scope";
    }

    return left.digest === right.digest
        ? "match"
        : "different";
}