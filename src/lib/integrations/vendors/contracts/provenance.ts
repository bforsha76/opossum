import type { VendorCapability } from "./connector";
import type { VendorCatalogScope } from "./product";

/**
 * Canonical provenance contract.
 *
 * Represents the origin and processing history of external
 * vendor information.
 *
 * Provenance is descriptive evidence. It does not establish
 * authorization, authenticity, engineering approval, or
 * permission to modify internal business records.
 */

export const CANONICAL_VENDOR_PROVENANCE_VERSION =
    "1.0.0" as const;

/**
 * The category of canonical information being observed.
 */

export type VendorObservationKind =
    | "product"
    | "pricing"
    | "availability"
    | "specifications"
    | "documentation";

/**
 * Identifies the type of source responsible for a claim.
 *
 * A source authority classification does not imply that
 * the source or its claims have been independently verified.
 */

export type VendorSourceAuthority =
    | "supplier"
    | "manufacturer"
    | "distributor"
    | "marketplace"
    | "aggregator"
    | "demonstration-provider"
    | "unknown";

/**
 * Describes the mechanism through which evidence originated.
 */

export type VendorSourceChannel =
    | "vendor-api"
    | "manufacturer-api"
    | "catalog-feed"
    | "document-reference"
    | "authorized-file-import"
    | "manual-entry"
    | "demonstration-api"
    | "unknown";

/**
 * Describes the application operation responsible for
 * retrieving external information.
 *
 * Operation names must not contain credentials, signed URLs,
 * authorization headers, query secrets, or raw request bodies.
 */

export interface VendorSourceOperation {
    readonly capability: VendorCapability;
    readonly operationName: string;
}

/**
 * Identifies the attributed external source.
 *
 * Source names and external references are descriptive.
 * They are not internal supplier identities.
 */

export interface VendorSourceAttribution {
    readonly authority: VendorSourceAuthority;
    readonly channel: VendorSourceChannel;
    readonly sourceName: string;
    readonly externalSourceId?: string;
    readonly operation: VendorSourceOperation;
}

/**
 * Connector and normalization software responsible for
 * interpreting the external information.
 */

export interface VendorProcessingIdentity {
    readonly connectorContractVersion: string;
    readonly connectorImplementationVersion: string;
    readonly normalizationVersion: string;
}

/**
 * Separates application request identity from optional
 * identifiers reported by an external service.
 *
 * An external request reference must be sanitized before
 * inclusion in provenance.
 */

export interface VendorRequestAttribution {
    readonly requestId: string;
    readonly externalRequestReference?: string;
    readonly retrievalBatchId?: string;
}

/**
 * Application retrieval and normalization timestamps are
 * independent of vendor-reported timestamps.
 *
 * Source timestamps must not be invented when unavailable.
 */

export interface VendorObservationTiming {
    readonly retrievedAt: string;
    readonly normalizedAt: string;
    readonly sourceObservedAt?: string;
    readonly sourceUpdatedAt?: string;
    readonly sourcePublishedAt?: string;
}

/**
 * Describes the scope of a cryptographic fingerprint.
 *
 * Raw response bytes and normalized content are different
 * evidence domains and must not be treated as interchangeable.
 */

export type VendorEvidenceFingerprintScope =
    | "raw-response-bytes"
    | "canonical-content"
    | "external-document-bytes";

/**
 * A fingerprint records content integrity information.
 *
 * A digest is not proof of source authenticity or
 * authorization.
 *
 * Digest computation and runtime format validation are
 * implemented separately.
 */

export interface VendorEvidenceFingerprint {
    readonly algorithm: "sha256";
    readonly scope: VendorEvidenceFingerprintScope;
    readonly digest: string;
    readonly fingerprintVersion: string;
}

/**
 * Describes whether evidence has been retained.
 *
 * A retained evidence reference is an opaque application
 * reference, not a filesystem path, signed URL, or credential.
 */

export type VendorEvidenceRetention =
    | {
          readonly status: "not-retained";
          readonly reason?: string;
          readonly evidenceReference?: never;
      }
    | {
          readonly status: "fingerprint-only";
          readonly fingerprint: VendorEvidenceFingerprint;
          readonly evidenceReference?: never;
      }
    | {
          readonly status: "retained";
          readonly evidenceReference: string;
          readonly fingerprint: VendorEvidenceFingerprint;
      }
    | {
          readonly status: "unknown";
          readonly evidenceReference?: never;
      };

/**
 * Source verification and integrity verification are
 * separate concerns.
 */

export type VendorSourceVerificationStatus =
    | "unverified"
    | "verified"
    | "verification-failed"
    | "not-applicable";

export type VendorEvidenceIntegrityStatus =
    | "not-checked"
    | "digest-matched"
    | "digest-mismatch"
    | "unavailable";

export interface VendorEvidenceVerification {
    readonly sourceStatus: VendorSourceVerificationStatus;
    readonly integrityStatus: VendorEvidenceIntegrityStatus;
    readonly checkedAt?: string;
    readonly verificationReference?: string;
}

/**
 * Describes how a source field was interpreted during
 * normalization.
 */

export type VendorTransformationKind =
    | "direct-mapping"
    | "format-normalization"
    | "classification-mapping"
    | "identifier-mapping"
    | "unit-mapping"
    | "derived-value"
    | "assumption"
    | "redaction"
    | "omission"
    | "unsupported-field";

/**
 * A transformation disclosure describes processing.
 *
 * It must not include credentials, private account data,
 * raw sensitive values, or arbitrary external payloads.
 */

export interface VendorTransformationDisclosure {
    readonly kind: VendorTransformationKind;
    readonly sourceField?: string;
    readonly canonicalField?: string;
    readonly description: string;
}

/**
 * Describes the completeness of normalized information.
 *
 * Partial observations must not be interpreted as evidence
 * that omitted products, prices, or documents were deleted.
 */

export type VendorObservationCompleteness =
    | "complete-for-request"
    | "partial"
    | "unknown";

export interface VendorNormalizationAttribution {
    readonly completeness: VendorObservationCompleteness;
    readonly transformations:
        readonly VendorTransformationDisclosure[];
}

/**
 * Canonical provenance associated with an external
 * vendor observation.
 *
 * The scope must eventually be established from trusted
 * server-side connection configuration rather than
 * untrusted external payload fields.
 */

export interface CanonicalVendorProvenance {
    readonly schemaVersion:
        typeof CANONICAL_VENDOR_PROVENANCE_VERSION;

    readonly scope: VendorCatalogScope;

    readonly observationKind: VendorObservationKind;

    readonly source: VendorSourceAttribution;

    readonly processing: VendorProcessingIdentity;

    readonly request: VendorRequestAttribution;

    readonly timing: VendorObservationTiming;

    readonly evidence: VendorEvidenceRetention;

    readonly verification: VendorEvidenceVerification;

    readonly normalization: VendorNormalizationAttribution;
}

/**
 * Associates canonical data with its provenance without
 * introducing persistence or operational side effects.
 *
 * Scope consistency, payload validation, observation
 * identity, and replay classification are enforced by
 * subsequent implementation phases.
 */

export interface VendorProvenancedObservation<T> {
    readonly provenance: CanonicalVendorProvenance;
    readonly data: T;
}