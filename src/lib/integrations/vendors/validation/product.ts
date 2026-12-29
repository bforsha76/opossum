import { VENDOR_ENVIRONMENTS } from "../contracts/capabilities";
import type { VendorCatalogPage } from "../contracts/connector";
import {
    CANONICAL_VENDOR_PRODUCT_VERSION,
    type CanonicalVendorClassification,
    type CanonicalVendorProduct,
    type CanonicalVendorProductIdentity,
    type VendorBrandIdentity,
    type VendorCatalogScope,
    type VendorManufacturerIdentity,
    type VendorSourceCategory,
} from "../contracts/product";
import { createVendorNamespaceKey, createVendorProductKey } from "../provenance/identity";
import {
    optionalVendorField as optional,
    requiredVendorField as required,
    rejectVendorValue,
    validateVendorPayload,
    vendorArray,
    vendorEnum,
    vendorIdentifier,
    vendorInteger,
    vendorLiteral,
    vendorObject,
    vendorPath,
    vendorText,
    type VendorDecoder,
    type VendorValidationResult,
} from "./core";

export const VENDOR_PRODUCT_VALIDATION_VERSION = "1.0.0" as const;

/** Initial bounded external-catalog validation policy; not business semantics. */
export const VENDOR_PRODUCT_VALIDATION_LIMITS = Object.freeze({
    nameLength: 512,
    shortDescriptionLength: 4096,
    longDescriptionLength: 65536,
    identifierCount: 256,
    categoryCount: 256,
    categoryPathLength: 64,
    tagCount: 256,
    cursorLength: 4096,
    pageSize: 1000,
});

const name = vendorText({ maximumLength: VENDOR_PRODUCT_VALIDATION_LIMITS.nameLength });

const connectorId: VendorDecoder<string> = (value, path) => {
    const identifier = vendorIdentifier(value, path);
    if (!/^[a-z][a-z0-9-]{1,63}$/u.test(identifier)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return identifier;
};

/** Structural decoder only; not an authentication or authorization check. */
export const vendorCatalogScopeDecoder: VendorDecoder<VendorCatalogScope> = vendorObject({
    workspaceId: required(vendorIdentifier),
    connectionId: required(vendorIdentifier),
    connectorId: required(connectorId),
    environment: required(vendorEnum(VENDOR_ENVIRONMENTS)),
    catalogNamespace: required(vendorIdentifier),
});

/** Bind a decoder to application-supplied trusted connection configuration. */
export function createScopedVendorCatalogDecoder(
    expectedScope: VendorCatalogScope,
): VendorDecoder<VendorCatalogScope> {
    // Invalid trusted configuration is a programming/configuration failure,
    // not a vendor payload rejection; it is intentionally outside the result.
    const configuration = validateVendorPayload(expectedScope, vendorCatalogScopeDecoder);
    if (!configuration.ok) {
        throw new Error("Invalid trusted vendor catalog scope.");
    }
    const expectedKey = createVendorNamespaceKey(configuration.data);
    return (value, path) => {
        const result = vendorCatalogScopeDecoder(value, path);
        if (createVendorNamespaceKey(result) !== expectedKey) {
            return rejectVendorValue("SCOPE_MISMATCH", path);
        }
        return result;
    };
}

export function createVendorProductIdentityDecoder(
    expectedScope: VendorCatalogScope,
): VendorDecoder<CanonicalVendorProductIdentity> {
    return vendorObject({
        scope: required(createScopedVendorCatalogDecoder(expectedScope)),
        externalProductId: required(vendorIdentifier),
        vendorSku: optional(vendorIdentifier),
        externalVariantId: optional(vendorIdentifier),
    });
}

/** Reused by manufacturer/documentation validation; only external metadata. */
export const vendorManufacturerIdentityDecoder: VendorDecoder<VendorManufacturerIdentity> = vendorObject({
    name: required(name),
    externalManufacturerId: optional(vendorIdentifier),
    partNumber: optional(vendorIdentifier),
    modelNumber: optional(vendorIdentifier),
});

export const vendorBrandIdentityDecoder: VendorDecoder<VendorBrandIdentity> = vendorObject({
    name: required(name),
    externalBrandId: optional(vendorIdentifier),
});

/** Source category names, paths and IDs never imply internal material categories. */
export const vendorSourceCategoryDecoder: VendorDecoder<VendorSourceCategory> = vendorObject({
    externalCategoryId: optional(vendorIdentifier),
    name: required(name),
    path: optional(vendorArray(name, VENDOR_PRODUCT_VALIDATION_LIMITS.categoryPathLength)),
});

const identifierDecoder = vendorObject({
    scheme: required(vendorEnum([
        "gtin", "upc", "ean", "isbn", "manufacturer-part-number", "vendor-part-number", "other",
    ])),
    // An opaque identifier validates the contract shape, not an issuing
    // authority, standard-specific checksum, or product equivalence.
    value: required(vendorIdentifier),
    schemeName: optional(name),
});

const classificationShape = vendorObject({
    kind: required(vendorEnum([
        "raw-material", "sheet-material", "hardware", "fastener", "component", "assembly",
        "consumable", "tool", "equipment", "finished-product", "service", "other", "unknown",
    ])),
    basis: required(vendorEnum([
        "vendor-reported", "connector-mapped", "manually-reviewed", "unknown",
    ])),
    sourceCategories: required(vendorArray(vendorSourceCategoryDecoder, VENDOR_PRODUCT_VALIDATION_LIMITS.categoryCount)),
    tags: optional(vendorArray(name, VENDOR_PRODUCT_VALIDATION_LIMITS.tagCount)),
});

const classificationDecoder: VendorDecoder<CanonicalVendorClassification> = (value, path) => {
    const result = classificationShape(value, path);
    // External ingestion must not assert that OPSM users manually reviewed
    // a classification. A future authorized review workflow may do so.
    if (result.basis === "manually-reviewed") {
        return rejectVendorValue("INVALID_VALUE", vendorPath(path, "basis"));
    }
    return result;
};

const descriptionDecoder = vendorObject({
    name: required(name),
    shortDescription: optional(vendorText({
        maximumLength: VENDOR_PRODUCT_VALIDATION_LIMITS.shortDescriptionLength,
        allowEmpty: true,
    })),
    longDescription: optional(vendorText({
        maximumLength: VENDOR_PRODUCT_VALIDATION_LIMITS.longDescriptionLength,
        allowEmpty: true,
    })),
});

/**
 * Canonical external product decoder. No raw vendor field mapping,
 * material registration, engineering approval or authentication occurs here.
 */
export function createVendorProductDecoder(
    expectedScope: VendorCatalogScope,
): VendorDecoder<CanonicalVendorProduct> {
    return vendorObject({
        schemaVersion: required(vendorLiteral(CANONICAL_VENDOR_PRODUCT_VERSION)),
        identity: required(createVendorProductIdentityDecoder(expectedScope)),
        description: required(descriptionDecoder),
        manufacturer: optional(vendorManufacturerIdentityDecoder),
        brand: optional(vendorBrandIdentityDecoder),
        identifiers: required(vendorArray(identifierDecoder, VENDOR_PRODUCT_VALIDATION_LIMITS.identifierCount)),
        classification: required(classificationDecoder),
        lifecycleStatus: required(vendorEnum(["active", "discontinued", "obsolete", "removed", "unknown"])),
    });
}

const cursor: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: VENDOR_PRODUCT_VALIDATION_LIMITS.cursorLength })(value, path);
    if (result.trim() !== result || /[\u0000-\u001f\u007f]/u.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};

function createPageDecoder<T>(item: VendorDecoder<T>): VendorDecoder<VendorCatalogPage<T>> {
    const shape = vendorObject({
        items: required(vendorArray(item, VENDOR_PRODUCT_VALIDATION_LIMITS.pageSize)),
        nextCursor: optional(cursor),
        total: optional(vendorInteger()),
    });
    return (value, path) => {
        const page = shape(value, path);
        if (page.total !== undefined && page.total < page.items.length) {
            return rejectVendorValue("CONFLICT", vendorPath(path, "total"));
        }
        return page;
    };
}

/** Validate exact canonical product pages and reject repeated product identities within a page. */
export function createVendorProductPageDecoder(
    expectedScope: VendorCatalogScope,
): VendorDecoder<VendorCatalogPage<CanonicalVendorProduct>> {
    const shape = createPageDecoder(createVendorProductDecoder(expectedScope));
    return (value, path) => {
        const page = shape(value, path);
        const seen = new Set<string>();
        for (const [index, product] of page.items.entries()) {
            const key = createVendorProductKey(product.identity);
            if (seen.has(key)) {
                return rejectVendorValue("CONFLICT", vendorPath(vendorPath(vendorPath(path, "items"), index), "identity"));
            }
            seen.add(key);
        }
        return page;
    };
}

/**
 * Category pages have no scope field in the existing contract. Their
 * connection association must be established by trusted transport context.
 * Only duplicate explicitly supplied IDs are rejected; names are not IDs.
 */
export const vendorCategoryPageDecoder: VendorDecoder<VendorCatalogPage<VendorSourceCategory>> = (value, path) => {
    const page = createPageDecoder(vendorSourceCategoryDecoder)(value, path);
    const seen = new Set<string>();
    for (const [index, category] of page.items.entries()) {
        const id = category.externalCategoryId;
        if (id === undefined) {
            continue;
        }
        if (seen.has(id)) {
            return rejectVendorValue("CONFLICT", vendorPath(vendorPath(vendorPath(path, "items"), index), "externalCategoryId"));
        }
        seen.add(id);
    }
    return page;
};

export function validateCanonicalVendorProductIdentity(
    value: unknown,
    expectedScope: VendorCatalogScope,
): VendorValidationResult<CanonicalVendorProductIdentity> {
    return validateVendorPayload(value, createVendorProductIdentityDecoder(expectedScope));
}

export function validateCanonicalVendorProduct(
    value: unknown,
    expectedScope: VendorCatalogScope,
): VendorValidationResult<CanonicalVendorProduct> {
    return validateVendorPayload(value, createVendorProductDecoder(expectedScope));
}

export function validateCanonicalVendorProductPage(
    value: unknown,
    expectedScope: VendorCatalogScope,
): VendorValidationResult<VendorCatalogPage<CanonicalVendorProduct>> {
    return validateVendorPayload(value, createVendorProductPageDecoder(expectedScope));
}

export function validateCanonicalVendorCategoryPage(
    value: unknown,
): VendorValidationResult<VendorCatalogPage<VendorSourceCategory>> {
    return validateVendorPayload(value, vendorCategoryPageDecoder);
}
