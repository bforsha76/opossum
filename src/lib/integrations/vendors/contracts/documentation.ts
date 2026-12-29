/**
 * OPOSSUM CORE
 * Optimized Processes & Smart Management
 *
 * VC.4B.5 - Canonical Manufacturer Information
 * and Technical Documentation Contracts
 *
 * External document references only.
 *
 * No document retrieval, execution, ingestion,
 * engineering approval or certification verification
 * is authorized by these contracts.
 */

import type {
    CanonicalVendorProductIdentity,
    VendorManufacturerIdentity,
    VendorBrandIdentity
} from "./product";

export const CANONICAL_VENDOR_DOCUMENTATION_VERSION =
    "1.0.0" as const;

/**
 * External organization roles must remain distinct.
 *
 * A distributor is not automatically a manufacturer.
 */
export type VendorOrganizationRole =
    | "manufacturer"
    | "brand-owner"
    | "distributor"
    | "authorized-reseller"
    | "document-publisher"
    | "certification-body"
    | "testing-laboratory"
    | "other"
    | "unknown";

export interface VendorOrganizationReference {
    readonly name: string;

    readonly externalOrganizationId?: string;

    readonly role:
        VendorOrganizationRole;

    readonly countryCode?: string;

    readonly websiteReference?: string;
}

/**
 * Organization contact references are untrusted
 * external metadata.
 *
 * No communication or external navigation is authorized.
 */
export interface VendorManufacturerContactReference {
    readonly department?:
        | "technical-support"
        | "customer-service"
        | "sales"
        | "engineering"
        | "warranty"
        | "other"
        | "unknown";

    readonly publicWebsiteReference?: string;

    readonly publicEmailReference?: string;

    readonly publicTelephoneReference?: string;
}

export interface VendorManufacturerProductFamily {
    readonly externalFamilyId?: string;

    readonly name: string;

    readonly series?: string;

    readonly description?: string;
}

export interface VendorManufacturerInformation {
    readonly identity:
        VendorManufacturerIdentity;

    readonly brand?:
        VendorBrandIdentity;

    readonly organization?:
        VendorOrganizationReference;

    readonly productFamily?:
        VendorManufacturerProductFamily;

    readonly contacts?:
        readonly VendorManufacturerContactReference[];

    readonly countryOfManufacture?: string;

    readonly sourceDescription?: string;
}

/**
 * Document classification does not establish
 * document authenticity or engineering suitability.
 */
export type VendorTechnicalDocumentKind =
    | "technical-data-sheet"
    | "product-specification"
    | "dimensional-drawing"
    | "engineering-drawing"
    | "cad-model"
    | "bim-model"
    | "installation-instructions"
    | "assembly-instructions"
    | "fabrication-instructions"
    | "machining-instructions"
    | "drilling-pattern"
    | "maintenance-instructions"
    | "operation-manual"
    | "safety-data-sheet"
    | "hazard-documentation"
    | "environmental-product-declaration"
    | "material-declaration"
    | "certificate"
    | "test-report"
    | "compliance-declaration"
    | "warranty"
    | "product-catalog"
    | "finish-sample"
    | "product-image"
    | "texture"
    | "other"
    | "unknown";

export type VendorDocumentFormat =
    | "pdf"
    | "html"
    | "txt"
    | "docx"
    | "xlsx"
    | "csv"
    | "json"
    | "xml"
    | "dwg"
    | "dxf"
    | "step"
    | "iges"
    | "stl"
    | "sat"
    | "ipt"
    | "iam"
    | "ifc"
    | "rfa"
    | "rvt"
    | "obj"
    | "gltf"
    | "glb"
    | "png"
    | "jpeg"
    | "webp"
    | "tiff"
    | "svg"
    | "zip"
    | "other"
    | "unknown";

/**
 * Source format and media type are vendor claims.
 *
 * Actual content type must be independently
 * verified before any future ingestion.
 */
export interface VendorDocumentFormatInformation {
    readonly format:
        VendorDocumentFormat;

    readonly sourceMediaType?: string;

    readonly sourceFileName?: string;

    readonly reportedSizeBytes?: number;
}

export type VendorDocumentAccess =
    | "public"
    | "account-restricted"
    | "license-restricted"
    | "request-required"
    | "unavailable"
    | "unknown";

/**
 * External references are inert metadata.
 *
 * No URL is trusted or authorized for retrieval
 * merely because it appears in this contract.
 *
 * Credentials and signed access tokens must not
 * be persisted in document references.
 */
export type VendorDocumentLocator =
    | {
          readonly kind: "external-url";

          readonly url: string;
      }
    | {
          readonly kind: "vendor-document-id";

          readonly externalDocumentId: string;
      }
    | {
          readonly kind: "request-required";

          readonly sourceInstructions?: string;
      }
    | {
          readonly kind: "unknown";
      };

export interface VendorExternalDocumentIdentity {
    readonly externalDocumentId: string;

    readonly documentNumber?: string;

    readonly externalRevisionId?: string;
}

export type VendorDocumentLifecycleStatus =
    | "current"
    | "superseded"
    | "withdrawn"
    | "expired"
    | "unknown";

/**
 * External document revisions must not replace
 * approved internal engineering revisions.
 */
export interface VendorDocumentRevisionInformation {
    readonly revisionLabel?: string;

    readonly publishedAt?: string;

    readonly effectiveFrom?: string;

    readonly effectiveUntil?: string;

    readonly sourceUpdatedAt?: string;

    readonly supersedes?:
        readonly VendorExternalDocumentIdentity[];

    readonly lifecycleStatus:
        VendorDocumentLifecycleStatus;
}

/**
 * Applicability may be narrower than an entire
 * manufacturer product family.
 */
export type VendorDocumentApplicability =
    | {
          readonly kind: "product";

          readonly productIdentity:
              CanonicalVendorProductIdentity;
      }
    | {
          readonly kind: "product-variant";

          readonly productIdentity:
              CanonicalVendorProductIdentity;

          readonly externalVariantId: string;
      }
    | {
          readonly kind: "manufacturer-part-number";

          readonly manufacturerName: string;

          readonly partNumber: string;
      }
    | {
          readonly kind: "product-family";

          readonly manufacturerName: string;

          readonly externalFamilyId?: string;

          readonly familyName: string;
      }
    | {
          readonly kind: "unspecified";
      };

/**
 * A vendor-provided digest is a source claim.
 *
 * It is not evidence that OPOSSUM has downloaded,
 * inspected or authenticated the document.
 */
export interface VendorReportedDocumentDigest {
    readonly algorithm:
        | "sha256"
        | "sha384"
        | "sha512"
        | "other";

    readonly value: string;

    readonly sourceAlgorithmName?: string;
}

export interface VendorDocumentUsageInformation {
    readonly access:
        VendorDocumentAccess;

    readonly licenseReference?: string;

    readonly copyrightNotice?: string;

    readonly usageRestrictions?: string;
}

export interface VendorTechnicalDocumentReference {
    readonly identity:
        VendorExternalDocumentIdentity;

    readonly kind:
        VendorTechnicalDocumentKind;

    readonly title: string;

    readonly description?: string;

    readonly publisher?:
        VendorOrganizationReference;

    readonly format:
        VendorDocumentFormatInformation;

    readonly locator:
        VendorDocumentLocator;

    readonly revision:
        VendorDocumentRevisionInformation;

    readonly applicability:
        readonly VendorDocumentApplicability[];

    readonly languageTags?:
        readonly string[];

    readonly usage:
        VendorDocumentUsageInformation;

    readonly reportedDigests?:
        readonly VendorReportedDocumentDigest[];
}

/**
 * Compliance and certification claims are external
 * observations, not project compliance determinations.
 */
export type VendorComplianceClaimKind =
    | "third-party-certification"
    | "manufacturer-declaration"
    | "supplier-declaration"
    | "laboratory-test"
    | "environmental-declaration"
    | "regulatory-compliance"
    | "material-content"
    | "other"
    | "unknown";

export type VendorReportedCertificationStatus =
    | "reported-active"
    | "reported-expired"
    | "reported-suspended"
    | "reported-withdrawn"
    | "unknown";

export interface VendorComplianceClaim {
    readonly externalClaimId?: string;

    readonly kind:
        VendorComplianceClaimKind;

    readonly schemeName: string;

    readonly standardReference?: string;

    readonly standardEdition?: string;

    readonly certificateNumber?: string;

    readonly issuingOrganization?:
        VendorOrganizationReference;

    readonly claimedScope?: string;

    readonly jurisdiction?: string;

    readonly issuedAt?: string;

    readonly validFrom?: string;

    readonly validUntil?: string;

    readonly reportedStatus:
        VendorReportedCertificationStatus;

    readonly applicability:
        readonly VendorDocumentApplicability[];

    readonly supportingDocuments:
        readonly VendorExternalDocumentIdentity[];

    /**
     * External claims enter the system unverified.
     *
     * Trusted verification records will be maintained
     * separately in a future implementation.
     */
    readonly verificationStatus: "unverified";
}

/**
 * This observation contains external metadata only.
 *
 * It intentionally excludes document binary content,
 * internal drawing IDs, internal revision IDs,
 * engineering approvals and execution instructions.
 */
export interface CanonicalVendorDocumentationObservation {
    readonly schemaVersion:
        typeof CANONICAL_VENDOR_DOCUMENTATION_VERSION;

    readonly productIdentity:
        CanonicalVendorProductIdentity;

    readonly observedAt: string;

    readonly sourceUpdatedAt?: string;

    readonly manufacturer?:
        VendorManufacturerInformation;

    readonly documents:
        readonly VendorTechnicalDocumentReference[];

    readonly complianceClaims:
        readonly VendorComplianceClaim[];
}

/**
 * Future document evaluation states.
 *
 * No document evaluation or ingestion algorithm
 * is implemented by this contract.
 */
export type VendorDocumentEvaluationStatus =
    | "reference-only"
    | "retrieval-authorization-required"
    | "access-restricted"
    | "license-review-required"
    | "unsupported-format"
    | "content-verification-required"
    | "security-review-required"
    | "applicability-review-required"
    | "revision-review-required"
    | "engineering-review-required"
    | "unavailable"
    | "insufficient-information";