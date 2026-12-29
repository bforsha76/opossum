import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanonicalVendorProduct, CanonicalVendorProductIdentity, VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import type { CanonicalVendorPricingObservation } from "../../../src/lib/integrations/vendors/contracts/pricing";
import type { CanonicalVendorAvailabilityObservation } from "../../../src/lib/integrations/vendors/contracts/availability";
import type { CanonicalVendorSpecificationObservation } from "../../../src/lib/integrations/vendors/contracts/specifications";
import type { CanonicalVendorDocumentationObservation } from "../../../src/lib/integrations/vendors/contracts/documentation";
import type { VendorObservationKind } from "../../../src/lib/integrations/vendors/contracts/provenance";
import type { VendorConnectorDescriptor } from "../../../src/lib/integrations/vendors/contracts/connector";
import type { VendorConnectionConfiguration } from "../../../src/lib/integrations/vendors/connections/configuration";
import { createVendorCanonicalFingerprint } from "../../../src/lib/integrations/vendors/provenance/fingerprint";
import { createVendorAdapterMapper, type VendorAdapterDescriptor, type VendorAdapterMapping, type VendorAdapterRequest, type VendorAdapterOperation, type VendorAdapterResult, type VendorMappedObservation, type VendorAdapterFailure } from "../../../src/lib/integrations/vendors/adapters/mapping";

const kinds = ["product", "pricing", "availability", "specifications", "documentation"] as const;
const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a", connectionId: "connection-a", connectorId: "fixture-industrial",
    environment: "demonstration", catalogNamespace: "fasteners",
});
const observedAt = "2026-12-26T17:00:00Z";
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
const connector: VendorConnectorDescriptor = {
    connectorId: scope.connectorId, environment: scope.environment, displayName: "Fixture Vendor",
    contractVersion: "1.0.0", authenticationMethod: "none",
    capabilities: ["connection-health", "product-search", "product-detail", "category-browse", "pricing", "availability", "technical-specifications", "technical-documents", "catalog-pagination"],
};
const config: VendorConnectionConfiguration = {
    schemaVersion: "1.0.0", scope, connectorContractVersion: "1.0.0", displayName: "Fixture connection",
    authenticationMethod: "none", enabledCapabilities: connector.capabilities,
    lifecycle: { state: "active", revision: 5, createdAt: observedAt, updatedAt: observedAt },
};
const adapterDescriptor: VendorAdapterDescriptor = {
    schemaVersion: "1.0.0", connectorId: scope.connectorId, environment: scope.environment,
    connectorImplementationVersion: "1.2.0", normalizationVersion: "1.0.0",
    source: { authority: "demonstration-provider", channel: "demonstration-api", sourceName: "Fixture catalog" },
};
const normalizedAt = "2026-12-26T17:00:01Z";
const normalization = { completeness: "partial", transformations: [{ kind: "direct-mapping", description: "Source values retained" }] } as const;
function observation<K extends VendorObservationKind>(kind: K, id = identity()): VendorMappedObservation<K> {
    return { kind, data: bundle(id)[kind], normalization } as VendorMappedObservation<K>;
}
function request(operation: VendorAdapterOperation = "product-detail", expectedKinds: readonly VendorObservationKind[] =
    operation === "product-search" ? ["product"] : operation === "pricing" ? ["pricing"] : operation === "availability" ? ["availability"] :
        operation === "product-detail" ? kinds : []): VendorAdapterRequest {
    return {
        operation, requestId: "request-01", retrievalEventId: "retrieval-01", expectedConnectionRevision: 5,
        retrievedAt: observedAt, normalizedAt, expectedKinds,
        ...(operation === "product-detail" || operation === "pricing" || operation === "availability" ? { expectedProductIdentity: identity() } : {}),
        ...(operation === "product-search" || operation === "category-browse" ? { pageLimit: 10 } : {}),
        ...(expectedKinds.includes("pricing") || expectedKinds.includes("availability") ? { observationDiscriminator: "qty-100" } : {}),
        pricingPolicy: { approvedCurrencyCodes: ["USD", "CAD"] },
    };
}
const response = { ok: true, data: { item: { id: "00042" }, rows: [1, 2], ignored: "raw-only-fixture" }, requestId: "request-01" };
const full = (): VendorAdapterMapping => ({ kind: "observations", items: kinds.map(kind => observation(kind)) });
const single = (kind: VendorObservationKind = "product"): VendorAdapterMapping => ({ kind: "observations", items: [observation(kind)] });
const page = (): VendorAdapterMapping => ({ kind: "product-page", items: [observation("product"), observation("product", identity(scope, "00043"))], nextCursor: "page-2", total: 3 });
const category = (): VendorAdapterMapping => ({ kind: "category-page", data: { items: [{ name: "Bolts", externalCategoryId: "001" }], total: 2, nextCursor: "category-2" } });
const health = (): VendorAdapterMapping => ({ kind: "health", data: { status: "healthy", checkedAt: observedAt, latencyMs: 0 } });
function run(mapped: unknown = full(), req = request(), raw: unknown = response, configuration: unknown = config, descriptor = adapterDescriptor): VendorAdapterResult {
    return createVendorAdapterMapper({ descriptor, mapResponse: () => mapped as VendorAdapterMapping })(raw, configuration, scope, connector, req);
}
function ok(result: VendorAdapterResult) {
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) throw new Error("Expected successful mapping");
    return result.data;
}
function fail(result: VendorAdapterResult, code: VendorAdapterFailure) {
    assert.equal(result.ok, false);
    if (result.ok) throw new Error("Expected failed mapping");
    assert.equal(result.code, code, JSON.stringify(result));
}
function deepFrozen(value: unknown) {
    if (value && typeof value === "object") {
        assert.ok(Object.isFrozen(value));
        for (const child of Object.values(value)) deepFrozen(child);
    }
}
test("Full detail bundle stages five validated observations", () => {
    const out = ok(run());
    assert.equal(out.kind, "observations");
    assert.equal(out.connectionRevision, 5);
    if (out.kind !== "observations") throw new Error("Expected bundle");
    assert.equal(out.items.length, 5);
    for (const item of out.items) {
        assert.equal(item.observation.provenance.observationKind, item.kind);
        assert.deepEqual(item.observation.provenance.scope, scope);
        assert.deepEqual(item.observation.provenance.request, { requestId: "request-01" });
        assert.equal(item.observation.provenance.source.authority, "demonstration-provider");
        assert.deepEqual(item.observation.provenance.source.operation, { capability: "product-detail", operationName: "getProduct" });
        assert.equal(item.observation.provenance.processing.connectorImplementationVersion, "1.2.0");
        assert.equal(item.observation.provenance.timing.normalizedAt, normalizedAt);
        assert.equal(item.observation.provenance.evidence.status, "not-retained");
        assert.equal(item.observation.provenance.verification.sourceStatus, "unverified");
        assert.deepEqual(item.replayRecord.fingerprint, createVendorCanonicalFingerprint(item.observation.data));
        assert.ok(!("replayDecision" in item));
    }
    assert.equal(new Set(out.items.map(item => item.replayRecord.identity.observationKey)).size, 5);
    assert.ok(!JSON.stringify(out).includes("raw-only-fixture"));
    deepFrozen(out);
});
for (const kind of kinds) test("Detail maps standalone " + kind, () => {
    const out = ok(run(single(kind), request("product-detail", [kind])));
    assert.equal(out.kind, "observations");
});
for (const operation of ["pricing", "availability"] as const) test("Dedicated operation " + operation, () => {
    const out = ok(run(single(operation), request(operation)));
    assert.equal(out.kind, "observations");
});
test("Product search returns scoped page and staged observations", () => {
    const out = ok(run(page(), request("product-search")));
    assert.equal(out.kind, "product-page");
    if (out.kind !== "product-page") throw new Error("Expected page");
    assert.equal(out.items.length, 2);
    assert.equal(out.nextCursor, "page-2");
    assert.equal(out.total, 3);
    deepFrozen(out);
});
test("Empty search page accepted", () => { ok(run({ kind: "product-page", items: [], total: 0 }, request("product-search"))); });
test("Category page validated and frozen", () => deepFrozen(ok(run(category(), request("category-browse")))));
test("Health response validated and frozen", () => deepFrozen(ok(run(health(), request("connection-health")))));
test("Request ID mismatch rejected before mapper", () => {
    let invoked = false;
    const map = createVendorAdapterMapper({ descriptor: adapterDescriptor, mapResponse: () => { invoked = true; return full(); } });
    fail(map({ ...response, requestId: "different" }, config, scope, connector, request()), "REQUEST_MISMATCH");
    assert.equal(invoked, false);
});
const error = { code: "ACCESS_DENIED", message: "sensitive-fixture", retryable: false, requestId: "request-01" };
test("Connector failure sanitized", () => {
    assert.deepEqual(run(full(), request(), { ok: false, error }), { ok: false, code: "CONNECTOR_FAILURE" });
});
test("Connector failure request mismatch rejected", () => fail(run(full(), request(), { ok: false, error: { ...error, requestId: "other" } }), "REQUEST_MISMATCH"));
for (const raw of [null, { ok: "true", data: {}, requestId: "request-01" }, { ...response, extra: true }, { ok: true, requestId: "request-01" }]) {
    test("Malformed response envelope " + JSON.stringify(raw), () => fail(run(full(), request(), raw), "INVALID_RESPONSE"));
}
test("Raw accessor rejected without reading it", () => {
    let called = false;
    const raw = { ...response, get data() { called = true; return {}; } };
    fail(run(full(), request(), raw), "INVALID_RESPONSE");
    assert.equal(called, false);
});
test("Circular payload rejected", () => {
    const raw: Record<string, unknown> = {};
    raw.self = raw;
    fail(run(full(), request(), { ...response, data: raw }), "INVALID_RESPONSE");
});
test("Mapper failure sanitized", () => {
    const map = createVendorAdapterMapper({ descriptor: adapterDescriptor, mapResponse: () => { throw new Error("sensitive-fixture"); } });
    assert.deepEqual(map(response, config, scope, connector, request()), { ok: false, code: "MAPPING_FAILED" });
});
test("Frozen copy passed to mapper; no configuration or credential data", () => {
    const map = createVendorAdapterMapper({ descriptor: adapterDescriptor, mapResponse: (raw, context) => {
        deepFrozen(raw);
        deepFrozen(context);
        assert.notEqual(raw, response.data);
        assert.deepEqual(raw, response.data);
        assert.deepEqual(Object.keys(context).sort(), ["expectedKinds", "expectedProductIdentity", "operation", "requestId", "retrievedAt", "scope"].sort());
        return full();
    } });
    ok(map(response, config, scope, connector, request()));
    assert.equal(Object.isFrozen(response.data), false);
});
test("Invalid mapping shape rejected", () => fail(run({ kind: "unknown" }), "INVALID_MAPPING"));
test("Wrong mapping operation rejected", () => fail(run(health()), "INVALID_MAPPING"));
test("Missing requested observation rejected", () => fail(run(single()), "INVALID_MAPPING"));
test("Duplicate requested observation rejected", () => fail(run({ kind: "observations", items: [observation("product"), observation("product")] }, request("product-detail", ["product"])), "INVALID_MAPPING"));
test("Unrequested observation rejected", () => fail(run(single("availability"), request("product-detail", ["product"])), "INVALID_MAPPING"));
test("Invalid canonical product rejected", () => fail(run({ kind: "observations", items: [{ ...observation("product"), data: {} }] }, request("product-detail", ["product"])), "INVALID_CANONICAL_DATA"));
test("Different product identity rejected", () => fail(run({ kind: "observations", items: [observation("product", identity(scope, "42"))] }, request("product-detail", ["product"])), "INVALID_CANONICAL_DATA"));
test("Different workspace rejected", () => fail(run({ kind: "observations", items: [observation("product", identity({ ...scope, workspaceId: "other" }))] }, request("product-detail", ["product"])), "INVALID_CANONICAL_DATA"));
test("Invalid currency rejected by canonical validator", () => fail(run(single("pricing"), { ...request("pricing"), pricingPolicy: { approvedCurrencyCodes: ["CAD"] } }), "INVALID_CANONICAL_DATA"));
test("Invalid attribution rejected", () => fail(run({ kind: "observations", items: [{ ...observation("product"), normalization: { completeness: "unknown", transformations: [{ kind: "invented" }] } }] }, request("product-detail", ["product"])), "INVALID_CANONICAL_DATA"));
test("Mapped provenance override rejected", () => fail(run({ kind: "observations", items: [{ ...observation("product"), provenance: {} }] }, request("product-detail", ["product"])), "INVALID_MAPPING"));
test("Mapped retrieval timestamp override rejected", () => fail(run({ kind: "observations", items: [{ ...observation("product"), sourceTiming: { retrievedAt: normalizedAt } }] }, request("product-detail", ["product"])), "INVALID_MAPPING"));
test("Stale revision rejected", () => fail(run(full(), { ...request(), expectedConnectionRevision: 4 }), "INVALID_CONTEXT"));
test("Retrieved after normalization rejected", () => fail(run(full(), { ...request(), retrievedAt: "2026-12-26T17:00:02Z" }), "INVALID_CONTEXT"));
test("Retrieved before connection update rejected", () => fail(run(full(), request(), response, { ...config, lifecycle: { ...config.lifecycle, updatedAt: normalizedAt } }), "INVALID_CONTEXT"));
for (const state of ["draft", "suspended", "archived"] as const) test("Inactive connection " + state, () => fail(run(full(), request(), response, { ...config, lifecycle: { ...config.lifecycle, state } }), "CONNECTION_NOT_ACTIVE"));
test("Mismatch configuration scope rejected", () => fail(run(full(), request(), response, { ...config, scope: { ...scope, connectionId: "other" } }), "INVALID_CONFIGURATION"));
test("Adapter connector mismatch rejected", () => fail(run(full(), request(), response, config, { ...adapterDescriptor, connectorId: "other-vendor" }), "INVALID_CONTEXT"));
test("Synthetic source incompatible with live environment", () => assert.throws(() => createVendorAdapterMapper({ descriptor: { ...adapterDescriptor, environment: "production" }, mapResponse: full })));
test("Non-synthetic source incompatible with demonstration", () => assert.throws(() => createVendorAdapterMapper({ descriptor: { ...adapterDescriptor, source: { ...adapterDescriptor.source, authority: "manufacturer" } }, mapResponse: full })));
test("Primary operation disabled", () => fail(run(full(), request(), response, { ...config, enabledCapabilities: ["pricing"] }), "OPERATION_NOT_ENABLED"));
test("Auxiliary observation capability disabled", () => fail(run(full(), request(), response, { ...config, enabledCapabilities: ["product-detail"] }), "OBSERVATION_NOT_ENABLED"));
test("Commercial observation requires discriminator", () => {
    const { observationDiscriminator: _omitted, ...req } = request("pricing");
    assert.ok(_omitted);
    fail(run(single("pricing"), req), "INVALID_CONTEXT");
});
test("Specific product operation requires identity", () => {
    const { expectedProductIdentity: _omitted, ...req } = request();
    assert.ok(_omitted);
    fail(run(full(), req), "INVALID_CONTEXT");
});
test("Duplicate expected kinds rejected", () => fail(run(single(), request("product-detail", ["product", "product"])), "INVALID_CONTEXT"));
test("Search page requires limit", () => {
    const { pageLimit: _omitted, ...req } = request("product-search");
    assert.ok(_omitted);
    fail(run(page(), req), "INVALID_CONTEXT");
});
test("Product page exceeds requested limit", () => fail(run(page(), { ...request("product-search"), pageLimit: 1 }), "INVALID_MAPPING"));
test("Duplicate product page identities rejected", () => fail(run({ kind: "product-page", items: [observation("product"), observation("product")], total: 2 }, request("product-search")), "INVALID_CANONICAL_DATA"));
test("Product count greater than total rejected", () => fail(run({ kind: "product-page", items: [observation("product")], total: 0 }, request("product-search")), "INVALID_CANONICAL_DATA"));
test("Product page cursor requires pagination", () => fail(run(page(), request("product-search"), response, { ...config, enabledCapabilities: ["product-search"] }), "INVALID_MAPPING"));
test("Category page cursor requires pagination", () => fail(run(category(), request("category-browse"), response, { ...config, enabledCapabilities: ["category-browse"] }), "INVALID_MAPPING"));
test("Identical category IDs rejected", () => fail(run({ kind: "category-page", data: { items: [{ name: "Bolt", externalCategoryId: "a" }, { name: "Nut", externalCategoryId: "a" }] } }, request("category-browse")), "INVALID_MAPPING"));
test("Future health check rejected", () => fail(run({ kind: "health", data: { status: "healthy", checkedAt: "2026-12-27T17:00:00Z" } }, request("connection-health")), "INVALID_MAPPING"));
test("Invalid health status rejected", () => fail(run({ kind: "health", data: { status: "excellent", checkedAt: observedAt } }, request("connection-health")), "INVALID_MAPPING"));
test("Mapping independent of raw property ordering", () => assert.deepEqual(ok(run()), ok(run(full(), request(), { data: response.data, requestId: response.requestId, ok: true }))));
test("Retrieval event identity changes across independent retrievals", () => {
    const first = ok(run());
    const second = ok(run(full(), { ...request(), retrievalEventId: "retrieval-02" }));
    if (first.kind !== "observations" || second.kind !== "observations") throw new Error("Expected bundles");
    assert.notEqual(first.items[0].replayRecord.identity.observationKey, second.items[0].replayRecord.identity.observationKey);
    assert.equal(first.items[0].replayRecord.fingerprint.digest, second.items[0].replayRecord.fingerprint.digest);
});
test("Unexpected raw object inspection errors are sanitized", () => {
    const hostile = new Proxy({}, { getPrototypeOf() { throw new Error("sensitive-fixture"); } });
    assert.deepEqual(run(full(), request(), { ...response, data: hostile }), { ok: false, code: "INVALID_RESPONSE" });
});
test("Unexpected mapped object inspection errors are sanitized", () => {
    const hostile = new Proxy({}, { getPrototypeOf() { throw new Error("sensitive-fixture"); } });
    assert.deepEqual(run(hostile), { ok: false, code: "INVALID_MAPPING" });
});
test("Descriptor mutation cannot change trusted attribution", () => {
    const descriptor = { ...adapterDescriptor, source: { ...adapterDescriptor.source } };
    const map = createVendorAdapterMapper({ descriptor, mapResponse: full });
    descriptor.source.sourceName = "Changed";
    const out = ok(map(response, config, scope, connector, request()));
    if (out.kind !== "observations") throw new Error("Expected bundle");
    assert.equal(out.items[0].observation.provenance.source.sourceName, "Fixture catalog");
});
test("Live adapter receives no endpoint or credential references", () => {
    const liveScope: VendorCatalogScope = { ...scope, environment: "production" };
    const liveConnector: VendorConnectorDescriptor = { ...connector, environment: "production", authenticationMethod: "api-key" };
    const liveConfig = { ...config, scope: liveScope, authenticationMethod: "api-key", endpointProfileId: "profile-fixture", credentialReferenceId: "credref-fixture-001" };
    const liveDescriptor: VendorAdapterDescriptor = { ...adapterDescriptor, environment: "production", source: { authority: "supplier", channel: "vendor-api", sourceName: "Live provider fixture" } };
    const map = createVendorAdapterMapper({ descriptor: liveDescriptor, mapResponse: (raw, ctx) => {
        assert.deepEqual(raw, response.data);
        assert.equal(ctx.scope.environment, "production");
        assert.ok(!JSON.stringify(ctx).includes("credref-fixture"));
        assert.ok(!JSON.stringify(ctx).includes("profile-fixture"));
        return { kind: "observations", items: [observation("product", identity(liveScope))] };
    } });
    const out = ok(map(response, liveConfig, liveScope, liveConnector, { ...request("product-detail", ["product"]), expectedProductIdentity: identity(liveScope) }));
    assert.equal(out.scope.environment, "production");
});
