"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { captureEngineeringEvidence: capture, compareEngineeringEvidence: compare } =
    require("../../scripts/integrations/open-pdf-studio/provenance.cjs");

// Synthetic bytes are not a renderable drawing. Fingerprinting tests only
// validate exact bytes, an illustrative PDF header marker, and the mock app.
const PDF = Buffer.from("%PDF-1.7\nsynthetic fixture bytes\n%%EOF\n", "utf8");
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

async function fixture(t, bytes = PDF) {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "opossum-provenance-test-"));
    t.after(() => fs.rm(temp, { recursive: true, force: true }));
    const root = await fs.realpath(temp);
    const selected = path.join(root, "test.pdf");
    await fs.writeFile(selected, bytes, { flag: "wx" });
    return { root, selected };
}

function data(selected) {
    const a = [
        { id: "line", type: "measureDistance", page: 3, measureText: "147.66 in", startX: 1, endX: 10 },
        { id: "area", type: "measureArea", page: 4, measureText: "144.00 in²", area: { value: 144, unit: "in²" } },
        { id: "note", type: "textbox", page: 3, text: "untrusted synthetic text" }
    ];
    const schedules = ["schedule-a", "schedule-b"].map(id => ({
        id, name: id, count: 1,
        columns: [{ key: "area", kind: "number", unit: "in²" }],
        grandTotals: { area: 144 },
        groups: [{ key: "Area", count: 1, subtotals: { area: 144 } }]
    }));
    return {
        tabs: { ok: true, tabs: [{
            index: 0, active: true, fileName: path.basename(selected),
            filePath: selected, modified: false, isUntitled: false,
            pageCount: 12, annotationCount: a.length, currentPage: 3
        }] },
        pages: { ok: true, pageCount: 12, currentPage: 3 },
        annotations: { ok: true, count: a.length, annotations: a },
        takeoff: { ok: true, document: path.basename(selected), schedules },
        layers: { ok: true, count: 1, layers: [{ id: "default", name: "Default", count: a.length }] }
    };
}

function fake(d, hook = async () => {}) {
    const calls = [];
    const client = {};
    for (const [method, key] of [
        ["listTabs", "tabs"], ["getPageCount", "pages"], ["listAnnotations", "annotations"],
        ["getTakeoff", "takeoff"], ["listLayers", "layers"]
    ]) {
        client[method] = async () => {
            calls.push(method);
            await hook(method, calls.length, d);
            return structuredClone(d[key]);
        };
    }
    return { client, calls };
}

function observation(snapshot, id) {
    return snapshot.annotationObservations.find(item => item.annotationId === id);
}

test("fingerprint exact selected PDF bytes, read-only calls and review-only association", async t => {
    const { selected } = await fixture(t);
    const { client, calls } = fake(data(selected));
    const result = await capture(client, selected);
    assert.equal(result.document.sourceFileSha256, sha(PDF));
    assert.equal(result.document.byteLength, PDF.length);
    assert.equal(result.document.localFileFingerprintVerified, true);
    assert.equal(result.document.annotationMembershipInFileVerified, false);
    assert.equal(result.document.opossumDrawingRevisionVerified, false);
    assert.equal(result.document.calibrationVerified, false);
    assert.equal(result.document.snapshotIsAtomic, false);
    assert.equal(result.eligibleForOperationalImport, false);
    assert.deepEqual(calls, ["listTabs", "getPageCount", "listAnnotations", "getTakeoff", "listLayers", "listTabs"]);
    assert.deepEqual(await fs.readFile(selected), PDF);
    assert.equal(observation(result, "line").sourceFileSha256, sha(PDF));
    assert.equal(observation(result, "line").page, 3);
    assert.equal(observation(result, "line").quantity.source.value, 147.66);
    assert.ok(Object.isFrozen(result.annotationObservations[0].quantity.source));
    assert.equal(JSON.stringify(result).includes(selected), false);
});

test("separate captures of unchanged data identify exact replays", async t => {
    const { selected } = await fixture(t);
    const { client } = fake(data(selected));
    const a = await capture(client, selected);
    const b = await capture(client, selected);
    const result = compare(a, b);
    assert.equal(result.documentScope, "same-file-bytes");
    assert.deepEqual(result.annotations, {
        exactReplays: 3, conflicts: 0, newObservations: 0, previouslyNotObservedAgain: 0
    });
    assert.equal(result.schedules.exactReplays, 2);
    assert.equal(result.eligibleForOperationalImport, false);
});

test("same drawing hash and annotation id with changed measurement is a conflict", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    const a = await capture(fake(d).client, selected);
    d.annotations.annotations[0].measureText = "150 in";
    const b = await capture(fake(d).client, selected);
    assert.equal(observation(a, "line").observationKey, observation(b, "line").observationKey);
    assert.notEqual(observation(a, "line").evidenceDigest, observation(b, "line").evidenceDigest);
    assert.equal(compare(a, b).annotations.conflicts, 1);
});

test("changed raw geometry also conflicts even when normalized value matches", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    const a = await capture(fake(d).client, selected);
    d.annotations.annotations[0].startX = 2;
    const b = await capture(fake(d).client, selected);
    assert.equal(compare(a, b).annotations.conflicts, 1);
});

test("object property ordering does not change evidence digest", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    const a = await capture(fake(d).client, selected);
    d.annotations.annotations[0] = Object.fromEntries(
        Object.entries(d.annotations.annotations[0]).reverse());
    const b = await capture(fake(d).client, selected);
    assert.equal(compare(a, b).annotations.exactReplays, 3);
});

test("ordered point arrays remain meaningful to evidence digest", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    d.annotations.annotations[1].points = [[0, 0], [1, 0], [1, 1]];
    const a = await capture(fake(d).client, selected);
    d.annotations.annotations[1].points.reverse();
    const b = await capture(fake(d).client, selected);
    assert.equal(compare(a, b).annotations.conflicts, 1);
});

test("same measurement value on distinct annotation IDs is not deduplicated", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    d.annotations.annotations[2] = { ...d.annotations.annotations[0], id: "line-other" };
    const r = await capture(fake(d).client, selected);
    assert.notEqual(observation(r, "line").observationKey, observation(r, "line-other").observationKey);
    assert.equal(r.summary.measurementCandidates, 3);
});

test("new annotation and missing prior annotation are reported without deletion authority", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    const a = await capture(fake(d).client, selected);
    d.annotations.annotations[2].id = "new-note";
    const b = await capture(fake(d).client, selected);
    const c = compare(a, b);
    assert.equal(c.annotations.newObservations, 1);
    assert.equal(c.annotations.previouslyNotObservedAgain, 1);
    assert.equal(c.noDeletionAuthorized, true);
});

test("changed file bytes are a separate evidence scope even with same IDs", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    const a = await capture(fake(d).client, selected);
    await fs.appendFile(selected, "\nchanged bytes");
    const b = await capture(fake(d).client, selected);
    assert.equal(compare(a, b).documentScope, "different-file-bytes-no-deduplication");
    assert.equal(compare(a, b).annotations.exactReplays, 0);
    assert.equal(compare(a, b).annotations.newObservations, 3);
    assert.notEqual(observation(a, "line").observationKey, observation(b, "line").observationKey);
});

test("identical bytes at a different explicit file path have same local content scope, not project identity", async t => {
    const { root, selected } = await fixture(t);
    const other = path.join(root, "other.pdf");
    await fs.copyFile(selected, other);
    const a = await capture(fake(data(selected)).client, selected);
    const b = await capture(fake(data(other)).client, other);
    assert.equal(compare(a, b).documentScope, "same-file-bytes");
    assert.equal(b.document.opossumDrawingRevisionVerified, false);
});

test("overlapping equal grand totals are flagged and not merged", async t => {
    const { selected } = await fixture(t);
    const r = await capture(fake(data(selected)).client, selected);
    assert.equal(r.possibleScheduleOverlaps.length, 1);
    assert.deepEqual(r.possibleScheduleOverlaps[0].scheduleIds, ["schedule-a", "schedule-b"]);
    assert.equal(r.possibleScheduleOverlaps[0].status, "possible-overlap-not-proven-duplicate");
    assert.equal(r.combinedArea, undefined);
    assert.equal(r.scheduleObservations.length, 2);
});

test("different schedule amounts are not marked as equal", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    d.takeoff.schedules[1].grandTotals.area = 145;
    const r = await capture(fake(d).client, selected);
    assert.equal(r.possibleScheduleOverlaps.length, 0);
});

test("schedule definition changes are separate from annotation conflicts", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    const a = await capture(fake(d).client, selected);
    d.takeoff.schedules[0].name = "renamed";
    const b = await capture(fake(d).client, selected);
    const c = compare(a, b);
    assert.equal(c.annotations.exactReplays, 3);
    assert.equal(c.schedules.conflicts, 1);
});

test("comparison rejects externally reconstructed snapshot", async t => {
    const { selected } = await fixture(t);
    const a = await capture(fake(data(selected)).client, selected);
    assert.throws(() => compare(a, structuredClone(a)), { code: "INVALID_PROVENANCE" });
});

test("issued evidence cannot be modified", async t => {
    const { selected } = await fixture(t);
    const a = await capture(fake(data(selected)).client, selected);
    assert.throws(() => { a.eligibleForOperationalImport = true; }, TypeError);
    assert.throws(() => { a.annotationObservations[0].evidenceDigest = "x"; }, TypeError);
});

for (const [title, modify, code] of [
    ["unsaved modifications", d => { d.tabs.tabs[0].modified = true; }, "UNSAVED_DOCUMENT"],
    ["unverified saved flag", d => { delete d.tabs.tabs[0].modified; }, "UNSAVED_DOCUMENT"],
    ["untitled document", d => { d.tabs.tabs[0].isUntitled = true; }, "UNSAVED_DOCUMENT"],
    ["multiple tabs", d => { d.tabs.tabs.push({ ...d.tabs.tabs[0] }); }, "TAB_PRECONDITION"],
    ["inactive tab", d => { d.tabs.tabs[0].active = false; }, "TAB_PRECONDITION"],
    ["different provider path", d => { d.tabs.tabs[0].filePath = path.join(path.dirname(d.tabs.tabs[0].filePath), "other.pdf"); }, "DOCUMENT_PATH_MISMATCH"],
    ["different filename", d => { d.tabs.tabs[0].fileName = "different.pdf"; }, "DOCUMENT_PATH_MISMATCH"],
    ["takeoff filename mismatch", d => { d.takeoff.document = "other.pdf"; }, "SOURCE_MISMATCH"],
    ["page count mismatch", d => { d.pages.pageCount = 13; }, "SOURCE_MISMATCH"],
    ["annotation count mismatch", d => { d.tabs.tabs[0].annotationCount = 5; }, "SOURCE_MISMATCH"],
    ["layer collection mismatch", d => { d.layers.layers[0].count = 2; }, "SNAPSHOT_REVIEW"]
]) {
    test("rejects " + title, async t => {
        const { selected } = await fixture(t);
        const d = data(selected);
        modify(d);
        await assert.rejects(capture(fake(d).client, selected), { code });
    });
}

test("rejects tab change during capture", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    const f = fake(d, async (method, count) => {
        if (method === "listTabs" && count > 1) d.tabs.tabs[0].currentPage = 4;
    });
    await assert.rejects(capture(f.client, selected), { code: "TAB_CHANGED" });
});

test("rejects file change during capture", async t => {
    const { selected } = await fixture(t);
    const f = fake(data(selected), async method => {
        if (method === "listLayers") await fs.appendFile(selected, "\nchanged");
    });
    await assert.rejects(capture(f.client, selected), { code: "PDF_CHANGED" });
});

test("rejects relative operator path before querying provider", async t => {
    const { selected } = await fixture(t);
    const f = fake(data(selected));
    await assert.rejects(capture(f.client, "test.pdf"), { code: "INVALID_PDF_PATH" });
    assert.equal(f.calls.length, 0);
});

test("rejects non-PDF content with a PDF extension", async t => {
    const { selected } = await fixture(t, Buffer.from("not a PDF"));
    await assert.rejects(capture(fake(data(selected)).client, selected), { code: "NOT_PDF_HEADER" });
});

test("rejects empty file", async t => {
    const { selected } = await fixture(t, Buffer.alloc(0));
    await assert.rejects(capture(fake(data(selected)).client, selected), { code: "PDF_SIZE_LIMIT" });
});

test("rejects missing explicitly selected file without leaking path", async t => {
    const { selected } = await fixture(t);
    await fs.unlink(selected);
    await assert.rejects(capture(fake(data(selected)).client, selected), error =>
        error.code === "PDF_READ_FAILED" && !error.message.includes(selected));
});

test("normalizer duplicate identity rejection propagates to provenance capture", async t => {
    const { selected } = await fixture(t);
    const d = data(selected);
    d.annotations.annotations[1].id = "line";
    await assert.rejects(capture(fake(d).client, selected), { code: "INVALID_SNAPSHOT" });
});
