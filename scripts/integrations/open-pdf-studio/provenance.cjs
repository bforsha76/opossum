"use strict";

// INT-OPS.1C: local-only, read-only evidence association.
// Hash ONLY a PDF explicitly selected by the operator. Provider-returned paths
// are compared as strings, never used to choose or open a file. No persistence,
// database, provider mutation, automatic approval, or cross-workspace mapping.

const fs = require("node:fs/promises");
const fsConstants = require("node:fs").constants;
const path = require("node:path");
const crypto = require("node:crypto");
const { normalizeEngineeringSnapshot } = require("./normalize.cjs");

const MAX_PDF_BYTES = 512 * 1024 * 1024;
const SHA256 = /^[0-9a-f]{64}$/;
const FORMAT = "opossum.open-pdf-studio.provenance.v1";
const issuedSnapshots = new WeakSet();

function freezeTree(value) {
    if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
        for (const member of Object.values(value)) freezeTree(member);
        Object.freeze(value);
    }
    return value;
}

class ProvenanceError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "EngineeringProvenanceError";
        this.code = code;
    }
}

function fail(code, message) { throw new ProvenanceError(code, message); }
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const safeInteger = value => Number.isSafeInteger(value) && value >= 0;

function normalizedLocalPath(value) {
    if (typeof value !== "string" || value.length === 0 || value.length > 4096 ||
        /[\u0000-\u001f\u007f]/.test(value) || !path.isAbsolute(value)) {
        fail("INVALID_PDF_PATH", "An explicit absolute local PDF path is required.");
    }
    if (process.platform === "win32") {
        // Do not accept UNC, device paths, or NTFS alternate data streams.
        if (!/^[a-zA-Z]:[\\/]/.test(value) || value.slice(2).includes(":")) {
            fail("INVALID_PDF_PATH", "Use an ordinary local-drive PDF path.");
        }
    } else if (value.startsWith("//")) {
        fail("INVALID_PDF_PATH", "Use an ordinary local PDF path.");
    }
    let result = path.normalize(value);
    if (process.platform === "win32") {
        // Normalize drive letter only, not path-component case. Fail closed on
        // other spelling differences instead of assuming every directory is case-insensitive.
        result = result[0].toUpperCase() + result.slice(1);
    }
    if (path.extname(result).toLowerCase() !== ".pdf") {
        fail("INVALID_PDF_PATH", "The selected path must have a PDF extension.");
    }
    return result;
}

function statToken(stat) {
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs]
        .map(value => value.toString()).join(":");
}

async function hashSelectedPdf(selectedPath) {
    const selected = normalizedLocalPath(selectedPath);
    let handle;
    try {
        // Reject symlink aliases/junctions by comparing the selected spelling
        // with the canonical path. Do not read any provider-returned path.
        if (normalizedLocalPath(await fs.realpath(selected)) !== selected) {
            fail("PDF_PATH_ALIAS", "Use the canonical PDF path, without symlink or junction aliases.");
        }
        const beforePath = await fs.lstat(selected, { bigint: true });
        if (!beforePath.isFile() || beforePath.isSymbolicLink()) {
            fail("INVALID_PDF_FILE", "The selected PDF must be a regular file.");
        }
        if (beforePath.size <= 0n || beforePath.size > BigInt(MAX_PDF_BYTES)) {
            fail("PDF_SIZE_LIMIT", "The selected PDF must be nonempty and no larger than 512 MiB.");
        }

        const flags = fsConstants.O_RDONLY |
            (process.platform === "win32" ? 0 : (fsConstants.O_NOFOLLOW || 0));
        handle = await fs.open(selected, flags);
        const before = await handle.stat({ bigint: true });
        if (!before.isFile() || statToken(before) !== statToken(beforePath)) {
            fail("PDF_CHANGED", "The selected file changed before fingerprinting.");
        }

        const hash = crypto.createHash("sha256");
        const size = Number(before.size);
        const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, size));
        let offset = 0;
        let header = Buffer.alloc(0);
        while (offset < size) {
            const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - offset), offset);
            if (bytesRead === 0) fail("PDF_CHANGED", "The selected file ended during fingerprinting.");
            const chunk = buffer.subarray(0, bytesRead);
            if (header.length < 1024) {
                header = Buffer.concat([header, chunk.subarray(0, 1024 - header.length)]);
            }
            hash.update(chunk);
            offset += bytesRead;
        }
        if (!/%PDF-[0-9]\.[0-9]/.test(header.toString("latin1"))) {
            fail("NOT_PDF_HEADER", "The file lacks the expected PDF header marker.");
        }
        const after = await handle.stat({ bigint: true });
        const afterPath = await fs.lstat(selected, { bigint: true });
        if (!afterPath.isFile() || afterPath.isSymbolicLink() ||
            statToken(before) !== statToken(after) || statToken(before) !== statToken(afterPath) ||
            normalizedLocalPath(await fs.realpath(selected)) !== selected) {
            fail("PDF_CHANGED", "The selected PDF changed during fingerprinting.");
        }
        return {
            sha256: hash.digest("hex"), byteLength: offset,
            token: statToken(before)
        };
    } catch (error) {
        if (error instanceof ProvenanceError) throw error;
        // Do not expose raw OS error messages that may include private paths.
        fail("PDF_READ_FAILED", "Could not read the explicitly selected local PDF.");
    } finally {
        if (handle) await handle.close();
    }
}

// Deterministic JSON for evidence digests. Object property order is irrelevant;
// array ordering is preserved (e.g. ordered vertices and points).
function canonicalJson(value) {
    const stack = new Set();
    let nodes = 0;
    function encode(item, depth) {
        if (++nodes > 1_000_000 || depth > 64) fail("DIGEST_LIMIT", "Evidence exceeds digest structural limits.");
        if (item === null || typeof item === "string" || typeof item === "boolean") return JSON.stringify(item);
        if (typeof item === "number") {
            if (!Number.isFinite(item)) fail("INVALID_DIGEST_VALUE", "Non-finite evidence number.");
            return JSON.stringify(item);
        }
        if (!object(item) && !Array.isArray(item)) fail("INVALID_DIGEST_VALUE", "Evidence is not JSON data.");
        if (stack.has(item)) fail("INVALID_DIGEST_VALUE", "Cyclic evidence.");
        stack.add(item);
        let result;
        if (Array.isArray(item)) {
            result = "[" + Array.from(item, entry => encode(entry, depth + 1)).join(",") + "]";
        } else {
            const prototype = Object.getPrototypeOf(item);
            if (prototype !== Object.prototype && prototype !== null) {
                fail("INVALID_DIGEST_VALUE", "Evidence object is not plain JSON.");
            }
            result = "{" + Object.keys(item).sort().map(key =>
                JSON.stringify(key) + ":" + encode(item[key], depth + 1)).join(",") + "}";
        }
        stack.delete(item);
        return result;
    }
    return encode(value, 0);
}

const digest = value => crypto.createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
const evidenceKey = (kind, sha, id) => digest([FORMAT, kind, sha, id]);

function assertTab(payload, selectedPath) {
    if (!object(payload) || payload.ok !== true || !Array.isArray(payload.tabs) ||
        payload.tabs.length !== 1 || payload.tabs[0]?.active !== true) {
        fail("TAB_PRECONDITION", "Open exactly one saved disposable PDF and keep it active.");
    }
    const tab = payload.tabs[0];
    if (tab.modified !== false || tab.isUntitled !== false) {
        fail("UNSAVED_DOCUMENT", "Save the disposable PDF manually before fingerprinting; unsaved evidence is not bound.");
    }
    // Provider path is data only, compared to the operator-selected path.
    if (typeof tab.filePath !== "string" || normalizedLocalPath(tab.filePath) !== selectedPath ||
        tab.fileName !== path.basename(selectedPath)) {
        fail("DOCUMENT_PATH_MISMATCH", "Active document path does not match the explicitly selected PDF.");
    }
    if (!safeInteger(tab.pageCount) || tab.pageCount < 1 || !safeInteger(tab.annotationCount)) {
        fail("TAB_METADATA", "Active tab lacks the expected collection observations.");
    }
    return tab;
}

function possibleScheduleOverlaps(schedules) {
    const groups = new Map();
    for (const s of schedules) {
        for (const o of s.numericObservations) {
            if (o.status !== "unlinked-observation" || !o.quantity) continue;
            const normalized = o.quantity.normalized;
            const k = canonicalJson([o.quantity.kind, normalized.unit, normalized.value]);
            if (!groups.has(k)) {
                groups.set(k, {
                    kind: o.quantity.kind,
                    normalized: { ...normalized },
                    scheduleIds: []
                });
            }
            const group = groups.get(k);
            if (!group.scheduleIds.includes(s.scheduleId)) group.scheduleIds.push(s.scheduleId);
        }
    }
    return [...groups.values()].filter(g => g.scheduleIds.length > 1).map(g => ({
        ...g, scheduleIds: g.scheduleIds.sort(),
        status: "possible-overlap-not-proven-duplicate"
    })).sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
}

async function captureEngineeringEvidence(client, operatorPdfPath) {
    const selected = normalizedLocalPath(operatorPdfPath);
    const first = await client.listTabs();
    const tab = assertTab(first, selected);
    const fileBefore = await hashSelectedPdf(selected);

    const pages = await client.getPageCount();
    const annotations = await client.listAnnotations();
    const takeoff = await client.getTakeoff();
    const layers = await client.listLayers();

    const last = await client.listTabs();
    assertTab(last, selected);
    if (canonicalJson(first) !== canonicalJson(last)) {
        fail("TAB_CHANGED", "Document tab observations changed during capture.");
    }
    if (takeoff.document !== tab.fileName || pages.pageCount !== tab.pageCount ||
        annotations.count !== tab.annotationCount) {
        fail("SOURCE_MISMATCH", "Document filename, page count, or annotation count observations disagree.");
    }

    const fileAfter = await hashSelectedPdf(selected);
    if (fileBefore.sha256 !== fileAfter.sha256 ||
        fileBefore.byteLength !== fileAfter.byteLength || fileBefore.token !== fileAfter.token) {
        fail("PDF_CHANGED", "The selected file changed between fingerprint observations.");
    }

    const evidence = normalizeEngineeringSnapshot({ pages, annotations, takeoff, layers });
    if (evidence.issues.length) fail("SNAPSHOT_REVIEW", "Source collection observations require review.");
    const sha = fileAfter.sha256;
    const rawAnnotations = new Map(annotations.annotations.map(a => [a.id, a]));
    const rawSchedules = new Map(takeoff.schedules.map(s => [s.id, s]));

    const annotationObservations = evidence.annotations.map(a => ({
        observationKey: evidenceKey("annotation", sha, a.annotationId),
        evidenceDigest: digest([rawAnnotations.get(a.annotationId), a]),
        sourceFileSha256: sha,
        ...a
    }));
    const scheduleObservations = evidence.schedules.map(s => ({
        observationKey: evidenceKey("schedule", sha, s.scheduleId),
        evidenceDigest: digest([rawSchedules.get(s.scheduleId), s]),
        sourceFileSha256: sha,
        ...s
    }));
    const snapshot = {
        format: FORMAT,
        provider: "open-pdf-studio",
        document: {
            sourceFileSha256: sha,
            byteLength: fileAfter.byteLength,
            pageCount: pages.pageCount,
            localFileFingerprintVerified: true,
            association: "stable-saved-file-observation",
            opossumDrawingRevisionVerified: false,
            annotationMembershipInFileVerified: false,
            calibrationVerified: false,
            snapshotIsAtomic: false
        },
        annotationObservations,
        scheduleObservations,
        possibleScheduleOverlaps: possibleScheduleOverlaps(evidence.schedules),
        summary: evidence.summary,
        approval: "review-required",
        eligibleForOperationalImport: false
    };
    freezeTree(snapshot);
    issuedSnapshots.add(snapshot);
    return snapshot;
}

function validateForComparison(snapshot) {
    if (!object(snapshot) || !issuedSnapshots.has(snapshot) || snapshot.format !== FORMAT ||
        snapshot.provider !== "open-pdf-studio" ||
        snapshot.eligibleForOperationalImport !== false ||
        snapshot.document?.localFileFingerprintVerified !== true ||
        typeof snapshot.document.sourceFileSha256 !== "string" ||
        !SHA256.test(snapshot.document.sourceFileSha256)) {
        fail("INVALID_PROVENANCE", "Expected a review-only fingerprint-associated snapshot.");
    }
    for (const [type, list, idField] of [
        ["annotation", snapshot.annotationObservations, "annotationId"],
        ["schedule", snapshot.scheduleObservations, "scheduleId"]
    ]) {
        if (!Array.isArray(list)) fail("INVALID_PROVENANCE", "Missing observation collection.");
        const seen = new Set();
        for (const entry of list) {
            if (!object(entry) || typeof entry[idField] !== "string" ||
                entry[idField].length === 0 ||
                entry.sourceFileSha256 !== snapshot.document.sourceFileSha256 ||
                entry.observationKey !== evidenceKey(type, entry.sourceFileSha256, entry[idField]) ||
                typeof entry.evidenceDigest !== "string" || !SHA256.test(entry.evidenceDigest) ||
                seen.has(entry.observationKey)) fail("INVALID_PROVENANCE", "Invalid or duplicate observation identity.");
            seen.add(entry.observationKey);
        }
    }
}

// Comparison is deliberately local and in-memory. SHA256 equality is not a
// substitute for an authenticated OPOSSUM project/revision authorization gate.
function compareObservations(previous, current, sameFile) {
    if (!sameFile) return {
        exactReplays: 0, conflicts: 0, newObservations: current.length,
        previouslyNotObservedAgain: 0
    };
    const prior = new Map(previous.map(o => [o.observationKey, o.evidenceDigest]));
    let exactReplays = 0;
    let conflicts = 0;
    let newObservations = 0;
    for (const item of current) {
        if (!prior.has(item.observationKey)) newObservations++;
        else if (prior.get(item.observationKey) === item.evidenceDigest) exactReplays++;
        else conflicts++;
        prior.delete(item.observationKey);
    }
    return { exactReplays, conflicts, newObservations, previouslyNotObservedAgain: prior.size };
}

function compareEngineeringEvidence(previous, current) {
    validateForComparison(previous);
    validateForComparison(current);
    const sameFile = previous.document.sourceFileSha256 === current.document.sourceFileSha256;
    return {
        documentScope: sameFile ? "same-file-bytes" : "different-file-bytes-no-deduplication",
        annotations: compareObservations(previous.annotationObservations, current.annotationObservations, sameFile),
        schedules: compareObservations(previous.scheduleObservations, current.scheduleObservations, sameFile),
        noDeletionAuthorized: true,
        eligibleForOperationalImport: false
    };
}

module.exports = Object.freeze({
    captureEngineeringEvidence, compareEngineeringEvidence, ProvenanceError
});
