"use strict";

const { connectOpenPdfStudio, ConnectorError } =
    require("./integrations/open-pdf-studio/client.cjs");

async function main() {
    console.log("===== INT-OPS.1A.1 LIVE READ-ONLY SMOKE =====");
    console.log("Use a disposable PDF, with other document tabs closed.");
    const client = await connectOpenPdfStudio();
    console.log("Server: " + client.server.name);
    console.log("Version: " + client.server.version);
    console.log("Protocol: " + client.server.protocolVersion);
    console.log("Discovered tools: " + client.server.discoveredTools);
    console.log("PASS: Explicit read-only catalog verified.");

    const tabsBefore = await client.listTabs();
    if (!Array.isArray(tabsBefore.tabs) || tabsBefore.tabs.length !== 1 ||
        tabsBefore.tabs[0]?.active !== true) {
        throw new ConnectorError("TAB_PRECONDITION",
            "Could not verify exactly one document tab. Close all other PDF tabs.");
    }
    const pages = await client.getPageCount();
    const annotations = await client.listAnnotations();
    const takeoff = await client.getTakeoff();
    const layers = await client.listLayers();
    const tabsAfter = await client.listTabs();
    if (JSON.stringify(tabsBefore) !== JSON.stringify(tabsAfter)) {
        throw new ConnectorError("TAB_CHANGED",
            "The tab list changed during the smoke test. Retry with the document untouched.");
    }

    console.log("Pages: " + pages.pageCount);
    console.log("Annotations: " + annotations.count);
    console.log("Schedules: " + takeoff.schedules.length);
    console.log("Layers: " + layers.count);
    console.log("PASS: Five allowlisted tool types responded.");
    console.log("PASS: Tab-list observations unchanged.");
    console.log("PASS: No source document modifications requested.");
    console.log("NOTE: This is not an atomic snapshot or a calibrated measurement test.");
    console.log("===== INT-OPS.1A.1 LIVE SMOKE COMPLETE =====");
}

main().catch(error => {
    // Do not dump provider payloads, document paths, or document contents.
    console.error("FAIL [" + (error instanceof ConnectorError ? error.code : "SMOKE_ERROR") +
        "]: " + (error instanceof ConnectorError ? error.message : "Unexpected smoke-test error."));
    process.exitCode = 1;
});
