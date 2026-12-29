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
import type { VendorAdapter, VendorAdapterDescriptor, VendorAdapterMapping, VendorMappedObservation } from "../../../src/lib/integrations/vendors/adapters/mapping";
import { createVendorExecutor, validateVendorEndpointProfile, type VendorEndpointProfile, type VendorExecutionDependencies, type VendorExecutionDispatch, type VendorExecutionPolicy, type VendorExecutionRequest, type VendorExecutionResult } from "../../../src/lib/integrations/vendors/execution/executor";
import type { VendorCredentialReferenceMetadata } from "../../../src/lib/integrations/vendors/connections/credentials";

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
    capabilities: ["connection-health", "product-search", "product-detail", "category-browse", "pricing", "availability", "technical-specifications", "technical-documents", "catalog-pagination", "quantity-pricing", "account-pricing", "warehouse-availability", "lead-time"],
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
const policy: VendorExecutionPolicy = { totalTimeoutMs: 2000, attemptTimeoutMs: 1000, maxAttempts: 3, initialBackoffMs: 1, maxBackoffMs: 20, maxResponseBytes: 30000 };
const response = { ok: true, requestId: "req-01", data: { id: "00042" } };
const req = (operation: VendorExecutionRequest["operation"] = "product-detail", expectedKinds: readonly VendorObservationKind[] =
    operation === "product-detail" ? kinds : operation === "product-search" ? ["product"] : operation === "pricing" ? ["pricing"] : operation === "availability" ? ["availability"] : []): VendorExecutionRequest => ({
    scope, principalId: "principal-1", requestId: "req-01", retrievalEventId: "event-01", expectedConnectionRevision: 5,
    operation, expectedKinds,
    ...(["product-detail", "pricing", "availability"].includes(operation) ? { product: identity() } : {}),
    ...(["product-search", "category-browse"].includes(operation) ? { pageLimit: 10 } : {}),
});
const adapter: VendorAdapter = {
    descriptor: adapterDescriptor,
    mapResponse: (raw, context) => {
        assert.deepEqual(raw, response.data);
        if (context.operation === "connection-health") return { kind: "health", data: { status: "healthy", checkedAt: observedAt } };
        if (context.operation === "category-browse") return { kind: "category-page", data: { items: [{ name: "Bolts" }], nextCursor: "more" } };
        if (context.operation === "product-search") return { kind: "product-page", items: [observation("product", identity(context.scope))], nextCursor: "more" };
        return { kind: "observations", items: context.expectedKinds.map(kind => observation(kind, context.expectedProductIdentity)) };
    },
};
const profile: VendorEndpointProfile = { schemaVersion: "1.0.0", profileId: "fixture-profile", connectorId: scope.connectorId, environment: "production", origin: "https://vendor.example.com", operations: ["product-detail", "pricing"], redirectPolicy: "deny", tlsPolicy: "required" };
const liveScope: VendorCatalogScope = { ...scope, environment: "production" };
const liveConnector: VendorConnectorDescriptor = { ...connector, environment: "production", authenticationMethod: "api-key" };
const liveConfig: VendorConnectionConfiguration = { ...config, scope: liveScope, authenticationMethod: "api-key", endpointProfileId: profile.profileId, credentialReferenceId: "credref-fixture-001" };
const liveAdapter: VendorAdapter = { ...adapter, descriptor: { ...adapterDescriptor, environment: "production", source: { authority: "supplier", channel: "vendor-api", sourceName: "Fixture supplier" } } };
const reference: VendorCredentialReferenceMetadata = {
    schemaVersion: "1.0.0", referenceId: "credref-fixture-001", scope: liveScope, authenticationMethod: "api-key", endpointProfileId: profile.profileId,
    boundConnectionRevision: 5, referenceRevision: 3, state: "active", validFrom: observedAt,
};
const liveRequest: VendorExecutionRequest = { ...req("pricing"), scope: liveScope, product: identity(liveScope) };
const success = (r: VendorExecutionResult) => { assert.equal(r.ok, true, JSON.stringify(r)); if (!r.ok) throw new Error("Expected success"); return r; };
const failure = (r: VendorExecutionResult, code: string, attempts: number) => assert.deepEqual(r, { ok: false, code, attempts });
const remote = (code: string, retryable = true, retryAfterSeconds?: number, requestId = response.requestId) => ({
    ok: false, error: { code, message: "secret raw error fixture", retryable, requestId, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) },
});
function harness(overrides: Partial<VendorExecutionDependencies> = {}, opts: { live?: boolean; policy?: VendorExecutionPolicy; adapter?: VendorAdapter; profiles?: readonly VendorEndpointProfile[]; config?: VendorConnectionConfiguration } = {}) {
    const log: string[] = [];
    const contexts: VendorExecutionDispatch[] = [];
    const dependencies: VendorExecutionDependencies = {
        mode: "offline-fixture",
        authorize: q => { log.push("auth:" + q.capability); return true; },
        lookupMetadata: () => { log.push("lookup"); return reference; },
        loadConfiguration: () => { log.push("load"); return opts.config ?? (opts.live ? liveConfig : config); },
        dispatch: context => { log.push("dispatch"); contexts.push(context); return response; },
        now: () => normalizedAt,
        ...overrides,
    };
    const execute = createVendorExecutor({ connector: opts.live ? liveConnector : connector,
        adapter: opts.adapter ?? (opts.live ? liveAdapter : adapter), dependencies,
        endpointProfiles: opts.profiles ?? (opts.live ? [profile] : []), pricingPolicy: { approvedCurrencyCodes: ["USD", "CAD"] }, policy: opts.policy ?? policy });
    return { execute, log, contexts };
}

for (const op of ["connection-health", "product-search", "product-detail", "category-browse", "pricing", "availability"] as const) {
    test("Read-only operation " + op, async () => {
        const h = harness();
        const out = success(await h.execute(req(op)));
        assert.equal(out.attempts, 1);
        assert.equal(out.data.operation, op);
        assert.equal(h.contexts.length, 1);
        assert.equal(h.contexts[0].authorization.kind, "no-credential-required");
        assert.equal(h.contexts[0].endpoint, undefined);
        assert.equal(h.log.filter(x => x === "auth:" + op).length, 2);
        assert.ok(h.log.indexOf("auth:" + op) < h.log.indexOf("dispatch"));
        assert.ok(h.log.lastIndexOf("auth:" + op) > h.log.indexOf("dispatch"));
    });
}
test("All product bundle capabilities authorized", async () => {
    const h = harness();
    success(await h.execute(req()));
    assert.deepEqual(new Set(h.contexts[0].authorizedCapabilities), new Set(["product-detail", "pricing", "availability", "technical-specifications", "technical-documents", "account-pricing", "quantity-pricing", "warehouse-availability", "lead-time"]));
});
test("Trusted production profile exercised offline", async () => {
    const h = harness({}, { live: true });
    success(await h.execute(liveRequest));
    assert.deepEqual(h.contexts[0].endpoint, profile);
    assert.equal(h.contexts[0].authorization.kind, "credential-reference");
    assert.equal(h.log.filter(x => x === "lookup").length, 6);
    assert.ok(h.log.indexOf("auth:pricing") < h.log.indexOf("lookup"));
});
test("Context frozen and snapshot independent of caller mutation", async () => {
    const input = { ...req("pricing"), product: { ...identity() } };
    const h = harness({ authorize: () => { input.principalId = "changed"; input.product.externalProductId = "changed"; return true; } });
    const out = success(await h.execute(input));
    assert.ok(Object.isFrozen(h.contexts[0].request));
    assert.ok(Object.isFrozen(h.contexts[0].request.product));
    assert.equal(h.contexts[0].request.principalId, "principal-1");
    assert.equal(h.contexts[0].request.product?.externalProductId, "00042");
    assert.equal(out.data.kind, "observations");
});
test("Cross-workspace configuration rejected before authorization", async () => {
    const h = harness();
    const other = { ...scope, workspaceId: "other" };
    failure(await h.execute({ ...req(), scope: other, product: identity(other) }), "INVALID_CONFIGURATION", 0);
    assert.deepEqual(h.log, ["load"]);
});
for (const [name, patch] of [
    ["unrecognized operation", { operation: "purchase-order" }],
    ["caller URL", { url: "https://example.com" }],
    ["unrecognized field", { headers: {} }],
    ["missing product", { product: null }],
    ["zero quantity", { quantity: 0 }],
    ["fractional quantity", { quantity: 1.25 }],
    ["duplicate kinds", { expectedKinds: ["product", "product"] }],
    ["unexpected cursor", { cursor: "next" }],
    ["unexpected page size", { pageLimit: 10 }],
    ["cross-workspace product", { product: identity({ ...scope, workspaceId: "other" }) }],
    ["wrong connector", { scope: { ...scope, connectorId: "other-vendor" } }],
    ["unsupported request identity", { requestId: "bad id" }],
] as const) {
    test("Reject request: " + name, async () => {
        const h = harness();
        failure(await h.execute({ ...req(), ...patch } as VendorExecutionRequest), "INVALID_CONTEXT", 0);
        assert.equal(h.log.length, 0);
    });
}
test("Connection revision mismatch rejected before auth", async () => {
    const h = harness();
    failure(await h.execute({ ...req(), expectedConnectionRevision: 4 }), "STALE_CONNECTION", 0);
    assert.deepEqual(h.log, ["load"]);
});
test("Suspended connection rejected", async () => {
    const h = harness({}, { config: { ...config, lifecycle: { ...config.lifecycle, state: "suspended" } } });
    failure(await h.execute(req()), "STALE_CONNECTION", 0);
});
test("Disabled capability rejected before auth", async () => {
    const h = harness({}, { config: { ...config, enabledCapabilities: ["product-detail"] } });
    failure(await h.execute(req()), "CAPABILITY_DENIED", 0);
    assert.deepEqual(h.log, ["load"]);
});
test("Request for quantity without quantity capability denied", async () => {
    const h = harness({}, { config: { ...config, enabledCapabilities: ["pricing"] } });
    failure(await h.execute({ ...req("pricing"), quantity: 100 }), "CAPABILITY_DENIED", 0);
});
test("Explicit warehouse without capability denied", async () => {
    const h = harness({}, { config: { ...config, enabledCapabilities: ["availability"] } });
    failure(await h.execute({ ...req("availability"), warehouseId: "warehouse-a" }), "CAPABILITY_DENIED", 0);
});
test("Authorization denial prevents reference lookup or dispatch", async () => {
    const h = harness({ authorize: () => false }, { live: true });
    failure(await h.execute(liveRequest), "AUTHORIZATION_DENIED", 0);
    assert.deepEqual(h.log, ["load"]);
});
test("Auxiliary authorization denial prevents dispatch", async () => {
    const h = harness({ authorize: q => q.capability !== "account-pricing" });
    failure(await h.execute(req("pricing")), "AUTHORIZATION_DENIED", 0);
    assert.equal(h.contexts.length, 0);
});
test("Authorization exception sanitized", async () => {
    const h = harness({ authorize: () => { throw new Error("secret"); } });
    failure(await h.execute(req()), "AUTHORIZATION_DENIED", 0);
});
test("Reference revision pinned throughout operation", async () => {
    let n = 0;
    const h = harness({ lookupMetadata: () => ({ ...reference, referenceRevision: ++n === 1 ? 3 : 4 }) }, { live: true });
    failure(await h.execute(liveRequest), "CREDENTIAL_CHANGED", 0);
});
test("Revoked reference rejected", async () => {
    const h = harness({ lookupMetadata: () => ({ ...reference, state: "revoked" }) }, { live: true });
    failure(await h.execute(liveRequest), "AUTHORIZATION_DENIED", 0);
});
test("Expired reference rejected", async () => {
    const h = harness({ lookupMetadata: () => ({ ...reference, expiresAt: normalizedAt }) }, { live: true });
    failure(await h.execute(liveRequest), "AUTHORIZATION_DENIED", 0);
});
test("Configuration changed during authorization rejects dispatch", async () => {
    let reads = 0;
    const h = harness({ loadConfiguration: () => ++reads === 1 ? config : { ...config, lifecycle: { ...config.lifecycle, revision: 6 } } });
    failure(await h.execute(req()), "STALE_CONNECTION", 0);
});
test("Same revision mutation also rejected", async () => {
    let reads = 0;
    const h = harness({ loadConfiguration: () => ++reads === 1 ? config : { ...config, displayName: "Changed" } });
    failure(await h.execute(req()), "STALE_CONNECTION", 0);
});
test("Revocation while response in flight blocks output", async () => {
    let changed = false;
    const h = harness({ authorize: () => !changed, dispatch: () => { changed = true; return response; } });
    failure(await h.execute(req()), "AUTHORIZATION_DENIED", 1);
});
test("Connection changed while response in flight blocks output", async () => {
    let changed = false;
    const h = harness({ loadConfiguration: () => changed ? { ...config, lifecycle: { ...config.lifecycle, revision: 6 } } : config,
        dispatch: () => { changed = true; return response; } });
    failure(await h.execute(req()), "STALE_CONNECTION", 1);
});
test("Reference rotation while response in flight blocks output", async () => {
    let changed = false;
    const h = harness({ lookupMetadata: () => ({ ...reference, referenceRevision: changed ? 4 : 3 }),
        dispatch: () => { changed = true; return response; } }, { live: true });
    failure(await h.execute(liveRequest), "CREDENTIAL_CHANGED", 1);
});
for (const [name, profiles] of [
    ["no profile", []],
    ["wrong environment", [{ ...profile, environment: "sandbox" as const }]],
    ["wrong connector", [{ ...profile, connectorId: "other-vendor" }]],
    ["operation absent", [{ ...profile, operations: ["product-detail" as const] }]],
    ["wrong ID", [{ ...profile, profileId: "other-profile" }]],
] as const) {
    test("Endpoint binding " + name, async () => {
        const h = harness({}, { live: true, profiles });
        failure(await h.execute(liveRequest), "ENDPOINT_DENIED", 0);
        assert.deepEqual(h.log, ["load"]);
    });
}
for (const origin of ["http://vendor.example.com", "https://127.0.0.1", "https://[::1]", "https://localhost", "https://a.local", "https://a.internal", "https://user:pass@vendor.example.com", "https://vendor.example.com:8443", "https://vendor.example.com/path", "https://vendor.example.com?query=x", "https://vendor.example.com#fragment", "https://vendor.example.com/", "https://Vendor.example.com", "https://vendor.example.com.", "https://vendor.example.com\\evil"]) {
    test("Reject unsafe or noncanonical origin " + origin, () => assert.equal(validateVendorEndpointProfile({ ...profile, origin }).ok, false));
}
test("Duplicate allowed operations rejected", () => assert.equal(validateVendorEndpointProfile({ ...profile, operations: ["pricing", "pricing"] }).ok, false));
test("Redirect allowance rejected", () => assert.equal(validateVendorEndpointProfile({ ...profile, redirectPolicy: "follow" }).ok, false));
test("TLS downgrade rejected", () => assert.equal(validateVendorEndpointProfile({ ...profile, tlsPolicy: "optional" }).ok, false));
test("Duplicate endpoint IDs rejected at construction", () => assert.throws(() => harness({}, { profiles: [profile, profile] })));
test("Offline execution mode required", () => assert.throws(() => harness({ mode: "live" as "offline-fixture" })));
for (const override of [{ totalTimeoutMs: 0 }, { attemptTimeoutMs: 3000 }, { maxAttempts: 6 }, { maxResponseBytes: 0 }, { initialBackoffMs: 30 }, { maxBackoffMs: 0 }]) {
    test("Reject invalid policy " + JSON.stringify(override), () => assert.throws(() => harness({}, { policy: { ...policy, ...override } })));
}
for (const code of ["RATE_LIMITED", "TIMEOUT", "NETWORK_ERROR", "SERVICE_UNAVAILABLE"]) {
    test("Retry eligible connector error " + code, async () => {
        let calls = 0;
        const h = harness({ dispatch: () => ++calls === 1 ? remote(code) : response });
        assert.equal(success(await h.execute(req())).attempts, 2);
        assert.equal(h.log.filter(x => x === "auth:product-detail").length, 3);
    });
}
for (const code of ["ACCESS_DENIED", "AUTHENTICATION_FAILED", "INVALID_RESPONSE", "NOT_FOUND", "REQUEST_CANCELLED", "UNKNOWN_ERROR"]) {
    test("Never retry terminal connector error " + code, async () => {
        const h = harness({ dispatch: () => remote(code) });
        failure(await h.execute(req()), code, 1);
    });
}
test("Retryable flag false prevents retry", async () => {
    const h = harness({ dispatch: () => remote("RATE_LIMITED", false) });
    failure(await h.execute(req()), "RATE_LIMITED", 1);
});
test("Retry-after beyond bounded wait stops rather than retrying early", async () => {
    const h = harness({ dispatch: () => remote("RATE_LIMITED", true, 30) });
    failure(await h.execute(req()), "RETRY_BUDGET_EXHAUSTED", 1);
});
test("Retry attempts capped", async () => {
    const h = harness({ dispatch: () => remote("NETWORK_ERROR") });
    failure(await h.execute(req()), "NETWORK_ERROR", 3);
});
test("Retry authorized again before dispatch", async () => {
    let changed = false;
    const h = harness({ authorize: () => !changed, dispatch: () => { changed = true; return remote("NETWORK_ERROR"); } });
    failure(await h.execute(req()), "AUTHORIZATION_DENIED", 1);
});
test("Mismatched failure response ID blocks retry", async () => {
    const h = harness({ dispatch: () => remote("RATE_LIMITED", true, undefined, "other") });
    failure(await h.execute(req()), "REQUEST_MISMATCH", 1);
});
test("Mismatched success response ID rejected", async () => {
    const h = harness({ dispatch: () => ({ ...response, requestId: "other" }) });
    failure(await h.execute(req()), "REQUEST_MISMATCH", 1);
});
test("Thrown transport error sanitized without retry", async () => {
    const h = harness({ dispatch: () => { throw new Error("secret"); } });
    failure(await h.execute(req()), "EXECUTION_FAILED", 1);
});
test("Oversized serialized response rejected", async () => {
    const h = harness({ dispatch: () => ({ ...response, data: "x".repeat(2000) }) }, { policy: { ...policy, maxResponseBytes: 1024 } });
    failure(await h.execute(req()), "RESPONSE_TOO_LARGE", 1);
});
test("Invalid envelope rejected", async () => {
    const h = harness({ dispatch: () => ({ ...response, unknown: true }) });
    failure(await h.execute(req()), "INVALID_RESPONSE", 1);
});
test("Unsafe accessors rejected without invocation", async () => {
    let invoked = false;
    const h = harness({ dispatch: () => ({ ...response, get data() { invoked = true; return {}; } }) });
    failure(await h.execute(req()), "INVALID_RESPONSE", 1);
    assert.equal(invoked, false);
});
test("Canonical mapping failure is terminal and sanitized", async () => {
    const h = harness({}, { adapter: { ...adapter, mapResponse: () => ({ kind: "health", data: { status: "healthy", checkedAt: observedAt } }) } });
    failure(await h.execute(req()), "MAPPING_REJECTED", 1);
});
test("Restricted pricing cannot bypass disabled account capability", async () => {
    const restricted: VendorAdapterMapping = { kind: "observations", items: [{
        ...observation("pricing"), data: { ...bundle().pricing, offers: [{ status: "quote-required", priceType: "account", audience: { visibility: "account-restricted", externalAccountReference: "account-a" }, terms: { taxTreatment: "unknown", freightTreatment: "unknown" } }] },
    }] };
    const h = harness({}, { adapter: { ...adapter, mapResponse: () => restricted }, config: { ...config, enabledCapabilities: ["pricing"] } });
    failure(await h.execute(req("pricing")), "CAPABILITY_DENIED", 1);
});
test("Lead-time output requires enabled and authorized capability", async () => {
    const h = harness({}, { config: { ...config, enabledCapabilities: ["availability"] } });
    failure(await h.execute(req("availability")), "CAPABILITY_DENIED", 1);
});
test("Precancelled request does no work", async () => {
    const ctrl = new AbortController(); ctrl.abort();
    const h = harness();
    failure(await h.execute(req(), ctrl.signal), "REQUEST_CANCELLED", 0);
    assert.equal(h.log.length, 0);
});
test("Cancellation during authorization forbids subsequent lookup", async () => {
    const ctrl = new AbortController();
    const h = harness({ authorize: () => { ctrl.abort(); return true; } }, { live: true });
    failure(await h.execute(liveRequest, ctrl.signal), "REQUEST_CANCELLED", 0);
    assert.equal(h.log.includes("lookup"), false);
});
test("Cancellation during transport aborts signal and discards late success", async () => {
    const ctrl = new AbortController();
    let transportSignal: AbortSignal | undefined;
    const h = harness({ dispatch: ctx => { transportSignal = ctx.signal; ctrl.abort(); return response; } });
    failure(await h.execute(req(), ctrl.signal), "REQUEST_CANCELLED", 1);
    assert.equal(transportSignal?.aborted, true);
});
test("Cancellation during backoff prevents next attempt", async () => {
    const ctrl = new AbortController();
    const h = harness({ dispatch: () => { setTimeout(() => ctrl.abort(), 2); return remote("NETWORK_ERROR"); } }, { policy: { ...policy, initialBackoffMs: 20 } });
    failure(await h.execute(req(), ctrl.signal), "REQUEST_CANCELLED", 1);
});
test("Uncooperative transport timeout returns without overlapping retries", async () => {
    let transportSignal: AbortSignal | undefined;
    const h = harness({ dispatch: ctx => { transportSignal = ctx.signal; return new Promise(() => {}); } }, { policy: { ...policy, attemptTimeoutMs: 20 } });
    failure(await h.execute(req()), "TIMEOUT", 1);
    assert.equal(transportSignal?.aborted, true);
});
test("Overall timeout covers hung configuration reads", async () => {
    const h = harness({ loadConfiguration: () => new Promise(() => {}) }, { policy: { ...policy, totalTimeoutMs: 20, attemptTimeoutMs: 20 } });
    failure(await h.execute(req()), "TIMEOUT", 0);
});
test("Overall timeout covers hung authorization", async () => {
    const h = harness({ authorize: () => new Promise(() => {}) }, { policy: { ...policy, totalTimeoutMs: 20, attemptTimeoutMs: 20 } });
    failure(await h.execute(req()), "TIMEOUT", 0);
});
test("Late rejection after timeout handled without unhandled promise", async () => {
    const h = harness({ dispatch: () => new Promise((_, reject) => setTimeout(() => reject(new Error("late")), 40)) }, { policy: { ...policy, attemptTimeoutMs: 10 } });
    failure(await h.execute(req()), "TIMEOUT", 1);
    await new Promise(resolve => setTimeout(resolve, 50));
});
test("Commercial observation streams partition principal and quantity", async () => {
    const h = harness();
    const a = success(await h.execute({ ...req("pricing"), quantity: 1 })).data;
    const b = success(await h.execute({ ...req("pricing"), quantity: 2 })).data;
    const c = success(await h.execute({ ...req("pricing"), quantity: 1, principalId: "principal-2" })).data;
    if (a.kind !== "observations" || b.kind !== "observations" || c.kind !== "observations") throw new Error("Expected observations");
    assert.equal(new Set([a, b, c].map(x => x.items[0].replayRecord.identity.observationKey)).size, 3);
});
test("Cancellation during credential lookup prevents dispatch even on late completion", async () => {
    const ctrl = new AbortController();
    const h = harness({ lookupMetadata: () => { ctrl.abort(); return reference; } }, { live: true });
    failure(await h.execute(liveRequest, ctrl.signal), "REQUEST_CANCELLED", 0);
    assert.equal(h.contexts.length, 0);
});
test("Authorized profile is snapshotted before request execution", async () => {
    const mutable = { ...profile, operations: [...profile.operations] };
    const h = harness({}, { live: true, profiles: [mutable] });
    mutable.origin = "https://different.example.com";
    mutable.operations.length = 0;
    success(await h.execute(liveRequest));
    assert.equal(h.contexts[0].endpoint?.origin, profile.origin);
});
test("Retry delay cannot exceed remaining overall budget", async () => {
    const h = harness({ dispatch: () => remote("RATE_LIMITED", true, 1) }, { policy: { ...policy, totalTimeoutMs: 200, attemptTimeoutMs: 100, maxBackoffMs: 1500 } });
    failure(await h.execute(req()), "RETRY_BUDGET_EXHAUSTED", 1);
});
test("Global serializer byte ceiling classified as response size rejection", async () => {
    const h = harness({ dispatch: () => ({ ...response, data: "x".repeat(9 * 1024 * 1024) }) });
    failure(await h.execute(req()), "RESPONSE_TOO_LARGE", 1);
});
