/**
 * OPOSSUM CORE
 * Optimized Processes & Smart Management
 *
 * VC.4B.1 - Canonical Vendor Product Identity
 * and Classification Contracts
 *
 * External catalog representation only.
 *
 * These contracts do not authorize material registration,
 * inventory adjustments, purchasing or estimate changes.
 */

import type {
    VendorEnvironment
} from "./connector";

export const CANONICAL_VENDOR_PRODUCT_VERSION =
    "1.0.0" as const;

/**
 * Scope of an external catalog observation.
 *
 * Workspace and connection identifiers must eventually
 * originate from trusted server-side configuration.
 */
export interface VendorCatalogScope {
    readonly workspaceId: string;
    readonly connectionId: string;
    readonly connectorId: string;
    readonly environment: VendorEnvironment;
    readonly catalogNamespace: string;
}

/**
 * External product identity.
 *
 * External product IDs and vendor SKUs are opaque
 * source identifiers, not internal material identities.
 */
export interface CanonicalVendorProductIdentity {
    readonly scope: VendorCatalogScope;
    readonly externalProductId: string;
    readonly vendorSku?: string;
    readonly externalVariantId?: string;
}

/**
 * Manufacturer identity is distinct from vendor identity
 * and marketed brand identity.
 *
 * Manufacturer part numbers are matching evidence,
 * not automatic material reconciliation authority.
 */
export interface VendorManufacturerIdentity {
    readonly name: string;
    readonly externalManufacturerId?: string;
    readonly partNumber?: string;
    readonly modelNumber?: string;
}

export interface VendorBrandIdentity {
    readonly name: string;
    readonly externalBrandId?: string;
}

export type VendorProductIdentifierScheme =
    | "gtin"
    | "upc"
    | "ean"
    | "isbn"
    | "manufacturer-part-number"
    | "vendor-part-number"
    | "other";

export interface VendorProductIdentifier {
    readonly scheme: VendorProductIdentifierScheme;
    readonly value: string;
    readonly schemeName?: string;
}

/**
 * Classification supplied by the external catalog.
 *
 * Source classification is not automatically accepted
 * as an OPOSSUM material category.
 */
export interface VendorSourceCategory {
    readonly externalCategoryId?: string;
    readonly name: string;
    readonly path?: readonly string[];
}

/**
 * Proposed broad classification vocabulary.
 *
 * Classification may remain unknown until sufficient
 * evidence is available.
 */
export type CanonicalVendorProductKind =
    | "raw-material"
    | "sheet-material"
    | "hardware"
    | "fastener"
    | "component"
    | "assembly"
    | "consumable"
    | "tool"
    | "equipment"
    | "finished-product"
    | "service"
    | "other"
    | "unknown";

export type VendorClassificationBasis =
    | "vendor-reported"
    | "connector-mapped"
    | "manually-reviewed"
    | "unknown";

export interface CanonicalVendorClassification {
    readonly kind: CanonicalVendorProductKind;
    readonly basis: VendorClassificationBasis;
    readonly sourceCategories:
        readonly VendorSourceCategory[];
    readonly tags?: readonly string[];
}

/**
 * External lifecycle status only.
 *
 * Discontinued or removed vendor products must not
 * automatically archive or delete internal records.
 */
export type VendorProductLifecycleStatus =
    | "active"
    | "discontinued"
    | "obsolete"
    | "removed"
    | "unknown";

/**
 * Vendor-reported descriptive information.
 *
 * Description fields are untrusted external content.
 * They must not be interpreted as executable instructions
 * or engineering-approved specifications.
 */
export interface CanonicalVendorProductDescription {
    readonly name: string;
    readonly shortDescription?: string;
    readonly longDescription?: string;
}

/**
 * Canonical external product representation.
 *
 * Pricing, availability, dimensional specifications,
 * technical documents and provenance are defined in
 * subsequent contract phases.
 *
 * This representation intentionally contains no
 * internal material ID, inventory balance or purchase
 * authorization.
 */
export interface CanonicalVendorProduct {
    readonly schemaVersion:
        typeof CANONICAL_VENDOR_PRODUCT_VERSION;

    readonly identity:
        CanonicalVendorProductIdentity;

    readonly description:
        CanonicalVendorProductDescription;

    readonly manufacturer?:
        VendorManufacturerIdentity;

    readonly brand?:
        VendorBrandIdentity;

    readonly identifiers:
        readonly VendorProductIdentifier[];

    readonly classification:
        CanonicalVendorClassification;

    readonly lifecycleStatus:
        VendorProductLifecycleStatus;
}

/**
 * Evidence that may support future reconciliation.
 *
 * Evidence alone does not establish product equivalence.
 */
export type VendorIdentityEvidenceKind =
    | "manufacturer-part-number"
    | "standard-product-identifier"
    | "vendor-sku"
    | "product-name"
    | "manufacturer-name"
    | "brand-name"
    | "classification"
    | "manual-review";

export interface VendorIdentityEvidence {
    readonly kind: VendorIdentityEvidenceKind;
    readonly value: string;
}

/**
 * Proposed reconciliation states.
 *
 * No state transition or material mapping is implemented
 * by this contract.
 */
export type VendorProductReconciliationStatus =
    | "unreviewed"
    | "candidate-match"
    | "ambiguous-match"
    | "no-match"
    | "approved-match"
    | "rejected-match";

export interface VendorProductMatchCandidate {
    readonly externalIdentity:
        CanonicalVendorProductIdentity;

    readonly candidateMaterialId: string;

    readonly evidence:
        readonly VendorIdentityEvidence[];
}