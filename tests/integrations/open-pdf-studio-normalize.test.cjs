"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeEngineeringSnapshot: normalize } =
    require("../../scripts/integrations/open-pdf-studio/normalize.cjs");

function fixture() {
    // Synthetic IDs and document. Shape and representative values reflect the verified response.
    const area = 14768.457558224332;
    const columns = [
        { key: "page", kind: "number", unit: "" },
        { key: "count", kind: "number", unit: "" },
        { key: "area", kind: "number", unit: "in²" }
    ];
    const s1 = {
        id: "schedule-a", name: "Area schedule", count: 1, columns,
        grandTotals: { area, count: 1, page: 4 },
        groups: [{ key: "Area", count: 1, subtotals: { area, count: 1, page: 4 } }]
    };
    const s2 = {
        id: "schedule-b", name: "Test takeoff", count: 3, columns: structuredClone(columns),
        grandTotals: { area, count: 3, page: 10 },
        groups: [
            { key: "Area", count: 1, subtotals: { area, count: 1, page: 4 } },
            { key: "Linear", count: 1, subtotals: { area: null, count: 1, page: 3 } },
            { key: "Text (annotation)", count: 1, subtotals: { area: null, count: 1, page: 3 } }
        ]
    };
    return {
        pages: { ok: true, currentPage: 3, pageCount: 12 },
        annotations: { ok: true, count: 5, annotations: [
            { id: "text", type: "textbox", page: 3, text: "TEST MARKUP" },
            { id: "distance", type: "measureDistance", page: 3, measureText: "147.66 in" },
            { id: "area", type: "measureArea", page: 4, measureText: "14768.46 in²", area: { value: area, unit: "in²" } },
            { id: "table-1", type: "scheduleTable", page: 4 },
            { id: "table-2", type: "scheduleTable", page: 4 }
        ] },
        takeoff: { ok: true, document: "fixture.pdf", schedules: [s1, s2] },
        layers: { ok: true, count: 1, layers: [{ id: "default", name: "Default", count: 5 }] }
    };
}

function close(a, b, tolerance = 1e-9) { assert.ok(Math.abs(a - b) <= tolerance, a + " != " + b); }
function annotation(output, id) { return output.annotations.find(a => a.annotationId === id); }
function distance(value) {
    const input = fixture();
    input.annotations.annotations[1].measureText = value;
    return annotation(normalize(input), "distance");
}
function area(value, unit, display) {
    const input = fixture();
    const a = input.annotations.annotations[2];
    a.area = { value, unit };
    if (display === undefined) delete a.measureText;
    else a.measureText = display;
    return annotation(normalize(input), "area");
}

test("observed shape normalizes two quantities, preserves review-only status", () => {
    const r = normalize(fixture());
    assert.deepEqual(r.summary, {
        annotations: 5, measurementCandidates: 2, unresolvedMeasurements: 0,
        unresolvedPhysicalCounts: 0, reviewMarkups: 1, presentationOnly: 2, unclassified: 0, schedules: 2
    });
    assert.equal(r.eligibleForOperationalImport, false);
    assert.equal(r.document.identityVerified, false);
    assert.equal(r.document.calibrationVerified, false);
    assert.equal(r.document.snapshotIsAtomic, false);
    assert.equal(r.approval, "review-required");
});

test("imperial display length converts to millimetres without inferred precision", () => {
    const a = distance("147.66 in");
    close(a.quantity.normalized.value, 3750.564);
    assert.equal(a.quantity.normalized.unit, "mm");
    assert.equal(a.quantity.precision, "display-rounded");
    assert.equal(a.quantity.displayDecimals, 2);
    assert.equal(a.evidence.measureText, "147.66 in");
});
test("structured imperial area converts without replacing full source value", () => {
    const a = annotation(normalize(fixture()), "area");
    close(a.quantity.normalized.value, 14768.457558224332 * 0.00064516);
    assert.equal(a.quantity.normalized.unit, "m²");
    assert.equal(a.quantity.source.value, 14768.457558224332);
    assert.equal(a.quantity.precision, "structured-number");
});
for (const [display, expected] of [["1 ft", 304.8], ["1 yd", 914.4], ["2.5 m", 2500],
    ["3 cm", 30], ["16 mm", 16]]) {
    test("length conversion: " + display, () => close(distance(display).quantity.normalized.value, expected));
}
for (const [unit, expected] of [["mm²", 1e-6], ["cm2", 1e-4], ["m^2", 1],
    ["ft²", 0.09290304], ["sq yd", 0.83612736], ["ha", 10000], ["ac", 4046.8564224]]) {
    test("area conversion: " + unit, () => close(area(1, unit).quantity.normalized.value, expected));
}
test("rounded area display in another supported unit reconciles", () => {
    assert.equal(area(144, "in²", "1.00 ft²").classification, "measurement-candidate");
});
test("rounded small area display may legitimately be zero", () => {
    assert.equal(area(0.001, "m²", "0.00 m²").classification, "measurement-candidate");
});
test("area display mismatch holds measurement for review", () => {
    const a = area(144, "in²", "2.00 ft²");
    assert.equal(a.quantity, null);
    assert.deepEqual(a.issues, ["DISPLAY_MISMATCH"]);
});
test("missing structured area does not infer from rounded text", () => {
    const f = fixture();
    delete f.annotations.annotations[2].area;
    const a = annotation(normalize(f), "area");
    assert.equal(a.quantity, null);
    assert.deepEqual(a.issues, ["MISSING_STRUCTURED_AREA"]);
});
for (const display of ["147,66 in", "1,000 in", "12 ft 3 in", "123", "2e3 mm",
    "0 in", "-1 in", "100 pixels", "1 m²", "1 in extra", undefined]) {
    test("unsupported length display held: " + String(display), () => {
        const a = distance(display);
        assert.equal(a.quantity, null);
        assert.equal(a.classification, "unresolved-measurement");
        assert.equal(a.issues.length, 1);
    });
}
for (const [value, unit] of [["144", "in²"], [-1, "m²"], [0, "m²"],
    [NaN, "m²"], [Infinity, "m²"], [1, "mm"], [1, "unknown"]]) {
    test("invalid structured area held: " + String(value) + " " + unit, () => {
        assert.equal(area(value, unit).quantity, null);
    });
}
test("duplicate schedule totals remain separate observations, no combined total", () => {
    const r = normalize(fixture());
    const [a, b] = r.schedules;
    assert.equal(a.numericObservations[0].quantity.normalized.value, b.numericObservations[0].quantity.normalized.value);
    assert.ok(a.aggregationPolicy.includes("never-sum"));
    assert.ok(b.aggregationPolicy.includes("never-sum"));
    assert.equal(r.totalArea, undefined);
    assert.equal(r.summary.measurementCandidates, 2);
    assert.equal(a.combinedTotal, undefined);
});
test("page and generic count totals excluded from physical quantities", () => {
    const r = normalize(fixture());
    assert.deepEqual(r.schedules[1].excludedNumericKeys, ["count", "page"]);
    assert.deepEqual(r.schedules[1].numericObservations.map(o => o.key), ["area"]);
    assert.equal(r.schedules[1].includedElementCount, 3);
    assert.equal(r.schedules[1].groups[1].numericObservations[0].status, "not-applicable");
});
test("explicit length schedule column produces only unlinked observation", () => {
    const f = fixture();
    f.takeoff.schedules[1].columns.push({ key: "length", kind: "number", unit: "ft" });
    f.takeoff.schedules[1].grandTotals.length = 2;
    const r = normalize(f).schedules[1].numericObservations.find(n => n.key === "length");
    close(r.quantity.normalized.value, 609.6);
    assert.equal(r.status, "unlinked-observation");
});
test("count marker remains unresolved, never inferred from annotation or schedule count", () => {
    const f = fixture();
    f.annotations.annotations[0] = { id: "count", type: "count", page: 1, count: 99 };
    const r = normalize(f);
    assert.equal(annotation(r, "count").quantity, null);
    assert.equal(r.summary.unresolvedPhysicalCounts, 1);
});
test("unknown annotation geometry does not produce a measurement", () => {
    const f = fixture();
    f.annotations.annotations[0] = { id: "unknown", type: "measurePerimeter", page: 1, measureText: "4 ft" };
    assert.equal(annotation(normalize(f), "unknown").quantity, null);
});
test("layer counts mismatch is flagged", () => {
    const f = fixture();
    f.layers.layers[0].count = 4;
    assert.deepEqual(normalize(f).issues, ["LAYER_ANNOTATION_COUNT_MISMATCH"]);
});
test("unknown unit schedule is unresolved not guessed", () => {
    const f = fixture();
    f.takeoff.schedules[0].columns[2].unit = "pixels";
    assert.equal(normalize(f).schedules[0].numericObservations[0].status, "unresolved");
});
for (const [name, modify] of [
    ["duplicate annotation ID", f => { f.annotations.annotations[1].id = "text"; }],
    ["duplicate schedule ID", f => { f.takeoff.schedules[1].id = "schedule-a"; }],
    ["duplicate column key", f => { f.takeoff.schedules[0].columns.push(f.takeoff.schedules[0].columns[0]); }],
    ["invalid page", f => { f.annotations.annotations[0].page = 13; }],
    ["mismatched collection", f => { f.annotations.count = 1; }],
    ["failed source result", f => { f.takeoff.ok = false; }],
    ["missing schedule column", f => { f.takeoff.schedules[0].columns.pop(); }],
    ["duplicate layer ID", f => { f.layers.layers.push({ ...f.layers.layers[0] }); f.layers.count = 2; }]
]) {
    test("rejects invalid snapshot: " + name, () => {
        const f = fixture();
        modify(f);
        assert.throws(() => normalize(f), { code: "INVALID_SNAPSHOT" });
    });
}
test("empty takeoff schedules are valid, no inferred totals", () => {
    const f = fixture();
    f.takeoff.schedules = [];
    const r = normalize(f);
    assert.equal(r.summary.schedules, 0);
    assert.equal(r.summary.measurementCandidates, 2);
});
test("normalization is deterministic, does not change the raw input", () => {
    const f = fixture();
    const copy = structuredClone(f);
    assert.deepEqual(normalize(f), normalize(f));
    assert.deepEqual(f, copy);
});
