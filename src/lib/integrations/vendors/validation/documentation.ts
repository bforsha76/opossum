import {
    CANONICAL_VENDOR_DOCUMENTATION_VERSION,
    type CanonicalVendorDocumentationObservation,
    type VendorExternalDocumentIdentity,
    type VendorDocumentLocator,
    type VendorDocumentApplicability,
    type VendorTechnicalDocumentReference,
    type VendorComplianceClaim,
    type VendorReportedDocumentDigest,
    type VendorManufacturerInformation,
    type VendorOrganizationReference,
} from "../contracts/documentation";
import type { VendorCatalogScope } from "../contracts/product";
import {
    optionalVendorField as optional, requiredVendorField as required,
    rejectVendorValue, validateVendorPayload, vendorArray, vendorDate,
    vendorEnum, vendorIdentifier, vendorInteger, vendorLiteral, vendorObject,
    vendorPath, vendorText, vendorTimestamp,
    type VendorDecoder, type VendorValidationPath, type VendorValidationResult,
} from "./core";
import { compareVendorTimestampInstants } from "./pricing";
import {
    createVendorProductIdentityDecoder, vendorBrandIdentityDecoder,
    vendorManufacturerIdentityDecoder,
} from "./product";

export const VENDOR_DOCUMENTATION_VALIDATION_VERSION = "1.0.0" as const;
export const VENDOR_DOCUMENTATION_VALIDATION_LIMITS = Object.freeze({
    documents: 256, claims: 256, applicability: 128, references: 128,
    contacts: 64, languages: 32, digests: 16,
    nameLength: 512, textLength: 16384, urlLength: 4096,
});
const L = VENDOR_DOCUMENTATION_VALIDATION_LIMITS;
const name = vendorText({ maximumLength: L.nameLength });
const text = vendorText({ maximumLength: L.textLength, allowEmpty: true });

function cleanReference(maximumLength: number): VendorDecoder<string> {
    const decoder = vendorText({ maximumLength });
    return (value, path) => {
        const result = decoder(value, path);
        if (result.trim() !== result || /[\u0000-\u001f\u007f]/u.test(result)) {
            return rejectVendorValue("INVALID_FORMAT", path);
        }
        return result;
    };
}
const shortReference = cleanReference(512);

/**
 * Inert reference syntax policy only. No DNS resolution, HTTP request,
 * download, navigation, hostname authorization, or content verification.
 * Reject all query strings/fragments rather than guessing which parameters
 * contain access tokens. Adapters must exclude credentials even in URL paths.
 */
export const vendorExternalHttpsReferenceDecoder: VendorDecoder<string> = (value, path) => {
    const result = cleanReference(L.urlLength)(value, path);
    if (!result.startsWith("https://") || /[\s\\?#]/u.test(result) ||
        /%(?:0[0-9a-f]|1[0-9a-f]|7f)/iu.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    const authority = result.slice("https://".length).split("/")[0];
    if (!authority || authority.includes("@") || authority.includes("%")) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    let parsed: URL;
    try {
        parsed = new URL(result);
    } catch {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    const host = parsed.hostname.toLowerCase();
    // Refuse obvious local/non-domain references. A syntactically valid
    // domain can still resolve to a private address: future retrieval must
    // perform its own independent allowlist and network checks.
    if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
        parsed.search || parsed.hash || !host.includes(".") ||
        host.endsWith(".") || /^(?:\d{1,3}\.){3}\d{1,3}$/u.test(host) ||
        host.startsWith("[") || host === "localhost" ||
        host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};

const countryCode: VendorDecoder<string> = (value, path) => {
    if (typeof value !== "string") {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    if (value.length !== 2 || !/^[A-Z]{2}$/u.test(value)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return value;
};

export const vendorOrganizationReferenceDecoder: VendorDecoder<VendorOrganizationReference> = vendorObject({
    name: required(name),
    externalOrganizationId: optional(vendorIdentifier),
    role: required(vendorEnum([
        "manufacturer", "brand-owner", "distributor", "authorized-reseller", "document-publisher",
        "certification-body", "testing-laboratory", "other", "unknown",
    ])),
    countryCode: optional(countryCode),
    websiteReference: optional(vendorExternalHttpsReferenceDecoder),
});

const emailReference: VendorDecoder<string> = (value, path) => {
    const result = shortReference(value, path);
    // Minimal syntax only; no mailbox verification or communication.
    if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
const contact = vendorObject({
    department: optional(vendorEnum([
        "technical-support", "customer-service", "sales", "engineering", "warranty", "other", "unknown",
    ])),
    publicWebsiteReference: optional(vendorExternalHttpsReferenceDecoder),
    publicEmailReference: optional(emailReference),
    publicTelephoneReference: optional(shortReference),
});
const productFamily = vendorObject({
    externalFamilyId: optional(vendorIdentifier),
    name: required(name),
    series: optional(name),
    description: optional(text),
});
const manufacturerShape = vendorObject({
    identity: required(vendorManufacturerIdentityDecoder),
    brand: optional(vendorBrandIdentityDecoder),
    organization: optional(vendorOrganizationReferenceDecoder),
    productFamily: optional(productFamily),
    contacts: optional(vendorArray(contact, L.contacts)),
    countryOfManufacture: optional(countryCode),
    sourceDescription: optional(text),
});
export const vendorManufacturerInformationDecoder: VendorDecoder<VendorManufacturerInformation> = (value, path) => {
    const result = manufacturerShape(value, path);
    if (result.organization !== undefined &&
        result.organization.role !== "manufacturer" && result.organization.role !== "unknown") {
        return rejectVendorValue("CONFLICT", vendorPath(vendorPath(path, "organization"), "role"));
    }
    return result;
};

function readKind<T extends string>(
    value: unknown, path: VendorValidationPath, choices: readonly T[],
): T {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    const kindPath = vendorPath(path, "kind");
    const descriptor = Object.getOwnPropertyDescriptor(value, "kind");
    if (!descriptor) {
        return rejectVendorValue("MISSING_FIELD", kindPath);
    }
    if (!descriptor.enumerable || !("value" in descriptor)) {
        return rejectVendorValue("INVALID_PAYLOAD", kindPath);
    }
    return vendorEnum(choices)(descriptor.value, kindPath);
}

const externalUrl = vendorObject({
    kind: required(vendorLiteral("external-url")),
    url: required(vendorExternalHttpsReferenceDecoder),
});
const documentId = vendorObject({
    kind: required(vendorLiteral("vendor-document-id")),
    externalDocumentId: required(vendorIdentifier),
});
const requestRequired = vendorObject({
    kind: required(vendorLiteral("request-required")),
    sourceInstructions: optional(text),
});
const unknownLocator = vendorObject({ kind: required(vendorLiteral("unknown")) });
export const vendorDocumentLocatorDecoder: VendorDecoder<VendorDocumentLocator> = (value, path) => {
    switch (readKind(value, path, ["external-url", "vendor-document-id", "request-required", "unknown"])) {
        case "external-url": return externalUrl(value, path);
        case "vendor-document-id": return documentId(value, path);
        case "request-required": return requestRequired(value, path);
        case "unknown": return unknownLocator(value, path);
    }
};

export const vendorExternalDocumentIdentityDecoder: VendorDecoder<VendorExternalDocumentIdentity> = vendorObject({
    externalDocumentId: required(vendorIdentifier),
    documentNumber: optional(vendorIdentifier),
    externalRevisionId: optional(vendorIdentifier),
});
function documentKey(identity: VendorExternalDocumentIdentity): string {
    return JSON.stringify([identity.externalDocumentId, identity.externalRevisionId ?? null]);
}
function documentReferences(
    values: readonly VendorExternalDocumentIdentity[],
    path: VendorValidationPath,
): void {
    const seen = new Set<string>();
    for (const [index, value] of values.entries()) {
        const key = documentKey(value);
        if (seen.has(key)) {
            return rejectVendorValue("CONFLICT", vendorPath(path, index));
        }
        seen.add(key);
    }
}

const dateOrTimestamp: VendorDecoder<string> = (value, path) =>
    typeof value === "string" && value.length === 10 ? vendorDate(value, path) : vendorTimestamp(value, path);
function orderedDates(from: string | undefined, until: string | undefined, path: VendorValidationPath): void {
    if (from === undefined || until === undefined) {
        return;
    }
    const fromDate = from.length === 10;
    const untilDate = until.length === 10;
    if (fromDate !== untilDate || (fromDate ? from > until : compareVendorTimestampInstants(from, until) > 0)) {
        return rejectVendorValue("CONFLICT", path);
    }
}
const revisionShape = vendorObject({
    revisionLabel: optional(shortReference),
    publishedAt: optional(dateOrTimestamp),
    effectiveFrom: optional(dateOrTimestamp),
    effectiveUntil: optional(dateOrTimestamp),
    sourceUpdatedAt: optional(vendorTimestamp),
    supersedes: optional(vendorArray(vendorExternalDocumentIdentityDecoder, L.references)),
    lifecycleStatus: required(vendorEnum(["current", "superseded", "withdrawn", "expired", "unknown"])),
});
const revision: VendorDecoder<ReturnType<typeof revisionShape>> = (value, path) => {
    const result = revisionShape(value, path);
    orderedDates(result.effectiveFrom, result.effectiveUntil, vendorPath(path, "effectiveUntil"));
    documentReferences(result.supersedes ?? [], vendorPath(path, "supersedes"));
    return result;
};

function createApplicabilityDecoder(expectedScope: VendorCatalogScope): VendorDecoder<VendorDocumentApplicability> {
    const productIdentity = createVendorProductIdentityDecoder(expectedScope);
    const product = vendorObject({
        kind: required(vendorLiteral("product")),
        productIdentity: required(productIdentity),
    });
    const variant = vendorObject({
        kind: required(vendorLiteral("product-variant")),
        productIdentity: required(productIdentity),
        externalVariantId: required(vendorIdentifier),
    });
    const partNumber = vendorObject({
        kind: required(vendorLiteral("manufacturer-part-number")),
        manufacturerName: required(name),
        partNumber: required(vendorIdentifier),
    });
    const family = vendorObject({
        kind: required(vendorLiteral("product-family")),
        manufacturerName: required(name),
        externalFamilyId: optional(vendorIdentifier),
        familyName: required(name),
    });
    const unspecified = vendorObject({ kind: required(vendorLiteral("unspecified")) });
    return (value, path) => {
        switch (readKind(value, path, ["product", "product-variant", "manufacturer-part-number", "product-family", "unspecified"])) {
            case "product": return product(value, path);
            case "product-variant": {
                const result = variant(value, path);
                if (result.productIdentity.externalVariantId !== undefined &&
                    result.productIdentity.externalVariantId !== result.externalVariantId) {
                    return rejectVendorValue("CONFLICT", vendorPath(path, "externalVariantId"));
                }
                return result;
            }
            case "manufacturer-part-number": return partNumber(value, path);
            case "product-family": return family(value, path);
            case "unspecified": return unspecified(value, path);
        }
    };
}

const fileName: VendorDecoder<string> = (value, path) => {
    const result = shortReference(value, path);
    if (result === "." || result === ".." || /[\\/:]/u.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
const format = vendorObject({
    format: required(vendorEnum([
        "pdf", "html", "txt", "docx", "xlsx", "csv", "json", "xml", "dwg", "dxf", "step", "iges",
        "stl", "sat", "ipt", "iam", "ifc", "rfa", "rvt", "obj", "gltf", "glb", "png", "jpeg",
        "webp", "tiff", "svg", "zip", "other", "unknown",
    ])),
    sourceMediaType: optional(shortReference),
    sourceFileName: optional(fileName),
    reportedSizeBytes: optional(vendorInteger()),
});
const languageTag: VendorDecoder<string> = (value, path) => {
    const result = cleanReference(64)(value, path);
    if (!/^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/u.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
const licenseReference: VendorDecoder<string> = (value, path) => {
    const result = cleanReference(4096)(value, path);
    // Explicit URLs use the same conservative reference policy. Opaque
    // license identifiers stay opaque; a reference is not license approval.
    if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(result)) {
        return vendorExternalHttpsReferenceDecoder(result, path);
    }
    return result;
};
const usage = vendorObject({
    access: required(vendorEnum(["public", "account-restricted", "license-restricted", "request-required", "unavailable", "unknown"])),
    licenseReference: optional(licenseReference),
    copyrightNotice: optional(text),
    usageRestrictions: optional(text),
});

const digestShape = vendorObject({
    algorithm: required(vendorEnum(["sha256", "sha384", "sha512", "other"])),
    value: required(cleanReference(512)),
    sourceAlgorithmName: optional(shortReference),
});
export const vendorReportedDocumentDigestDecoder: VendorDecoder<VendorReportedDocumentDigest> = (value, path) => {
    const result = digestShape(value, path);
    if (result.algorithm !== "other") {
        const length = result.algorithm === "sha256" ? 64 : result.algorithm === "sha384" ? 96 : 128;
        if (result.value.length !== length || !/^[a-fA-F0-9]+$/u.test(result.value)) {
            return rejectVendorValue("INVALID_FORMAT", vendorPath(path, "value"));
        }
    }
    return result;
};

function createDocumentDecoder(expectedScope: VendorCatalogScope): VendorDecoder<VendorTechnicalDocumentReference> {
    const shape = vendorObject({
        identity: required(vendorExternalDocumentIdentityDecoder),
        kind: required(vendorEnum([
            "technical-data-sheet", "product-specification", "dimensional-drawing", "engineering-drawing",
            "cad-model", "bim-model", "installation-instructions", "assembly-instructions", "fabrication-instructions",
            "machining-instructions", "drilling-pattern", "maintenance-instructions", "operation-manual",
            "safety-data-sheet", "hazard-documentation", "environmental-product-declaration", "material-declaration",
            "certificate", "test-report", "compliance-declaration", "warranty", "product-catalog", "finish-sample",
            "product-image", "texture", "other", "unknown",
        ])),
        title: required(name),
        description: optional(text),
        publisher: optional(vendorOrganizationReferenceDecoder),
        format: required(format),
        locator: required(vendorDocumentLocatorDecoder),
        revision: required(revision),
        applicability: required(vendorArray(createApplicabilityDecoder(expectedScope), L.applicability)),
        languageTags: optional(vendorArray(languageTag, L.languages)),
        usage: required(usage),
        reportedDigests: optional(vendorArray(vendorReportedDocumentDigestDecoder, L.digests)),
    });
    return (value, path) => {
        const result = shape(value, path);
        if (result.locator.kind === "vendor-document-id" &&
            result.locator.externalDocumentId !== result.identity.externalDocumentId) {
            return rejectVendorValue("CONFLICT", vendorPath(vendorPath(path, "locator"), "externalDocumentId"));
        }
        const key = documentKey(result.identity);
        for (const [index, reference] of (result.revision.supersedes ?? []).entries()) {
            if (documentKey(reference) === key) {
                return rejectVendorValue("CONFLICT", vendorPath(vendorPath(vendorPath(path, "revision"), "supersedes"), index));
            }
        }
        const algorithms = new Set<string>();
        for (const [index, digest] of (result.reportedDigests ?? []).entries()) {
            const algorithm = digest.algorithm === "other"
                ? digest.sourceAlgorithmName === undefined ? undefined : "other:" + digest.sourceAlgorithmName
                : digest.algorithm;
            if (algorithm !== undefined) {
                if (algorithms.has(algorithm)) {
                    return rejectVendorValue("CONFLICT", vendorPath(vendorPath(vendorPath(path, "reportedDigests"), index), "algorithm"));
                }
                algorithms.add(algorithm);
            }
        }
        return result;
    };
}

function createClaimDecoder(expectedScope: VendorCatalogScope): VendorDecoder<VendorComplianceClaim> {
    const shape = vendorObject({
        externalClaimId: optional(vendorIdentifier),
        kind: required(vendorEnum([
            "third-party-certification", "manufacturer-declaration", "supplier-declaration",
            "laboratory-test", "environmental-declaration", "regulatory-compliance", "material-content", "other", "unknown",
        ])),
        schemeName: required(name),
        standardReference: optional(shortReference),
        standardEdition: optional(shortReference),
        certificateNumber: optional(vendorIdentifier),
        issuingOrganization: optional(vendorOrganizationReferenceDecoder),
        claimedScope: optional(text),
        jurisdiction: optional(name),
        issuedAt: optional(dateOrTimestamp),
        validFrom: optional(dateOrTimestamp),
        validUntil: optional(dateOrTimestamp),
        reportedStatus: required(vendorEnum(["reported-active", "reported-expired", "reported-suspended", "reported-withdrawn", "unknown"])),
        applicability: required(vendorArray(createApplicabilityDecoder(expectedScope), L.applicability)),
        supportingDocuments: required(vendorArray(vendorExternalDocumentIdentityDecoder, L.references)),
        verificationStatus: required(vendorLiteral("unverified")),
    });
    return (value, path) => {
        const result = shape(value, path);
        orderedDates(result.validFrom, result.validUntil, vendorPath(path, "validUntil"));
        documentReferences(result.supportingDocuments, vendorPath(path, "supportingDocuments"));
        return result;
    };
}

function validateDocumentHistory(documents: readonly VendorTechnicalDocumentReference[], path: VendorValidationPath): void {
    const byKey = new Map<string, number>();
    for (const [index, item] of documents.entries()) {
        const key = documentKey(item.identity);
        if (byKey.has(key)) {
            return rejectVendorValue("CONFLICT", vendorPath(vendorPath(path, index), "identity"));
        }
        byKey.set(key, index);
    }
    const visiting = new Set<number>();
    const visited = new Set<number>();
    function visit(index: number): void {
        if (visited.has(index)) {
            return;
        }
        visiting.add(index);
        for (const [refIndex, reference] of (documents[index].revision.supersedes ?? []).entries()) {
            const target = byKey.get(documentKey(reference));
            // Historical references may be absent from a partial response.
            if (target === undefined) {
                continue;
            }
            if (visiting.has(target)) {
                return rejectVendorValue("CONFLICT", vendorPath(vendorPath(vendorPath(vendorPath(path, index), "revision"), "supersedes"), refIndex));
            }
            visit(target);
        }
        visiting.delete(index);
        visited.add(index);
    }
    for (let index = 0; index < documents.length; index++) {
        visit(index);
    }
}

/** Metadata only. No document access, verification, engineering or compliance approval. */
export function createVendorDocumentationDecoder(expectedScope: VendorCatalogScope): VendorDecoder<CanonicalVendorDocumentationObservation> {
    const shape = vendorObject({
        schemaVersion: required(vendorLiteral(CANONICAL_VENDOR_DOCUMENTATION_VERSION)),
        productIdentity: required(createVendorProductIdentityDecoder(expectedScope)),
        observedAt: required(vendorTimestamp),
        sourceUpdatedAt: optional(vendorTimestamp),
        manufacturer: optional(vendorManufacturerInformationDecoder),
        documents: required(vendorArray(createDocumentDecoder(expectedScope), L.documents)),
        complianceClaims: required(vendorArray(createClaimDecoder(expectedScope), L.claims)),
    });
    return (value, path) => {
        const result = shape(value, path);
        validateDocumentHistory(result.documents, vendorPath(path, "documents"));
        const claimIds = new Set<string>();
        for (const [index, claim] of result.complianceClaims.entries()) {
            if (claim.externalClaimId !== undefined) {
                if (claimIds.has(claim.externalClaimId)) {
                    return rejectVendorValue("CONFLICT", vendorPath(vendorPath(vendorPath(path, "complianceClaims"), index), "externalClaimId"));
                }
                claimIds.add(claim.externalClaimId);
            }
        }
        return result;
    };
}
export function validateCanonicalVendorDocumentation(value: unknown, expectedScope: VendorCatalogScope): VendorValidationResult<CanonicalVendorDocumentationObservation> {
    return validateVendorPayload(value, createVendorDocumentationDecoder(expectedScope));
}
