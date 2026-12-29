import {
    CANONICAL_VENDOR_SPECIFICATIONS_VERSION,
    type CanonicalVendorSpecificationObservation,
    type VendorCanonicalUnitCode,
    type VendorMeasurementFamily,
    type VendorMeasurementSystem,
    type VendorMeasurementUnit,
    type VendorMeasuredValue,
    type VendorMeasurementRange,
    type VendorDimensionalSpecification,
    type VendorWeightSpecification,
    type VendorPackageContent,
    type VendorPackagingSpecification,
    type VendorUnitRelationship,
    type VendorTechnicalPropertyValue,
} from "../contracts/specifications";
import type { VendorCatalogScope } from "../contracts/product";
import {
    compareVendorDecimals,
    optionalVendorField as optional,
    requiredVendorField as required,
    rejectVendorValue,
    validateVendorPayload,
    vendorArray,
    vendorBoolean,
    vendorDecimal,
    vendorEnum,
    vendorIdentifier,
    vendorLiteral,
    vendorObject,
    vendorPath,
    vendorText,
    vendorTimestamp,
    type VendorDecoder,
    type VendorValidationPath,
    type VendorValidationResult,
} from "./core";
import { createVendorProductIdentityDecoder } from "./product";

export const VENDOR_SPECIFICATION_VALIDATION_VERSION = "1.0.0" as const;
export const VENDOR_SPECIFICATION_VALIDATION_LIMITS = Object.freeze({
    dimensions: 256, weights: 64, directionalProperties: 64,
    packageLevels: 128, packageContents: 128,
    unitRelationships: 256, relationshipEvidence: 64, technicalProperties: 512,
    nameLength: 512, textLength: 16384,
});
const L = VENDOR_SPECIFICATION_VALIDATION_LIMITS;
const name = vendorText({ maximumLength: L.nameLength });
const text = vendorText({ maximumLength: L.textLength, allowEmpty: true });
const signed = vendorDecimal({ allowNegative: true });
const positive = vendorDecimal({ strictlyPositive: true });
type RecognizedFamily = Exclude<VendorMeasurementFamily, "unknown">;
const families = [
    "count", "length", "area", "volume", "board-foot", "mass", "angle",
    "temperature", "time", "pressure", "force", "electrical", "package", "other",
] as const satisfies readonly RecognizedFamily[];
const systems = [
    "metric", "us-customary", "imperial", "unitless", "vendor-specific", "unknown",
] as const satisfies readonly VendorMeasurementSystem[];

interface UnitRule {
    readonly codes: readonly VendorCanonicalUnitCode[];
    readonly families: readonly RecognizedFamily[];
    readonly systems: readonly VendorMeasurementSystem[];
}
const metric = ["metric", "unknown"] as const;
const customary = ["us-customary", "imperial", "unknown"] as const;
const count = ["unitless", "vendor-specific", "unknown"] as const;
const rules: readonly UnitRule[] = [
    { codes: ["each", "pair", "dozen"], families: ["count"], systems: count },
    { codes: ["mm", "cm", "m"], families: ["length"], systems: metric },
    { codes: ["in", "ft", "yd"], families: ["length"], systems: customary },
    { codes: ["mm2", "cm2", "m2"], families: ["area"], systems: metric },
    { codes: ["in2", "ft2", "yd2"], families: ["area"], systems: customary },
    { codes: ["mm3", "cm3", "m3", "ml", "l"], families: ["volume"], systems: metric },
    { codes: ["in3", "ft3", "yd3"], families: ["volume"], systems: customary },
    { codes: ["us-fl-oz", "us-qt", "us-gal"], families: ["volume"], systems: ["us-customary", "unknown"] },
    { codes: ["imperial-fl-oz", "imperial-qt", "imperial-gal"], families: ["volume"], systems: ["imperial", "unknown"] },
    { codes: ["board-ft"], families: ["board-foot"], systems: customary },
    { codes: ["g", "kg", "metric-tonne"], families: ["mass"], systems: metric },
    { codes: ["oz-mass", "lb"], families: ["mass"], systems: customary },
    { codes: ["us-short-ton"], families: ["mass"], systems: ["us-customary", "unknown"] },
    { codes: ["imperial-long-ton"], families: ["mass"], systems: ["imperial", "unknown"] },
    { codes: ["degree", "radian"], families: ["angle"], systems: ["unitless", "metric", "unknown"] },
    { codes: ["celsius", "kelvin"], families: ["temperature"], systems: metric },
    { codes: ["fahrenheit"], families: ["temperature"], systems: customary },
    { codes: ["second", "minute", "hour"], families: ["time"], systems: systems },
    { codes: ["pa", "kpa", "mpa"], families: ["pressure"], systems: metric },
    { codes: ["psi"], families: ["pressure"], systems: customary },
    { codes: ["newton"], families: ["force"], systems: metric },
    { codes: ["lbf"], families: ["force"], systems: customary },
    { codes: ["volt", "ampere", "watt", "ohm"], families: ["electrical"], systems: metric },
    { codes: ["sheet", "panel", "board", "piece", "roll", "spool"], families: ["count", "package"], systems: count },
    { codes: ["box", "carton", "case", "bundle", "bag", "pallet", "container", "kit", "set"], families: ["package"], systems: count },
    { codes: ["other"], families, systems },
];
const ruleByCode = new Map<VendorCanonicalUnitCode, UnitRule>();
for (const rule of rules) {
    for (const code of rule.codes) {
        if (ruleByCode.has(code)) {
            throw new Error("Duplicate canonical vendor unit policy.");
        }
        ruleByCode.set(code, rule);
    }
}
// Compile-time exhaustiveness: all members of the canonical unit vocabulary
// are required through this record (without guessing or converting units).
const allCodes = {
    each: true, pair: true, dozen: true,
    mm: true, cm: true, m: true, in: true, ft: true, yd: true,
    mm2: true, cm2: true, m2: true, in2: true, ft2: true, yd2: true,
    mm3: true, cm3: true, m3: true, in3: true, ft3: true, yd3: true,
    "board-ft": true, ml: true, l: true, "us-fl-oz": true, "us-qt": true, "us-gal": true,
    "imperial-fl-oz": true, "imperial-qt": true, "imperial-gal": true,
    g: true, kg: true, "oz-mass": true, lb: true, "metric-tonne": true,
    "us-short-ton": true, "imperial-long-ton": true,
    degree: true, radian: true, celsius: true, fahrenheit: true, kelvin: true,
    second: true, minute: true, hour: true, pa: true, kpa: true, mpa: true, psi: true,
    newton: true, lbf: true, volt: true, ampere: true, watt: true, ohm: true,
    sheet: true, panel: true, board: true, piece: true, roll: true, spool: true,
    box: true, carton: true, case: true, bundle: true, bag: true, pallet: true, container: true,
    kit: true, set: true, other: true,
} as const satisfies Record<VendorCanonicalUnitCode, true>;
if (Object.keys(allCodes).some(code => !ruleByCode.has(code as VendorCanonicalUnitCode)) ||
    ruleByCode.size !== Object.keys(allCodes).length) {
    throw new Error("Incomplete canonical vendor unit policy.");
}

function readTag<T extends string>(
    value: unknown, path: VendorValidationPath, field: "kind" | "status", choices: readonly T[],
): T {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    const fieldPath = vendorPath(path, field);
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor) {
        return rejectVendorValue("MISSING_FIELD", fieldPath);
    }
    if (!descriptor.enumerable || !("value" in descriptor)) {
        return rejectVendorValue("INVALID_PAYLOAD", fieldPath);
    }
    return vendorEnum(choices)(descriptor.value, fieldPath);
}

const recognized = vendorObject({
    status: required(vendorLiteral("recognized")),
    sourceUnitCode: optional(vendorIdentifier),
    sourceUnitName: required(name),
    canonicalUnitCode: required(vendorEnum([...ruleByCode.keys()])),
    family: required(vendorEnum(families)),
    system: required(vendorEnum(systems)),
});
const unknown = vendorObject({
    status: required(vendorLiteral("unknown")),
    sourceUnitCode: optional(vendorIdentifier),
    sourceUnitName: optional(name),
    familyHint: optional(vendorEnum([...families, "unknown"])),
});

/** Recognized is a structural interpretation, not approval to convert. */
export const vendorMeasurementUnitDecoder: VendorDecoder<VendorMeasurementUnit> = (value, path) => {
    if (readTag(value, path, "status", ["recognized", "unknown"]) === "unknown") {
        return unknown(value, path);
    }
    const result = recognized(value, path);
    const rule = ruleByCode.get(result.canonicalUnitCode);
    if (!rule) {
        return rejectVendorValue("INVALID_VALUE", vendorPath(path, "canonicalUnitCode"));
    }
    if (!rule.families.includes(result.family)) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "family"));
    }
    if (!rule.systems.includes(result.system)) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "system"));
    }
    return result;
};

export const vendorMeasuredValueDecoder: VendorDecoder<VendorMeasuredValue> = vendorObject({
    value: required(signed),
    unit: required(vendorMeasurementUnitDecoder),
    sourceValue: optional(text),
});

function verifyQuantity(measured: VendorMeasuredValue, path: VendorValidationPath, strictlyPositive = false): void {
    const comparison = compareVendorDecimals(measured.value, "0");
    if (comparison < 0 || (strictlyPositive && comparison === 0)) {
        return rejectVendorValue("OUT_OF_RANGE", vendorPath(path, "value"));
    }
}
function verifyFamily(unit: VendorMeasurementUnit, allowed: readonly VendorMeasurementFamily[], path: VendorValidationPath): void {
    const family = unit.status === "recognized" ? unit.family : unit.familyHint;
    if (family !== undefined && family !== "unknown" && !allowed.includes(family)) {
        return rejectVendorValue("CONFLICT", path);
    }
}

const sourceSpecificCountCodes: ReadonlySet<VendorCanonicalUnitCode> = new Set([
    "sheet", "panel", "board", "piece", "roll", "spool",
]);

/** Comparisons require the same explicit unit interpretation or opaque source representation. */
function comparableUnits(left: VendorMeasurementUnit, right: VendorMeasurementUnit): boolean {
    if (left.status === "recognized" && right.status === "recognized") {
        if (left.canonicalUnitCode !== right.canonicalUnitCode || left.family !== right.family) {
            return false;
        }
        // 'other' and package/count labels may be product/source-specific.
        if (left.canonicalUnitCode === "other" || left.family === "package" ||
            sourceSpecificCountCodes.has(left.canonicalUnitCode)) {
            return left.sourceUnitCode === right.sourceUnitCode && left.sourceUnitName === right.sourceUnitName;
        }
        return true;
    }
    return left.status === "unknown" && right.status === "unknown" &&
        (left.sourceUnitCode !== undefined || left.sourceUnitName !== undefined) &&
        left.sourceUnitCode === right.sourceUnitCode && left.sourceUnitName === right.sourceUnitName &&
        left.familyHint === right.familyHint;
}
function ordered(left: VendorMeasuredValue, right: VendorMeasuredValue, path: VendorValidationPath): void {
    if (!comparableUnits(left.unit, right.unit) || compareVendorDecimals(left.value, right.value) > 0) {
        return rejectVendorValue("CONFLICT", path);
    }
}

const rangeShape = vendorObject({
    minimum: optional(vendorMeasuredValueDecoder),
    maximum: optional(vendorMeasuredValueDecoder),
});
export const vendorMeasurementRangeDecoder: VendorDecoder<VendorMeasurementRange> = (value, path) => {
    const result = rangeShape(value, path);
    if (result.minimum !== undefined && result.maximum !== undefined) {
        ordered(result.minimum, result.maximum, vendorPath(path, "maximum"));
    }
    return result;
};

const authority = vendorEnum(["vendor-reported", "manufacturer-reported", "document-extracted", "connector-derived", "unknown"]);
const dimensionShape = vendorObject({
    scope: required(vendorEnum(["product", "usable-material", "package", "shipping", "installation", "other", "unknown"])),
    axis: required(vendorEnum([
        "length", "width", "height", "depth", "thickness", "diameter", "inside-diameter",
        "outside-diameter", "radius", "wall-thickness", "cross-section", "other",
    ])),
    basis: required(vendorEnum(["nominal", "actual", "finished", "rough", "minimum", "maximum", "approximate", "unknown"])),
    measurement: required(vendorMeasuredValueDecoder),
    tolerance: optional(vendorObject({
        lowerDeviation: optional(vendorMeasuredValueDecoder),
        upperDeviation: optional(vendorMeasuredValueDecoder),
    })),
    authority: required(authority),
    sourceLabel: optional(name),
});

export const vendorDimensionalSpecificationDecoder: VendorDecoder<VendorDimensionalSpecification> = (value, path) => {
    const result = dimensionShape(value, path);
    const measurementPath = vendorPath(path, "measurement");
    verifyQuantity(result.measurement, measurementPath);
    if (result.axis !== "other") {
        verifyFamily(result.measurement.unit, result.axis === "cross-section" ? ["length", "area"] : ["length"], vendorPath(measurementPath, "unit"));
    }
    const tolerancePath = vendorPath(path, "tolerance");
    const lower = result.tolerance?.lowerDeviation;
    const upper = result.tolerance?.upperDeviation;
    if (lower !== undefined && !comparableUnits(result.measurement.unit, lower.unit)) {
        return rejectVendorValue("CONFLICT", vendorPath(vendorPath(tolerancePath, "lowerDeviation"), "unit"));
    }
    if (upper !== undefined && !comparableUnits(result.measurement.unit, upper.unit)) {
        return rejectVendorValue("CONFLICT", vendorPath(vendorPath(tolerancePath, "upperDeviation"), "unit"));
    }
    if (lower !== undefined && upper !== undefined) {
        ordered(lower, upper, vendorPath(tolerancePath, "upperDeviation"));
    }
    return result;
};

const weightShape = vendorObject({
    basis: required(vendorEnum(["net-product", "gross-package", "shipping", "tare", "unknown"])),
    measurement: required(vendorMeasuredValueDecoder),
    authority: required(authority),
});
export const vendorWeightSpecificationDecoder: VendorDecoder<VendorWeightSpecification> = (value, path) => {
    const result = weightShape(value, path);
    const measurementPath = vendorPath(path, "measurement");
    verifyQuantity(result.measurement, measurementPath);
    verifyFamily(result.measurement.unit, ["mass"], vendorPath(measurementPath, "unit"));
    return result;
};

const directional = vendorObject({
    kind: required(vendorEnum(["grain", "surface-pattern", "fiber", "brushing", "rolling-direction", "other"])),
    direction: required(vendorEnum(["lengthwise", "widthwise", "bidirectional", "nondirectional", "other", "unknown"])),
    sourceDescription: optional(text),
});

const contentProduct = vendorObject({
    kind: required(vendorLiteral("product")),
    quantity: required(vendorMeasuredValueDecoder),
});
const contentPackage = vendorObject({
    kind: required(vendorLiteral("nested-package")),
    externalPackageId: required(vendorIdentifier),
    quantity: required(positive),
});
const content: VendorDecoder<VendorPackageContent> = (value, path) => {
    if (readTag(value, path, "kind", ["product", "nested-package"]) === "nested-package") {
        return contentPackage(value, path);
    }
    const result = contentProduct(value, path);
    verifyQuantity(result.quantity, vendorPath(path, "quantity"), true);
    return result;
};

const packageLevel = vendorObject({
    externalPackageId: required(vendorIdentifier),
    packageUnit: required(vendorMeasurementUnitDecoder),
    externalPackageSku: optional(vendorIdentifier),
    contents: required(vendorArray(content, L.packageContents)),
    dimensions: optional(vendorArray(vendorDimensionalSpecificationDecoder, L.dimensions)),
    weights: optional(vendorArray(vendorWeightSpecificationDecoder, L.weights)),
});

const packageShape = vendorObject({
    levels: required(vendorArray(packageLevel, L.packageLevels)),
    defaultSellingPackageId: optional(vendorIdentifier),
    defaultShippingPackageId: optional(vendorIdentifier),
});

export const vendorPackagingSpecificationDecoder: VendorDecoder<VendorPackagingSpecification> = (value, path) => {
    const result = packageShape(value, path);
    const levelsPath = vendorPath(path, "levels");
    const byId = new Map<string, number>();
    for (const [index, level] of result.levels.entries()) {
        const levelPath = vendorPath(levelsPath, index);
        if (byId.has(level.externalPackageId)) {
            return rejectVendorValue("CONFLICT", vendorPath(levelPath, "externalPackageId"));
        }
        byId.set(level.externalPackageId, index);
        verifyFamily(level.packageUnit, ["count", "package"], vendorPath(levelPath, "packageUnit"));
        for (const [dimIndex, dimension] of (level.dimensions ?? []).entries()) {
            if (dimension.scope !== "package" && dimension.scope !== "shipping" &&
                dimension.scope !== "unknown" && dimension.scope !== "other") {
                return rejectVendorValue("CONFLICT", vendorPath(vendorPath(vendorPath(levelPath, "dimensions"), dimIndex), "scope"));
            }
        }
    }
    for (const field of ["defaultSellingPackageId", "defaultShippingPackageId"] as const) {
        const id = result[field];
        if (id !== undefined && !byId.has(id)) {
            return rejectVendorValue("CONFLICT", vendorPath(path, field));
        }
    }
    // Three-color DFS bounded by the package-level limit. References may
    // point forward in source order but must resolve and be acyclic.
    const visiting = new Set<number>();
    const visited = new Set<number>();
    function visit(index: number): void {
        if (visited.has(index)) {
            return;
        }
        visiting.add(index);
        const level = result.levels[index];
        for (const [contentIndex, item] of level.contents.entries()) {
            if (item.kind !== "nested-package") {
                continue;
            }
            const referencePath = vendorPath(vendorPath(vendorPath(vendorPath(levelsPath, index), "contents"), contentIndex), "externalPackageId");
            const target = byId.get(item.externalPackageId);
            if (target === undefined || visiting.has(target)) {
                return rejectVendorValue("CONFLICT", referencePath);
            }
            visit(target);
        }
        visiting.delete(index);
        visited.add(index);
    }
    for (let index = 0; index < result.levels.length; index++) {
        visit(index);
    }
    return result;
};

const evidence = vendorObject({
    kind: required(vendorEnum([
        "standard-unit-definition", "vendor-package-definition", "manufacturer-specification",
        "technical-document", "measured-product-property", "other",
    ])),
    sourceReference: optional(text),
    description: optional(text),
});

const relationshipShape = vendorObject({
    externalRelationshipId: optional(vendorIdentifier),
    from: required(vendorMeasuredValueDecoder),
    to: required(vendorMeasuredValueDecoder),
    scope: required(vendorEnum(["standard-unit", "product-specific", "package-specific"])),
    externalPackageId: optional(vendorIdentifier),
    evidence: required(vendorArray(evidence, L.relationshipEvidence)),
});

export const vendorUnitRelationshipDecoder: VendorDecoder<VendorUnitRelationship> = (value, path) => {
    const result = relationshipShape(value, path);
    verifyQuantity(result.from, vendorPath(path, "from"), true);
    verifyQuantity(result.to, vendorPath(path, "to"), true);
    if (result.scope === "package-specific" && result.externalPackageId === undefined) {
        return rejectVendorValue("MISSING_FIELD", vendorPath(path, "externalPackageId"));
    }
    if (result.scope !== "package-specific" && result.externalPackageId !== undefined) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "externalPackageId"));
    }
    if (result.scope === "standard-unit") {
        const from = result.from.unit;
        const to = result.to.unit;
        if (from.status !== "recognized" || to.status !== "recognized" ||
            from.family !== to.family || from.family === "package" ||
            from.canonicalUnitCode === "other" || to.canonicalUnitCode === "other" ||
            sourceSpecificCountCodes.has(from.canonicalUnitCode) ||
            sourceSpecificCountCodes.has(to.canonicalUnitCode) ||
            (from.family === "electrical" && from.canonicalUnitCode !== to.canonicalUnitCode)) {
            return rejectVendorValue("CONFLICT", vendorPath(vendorPath(path, "to"), "unit"));
        }
    }
    // Evidence is retained as reported. No arithmetic, ratio validation,
    // engineering approval or verification of conversion claims occurs.
    return result;
};

const propertyText = vendorObject({ kind: required(vendorLiteral("text")), value: required(text) });
const propertyMeasurement = vendorObject({ kind: required(vendorLiteral("measurement")), value: required(vendorMeasuredValueDecoder) });
const propertyBoolean = vendorObject({ kind: required(vendorLiteral("boolean")), value: required(vendorBoolean) });
const propertyRange = vendorObject({ kind: required(vendorLiteral("range")), value: required(vendorMeasurementRangeDecoder) });
const propertyUnknown = vendorObject({ kind: required(vendorLiteral("unknown")), sourceValue: optional(text) });
const propertyValue: VendorDecoder<VendorTechnicalPropertyValue> = (value, path) => {
    const kind = readTag(value, path, "kind", ["text", "measurement", "boolean", "range", "unknown"]);
    switch (kind) {
        case "text": return propertyText(value, path);
        case "measurement": return propertyMeasurement(value, path);
        case "boolean": return propertyBoolean(value, path);
        case "range": return propertyRange(value, path);
        case "unknown": return propertyUnknown(value, path);
    }
};
const technicalProperty = vendorObject({
    sourcePropertyName: required(name),
    value: required(propertyValue),
    authority: required(authority),
});

export function createVendorSpecificationDecoder(expectedScope: VendorCatalogScope): VendorDecoder<CanonicalVendorSpecificationObservation> {
    const shape = vendorObject({
        schemaVersion: required(vendorLiteral(CANONICAL_VENDOR_SPECIFICATIONS_VERSION)),
        productIdentity: required(createVendorProductIdentityDecoder(expectedScope)),
        observedAt: required(vendorTimestamp),
        sourceUpdatedAt: optional(vendorTimestamp),
        materialProfile: optional(vendorEnum([
            "sheet", "panel", "board", "slab", "veneer", "strip", "bar", "rod", "tube", "pipe",
            "extrusion", "angle", "channel", "plate", "roll", "liquid", "powder", "granular",
            "discrete-component", "assembly", "other", "unknown",
        ])),
        dimensions: required(vendorArray(vendorDimensionalSpecificationDecoder, L.dimensions)),
        weights: required(vendorArray(vendorWeightSpecificationDecoder, L.weights)),
        directionalProperties: required(vendorArray(directional, L.directionalProperties)),
        packaging: optional(vendorPackagingSpecificationDecoder),
        unitRelationships: required(vendorArray(vendorUnitRelationshipDecoder, L.unitRelationships)),
        technicalProperties: required(vendorArray(technicalProperty, L.technicalProperties)),
    });
    return (value, path) => {
        const result = shape(value, path);
        const packageIds = new Set((result.packaging?.levels ?? []).map(level => level.externalPackageId));
        const relationshipIds = new Set<string>();
        for (const [index, relationship] of result.unitRelationships.entries()) {
            const relationPath = vendorPath(vendorPath(path, "unitRelationships"), index);
            if (relationship.externalPackageId !== undefined && !packageIds.has(relationship.externalPackageId)) {
                return rejectVendorValue("CONFLICT", vendorPath(relationPath, "externalPackageId"));
            }
            if (relationship.externalRelationshipId !== undefined) {
                if (relationshipIds.has(relationship.externalRelationshipId)) {
                    return rejectVendorValue("CONFLICT", vendorPath(relationPath, "externalRelationshipId"));
                }
                relationshipIds.add(relationship.externalRelationshipId);
            }
        }
        return result;
    };
}

export function validateCanonicalVendorSpecifications(
    value: unknown, expectedScope: VendorCatalogScope,
): VendorValidationResult<CanonicalVendorSpecificationObservation> {
    return validateVendorPayload(value, createVendorSpecificationDecoder(expectedScope));
}
