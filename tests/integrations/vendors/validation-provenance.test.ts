import assert from "node:assert/strict";
import { test } from "node:test";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import type { VendorObservationKind, CanonicalVendorProvenance, VendorSourceOperation } from "../../../src/lib/integrations/vendors/contracts/provenance";
import { createVendorCanonicalFingerprint, createVendorRawEvidenceFingerprint } from "../../../src/lib/integrations/vendors/provenance/fingerprint";
import { VendorReplayError } from "../../../src/lib/integrations/vendors/provenance/replay";
import { validateVendorPayload, type VendorValidationResult } from "../../../src/lib/integrations/vendors/validation/core";
import {
    validateCanonicalVendorProvenance as validate, normalizeVendorObservation as normalize,
    createVendorNormalizationOrchestrator, vendorEvidenceFingerprintDecoder,
    vendorEvidenceRetentionDecoder, VENDOR_PROVENANCE_VALIDATION_LIMITS as limits,
    type VendorNormalizationContext,
} from "../../../src/lib/integrations/vendors/validation/provenance";

const scope: VendorCatalogScope = { workspaceId: "workspace-a", connectionId: "connection-a", connectorId: "fixture-vendor", environment: "demonstration", catalogNamespace: "fixture-catalog" };
const identity = { scope, externalProductId: "00042", externalVariantId: "variant-a" };
const processing = { connectorContractVersion: "1.0.0", connectorImplementationVersion: "1.2.0", normalizationVersion: "1.0.0" };
const observedAt = "2026-12-26T17:00:00Z";
const operationByKind: Record<VendorObservationKind, VendorSourceOperation> = {
    product: { capability: "product-detail", operationName: "getProduct" },
    pricing: { capability: "pricing", operationName: "getPricing" },
    availability: { capability: "availability", operationName: "getAvailability" },
    specifications: { capability: "technical-specifications", operationName: "getSpecifications" },
    documentation: { capability: "technical-documents", operationName: "getDocuments" },
};
const context = (kind: VendorObservationKind = "product"): VendorNormalizationContext => ({
    expectedScope: scope, expectedKind: kind, expectedOperation: operationByKind[kind], expectedProcessing: processing,
    expectedRequestId: "request-1", retrievalEventId: "event-1", expectedProductIdentity: identity,
    pricingPolicy: { approvedCurrencyCodes: ["USD", "CAD"] },
});
function provenance(kind: VendorObservationKind = "product"): CanonicalVendorProvenance {
    return {
        schemaVersion: "1.0.0", scope, observationKind: kind,
        source: { authority: "demonstration-provider", channel: "demonstration-api", sourceName: "Fixture catalog", operation: operationByKind[kind] },
        processing, request: { requestId: "request-1", externalRequestReference: "ext-001", retrievalBatchId: "batch-1" },
        timing: { retrievedAt: observedAt, normalizedAt: "2026-12-26T17:00:01Z" },
        evidence: { status: "not-retained", reason: "Fixture only" },
        verification: { sourceStatus: "unverified", integrityStatus: "not-checked" },
        normalization: { completeness: "partial", transformations: [{ kind: "direct-mapping", sourceField: "part.id", canonicalField: "/identity/externalProductId", description: "Source identifier preserved" }] },
    };
}
function product() {
    return { schemaVersion: "1.0.0", identity, description: { name: "Fixture hinge" }, identifiers: [],
        classification: { kind: "hardware", basis: "connector-mapped", sourceCategories: [] }, lifecycleStatus: "active" };
}
function data(kind: VendorObservationKind): object {
    const base = { schemaVersion: "1.0.0", productIdentity: identity, observedAt };
    switch (kind) {
        case "product": return product();
        case "pricing": return { ...base, offers: [] };
        case "availability": return { ...base, coverage: "unspecified", records: [] };
        case "specifications": return { ...base, dimensions: [], weights: [], directionalProperties: [], unitRelationships: [], technicalProperties: [] };
        case "documentation": return { ...base, documents: [], complianceClaims: [] };
    }
}
function envelope(kind: VendorObservationKind = "product") {
    return { provenance: provenance(kind), data: data(kind) };
}
function withProvenance(patch: object) {
    return { ...envelope(), provenance: { ...provenance(), ...patch } };
}
function ok<T>(result: VendorValidationResult<T>): T {
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) throw new Error("Expected accepted fixture");
    return result.data;
}
function fail<T>(result: VendorValidationResult<T>, path: string) {
    assert.equal(result.ok, false, JSON.stringify(result));
    if (result.ok) throw new Error("Expected rejection");
    assert.equal(result.issue.path, path);
}

test("N01: full provenance retained exactly", () => assert.deepEqual(ok(validate(provenance(), scope)), provenance()));
test("N02: schema version enforced", () => fail(validate({ ...provenance(), schemaVersion: "2.0.0" }, scope), "/schemaVersion"));
test("N03: cross-workspace scope rejected", () => fail(validate({ ...provenance(), scope: { ...scope, workspaceId: "other" } }, scope), "/scope"));
test("N04: cross-connection scope rejected", () => fail(validate({ ...provenance(), scope: { ...scope, connectionId: "other" } }, scope), "/scope"));
test("N05: unknown observation kind rejected", () => fail(validate({ ...provenance(), observationKind: "inventory" }, scope), "/observationKind"));
test("N06: unsupported capability rejected", () => fail(validate({ ...provenance(), source: { ...provenance().source, operation: { capability: "purchase", operationName: "buy" } } }, scope), "/source/operation/capability"));
test("N07: mismatched capability and observation rejected", () => fail(validate({ ...provenance(), source: { ...provenance().source, operation: operationByKind.pricing } }, scope), "/source/operation/capability"));
test("N08: demonstration source cannot appear in production", () => {
    const production = { ...scope, environment: "production" as const };
    fail(validate({ ...provenance(), scope: production }, production), "/source");
});
test("N09: operation URL and query rejected", () => fail(validate({ ...provenance(), source: { ...provenance().source, operation: { capability: "product-detail", operationName: "https://example.com?token=fixture" } } }, scope), "/source/operation/operationName"));
test("N10: external request URL rejected", () => fail(validate({ ...provenance(), request: { requestId: "request-1", externalRequestReference: "https://example.com" } }, scope), "/request/externalRequestReference"));
test("N11: authorization metadata rejected without leaking value", () => {
    const result = validate({ ...provenance(), source: { ...provenance().source, sourceName: "Authorization: Bearer fixture-secret" } }, scope);
    fail(result, "/source/sourceName");
    assert.ok(!JSON.stringify(result).includes("fixture-secret"));
});
test("N12: invalid normalization chronology rejected", () => fail(validate({ ...provenance(), timing: { retrievedAt: observedAt, normalizedAt: "2026-12-26T16:59:59Z" } }, scope), "/timing/normalizedAt"));
test("N13: equivalent offset timestamp chronology accepted", () => { ok(validate({ ...provenance(), timing: { retrievedAt: observedAt, normalizedAt: "2026-12-26T19:00:00+02:00" } }, scope)); });
test("N14: subsecond reversal rejected", () => fail(validate({ ...provenance(), timing: { retrievedAt: "2026-12-26T17:00:00.000000002Z", normalizedAt: "2026-12-26T17:00:00.000000001Z" } }, scope), "/timing/normalizedAt"));
test("N15: source timestamps never invented", () => assert.equal(Object.hasOwn(ok(validate(provenance(), scope)).timing, "sourceObservedAt"), false));
test("N16: independent source timestamps preserved", () => {
    const timing = { ...provenance().timing, sourceUpdatedAt: "2026-12-27T00:00:00Z" };
    assert.deepEqual(ok(validate({ ...provenance(), timing }, scope)).timing, timing);
});
test("N17: malformed source timestamp rejected", () => fail(validate({ ...provenance(), timing: { ...provenance().timing, sourceObservedAt: "2026-02-30T00:00:00Z" } }, scope), "/timing/sourceObservedAt"));
const canonical = createVendorCanonicalFingerprint(product());
const raw = createVendorRawEvidenceFingerprint(new Uint8Array([1, 2, 3]), "raw-response-bytes");
const external = createVendorRawEvidenceFingerprint(new Uint8Array([1, 2, 3]), "external-document-bytes");
for (const fingerprint of [canonical, raw, external]) {
    test("Fingerprint domain: " + fingerprint.scope, () => assert.deepEqual(ok(validateVendorPayload(fingerprint, vendorEvidenceFingerprintDecoder)), fingerprint));
}
test("N21: invalid digest length rejected", () => fail(validateVendorPayload({ ...canonical, digest: "a" }, vendorEvidenceFingerprintDecoder), "/digest"));
test("N22: uppercase canonical digest rejected", () => fail(validateVendorPayload({ ...canonical, digest: "A".repeat(64) }, vendorEvidenceFingerprintDecoder), "/digest"));
test("N23: unsupported fingerprint algorithm rejected", () => fail(validateVendorPayload({ ...canonical, algorithm: "sha512" }, vendorEvidenceFingerprintDecoder), "/algorithm"));
test("N24: unsupported fingerprint version rejected", () => fail(validateVendorPayload({ ...canonical, fingerprintVersion: "unknown" }, vendorEvidenceFingerprintDecoder), "/fingerprintVersion"));
test("N25: retention reference forbidden for fingerprint-only", () => fail(validateVendorPayload({ status: "fingerprint-only", fingerprint: raw, evidenceReference: "evidence-1" }, vendorEvidenceRetentionDecoder), ""));
test("N26: retained reference must be opaque", () => fail(validateVendorPayload({ status: "retained", fingerprint: raw, evidenceReference: "C:/file.json" }, vendorEvidenceRetentionDecoder), "/evidenceReference"));
test("N27: retained structure permitted, not attested", () => { ok(validateVendorPayload({ status: "retained", fingerprint: raw, evidenceReference: "evidence-1" }, vendorEvidenceRetentionDecoder)); });
test("N28: unknown retention status has strict shape", () => {
    ok(validateVendorPayload({ status: "unknown" }, vendorEvidenceRetentionDecoder));
    fail(validateVendorPayload({ status: "unknown", fingerprint: raw }, vendorEvidenceRetentionDecoder), "");
});
test("N29: verified source requires checked timestamp", () => fail(validate({ ...provenance(), verification: { sourceStatus: "verified", integrityStatus: "not-checked" } }, scope), "/verification/checkedAt"));
test("N30: digest assertion requires fingerprint evidence", () => fail(validate({ ...provenance(), verification: { sourceStatus: "unverified", integrityStatus: "digest-matched", checkedAt: observedAt } }, scope), "/verification/integrityStatus"));
test("N31: unsupported completeness rejected", () => fail(validate({ ...provenance(), normalization: { completeness: "all-catalog", transformations: [] } }, scope), "/normalization/completeness"));
test("N32: transformation credentials rejected", () => fail(validate({ ...provenance(), normalization: { completeness: "partial", transformations: [{ kind: "redaction", description: "api_key=fixture-secret" }] } }, scope), "/normalization/transformations/0/description"));
test("N33: transformation field may not contain query", () => fail(validate({ ...provenance(), normalization: { completeness: "partial", transformations: [{ kind: "direct-mapping", sourceField: "key?token=abc", description: "Mapped" }] } }, scope), "/normalization/transformations/0/sourceField"));
test("N34: transformation collection bounded", () => fail(validate({ ...provenance(), normalization: { completeness: "unknown", transformations: Array.from({ length: limits.transformations + 1 }, () => ({ kind: "omission", description: "Not mapped" })) } }, scope), "/normalization/transformations"));
test("N35: unknown raw body excluded", () => fail(validate({ ...provenance(), rawResponse: "fixture" }, scope), ""));
for (const kind of ["product", "pricing", "availability", "specifications", "documentation"] as const) {
    test("Dispatch: valid " + kind, () => {
        const result = ok(normalize(envelope(kind), context(kind)));
        assert.equal(result.kind, kind);
        assert.equal(result.replayRecord.identity.observationKind, kind);
        assert.deepEqual(result.observation.data, data(kind));
        assert.equal(result.replayDecision.classification, "new-observation");
    });
    test("Dispatch: reject malformed " + kind, () => {
        fail(normalize({ ...envelope(kind), data: { ...data(kind), schemaVersion: "bad" } }, context(kind)), "/data/schemaVersion");
    });
}
test("N46: provenance kind cannot select different validator", () => fail(normalize(envelope("pricing"), context()), "/provenance/observationKind"));
test("N47: request mismatch rejected", () => fail(normalize(withProvenance({ request: { requestId: "request-2" } }), context()), "/provenance/request/requestId"));
test("N48: operation name mismatch rejected", () => fail(normalize(withProvenance({ source: { ...provenance().source, operation: { capability: "product-detail", operationName: "unexpected" } } }), context()), "/provenance/source/operation/operationName"));
test("N49: capability mismatch rejected even if compatible", () => fail(normalize(withProvenance({ source: { ...provenance().source, operation: { capability: "product-search", operationName: "getProduct" } } }), context()), "/provenance/source/operation/capability"));
for (const key of ["connectorContractVersion", "connectorImplementationVersion", "normalizationVersion"] as const) {
    test("Processing mismatch: " + key, () => fail(normalize(withProvenance({ processing: { ...processing, [key]: "2.0.0" } }), context()), "/provenance/processing/" + key));
}
test("N53: wrong product cannot enter requested product stream", () => fail(normalize({ ...envelope(), data: { ...product(), identity: { ...identity, externalProductId: "42" } } }, context()), "/data/identity"));
test("N54: wrong variant rejected", () => fail(normalize({ ...envelope(), data: { ...product(), identity: { ...identity, externalVariantId: "variant-b" } } }, context()), "/data/identity"));
test("N55: SKU changes do not change product key", () => { ok(normalize({ ...envelope(), data: { ...product(), identity: { ...identity, vendorSku: "NEW-SKU" } } }, context())); });
test("N56: data scope independent of provenance scope", () => fail(normalize({ ...envelope(), data: { ...product(), identity: { ...identity, scope: { ...scope, connectionId: "other" } } } }, context()), "/data/identity/scope"));
test("N57: retention assertion rejected by orchestration", () => fail(normalize(withProvenance({ evidence: { status: "retained", fingerprint: raw, evidenceReference: "evidence-1" } }), context()), "/provenance/evidence/status"));
test("N58: source verification assertion rejected by orchestration", () => fail(normalize(withProvenance({ verification: { sourceStatus: "verified", integrityStatus: "not-checked", checkedAt: observedAt } }), context()), "/provenance/verification/sourceStatus"));
test("N59: digest-matched assertion rejected by orchestration", () => fail(normalize(withProvenance({ evidence: { status: "fingerprint-only", fingerprint: canonical }, verification: { sourceStatus: "unverified", integrityStatus: "digest-matched", checkedAt: observedAt } }), context()), "/provenance/verification/integrityStatus"));
test("N60: verification reference rejected by orchestration", () => fail(normalize(withProvenance({ verification: { sourceStatus: "unverified", integrityStatus: "not-checked", verificationReference: "fake-check" } }), context()), "/provenance/verification"));
test("N61: canonical fingerprint must match validated content", () => fail(normalize(withProvenance({ evidence: { status: "fingerprint-only", fingerprint: createVendorCanonicalFingerprint({ different: true }) } }), context()), "/provenance/evidence/fingerprint"));
test("N62: matching canonical fingerprint retained without attestation", () => {
    const output = ok(normalize(withProvenance({ evidence: { status: "fingerprint-only", fingerprint: canonical } }), context()));
    assert.deepEqual(output.replayRecord.fingerprint, canonical);
    assert.equal(output.observation.provenance.verification.integrityStatus, "not-checked");
});
test("N63: raw evidence fingerprint is not compared to canonical content", () => {
    const output = ok(normalize(withProvenance({ evidence: { status: "fingerprint-only", fingerprint: raw } }), context()));
    assert.deepEqual(output.replayRecord.fingerprint, canonical);
    assert.deepEqual(output.observation.provenance.evidence, { status: "fingerprint-only", fingerprint: raw });
});
test("N64: external document fingerprint not treated as canonical", () => { ok(normalize(withProvenance({ evidence: { status: "fingerprint-only", fingerprint: external } }), context())); });
test("N65: explicit duplicate source update fields must agree", () => {
    const input = envelope("pricing");
    fail(normalize({ data: { ...input.data, sourceUpdatedAt: observedAt }, provenance: { ...input.provenance, timing: { ...input.provenance.timing, sourceUpdatedAt: "2026-12-25T00:00:00Z" } } }, context("pricing")), "/provenance/timing/sourceUpdatedAt");
});
test("N66: equivalent offset source update fields accepted", () => {
    const input = envelope("documentation");
    ok(normalize({ data: { ...input.data, sourceUpdatedAt: observedAt }, provenance: { ...input.provenance, timing: { ...input.provenance.timing, sourceUpdatedAt: "2026-12-26T19:00:00+02:00" } } }, context("documentation")));
});
test("N67: replay same event same data suppressed", () => {
    const candidate = ok(normalize(envelope(), context()));
    assert.deepEqual(ok(normalize(envelope(), context(), { exact: candidate.replayRecord })).replayDecision, { classification: "exact-replay", disposition: "suppress" });
});
test("N68: same event changed content rejected by replay classification", () => {
    const candidate = ok(normalize(envelope(), context()));
    const changed = { ...envelope(), data: { ...product(), description: { name: "Changed" } } };
    assert.deepEqual(ok(normalize(changed, context(), { exact: candidate.replayRecord })).replayDecision, { classification: "identity-conflict", disposition: "reject" });
});
test("N69: independent event unchanged content accepted", () => {
    const candidate = ok(normalize(envelope(), context()));
    assert.deepEqual(ok(normalize(envelope(), { ...context(), retrievalEventId: "event-2" }, { previous: candidate.replayRecord })).replayDecision, { classification: "unchanged-content", disposition: "accept" });
});
test("N70: independent event changed content accepted", () => {
    const candidate = ok(normalize(envelope(), context()));
    const changed = { ...envelope(), data: { ...product(), description: { name: "Changed" } } };
    assert.deepEqual(ok(normalize(changed, { ...context(), retrievalEventId: "event-2" }, { previous: candidate.replayRecord })).replayDecision, { classification: "changed-content", disposition: "accept" });
});
test("N71: wrong stream history fails closed", () => {
    const candidate = ok(normalize(envelope(), { ...context(), observationDiscriminator: "context-a" }));
    assert.throws(() => normalize(envelope(), { ...context(), observationDiscriminator: "context-b" }, { exact: candidate.replayRecord }), VendorReplayError);
});
test("N72: provenance changes alone do not alter canonical fingerprint", () => {
    const first = ok(normalize(envelope(), context()));
    const second = ok(normalize(withProvenance({ normalization: { completeness: "unknown", transformations: [] } }), context()));
    assert.deepEqual(first.replayRecord.fingerprint, second.replayRecord.fingerprint);
});
test("N73: normalization output is immutable and original input untouched", () => {
    const input = envelope();
    const snapshot = JSON.stringify(input);
    const output = ok(normalize(input, context()));
    for (const value of [output, output.observation, output.observation.data, output.observation.provenance, output.replayRecord, output.replayDecision]) assert.ok(Object.isFrozen(value));
    assert.equal(JSON.stringify(input), snapshot);
    assert.equal(Object.isFrozen(input), false);
});
test("N74: context snapshot independent of caller mutation", () => {
    const original = { ...context(), expectedRequestId: "request-1" };
    const run = createVendorNormalizationOrchestrator(original);
    original.expectedRequestId = "changed";
    ok(run(envelope()));
});
test("N75: invalid trusted currency policy throws", () => assert.throws(() => createVendorNormalizationOrchestrator({ ...context(), pricingPolicy: { approvedCurrencyCodes: ["usd"] } })));
test("N76: specific operations require trusted product", () => {
    const { expectedProductIdentity, ...rest } = context();
    assert.ok(expectedProductIdentity);
    assert.throws(() => createVendorNormalizationOrchestrator(rest));
});
test("N77: product search can accept independently identified results", () => {
    const { expectedProductIdentity, ...rest } = context();
    assert.ok(expectedProductIdentity);
    const expectedOperation = { capability: "product-search", operationName: "search" } as const;
    ok(normalize(withProvenance({ source: { ...provenance().source, operation: expectedOperation } }), { ...rest, expectedOperation }));
});
test("N78: untrusted context injection into envelope rejected", () => fail(normalize({ ...envelope(), expectedScope: scope }, context()), ""));
test("N79: invalid data does not reach history classification", () => {
    const result = normalize({ ...envelope(), data: {} }, context(), { exact: {} as never });
    assert.equal(result.ok, false);
});
test("N80: accessor not invoked at boundary", () => {
    let executed = false;
    const input = { ...envelope(), get raw() { executed = true; return "fixture"; } };
    fail(normalize(input, context()), "");
    assert.equal(executed, false);
});
test("N81: canonical pricing currency policy enforced through orchestration", () => {
    const input = envelope("pricing");
    const offer = {
        status: "available", priceType: "list", audience: { visibility: "public" }, terms: { taxTreatment: "excluded", freightTreatment: "conditional" },
        price: { amount: "25.00", currency: { status: "known", currencyCode: "EUR" } },
        priceBasis: { kind: "per-package", quantity: "1", unit: { sourceUnitCode: "BOX", sourceUnitName: "Box" } },
    };
    fail(normalize({ ...input, data: { ...input.data, offers: [offer] } }, context("pricing")), "/data/offers/0/price/currency/currencyCode");
});
