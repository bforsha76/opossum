"use strict";

const { connectOpenPdfStudio, ConnectorError } =
    require("./integrations/open-pdf-studio/client.cjs");
const { normalizeEngineeringSnapshot, NormalizationError } =
    require("./integrations/open-pdf-studio/normalize.cjs");

async function main() {
    console.log("===== INT-OPS.1B LIVE NORMALIZATION =====");
    const client = await connectOpenPdfStudio();
    const before = await client.listTabs();
    const active = before.tabs?.[0];
    if (!Array.isArray(before.tabs) || before.tabs.length !== 1 ||
        active?.active !== true || typeof active.fileName !== "string" || !active.fileName) {
        throw new ConnectorError("TAB_PRECONDITION",
            "Open exactly one saved disposable test PDF and leave it active.");
    }
    const pages = await client.getPageCount();
    const annotations = await client.listAnnotations();
    const takeoff = await client.getTakeoff();
    const layers = await client.listLayers();
    const after = await client.listTabs();

    if (JSON.stringify(before) !== JSON.stringify(after)) {
        throw new ConnectorError("TAB_CHANGED", "Document tab observations changed. Retry without editing the PDF.");
    }
    if (takeoff.document !== active.fileName ||
        (Number.isSafeInteger(active.pageCount) && active.pageCount !== pages.pageCount) ||
        (Number.isSafeInteger(active.annotationCount) && active.annotationCount !== annotations.count)) {
        throw new ConnectorError("SOURCE_MISMATCH", "Document filename or collection observations disagree.");
    }

    const evidence = normalizeEngineeringSnapshot({ pages, annotations, takeoff, layers });
    console.log("PASS: Read-only document observations retrieved.");
    console.log("PASS: Normalized evidence in memory.");
    console.log(JSON.stringify(evidence.summary, null, 2));
    console.log("===== INDIVIDUAL MEASUREMENT CANDIDATES =====");
    for (const a of evidence.annotations.filter(a => a.quantity)) {
        const q = a.quantity;
        // Display only dimensions and page, not paths, text, or full source payloads.
        console.log("Page " + a.page + " | " + q.kind + ": " +
            q.source.value + " " + q.source.canonicalUnit + " -> " +
            q.normalized.value.toFixed(6) + " " + q.normalized.unit +
            " (" + q.precision + ")");
    }
    console.log("===== SCHEDULE OBSERVATIONS (NEVER SUMMED) =====");
    for (const [index, s] of evidence.schedules.entries()) {
        console.log("Schedule " + (index + 1) + " | included entries: " + s.includedElementCount);
        for (const n of s.numericObservations) {
            if (n.quantity) {
                console.log("  " + n.key + ": " + n.quantity.normalized.value.toFixed(6) +
                    " " + n.quantity.normalized.unit + " (unlinked observation)");
            } else {
                console.log("  " + n.key + ": " + n.status);
            }
        }
    }
    if (evidence.issues.length) console.log("Snapshot review flags: " + evidence.issues.join(", "));
    const issues = evidence.annotations.reduce((n, a) => n + a.issues.length, 0);
    console.log("Annotation review flags: " + issues);
    console.log("Operational import eligible: " + evidence.eligibleForOperationalImport);
    if (evidence.eligibleForOperationalImport !== false) throw new Error("Approval boundary failed.");
    const hasLength = evidence.annotations.some(a => a.quantity?.kind === "length");
    const hasArea = evidence.annotations.some(a => a.quantity?.kind === "area");
    const hasScheduleArea = evidence.schedules.some(s => s.numericObservations.some(
        n => n.key === "area" && n.quantity !== null));
    if (!hasLength || !hasArea || !hasScheduleArea ||
        evidence.summary.unresolvedMeasurements !== 0 || evidence.issues.length !== 0) {
        throw new NormalizationError("FIXTURE_REVIEW_REQUIRED",
            "Use the populated length/area/schedule test fixture; review unresolved measurements or collection flags.");
    }
    console.log("PASS: Populated length, area and schedule fixture normalized.");

    console.log("PASS: Review-only approval boundary.");
    console.log("NOTE: Calibration and exact source file identity not verified. This is not an atomic snapshot.");
    console.log("===== INT-OPS.1B LIVE NORMALIZATION COMPLETE =====");
}

main().catch(error => {
    const known = error instanceof ConnectorError || error instanceof NormalizationError;
    console.error("FAIL [" + (known ? error.code : "NORMALIZATION_ERROR") +
        "]: " + (known ? error.message : "Unexpected normalization error."));
    process.exitCode = 1;
});
