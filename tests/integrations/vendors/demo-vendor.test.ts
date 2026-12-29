import assert from "node:assert/strict";
import { test } from "node:test";
import {
    createDemonstrationVendorScope, createDemonstrationVendorDraft, createDemonstrationVendorConnector, createDemonstrationVendorAdapter,
    createDemonstrationVendorRuntime, DEMONSTRATION_VENDOR_ID, DEMONSTRATION_VENDOR_DESCRIPTOR, DEMONSTRATION_CATALOG_NAMESPACE,
    type DemonstrationScenario,
} from "../../../src/lib/integrations/vendors/adapters/demonstration";
import { VendorConnectorRegistry } from "../../../src/lib/integrations/vendors/registry";
import { transitionVendorConnection, type VendorConnectionConfiguration } from "../../../src/lib/integrations/vendors/connections/configuration";
import { createVendorAdapterMapper, type VendorAdapterRequest } from "../../../src/lib/integrations/vendors/adapters/mapping";
import { createVendorReplayStreamKey, classifyVendorObservationReplay } from "../../../src/lib/integrations/vendors/provenance/replay";
import { createVendorProductKey } from "../../../src/lib/integrations/vendors/provenance/identity";
import type { VendorExecutionRequest, VendorExecutionResult, VendorExecutionPolicy } from "../../../src/lib/integrations/vendors/execution/executor";
import type { VendorObservationKind } from "../../../src/lib/integrations/vendors/contracts/provenance";
import type { VendorCredentialAuthorizationRequest } from "../../../src/lib/integrations/vendors/connections/credentials";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import type { VendorConnectorResult, VendorRequestContext } from "../../../src/lib/integrations/vendors/contracts/connector";

const time = "2026-12-26T17:00:00Z";
const scope = createDemonstrationVendorScope("workspace-demo", "connection-demo");
const policy: VendorExecutionPolicy = { totalTimeoutMs: 2000, attemptTimeoutMs: 1000, maxAttempts: 3, initialBackoffMs: 1, maxBackoffMs: 20, maxResponseBytes: 100000 };
const kinds = ["product", "pricing", "availability", "specifications", "documentation"] as const;
function configuration(s = scope) {
    const d = createDemonstrationVendorDraft(s, time);
    if (!d.ok) throw new Error("Draft rejected");
    const a = transitionVendorConnection(d.data, { action: "activate", expectedRevision: 1, occurredAt: time }, s, DEMONSTRATION_VENDOR_DESCRIPTOR);
    if (!a.ok) throw new Error("Activation rejected");
    return a.data;
}
const config = configuration();
function req(operation: VendorExecutionRequest["operation"], s = scope, id = "0001", expectedKinds: readonly VendorObservationKind[] =
    operation === "product-detail" ? kinds : operation === "product-search" ? ["product"] : operation === "pricing" ? ["pricing"] : operation === "availability" ? ["availability"] : []): VendorExecutionRequest {
    return { scope: s, principalId: "principal-demo", requestId: "req-demo", retrievalEventId: "event-demo", expectedConnectionRevision: 2, operation, expectedKinds,
        ...(["product-detail", "pricing", "availability"].includes(operation) ? { product: { scope: s, externalProductId: id } } : {}),
        ...(["product-search", "category-browse"].includes(operation) ? { pageLimit: 10 } : {}),
    };
}
function setup(options: { s?: VendorCatalogScope; c?: VendorConnectionConfiguration; scenario?: DemonstrationScenario; auth?: (q: VendorCredentialAuthorizationRequest) => boolean | Promise<boolean>; load?: () => unknown | Promise<unknown>; policy?: VendorExecutionPolicy } = {}) {
    const s = options.s ?? scope;
    const c = options.c ?? configuration(s);
    const events: string[] = [];
    const runtime = createDemonstrationVendorRuntime({ scope: s, now: () => time, policy: options.policy ?? policy, scenario: options.scenario,
        authorize: q => { events.push("auth:" + q.capability); return options.auth ? options.auth(q) : true; },
        loadConfiguration: () => { events.push("load"); return options.load ? options.load() : c; },
    });
    return { ...runtime, events };
}
function success(r: VendorExecutionResult) { assert.equal(r.ok, true, JSON.stringify(r)); if (!r.ok) throw new Error("Expected success"); return r; }
function failure(r: VendorExecutionResult, code: string, attempts: number) { assert.deepEqual(r, { ok: false, code, attempts }); }
function obs<K extends VendorObservationKind>(r: VendorExecutionResult, kind: K) {
    const data = success(r).data;
    if (data.kind !== "observations") throw new Error("Expected observation bundle");
    const item = data.items.find((x): x is Extract<typeof x, { kind: K }> => x.kind === kind);
    if (!item) throw new Error("Missing observation");
    return item;
}
function productPage(r: VendorExecutionResult) {
    const data = success(r).data;
    if (data.kind !== "product-page") throw new Error("Expected product page");
    return data;
}
function categoryPage(r: VendorExecutionResult) {
    const data = success(r).data;
    if (data.kind !== "category-page") throw new Error("Expected category page");
    return data.data;
}
function rawOk<T>(r: VendorConnectorResult<T> | undefined) { assert.ok(r?.ok); return r.data; }
const ctx: VendorRequestContext = { workspaceId: scope.workspaceId, connectionId: scope.connectionId, requestId: "raw-demo" };
function deepFrozen(value: unknown) {
    if (value && typeof value === "object") { assert.ok(Object.isFrozen(value)); for (const child of Object.values(value)) deepFrozen(child); }
}
test("Demo descriptor is immutable and explicitly unauthenticated", () => {
    assert.equal(DEMONSTRATION_VENDOR_DESCRIPTOR.environment, "demonstration");
    assert.equal(DEMONSTRATION_VENDOR_DESCRIPTOR.authenticationMethod, "none");
    assert.equal(DEMONSTRATION_VENDOR_DESCRIPTOR.connectorId, DEMONSTRATION_VENDOR_ID);
    assert.ok(DEMONSTRATION_VENDOR_DESCRIPTOR.displayName.includes("Fictional"));
    deepFrozen(DEMONSTRATION_VENDOR_DESCRIPTOR);
});
test("Scope factory identifies the fictional catalog namespace", () => {
    assert.equal(scope.catalogNamespace, DEMONSTRATION_CATALOG_NAMESPACE);
    assert.equal(scope.environment, "demonstration");
    deepFrozen(scope);
});
for (const env of ["sandbox", "production"] as const) test("Reject relabeling demo as " + env, () => {
    assert.throws(() => createDemonstrationVendorConnector({ ...scope, environment: env }));
    assert.throws(() => createDemonstrationVendorDraft({ ...scope, environment: env }, time));
});
test("Reject incorrect catalog namespace", () => assert.throws(() => createDemonstrationVendorConnector({ ...scope, catalogNamespace: "real" })));
test("Draft uses existing lifecycle and no credentials or endpoint", () => {
    const draft = createDemonstrationVendorDraft(scope, time);
    assert.ok(draft.ok);
    assert.equal(draft.data.lifecycle.state, "draft");
    assert.equal(draft.data.lifecycle.revision, 1);
    assert.equal(draft.data.credentialReferenceId, undefined);
    assert.equal(draft.data.endpointProfileId, undefined);
});
test("Registry discovers only demonstration connector", () => {
    const registry = new VendorConnectorRegistry();
    registry.register(createDemonstrationVendorConnector(scope, () => time));
    registry.seal();
    assert.equal(registry.size, 1);
    assert.equal(registry.list({ environment: "production" }).length, 0);
    assert.equal(registry.list({ capability: "pricing" }).length, 1);
    assert.throws(() => registry.resolve({ connectorId: DEMONSTRATION_VENDOR_ID, environment: "production" }, "pricing"));
    assert.throws(() => registry.resolve(scope, "account-pricing"));
});
test("Connector raw fields are deliberately not canonical", async () => {
    const connector = createDemonstrationVendorConnector(scope, () => time);
    const data = rawOk(await connector.searchProducts?.(ctx, { limit: 1 }));
    const first = data.items[0] as Record<string, unknown>;
    assert.equal(first.item_no, "0001");
    assert.equal(first.identity, undefined);
    assert.equal(first.price, undefined);
});
test("Raw snapshots cannot mutate fixture catalog", async () => {
    const connector = createDemonstrationVendorConnector(scope, () => time);
    const data = rawOk(await connector.searchProducts?.(ctx, { limit: 1 }));
    (data.items[0] as Record<string, unknown>).sku = "MUTATED";
    const second = rawOk(await connector.searchProducts?.(ctx, { limit: 1 }));
    assert.equal((second.items[0] as Record<string, unknown>).sku, "DEMO-BOLT-25");
});
test("Raw connector rejects cross-workspace access", async () => {
    const c = createDemonstrationVendorConnector(scope, () => time);
    const response = await c.checkConnection?.({ ...ctx, workspaceId: "other" });
    assert.equal(response?.ok, false);
    if (response && !response.ok) assert.equal(response.error.code, "ACCESS_DENIED");
});
test("Raw connector observes cancellation", async () => {
    const c = createDemonstrationVendorConnector(scope, () => time);
    const ctrl = new AbortController(); ctrl.abort();
    const response = await c.searchProducts?.({ ...ctx, signal: ctrl.signal }, {});
    assert.equal(response?.ok, false);
    if (response && !response.ok) assert.equal(response.error.code, "REQUEST_CANCELLED");
});
test("Complete synthetic six-operation flow", async () => {
    const h = setup();
    for (const op of ["connection-health", "category-browse", "product-search", "product-detail", "pricing", "availability"] as const) {
        const out = success(await h.execute(req(op)));
        assert.equal(out.data.operation, op);
        assert.equal(out.attempts, 1);
        deepFrozen(out);
    }
    assert.ok(h.events.includes("auth:technical-specifications"));
    assert.ok(h.events.includes("auth:technical-documents"));
});
test("Health metadata comes through canonical boundary", async () => {
    const out = success(await setup().execute(req("connection-health"))).data;
    assert.equal(out.kind, "health");
    if (out.kind === "health") assert.deepEqual(out.data, { status: "healthy", checkedAt: time, latencyMs: 0 });
});
test("Root categories are Hardware, Materials, Tools", async () => {
    const p = categoryPage(await setup().execute(req("category-browse")));
    assert.deepEqual(p.items.map(x => x.name), ["Hardware", "Materials", "Tools"]);
    assert.equal(p.total, 3);
});
test("Hierarchy retains source paths", async () => {
    const p = categoryPage(await setup().execute({ ...req("category-browse"), categoryId: "hardware" }));
    assert.deepEqual(p.items.map(x => x.path), [["Hardware", "Fasteners"], ["Hardware", "Fittings"]]);
});
test("Leaf category browse returns an empty page", async () => {
    const p = categoryPage(await setup().execute({ ...req("category-browse"), categoryId: "fasteners" }));
    assert.equal(p.total, 0);
    assert.deepEqual(p.items, []);
});
test("Unknown category returns NOT_FOUND", async () => failure(await setup().execute({ ...req("category-browse"), categoryId: "not-found" }), "NOT_FOUND", 1));
test("Category pagination is bounded", async () => {
    const h = setup();
    const a = categoryPage(await h.execute({ ...req("category-browse"), pageLimit: 2 }));
    assert.equal(a.items.length, 2);
    assert.ok(a.nextCursor);
    const b = categoryPage(await h.execute({ ...req("category-browse"), pageLimit: 2, cursor: a.nextCursor }));
    assert.equal(b.items.length, 1);
    assert.equal(b.nextCursor, undefined);
    assert.equal(b.total, 3);
});
test("Search returns eight fictional products", async () => {
    const p = productPage(await setup().execute(req("product-search")));
    assert.equal(p.total, 8);
    assert.equal(p.items.length, 8);
    assert.equal(new Set(p.items.map(x => x.replayRecord.identity.productKey)).size, 8);
    assert.ok(p.items.every(x => x.observation.provenance.source.authority === "demonstration-provider"));
});
test("Case-insensitive multi-word search", async () => {
    const p = productPage(await setup().execute({ ...req("product-search"), query: "HEX BOLT" }));
    assert.equal(p.total, 2);
    assert.ok(p.items.every(x => /Hex bolt/.test(x.observation.data.description.name)));
});
test("Exact opaque IDs retained despite leading zeros", async () => {
    const p = productPage(await setup().execute({ ...req("product-search"), query: "hex bolt" }));
    assert.deepEqual(p.items.map(x => x.observation.data.identity.externalProductId), ["0001", "1"]);
    assert.notEqual(p.items[0].replayRecord.identity.productKey, p.items[1].replayRecord.identity.productKey);
});
test("Search by SKU", async () => {
    const p = productPage(await setup().execute({ ...req("product-search"), query: "DEMO-PLY-18" }));
    assert.equal(p.total, 1);
    assert.equal(p.items[0].observation.data.identity.externalProductId, "0004");
});
test("Search parent category includes descendants", async () => {
    const p = productPage(await setup().execute({ ...req("product-search"), categoryId: "materials" }));
    assert.equal(p.total, 2);
    assert.deepEqual(p.items.map(x => x.observation.data.classification.kind), ["sheet-material", "raw-material"]);
});
test("Search leaf category filters accurately", async () => {
    const p = productPage(await setup().execute({ ...req("product-search"), categoryId: "fasteners" }));
    assert.equal(p.total, 3);
});
test("Unknown search returns empty page", async () => {
    const p = productPage(await setup().execute({ ...req("product-search"), query: "no such catalog product" }));
    assert.deepEqual(p.items, []);
    assert.equal(p.total, 0);
});
test("Pagination traverses catalog exactly once", async () => {
    const h = setup();
    let cursor: string | undefined;
    const seen: string[] = [];
    do {
        const p = productPage(await h.execute({ ...req("product-search"), pageLimit: 3, ...(cursor === undefined ? {} : { cursor }) }));
        seen.push(...p.items.map(x => x.observation.data.identity.externalProductId));
        assert.equal(p.total, 8);
        cursor = p.nextCursor;
    } while (cursor !== undefined);
    assert.equal(seen.length, 8);
    assert.equal(new Set(seen).size, 8);
});
test("Malformed cursor rejected", async () => failure(await setup().execute({ ...req("product-search"), cursor: "invalid" }), "INVALID_REQUEST", 1));
test("Cursor cannot cross operation, filter, page size, or workspace", async () => {
    const h = setup();
    const p = productPage(await h.execute({ ...req("product-search"), pageLimit: 1, query: "bolt" }));
    assert.ok(p.nextCursor);
    failure(await h.execute({ ...req("product-search"), pageLimit: 1, cursor: p.nextCursor, query: "nut" }), "INVALID_REQUEST", 1);
    failure(await h.execute({ ...req("product-search"), pageLimit: 2, cursor: p.nextCursor, query: "bolt" }), "INVALID_REQUEST", 1);
    failure(await h.execute({ ...req("category-browse"), pageLimit: 1, cursor: p.nextCursor }), "INVALID_REQUEST", 1);
    const s2 = createDemonstrationVendorScope("workspace-two", "connection-two");
    failure(await setup({ s: s2 }).execute({ ...req("product-search", s2), pageLimit: 1, cursor: p.nextCursor, query: "bolt" }), "INVALID_REQUEST", 1);
});
test("Full detail stages all five kinds in same product identity", async () => {
    const r = success(await setup().execute(req("product-detail")));
    assert.equal(r.data.kind, "observations");
    if (r.data.kind !== "observations") throw new Error("Expected observations");
    assert.deepEqual(r.data.items.map(x => x.kind), kinds);
    assert.equal(new Set(r.data.items.map(x => x.replayRecord.identity.productKey)).size, 1);
    assert.equal(new Set(r.data.items.map(x => x.replayRecord.identity.observationKey)).size, 5);
    for (const x of r.data.items) {
        const p = x.observation.provenance;
        assert.equal(p.scope.environment, "demonstration");
        assert.equal(p.source.channel, "demonstration-api");
        assert.equal(p.verification.sourceStatus, "unverified");
        assert.equal(p.evidence.status, "not-retained");
        assert.ok(!("replayDecision" in x));
    }
});
for (const kind of kinds) test("Detail supports requested kind only: " + kind, async () => {
    const r = success(await setup().execute(req("product-detail", scope, "0001", [kind])));
    if (r.data.kind !== "observations") throw new Error("Expected bundle");
    assert.deepEqual(r.data.items.map(x => x.kind), [kind]);
});
test("Unknown product ID rejected", async () => failure(await setup().execute(req("product-detail", scope, "no-id")), "NOT_FOUND", 1));
test("Wrong SKU cannot select a different product", async () => failure(await setup().execute({ ...req("product-detail"), product: { scope, externalProductId: "0001", vendorSku: "DEMO-BOLT-40" } }), "NOT_FOUND", 1));
test("Unsupported external variant fails closed", async () => failure(await setup().execute({ ...req("product-detail"), product: { scope, externalProductId: "0001", externalVariantId: "variant-A" } }), "NOT_FOUND", 1));
test("Retired product maps discontinued without operational writes", async () => {
    const item = obs(await setup().execute(req("product-detail", scope, "0007", ["product"])), "product");
    assert.equal(item.observation.data.lifecycleStatus, "discontinued");
});
test("Decimal price precision is preserved", async () => {
    const item = obs(await setup().execute(req("pricing")), "pricing");
    const offer = item.observation.data.offers[0];
    assert.ok(offer.status === "available");
    assert.equal(offer.price.amount, "0.4200");
    assert.deepEqual(offer.price.currency, { status: "known", currencyCode: "USD" });
    assert.equal(offer.priceBasis.quantity, "1");
    assert.equal(offer.quantityTiers?.[0].minimumQuantity, "100");
    assert.equal(offer.quantityTiers?.[0].price.amount, "0.3500");
});
test("Quantity tier starts at exact threshold", async () => {
    const h = setup();
    const a = obs(await h.execute({ ...req("pricing"), quantity: 99 }), "pricing").observation.data.offers[0];
    const b = obs(await h.execute({ ...req("pricing"), quantity: 100 }), "pricing").observation.data.offers[0];
    assert.equal(a.priceType, "list");
    assert.equal(b.priceType, "quantity-tier");
    assert.equal(a.price?.amount, "0.4200");
    assert.equal(b.price?.amount, "0.3500");
});
test("Missing price becomes quote-required, never zero", async () => {
    const item = obs(await setup().execute(req("pricing", scope, "0005")), "pricing");
    assert.equal(item.observation.data.offers[0].status, "quote-required");
    assert.equal(item.observation.data.offers[0].price, undefined);
});
test("Warehouse balances remain separate with no synthetic aggregate", async () => {
    const item = obs(await setup().execute(req("availability")), "availability");
    const d = item.observation.data;
    assert.equal(d.coverage, "warehouse-only");
    assert.equal(d.records.length, 2);
    assert.deepEqual(d.records.map(x => x.stockQuantities[0].quantity), [
        { status: "known", quantity: "120", unit: { sourceUnitCode: "EA", sourceUnitName: "Each" } },
        { status: "known", quantity: "80", unit: { sourceUnitCode: "EA", sourceUnitName: "Each" } },
    ]);
    assert.deepEqual(d.records.map(x => x.scope.kind), ["warehouse", "warehouse"]);
});
test("Warehouse filter and requested quantity respected", async () => {
    const item = obs(await setup().execute({ ...req("availability"), warehouseId: "DEMO-SOUTH", quantity: 100 }), "availability");
    const d = item.observation.data;
    assert.equal(d.records.length, 1);
    assert.equal(d.records[0].scope.kind, "warehouse");
    if (d.records[0].scope.kind === "warehouse") assert.equal(d.records[0].scope.warehouse.externalWarehouseId, "DEMO-SOUTH");
    assert.equal(d.requestedQuantity?.status, "known");
    if (d.requestedQuantity?.status === "known") assert.equal(d.requestedQuantity.quantity, "100");
});
test("Unknown warehouse rejected", async () => failure(await setup().execute({ ...req("availability"), warehouseId: "unknown" }), "NOT_FOUND", 1));
test("Zero stock is explicit and has no invented lead time", async () => {
    const item = obs(await setup().execute(req("availability", scope, "0005")), "availability");
    assert.ok(item.observation.data.records.every(x => x.status === "out-of-stock" && x.leadTimes.length === 0 && x.stockQuantities[0].quantity.status === "known" && x.stockQuantities[0].quantity.quantity === "0"));
});
test("Lead time is marked estimated", async () => {
    const item = obs(await setup().execute(req("availability")), "availability");
    assert.deepEqual(item.observation.data.records[0].leadTimes[0].duration, { minimum: "1", maximum: "3", unit: "business-days", confidence: "estimated" });
});
test("Sheet dimensions and original precision preserved", async () => {
    const item = obs(await setup().execute(req("product-detail", scope, "0004", ["specifications"])), "specifications");
    const d = item.observation.data;
    assert.equal(d.materialProfile, "sheet");
    assert.deepEqual(d.dimensions.map(x => [x.axis, x.measurement.value]), [["length", "2440"], ["width", "1220"], ["thickness", "18.000"]]);
    assert.ok(d.dimensions.every(x => x.measurement.unit.status === "recognized" && x.measurement.unit.canonicalUnitCode === "mm"));
});
test("Document metadata is non-downloadable fictional ID and has no certifications", async () => {
    const item = obs(await setup().execute(req("product-detail", scope, "0001", ["documentation"])), "documentation");
    const d = item.observation.data;
    assert.equal(d.documents.length, 1);
    assert.equal(d.documents[0].locator.kind, "vendor-document-id");
    assert.ok(d.documents[0].title.includes("Fictional"));
    assert.equal(d.documents[0].usage.access, "unknown");
    assert.deepEqual(d.complianceClaims, []);
});
test("Missing documents remain empty instead of invented documents", async () => {
    const item = obs(await setup().execute(req("product-detail", scope, "0005", ["documentation"])), "documentation");
    assert.deepEqual(item.observation.data.documents, []);
});
test("Independent workspace produces separate namespace and product key", async () => {
    const a = obs(await setup().execute(req("product-detail", scope, "0001", ["product"])), "product");
    const s = createDemonstrationVendorScope("workspace-other", "connection-other");
    const b = obs(await setup({ s }).execute(req("product-detail", s, "0001", ["product"])), "product");
    assert.notEqual(a.replayRecord.identity.productKey, b.replayRecord.identity.productKey);
    assert.equal(a.replayRecord.identity.productKey, createVendorProductKey(a.observation.data.identity));
});
test("Exact retry of same retrieval is classifiable by replay foundation", async () => {
    const h = setup();
    const a = obs(await h.execute(req("pricing")), "pricing");
    const b = obs(await h.execute(req("pricing")), "pricing");
    assert.deepEqual(classifyVendorObservationReplay(b.replayRecord, { exact: a.replayRecord }), { classification: "exact-replay", disposition: "suppress" });
});
test("Independent retrieval separates identity but keeps stream", async () => {
    const h = setup();
    const a = obs(await h.execute(req("pricing")), "pricing");
    const b = obs(await h.execute({ ...req("pricing"), retrievalEventId: "event-other" }), "pricing");
    assert.notEqual(a.replayRecord.identity.observationKey, b.replayRecord.identity.observationKey);
    assert.equal(createVendorReplayStreamKey(a.replayRecord), createVendorReplayStreamKey(b.replayRecord));
});
test("Quantity contexts use distinct commercial streams", async () => {
    const h = setup();
    const a = obs(await h.execute({ ...req("pricing"), quantity: 1 }), "pricing");
    const b = obs(await h.execute({ ...req("pricing"), quantity: 100 }), "pricing");
    assert.notEqual(createVendorReplayStreamKey(a.replayRecord), createVendorReplayStreamKey(b.replayRecord));
});
test("Workspace mismatch does not call trusted repository or auth", async () => {
    const h = setup();
    const other = createDemonstrationVendorScope("other", "other");
    const r = await h.execute(req("product-search", other));
    failure(r, "INVALID_CONFIGURATION", 0);
    assert.deepEqual(h.events, []);
});
test("Production request rejected before any callback", async () => {
    const h = setup();
    failure(await h.execute(req("product-search", { ...scope, environment: "production" })), "INVALID_CONTEXT", 0);
    assert.deepEqual(h.events, []);
});
test("No implicit grant for demonstration", async () => {
    const h = setup({ auth: () => false });
    failure(await h.execute(req("product-search")), "AUTHORIZATION_DENIED", 0);
});
test("Auxiliary pricing capability authorization enforced", async () => {
    const h = setup({ auth: q => q.capability !== "quantity-pricing" });
    failure(await h.execute(req("pricing")), "AUTHORIZATION_DENIED", 0);
});
test("Stale revision rejected", async () => failure(await setup().execute({ ...req("product-search"), expectedConnectionRevision: 1 }), "STALE_CONNECTION", 0));
test("Draft cannot execute", async () => {
    const d = createDemonstrationVendorDraft(scope, time);
    assert.ok(d.ok);
    failure(await setup({ c: d.data }).execute({ ...req("product-search"), expectedConnectionRevision: 1 }), "STALE_CONNECTION", 0);
});
test("Capability disabled prevents detail bundle", async () => failure(await setup({ c: { ...config, enabledCapabilities: ["product-detail"] } }).execute(req("product-detail")), "CAPABILITY_DENIED", 0));
test("Revoked authorization during result recheck denies output", async () => {
    let n = 0;
    const h = setup({ auth: () => ++n === 1 });
    failure(await h.execute(req("connection-health")), "AUTHORIZATION_DENIED", 1);
});
for (const scenario of ["rate-limit-once", "unavailable-once"] as const) test("Synthetic retry recovery: " + scenario, async () => {
    const h = setup({ scenario });
    assert.equal(success(await h.execute(req("pricing"))).attempts, 2);
    assert.equal(h.events.filter(x => x === "auth:pricing").length, 3);
});
test("Repeated synthetic service failure capped", async () => failure(await setup({ scenario: "always-unavailable" }).execute(req("pricing")), "SERVICE_UNAVAILABLE", 3));
test("Malformed synthetic payload rejected by adapter", async () => failure(await setup({ scenario: "malformed-response" }).execute(req("product-detail")), "MAPPING_REJECTED", 1));
test("Synthetic response mismatch rejected", async () => failure(await setup({ scenario: "mismatched-request" }).execute(req("product-detail")), "REQUEST_MISMATCH", 1));
test("Cancellation before request causes no work", async () => {
    const h = setup();
    const c = new AbortController(); c.abort();
    failure(await h.execute(req("product-search"), c.signal), "REQUEST_CANCELLED", 0);
    assert.deepEqual(h.events, []);
});
test("Cancelled while retrying does not dispatch again", async () => {
    const c = new AbortController();
    let n = 0;
    const h = setup({ scenario: "rate-limit-once", auth: () => { if (++n === 2) c.abort(); return true; } });
    failure(await h.execute(req("connection-health"), c.signal), "REQUEST_CANCELLED", 1);
});
test("Malformed nested raw price rejected by canonical validation", async () => {
    const c = createDemonstrationVendorConnector(scope, () => time);
    const raw = rawOk(await c.getPricing?.(ctx, { product: { externalProductId: "0001" } }));
    const bad = { ...(raw as Record<string, unknown>), price: { status: "LIST", amount: "-3", currency: "USD" } };
    const map = createVendorAdapterMapper(createDemonstrationVendorAdapter());
    const request: VendorAdapterRequest = { operation: "pricing", requestId: ctx.requestId, retrievalEventId: "event-raw", expectedConnectionRevision: 2,
        retrievedAt: time, normalizedAt: time, expectedKinds: ["pricing"], expectedProductIdentity: { scope, externalProductId: "0001" }, observationDiscriminator: "raw-1", pricingPolicy: { approvedCurrencyCodes: ["USD"] } };
    const r = map({ ok: true, requestId: ctx.requestId, data: bad }, config, scope, DEMONSTRATION_VENDOR_DESCRIPTOR, request);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, "INVALID_CANONICAL_DATA");
});
for (const id of ["0001", "1", "0002", "0003", "0004", "0005", "0006", "0007"]) test("Every catalog item validates complete detail: " + id, async () => {
    const out = success(await setup().execute(req("product-detail", scope, id))).data;
    assert.equal(out.kind, "observations");
    if (out.kind === "observations") assert.equal(out.items.length, 5);
});
test("Simulated slow transport respects the executor attempt timeout", async () => {
    const h = setup({ scenario: "delayed-response", policy: { ...policy, attemptTimeoutMs: 20 } });
    failure(await h.execute(req("connection-health")), "TIMEOUT", 1);
});
test("Simulated slow transport succeeds within sufficient budget", async () => {
    const h = setup({ scenario: "delayed-response" });
    assert.equal(success(await h.execute(req("connection-health"))).attempts, 1);
});
test("Unknown transport scenario rejected at construction", () => assert.throws(() => setup({ scenario: "unknown" as DemonstrationScenario })));
test("Quantity tier selection is explicitly attributed as derived", async () => {
    const item = obs(await setup().execute({ ...req("pricing"), quantity: 100 }), "pricing");
    assert.ok(item.observation.provenance.normalization.transformations.some(t => t.kind === "derived-value"));
});
