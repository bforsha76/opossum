import type {
    CanonicalVendorProductIdentity,
    VendorCatalogScope,
} from "../contracts/product";

import type {
    CanonicalVendorProvenance,
    VendorObservationKind,
} from "../contracts/provenance";

import {
    VENDOR_ENVIRONMENTS,
} from "../contracts/capabilities";

/**
 * External vendor observation identity.
 *
 * Identity construction is deterministic and does not
 * establish authentication, authorization, or persistence.
 */

export const VENDOR_OBSERVATION_IDENTITY_VERSION =
    "1.0.0" as const;

export type VendorIdentityErrorCode =
    | "INVALID_SCOPE"
    | "INVALID_IDENTIFIER"
    | "INVALID_ENVIRONMENT"
    | "INVALID_OBSERVATION_KIND"
    | "SCOPE_MISMATCH";

export class VendorIdentityError extends Error {
    readonly code: VendorIdentityErrorCode;

    constructor(
        code: VendorIdentityErrorCode,
        message: string,
    ) {
        super(message);
        this.name = "VendorIdentityError";
        this.code = code;
    }
}

const OBSERVATION_KINDS:
    readonly VendorObservationKind[] = Object.freeze([
        "product",
        "pricing",
        "availability",
        "specifications",
        "documentation",
    ]);

/**
 * An application-assigned retrieval event identifier
 * must remain stable when processing the same event again.
 *
 * Independent retrieval events require distinct identifiers.
 */

export interface VendorObservationIdentityInput {
    readonly productIdentity:
        CanonicalVendorProductIdentity;

    readonly observationKind:
        VendorObservationKind;

    readonly retrievalEventId: string;

    readonly observationDiscriminator?: string;
}

export interface VendorObservationIdentity {
    readonly schemaVersion:
        typeof VENDOR_OBSERVATION_IDENTITY_VERSION;

    readonly namespaceKey: string;

    readonly productKey: string;

    readonly observationKey: string;

    readonly observationKind:
        VendorObservationKind;

    readonly retrievalEventId: string;
}

/**
 * Identifiers are opaque and case-sensitive.
 *
 * Validation does not trim, lowercase, coerce, or
 * otherwise rewrite accepted identifiers.
 */

function assertIdentifier(
    value: unknown,
    field: string,
): asserts value is string {
    if (
        typeof value !== "string" ||
        value.length === 0 ||
        value.length > 512 ||
        value.trim().length === 0 ||
        value.trim() !== value ||
        /[\u0000-\u001f\u007f]/u.test(value)
    ) {
        throw new VendorIdentityError(
            "INVALID_IDENTIFIER",
            `Invalid identity field: ${field}`,
        );
    }
}

/**
 * Validate the namespace fields used in identity
 * construction.
 *
 * This is structural validation only. The caller must
 * obtain workspace and connection scope from trusted
 * server-side configuration.
 */

export function validateVendorCatalogScope(
    scope: VendorCatalogScope,
): void {
    if (
        typeof scope !== "object" ||
        scope === null ||
        Array.isArray(scope)
    ) {
        throw new VendorIdentityError(
            "INVALID_SCOPE",
            "Invalid vendor catalog scope.",
        );
    }

    assertIdentifier(
        scope.workspaceId,
        "workspaceId",
    );

    assertIdentifier(
        scope.connectionId,
        "connectionId",
    );

    assertIdentifier(
        scope.connectorId,
        "connectorId",
    );

    if (
        !/^[a-z][a-z0-9-]{1,63}$/u.test(
            scope.connectorId,
        )
    ) {
        throw new VendorIdentityError(
            "INVALID_IDENTIFIER",
            "Invalid connector identifier.",
        );
    }

    assertIdentifier(
        scope.catalogNamespace,
        "catalogNamespace",
    );

    if (
        !VENDOR_ENVIRONMENTS.includes(
            scope.environment,
        )
    ) {
        throw new VendorIdentityError(
            "INVALID_ENVIRONMENT",
            "Invalid vendor environment.",
        );
    }
}

/**
 * Ordered JSON tuples preserve component boundaries.
 *
 * Unlike delimiter concatenation, a delimiter appearing
 * inside an identifier cannot change tuple boundaries.
 */

export function createVendorNamespaceKey(
    scope: VendorCatalogScope,
): string {
    validateVendorCatalogScope(scope);

    return JSON.stringify([
        "vendor-namespace",
        VENDOR_OBSERVATION_IDENTITY_VERSION,
        scope.workspaceId,
        scope.connectionId,
        scope.connectorId,
        scope.environment,
        scope.catalogNamespace,
    ]);
}

export function assertVendorScopeConsistency(
    expected: VendorCatalogScope,
    actual: VendorCatalogScope,
): void {
    if (
        createVendorNamespaceKey(expected) !==
        createVendorNamespaceKey(actual)
    ) {
        throw new VendorIdentityError(
            "SCOPE_MISMATCH",
            "Vendor catalog scopes do not match.",
        );
    }
}

/**
 * Vendor SKU is deliberately excluded.
 *
 * The external product identifier and optional variant
 * identifier define product identity within its scope.
 */

export function createVendorProductKey(
    identity: CanonicalVendorProductIdentity,
): string {
    if (
        typeof identity !== "object" ||
        identity === null ||
        Array.isArray(identity)
    ) {
        throw new VendorIdentityError(
            "INVALID_IDENTIFIER",
            "Invalid external product identity.",
        );
    }

    const namespaceKey =
        createVendorNamespaceKey(identity.scope);

    assertIdentifier(
        identity.externalProductId,
        "externalProductId",
    );

    if (identity.externalVariantId !== undefined) {
        assertIdentifier(
            identity.externalVariantId,
            "externalVariantId",
        );
    }

    return JSON.stringify([
        "vendor-product",
        VENDOR_OBSERVATION_IDENTITY_VERSION,
        namespaceKey,
        identity.externalProductId,
        identity.externalVariantId ?? null,
    ]);
}

/**
 * Construct an observation identity from an explicitly
 * assigned retrieval event.
 *
 * Content values, retrieval timestamps, vendor SKUs,
 * product names, and content fingerprints are excluded.
 *
 * An optional discriminator separates multiple observations
 * of the same kind and product within one retrieval event.
 */

export function createVendorObservationIdentity(
    input: VendorObservationIdentityInput,
): VendorObservationIdentity {
    if (
        typeof input !== "object" ||
        input === null ||
        Array.isArray(input)
    ) {
        throw new VendorIdentityError(
            "INVALID_IDENTIFIER",
            "Invalid observation identity input.",
        );
    }

    if (
        !OBSERVATION_KINDS.includes(
            input.observationKind,
        )
    ) {
        throw new VendorIdentityError(
            "INVALID_OBSERVATION_KIND",
            "Invalid vendor observation kind.",
        );
    }

    assertIdentifier(
        input.retrievalEventId,
        "retrievalEventId",
    );

    if (
        input.observationDiscriminator !== undefined
    ) {
        assertIdentifier(
            input.observationDiscriminator,
            "observationDiscriminator",
        );
    }

    const productKey =
        createVendorProductKey(
            input.productIdentity,
        );

    const namespaceKey =
        createVendorNamespaceKey(
            input.productIdentity.scope,
        );

    const observationKey = JSON.stringify([
        "vendor-observation",
        VENDOR_OBSERVATION_IDENTITY_VERSION,
        productKey,
        input.observationKind,
        input.retrievalEventId,
        input.observationDiscriminator ?? null,
    ]);

    return Object.freeze({
        schemaVersion:
            VENDOR_OBSERVATION_IDENTITY_VERSION,
        namespaceKey,
        productKey,
        observationKey,
        observationKind:
            input.observationKind,
        retrievalEventId:
            input.retrievalEventId,
    });
}

/**
 * Construct an identity only after checking that product
 * scope and provenance scope agree.
 *
 * The retrieval event identifier remains an explicit
 * application input rather than being inferred from
 * vendor timestamps or external request references.
 */

export function createProvenancedVendorObservationIdentity(
    productIdentity: CanonicalVendorProductIdentity,
    provenance: CanonicalVendorProvenance,
    retrievalEventId: string,
    observationDiscriminator?: string,
): VendorObservationIdentity {
    assertVendorScopeConsistency(
        productIdentity.scope,
        provenance.scope,
    );

    return createVendorObservationIdentity({
        productIdentity,
        observationKind:
            provenance.observationKind,
        retrievalEventId,
        observationDiscriminator,
    });
}