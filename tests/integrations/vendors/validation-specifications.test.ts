import assert from "node:assert/strict";
import { test } from "node:test";
import {
    CANONICAL_VENDOR_SPECIFICATIONS_VERSION,
    type CanonicalVendorSpecificationObservation,
    type VendorMeasurementUnit,
    type VendorMeasuredValue,
    type VendorDimensionalSpecification,
    type VendorPackageLevel,
    type VendorUnitRelationship,
} from "../../../src/lib/integrations/vendors/contracts/specifications";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import { validateVendorPayload, type VendorValidationCode, type VendorValidationResult } from "../../../src/lib/integrations/vendors/validation/core";
import {
    createVendorSpecificationDecoder,
    validateCanonicalVendorSpecifications as validate,
    vendorMeasurementUnitDecoder as unit,
    vendorMeasuredValueDecoder as measured,
    vendorMeasurementRangeDecoder as range,
    vendorDimensionalSpecificationDecoder as dimension,
    vendorWeightSpecificationDecoder as weight,
    vendorPackagingSpecificationDecoder as packaging,
    vendorUnitRelationshipDecoder as relationship,
    VENDOR_SPECIFICATION_VALIDATION_LIMITS as limits,
} from "../../../src/lib/integrations/vendors/validation/specifications";

const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a", connectionId: "connection-a", connectorId: "fixture-vendor",
    environment: "demonstration", catalogNamespace: "hardware",
});
type Recognized = Extract<VendorMeasurementUnit, { status: "recognized" }>;
const mm: Recognized = { status: "recognized", sourceUnitCode: "MM", sourceUnitName: "Millimeter", canonicalUnitCode: "mm", family: "length", system: "metric" };
const inch: Recognized = { status: "recognized", sourceUnitName: "Inch", canonicalUnitCode: "in", family: "length", system: "us-customary" };
const each: Recognized = { status: "recognized", sourceUnitName: "Each", canonicalUnitCode: "each", family: "count", system: "unitless" };
const box: Recognized = { status: "recognized", sourceUnitName: "Box", canonicalUnitCode: "box", family: "package", system: "vendor-specific" };
const kg: Recognized = { status: "recognized", sourceUnitName: "Kilogram", canonicalUnitCode: "kg", family: "mass", system: "metric" };
const unknown: VendorMeasurementUnit = { status: "unknown", sourceUnitName: "Fixture source unit", familyHint: "length" };
function value(amount: string, measurementUnit: VendorMeasurementUnit = mm): VendorMeasuredValue {
    return { value: amount, unit: measurementUnit };
}
function dim(): VendorDimensionalSpecification {
    return {
        scope: "product", axis: "length", basis: "actual", measurement: value("100.000"),
        tolerance: { lowerDeviation: value("-0.05"), upperDeviation: value("0.05") },
        authority: "manufacturer-reported",
    };
}
function level(id = "box-1"): VendorPackageLevel {
    return { externalPackageId: id, packageUnit: box, contents: [{ kind: "product", quantity: value("100", each) }] };
}
function nested(id: string, target: string, quantity = "2"): VendorPackageLevel {
    return { ...level(id), contents: [{ kind: "nested-package", externalPackageId: target, quantity }] };
}
function relation(): VendorUnitRelationship {
    return {
        externalRelationshipId: "relation-1",
        from: value("1", box), to: value("100", each),
        scope: "package-specific", externalPackageId: "box-1",
        evidence: [{ kind: "vendor-package-definition", sourceReference: "fixture-catalog" }],
    };
}
function fixture(): CanonicalVendorSpecificationObservation {
    return {
        schemaVersion: CANONICAL_VENDOR_SPECIFICATIONS_VERSION,
        productIdentity: { scope, externalProductId: "00042" },
        observedAt: "2026-12-26T17:00:00Z",
        materialProfile: "discrete-component",
        dimensions: [dim()],
        weights: [{ basis: "net-product", measurement: value("0.025", kg), authority: "vendor-reported" }],
        directionalProperties: [{ kind: "grain", direction: "lengthwise" }],
        packaging: { levels: [level()], defaultSellingPackageId: "box-1" },
        unitRelationships: [relation()],
        technicalProperties: [{ sourcePropertyName: "Coating", value: { kind: "text", value: "Fixture" }, authority: "vendor-reported" }],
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
function standard(from = value("25.4", mm), to = value("1", inch)): VendorUnitRelationship {
    return { from, to, scope: "standard-unit", evidence: [{ kind: "standard-unit-definition" }] };
}

test("S01: complete canonical observation accepted", () => {
    assert.deepEqual(accepted(validate(fixture(), scope)), fixture());
});
test("S02: canonical schema version enforced", () => {
    rejected(validate({ ...fixture(), schemaVersion: "2.0.0" }, scope), "INVALID_VALUE", "/schemaVersion");
});
test("S03: trusted product scope enforced", () => {
    const input = fixture();
    rejected(validate({ ...input, productIdentity: { ...input.productIdentity, scope: { ...scope, workspaceId: "other" } } }, scope), "SCOPE_MISMATCH", "/productIdentity/scope");
});
test("S04: internal material authority rejected", () => {
    rejected(validate({ ...fixture(), internalMaterialId: "not-canonical" }, scope), "UNKNOWN_FIELD");
});
test("S05: recognized metric unit accepted exactly", () => {
    assert.deepEqual(accepted(validateVendorPayload(mm, unit)), mm);
});
test("S06: opaque unknown unit retained", () => {
    assert.deepEqual(accepted(validateVendorPayload(unknown, unit)), unknown);
});
test("S07: unknown unit never receives inferred canonical code", () => {
    assert.deepEqual(accepted(validateVendorPayload({ status: "unknown" }, unit)), { status: "unknown" });
});
test("S08: unknown unit cannot claim canonical interpretation", () => {
    rejected(validateVendorPayload({ status: "unknown", canonicalUnitCode: "mm" }, unit), "UNKNOWN_FIELD");
});
test("S09: recognized unit cannot omit source name", () => {
    const input: Record<string, unknown> = { ...mm };
    delete input.sourceUnitName;
    rejected(validateVendorPayload(input, unit), "MISSING_FIELD", "/sourceUnitName");
});
test("S10: unknown canonical code rejected", () => {
    rejected(validateVendorPayload({ ...mm, canonicalUnitCode: "yardage" }, unit), "INVALID_VALUE", "/canonicalUnitCode");
});
test("S11: incompatible measurement family rejected", () => {
    rejected(validateVendorPayload({ ...mm, family: "mass" }, unit), "CONFLICT", "/family");
});
test("S12: incompatible measurement system rejected", () => {
    rejected(validateVendorPayload({ ...mm, system: "imperial" }, unit), "CONFLICT", "/system");
});
test("S13: US customary and imperial fluid units remain distinct", () => {
    const us = { ...mm, canonicalUnitCode: "us-gal", family: "volume", system: "us-customary", sourceUnitName: "US gallon" };
    const imperial = { ...us, canonicalUnitCode: "imperial-gal", system: "imperial", sourceUnitName: "Imperial gallon" };
    assert.deepEqual(accepted(validateVendorPayload(us, unit)), us);
    assert.deepEqual(accepted(validateVendorPayload(imperial, unit)), imperial);
    rejected(validateVendorPayload({ ...us, system: "imperial" }, unit), "CONFLICT", "/system");
});
test("S14: board foot remains distinct from volume", () => {
    const input = { ...mm, canonicalUnitCode: "board-ft", family: "board-foot", system: "us-customary", sourceUnitName: "Board foot" };
    assert.deepEqual(accepted(validateVendorPayload(input, unit)), input);
    rejected(validateVendorPayload({ ...input, family: "volume" }, unit), "CONFLICT", "/family");
});
test("S15: known canonical code may retain unknown system", () => {
    assert.deepEqual(accepted(validateVendorPayload({ ...inch, system: "unknown" }, unit)), { ...inch, system: "unknown" });
});
test("S16: source-specific pieces count or package policy", () => {
    for (const family of ["count", "package"]) {
        const input = { ...each, canonicalUnitCode: "piece", family, sourceUnitName: "Piece" };
        assert.deepEqual(accepted(validateVendorPayload(input, unit)), input);
    }
});
test("S17: additional recognized family vocabulary", () => {
    const fixtures = [
        ["m2", "area", "metric"], ["ft3", "volume", "us-customary"],
        ["metric-tonne", "mass", "metric"], ["degree", "angle", "unitless"],
        ["celsius", "temperature", "metric"], ["second", "time", "unitless"],
        ["psi", "pressure", "us-customary"], ["newton", "force", "metric"],
        ["volt", "electrical", "metric"], ["box", "package", "vendor-specific"],
    ] as const;
    for (const [canonicalUnitCode, family, system] of fixtures) {
        const input = { status: "recognized", sourceUnitName: canonicalUnitCode, canonicalUnitCode, family, system };
        assert.deepEqual(accepted(validateVendorPayload(input, unit)), input);
    }
});
test("S18: original measured decimal and source text retained", () => {
    const input = { ...value("000100.00000"), sourceValue: "100.00000 mm (vendor)" };
    assert.deepEqual(accepted(validateVendorPayload(input, measured)), input);
});
test("S19: signed generic measured value accepted", () => {
    assert.deepEqual(accepted(validateVendorPayload(value("-12.50"), measured)), value("-12.50"));
});
test("S20: numeric measurement never coerced", () => {
    rejected(validateVendorPayload({ ...value("1"), value: 1 }, measured), "INVALID_TYPE", "/value");
});
test("S21: decimal precision not rounded", () => {
    rejected(validateVendorPayload(value("0." + "1".repeat(19)), measured), "OUT_OF_RANGE", "/value");
});
test("S22: ordered range with same unit accepted", () => {
    const input = { minimum: value("-1.25"), maximum: value("2.5") };
    assert.deepEqual(accepted(validateVendorPayload(input, range)), input);
});
test("S23: exact contradictory range rejected", () => {
    rejected(validateVendorPayload({ minimum: value("9007199254740993.02"), maximum: value("9007199254740993.01") }, range), "CONFLICT", "/maximum");
});
test("S24: range with different units does not silently convert", () => {
    rejected(validateVendorPayload({ minimum: value("1", inch), maximum: value("30", mm) }, range), "CONFLICT", "/maximum");
});
test("S25: opaque unknown range requires identical source representation", () => {
    const input = { minimum: value("1", unknown), maximum: value("2", unknown) };
    assert.deepEqual(accepted(validateVendorPayload(input, range)), input);
    rejected(validateVendorPayload({ minimum: value("1", { status: "unknown" }), maximum: value("2", { status: "unknown" }) }, range), "CONFLICT", "/maximum");
});
test("S26: open-ended range remains open", () => {
    const input = { minimum: value("1") };
    assert.deepEqual(accepted(validateVendorPayload(input, range)), input);
});
test("S27: product dimensions and tolerances retained", () => {
    assert.deepEqual(accepted(validateVendorPayload(dim(), dimension)), dim());
});
test("S28: physical negative dimension rejected", () => {
    rejected(validateVendorPayload({ ...dim(), measurement: value("-1") }, dimension), "OUT_OF_RANGE", "/measurement/value");
});
test("S29: dimension family cannot be mass", () => {
    rejected(validateVendorPayload({ ...dim(), measurement: value("1", kg) }, dimension), "CONFLICT", "/measurement/unit");
});
test("S30: unknown dimension unit preserved, not inferred", () => {
    const input = { ...dim(), measurement: value("1", unknown), tolerance: { lowerDeviation: value("-1", unknown) } };
    assert.deepEqual(accepted(validateVendorPayload(input, dimension)), input);
});
test("S31: incompatible dimension family hint rejected", () => {
    rejected(validateVendorPayload({ ...dim(), measurement: value("1", { status: "unknown", familyHint: "mass" }) }, dimension), "CONFLICT", "/measurement/unit");
});
test("S32: cross-section area allowed without conversion", () => {
    const { tolerance: _tolerance, ...rest } = dim();
    void _tolerance;
    const area = { ...mm, canonicalUnitCode: "mm2", family: "area", sourceUnitName: "Square millimeter" };
    const input = { ...rest, axis: "cross-section", measurement: { value: "10", unit: area } };
    assert.deepEqual(accepted(validateVendorPayload(input, dimension)), input);
});
test("S33: unilateral positive tolerance allowed", () => {
    const input = { ...dim(), tolerance: { lowerDeviation: value("0.01"), upperDeviation: value("0.02") } };
    assert.deepEqual(accepted(validateVendorPayload(input, dimension)), input);
});
test("S34: unilateral negative tolerance allowed", () => {
    const input = { ...dim(), tolerance: { lowerDeviation: value("-0.02"), upperDeviation: value("-0.01") } };
    assert.deepEqual(accepted(validateVendorPayload(input, dimension)), input);
});
test("S35: reversed tolerance rejected", () => {
    rejected(validateVendorPayload({ ...dim(), tolerance: { lowerDeviation: value("0.05"), upperDeviation: value("-0.05") } }, dimension), "CONFLICT", "/tolerance/upperDeviation");
});
test("S36: tolerance cannot use incompatible units", () => {
    rejected(validateVendorPayload({ ...dim(), tolerance: { upperDeviation: value("0.05", inch) } }, dimension), "CONFLICT", "/tolerance/upperDeviation/unit");
});
test("S37: engineering approval not an external authority", () => {
    rejected(validateVendorPayload({ ...dim(), authority: "engineering-approved" }, dimension), "INVALID_VALUE", "/authority");
});
test("S38: weight basis and exact quantity retained", () => {
    const input = { basis: "tare", measurement: value("0.0500", kg), authority: "vendor-reported" };
    assert.deepEqual(accepted(validateVendorPayload(input, weight)), input);
});
test("S39: negative weight rejected", () => {
    rejected(validateVendorPayload({ basis: "shipping", measurement: value("-1", kg), authority: "unknown" }, weight), "OUT_OF_RANGE", "/measurement/value");
});
test("S40: weight cannot be length", () => {
    rejected(validateVendorPayload({ basis: "shipping", measurement: value("1", mm), authority: "unknown" }, weight), "CONFLICT", "/measurement/unit");
});
test("S41: directional evidence retained", () => {
    const directionalProperties = [{ kind: "grain", direction: "widthwise", sourceDescription: "Vendor grain direction" }];
    assert.deepEqual(accepted(validate({ ...fixture(), directionalProperties }, scope)).directionalProperties, directionalProperties);
});
test("S42: invalid directional enum rejected", () => {
    rejected(validate({ ...fixture(), directionalProperties: [{ kind: "grain", direction: "diagonal" }] }, scope), "INVALID_VALUE", "/directionalProperties/0/direction");
});
test("S43: simple packaging hierarchy accepted", () => {
    const input = { levels: [level()], defaultSellingPackageId: "box-1" };
    assert.deepEqual(accepted(validateVendorPayload(input, packaging)), input);
});
test("S44: forward nested references and defaults resolve", () => {
    const input = { levels: [nested("case-1", "box-1"), level()], defaultSellingPackageId: "box-1", defaultShippingPackageId: "case-1" };
    assert.deepEqual(accepted(validateVendorPayload(input, packaging)), input);
});
test("S45: multi-level acyclic nesting accepted without multiplying contents", () => {
    const input = { levels: [nested("pallet", "case"), nested("case", "box-1"), level()] };
    assert.deepEqual(accepted(validateVendorPayload(input, packaging)), input);
});
test("S46: duplicate package identifiers rejected", () => {
    rejected(validateVendorPayload({ levels: [level(), level()] }, packaging), "CONFLICT", "/levels/1/externalPackageId");
});
test("S47: dangling nested package reference rejected", () => {
    rejected(validateVendorPayload({ levels: [nested("case", "missing")] }, packaging), "CONFLICT", "/levels/0/contents/0/externalPackageId");
});
test("S48: direct self-reference rejected", () => {
    rejected(validateVendorPayload({ levels: [nested("box", "box")] }, packaging), "CONFLICT", "/levels/0/contents/0/externalPackageId");
});
test("S49: multi-level circular nesting rejected", () => {
    rejected(validateVendorPayload({ levels: [nested("A", "B"), nested("B", "C"), nested("C", "A")] }, packaging), "CONFLICT", "/levels/2/contents/0/externalPackageId");
});
test("S50: dangling default selling package rejected", () => {
    rejected(validateVendorPayload({ levels: [level()], defaultSellingPackageId: "missing" }, packaging), "CONFLICT", "/defaultSellingPackageId");
});
test("S51: dangling default shipping package rejected", () => {
    rejected(validateVendorPayload({ levels: [level()], defaultShippingPackageId: "missing" }, packaging), "CONFLICT", "/defaultShippingPackageId");
});
test("S52: package quantity must be positive", () => {
    const input = { levels: [{ ...level(), contents: [{ kind: "product", quantity: value("0.00", each) }] }] };
    rejected(validateVendorPayload(input, packaging), "OUT_OF_RANGE", "/levels/0/contents/0/quantity/value");
});
test("S53: nested package quantity must be positive decimal", () => {
    rejected(validateVendorPayload({ levels: [nested("case", "box-1", "0"), level()] }, packaging), "OUT_OF_RANGE", "/levels/0/contents/0/quantity");
});
test("S54: package unit dimensionally incompatible rejected", () => {
    rejected(validateVendorPayload({ levels: [{ ...level(), packageUnit: mm }] }, packaging), "CONFLICT", "/levels/0/packageUnit");
});
test("S55: product and package dimension scopes not interchangeable", () => {
    rejected(validateVendorPayload({ levels: [{ ...level(), dimensions: [dim()] }] }, packaging), "CONFLICT", "/levels/0/dimensions/0/scope");
    const input = { levels: [{ ...level(), dimensions: [{ ...dim(), scope: "package" }] }] };
    assert.deepEqual(accepted(validateVendorPayload(input, packaging)), input);
});
test("S56: explicit empty packaging retained", () => {
    assert.deepEqual(accepted(validateVendorPayload({ levels: [] }, packaging)), { levels: [] });
});
test("S57: standard-unit relationship is evidence only", () => {
    assert.deepEqual(accepted(validateVendorPayload(standard(), relationship)), standard());
});
test("S58: standard-unit relationship cannot span measurement families", () => {
    rejected(validateVendorPayload(standard(value("1", mm), value("1", kg)), relationship), "CONFLICT", "/to/unit");
});
test("S59: unknown units cannot establish standard-unit relationship", () => {
    rejected(validateVendorPayload(standard(value("1", unknown), value("1", mm)), relationship), "CONFLICT", "/to/unit");
});
test("S60: source-specific count codes require product relationship", () => {
    const piece: Recognized = { ...each, canonicalUnitCode: "sheet", sourceUnitName: "Sheet" };
    rejected(validateVendorPayload(standard(value("1", piece), value("1", each)), relationship), "CONFLICT", "/to/unit");
});
test("S61: electrical units of different quantities not interchangeable", () => {
    const volt: Recognized = { ...mm, canonicalUnitCode: "volt", family: "electrical", sourceUnitName: "Volt" };
    const amp: Recognized = { ...volt, canonicalUnitCode: "ampere", sourceUnitName: "Ampere" };
    rejected(validateVendorPayload(standard(value("1", volt), value("1", amp)), relationship), "CONFLICT", "/to/unit");
});
test("S62: relationship values must be positive", () => {
    rejected(validateVendorPayload(standard(value("0", mm), value("1", inch)), relationship), "OUT_OF_RANGE", "/from/value");
    rejected(validateVendorPayload(standard(value("1", mm), value("-1", inch)), relationship), "OUT_OF_RANGE", "/to/value");
});
test("S63: package-specific relationship requires package reference", () => {
    const input: Record<string, unknown> = { ...relation() };
    delete input.externalPackageId;
    rejected(validateVendorPayload(input, relationship), "MISSING_FIELD", "/externalPackageId");
});
test("S64: standard or product-specific relationship cannot claim package scope", () => {
    rejected(validateVendorPayload({ ...standard(), externalPackageId: "box-1" }, relationship), "CONFLICT", "/externalPackageId");
});
test("S65: dangling relationship package reference rejected", () => {
    rejected(validate({ ...fixture(), unitRelationships: [{ ...relation(), externalPackageId: "missing" }] }, scope), "CONFLICT", "/unitRelationships/0/externalPackageId");
});
test("S66: duplicate relationship identifier rejected", () => {
    rejected(validate({ ...fixture(), unitRelationships: [relation(), relation()] }, scope), "CONFLICT", "/unitRelationships/1/externalRelationshipId");
});
test("S67: product-specific cross-family evidence retained without arithmetic", () => {
    const input = { from: value("1", each), to: value("0.5", kg), scope: "product-specific", evidence: [] };
    const output = accepted(validateVendorPayload(input, relationship));
    assert.deepEqual(output, input);
});
test("S68: technical properties typed discriminators retained", () => {
    const technicalProperties = [
        { sourcePropertyName: "text", value: { kind: "text", value: "Vendor content" }, authority: "unknown" },
        { sourcePropertyName: "measurement", value: { kind: "measurement", value: value("-1") }, authority: "unknown" },
        { sourcePropertyName: "boolean", value: { kind: "boolean", value: false }, authority: "unknown" },
        { sourcePropertyName: "range", value: { kind: "range", value: { minimum: value("1"), maximum: value("2") } }, authority: "unknown" },
        { sourcePropertyName: "unknown", value: { kind: "unknown", sourceValue: "Not available" }, authority: "unknown" },
    ];
    assert.deepEqual(accepted(validate({ ...fixture(), technicalProperties }, scope)).technicalProperties, technicalProperties);
});
test("S69: technical property boolean not coerced", () => {
    rejected(validate({ ...fixture(), technicalProperties: [{ sourcePropertyName: "Fixture", value: { kind: "boolean", value: "false" }, authority: "unknown" }] }, scope), "INVALID_TYPE", "/technicalProperties/0/value/value");
});
test("S70: unknown technical property cannot claim verified value", () => {
    rejected(validate({ ...fixture(), technicalProperties: [{ sourcePropertyName: "Fixture", value: { kind: "unknown", value: "approved" }, authority: "unknown" }] }, scope), "UNKNOWN_FIELD", "/technicalProperties/0/value");
});
test("S71: material profile must be canonical vocabulary", () => {
    rejected(validate({ ...fixture(), materialProfile: "internal-material-record" }, scope), "INVALID_VALUE", "/materialProfile");
});
test("S72: timestamp fields validated without coercion", () => {
    rejected(validate({ ...fixture(), observedAt: "2026-12-26" }, scope), "INVALID_FORMAT", "/observedAt");
    rejected(validate({ ...fixture(), sourceUpdatedAt: "2026-12-26T17:00:00" }, scope), "INVALID_FORMAT", "/sourceUpdatedAt");
});
test("S73: package and technical property array limits enforced", () => {
    rejected(validateVendorPayload({ levels: Array.from({ length: limits.packageLevels + 1 }, () => ({})) }, packaging), "OUT_OF_RANGE", "/levels");
    rejected(validate({ ...fixture(), technicalProperties: Array.from({ length: limits.technicalProperties + 1 }, () => ({})) }, scope), "OUT_OF_RANGE", "/technicalProperties");
});
test("S74: nested output frozen without mutating source", () => {
    const input = fixture();
    const output = accepted(validate(input, scope));
    assert.deepEqual(output, input);
    assert.notEqual(output.dimensions, input.dimensions);
    assert.ok(!Object.isFrozen(input));
    for (const object of [output, output.dimensions, output.dimensions[0].measurement.unit, output.packaging, output.packaging?.levels[0], output.packaging?.levels[0].contents, output.unitRelationships[0].evidence]) {
        assert.ok(Object.isFrozen(object));
    }
});
test("S75: expected connection scope captured", () => {
    const configured = { ...scope };
    const decode = createVendorSpecificationDecoder(configured);
    configured.workspaceId = "other";
    assert.deepEqual(accepted(validateVendorPayload(fixture(), decode)), fixture());
});
test("S76: duplicate package IDs are case-sensitive opaque values", () => {
    const input = { levels: [level("001"), level("1"), level("BOX"), level("box")] };
    assert.deepEqual(accepted(validateVendorPayload(input, packaging)), input);
});
