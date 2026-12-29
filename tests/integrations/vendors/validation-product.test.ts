import assert from "node:assert/strict";
import { test } from "node:test";
import {
    CANONICAL_VENDOR_PRODUCT_VERSION,
    type CanonicalVendorProduct,
    type VendorCatalogScope,
} from "../../../src/lib/integrations/vendors/contracts/product";
import { createVendorProductKey } from "../../../src/lib/integrations/vendors/provenance/identity";
import { validateVendorPayload, type VendorValidationCode, type VendorValidationResult } from "../../../src/lib/integrations/vendors/validation/core";
import {
    createScopedVendorCatalogDecoder,
    createVendorProductDecoder,
    validateCanonicalVendorCategoryPage as categoryPage,
    validateCanonicalVendorProduct as product,
    validateCanonicalVendorProductIdentity as identity,
    validateCanonicalVendorProductPage as productPage,
    vendorCatalogScopeDecoder,
    VENDOR_PRODUCT_VALIDATION_LIMITS as limits,
} from "../../../src/lib/integrations/vendors/validation/product";

const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a",
    connectionId: "connection-a",
    connectorId: "fixture-vendor",
    environment: "demonstration",
    catalogNamespace: "hardware",
});

function fixture(): CanonicalVendorProduct {
    return {
        schemaVersion: CANONICAL_VENDOR_PRODUCT_VERSION,
        identity: { scope, externalProductId: "00042", vendorSku: "SKU-01" },
        description: { name: "Cabinet hinge" },
        manufacturer: { name: "Fixture Manufacturer", partNumber: "0001" },
        brand: { name: "Fixture Brand", externalBrandId: "brand-1" },
        identifiers: [{ scheme: "upc", value: "000123456789" }],
        classification: {
            kind: "hardware",
            basis: "connector-mapped",
            sourceCategories: [{ externalCategoryId: "001", name: "Hinges", path: ["Hardware", "Hinges"] }],
            tags: ["cabinet", "hinge"],
        },
        lifecycleStatus: "active",
    };
}
function accepted<T>(result: VendorValidationResult<T>): T {
    assert.equal(result.ok, true);
    if (!result.ok) {
        throw new Error("Expected accepted fixture");
    }
    return result.data;
}
function rejected<T>(result: VendorValidationResult<T>, code: VendorValidationCode, path = ""): void {
    assert.deepEqual(result, { ok: false, issue: { code, path } });
}

test("P01: full canonical product accepted", () => {
    assert.deepEqual(accepted(product(fixture(), scope)), fixture());
});
test("P02: minimal optional fields remain absent", () => {
    const input = {
        schemaVersion: CANONICAL_VENDOR_PRODUCT_VERSION,
        identity: { scope, externalProductId: "001" },
        description: { name: "Fixture" },
        identifiers: [],
        classification: { kind: "unknown", basis: "unknown", sourceCategories: [] },
        lifecycleStatus: "unknown",
    };
    const output = accepted(product(input, scope));
    assert.deepEqual(output, input);
    assert.equal(Object.hasOwn(output, "manufacturer"), false);
    assert.equal(Object.hasOwn(output.identity, "vendorSku"), false);
});
test("P03: immutable nested result", () => {
    const output = accepted(product(fixture(), scope));
    for (const object of [output, output.identity, output.identity.scope, output.description, output.manufacturer, output.brand, output.identifiers, output.identifiers[0], output.classification, output.classification.sourceCategories, output.classification.sourceCategories[0], output.classification.sourceCategories[0].path, output.classification.tags]) {
        assert.ok(Object.isFrozen(object));
    }
});
test("P04: source object not modified or frozen", () => {
    const input = fixture();
    const snapshot = JSON.stringify(input);
    const output = accepted(product(input, scope));
    assert.notEqual(output, input);
    assert.notEqual(output.identity, input.identity);
    assert.equal(JSON.stringify(input), snapshot);
    assert.equal(Object.isFrozen(input), false);
});
test("P05: version mismatch rejected", () => {
    rejected(product({ ...fixture(), schemaVersion: "2.0.0" }, scope), "INVALID_VALUE", "/schemaVersion");
});
test("P06: internal material ID cannot enter canonical product", () => {
    rejected(product({ ...fixture(), internalMaterialId: "material-1" }, scope), "UNKNOWN_FIELD");
});
test("P07: nested inventory authority rejected", () => {
    const input = fixture();
    rejected(product({ ...input, identity: { ...input.identity, inventoryBalance: 25 } }, scope), "UNKNOWN_FIELD", "/identity");
});
test("P08: required description missing", () => {
    const input: Record<string, unknown> = { ...fixture() };
    delete input.description;
    rejected(product(input, scope), "MISSING_FIELD", "/description");
});
test("P09: required identity missing", () => {
    const input: Record<string, unknown> = { ...fixture() };
    delete input.identity;
    rejected(product(input, scope), "MISSING_FIELD", "/identity");
});
test("P10: external product ID remains opaque", () => {
    assert.equal(accepted(identity({ scope, externalProductId: "000AbC" }, scope)).externalProductId, "000AbC");
});
test("P11: external ID not coerced from numeric", () => {
    rejected(identity({ scope, externalProductId: 42 }, scope), "INVALID_TYPE", "/externalProductId");
});
test("P12: external ID blank rejected", () => {
    rejected(identity({ scope, externalProductId: "" }, scope), "OUT_OF_RANGE", "/externalProductId");
});
test("P13: external ID not trimmed", () => {
    rejected(identity({ scope, externalProductId: " 42 " }, scope), "INVALID_FORMAT", "/externalProductId");
});
test("P14: external ID control character rejected", () => {
    rejected(identity({ scope, externalProductId: "42\nX" }, scope), "INVALID_FORMAT", "/externalProductId");
});
test("P15: optional SKU absent distinct from null", () => {
    rejected(identity({ scope, externalProductId: "42", vendorSku: null }, scope), "INVALID_TYPE", "/vendorSku");
    assert.equal(Object.hasOwn(accepted(identity({ scope, externalProductId: "42" }, scope)), "vendorSku"), false);
});
test("P16: SKU does not determine product key", () => {
    const a = accepted(identity({ scope, externalProductId: "42", vendorSku: "A" }, scope));
    const b = accepted(identity({ scope, externalProductId: "42", vendorSku: "B" }, scope));
    assert.equal(createVendorProductKey(a), createVendorProductKey(b));
});
test("P17: product variant determines product key", () => {
    const a = accepted(identity({ scope, externalProductId: "42", externalVariantId: "red" }, scope));
    const b = accepted(identity({ scope, externalProductId: "42", externalVariantId: "blue" }, scope));
    assert.notEqual(createVendorProductKey(a), createVendorProductKey(b));
});
test("P18: connector identifier syntax enforced", () => {
    rejected(validateVendorPayload({ ...scope, connectorId: "Fixture_vendor" }, vendorCatalogScopeDecoder), "INVALID_FORMAT", "/connectorId");
});
test("P19: unrecognized environment rejected", () => {
    rejected(validateVendorPayload({ ...scope, environment: "test" }, vendorCatalogScopeDecoder), "INVALID_VALUE", "/environment");
});
const scopes: ReadonlyArray<readonly [string, VendorCatalogScope]> = [
    ["workspace", { ...scope, workspaceId: "other" }],
    ["connection", { ...scope, connectionId: "other" }],
    ["connector", { ...scope, connectorId: "other-vendor" }],
    ["environment", { ...scope, environment: "production" }],
    ["namespace", { ...scope, catalogNamespace: "other" }],
];
for (const [label, other] of scopes) {
    test("P20: " + label + " scope boundary", () => {
        const input = fixture();
        rejected(product({ ...input, identity: { ...input.identity, scope: other } }, scope), "SCOPE_MISMATCH", "/identity/scope");
    });
}
test("P21: expected scope is captured, not mutable", () => {
    const configured = { ...scope };
    const decode = createVendorProductDecoder(configured);
    configured.workspaceId = "other";
    assert.deepEqual(accepted(validateVendorPayload(fixture(), decode)), fixture());
});
test("P22: malformed trusted scope fails configuration", () => {
    assert.throws(() => createScopedVendorCatalogDecoder({ ...scope, workspaceId: "" }), /Invalid trusted vendor catalog scope/u);
});
test("P23: extra scope fields rejected", () => {
    rejected(validateVendorPayload({ ...scope, accountToken: "sensitive" }, vendorCatalogScopeDecoder), "UNKNOWN_FIELD");
});
test("P24: product name must not be blank", () => {
    rejected(product({ ...fixture(), description: { name: "   " } }, scope), "OUT_OF_RANGE", "/description/name");
});
test("P25: description preserved rather than interpreted", () => {
    const shortDescription = "  Vendor text <fixture>  ";
    const longDescription = "First line\nSecond line";
    const output = accepted(product({ ...fixture(), description: { name: "Fixture", shortDescription, longDescription } }, scope));
    assert.equal(output.description.shortDescription, shortDescription);
    assert.equal(output.description.longDescription, longDescription);
});
test("P26: explicit empty optional description preserved", () => {
    assert.equal(accepted(product({ ...fixture(), description: { name: "Fixture", shortDescription: "" } }, scope)).description.shortDescription, "");
});
test("P27: description length bounded", () => {
    rejected(product({ ...fixture(), description: { name: "Fixture", shortDescription: "x".repeat(limits.shortDescriptionLength + 1) } }, scope), "OUT_OF_RANGE", "/description/shortDescription");
});
test("P28: manufacturer identity separate from brand", () => {
    const output = accepted(product(fixture(), scope));
    assert.equal(output.manufacturer?.name, "Fixture Manufacturer");
    assert.equal(output.brand?.name, "Fixture Brand");
    assert.equal(output.manufacturer?.partNumber, "0001");
});
test("P29: manufacturer name required", () => {
    rejected(product({ ...fixture(), manufacturer: { partNumber: "1" } }, scope), "MISSING_FIELD", "/manufacturer/name");
});
test("P30: manufacturer part number nonnumeric coercion", () => {
    rejected(product({ ...fixture(), manufacturer: { name: "Fixture", partNumber: 1 } }, scope), "INVALID_TYPE", "/manufacturer/partNumber");
});
test("P31: unsupported standard identifier scheme rejected", () => {
    rejected(product({ ...fixture(), identifiers: [{ scheme: "random", value: "42" }] }, scope), "INVALID_VALUE", "/identifiers/0/scheme");
});
test("P32: standard identifier stays opaque matching evidence", () => {
    const output = accepted(product({ ...fixture(), identifiers: [{ scheme: "other", value: "000ABC", schemeName: "Fixture Code" }] }, scope));
    assert.equal(output.identifiers[0].value, "000ABC");
    assert.equal(output.identifiers[0].schemeName, "Fixture Code");
});
test("P33: identifier count limit", () => {
    const identifiers = Array.from({ length: limits.identifierCount + 1 }, () => ({ scheme: "other", value: "fixture" }));
    rejected(product({ ...fixture(), identifiers }, scope), "OUT_OF_RANGE", "/identifiers");
});
test("P34: unknown classification explicit, never defaulted", () => {
    const input = fixture();
    rejected(product({ ...input, classification: { ...input.classification, kind: "miscellaneous" } }, scope), "INVALID_VALUE", "/classification/kind");
    assert.equal(accepted(product({ ...input, classification: { ...input.classification, kind: "unknown" } }, scope)).classification.kind, "unknown");
});
test("P35: external manual-review claims rejected", () => {
    const input = fixture();
    rejected(product({ ...input, classification: { ...input.classification, basis: "manually-reviewed" } }, scope), "INVALID_VALUE", "/classification/basis");
});
test("P36: category metadata preserves source path order", () => {
    assert.deepEqual(accepted(product(fixture(), scope)).classification.sourceCategories[0].path, ["Hardware", "Hinges"]);
});
test("P37: category must have source name", () => {
    const input = fixture();
    rejected(product({ ...input, classification: { ...input.classification, sourceCategories: [{ externalCategoryId: "3" }] } }, scope), "MISSING_FIELD", "/classification/sourceCategories/0/name");
});
test("P38: category path length bounded", () => {
    const input = fixture();
    const path = Array.from({ length: limits.categoryPathLength + 1 }, () => "Fixture");
    rejected(product({ ...input, classification: { ...input.classification, sourceCategories: [{ name: "Fixture", path }] } }, scope), "OUT_OF_RANGE", "/classification/sourceCategories/0/path");
});
test("P39: tag order and multiplicity retained", () => {
    const input = fixture();
    const tags = ["z", "a", "z"];
    assert.deepEqual(accepted(product({ ...input, classification: { ...input.classification, tags } }, scope)).classification.tags, tags);
});
test("P40: discontinuation and removal are valid external lifecycle values", () => {
    for (const lifecycleStatus of ["discontinued", "removed", "obsolete"]) {
        assert.equal(accepted(product({ ...fixture(), lifecycleStatus }, scope)).lifecycleStatus, lifecycleStatus);
    }
});
test("P41: internal lifecycle state not accepted", () => {
    rejected(product({ ...fixture(), lifecycleStatus: "archived" }, scope), "INVALID_VALUE", "/lifecycleStatus");
});
test("P42: product page metadata retained", () => {
    const page = accepted(productPage({ items: [fixture()], nextCursor: "opaque+cursor==", total: 100 }, scope));
    assert.equal(page.nextCursor, "opaque+cursor==");
    assert.equal(page.total, 100);
    assert.equal(page.items.length, 1);
    assert.ok(Object.isFrozen(page.items));
});
test("P43: empty page and absent pagination legal", () => {
    assert.deepEqual(accepted(productPage({ items: [] }, scope)), { items: [] });
});
test("P44: page duplicate identity rejected despite changed SKU", () => {
    const input = fixture();
    const duplicate = { ...input, identity: { ...input.identity, vendorSku: "DIFFERENT-SKU" } };
    rejected(productPage({ items: [input, duplicate] }, scope), "CONFLICT", "/items/1/identity");
});
test("P45: page same product distinct variants accepted", () => {
    const input = fixture();
    const a = { ...input, identity: { ...input.identity, externalVariantId: "red" } };
    const b = { ...input, identity: { ...input.identity, externalVariantId: "blue" } };
    assert.equal(accepted(productPage({ items: [a, b] }, scope)).items.length, 2);
});
test("P46: product scope enforced inside page", () => {
    const input = fixture();
    const other = { ...input, identity: { ...input.identity, scope: { ...scope, workspaceId: "other" } } };
    rejected(productPage({ items: [other] }, scope), "SCOPE_MISMATCH", "/items/0/identity/scope");
});
test("P47: contradictory page total rejected", () => {
    rejected(productPage({ items: [fixture()], total: 0 }, scope), "CONFLICT", "/total");
});
test("P48: invalid total not coerced", () => {
    rejected(productPage({ items: [], total: "0" }, scope), "INVALID_TYPE", "/total");
    rejected(productPage({ items: [], total: -1 }, scope), "OUT_OF_RANGE", "/total");
});
test("P49: cursor must be bounded opaque text", () => {
    rejected(productPage({ items: [], nextCursor: "x".repeat(limits.cursorLength + 1) }, scope), "OUT_OF_RANGE", "/nextCursor");
    rejected(productPage({ items: [], nextCursor: " x " }, scope), "INVALID_FORMAT", "/nextCursor");
});
test("P50: page item limit enforced", () => {
    const items = Array.from({ length: limits.pageSize + 1 }, () => ({}));
    rejected(productPage({ items }, scope), "OUT_OF_RANGE", "/items");
});
test("P51: page unknown fields rejected", () => {
    rejected(productPage({ items: [], credentials: "not-canonical" }, scope), "UNKNOWN_FIELD");
});
test("P52: category page accepted with opaque references", () => {
    const page = { items: [{ name: "Fasteners", externalCategoryId: "001" }], total: 1 };
    assert.deepEqual(accepted(categoryPage(page)), page);
});
test("P53: duplicate explicit category ID rejected", () => {
    rejected(categoryPage({ items: [{ name: "A", externalCategoryId: "1" }, { name: "B", externalCategoryId: "1" }] }), "CONFLICT", "/items/1/externalCategoryId");
});
test("P54: category names alone not treated as identity", () => {
    assert.equal(accepted(categoryPage({ items: [{ name: "A" }, { name: "A" }] })).items.length, 2);
});
test("P55: category metadata cannot claim internal category identity", () => {
    rejected(categoryPage({ items: [{ name: "A", internalCategoryId: "id" }] }), "UNKNOWN_FIELD", "/items/0");
});
test("P56: product input with executable getter rejected", () => {
    let invoked = false;
    const input = { ...fixture(), get extra() { invoked = true; return "x"; } };
    rejected(product(input, scope), "INVALID_PAYLOAD");
    assert.equal(invoked, false);
});
