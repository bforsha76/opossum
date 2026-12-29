"use strict";

const { connectOpenPdfStudio, ConnectorError } =
    require("./integrations/open-pdf-studio/client.cjs");
const { captureEngineeringEvidence, compareEngineeringEvidence, ProvenanceError } =
    require("./integrations/open-pdf-studio/provenance.cjs");
const { NormalizationError } =
    require("./integrations/open-pdf-studio/normalize.cjs");

async function main() {
    console.log("===== INT-OPS.1C LIVE PROVENANCE =====");
    const args = process.argv.slice(2);
    if (args.length !== 2 || args[0] !== "--pdf") {
        throw new ProvenanceError("USAGE", "Specify --pdf followed by the absolute path to your saved test PDF.");
    }
    const client = await connectOpenPdfStudio();

    // Two separately observed captures, each bracketed by tab observations and
    // file hashes. No source file or evidence snapshot is written by this test.
    const first = await captureEngineeringEvidence(client, args[1]);
    const second = await captureEngineeringEvidence(client, args[1]);
    const compared = compareEngineeringEvidence(first, second);

    console.log("SHA-256: " + first.document.sourceFileSha256);
    console.log("File bytes: " + first.document.byteLength);
    console.log("Pages: " + first.document.pageCount);
    console.log("PASS: Explicit file path and saved-document observations matched.");
    console.log("PASS: Local file SHA-256 stable within each capture.");
    console.log(JSON.stringify(first.summary, null, 2));
    console.log("Possible schedule overlaps (not proven duplicates): " +
        first.possibleScheduleOverlaps.length);
    console.log(JSON.stringify(compared, null, 2));

    if (compared.documentScope !== "same-file-bytes" ||
        compared.annotations.conflicts !== 0 || compared.annotations.newObservations !== 0 ||
        compared.annotations.previouslyNotObservedAgain !== 0 ||
        compared.schedules.conflicts !== 0 || compared.schedules.newObservations !== 0 ||
        compared.schedules.previouslyNotObservedAgain !== 0 ||
        compared.annotations.exactReplays !== first.annotationObservations.length ||
        compared.schedules.exactReplays !== first.scheduleObservations.length ||
        first.summary.measurementCandidates < 2 ||
        !first.annotationObservations.some(a => a.quantity?.kind === "length") ||
        !first.annotationObservations.some(a => a.quantity?.kind === "area") ||
        first.summary.unresolvedMeasurements !== 0 ||
        first.scheduleObservations.length === 0) {
        throw new ProvenanceError("REPLAY_FIXTURE_REVIEW", "Use the saved populated fixture and review changed observations before retrying.");
    }
    console.log("PASS: Identical observations detected as replays, not new records.");
    console.log("PASS: No schedule totals merged or summed.");
    console.log("Operational import eligible: " + first.eligibleForOperationalImport);
    console.log("NOTE: File association is observational, not atomic; annotation membership, calibration and OPOSSUM revision authorization remain unverified.");
    console.log("===== INT-OPS.1C LIVE PROVENANCE COMPLETE =====");
}

main().catch(error => {
    const known = error instanceof ConnectorError || error instanceof NormalizationError ||
        error instanceof ProvenanceError;
    console.error("FAIL [" + (known ? error.code : "PROVENANCE_ERROR") +
        "]: " + (known ? error.message : "Unexpected provenance error."));
    process.exitCode = 1;
});
