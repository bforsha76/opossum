"use strict";

// INT-OPS.1B: pure, provider-specific engineering evidence normalization.
// Does not open files, call MCP, read environment variables, persist data,
// infer physical counts, or approve any engineering/estimating records.

const lengthUnits = new Map([
    ["mm", ["mm", 1]], ["cm", ["cm", 10]], ["m", ["m", 1000]],
    ["in", ["in", 25.4]], ["ft", ["ft", 304.8]], ["yd", ["yd", 914.4]]
]);
const areaUnits = new Map();
for (const [unit, factor] of [
    ["mm", 1e-6], ["cm", 1e-4], ["m", 1], ["in", 0.00064516],
    ["ft", 0.09290304], ["yd", 0.83612736]
]) {
    for (const alias of [unit + "²", unit + "2", unit + "^2", "sq " + unit]) {
        areaUnits.set(alias, [unit + "²", factor]);
    }
}
for (const alias of ["ac", "acre", "acres"]) areaUnits.set(alias, ["ac", 4046.8564224]);
for (const alias of ["ha", "hectare", "hectares"]) areaUnits.set(alias, ["ha", 10000]);

class NormalizationError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "EngineeringNormalizationError";
        this.code = code;
    }
}

const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const nonnegativeInteger = v => Number.isSafeInteger(v) && v >= 0;
const validString = (v, limit) => typeof v === "string" && v.length > 0 &&
    v.length <= limit && v.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(v);
const fail = message => { throw new NormalizationError("INVALID_SNAPSHOT", message); };
const array = (v, limit, label) => {
    if (!Array.isArray(v) || v.length > limit) fail("Invalid or oversized " + label + ".");
    return v;
};
const priorKind = Object.freeze({
    length: lengthUnits, area: areaUnits
});

function conversion(kind, value, unit) {
    if (!Object.hasOwn(priorKind, kind)) throw new NormalizationError("UNSUPPORTED_KIND", "Unknown measurement kind.");
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new NormalizationError("INVALID_VALUE", "Expected a finite nonnegative measurement.");
    }
    if (typeof unit !== "string" || unit.length > 32) {
        throw new NormalizationError("UNSUPPORTED_UNIT", "Explicit supported measurement unit required.");
    }
    const entry = priorKind[kind].get(unit.trim().toLowerCase());
    if (!entry) throw new NormalizationError("UNSUPPORTED_UNIT", "Unsupported measurement unit.");
    const converted = value * entry[1];
    if (!Number.isFinite(converted) || (value !== 0 && converted === 0)) {
        throw new NormalizationError("INVALID_VALUE", "Measurement conversion outside representable range.");
    }
    return {
        kind,
        source: { value, unit, canonicalUnit: entry[0] },
        normalized: { value: converted, unit: kind === "length" ? "mm" : "m²" }
    };
}

// The observed desktop response reports linear values as decimal display text.
// Do not guess locale, parse mixed feet/inches, consume numeric prefixes,
// read coordinates as physical dimensions, or guess a missing unit.
function parseDisplay(kind, value) {
    if (typeof value !== "string" || value.length > 128) {
        throw new NormalizationError("INVALID_DISPLAY", "Measurement display text is missing or too long.");
    }
    const m = /^([0-9]+(?:\.[0-9]+)?)\s+([^\r\n]+)$/.exec(value.trim());
    if (!m || m[1].length > 40) {
        throw new NormalizationError("INVALID_DISPLAY", "Unsupported measurement display format.");
    }
    const decimals = (m[1].split(".")[1] || "").length;
    if (decimals > 15) throw new NormalizationError("INVALID_DISPLAY", "Unsupported display precision.");
    const result = conversion(kind, Number(m[1]), m[2]);
    return { ...result, displayDecimals: decimals, measureText: value };
}

function measurement(annotation) {
    const issues = [];
    const kind = annotation.type === "measureDistance" ? "length" : "area";
    const evidence = {};
    if (typeof annotation.measureText === "string" && annotation.measureText.length <= 128) {
        evidence.measureText = annotation.measureText;
    }
    let quantity = null;
    try {
        if (kind === "length") {
            const value = parseDisplay(kind, annotation.measureText);
            if (value.source.value <= 0) throw new NormalizationError("INVALID_VALUE", "Zero-length measurement.");
            quantity = { ...value, precision: "display-rounded" };
        } else {
            if (!record(annotation.area)) {
                throw new NormalizationError("MISSING_STRUCTURED_AREA", "Structured area evidence was not supplied.");
            }
            if (typeof annotation.area.value === "number" && Number.isFinite(annotation.area.value) &&
                typeof annotation.area.unit === "string" && annotation.area.unit.length <= 32) {
                evidence.area = { value: annotation.area.value, unit: annotation.area.unit };
            }
            const value = conversion(kind, annotation.area.value, annotation.area.unit);
            if (value.source.value <= 0) throw new NormalizationError("INVALID_VALUE", "Zero-area measurement.");
            quantity = { ...value, precision: "structured-number" };
            if (annotation.measureText !== undefined) {
                // A structured value may have a rounded display in another unit.
                // Normalize the rounding tolerance to the same SI unit.
                const displayed = parseDisplay(kind, annotation.measureText);
                const tolerance = conversion(kind, 0.5 * (10 ** -displayed.displayDecimals),
                    displayed.source.unit).normalized.value;
                const delta = Math.abs(quantity.normalized.value - displayed.normalized.value);
                const epsilon = 8 * Number.EPSILON *
                    Math.max(1, Math.abs(quantity.normalized.value), Math.abs(displayed.normalized.value));
                if (delta > tolerance + epsilon) {
                    throw new NormalizationError("DISPLAY_MISMATCH",
                        "Structured area and rounded display do not agree.");
                }
            }
        }
    } catch (error) {
        if (!(error instanceof NormalizationError)) throw error;
        issues.push(error.code);
        quantity = null;
    }
    return { kind, quantity, evidence, issues };
}

function normalizeAnnotation(annotation, pages) {
    if (!record(annotation) || !validString(annotation.id, 256) ||
        !validString(annotation.type, 128) || !Number.isSafeInteger(annotation.page) ||
        annotation.page < 1 || annotation.page > pages) {
        fail("Invalid annotation identity, type, or page reference.");
    }
    const base = {
        annotationId: annotation.id,
        type: annotation.type,
        page: annotation.page,
        // A non-default layer reference has not yet been fully contracted.
        // Do not infer a layer from color or annotation type.
        layerReference: typeof annotation.layer === "string" &&
            validString(annotation.layer, 256) ? annotation.layer : null,
        reviewRequired: true,
        quantity: null,
        issues: []
    };
    if (annotation.type === "measureDistance" || annotation.type === "measureArea") {
        const m = measurement(annotation);
        return { ...base, classification: m.quantity ? "measurement-candidate" : "unresolved-measurement",
            measurementKind: m.kind, quantity: m.quantity, evidence: m.evidence, issues: m.issues };
    }
    if (annotation.type === "count") {
        return { ...base, classification: "unresolved-physical-count", issues: ["COUNT_CONTRACT_UNVERIFIED"] };
    }
    if (annotation.type === "scheduleTable") {
        return { ...base, classification: "presentation-only" };
    }
    if (["textbox", "comment", "callout"].includes(annotation.type)) {
        // Treat text as untrusted document data; retain bounded text only in memory.
        return { ...base, classification: "review-markup",
            text: typeof annotation.text === "string" && annotation.text.length <= 4096 ?
                annotation.text : null };
    }
    return { ...base, classification: "unclassified", issues: ["ANNOTATION_TYPE_NOT_SUPPORTED"] };
}

function normalizeScheduleTotals(columns, totals) {
    if (!record(totals)) fail("Invalid schedule totals object.");
    const numericObservations = [];
    const excludedNumericKeys = [];
    for (const [key, value] of Object.entries(totals)) {
        // Generic row count, page sums, and arbitrary numeric custom columns are
        // not physical quantities. Never interpret those as engineering values.
        if (key !== "area" && key !== "length") {
            excludedNumericKeys.push(key);
            continue;
        }
        const column = columns.get(key);
        if (!column || column.kind !== "number") fail("Missing numeric schedule column metadata.");
        if (value === null) {
            numericObservations.push({ key, status: "not-applicable", quantity: null });
            continue;
        }
        try {
            const quantity = conversion(key, value, column.unit);
            numericObservations.push({ key, status: "unlinked-observation", quantity:
                { ...quantity, precision: "structured-number" } });
        } catch (error) {
            if (!(error instanceof NormalizationError)) throw error;
            numericObservations.push({ key, status: "unresolved", quantity: null, issue: error.code });
        }
    }
    return { numericObservations, excludedNumericKeys };
}

function normalizeSchedule(s) {
    if (!record(s) || !validString(s.id, 256) || !validString(s.name, 256) ||
        !nonnegativeInteger(s.count)) fail("Invalid takeoff schedule metadata.");
    const columns = new Map();
    for (const col of array(s.columns, 512, "schedule columns")) {
        if (!record(col) || !validString(col.key, 128) ||
            !validString(col.kind, 64) || typeof col.unit !== "string" ||
            col.unit.length > 64 || columns.has(col.key)) fail("Invalid or duplicate schedule column.");
        columns.set(col.key, { kind: col.kind, unit: col.unit });
    }
    return {
        scheduleId: s.id,
        name: s.name,
        includedElementCount: s.count,
        aggregationPolicy: "observation-only-never-sum-across-schedules",
        ...normalizeScheduleTotals(columns, s.grandTotals),
        groups: array(s.groups, 10000, "schedule groups").map(g => {
            if (!record(g) || !validString(g.key, 512) || !nonnegativeInteger(g.count)) {
                fail("Invalid schedule group metadata.");
            }
            return { key: g.key, includedElementCount: g.count,
                ...normalizeScheduleTotals(columns, g.subtotals) };
        })
    };
}

function unique(records, key, label) {
    const seen = new Set();
    for (const item of records) {
        if (seen.has(item[key])) fail("Duplicate " + label + " identity within the snapshot.");
        seen.add(item[key]);
    }
}

function normalizeEngineeringSnapshot(input) {
    if (!record(input) || !record(input.pages) || input.pages.ok !== true ||
        !Number.isSafeInteger(input.pages.pageCount) || input.pages.pageCount < 1 ||
        !record(input.annotations) || input.annotations.ok !== true ||
        !record(input.takeoff) || input.takeoff.ok !== true ||
        !record(input.layers) || input.layers.ok !== true) {
        fail("Incomplete or unsuccessful source snapshot.");
    }
    const rawAnnotations = array(input.annotations.annotations, 100000, "annotations");
    const rawSchedules = array(input.takeoff.schedules, 1000, "schedules");
    const rawLayers = array(input.layers.layers, 10000, "layers");
    if (input.annotations.count !== rawAnnotations.length || input.layers.count !== rawLayers.length) {
        fail("Collection counts do not match source payloads.");
    }

    const annotations = rawAnnotations.map(a => normalizeAnnotation(a, input.pages.pageCount));
    unique(annotations, "annotationId", "annotation");
    const schedules = rawSchedules.map(normalizeSchedule);
    unique(schedules, "scheduleId", "schedule");
    const layers = rawLayers.map(l => {
        if (!record(l) || !validString(l.id, 256) || !validString(l.name, 256) ||
            !nonnegativeInteger(l.count)) fail("Invalid layer metadata.");
        return { layerId: l.id, name: l.name, annotationCount: l.count };
    });
    unique(layers, "layerId", "layer");
    const issues = [];
    const layerCount = layers.reduce((n, l) => n + l.annotationCount, 0);
    if (!Number.isSafeInteger(layerCount) || layerCount !== annotations.length) {
        issues.push("LAYER_ANNOTATION_COUNT_MISMATCH");
    }

    return {
        format: "opossum.open-pdf-studio.engineering-evidence.v1",
        provider: "open-pdf-studio",
        document: {
            observedFileName: validString(input.takeoff.document, 1024) ? input.takeoff.document : null,
            pageCount: input.pages.pageCount,
            identityVerified: false,
            calibrationVerified: false,
            snapshotIsAtomic: false
        },
        approval: "review-required",
        eligibleForOperationalImport: false,
        issues,
        annotations,
        schedules,
        layers,
        summary: {
            annotations: annotations.length,
            measurementCandidates: annotations.filter(a => a.classification === "measurement-candidate").length,
            unresolvedMeasurements: annotations.filter(a => a.classification === "unresolved-measurement").length,
            unresolvedPhysicalCounts: annotations.filter(a => a.classification === "unresolved-physical-count").length,
            reviewMarkups: annotations.filter(a => a.classification === "review-markup").length,
            presentationOnly: annotations.filter(a => a.classification === "presentation-only").length,
            unclassified: annotations.filter(a => a.classification === "unclassified").length,
            schedules: schedules.length
        }
    };
}

module.exports = Object.freeze({ normalizeEngineeringSnapshot, NormalizationError });
