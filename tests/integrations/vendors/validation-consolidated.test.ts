import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanonicalVendorProduct, CanonicalVendorProductIdentity, VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import type { CanonicalVendorPricingObservation } from "../../../src/lib/integrations/vendors/contracts/pricing";
import type { CanonicalVendorAvailabilityObservation } from "../../../src/lib/integrations/vendors/contracts/availability";
import type { CanonicalVendorSpecificationObservation } from "../../../src/lib/integrations/vendors/contracts/specifications";
import type { CanonicalVendorDocumentationObservation } from "../../../src/lib/integrations/vendors/contracts/documentation";
import type { CanonicalVendorProvenance, VendorObservationKind } from "../../../src/lib/integrations/vendors/contracts/provenance";
import { createVendorProductKey } from "../../../src/lib/integrations/vendors/provenance/identity";
import { createVendorCanonicalFingerprint, createVendorRawEvidenceFingerprint, VENDOR_SERIALIZATION_LIMITS } from "../../../src/lib/integrations/vendors/provenance/fingerprint";
import { createVendorReplayStreamKey, VendorReplayError, type VendorReplayHistory } from "../../../src/lib/integrations/vendors/provenance/replay";
import type { VendorValidationCode, VendorValidationResult } from "../../../src/lib/integrations/vendors/validation/core";
import { createVendorNormalizationOrchestrator, normalizeVendorObservation, type VendorNormalizationContext, type NormalizedVendorObservation } from "../../../src/lib/integrations/vendors/validation/provenance";

const kinds = ["product", "pricing", "availability", "specifications", "documentation"] as const;
const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a", connectionId: "connection-a", connectorId: "fixture-industrial",
    environment: "demonstration", catalogNamespace: "fasteners",
});
const observedAt = "2026-12-26T17:00:00Z";
const operation = { capability: "product-detail", operationName: "getProductBundle" } as const;
const processing = { connectorContractVersion: "1.0.0", connectorImplementationVersion: "1.0.0", normalizationVersion: "1.0.0" };
const unit = { sourceUnitCode: "EA", sourceUnitName: "Each" };
const usd = { status: "known", currencyCode: "USD" } as const;
type Bundle = {
    product: CanonicalVendorProduct;
    pricing: CanonicalVendorPricingObservation;
    availability: CanonicalVendorAvailabilityObservation;
    specifications: CanonicalVendorSpecificationObservation;
    documentation: CanonicalVendorDocumentationObservation;
};
function identity(activeScope = scope, externalProductId = "00042", externalVariantId = "A"): CanonicalVendorProductIdentity {
    return { scope: activeScope, externalProductId, externalVariantId, vendorSku: "FAST-00042-A" };
}
function bundle(id = identity()): Bundle {
    const base = { schemaVersion: "1.0.0" as const, productIdentity: id, observedAt };
    const mm = { status: "recognized", sourceUnitName: "Millimeter", sourceUnitCode: "MM", canonicalUnitCode: "mm", family: "length", system: "metric" } as const;
    return {
        product: {
            schemaVersion: "1.0.0", identity: id, description: { name: "Fixture fastener" },
            manufacturer: { name: "Fixture manufacturer", partNumber: "M-00042" },
            identifiers: [{ scheme: "manufacturer-part-number", value: "M-00042" }],
            classification: { kind: "fastener", basis: "connector-mapped", sourceCategories: [{ name: "Bolts", externalCategoryId: "001" }] },
            lifecycleStatus: "active",
        },
        pricing: {
            ...base, offers: [{
                status: "available", externalOfferId: "list-001", priceType: "list", audience: { visibility: "public" },
                terms: { taxTreatment: "excluded", freightTreatment: "conditional" },
                price: { amount: "000125.0000", currency: usd },
                priceBasis: { kind: "per-unit", quantity: "100", unit },
            }],
        },
        availability: {
            ...base, coverage: "aggregate-only", records: [{
                scope: { kind: "aggregate" }, status: "in-stock",
                stockQuantities: [{ basis: "available-to-order", quantity: { status: "known", quantity: "000500.00", unit } }],
                fulfillmentMethods: ["warehouse-shipment"],
                leadTimes: [{ stage: "dispatch", duration: { minimum: "1", maximum: "3", unit: "business-days", confidence: "estimated" } }],
                scheduleWindows: [{ event: "expected-delivery", earliest: { kind: "date", value: "2027-01-04" }, latest: { kind: "date", value: "2027-01-06" }, confidence: "estimated" }],
            }],
        },
        specifications: {
            ...base, materialProfile: "discrete-component",
            dimensions: [{ scope: "product", axis: "length", basis: "actual", measurement: { value: "00025.4000", unit: mm }, authority: "manufacturer-reported" }],
            weights: [], directionalProperties: [], unitRelationships: [], technicalProperties: [],
        },
        documentation: {
            ...base, manufacturer: { identity: { name: "Fixture manufacturer", partNumber: "M-00042" } },
            documents: [{
                identity: { externalDocumentId: "draw-1", externalRevisionId: "rev-B" }, kind: "engineering-drawing", title: "Fixture drawing",
                format: { format: "pdf", sourceFileName: "fixture.pdf" }, locator: { kind: "external-url", url: "https://example.com/fixture.pdf" },
                revision: { lifecycleStatus: "current", supersedes: [{ externalDocumentId: "draw-1", externalRevisionId: "rev-A" }] },
                applicability: [{ kind: "product-variant", productIdentity: id, externalVariantId: id.externalVariantId ?? "A" }],
                usage: { access: "license-restricted", licenseReference: "fixture-license" },
            }],
            complianceClaims: [{
                externalClaimId: "claim-1", kind: "manufacturer-declaration", schemeName: "Fixture standard", reportedStatus: "reported-active",
                verificationStatus: "unverified", applicability: [{ kind: "product", productIdentity: id }],
                supportingDocuments: [{ externalDocumentId: "draw-1", externalRevisionId: "rev-B" }],
            }],
        },
    };
}
function context(kind: VendorObservationKind, id = identity(), event = "event-01"): VendorNormalizationContext {
    return {
        expectedScope: id.scope, expectedKind: kind, expectedOperation: operation,
        expectedProcessing: processing, expectedRequestId: "request-01", retrievalEventId: event,
        expectedProductIdentity: id, pricingPolicy: { approvedCurrencyCodes: ["USD", "CAD"] },
    };
}
function envelope<K extends VendorObservationKind>(kind: K, id = identity(), data: Bundle[K] = bundle(id)[kind]) {
    const provenance: CanonicalVendorProvenance = {
        schemaVersion: "1.0.0", scope: id.scope, observationKind: kind,
        source: { authority: "manufacturer", channel: "vendor-api", sourceName: "Synthetic fixture", operation },
        processing, request: { requestId: "request-01", retrievalBatchId: "batch-01" },
        timing: { retrievedAt: observedAt, normalizedAt: "2026-12-26T17:00:01Z" },
        evidence: { status: "fingerprint-only", fingerprint: createVendorCanonicalFingerprint(data) },
        verification: { sourceStatus: "unverified", integrityStatus: "not-checked" },
        normalization: { completeness: "partial", transformations: [{ kind: "direct-mapping", description: "Source values retained" }] },
    };
    return { provenance, data };
}
function accepted<T>(result: VendorValidationResult<T>): T {
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) throw new Error("Expected accepted fixture");
    return result.data;
}
function reject<T>(result: VendorValidationResult<T>, code: VendorValidationCode, path: string): void {
    assert.deepEqual(result, { ok: false, issue: { code, path } });
}
function run(kind: VendorObservationKind, id = identity(), event = "event-01", history?: VendorReplayHistory): NormalizedVendorObservation {
    return accepted(normalizeVendorObservation(envelope(kind, id), context(kind, id, event), history));
}
function deepFrozen(value: unknown): void {
    if (value && typeof value === "object") {
        assert.ok(Object.isFrozen(value));
        for (const child of Object.values(value)) deepFrozen(child);
    }
}
function reorder(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(reorder);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)]));
    return value;
}

test("C01: five full observations from one retrieval share a product but no observation or stream keys", () => {
    const records = kinds.map(kind => run(kind).replayRecord);
    assert.equal(new Set(records.map(record => record.identity.productKey)).size, 1);
    assert.equal(new Set(records.map(record => record.identity.observationKey)).size, 5);
    assert.equal(new Set(records.map(createVendorReplayStreamKey)).size, 5);
    assert.equal(new Set(records.map(record => record.fingerprint.digest)).size, 5);
    assert.equal(records[0].identity.productKey, createVendorProductKey(identity()));
});
for (const kind of kinds) {
    test("Full bundle: preserved and deeply frozen " + kind, () => {
        const input = envelope(kind);
        const before = JSON.stringify(input);
        const output = accepted(normalizeVendorObservation(input, context(kind)));
        assert.equal(output.kind, kind);
        assert.deepEqual(output.observation, input);
        assert.deepEqual(output.replayRecord.fingerprint, createVendorCanonicalFingerprint(input.data));
        assert.equal(output.replayDecision.disposition, "accept");
        deepFrozen(output);
        assert.equal(JSON.stringify(input), before);
        assert.equal(Object.isFrozen(input), false);
    });
    test("Bundle replay: reordered keys suppress exact " + kind, () => {
        const first = run(kind);
        const retry = accepted(normalizeVendorObservation(reorder(envelope(kind)), context(kind), { exact: first.replayRecord }));
        assert.deepEqual(retry.replayDecision, { classification: "exact-replay", disposition: "suppress" });
    });
    test("Bundle replay: independent event with identical canonical content accepted " + kind, () => {
        const first = run(kind);
        const later = run(kind, identity(), "event-02", { previous: first.replayRecord });
        assert.deepEqual(later.replayDecision, { classification: "unchanged-content", disposition: "accept" });
        assert.notEqual(later.replayRecord.identity.observationKey, first.replayRecord.identity.observationKey);
        assert.equal(createVendorReplayStreamKey(later.replayRecord), createVendorReplayStreamKey(first.replayRecord));
    });
}
test("C17: cross-kind exact history fails even for same product and retrieval", () => {
    const prior = run("product");
    assert.throws(() => run("pricing", identity(), "event-01", { exact: prior.replayRecord }), (error: unknown) =>
        error instanceof VendorReplayError && error.code === "EXACT_LOOKUP_MISMATCH");
});
test("C18: cross-kind previous history fails even for same product", () => {
    const prior = run("specifications");
    assert.throws(() => run("documentation", identity(), "event-02", { previous: prior.replayRecord }), (error: unknown) =>
        error instanceof VendorReplayError && error.code === "PREVIOUS_LOOKUP_MISMATCH");
});
for (const changed of [
    { workspaceId: "workspace-b" }, { connectionId: "connection-b" }, { connectorId: "other-vendor" },
    { environment: "sandbox" as const }, { catalogNamespace: "other-catalog" },
]) {
    test("Namespace: isolate " + Object.keys(changed)[0], () => {
        const otherId = identity({ ...scope, ...changed });
        const first = run("pricing");
        const other = run("pricing", otherId);
        assert.notEqual(first.replayRecord.identity.namespaceKey, other.replayRecord.identity.namespaceKey);
        assert.notEqual(createVendorReplayStreamKey(first.replayRecord), createVendorReplayStreamKey(other.replayRecord));
        reject(normalizeVendorObservation(envelope("pricing", otherId), context("pricing")), "SCOPE_MISMATCH", "/provenance/scope");
        assert.throws(() => run("pricing", otherId, "event-02", { previous: first.replayRecord }), VendorReplayError);
    });
}
test("C24: leading-zero product identifiers separate independent streams", () => {
    const first = run("product");
    const other = run("product", identity(scope, "42"));
    assert.notEqual(first.replayRecord.identity.productKey, other.replayRecord.identity.productKey);
});
test("C25: product variants separate independent streams", () => {
    const first = run("availability");
    const other = run("availability", identity(scope, "00042", "B"));
    assert.notEqual(first.replayRecord.identity.productKey, other.replayRecord.identity.productKey);
});
test("C26: explicit query context discriminator isolates quantity contexts", () => {
    const input = envelope("pricing");
    const single = accepted(normalizeVendorObservation(input, { ...context("pricing"), observationDiscriminator: "qty-1" }));
    const bulk = accepted(normalizeVendorObservation(input, { ...context("pricing"), observationDiscriminator: "qty-100" }));
    assert.notEqual(createVendorReplayStreamKey(single.replayRecord), createVendorReplayStreamKey(bulk.replayRecord));
    assert.throws(() => normalizeVendorObservation(input, { ...context("pricing"), observationDiscriminator: "qty-100" }, { exact: single.replayRecord }), VendorReplayError);
});
test("C27: invalid pricing decimal fails before matching evidence or replay", () => {
    const input = envelope("pricing");
    const offer = input.data.offers[0];
    assert.equal(offer.status, "available");
    if (offer.status !== "available") throw new Error("Bad fixture");
    const data = { ...input.data, offers: [{ ...offer, price: { ...offer.price, amount: -125 } }] };
    reject(normalizeVendorObservation({ ...input, data }, context("pricing"), { exact: {} as never }), "INVALID_TYPE", "/data/offers/0/price/amount");
});
test("C28: vendor inventory quantities cannot masquerade as internal inventory", () => {
    const input = envelope("availability");
    reject(normalizeVendorObservation({ ...input, data: { ...input.data, internalInventoryBalance: 500 } }, context("availability")), "UNKNOWN_FIELD", "/data");
});
test("C29: incompatible unit metadata cannot pass via a valid envelope", () => {
    const input = envelope("specifications");
    const dimension = input.data.dimensions[0];
    const data = { ...input.data, dimensions: [{ ...dimension, measurement: { ...dimension.measurement, unit: { ...dimension.measurement.unit, family: "mass" } } }] };
    reject(normalizeVendorObservation({ ...input, data }, context("specifications")), "CONFLICT", "/data/dimensions/0/measurement/unit/family");
});
test("C30: documentation claim cannot elevate itself to verified", () => {
    const input = envelope("documentation");
    const data = { ...input.data, complianceClaims: [{ ...input.data.complianceClaims[0], verificationStatus: "verified" }] };
    reject(normalizeVendorObservation({ ...input, data }, context("documentation")), "INVALID_VALUE", "/data/complianceClaims/0/verificationStatus");
});
test("C31: data and provenance integrity checked independently", () => {
    const input = envelope("product");
    const changed = { ...input.data, description: { name: "Changed product" } };
    reject(normalizeVendorObservation({ ...input, data: changed }, context("product")), "CONFLICT", "/provenance/evidence/fingerprint");
});
test("C32: changed price accepted in new event without mutating earlier observation", () => {
    const input = envelope("pricing");
    const first = accepted(normalizeVendorObservation(input, context("pricing")));
    const offer = input.data.offers[0];
    if (offer.status !== "available") throw new Error("Bad fixture");
    const changed: CanonicalVendorPricingObservation = { ...input.data, offers: [{ ...offer, price: { ...offer.price, amount: "120.00" } }] };
    const output = accepted(normalizeVendorObservation(envelope("pricing", identity(), changed), context("pricing", identity(), "event-02"), { previous: first.replayRecord }));
    assert.deepEqual(output.replayDecision, { classification: "changed-content", disposition: "accept" });
    assert.deepEqual(first.observation.data, input.data);
});
test("C33: changed source timestamp is canonical content change", () => {
    const first = run("pricing");
    const input = envelope("pricing");
    const changed = { ...input.data, observedAt: "2026-12-26T16:59:59Z" };
    const result = accepted(normalizeVendorObservation(envelope("pricing", identity(), changed), context("pricing", identity(), "event-02"), { previous: first.replayRecord }));
    assert.equal(result.replayDecision.classification, "changed-content");
});
test("C34: partial empty response is an observation, not deletion authority", () => {
    const first = run("documentation");
    const empty = { ...bundle().documentation, documents: [], complianceClaims: [] };
    const result = accepted(normalizeVendorObservation(envelope("documentation", identity(), empty), context("documentation", identity(), "event-02"), { previous: first.replayRecord }));
    assert.equal(result.observation.provenance.normalization.completeness, "partial");
    assert.equal(result.replayDecision.classification, "changed-content");
    assert.equal(result.kind, "documentation");
    if (result.kind !== "documentation") throw new Error("Wrong category");
    assert.deepEqual(result.observation.data.documents, []);
    assert.ok(!Object.hasOwn(result, "delete"));
});
test("C35: provenance-only changes do not alter canonical replay fingerprint", () => {
    const first = run("product");
    const input = envelope("product");
    const updated = { ...input, provenance: { ...input.provenance, normalization: { completeness: "complete-for-request", transformations: [] } } };
    const retry = accepted(normalizeVendorObservation(updated, context("product"), { exact: first.replayRecord }));
    assert.deepEqual(retry.replayDecision, { classification: "exact-replay", disposition: "suppress" });
    assert.equal(retry.observation.provenance.normalization.completeness, "complete-for-request");
});
test("C36: raw evidence domain remains distinct from canonical fingerprint", () => {
    const input = envelope("availability");
    const raw = createVendorRawEvidenceFingerprint(new TextEncoder().encode(JSON.stringify(input.data)), "raw-response-bytes");
    const output = accepted(normalizeVendorObservation({ ...input, provenance: { ...input.provenance, evidence: { status: "fingerprint-only", fingerprint: raw } } }, context("availability")));
    assert.equal(output.replayRecord.fingerprint.scope, "canonical-content");
    assert.notEqual(output.replayRecord.fingerprint.digest, raw.digest);
    assert.equal(output.observation.provenance.verification.integrityStatus, "not-checked");
});
test("C37: nested unknown field issue must not disclose submitted field or value", () => {
    const input = envelope("product");
    const result = normalizeVendorObservation({ ...input, data: { ...input.data, description: { ...input.data.description, "fixture-sensitive-key": "fixture-sensitive-value" } } }, context("product"));
    reject(result, "UNKNOWN_FIELD", "/data/description");
    assert.ok(!JSON.stringify(result).includes("fixture-sensitive"));
});
test("C38: oversized deep payload rejected before any trusted history lookup", () => {
    const input = envelope("product");
    let nested: unknown = "end";
    for (let index = 0; index <= VENDOR_SERIALIZATION_LIMITS.maximumDepth; index++) nested = [nested];
    reject(normalizeVendorObservation({ ...input, data: { ...input.data, nested } }, context("product"), { exact: {} as never }), "LIMIT_EXCEEDED", "");
});
test("C39: reuse orchestrator after rejection without contaminating subsequent results", () => {
    const normalize = createVendorNormalizationOrchestrator(context("product"));
    const before = accepted(normalize(envelope("product")));
    reject(normalize({ ...envelope("product"), data: null }), "INVALID_TYPE", "/data");
    assert.deepEqual(accepted(normalize(envelope("product"))), before);
});
test("C40: documentation validation does not fetch the referenced external file", () => {
    const original = globalThis.fetch;
    let attempted = false;
    try {
        globalThis.fetch = () => { attempted = true; throw new Error("External retrieval is forbidden in fixture"); };
        const output = run("documentation");
        assert.equal(output.observation.provenance.verification.sourceStatus, "unverified");
        assert.equal(attempted, false);
    } finally {
        globalThis.fetch = original;
    }
});
