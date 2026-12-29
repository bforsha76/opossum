import assert from "node:assert/strict";
import { test } from "node:test";
import type { VendorAuthenticationMethod, VendorConnectorDescriptor, VendorEnvironment } from "../../../src/lib/integrations/vendors/contracts/connector";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import type { VendorConnectionConfiguration, VendorConnectionState } from "../../../src/lib/integrations/vendors/connections/configuration";
import {
    createVendorCredentialResolver, validateVendorCredentialReference,
    type VendorCredentialReferenceMetadata, type VendorCredentialResolutionRequest,
    type VendorCredentialResolutionResult, type VendorCredentialResolutionFailure,
    type VendorCredentialAuthorizationRequest, type VendorCredentialMetadataLookup,
    type VendorCredentialResolutionDependencies, type VendorCredentialAuthenticationMethod,
} from "../../../src/lib/integrations/vendors/connections/credentials";

const created = "2026-12-26T17:00:00Z";
const now = "2026-12-26T17:00:01Z";
const expires = "2026-12-26T17:00:02Z";
const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a", connectionId: "connection-a", connectorId: "fixture-vendor",
    environment: "production", catalogNamespace: "hardware",
});
function descriptor(authenticationMethod: VendorAuthenticationMethod = "api-key", environment: VendorEnvironment = "production"): VendorConnectorDescriptor {
    return {
        connectorId: "fixture-vendor", displayName: "Fixture vendor", contractVersion: "1.0.0", environment,
        authenticationMethod, capabilities: ["product-detail", "pricing", "account-pricing", "availability"],
    };
}
function config(authenticationMethod: VendorAuthenticationMethod = "api-key", activeScope = scope, state: VendorConnectionState = "active"): VendorConnectionConfiguration {
    return {
        schemaVersion: "1.0.0", scope: activeScope, connectorContractVersion: "1.0.0", displayName: "Fixture connection",
        authenticationMethod, enabledCapabilities: ["product-detail", "pricing"],
        ...(activeScope.environment === "demonstration" ? {} : { endpointProfileId: "fixture-endpoint" }),
        ...(authenticationMethod === "none" ? {} : { credentialReferenceId: "credref-fixture-001" }),
        lifecycle: { state, revision: 5, createdAt: created, updatedAt: created },
    };
}
function reference(authenticationMethod: VendorCredentialAuthenticationMethod = "api-key", activeScope = scope): VendorCredentialReferenceMetadata {
    return {
        schemaVersion: "1.0.0", referenceId: "credref-fixture-001", scope: activeScope, authenticationMethod,
        endpointProfileId: "fixture-endpoint", boundConnectionRevision: 5, referenceRevision: 2,
        state: "active", validFrom: created, expiresAt: expires,
    };
}
function request(): VendorCredentialResolutionRequest {
    return { principalId: "fixture-user", requestId: "request-001", capability: "pricing",
        expectedConnectionRevision: 5, evaluatedAt: now, expectedReferenceRevision: 2 };
}
function publicRequest(): VendorCredentialResolutionRequest {
    const { expectedReferenceRevision, ...other } = request();
    assert.equal(expectedReferenceRevision, 2);
    return other;
}
function success(result: VendorCredentialResolutionResult) {
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) throw new Error("Expected resolution");
    return result.data;
}
function failure(result: VendorCredentialResolutionResult, code: VendorCredentialResolutionFailure) {
    assert.deepEqual(result, { ok: false, code });
    assert.ok(Object.isFrozen(result));
}
function harness(value: unknown = reference(), allow = true) {
    const calls: string[] = [];
    const authorizations: VendorCredentialAuthorizationRequest[] = [];
    const lookups: VendorCredentialMetadataLookup[] = [];
    const resolver = createVendorCredentialResolver({
        async authorize(input) { calls.push("authorize"); authorizations.push(input); return allow; },
        async lookupMetadata(query) { calls.push("lookup"); lookups.push(query); return value; },
    });
    return { resolver, calls, authorizations, lookups };
}

test("K01: reference metadata structurally accepted and deeply frozen", () => {
    const input = reference();
    const result = validateVendorCredentialReference(input, scope);
    assert.equal(result.ok, true);
    if (!result.ok) throw new Error("Expected valid reference");
    assert.deepEqual(result.data, input);
    assert.notEqual(result.data, input);
    assert.ok(Object.isFrozen(result.data));
    assert.ok(Object.isFrozen(result.data.scope));
    assert.equal(Object.isFrozen(input), false);
});
test("K02: reference metadata rejects raw credential fields without echo", () => {
    const result = validateVendorCredentialReference({ ...reference(), apiKey: "fixture-secret" }, scope);
    assert.deepEqual(result, { ok: false, issue: { code: "UNKNOWN_FIELD", path: "" } });
    assert.ok(!JSON.stringify(result).includes("fixture-secret"));
});
test("K03: invalid metadata schema rejected", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), schemaVersion: "2.0.0" }, scope).ok, false);
});
test("K04: non-opaque reference ID rejected", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), referenceId: "https://example.com/vault" }, scope).ok, false);
});
test("K05: endpoint path not allowed", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), endpointProfileId: "../endpoint" }, scope).ok, false);
});
test("K06: none cannot have a credential reference", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), authenticationMethod: "none" }, scope).ok, false);
});
test("K07: demonstration cannot carry metadata reference", () => {
    const demoScope = { ...scope, environment: "demonstration" as const };
    assert.equal(validateVendorCredentialReference(reference("api-key", demoScope), demoScope).ok, false);
});
test("K08: credential binding revision must be positive", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), boundConnectionRevision: 0 }, scope).ok, false);
});
test("K09: metadata revision must be positive", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), referenceRevision: 0 }, scope).ok, false);
});
test("K10: expiration strictly after valid-from", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), expiresAt: created }, scope).ok, false);
});
test("K11: malformed timestamps rejected", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), validFrom: "2026-12-26" }, scope).ok, false);
});
test("K12: unsupported credential status rejected", () => {
    assert.equal(validateVendorCredentialReference({ ...reference(), state: "verified" }, scope).ok, false);
});
test("K13: resolver requires trusted functions", () => {
    assert.throws(() => createVendorCredentialResolver({} as VendorCredentialResolutionDependencies), /Invalid trusted/);
});
test("K14: valid scoped reference resolved only after authorization", async () => {
    const h = harness();
    const output = success(await h.resolver(config(), scope, descriptor(), request()));
    assert.equal(output.kind, "credential-reference");
    if (output.kind !== "credential-reference") throw new Error("Wrong kind");
    assert.equal(output.referenceId, reference().referenceId);
    assert.equal(output.referenceRevision, 2);
    assert.equal(output.connectionRevision, 5);
    assert.equal(output.requestId, "request-001");
    assert.equal(output.capability, "pricing");
    assert.deepEqual(h.calls, ["authorize", "lookup"]);
    assert.deepEqual(h.lookups[0], { scope, referenceId: "credref-fixture-001", authenticationMethod: "api-key", endpointProfileId: "fixture-endpoint", boundConnectionRevision: 5 });
    assert.deepEqual(h.authorizations[0], { scope, principalId: "fixture-user", requestId: "request-001", capability: "pricing", connectionRevision: 5, authenticationMethod: "api-key", endpointProfileId: "fixture-endpoint" });
    for (const item of [output, output.scope, h.lookups[0], h.authorizations[0]]) assert.ok(Object.isFrozen(item));
});
for (const authenticationMethod of ["api-key", "bearer-token", "oauth2", "basic", "mutual-tls", "custom"] as const) {
    test("Method: exact binding for " + authenticationMethod, async () => {
        const h = harness(reference(authenticationMethod));
        const output = success(await h.resolver(config(authenticationMethod), scope, descriptor(authenticationMethod), request()));
        assert.equal(output.authenticationMethod, authenticationMethod);
        assert.deepEqual(h.calls, ["authorize", "lookup"]);
    });
}
test("K21: denied authorization never looks up metadata", async () => {
    const h = harness(reference(), false);
    failure(await h.resolver(config(), scope, descriptor(), request()), "ACCESS_DENIED");
    assert.deepEqual(h.calls, ["authorize"]);
});
test("K22: authorization exception sanitized", async () => {
    let called = false;
    const resolve = createVendorCredentialResolver({
        authorize() { throw new Error("fixture-secret"); },
        lookupMetadata() { called = true; return reference(); },
    });
    const result = await resolve(config(), scope, descriptor(), request());
    failure(result, "AUTHORIZATION_FAILED");
    assert.equal(called, false);
    assert.ok(!JSON.stringify(result).includes("fixture-secret"));
});
test("K23: truthy non-boolean authorization result denies", async () => {
    let lookup = false;
    const resolve = createVendorCredentialResolver({
        authorize: () => "true" as unknown as boolean,
        lookupMetadata() { lookup = true; return reference(); },
    });
    failure(await resolve(config(), scope, descriptor(), request()), "ACCESS_DENIED");
    assert.equal(lookup, false);
});
test("K24: unauthenticated production still requires authorization, no metadata lookup", async () => {
    const h = harness();
    const output = success(await h.resolver(config("none"), scope, descriptor("none"), publicRequest()));
    assert.equal(output.kind, "no-credential-required");
    assert.equal(output.endpointProfileId, "fixture-endpoint");
    assert.deepEqual(h.calls, ["authorize"]);
    assert.ok(!Object.hasOwn(output, "referenceId"));
});
test("K25: denied unauthenticated production connection cannot execute", async () => {
    const h = harness(reference(), false);
    failure(await h.resolver(config("none"), scope, descriptor("none"), publicRequest()), "ACCESS_DENIED");
    assert.deepEqual(h.calls, ["authorize"]);
});
test("K26: demo connection authorizes without credential or endpoint lookup", async () => {
    const demoScope = { ...scope, environment: "demonstration" as const };
    const h = harness();
    const output = success(await h.resolver(config("none", demoScope), demoScope, descriptor("none", "demonstration"), publicRequest()));
    assert.equal(output.kind, "no-credential-required");
    assert.deepEqual(h.calls, ["authorize"]);
    assert.equal(Object.hasOwn(output, "endpointProfileId"), false);
});
test("K27: no-auth execution cannot specify a reference revision", async () => {
    const h = harness();
    failure(await h.resolver(config("none"), scope, descriptor("none"), request()), "INVALID_CONTEXT");
    assert.deepEqual(h.calls, []);
});
for (const state of ["draft", "suspended", "archived"] as const) {
    test("Lifecycle: " + state + " denies before authorization", async () => {
        const h = harness();
        failure(await h.resolver(config("api-key", scope, state), scope, descriptor(), request()), "CONNECTION_NOT_ACTIVE");
        assert.deepEqual(h.calls, []);
    });
}
test("K31: stale connection revision denied before authorization", async () => {
    const h = harness();
    failure(await h.resolver(config(), scope, descriptor(), { ...request(), expectedConnectionRevision: 4 }), "STALE_CONNECTION_REVISION");
    assert.deepEqual(h.calls, []);
});
test("K32: disabled capability denied even if connector supports it", async () => {
    const h = harness();
    failure(await h.resolver(config(), scope, descriptor(), { ...request(), capability: "availability" }), "CAPABILITY_NOT_ENABLED");
    assert.deepEqual(h.calls, []);
});
test("K33: invalid execution request denied before callbacks", async () => {
    const h = harness();
    failure(await h.resolver(config(), scope, descriptor(), { ...request(), requestId: "https://example.com" }), "INVALID_CONTEXT");
    assert.deepEqual(h.calls, []);
});
test("K34: trusted execution timestamp cannot precede connection update", async () => {
    const h = harness();
    failure(await h.resolver(config(), scope, descriptor(), { ...request(), evaluatedAt: "2026-12-26T16:59:59Z" }), "INVALID_CONTEXT");
    assert.deepEqual(h.calls, []);
});
test("K35: incompatible trusted descriptor denied before callbacks", async () => {
    const h = harness();
    failure(await h.resolver(config(), scope, descriptor("api-key", "sandbox"), request()), "INVALID_CONTEXT");
    assert.deepEqual(h.calls, []);
});
for (const [key, value] of [
    ["workspaceId", "workspace-b"], ["connectionId", "connection-b"], ["connectorId", "other-vendor"],
    ["environment", "sandbox"], ["catalogNamespace", "different"],
] as const) {
    test("Configuration scope: block " + key, async () => {
        const h = harness();
        failure(await h.resolver({ ...config(), scope: { ...scope, [key]: value } }, scope, descriptor(), request()), "INVALID_CONFIGURATION");
        assert.deepEqual(h.calls, []);
    });
    test("Reference scope: block " + key, async () => {
        const h = harness({ ...reference(), scope: { ...scope, [key]: value } });
        failure(await h.resolver(config(), scope, descriptor(), request()), "INVALID_REFERENCE");
        assert.deepEqual(h.calls, ["authorize", "lookup"]);
    });
}
test("K46: missing scoped reference fails closed", async () => {
    const h = harness(null);
    failure(await h.resolver(config(), scope, descriptor(), request()), "REFERENCE_NOT_FOUND");
});
test("K47: undefined provider result is invalid, not a credential", async () => {
    const h = harness(undefined as unknown);
    // Use an explicit provider returning undefined rather than relying on default args.
    const resolve = createVendorCredentialResolver({ authorize: () => true, lookupMetadata: () => undefined });
    failure(await resolve(config(), scope, descriptor(), request()), "INVALID_REFERENCE");
    assert.deepEqual(h.calls, []);
});
test("K48: metadata lookup exception sanitized", async () => {
    const resolve = createVendorCredentialResolver({ authorize: () => true, lookupMetadata() { throw new Error("fixture-secret"); } });
    const result = await resolve(config(), scope, descriptor(), request());
    failure(result, "LOOKUP_FAILED");
    assert.ok(!JSON.stringify(result).includes("fixture-secret"));
});
for (const patch of [
    { referenceId: "credref-other" }, { endpointProfileId: "other-profile" },
    { authenticationMethod: "oauth2" }, { boundConnectionRevision: 4 },
]) {
    test("Reference binding: reject mismatched " + Object.keys(patch)[0], async () => {
        const h = harness({ ...reference(), ...patch });
        failure(await h.resolver(config(), scope, descriptor(), request()), "REFERENCE_BINDING_MISMATCH");
    });
}
test("K53: expected metadata revision prevents stale reference", async () => {
    const h = harness({ ...reference(), referenceRevision: 3 });
    failure(await h.resolver(config(), scope, descriptor(), request()), "STALE_REFERENCE_REVISION");
});
test("K54: omitted expected metadata revision returns current observed version", async () => {
    const h = harness({ ...reference(), referenceRevision: 3 });
    const output = success(await h.resolver(config(), scope, descriptor(), publicRequest()));
    if (output.kind !== "credential-reference") throw new Error("Wrong kind");
    assert.equal(output.referenceRevision, 3);
});
for (const state of ["disabled", "revoked"] as const) {
    test("Reference state: reject " + state, async () => {
        const h = harness({ ...reference(), state });
        failure(await h.resolver(config(), scope, descriptor(), request()), "REFERENCE_NOT_ACTIVE");
    });
}
test("K57: future not-before rejected", async () => {
    const h = harness({ ...reference(), validFrom: "2026-12-26T17:00:01.000000001Z" });
    failure(await h.resolver(config(), scope, descriptor(), request()), "REFERENCE_NOT_YET_VALID");
});
test("K58: expiration boundary is exclusive", async () => {
    const h = harness();
    failure(await h.resolver(config(), scope, descriptor(), { ...request(), evaluatedAt: expires }), "REFERENCE_EXPIRED");
});
test("K59: expiration offset equivalent instant rejected", async () => {
    const h = harness({ ...reference(), expiresAt: "2026-12-26T19:00:01+02:00" });
    failure(await h.resolver(config(), scope, descriptor(), request()), "REFERENCE_EXPIRED");
});
test("K60: valid-from inclusive", async () => {
    const h = harness({ ...reference(), validFrom: now });
    success(await h.resolver(config(), scope, descriptor(), request()));
});
test("K61: missing expiration preserved as absent, no invented expiry", async () => {
    const { expiresAt, ...without } = reference();
    assert.equal(expiresAt, expires);
    const h = harness(without);
    const result = success(await h.resolver(config(), scope, descriptor(), request()));
    assert.ok(!Object.hasOwn(result, "expiresAt"));
});
test("K62: raw credential accidentally returned by provider rejected", async () => {
    const h = harness({ ...reference(), secret: "fixture-secret" });
    const result = await h.resolver(config(), scope, descriptor(), request());
    failure(result, "INVALID_REFERENCE");
    assert.ok(!JSON.stringify(result).includes("fixture-secret"));
});
test("K63: provider accessor not invoked", async () => {
    let invoked = false;
    const h = harness({ ...reference(), get secret() { invoked = true; return "fixture-secret"; } });
    failure(await h.resolver(config(), scope, descriptor(), request()), "INVALID_REFERENCE");
    assert.equal(invoked, false);
});
test("K64: config credential value injection rejected before any callbacks", async () => {
    const h = harness();
    failure(await h.resolver({ ...config(), authorizationHeader: "fixture-secret" }, scope, descriptor(), request()), "INVALID_CONFIGURATION");
    assert.deepEqual(h.calls, []);
});
test("K65: authorization and lookup callbacks captured against replacement", async () => {
    const dependencies = { authorize: () => true, lookupMetadata: () => reference() };
    const resolve = createVendorCredentialResolver(dependencies);
    dependencies.authorize = () => false;
    dependencies.lookupMetadata = () => { throw new Error("Not captured"); };
    success(await resolve(config(), scope, descriptor(), request()));
});
test("K66: local config snapshot cannot change during async authorization", async () => {
    const input = { ...config(), lifecycle: { ...config().lifecycle } };
    const execution = { ...request() };
    const resolve = createVendorCredentialResolver({
        async authorize() { input.credentialReferenceId = "credref-other"; input.lifecycle.revision = 6; execution.requestId = "changed"; return true; },
        lookupMetadata(query) { assert.equal(query.referenceId, "credref-fixture-001"); assert.equal(query.boundConnectionRevision, 5); return reference(); },
    });
    const result = success(await resolve(input, scope, descriptor(), execution));
    assert.equal(result.requestId, "request-001");
    assert.equal(result.connectionRevision, 5);
});
test("K67: each resolution reauthorizes and re-reads metadata, no cache", async () => {
    let reads = 0; let authorizations = 0;
    const resolve = createVendorCredentialResolver({
        authorize() { authorizations++; return true; },
        lookupMetadata() { reads++; return reads === 1 ? reference() : { ...reference(), state: "revoked" }; },
    });
    success(await resolve(config(), scope, descriptor(), request()));
    failure(await resolve(config(), scope, descriptor(), request()), "REFERENCE_NOT_ACTIVE");
    assert.equal(reads, 2);
    assert.equal(authorizations, 2);
});
