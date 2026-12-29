import assert from "node:assert/strict";
import { test } from "node:test";
import type { VendorConnectorDescriptor, VendorEnvironment, VendorAuthenticationMethod } from "../../../src/lib/integrations/vendors/contracts/connector";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import { VendorConnectorRegistry } from "../../../src/lib/integrations/vendors/registry";
import { createVendorNamespaceKey } from "../../../src/lib/integrations/vendors/provenance/identity";
import { validateVendorPayload, type VendorValidationCode, type VendorValidationResult } from "../../../src/lib/integrations/vendors/validation/core";
import {
    createVendorConnectionDraft, createVendorConnectionConfigurationDecoder,
    validateVendorConnectionConfiguration as validate, transitionVendorConnection as transition,
    vendorConnectionLifecycleDecoder, vendorCredentialReferenceIdDecoder,
    VENDOR_CONNECTION_STATES, VENDOR_CONNECTION_ACTIONS,
    type VendorConnectionConfiguration, type VendorConnectionState, type VendorConnectionAction,
} from "../../../src/lib/integrations/vendors/connections/configuration";

const created = "2026-12-26T17:00:00Z";
const later = "2026-12-26T17:00:01Z";
const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a", connectionId: "connection-a", connectorId: "fixture-vendor",
    environment: "demonstration", catalogNamespace: "hardware",
});
function descriptor(environment: VendorEnvironment = "demonstration", authenticationMethod: VendorAuthenticationMethod = "none"): VendorConnectorDescriptor {
    return {
        connectorId: "fixture-vendor", displayName: "Fixture Vendor", contractVersion: "1.0.0",
        environment, authenticationMethod,
        capabilities: ["connection-health", "product-detail", "product-search", "catalog-pagination",
            "pricing", "account-pricing", "quantity-pricing", "availability", "warehouse-availability",
            "technical-documents", "technical-specifications", "lead-time"],
    };
}
const demo = descriptor();
function fixture(state: VendorConnectionState = "draft"): VendorConnectionConfiguration {
    return {
        schemaVersion: "1.0.0", scope, connectorContractVersion: "1.0.0",
        displayName: "Fixture connection", authenticationMethod: "none",
        enabledCapabilities: ["product-detail", "technical-documents", "pricing", "quantity-pricing"],
        lifecycle: { state, revision: 3, createdAt: created, updatedAt: created },
    };
}
function accepted<T>(result: VendorValidationResult<T>): T {
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) throw new Error("Expected accepted fixture");
    return result.data;
}
function rejected<T>(result: VendorValidationResult<T>, code: VendorValidationCode, path: string): void {
    assert.deepEqual(result, { ok: false, issue: { code, path } });
}
function draftInput() {
    return { displayName: "Fixture connection", enabledCapabilities: ["product-detail", "technical-documents"] };
}
function command(action: VendorConnectionAction, revision = 3, occurredAt = later) {
    return { action, expectedRevision: revision, occurredAt };
}
function live(environment: "sandbox" | "production" = "production", authenticationMethod: VendorAuthenticationMethod = "api-key") {
    const liveScope: VendorCatalogScope = { ...scope, environment };
    const liveDescriptor = descriptor(environment, authenticationMethod);
    const config: VendorConnectionConfiguration = {
        ...fixture(), scope: liveScope, authenticationMethod, endpointProfileId: "fixture-profile",
        ...(authenticationMethod === "none" ? {} : { credentialReferenceId: "credref-fixture-001" }),
    };
    return { liveScope, liveDescriptor, config };
}

test("C01: complete connection record accepted unchanged", () => {
    assert.deepEqual(accepted(validate(fixture(), scope, demo)), fixture());
});
test("C02: initial draft derives trusted scope, method and version", () => {
    const output = accepted(createVendorConnectionDraft(draftInput(), scope, demo, created));
    assert.deepEqual(output.scope, scope);
    assert.equal(output.authenticationMethod, "none");
    assert.equal(output.connectorContractVersion, demo.contractVersion);
    assert.deepEqual(output.lifecycle, { state: "draft", revision: 1, createdAt: created, updatedAt: created });
});
test("C03: draft may not self-assign active lifecycle", () => {
    rejected(createVendorConnectionDraft({ ...draftInput(), lifecycle: { state: "active" } }, scope, demo, created), "UNKNOWN_FIELD", "");
});
test("C04: draft may not self-assign scope", () => {
    rejected(createVendorConnectionDraft({ ...draftInput(), scope: { ...scope, workspaceId: "other" } }, scope, demo, created), "UNKNOWN_FIELD", "");
});
test("C05: draft may not self-assign authentication", () => {
    rejected(createVendorConnectionDraft({ ...draftInput(), authenticationMethod: "none" }, scope, demo, created), "UNKNOWN_FIELD", "");
});
test("C06: draft requires explicit valid creation timestamp", () => {
    rejected(createVendorConnectionDraft(draftInput(), scope, demo, "2026-12-26"), "INVALID_FORMAT", "/createdAt");
});
test("C07: config version mismatch rejected", () => {
    rejected(validate({ ...fixture(), schemaVersion: "2.0.0" }, scope, demo), "INVALID_VALUE", "/schemaVersion");
});
test("C08: connector contract version mismatch rejected", () => {
    rejected(validate({ ...fixture(), connectorContractVersion: "2.0.0" }, scope, demo), "INVALID_VALUE", "/connectorContractVersion");
});
for (const [key, value] of [
    ["workspaceId", "workspace-b"], ["connectionId", "connection-b"], ["connectorId", "other-vendor"],
    ["environment", "production"], ["catalogNamespace", "different"],
] as const) {
    test("Scope isolation: " + key, () => {
        rejected(validate({ ...fixture(), scope: { ...scope, [key]: value } }, scope, demo), "SCOPE_MISMATCH", "/scope");
    });
}
test("C14: descriptor must match trusted scope", () => {
    assert.throws(() => createVendorConnectionConfigurationDecoder(scope, descriptor("production")), /Trusted connector descriptor/);
});
test("C15: unsupported registered contract fails trusted configuration", () => {
    assert.throws(() => createVendorConnectionConfigurationDecoder(scope, { ...demo, contractVersion: "2.0.0" }), /Invalid trusted/);
});
test("C16: invalid descriptor dependencies fail trusted configuration", () => {
    assert.throws(() => createVendorConnectionConfigurationDecoder(scope, { ...demo, capabilities: ["technical-documents"] }), /Invalid trusted/);
});
test("C17: configuration method must match descriptor", () => {
    rejected(validate({ ...fixture(), authenticationMethod: "api-key" }, scope, demo), "CONFLICT", "/authenticationMethod");
});
test("C18: enabled capabilities must be declared by descriptor", () => {
    rejected(validate({ ...fixture(), enabledCapabilities: ["category-browse"] }, scope, demo), "CONFLICT", "/enabledCapabilities/0");
});
test("C19: duplicate enabled capability rejected", () => {
    rejected(validate({ ...fixture(), enabledCapabilities: ["pricing", "pricing"] }, scope, demo), "CONFLICT", "/enabledCapabilities/1");
});
test("C20: empty enabled capability set rejected", () => {
    rejected(validate({ ...fixture(), enabledCapabilities: [] }, scope, demo), "OUT_OF_RANGE", "/enabledCapabilities");
});
test("C21: unknown enabled capability rejected", () => {
    rejected(validate({ ...fixture(), enabledCapabilities: ["purchase"] }, scope, demo), "INVALID_VALUE", "/enabledCapabilities/0");
});
for (const capability of ["technical-documents", "technical-specifications", "quantity-pricing", "account-pricing", "warehouse-availability", "catalog-pagination", "lead-time"] as const) {
    test("Dependency: reject enabled " + capability + " alone", () => {
        rejected(validate({ ...fixture(), enabledCapabilities: [capability] }, scope, demo), "CONFLICT", "/enabledCapabilities");
    });
}
test("C29: lead time can accompany product detail", () => {
    accepted(validate({ ...fixture(), enabledCapabilities: ["product-detail", "lead-time"] }, scope, demo));
});
test("C30: pagination can accompany product search", () => {
    accepted(validate({ ...fixture(), enabledCapabilities: ["product-search", "catalog-pagination"] }, scope, demo));
});
test("C31: demonstration cannot take a network endpoint profile", () => {
    rejected(validate({ ...fixture(), endpointProfileId: "fixture-profile" }, scope, demo), "CONFLICT", "/endpointProfileId");
});
test("C32: demonstration descriptor must have no authentication", () => {
    assert.throws(() => createVendorConnectionConfigurationDecoder(scope, descriptor("demonstration", "api-key")), /Demonstration connections/);
});
test("C33: unauthenticated connection cannot carry a credential reference", () => {
    rejected(validate({ ...fixture(), credentialReferenceId: "credref-fixture-1" }, scope, demo), "CONFLICT", "/credentialReferenceId");
});
for (const candidate of ["secret-token", "https://example.com/key", "credref-/path", "credref-", "credref-abc.def", "credref-abc?token=x"]) {
    test("Credential reference: reject non-reference syntax " + candidate, () => {
        rejected(validateVendorPayload(candidate, vendorCredentialReferenceIdDecoder), "INVALID_FORMAT", "");
    });
}
test("C40: opaque credential reference accepted without lookup", () => {
    assert.equal(accepted(validateVendorPayload("credref-fixture-001", vendorCredentialReferenceIdDecoder)), "credref-fixture-001");
});
test("C41: endpoint profile must be opaque identifier, not URL", () => {
    const { config, liveScope, liveDescriptor } = live();
    rejected(validate({ ...config, endpointProfileId: "https://example.com/api" }, liveScope, liveDescriptor), "INVALID_FORMAT", "/endpointProfileId");
});
test("C42: authenticated draft may be incomplete without a credential or endpoint", () => {
    const { liveScope, liveDescriptor } = live();
    const result = accepted(createVendorConnectionDraft(draftInput(), liveScope, liveDescriptor, created));
    assert.equal(result.lifecycle.state, "draft");
    assert.equal(Object.hasOwn(result, "credentialReferenceId"), false);
    assert.equal(Object.hasOwn(result, "endpointProfileId"), false);
});
test("C43: active authenticated connection requires credential reference", () => {
    const { config, liveScope, liveDescriptor } = live();
    const { credentialReferenceId, ...without } = config;
    assert.ok(credentialReferenceId);
    rejected(validate({ ...without, lifecycle: { ...config.lifecycle, state: "active" } }, liveScope, liveDescriptor), "MISSING_FIELD", "/credentialReferenceId");
});
test("C44: active network connection requires endpoint profile", () => {
    const { config, liveScope, liveDescriptor } = live("sandbox");
    const { endpointProfileId, ...without } = config;
    assert.ok(endpointProfileId);
    rejected(validate({ ...without, lifecycle: { ...config.lifecycle, state: "active" } }, liveScope, liveDescriptor), "MISSING_FIELD", "/endpointProfileId");
});
test("C45: public production metadata allows auth none, but still requires endpoint profile", () => {
    const { config, liveScope, liveDescriptor } = live("production", "none");
    const active = accepted(transition(config, command("activate"), liveScope, liveDescriptor));
    assert.equal(active.lifecycle.state, "active");
    assert.equal(Object.hasOwn(active, "credentialReferenceId"), false);
});
test("C46: authenticated sandbox metadata structurally ready with opaque refs", () => {
    const { config, liveScope, liveDescriptor } = live("sandbox", "oauth2");
    const active = accepted(transition(config, command("activate"), liveScope, liveDescriptor));
    assert.equal(active.lifecycle.state, "active");
    assert.equal(active.credentialReferenceId, "credref-fixture-001");
});
test("C47: incomplete draft cannot activate", () => {
    const { liveScope, liveDescriptor } = live();
    const partial = accepted(createVendorConnectionDraft(draftInput(), liveScope, liveDescriptor, created));
    rejected(transition(partial, command("activate", 1), liveScope, liveDescriptor), "MISSING_FIELD", "/configuration/endpointProfileId");
});
test("C48: incomplete suspended connection cannot resume", () => {
    const { config, liveScope, liveDescriptor } = live();
    const { credentialReferenceId, ...without } = config;
    assert.ok(credentialReferenceId);
    rejected(transition({ ...without, lifecycle: { ...config.lifecycle, state: "suspended" } }, command("resume"), liveScope, liveDescriptor), "MISSING_FIELD", "/configuration/credentialReferenceId");
});
test("C49: raw credentials and authorization headers not part of configuration", () => {
    const result = validate({ ...fixture(), apiKey: "fixture-secret" }, scope, demo);
    rejected(result, "UNKNOWN_FIELD", "");
    assert.ok(!JSON.stringify(result).includes("fixture-secret"));
});
test("C50: explicit undefined is not absence", () => {
    rejected(validate({ ...fixture(), endpointProfileId: undefined }, scope, demo), "INVALID_PAYLOAD", "");
});
test("C51: lifecycle chronology enforced", () => {
    rejected(validateVendorPayload({ ...fixture().lifecycle, createdAt: later }, vendorConnectionLifecycleDecoder), "CONFLICT", "/updatedAt");
});
test("C52: lifecycle revision must be positive safe integer", () => {
    rejected(validateVendorPayload({ ...fixture().lifecycle, revision: 0 }, vendorConnectionLifecycleDecoder), "OUT_OF_RANGE", "/revision");
});
test("C53: unknown lifecycle state rejected", () => {
    rejected(validateVendorPayload({ ...fixture().lifecycle, state: "deleted" }, vendorConnectionLifecycleDecoder), "INVALID_VALUE", "/state");
});
const matrix: Record<VendorConnectionState, Partial<Record<VendorConnectionAction, VendorConnectionState>>> = {
    draft: { activate: "active", archive: "archived" },
    active: { suspend: "suspended", archive: "archived" },
    suspended: { resume: "active", archive: "archived" },
    archived: { restore: "draft" },
};
for (const state of VENDOR_CONNECTION_STATES) {
    for (const action of VENDOR_CONNECTION_ACTIONS) {
        test("Lifecycle: " + state + " + " + action, () => {
            const input = fixture(state);
            const result = transition(input, command(action), scope, demo);
            const expected = matrix[state][action];
            if (expected === undefined) {
                rejected(result, "CONFLICT", "/command/action");
            } else {
                const output = accepted(result);
                assert.deepEqual(output, { ...input, lifecycle: { ...input.lifecycle, state: expected, revision: 4, updatedAt: later } });
                assert.equal(createVendorNamespaceKey(output.scope), createVendorNamespaceKey(input.scope));
                assert.equal(Object.isFrozen(output.lifecycle), true);
                assert.equal(input.lifecycle.revision, 3);
            }
        });
    }
}
test("C74: stale revision rejected", () => {
    rejected(transition(fixture(), command("activate", 2), scope, demo), "CONFLICT", "/command/expectedRevision");
});
test("C75: timestamp regression rejected", () => {
    rejected(transition(fixture(), command("activate", 3, "2026-12-26T16:59:59Z"), scope, demo), "CONFLICT", "/command/occurredAt");
});
test("C76: equal instant with distinct revision permitted", () => {
    const result = accepted(transition(fixture(), command("activate", 3, "2026-12-26T19:00:00+02:00"), scope, demo));
    assert.equal(result.lifecycle.revision, 4);
});
test("C77: revision overflow rejected", () => {
    const input = { ...fixture(), lifecycle: { ...fixture().lifecycle, revision: Number.MAX_SAFE_INTEGER } };
    rejected(transition(input, command("activate", Number.MAX_SAFE_INTEGER), scope, demo), "OUT_OF_RANGE", "/configuration/lifecycle/revision");
});
test("C78: transition command cannot inject raw lifecycle fields", () => {
    rejected(transition(fixture(), { ...command("activate"), state: "archived" }, scope, demo), "UNKNOWN_FIELD", "/command");
});
test("C79: transition cannot be applied to another workspace configuration", () => {
    const input = { ...fixture(), scope: { ...scope, workspaceId: "other" } };
    rejected(transition(input, command("activate"), scope, demo), "SCOPE_MISMATCH", "/configuration/scope");
});
test("C80: frozen snapshot independent of original record", () => {
    const input = fixture();
    const before = JSON.stringify(input);
    const output = accepted(transition(input, command("activate"), scope, demo));
    for (const item of [output, output.lifecycle, output.scope, output.enabledCapabilities]) assert.ok(Object.isFrozen(item));
    assert.equal(JSON.stringify(input), before);
    assert.equal(Object.isFrozen(input), false);
});
test("C81: decoder captures trusted context independent of descriptor mutation", () => {
    const mutable = { ...demo, capabilities: [...demo.capabilities] };
    const expected = { ...scope };
    const decode = createVendorConnectionConfigurationDecoder(expected, mutable);
    mutable.capabilities.length = 0;
    expected.workspaceId = "other";
    assert.deepEqual(accepted(validateVendorPayload(fixture(), decode)), fixture());
});
test("C82: existing sealed registry descriptor works without invoking connector", () => {
    const registry = new VendorConnectorRegistry();
    let calls = 0;
    registry.register({ descriptor: { ...demo, capabilities: ["product-detail", "technical-documents"] },
        async getProduct(context) { calls++; return { ok: true, data: {}, requestId: context.requestId }; },
    });
    registry.seal();
    const selected = registry.getDescriptor({ connectorId: scope.connectorId, environment: scope.environment });
    const result = accepted(createVendorConnectionDraft(draftInput(), scope, selected, created));
    assert.equal(result.lifecycle.state, "draft");
    assert.equal(calls, 0);
});
test("C83: rejected accessor never invoked", () => {
    let invoked = false;
    const input = { ...fixture(), get credentialReferenceId() { invoked = true; return "credref-fixture-001"; } };
    rejected(validate(input, scope, demo), "INVALID_PAYLOAD", "");
    assert.equal(invoked, false);
});
test("C84: archive and restore retain identity and references but require activation", () => {
    const { config, liveScope, liveDescriptor } = live();
    const active = accepted(transition(config, command("activate"), liveScope, liveDescriptor));
    const archived = accepted(transition(active, command("archive", 4), liveScope, liveDescriptor));
    const restored = accepted(transition(archived, command("restore", 5), liveScope, liveDescriptor));
    assert.equal(restored.lifecycle.state, "draft");
    assert.equal(restored.lifecycle.revision, 6);
    assert.deepEqual(restored.scope, config.scope);
    assert.equal(restored.credentialReferenceId, config.credentialReferenceId);
    assert.equal(restored.endpointProfileId, config.endpointProfileId);
    assert.equal(accepted(transition(restored, command("activate", 6), liveScope, liveDescriptor)).lifecycle.state, "active");
});
