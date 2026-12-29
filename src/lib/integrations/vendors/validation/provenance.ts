import type { VendorCapability } from "../contracts/connector";
import type { CanonicalVendorProduct, CanonicalVendorProductIdentity, VendorCatalogScope } from "../contracts/product";
import type { CanonicalVendorPricingObservation } from "../contracts/pricing";
import type { CanonicalVendorAvailabilityObservation } from "../contracts/availability";
import type { CanonicalVendorSpecificationObservation } from "../contracts/specifications";
import type { CanonicalVendorDocumentationObservation } from "../contracts/documentation";
import {
    CANONICAL_VENDOR_PROVENANCE_VERSION, type CanonicalVendorProvenance,
    type VendorEvidenceFingerprint, type VendorEvidenceRetention, type VendorObservationKind,
    type VendorProcessingIdentity, type VendorSourceOperation, type VendorProvenancedObservation,
} from "../contracts/provenance";
import {
    optionalVendorField as optional, requiredVendorField as required,
    rejectVendorValue, validateVendorPayload, vendorArray, vendorEnum, vendorLiteral,
    vendorObject, vendorPath, vendorText, vendorTimestamp,
    type VendorDecoder, type VendorValidationResult,
} from "./core";
import { createScopedVendorCatalogDecoder, createVendorProductDecoder, createVendorProductIdentityDecoder } from "./product";
import { compareVendorTimestampInstants, createVendorPricingDecoder, type VendorPricingValidationPolicy } from "./pricing";
import { createVendorAvailabilityDecoder } from "./availability";
import { createVendorSpecificationDecoder } from "./specifications";
import { createVendorDocumentationDecoder } from "./documentation";
import { VENDOR_FINGERPRINT_VERSION, compareVendorFingerprints } from "../provenance/fingerprint";
import { createVendorProductKey } from "../provenance/identity";
import {
    createVendorReplayRecord, classifyVendorObservationReplay,
    type VendorReplayRecord, type VendorReplayDecision, type VendorReplayHistory,
} from "../provenance/replay";

export const VENDOR_PROVENANCE_VALIDATION_VERSION = "1.0.0" as const;
export const VENDOR_NORMALIZATION_ORCHESTRATION_VERSION = "1.0.0" as const;
export const VENDOR_PROVENANCE_VALIDATION_LIMITS = Object.freeze({
    tokenLength: 512, fieldLength: 512, descriptionLength: 2048, transformations: 256,
});
const L = VENDOR_PROVENANCE_VALIDATION_LIMITS;
const kindDecoder = vendorEnum(["product", "pricing", "availability", "specifications", "documentation"] as const);
const capabilityDecoder = vendorEnum([
    "connection-health", "product-search", "product-detail", "category-browse", "pricing",
    "account-pricing", "quantity-pricing", "availability", "warehouse-availability", "lead-time",
    "technical-specifications", "technical-documents", "product-images", "catalog-pagination",
] as const);

/** Opaque tokens only, not paths, URLs, headers or arbitrary request data.
 * This is syntactic screening, not detection of all possible secrets.
 * Trusted adapters must sanitize provenance before calling this boundary.
 */
const token: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: L.tokenLength })(value, path);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(result) || result === "." || result === "..") {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
const metadata: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: L.descriptionLength })(value, path);
    if (result.trim() !== result || /[\u0000-\u001f\u007f]/u.test(result) ||
        /:\/\/|\b(?:bearer\s+|basic\s+[A-Za-z0-9+/=]{8,}|(?:authorization|api[-_ ]?key|access[-_ ]?token|password|secret|cookie)\s*[:=])/iu.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
/** Field labels only; not expressions, URLs or values. */
const field: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: L.fieldLength })(value, path);
    if (!/^[A-Za-z0-9_./~[\]-]+$/u.test(result) || result.startsWith("//") || result.includes("..")) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
const operation: VendorDecoder<VendorSourceOperation> = vendorObject({
    capability: required(capabilityDecoder),
    operationName: required(token),
});
const processing: VendorDecoder<VendorProcessingIdentity> = vendorObject({
    connectorContractVersion: required(token),
    connectorImplementationVersion: required(token),
    normalizationVersion: required(token),
});
const attribution = vendorObject({
    authority: required(vendorEnum(["supplier", "manufacturer", "distributor", "marketplace", "aggregator", "demonstration-provider", "unknown"])),
    channel: required(vendorEnum(["vendor-api", "manufacturer-api", "catalog-feed", "document-reference", "authorized-file-import", "manual-entry", "demonstration-api", "unknown"])),
    sourceName: required(metadata),
    externalSourceId: optional(token),
    operation: required(operation),
});
const request = vendorObject({
    requestId: required(token),
    externalRequestReference: optional(token),
    retrievalBatchId: optional(token),
});
const timingShape = vendorObject({
    retrievedAt: required(vendorTimestamp),
    normalizedAt: required(vendorTimestamp),
    sourceObservedAt: optional(vendorTimestamp),
    sourceUpdatedAt: optional(vendorTimestamp),
    sourcePublishedAt: optional(vendorTimestamp),
});
const timing: VendorDecoder<ReturnType<typeof timingShape>> = (value, path) => {
    const result = timingShape(value, path);
    if (compareVendorTimestampInstants(result.retrievedAt, result.normalizedAt) > 0) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "normalizedAt"));
    }
    // Vendor clocks and source publication/update semantics are independent.
    return result;
};
const sha256: VendorDecoder<string> = (value, path) =>
    typeof value === "string" && /^[a-f0-9]{64}$/u.test(value) ? value : rejectVendorValue("INVALID_FORMAT", path);
export const vendorEvidenceFingerprintDecoder: VendorDecoder<VendorEvidenceFingerprint> = vendorObject({
    algorithm: required(vendorLiteral("sha256")),
    scope: required(vendorEnum(["raw-response-bytes", "canonical-content", "external-document-bytes"])),
    digest: required(sha256),
    fingerprintVersion: required(vendorLiteral(VENDOR_FINGERPRINT_VERSION)),
});
const notRetained = vendorObject({ status: required(vendorLiteral("not-retained")), reason: optional(metadata) });
const fingerprintOnly = vendorObject({ status: required(vendorLiteral("fingerprint-only")), fingerprint: required(vendorEvidenceFingerprintDecoder) });
const retained = vendorObject({ status: required(vendorLiteral("retained")), evidenceReference: required(token), fingerprint: required(vendorEvidenceFingerprintDecoder) });
const unknownRetention = vendorObject({ status: required(vendorLiteral("unknown")) });
export const vendorEvidenceRetentionDecoder: VendorDecoder<VendorEvidenceRetention> = (value, path) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    const statusPath = vendorPath(path, "status");
    const descriptor = Object.getOwnPropertyDescriptor(value, "status");
    if (!descriptor) return rejectVendorValue("MISSING_FIELD", statusPath);
    if (!descriptor.enumerable || !("value" in descriptor)) return rejectVendorValue("INVALID_PAYLOAD", statusPath);
    switch (vendorEnum(["not-retained", "fingerprint-only", "retained", "unknown"])(descriptor.value, statusPath)) {
        case "not-retained": return notRetained(value, path);
        case "fingerprint-only": return fingerprintOnly(value, path);
        case "retained": return retained(value, path);
        case "unknown": return unknownRetention(value, path);
    }
};
const verificationShape = vendorObject({
    sourceStatus: required(vendorEnum(["unverified", "verified", "verification-failed", "not-applicable"])),
    integrityStatus: required(vendorEnum(["not-checked", "digest-matched", "digest-mismatch", "unavailable"])),
    checkedAt: optional(vendorTimestamp),
    verificationReference: optional(token),
});
const normalization = vendorObject({
    completeness: required(vendorEnum(["complete-for-request", "partial", "unknown"])),
    transformations: required(vendorArray(vendorObject({
        kind: required(vendorEnum(["direct-mapping", "format-normalization", "classification-mapping", "identifier-mapping",
            "unit-mapping", "derived-value", "assumption", "redaction", "omission", "unsupported-field"])),
        sourceField: optional(field), canonicalField: optional(field), description: required(metadata),
    }), L.transformations)),
});
const catalogOperations: readonly VendorCapability[] = ["product-detail", "product-search"];
const compatible: Readonly<Record<VendorObservationKind, readonly VendorCapability[]>> = Object.freeze({
    product: catalogOperations,
    pricing: [...catalogOperations, "pricing", "account-pricing", "quantity-pricing"],
    availability: [...catalogOperations, "availability", "warehouse-availability", "lead-time"],
    specifications: [...catalogOperations, "technical-specifications"],
    documentation: [...catalogOperations, "technical-documents", "product-images"],
});

/** Structural provenance validator. Does not attest that claims, retention or
 * verification statements are true. The orchestration boundary below applies
 * a stricter inbound trust policy before a record can be prepared.
 */
export function createVendorProvenanceDecoder(expectedScope: VendorCatalogScope): VendorDecoder<CanonicalVendorProvenance> {
    const shape = vendorObject({
        schemaVersion: required(vendorLiteral(CANONICAL_VENDOR_PROVENANCE_VERSION)),
        scope: required(createScopedVendorCatalogDecoder(expectedScope)),
        observationKind: required(kindDecoder),
        source: required(attribution), processing: required(processing),
        request: required(request), timing: required(timing),
        evidence: required(vendorEvidenceRetentionDecoder),
        verification: required(verificationShape), normalization: required(normalization),
    });
    return (value, path) => {
        const result = shape(value, path);
        if (!compatible[result.observationKind].includes(result.source.operation.capability)) {
            return rejectVendorValue("CONFLICT", [...path, "source", "operation", "capability"]);
        }
        if (result.scope.environment !== "demonstration" &&
            (result.source.authority === "demonstration-provider" || result.source.channel === "demonstration-api")) {
            return rejectVendorValue("CONFLICT", vendorPath(path, "source"));
        }
        const checked = result.verification.sourceStatus === "verified" || result.verification.sourceStatus === "verification-failed" ||
            result.verification.integrityStatus === "digest-matched" || result.verification.integrityStatus === "digest-mismatch";
        if (checked && result.verification.checkedAt === undefined) {
            return rejectVendorValue("MISSING_FIELD", [...path, "verification", "checkedAt"]);
        }
        if ((result.verification.integrityStatus === "digest-matched" || result.verification.integrityStatus === "digest-mismatch") &&
            result.evidence.status !== "retained" && result.evidence.status !== "fingerprint-only") {
            return rejectVendorValue("CONFLICT", [...path, "verification", "integrityStatus"]);
        }
        return result;
    };
}
export function validateCanonicalVendorProvenance(value: unknown, expectedScope: VendorCatalogScope): VendorValidationResult<CanonicalVendorProvenance> {
    return validateVendorPayload(value, createVendorProvenanceDecoder(expectedScope));
}

export interface VendorNormalizationContext {
    /** Trusted server-side configuration, never sourced from the external response. */
    readonly expectedScope: VendorCatalogScope;
    readonly expectedKind: VendorObservationKind;
    readonly expectedOperation: VendorSourceOperation;
    readonly expectedProcessing: VendorProcessingIdentity;
    readonly expectedRequestId: string;
    readonly retrievalEventId: string;
    /** Stable stream discriminator for differing requested quantities, account or destination contexts. */
    readonly observationDiscriminator?: string;
    /** Optional only on product-search; required for product-specific operations. */
    readonly expectedProductIdentity?: CanonicalVendorProductIdentity;
    readonly pricingPolicy: VendorPricingValidationPolicy;
}
type DataByKind = {
    product: CanonicalVendorProduct;
    pricing: CanonicalVendorPricingObservation;
    availability: CanonicalVendorAvailabilityObservation;
    specifications: CanonicalVendorSpecificationObservation;
    documentation: CanonicalVendorDocumentationObservation;
};
type Prepared<K extends VendorObservationKind> = Readonly<{
    schemaVersion: typeof VENDOR_NORMALIZATION_ORCHESTRATION_VERSION;
    kind: K;
    observation: VendorProvenancedObservation<DataByKind[K]>;
    replayRecord: VendorReplayRecord;
    /** ok means validated, not authorized; honor replayDecision.disposition. */
    replayDecision: VendorReplayDecision;
}>;
export type NormalizedVendorObservation = { [K in VendorObservationKind]: Prepared<K> }[VendorObservationKind];

/** Factory snapshots trusted configuration. Input is a connector-mapped
 * canonical envelope, not a raw vendor response or a callable connector.
 * History must be trusted, scoped and chronologically selected by the caller.
 * This does not grant retention, access, verification or persistence.
 */
export function createVendorNormalizationOrchestrator(context: VendorNormalizationContext):
    (value: unknown, history?: VendorReplayHistory) => VendorValidationResult<NormalizedVendorObservation> {
    const expectedScope = context.expectedScope;
    const scopeDecoder = createScopedVendorCatalogDecoder(expectedScope);
    const config = validateVendorPayload(context, vendorObject({
        expectedScope: required(scopeDecoder),
        expectedKind: required(kindDecoder),
        expectedOperation: required(operation),
        expectedProcessing: required(processing),
        expectedRequestId: required(token),
        retrievalEventId: required(token),
        observationDiscriminator: optional(token),
        expectedProductIdentity: optional(createVendorProductIdentityDecoder(expectedScope)),
        pricingPolicy: required(vendorObject({ approvedCurrencyCodes: required(vendorArray(vendorText({ maximumLength: 3 }), 256)) })),
    }));
    if (!config.ok) throw new Error("Invalid trusted vendor normalization context.");
    const c = config.data;
    if (!compatible[c.expectedKind].includes(c.expectedOperation.capability)) {
        throw new Error("Incompatible trusted vendor operation.");
    }
    if (c.expectedOperation.capability !== "product-search" && c.expectedProductIdentity === undefined) {
        throw new Error("Trusted product identity is required for product-specific operations.");
    }
    const expectedProductKey = c.expectedProductIdentity === undefined ? undefined : createVendorProductKey(c.expectedProductIdentity);
    const provenance = createVendorProvenanceDecoder(c.expectedScope);
    const pricing = createVendorPricingDecoder(c.expectedScope, c.pricingPolicy);
    function prepare<K extends VendorObservationKind>(
        kind: K, decoder: VendorDecoder<DataByKind[K]>, identity: (data: DataByKind[K]) => CanonicalVendorProductIdentity,
        updatedAt: (data: DataByKind[K]) => string | undefined = () => undefined,
    ): (value: unknown, history?: VendorReplayHistory) => VendorValidationResult<Prepared<K>> {
        const inbound: VendorDecoder<CanonicalVendorProvenance> = (value, path) => {
            const p = provenance(value, path);
            if (p.observationKind !== kind) return rejectVendorValue("CONFLICT", vendorPath(path, "observationKind"));
            if (p.source.operation.capability !== c.expectedOperation.capability) return rejectVendorValue("CONFLICT", [...path, "source", "operation", "capability"]);
            if (p.source.operation.operationName !== c.expectedOperation.operationName) return rejectVendorValue("CONFLICT", [...path, "source", "operation", "operationName"]);
            if (p.request.requestId !== c.expectedRequestId) return rejectVendorValue("CONFLICT", [...path, "request", "requestId"]);
            for (const key of ["connectorContractVersion", "connectorImplementationVersion", "normalizationVersion"] as const) {
                if (p.processing[key] !== c.expectedProcessing[key]) return rejectVendorValue("CONFLICT", [...path, "processing", key]);
            }
            // No trusted verification or evidence storage service exists here.
            if (p.evidence.status === "retained") return rejectVendorValue("CONFLICT", [...path, "evidence", "status"]);
            if (p.verification.sourceStatus !== "unverified") return rejectVendorValue("CONFLICT", [...path, "verification", "sourceStatus"]);
            if (p.verification.integrityStatus !== "not-checked" && p.verification.integrityStatus !== "unavailable") {
                return rejectVendorValue("CONFLICT", [...path, "verification", "integrityStatus"]);
            }
            if (p.verification.checkedAt !== undefined || p.verification.verificationReference !== undefined) {
                return rejectVendorValue("CONFLICT", vendorPath(path, "verification"));
            }
            return p;
        };
        const envelope = vendorObject({ provenance: required(inbound), data: required(decoder) });
        return (value, history = {}) => {
            const validated = validateVendorPayload(value, (input, path) => {
                const observation = envelope(input, path);
                const productIdentity = identity(observation.data);
                const identityPath = [...path, "data", kind === "product" ? "identity" : "productIdentity"];
                if (expectedProductKey !== undefined && createVendorProductKey(productIdentity) !== expectedProductKey) {
                    return rejectVendorValue("CONFLICT", identityPath);
                }
                const sourceUpdatedAt = updatedAt(observation.data);
                const provenanceUpdatedAt = observation.provenance.timing.sourceUpdatedAt;
                // Only compare the same explicit source field when both are provided.
                if (sourceUpdatedAt !== undefined && provenanceUpdatedAt !== undefined &&
                    compareVendorTimestampInstants(sourceUpdatedAt, provenanceUpdatedAt) !== 0) {
                    return rejectVendorValue("CONFLICT", [...path, "provenance", "timing", "sourceUpdatedAt"]);
                }
                const replayRecord = createVendorReplayRecord({
                    expectedScope: c.expectedScope, productIdentity, observation,
                    retrievalEventId: c.retrievalEventId, observationDiscriminator: c.observationDiscriminator,
                });
                const evidence = observation.provenance.evidence;
                if (evidence.status === "fingerprint-only" && evidence.fingerprint.scope === "canonical-content" &&
                    compareVendorFingerprints(evidence.fingerprint, replayRecord.fingerprint) !== "match") {
                    return rejectVendorValue("CONFLICT", [...path, "provenance", "evidence", "fingerprint"]);
                }
                return Object.freeze({ observation, replayRecord });
            });
            if (!validated.ok) return validated;
            // History mismatch is a trusted lookup/configuration failure; never silently accept.
            const replayDecision = classifyVendorObservationReplay(validated.data.replayRecord, history);
            return Object.freeze({ ok: true, data: Object.freeze({
                schemaVersion: VENDOR_NORMALIZATION_ORCHESTRATION_VERSION, kind,
                observation: validated.data.observation, replayRecord: validated.data.replayRecord, replayDecision,
            }) });
        };
    }
    switch (c.expectedKind) {
        case "product": return prepare("product", createVendorProductDecoder(c.expectedScope), data => data.identity);
        case "pricing": return prepare("pricing", pricing, data => data.productIdentity, data => data.sourceUpdatedAt);
        case "availability": return prepare("availability", createVendorAvailabilityDecoder(c.expectedScope), data => data.productIdentity);
        case "specifications": return prepare("specifications", createVendorSpecificationDecoder(c.expectedScope), data => data.productIdentity, data => data.sourceUpdatedAt);
        case "documentation": return prepare("documentation", createVendorDocumentationDecoder(c.expectedScope), data => data.productIdentity, data => data.sourceUpdatedAt);
    }
}
export function normalizeVendorObservation(
    value: unknown, context: VendorNormalizationContext, history?: VendorReplayHistory,
): VendorValidationResult<NormalizedVendorObservation> {
    return createVendorNormalizationOrchestrator(context)(value, history);
}
