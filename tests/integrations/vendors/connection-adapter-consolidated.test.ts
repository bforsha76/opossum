import assert from "node:assert/strict";
import { test } from "node:test";
import type { VendorCapability, VendorConnectorDescriptor } from "../../../src/lib/integrations/vendors/contracts/connector";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import type { VendorObservationKind } from "../../../src/lib/integrations/vendors/contracts/provenance";
import { DEMONSTRATION_VENDOR_DESCRIPTOR, createDemonstrationVendorScope, createDemonstrationVendorDraft, createDemonstrationVendorRuntime } from "../../../src/lib/integrations/vendors/adapters/demonstration";
import type { VendorAdapter, VendorAdapterMapping } from "../../../src/lib/integrations/vendors/adapters/mapping";
import { createVendorConnectionDraft, transitionVendorConnection, type VendorConnectionConfiguration, type VendorConnectionAction } from "../../../src/lib/integrations/vendors/connections/configuration";
import type { VendorCredentialReferenceMetadata, VendorCredentialAuthorizationRequest, VendorCredentialMetadataLookup } from "../../../src/lib/integrations/vendors/connections/credentials";
import { createVendorExecutor, type VendorExecutionDependencies, type VendorExecutionDispatch, type VendorExecutionPolicy, type VendorExecutionRequest, type VendorExecutionResult, type VendorEndpointProfile } from "../../../src/lib/integrations/vendors/execution/executor";
import { createVendorCanonicalFingerprint } from "../../../src/lib/integrations/vendors/provenance/fingerprint";
import { createVendorNamespaceKey, createVendorProductKey } from "../../../src/lib/integrations/vendors/provenance/identity";
import { classifyVendorObservationReplay, createVendorReplayStreamKey, VendorReplayError } from "../../../src/lib/integrations/vendors/provenance/replay";

const t = "2026-12-26T17:00:00Z";
const later = "2026-12-26T17:00:01Z";
const policy: VendorExecutionPolicy = { totalTimeoutMs: 3000, attemptTimeoutMs: 1500, maxAttempts: 3, initialBackoffMs: 1, maxBackoffMs: 20, maxResponseBytes: 100000 };
const kinds = ["product", "pricing", "availability", "specifications", "documentation"] as const;
const demoScope = createDemonstrationVendorScope("workspace-a", "connection-a");
const allDemoCaps = DEMONSTRATION_VENDOR_DESCRIPTOR.capabilities;
function accept<T>(value: { ok: true; data: T } | { ok: false }): T {
    assert.equal(value.ok, true, JSON.stringify(value));
    if (!value.ok) throw new Error("Expected accepted result");
    return value.data;
}
function deny(result: VendorExecutionResult, code: string, attempts: number) {
    assert.deepEqual(result, { ok: false, code, attempts });
    assert.ok(Object.isFrozen(result));
}
function transition(c: VendorConnectionConfiguration, action: VendorConnectionAction, descriptor = DEMONSTRATION_VENDOR_DESCRIPTOR) {
    return accept(transitionVendorConnection(c, { action, expectedRevision: c.lifecycle.revision, occurredAt: t }, c.scope, descriptor));
}
function demoActive(scope = demoScope) { return transition(accept(createDemonstrationVendorDraft(scope, t)), "activate"); }
function request(scope: VendorCatalogScope, operation: VendorExecutionRequest["operation"], revision = 2, event = "event-01", principal = "principal-a", id = "0001"): VendorExecutionRequest {
    const expectedKinds: readonly VendorObservationKind[] = operation === "product-detail" ? kinds : operation === "product-search" ? ["product"] : operation === "pricing" ? ["pricing"] : operation === "availability" ? ["availability"] : [];
    return { scope, principalId: principal, requestId: "request-01", retrievalEventId: event, expectedConnectionRevision: revision, operation, expectedKinds,
        ...(["product-detail", "pricing", "availability"].includes(operation) ? { product: { scope, externalProductId: id } } : {}),
        ...(["product-search", "category-browse"].includes(operation) ? { pageLimit: 10 } : {}) };
}
function observation<K extends VendorObservationKind>(result: VendorExecutionResult, kind: K) {
    const output = accept(result);
    if (output.kind !== "observations") throw new Error("Expected observations");
    const item = output.items.find((x): x is Extract<typeof x, { kind: K }> => x.kind === kind);
    if (!item) throw new Error("Missing expected observation");
    return item;
}
function setupDemo(scope = demoScope, current = demoActive(scope)) {
    let c = current;
    const events: string[] = [];
    const runtime = createDemonstrationVendorRuntime({ scope, now: () => t, policy,
        loadConfiguration: () => { events.push("load"); return c; },
        authorize: q => { events.push("authorize:" + q.capability); return true; },
    });
    return { execute: runtime.execute, events, get current() { return c; }, update(next: VendorConnectionConfiguration) { c = next; } };
}
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => { resolve = r; });
    return { promise, resolve };
}
function deepFrozen(value: unknown) {
    if (value && typeof value === "object") {
        assert.ok(Object.isFrozen(value));
        for (const child of Object.values(value)) deepFrozen(child);
    }
}

// Group A: lifecycle configuration -> actual demonstration execution.
test("A01: complete draft/activation/suspension/resume/archive/restore lifecycle gates catalog access", async () => {
    const h = setupDemo(demoScope, accept(createDemonstrationVendorDraft(demoScope, t)));
    deny(await h.execute(request(demoScope, "product-search", 1)), "STALE_CONNECTION", 0);
    h.update(transition(h.current, "activate"));
    assert.equal(accept(await h.execute(request(demoScope, "product-search", 2))).connectionRevision, 2);
    h.update(transition(h.current, "suspend"));
    deny(await h.execute(request(demoScope, "product-search", 3)), "STALE_CONNECTION", 0);
    h.update(transition(h.current, "resume"));
    deny(await h.execute(request(demoScope, "product-search", 2)), "STALE_CONNECTION", 0);
    assert.equal(accept(await h.execute(request(demoScope, "product-search", 4))).connectionRevision, 4);
    h.update(transition(h.current, "archive"));
    deny(await h.execute(request(demoScope, "product-search", 5)), "STALE_CONNECTION", 0);
    h.update(transition(h.current, "restore"));
    deny(await h.execute(request(demoScope, "product-search", 6)), "STALE_CONNECTION", 0);
    h.update(transition(h.current, "activate"));
    assert.equal(accept(await h.execute(request(demoScope, "product-search", 7))).connectionRevision, 7);
    assert.deepEqual(h.current.scope, demoScope);
});
test("A02: rejected transition cannot advance active state or revision", async () => {
    const h = setupDemo();
    const before = createVendorCanonicalFingerprint(h.current);
    const invalid = transitionVendorConnection(h.current, { action: "restore", expectedRevision: 2, occurredAt: t }, demoScope, DEMONSTRATION_VENDOR_DESCRIPTOR);
    assert.equal(invalid.ok, false);
    assert.deepEqual(createVendorCanonicalFingerprint(h.current), before);
    accept(await h.execute(request(demoScope, "connection-health")));
});
test("A03: capability changes at a new revision invalidate queued requests", async () => {
    const h = setupDemo();
    h.update({ ...h.current, enabledCapabilities: ["product-detail"], lifecycle: { ...h.current.lifecycle, revision: 3 } });
    deny(await h.execute(request(demoScope, "product-detail")), "STALE_CONNECTION", 0);
    deny(await h.execute(request(demoScope, "product-detail", 3)), "CAPABILITY_DENIED", 0);
    const r = { ...request(demoScope, "product-detail", 3), expectedKinds: ["product"] as const };
    assert.equal(observation(await h.execute(r), "product").observation.data.identity.externalProductId, "0001");
});
test("A04: demo cannot be reconfigured with a credential reference", async () => {
    const h = setupDemo();
    h.update({ ...h.current, credentialReferenceId: "credref-injected" });
    deny(await h.execute(request(demoScope, "product-search")), "INVALID_CONFIGURATION", 0);
    assert.ok(!h.events.some(x => x.startsWith("authorize:")));
});
test("A05: demo cannot be reconfigured with an endpoint profile", async () => {
    const h = setupDemo();
    h.update({ ...h.current, endpointProfileId: "injected-profile" });
    deny(await h.execute(request(demoScope, "product-search")), "INVALID_CONFIGURATION", 0);
});
test("A06: expected reference revision forbidden for unauthenticated connection", async () => {
    const h = setupDemo();
    deny(await h.execute({ ...request(demoScope, "connection-health"), expectedReferenceRevision: 1 }), "AUTHORIZATION_DENIED", 0);
});
test("A07: concurrent same request IDs in independent workspace runtimes remain isolated", async () => {
    const s2 = createDemonstrationVendorScope("workspace-b", demoScope.connectionId);
    const [a, b] = await Promise.all([setupDemo().execute(request(demoScope, "pricing")), setupDemo(s2).execute(request(s2, "pricing"))]);
    const x = observation(a, "pricing"), y = observation(b, "pricing");
    assert.notEqual(x.replayRecord.identity.namespaceKey, y.replayRecord.identity.namespaceKey);
    assert.notEqual(x.replayRecord.identity.observationKey, y.replayRecord.identity.observationKey);
    assert.deepEqual(x.observation.provenance.scope, demoScope);
    assert.deepEqual(y.observation.provenance.scope, s2);
});
test("A08: separate connections within the same workspace cannot share history", async () => {
    const s2 = createDemonstrationVendorScope(demoScope.workspaceId, "connection-b");
    const x = observation(await setupDemo().execute(request(demoScope, "pricing")), "pricing");
    const y = observation(await setupDemo(s2).execute(request(s2, "pricing")), "pricing");
    assert.throws(() => classifyVendorObservationReplay(x.replayRecord, { exact: y.replayRecord }), (e: unknown) => e instanceof VendorReplayError && e.code === "EXACT_LOOKUP_MISMATCH");
});
test("A09: same runtime concurrent successful queries do not cross commercial discriminators", async () => {
    const h = setupDemo();
    const results = await Promise.all([1, 100, 500].map(quantity => h.execute({ ...request(demoScope, "pricing"), quantity })));
    const items = results.map(r => observation(r, "pricing"));
    assert.equal(new Set(items.map(x => createVendorReplayStreamKey(x.replayRecord))).size, 3);
    assert.equal(new Set(items.map(x => x.replayRecord.identity.productKey)).size, 1);
});
test("A10: all observation kinds preserve business-domain separation", async () => {
    const output = accept(await setupDemo().execute(request(demoScope, "product-detail")));
    assert.equal(output.kind, "observations");
    if (output.kind !== "observations") throw new Error("Expected bundle");
    assert.deepEqual(output.items.map(x => x.kind), kinds);
    for (const x of output.items) {
        assert.deepEqual(x.replayRecord.fingerprint, createVendorCanonicalFingerprint(x.observation.data));
        assert.equal(x.observation.provenance.verification.sourceStatus, "unverified");
        assert.ok(!("replayDecision" in x));
        assert.ok(!("materialId" in x.observation.data));
    }
    deepFrozen(output);
});
test("A11: catalog pagination permission is required independently of search", async () => {
    const events: VendorCapability[] = [];
    const runtime = createDemonstrationVendorRuntime({ scope: demoScope, now: () => t, policy, loadConfiguration: () => demoActive(),
        authorize: q => { events.push(q.capability); return q.capability !== "catalog-pagination"; } });
    deny(await runtime.execute({ ...request(demoScope, "product-search"), pageLimit: 1 }), "AUTHORIZATION_DENIED", 0);
    assert.deepEqual(events, ["product-search", "catalog-pagination"]);
});
test("A12: no pagination capability blocks returned continuation instead of silently dropping it", async () => {
    const h = setupDemo(demoScope, { ...demoActive(), enabledCapabilities: ["product-search"] });
    deny(await h.execute({ ...request(demoScope, "product-search"), pageLimit: 1 }), "MAPPING_REJECTED", 1);
});
test("A13: unauthorized warehouse observation never returned even under product detail", async () => {
    const h = setupDemo(demoScope, { ...demoActive(), enabledCapabilities: allDemoCaps.filter(x => x !== "warehouse-availability") });
    deny(await h.execute(request(demoScope, "product-detail")), "CAPABILITY_DENIED", 1);
});
test("A14: quantity tier cannot be smuggled under basic pricing", async () => {
    const h = setupDemo(demoScope, { ...demoActive(), enabledCapabilities: allDemoCaps.filter(x => x !== "quantity-pricing") });
    deny(await h.execute(request(demoScope, "pricing")), "CAPABILITY_DENIED", 1);
});

// Group B: synthetic credentialed production/sandbox contexts, never live transport.
const liveScope: VendorCatalogScope = { workspaceId: "workspace-a", connectionId: "live-connection", connectorId: "consolidated-industrial", environment: "production", catalogNamespace: "synthetic-catalog" };
const connector: VendorConnectorDescriptor = { connectorId: liveScope.connectorId, displayName: "Synthetic credentialed connector", contractVersion: "1.0.0", environment: "production", authenticationMethod: "api-key", capabilities: ["pricing", "account-pricing", "quantity-pricing"] };
const profile: VendorEndpointProfile = { schemaVersion: "1.0.0", profileId: "fixture-profile", connectorId: connector.connectorId, environment: "production", origin: "https://synthetic.example.com", operations: ["pricing"], redirectPolicy: "deny", tlsPolicy: "required" };
function liveConfig(scope = liveScope, descriptor = connector, profileId = profile.profileId) {
    const draft = accept(createVendorConnectionDraft({ displayName: "Synthetic credentialed connection", endpointProfileId: profileId, credentialReferenceId: "credref-synthetic", enabledCapabilities: descriptor.capabilities }, scope, descriptor, t));
    return transition(draft, "activate", descriptor);
}
function reference(scope = liveScope, revision = 2, refRevision = 3, profileId = profile.profileId): VendorCredentialReferenceMetadata {
    return { schemaVersion: "1.0.0", referenceId: "credref-synthetic", scope, authenticationMethod: "api-key", endpointProfileId: profileId, boundConnectionRevision: revision, referenceRevision: refRevision, state: "active", validFrom: t, expiresAt: "2026-12-27T00:00:00Z" };
}
const unit = { sourceUnitCode: "EA", sourceUnitName: "Each" };
function syntheticAdapter(descriptor = connector, inspect?: (raw: unknown, context: unknown) => void): VendorAdapter {
    return {
        descriptor: { schemaVersion: "1.0.0", connectorId: descriptor.connectorId, environment: descriptor.environment, connectorImplementationVersion: "1.0.0", normalizationVersion: "1.0.0",
            source: { authority: "supplier", channel: "vendor-api", sourceName: "Synthetic credentialed fixture" } },
        mapResponse(raw, context) {
            inspect?.(raw, context);
            const r = raw as { item: string; amount: string; sku?: string; scope?: VendorCatalogScope; restricted?: boolean };
            return { kind: "observations", items: [{ kind: "pricing", normalization: { completeness: "partial", transformations: [{ kind: "direct-mapping", description: "Synthetic test fixture" }] }, data: {
                schemaVersion: "1.0.0", productIdentity: { scope: r.scope ?? context.scope, externalProductId: r.item, ...(r.sku === undefined ? {} : { vendorSku: r.sku }) }, observedAt: t,
                offers: [{ status: "available", priceType: r.restricted ? "account" : "list", audience: r.restricted ? { visibility: "account-restricted", externalAccountReference: "synthetic-account" } : { visibility: "public" },
                    terms: { taxTreatment: "excluded", freightTreatment: "excluded" }, price: { amount: r.amount, currency: { status: "known", currencyCode: "USD" } }, priceBasis: { kind: "per-unit", quantity: "1", unit } }],
            } }] };
        },
    };
}
function response(r: VendorExecutionRequest, raw: unknown = { item: r.product?.externalProductId, amount: "12.3400" }) { return { ok: true, requestId: r.requestId, data: raw }; }
function remote(r: VendorExecutionRequest, code = "RATE_LIMITED", retryable = true) { return { ok: false, error: { requestId: r.requestId, code, retryable, message: "SYNTHETIC-SECRET-MUST-NOT-ESCAPE" } }; }
function setupLive(options: {
    scope?: VendorCatalogScope; descriptor?: VendorConnectorDescriptor; profiles?: readonly VendorEndpointProfile[]; config?: VendorConnectionConfiguration;
    adapter?: VendorAdapter; dependencies?: Partial<VendorExecutionDependencies>; policy?: VendorExecutionPolicy;
} = {}) {
    const s = options.scope ?? liveScope;
    const d = options.descriptor ?? connector;
    let c = options.config ?? liveConfig(s, d);
    let ref: unknown = reference(s);
    const events: string[] = [];
    const authorizations: VendorCredentialAuthorizationRequest[] = [];
    const lookups: VendorCredentialMetadataLookup[] = [];
    const dispatches: VendorExecutionDispatch[] = [];
    const execute = createVendorExecutor({ connector: d, adapter: options.adapter ?? syntheticAdapter(d), endpointProfiles: options.profiles ?? [profile],
        pricingPolicy: { approvedCurrencyCodes: ["USD"] }, policy: options.policy ?? policy,
        dependencies: { mode: "offline-fixture", now: () => later, loadConfiguration: () => { events.push("load"); return c; },
            authorize: q => { events.push("auth:" + q.capability); authorizations.push(q); return true; },
            lookupMetadata: q => { events.push("lookup"); lookups.push(q); return ref; },
            dispatch: x => { events.push("dispatch"); dispatches.push(x); return response(x.request); },
            ...options.dependencies } });
    return { execute, events, authorizations, lookups, dispatches, get configuration() { return c; }, setConfiguration(next: VendorConnectionConfiguration) { c = next; }, setReference(next: unknown) { ref = next; } };
}
const liveRequest = () => request(liveScope, "pricing");
test("B01: credential metadata authorization, lookup, dispatch and postflight are ordered", async () => {
    const h = setupLive();
    const result = await h.execute(liveRequest());
    const item = observation(result, "pricing");
    assert.equal(item.observation.data.offers[0].price?.amount, "12.3400");
    assert.deepEqual(h.events, ["load", "auth:pricing", "lookup", "auth:account-pricing", "lookup", "auth:quantity-pricing", "lookup", "load", "dispatch", "load", "auth:pricing", "lookup", "auth:account-pricing", "lookup", "auth:quantity-pricing", "lookup", "load"]);
    assert.equal(h.dispatches[0].authorization.kind, "credential-reference");
    assert.deepEqual(h.dispatches[0].endpoint, profile);
    for (const q of h.lookups) assert.deepEqual(q, { scope: liveScope, referenceId: "credref-synthetic", authenticationMethod: "api-key", endpointProfileId: profile.profileId, boundConnectionRevision: 2 });
});
test("B02: no reference metadata or principal is exposed to mapper or staged result", async () => {
    let mapped = 0;
    const h = setupLive({ adapter: syntheticAdapter(connector, (raw, context) => {
        mapped++;
        assert.deepEqual(raw, { item: "0001", amount: "12.3400" });
        const json = JSON.stringify(context);
        for (const value of ["credref-synthetic", "fixture-profile", "principal-a", "https://synthetic.example.com"]) assert.ok(!json.includes(value));
        deepFrozen(context);
        deepFrozen(raw);
    }) });
    const r = await h.execute(liveRequest());
    accept(r);
    assert.equal(mapped, 1);
    for (const value of ["credref-synthetic", "fixture-profile", "principal-a", "https://synthetic.example.com"]) assert.ok(!JSON.stringify(r).includes(value));
});
for (const [label, patch] of [
    ["cross-workspace", { scope: { ...liveScope, workspaceId: "workspace-b" } }],
    ["cross-connection", { scope: { ...liveScope, connectionId: "connection-b" } }],
    ["cross-environment", { scope: { ...liveScope, environment: "sandbox" } }],
    ["cross-namespace", { scope: { ...liveScope, catalogNamespace: "other" } }],
    ["wrong profile", { endpointProfileId: "other-profile" }],
    ["wrong method", { authenticationMethod: "bearer-token" }],
    ["wrong connection revision", { boundConnectionRevision: 1 }],
    ["wrong reference ID", { referenceId: "credref-other" }],
    ["disabled reference", { state: "disabled" }],
    ["revoked reference", { state: "revoked" }],
    ["future reference", { validFrom: "2026-12-26T18:00:00Z" }],
    ["expired reference", { expiresAt: later }],
    ["raw secret in reference", { secret: "SYNTHETIC-SECRET-MUST-NOT-ESCAPE" }],
] as const) {
    test("B: mismatched or unusable credential metadata prevents dispatch: " + label, async () => {
        const h = setupLive();
        h.setReference({ ...reference(), ...patch });
        deny(await h.execute(liveRequest()), "AUTHORIZATION_DENIED", 0);
        assert.deepEqual(h.events, ["load", "auth:pricing", "lookup"]);
    });
}
test("B16: credential lookup only runs for explicitly authorized capabilities", async () => {
    const calls: string[] = [];
    const h = setupLive({ dependencies: {
        authorize: q => { calls.push("auth:" + q.capability); return q.capability !== "account-pricing"; },
        lookupMetadata: () => { calls.push("lookup"); return reference(); },
    } });
    deny(await h.execute(liveRequest()), "AUTHORIZATION_DENIED", 0);
    assert.deepEqual(calls, ["auth:pricing", "lookup", "auth:account-pricing"]);
});
test("B17: authorization callback returning truthy nonboolean does not grant", async () => {
    const h = setupLive({ dependencies: { authorize: () => "true" as unknown as boolean } });
    deny(await h.execute(liveRequest()), "AUTHORIZATION_DENIED", 0);
    assert.equal(h.lookups.length, 0);
});
test("B18: endpoint allowlist checked before authorization or secret metadata", async () => {
    const h = setupLive({ profiles: [{ ...profile, operations: ["product-detail"] }] });
    deny(await h.execute(liveRequest()), "ENDPOINT_DENIED", 0);
    assert.deepEqual(h.events, ["load"]);
});
test("B19: synthetic sandbox profile cannot be used by production", async () => {
    const h = setupLive({ profiles: [{ ...profile, environment: "sandbox" }] });
    deny(await h.execute(liveRequest()), "ENDPOINT_DENIED", 0);
    assert.deepEqual(h.events, ["load"]);
});
test("B20: same vendor/product in sandbox and production has independent observation history", async () => {
    const s: VendorCatalogScope = { ...liveScope, environment: "sandbox" };
    const d: VendorConnectorDescriptor = { ...connector, environment: "sandbox" };
    const h = setupLive({ scope: s, descriptor: d, profiles: [{ ...profile, environment: "sandbox" }] });
    const a = observation(await setupLive().execute(liveRequest()), "pricing");
    const b = observation(await h.execute(request(s, "pricing")), "pricing");
    assert.notEqual(a.replayRecord.identity.namespaceKey, b.replayRecord.identity.namespaceKey);
    assert.notEqual(a.replayRecord.identity.productKey, b.replayRecord.identity.productKey);
    assert.throws(() => classifyVendorObservationReplay(a.replayRecord, { previous: b.replayRecord }), VendorReplayError);
});
test("B21: activated new connection revision requires rebound credential metadata", async () => {
    const h = setupLive();
    const suspended = transition(h.configuration, "suspend", connector);
    h.setConfiguration(transition(suspended, "resume", connector));
    deny(await h.execute(request(liveScope, "pricing", 4)), "AUTHORIZATION_DENIED", 0);
    h.setReference(reference(liveScope, 4, 4));
    assert.equal(accept(await h.execute(request(liveScope, "pricing", 4))).connectionRevision, 4);
});
test("B22: same revision credential replacement cannot fulfill pinned reference revision", async () => {
    const h = setupLive();
    h.setReference(reference(liveScope, 2, 4));
    deny(await h.execute({ ...liveRequest(), expectedReferenceRevision: 3 }), "CREDENTIAL_CHANGED", 0);
});
test("B23: rotation between independent requests is permitted only after current metadata resolution", async () => {
    const h = setupLive();
    const a = observation(await h.execute(liveRequest()), "pricing");
    h.setReference(reference(liveScope, 2, 4));
    const b = observation(await h.execute({ ...liveRequest(), retrievalEventId: "event-02" }), "pricing");
    assert.notEqual(createVendorReplayStreamKey(a.replayRecord), createVendorReplayStreamKey(b.replayRecord));
    assert.equal(a.replayRecord.identity.productKey, b.replayRecord.identity.productKey);
});
test("B24: account price becomes visible only with both pricing and account capability", async () => {
    const dependencies = { dispatch: (x: VendorExecutionDispatch) => response(x.request, { item: "0001", amount: "1.00", restricted: true }) };
    const a = setupLive({ dependencies });
    assert.equal(observation(await a.execute(liveRequest()), "pricing").observation.data.offers[0].audience.visibility, "account-restricted");
    const b = setupLive({ config: { ...liveConfig(), enabledCapabilities: ["pricing"] }, dependencies });
    deny(await b.execute(liveRequest()), "CAPABILITY_DENIED", 1);
});

// Group C: deterministic asynchronous interleavings and retry boundaries.
test("C01: revocation in flight is checked before any mapper call", async () => {
    const entered = deferred<void>(), release = deferred<void>();
    let granted = true, mapped = 0;
    const h = setupLive({ adapter: syntheticAdapter(connector, () => { mapped++; }), dependencies: {
        authorize: () => granted,
        dispatch: async d => { entered.resolve(); await release.promise; return response(d.request); },
    } });
    const pending = h.execute(liveRequest());
    await entered.promise; granted = false; release.resolve();
    deny(await pending, "AUTHORIZATION_DENIED", 1);
    assert.equal(mapped, 0);
});
test("C02: connection suspension while dispatch is pending rejects response", async () => {
    const entered = deferred<void>(), release = deferred<void>();
    const h = setupLive({ dependencies: { dispatch: async d => { entered.resolve(); await release.promise; return response(d.request); } } });
    const pending = h.execute(liveRequest());
    await entered.promise; h.setConfiguration(transition(h.configuration, "suspend", connector)); release.resolve();
    deny(await pending, "STALE_CONNECTION", 1);
});
test("C03: credential rotation while dispatch pending rejects response", async () => {
    const entered = deferred<void>(), release = deferred<void>();
    const h = setupLive({ dependencies: { dispatch: async d => { entered.resolve(); await release.promise; return response(d.request); } } });
    const pending = h.execute(liveRequest());
    await entered.promise; h.setReference(reference(liveScope, 2, 4)); release.resolve();
    deny(await pending, "CREDENTIAL_CHANGED", 1);
});
test("C04: credential revocation stops retry after explicitly retryable rate limit", async () => {
    const entered = deferred<void>(), release = deferred<void>();
    const h = setupLive({ dependencies: { dispatch: async d => { entered.resolve(); await release.promise; return remote(d.request); } } });
    const pending = h.execute(liveRequest());
    await entered.promise; h.setReference({ ...reference(), state: "revoked" }); release.resolve();
    deny(await pending, "AUTHORIZATION_DENIED", 1);
});
test("C05: connection reconfiguration stops retry even if revision was illicitly unchanged", async () => {
    const entered = deferred<void>(), release = deferred<void>();
    const h = setupLive({ dependencies: { dispatch: async d => { entered.resolve(); await release.promise; return remote(d.request); } } });
    const pending = h.execute(liveRequest());
    await entered.promise; h.setConfiguration({ ...h.configuration, displayName: "Changed without revision" }); release.resolve();
    deny(await pending, "STALE_CONNECTION", 1);
});
test("C06: cancelled transport cannot leak late result or affect another request", async () => {
    const entered = deferred<void>(), release = deferred<void>();
    const controller = new AbortController();
    let transportSignal: AbortSignal | undefined, mapped = 0;
    const h = setupLive({ adapter: syntheticAdapter(connector, () => { mapped++; }), dependencies: {
        dispatch: async d => {
            if (d.request.principalId === "cancelled") {
                transportSignal = d.signal; entered.resolve(); await release.promise;
            }
            return response(d.request);
        },
    } });
    const pending = h.execute({ ...liveRequest(), principalId: "cancelled" }, controller.signal);
    await entered.promise; controller.abort();
    deny(await pending, "REQUEST_CANCELLED", 1);
    assert.equal(transportSignal?.aborted, true);
    release.resolve();
    accept(await h.execute({ ...liveRequest(), principalId: "unaffected" }));
    assert.equal(mapped, 1);
});
test("C07: a cancelled authorization cannot trigger late reference lookup", async () => {
    const entered = deferred<void>(), release = deferred<boolean>();
    const controller = new AbortController();
    const h = setupLive({ dependencies: { authorize: () => { entered.resolve(); return release.promise; } } });
    const pending = h.execute(liveRequest(), controller.signal);
    await entered.promise; controller.abort();
    deny(await pending, "REQUEST_CANCELLED", 0);
    release.resolve(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.lookups.length, 0);
    assert.equal(h.dispatches.length, 0);
});
test("C08: successful retry reauthorizes all capabilities and retains original retrieval event", async () => {
    let attempts = 0;
    const requests: VendorExecutionRequest[] = [];
    const h = setupLive({ dependencies: { dispatch: x => { requests.push(x.request); return ++attempts === 1 ? remote(x.request) : response(x.request); } } });
    const r = await h.execute(liveRequest());
    assert.equal(r.attempts, 2);
    const out = accept(r);
    assert.equal(out.retrievalEventId, liveRequest().retrievalEventId);
    assert.deepEqual(requests[0], requests[1]);
    assert.equal(h.authorizations.length, 9);
    assert.equal(h.lookups.length, 9);
});
test("C09: simultaneous requests do not share attempt counters", async () => {
    const h = setupLive({ dependencies: { dispatch: x => x.request.principalId === "retry" && x.attempt === 1 ? remote(x.request) : response(x.request) } });
    const [a, b] = await Promise.all([h.execute({ ...liveRequest(), principalId: "retry" }), h.execute({ ...liveRequest(), principalId: "direct" })]);
    accept(a); accept(b);
    assert.equal(a.attempts, 2); assert.equal(b.attempts, 1);
});
test("C10: cancellation during metadata lookup discards late reference and prevents dispatch", async () => {
    const entered = deferred<void>(), release = deferred<VendorCredentialReferenceMetadata>();
    const controller = new AbortController();
    const h = setupLive({ dependencies: { lookupMetadata: () => { entered.resolve(); return release.promise; } } });
    const running = h.execute(liveRequest(), controller.signal);
    await entered.promise; controller.abort();
    deny(await running, "REQUEST_CANCELLED", 0);
    release.resolve(reference());
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.dispatches.length, 0);
    assert.equal(h.authorizations.length, 1);
});
test("C11: credential validity window expiring between retrieval and postflight denies output", async () => {
    let clock = later;
    const h = setupLive({ dependencies: { now: () => clock, dispatch: d => { clock = "2026-12-27T00:00:00Z"; return response(d.request); } } });
    deny(await h.execute(liveRequest()), "AUTHORIZATION_DENIED", 1);
});

// Group D: validation and replay invariants at actual executor output boundary.
for (const [label, patch] of [
    ["credential reference", { credentialReferenceId: "credref-injected" }],
    ["endpoint URL", { endpoint: "https://external.example.com" }],
    ["authorization boolean", { authorized: true }],
    ["raw headers", { headers: { Authorization: "SYNTHETIC-SECRET-MUST-NOT-ESCAPE" } }],
] as const) test("D: direct client override rejected before configuration lookup: " + label, async () => {
    const h = setupLive();
    deny(await h.execute({ ...liveRequest(), ...patch }), "INVALID_CONTEXT", 0);
    assert.deepEqual(h.events, []);
});
test("D05: mismatched source product is rejected after transport", async () => {
    const h = setupLive({ dependencies: { dispatch: x => response(x.request, { item: "wrong", amount: "12" }) } });
    deny(await h.execute(liveRequest()), "MAPPING_REJECTED", 1);
});
test("D06: mapped cross-workspace identity is rejected after transport", async () => {
    const h = setupLive({ dependencies: { dispatch: x => response(x.request, { item: "0001", amount: "12", scope: { ...liveScope, workspaceId: "other" } }) } });
    deny(await h.execute(liveRequest()), "MAPPING_REJECTED", 1);
});
test("D07: negative vendor price cannot bypass normalization", async () => {
    const h = setupLive({ dependencies: { dispatch: x => response(x.request, { item: "0001", amount: "-0.01" }) } });
    deny(await h.execute(liveRequest()), "MAPPING_REJECTED", 1);
});
test("D08: unexpected mapper provenance object cannot replace trusted source attribution", async () => {
    const base = syntheticAdapter();
    const h = setupLive({ adapter: { ...base, mapResponse(raw, ctx) {
        const mapped = base.mapResponse(raw, ctx);
        return { ...mapped, provenance: { verification: { sourceStatus: "verified" } } } as unknown as VendorAdapterMapping;
    } } });
    deny(await h.execute(liveRequest()), "MAPPING_REJECTED", 1);
});
test("D09: raw vendor error text and retry diagnostics do not escape", async () => {
    const h = setupLive({ dependencies: { dispatch: x => remote(x.request, "AUTHENTICATION_FAILED", true) } });
    const r = await h.execute(liveRequest());
    deny(r, "AUTHENTICATION_FAILED", 1);
    assert.ok(!JSON.stringify(r).includes("SYNTHETIC-SECRET"));
});
test("D10: mismatched response never reaches mapping even when error is retryable", async () => {
    let mapped = false;
    const h = setupLive({ adapter: syntheticAdapter(connector, () => { mapped = true; }), dependencies: { dispatch: x => remote({ ...x.request, requestId: "other" }) } });
    deny(await h.execute(liveRequest()), "REQUEST_MISMATCH", 1);
    assert.equal(mapped, false);
});
test("D11: exact staged output is replay suppressible, without a persistence claim", async () => {
    const h = setupLive();
    const a = observation(await h.execute(liveRequest()), "pricing");
    const b = observation(await h.execute(liveRequest()), "pricing");
    assert.deepEqual(classifyVendorObservationReplay(b.replayRecord, { exact: a.replayRecord }), { classification: "exact-replay", disposition: "suppress" });
    assert.ok(!("replayDecision" in b));
});
test("D12: different amount under same event is an identity conflict", async () => {
    let amount = "12.3400";
    const h = setupLive({ dependencies: { dispatch: x => response(x.request, { item: "0001", amount }) } });
    const a = observation(await h.execute(liveRequest()), "pricing");
    amount = "12.3500";
    const b = observation(await h.execute(liveRequest()), "pricing");
    assert.equal(a.replayRecord.identity.observationKey, b.replayRecord.identity.observationKey);
    assert.deepEqual(classifyVendorObservationReplay(b.replayRecord, { exact: a.replayRecord }), { classification: "identity-conflict", disposition: "reject" });
});
test("D13: new retrieval with updated amount classifies changed content", async () => {
    let amount = "12.3400";
    const h = setupLive({ dependencies: { dispatch: x => response(x.request, { item: "0001", amount }) } });
    const a = observation(await h.execute(liveRequest()), "pricing");
    amount = "12.3500";
    const b = observation(await h.execute({ ...liveRequest(), retrievalEventId: "event-02" }), "pricing");
    assert.deepEqual(classifyVendorObservationReplay(b.replayRecord, { previous: a.replayRecord }), { classification: "changed-content", disposition: "accept" });
});
test("D14: new retrieval with unchanged fixed-clock payload classifies unchanged content", async () => {
    const h = setupLive();
    const a = observation(await h.execute(liveRequest()), "pricing");
    const b = observation(await h.execute({ ...liveRequest(), retrievalEventId: "event-02" }), "pricing");
    assert.deepEqual(classifyVendorObservationReplay(b.replayRecord, { previous: a.replayRecord }), { classification: "unchanged-content", disposition: "accept" });
});
test("D15: source SKU changes preserve stable product identity and commercial stream", async () => {
    let sku = "SKU-A";
    const h = setupLive({ dependencies: { dispatch: x => response(x.request, { item: "0001", amount: "12.3400", sku }) } });
    const a = observation(await h.execute({ ...liveRequest(), product: { scope: liveScope, externalProductId: "0001", vendorSku: sku } }), "pricing");
    sku = "SKU-B";
    const b = observation(await h.execute({ ...liveRequest(), retrievalEventId: "event-02", product: { scope: liveScope, externalProductId: "0001", vendorSku: sku } }), "pricing");
    assert.equal(a.replayRecord.identity.productKey, b.replayRecord.identity.productKey);
    assert.equal(createVendorReplayStreamKey(a.replayRecord), createVendorReplayStreamKey(b.replayRecord));
    assert.notEqual(a.replayRecord.fingerprint.digest, b.replayRecord.fingerprint.digest);
});
test("D16: distinct principals and quantities cannot accidentally share commercial history", async () => {
    const h = setupLive();
    const a = observation(await h.execute({ ...liveRequest(), quantity: 1 }), "pricing");
    const b = observation(await h.execute({ ...liveRequest(), quantity: 2 }), "pricing");
    const c = observation(await h.execute({ ...liveRequest(), quantity: 1, principalId: "principal-b" }), "pricing");
    assert.equal(new Set([a, b, c].map(x => createVendorReplayStreamKey(x.replayRecord))).size, 3);
    assert.throws(() => classifyVendorObservationReplay(a.replayRecord, { previous: b.replayRecord }), VendorReplayError);
});
test("D17: fingerprint and namespace come from independently verified identity functions", async () => {
    const a = observation(await setupLive().execute(liveRequest()), "pricing");
    assert.equal(a.replayRecord.identity.productKey, createVendorProductKey(a.observation.data.productIdentity));
    assert.equal(a.replayRecord.identity.namespaceKey, createVendorNamespaceKey(liveScope));
    assert.deepEqual(a.replayRecord.fingerprint, createVendorCanonicalFingerprint(a.observation.data));
    deepFrozen(a);
});
test("E01: credentialed executor binds concurrent repository lookups to each workspace", async () => {
    const other: VendorCatalogScope = { ...liveScope, workspaceId: "workspace-other" };
    const configurations = new Map([[liveScope.workspaceId, liveConfig()], [other.workspaceId, liveConfig(other)]]);
    const seen: VendorCredentialMetadataLookup[] = [];
    const h = setupLive({ dependencies: {
        loadConfiguration: s => configurations.get(s.workspaceId) ?? null,
        lookupMetadata: q => { seen.push(q); return reference(q.scope, 2, q.scope.workspaceId === liveScope.workspaceId ? 3 : 7); },
    } });
    const [a, b] = await Promise.all([h.execute(liveRequest()), h.execute(request(other, "pricing"))]);
    const x = observation(a, "pricing"), y = observation(b, "pricing");
    assert.notEqual(x.replayRecord.identity.namespaceKey, y.replayRecord.identity.namespaceKey);
    assert.equal(seen.filter(q => q.scope.workspaceId === liveScope.workspaceId).length, 6);
    assert.equal(seen.filter(q => q.scope.workspaceId === other.workspaceId).length, 6);
    assert.equal(h.dispatches.length, 2);
    for (const d of h.dispatches) {
        assert.deepEqual(d.authorization.scope, d.request.scope);
        if (d.authorization.kind !== "credential-reference") throw new Error("Expected reference metadata");
        assert.equal(d.authorization.referenceRevision, d.request.scope.workspaceId === liveScope.workspaceId ? 3 : 7);
    }
});
test("E02: authorization for one concurrent principal cannot grant another principal", async () => {
    const h = setupLive({ dependencies: { authorize: q => q.principalId === "allowed" } });
    const [a, b] = await Promise.all([h.execute({ ...liveRequest(), principalId: "allowed" }), h.execute({ ...liveRequest(), principalId: "denied" })]);
    accept(a);
    deny(b, "AUTHORIZATION_DENIED", 0);
    assert.equal(h.dispatches.length, 1);
    assert.equal(h.dispatches[0].authorization.principalId, "allowed");
});
test("E03: malformed currency is blocked by the configured currency policy", async () => {
    const base = syntheticAdapter();
    const h = setupLive({ adapter: { ...base, mapResponse(raw, ctx) {
        const data = base.mapResponse(raw, ctx);
        if (data.kind !== "observations") throw new Error("Expected pricing");
        return { ...data, items: data.items.map(item => {
            if (item.kind !== "pricing") return item;
            return { ...item, data: { ...item.data, offers: item.data.offers.map(offer => offer.status === "available"
                ? { ...offer, price: { ...offer.price, currency: { status: "known" as const, currencyCode: "EUR" } } } : offer) } };
        }) };
    } } });
    deny(await h.execute(liveRequest()), "MAPPING_REJECTED", 1);
});
test("E04: changed authorization while retrying one request leaves other principal unaffected", async () => {
    let revoked = false;
    const h = setupLive({ dependencies: {
        authorize: q => q.principalId !== "retry" || !revoked,
        dispatch: d => {
            if (d.request.principalId === "retry") { revoked = true; return remote(d.request); }
            return response(d.request);
        },
    } });
    const [a, b] = await Promise.all([h.execute({ ...liveRequest(), principalId: "retry" }), h.execute({ ...liveRequest(), principalId: "other" })]);
    deny(a, "AUTHORIZATION_DENIED", 1);
    accept(b);
    assert.equal(b.attempts, 1);
});
test("E05: caller mutation while awaiting authorization cannot substitute identity or scope", async () => {
    const entered = deferred<void>(), release = deferred<boolean>();
    let first = true;
    const h = setupLive({ dependencies: { authorize: () => { if (first) { first = false; entered.resolve(); return release.promise; } return true; } } });
    const input = { ...liveRequest(), scope: { ...liveScope }, product: { scope: { ...liveScope }, externalProductId: "0001" } };
    const pending = h.execute(input);
    await entered.promise;
    input.principalId = "changed";
    input.scope.workspaceId = "changed";
    input.product.externalProductId = "changed";
    release.resolve(true);
    const result = observation(await pending, "pricing");
    assert.equal(result.observation.data.productIdentity.externalProductId, "0001");
    assert.deepEqual(result.observation.provenance.scope, liveScope);
    assert.equal(h.dispatches[0].authorization.principalId, "principal-a");
});
