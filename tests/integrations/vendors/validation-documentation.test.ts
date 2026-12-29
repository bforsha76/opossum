import assert from "node:assert/strict";
import { test } from "node:test";
import {
    CANONICAL_VENDOR_DOCUMENTATION_VERSION,
    type CanonicalVendorDocumentationObservation,
    type VendorTechnicalDocumentReference,
    type VendorComplianceClaim,
} from "../../../src/lib/integrations/vendors/contracts/documentation";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import { validateVendorPayload, type VendorValidationResult } from "../../../src/lib/integrations/vendors/validation/core";
import {
    createVendorDocumentationDecoder,
    validateCanonicalVendorDocumentation as validate,
    vendorExternalHttpsReferenceDecoder as url,
    vendorDocumentLocatorDecoder as locator,
    vendorReportedDocumentDigestDecoder as digest,
    VENDOR_DOCUMENTATION_VALIDATION_LIMITS as limits,
} from "../../../src/lib/integrations/vendors/validation/documentation";

const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a", connectionId: "connection-a", connectorId: "fixture-vendor",
    environment: "demonstration", catalogNamespace: "hardware",
});
const productIdentity = { scope, externalProductId: "00042", externalVariantId: "variant-a" };
function document(id = "doc-1", revision = "rev-2"): VendorTechnicalDocumentReference {
    return {
        identity: { externalDocumentId: id, externalRevisionId: revision },
        kind: "cad-model", title: "Fixture STEP model",
        publisher: { name: "Fixture manufacturer", role: "manufacturer" },
        format: { format: "step", sourceFileName: "component.step", reportedSizeBytes: 1024 },
        locator: { kind: "vendor-document-id", externalDocumentId: id },
        revision: { lifecycleStatus: "current", effectiveFrom: "2026-01-01", effectiveUntil: "2027-01-01" },
        applicability: [{ kind: "product", productIdentity }],
        languageTags: ["en-US"], usage: { access: "account-restricted" },
        reportedDigests: [{ algorithm: "sha256", value: "A".repeat(64) }],
    };
}
function claim(): VendorComplianceClaim {
    return {
        externalClaimId: "claim-1", kind: "third-party-certification", schemeName: "Fixture scheme",
        reportedStatus: "reported-active", verificationStatus: "unverified",
        applicability: [{ kind: "product", productIdentity }],
        supportingDocuments: [{ externalDocumentId: "doc-1", externalRevisionId: "rev-2" }],
        validFrom: "2026-01-01", validUntil: "2027-01-01",
    };
}
function fixture(): CanonicalVendorDocumentationObservation {
    return {
        schemaVersion: CANONICAL_VENDOR_DOCUMENTATION_VERSION, productIdentity,
        observedAt: "2026-12-26T17:00:00Z",
        manufacturer: {
            identity: { name: "Fixture manufacturer", partNumber: "0001" },
            brand: { name: "Fixture brand" },
            organization: { name: "Fixture manufacturer", role: "manufacturer", countryCode: "US" },
            productFamily: { name: "Fixtures" }, contacts: [{ department: "technical-support", publicEmailReference: "support@example.com" }],
        },
        documents: [document()], complianceClaims: [claim()],
    };
}
function accepted<T>(result: VendorValidationResult<T>): T {
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) throw new Error("Expected valid fixture");
    return result.data;
}
function rejected<T>(result: VendorValidationResult<T>, path?: string): void {
    assert.equal(result.ok, false, JSON.stringify(result));
    if (result.ok) throw new Error("Expected rejection");
    if (path !== undefined) assert.equal(result.issue.path, path);
}
function docPatch(patch: object): unknown {
    return { ...fixture(), documents: [{ ...document(), ...patch }] };
}
function claimPatch(patch: object): unknown {
    return { ...fixture(), complianceClaims: [{ ...claim(), ...patch }] };
}
test("D01: full fixture retained without normalization of identifiers", () => {
    assert.deepEqual(accepted(validate(fixture(), scope)), fixture());
});
test("D02: empty document and claim collection permitted", () => {
    accepted(validate({ ...fixture(), documents: [], complianceClaims: [] }, scope));
});
test("D03: schema version enforced", () => {
    rejected(validate({ ...fixture(), schemaVersion: "2.0.0" }, scope), "/schemaVersion");
});
test("D04: trusted workspace enforced", () => {
    rejected(validate({ ...fixture(), productIdentity: { ...productIdentity, scope: { ...scope, workspaceId: "other" } } }, scope), "/productIdentity/scope");
});
test("D05: internal approval field rejected", () => {
    rejected(validate(docPatch({ engineeringApproved: true }), scope), "/documents/0");
});
test("D06: manufacturer role distinct from distributor", () => {
    rejected(validate({ ...fixture(), manufacturer: { ...fixture().manufacturer, organization: { name: "Distributor", role: "distributor" } } }, scope), "/manufacturer/organization/role");
});
test("D07: unknown manufacturer role retained", () => {
    accepted(validate({ ...fixture(), manufacturer: { ...fixture().manufacturer, organization: { name: "Unknown", role: "unknown" } } }, scope));
});
test("D08: country code syntax enforced", () => {
    rejected(validate({ ...fixture(), manufacturer: { ...fixture().manufacturer, countryOfManufacture: "usa" } }, scope), "/manufacturer/countryOfManufacture");
});
test("D09: invalid public email rejected", () => {
    rejected(validate({ ...fixture(), manufacturer: { ...fixture().manufacturer, contacts: [{ publicEmailReference: "not-an-email" }] } }, scope), "/manufacturer/contacts/0/publicEmailReference");
});
test("D10: HTTPS reference retained exactly", () => {
    assert.equal(accepted(validateVendorPayload("https://example.com/part%20drawing.pdf", url)), "https://example.com/part%20drawing.pdf");
});
for (const [label, reference] of [
    ["HTTP", "http://example.com/file"], ["file URI", "file:///C:/file.pdf"],
    ["credentials", "https://user:secret@example.com/file"], ["empty userinfo", "https://@example.com/file"],
    ["query token", "https://example.com/file?token=fixture"], ["fragment", "https://example.com/file#page=1"],
    ["loopback", "https://127.0.0.1/file"], ["IPv6", "https://[::1]/file"],
    ["localhost", "https://localhost/file"], ["local domain", "https://host.local/file"],
    ["internal domain", "https://host.internal/file"], ["backslash", "https://example.com\\file"],
    ["whitespace", " https://example.com/file"], ["encoded host", "https://%65xample.com/file"],
    ["missing authority", "https:///example.com/file"], ["encoded control", "https://example.com/%0afile"],
] as const) {
    test("URL: reject " + label, () => rejected(validateVendorPayload(reference, url), ""));
}
test("D27: external locator accepted as inert metadata", () => {
    accepted(validate(docPatch({ locator: { kind: "external-url", url: "https://example.com/drawing.pdf" } }), scope));
});
test("D28: request-only locator retained", () => {
    const input = { kind: "request-required", sourceInstructions: "Contact technical support" };
    assert.deepEqual(accepted(validateVendorPayload(input, locator)), input);
});
test("D29: unknown locator retained", () => {
    accepted(validateVendorPayload({ kind: "unknown" }, locator));
});
test("D30: ambiguous locator rejected", () => {
    rejected(validateVendorPayload({ kind: "unknown", url: "https://example.com/file" }, locator), "");
});
test("D31: mismatched document locator identity", () => {
    rejected(validate(docPatch({ locator: { kind: "vendor-document-id", externalDocumentId: "other" } }), scope), "/documents/0/locator/externalDocumentId");
});
test("D32: leading zeros and case preserved in document identities", () => {
    const documents = [document("001"), document("1"), document("DOC"), document("doc")];
    assert.deepEqual(accepted(validate({ ...fixture(), documents }, scope)).documents, documents);
});
test("D33: distinct revisions of same document permitted", () => {
    accepted(validate({ ...fixture(), documents: [document("doc-1", "rev-1"), document()] }, scope));
});
test("D34: duplicate document revision rejected", () => {
    rejected(validate({ ...fixture(), documents: [document(), document()] }, scope), "/documents/1/identity");
});
test("D35: self-supersession rejected", () => {
    rejected(validate(docPatch({ revision: { lifecycleStatus: "current", supersedes: [document().identity] } }), scope), "/documents/0/revision/supersedes/0");
});
test("D36: duplicate historical references rejected", () => {
    const previous = document("doc-1", "rev-1").identity;
    rejected(validate(docPatch({ revision: { lifecycleStatus: "current", supersedes: [previous, previous] } }), scope), "/documents/0/revision/supersedes/1");
});
test("D37: unresolved historical reference permitted", () => {
    accepted(validate(docPatch({ revision: { lifecycleStatus: "current", supersedes: [document("doc-1", "rev-1").identity] } }), scope));
});
test("D38: cycle spanning document revisions rejected", () => {
    const a = document("doc-1", "rev-1");
    const b = document();
    rejected(validate({ ...fixture(), documents: [
        { ...a, revision: { lifecycleStatus: "superseded", supersedes: [b.identity] } },
        { ...b, revision: { lifecycleStatus: "current", supersedes: [a.identity] } },
    ] }, scope), "/documents/1/revision/supersedes/0");
});
test("D39: acyclic revision chain accepted", () => {
    const a = document("doc-1", "rev-1");
    accepted(validate({ ...fixture(), documents: [a, { ...document(), revision: { lifecycleStatus: "current", supersedes: [a.identity] } }] }, scope));
});
test("D40: malformed publication date rejected", () => {
    rejected(validate(docPatch({ revision: { lifecycleStatus: "current", publishedAt: "2026-02-30" } }), scope), "/documents/0/revision/publishedAt");
});
test("D41: reversed effective dates rejected", () => {
    rejected(validate(docPatch({ revision: { lifecycleStatus: "current", effectiveFrom: "2027-01-01", effectiveUntil: "2026-01-01" } }), scope), "/documents/0/revision/effectiveUntil");
});
test("D42: offset timestamps compared by instant", () => {
    accepted(validate(docPatch({ revision: { lifecycleStatus: "current", effectiveFrom: "2026-01-01T10:00:00+02:00", effectiveUntil: "2026-01-01T08:00:00Z" } }), scope));
});
test("D43: mixed temporal precision not guessed", () => {
    rejected(validate(docPatch({ revision: { lifecycleStatus: "current", effectiveFrom: "2026-01-01", effectiveUntil: "2027-01-01T00:00:00Z" } }), scope), "/documents/0/revision/effectiveUntil");
});
test("D44: cross-connection applicability rejected", () => {
    rejected(validate(docPatch({ applicability: [{ kind: "product", productIdentity: { ...productIdentity, scope: { ...scope, connectionId: "other" } } }] }), scope), "/documents/0/applicability/0/productIdentity/scope");
});
test("D45: same-scope related product reference accepted", () => {
    accepted(validate(docPatch({ applicability: [{ kind: "product", productIdentity: { ...productIdentity, externalProductId: "part-b" } }] }), scope));
});
test("D46: consistent variant reference accepted", () => {
    accepted(validate(docPatch({ applicability: [{ kind: "product-variant", productIdentity, externalVariantId: "variant-a" }] }), scope));
});
test("D47: contradictory variant reference rejected", () => {
    rejected(validate(docPatch({ applicability: [{ kind: "product-variant", productIdentity, externalVariantId: "variant-b" }] }), scope), "/documents/0/applicability/0/externalVariantId");
});
test("D48: manufacturer part and family references allowed", () => {
    accepted(validate(docPatch({ applicability: [
        { kind: "manufacturer-part-number", manufacturerName: "Fixture", partNumber: "0001" },
        { kind: "product-family", manufacturerName: "Fixture", familyName: "Fixture family" },
        { kind: "unspecified" },
    ] }), scope));
});
test("D49: unknown file format rejected", () => {
    rejected(validate(docPatch({ format: { format: "executable" } }), scope), "/documents/0/format/format");
});
test("D50: negative file size rejected", () => {
    rejected(validate(docPatch({ format: { format: "pdf", reportedSizeBytes: -1 } }), scope), "/documents/0/format/reportedSizeBytes");
});
test("D51: unsafe integer file size rejected", () => {
    rejected(validate(docPatch({ format: { format: "pdf", reportedSizeBytes: Number.MAX_SAFE_INTEGER + 1 } }), scope), "");
});
test("D52: source filename must not be a path", () => {
    rejected(validate(docPatch({ format: { format: "pdf", sourceFileName: "../drawing.pdf" } }), scope), "/documents/0/format/sourceFileName");
});
test("D53: Windows absolute filename rejected", () => {
    rejected(validate(docPatch({ format: { format: "pdf", sourceFileName: "C:\\drawing.pdf" } }), scope), "/documents/0/format/sourceFileName");
});
test("D54: language tag syntax enforced", () => {
    rejected(validate(docPatch({ languageTags: ["en_US"] }), scope), "/documents/0/languageTags/0");
});
test("D55: account and license restrictions retained", () => {
    const usage = { access: "license-restricted", licenseReference: "license-01", usageRestrictions: "Do not redistribute" };
    assert.deepEqual(accepted(validate(docPatch({ usage }), scope)).documents[0].usage, usage);
});
test("D56: license URL token rejected", () => {
    rejected(validate(docPatch({ usage: { access: "license-restricted", licenseReference: "https://example.com/license?token=fixture" } }), scope), "/documents/0/usage/licenseReference");
});
test("D57: reported SHA384 and SHA512 retained", () => {
    for (const [algorithm, length] of [["sha384", 96], ["sha512", 128]] as const) {
        const input = { algorithm, value: "a".repeat(length) };
        assert.deepEqual(accepted(validateVendorPayload(input, digest)), input);
    }
});
test("D58: malformed digest length rejected", () => {
    rejected(validateVendorPayload({ algorithm: "sha256", value: "a".repeat(63) }, digest), "/value");
});
test("D59: malformed digest alphabet rejected", () => {
    rejected(validateVendorPayload({ algorithm: "sha256", value: "g".repeat(64) }, digest), "/value");
});
test("D60: opaque other digest preserved", () => {
    const input = { algorithm: "other", value: "fixture-digest", sourceAlgorithmName: "vendor-specific" };
    assert.deepEqual(accepted(validateVendorPayload(input, digest)), input);
});
test("D61: duplicate reported algorithm rejected", () => {
    rejected(validate(docPatch({ reportedDigests: [document().reportedDigests?.[0], document().reportedDigests?.[0]] }), scope), "/documents/0/reportedDigests/1/algorithm");
});
test("D62: vendor claim cannot assert verified certification", () => {
    rejected(validate(claimPatch({ verificationStatus: "verified" }), scope), "/complianceClaims/0/verificationStatus");
});
test("D63: claimed active status stays unverified", () => {
    const result = accepted(validate(fixture(), scope));
    assert.equal(result.complianceClaims[0].reportedStatus, "reported-active");
    assert.equal(result.complianceClaims[0].verificationStatus, "unverified");
});
test("D64: reversed compliance validity dates rejected", () => {
    rejected(validate(claimPatch({ validFrom: "2027-01-01", validUntil: "2026-01-01" }), scope), "/complianceClaims/0/validUntil");
});
test("D65: duplicate claim identity rejected", () => {
    rejected(validate({ ...fixture(), complianceClaims: [claim(), claim()] }, scope), "/complianceClaims/1/externalClaimId");
});
test("D66: duplicate supporting document rejected", () => {
    rejected(validate(claimPatch({ supportingDocuments: [document().identity, document().identity] }), scope), "/complianceClaims/0/supportingDocuments/1");
});
test("D67: missing supporting reference not treated as verified", () => {
    const result = accepted(validate(claimPatch({ supportingDocuments: [{ externalDocumentId: "not-in-response" }] }), scope));
    assert.equal(result.complianceClaims[0].verificationStatus, "unverified");
});
test("D68: cross-environment claim applicability rejected", () => {
    rejected(validate(claimPatch({ applicability: [{ kind: "product", productIdentity: { ...productIdentity, scope: { ...scope, environment: "production" } } }] }), scope), "/complianceClaims/0/applicability/0/productIdentity/scope");
});
test("D69: document collection bounded", () => {
    rejected(validate({ ...fixture(), documents: Array.from({ length: limits.documents + 1 }, (_, i) => document(String(i))) }, scope), "/documents");
});
test("D70: compliance collection bounded", () => {
    rejected(validate({ ...fixture(), complianceClaims: Array.from({ length: limits.claims + 1 }, claim) }, scope), "/complianceClaims");
});
test("D71: output deeply frozen and independent of original fixture", () => {
    const input = fixture();
    const result = accepted(validate(input, scope));
    assert.notEqual(result, input);
    for (const object of [result, result.documents, result.documents[0], result.documents[0].revision, result.documents[0].locator, result.complianceClaims[0].supportingDocuments]) {
        assert.equal(Object.isFrozen(object), true);
    }
    assert.equal(Object.isFrozen(input), false);
});
test("D72: composable decoder produces equivalent result", () => {
    assert.deepEqual(validateVendorPayload(fixture(), createVendorDocumentationDecoder(scope)), validate(fixture(), scope));
});
