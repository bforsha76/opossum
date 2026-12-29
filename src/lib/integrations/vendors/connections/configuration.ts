import type {
    VendorAuthenticationMethod, VendorCapability, VendorConnectorDescriptor,
} from "../contracts/connector";
import type { VendorCatalogScope } from "../contracts/product";
import {
    VENDOR_AUTHENTICATION_METHODS, VENDOR_CAPABILITIES, VENDOR_ENVIRONMENTS,
    validateVendorDescriptor, VendorCapabilityError,
} from "../contracts/capabilities";
import { SUPPORTED_VENDOR_CONTRACT_VERSION } from "../registry";
import {
    optionalVendorField as optional, requiredVendorField as required,
    rejectVendorValue, validateVendorPayload, vendorArray, vendorEnum, vendorInteger,
    vendorLiteral, vendorObject, vendorPath, vendorText, vendorTimestamp,
    type VendorDecoder, type VendorValidationResult, type VendorValidationPath,
} from "../validation/core";
import { vendorCatalogScopeDecoder, createScopedVendorCatalogDecoder } from "../validation/product";
import { compareVendorTimestampInstants } from "../validation/pricing";

export const VENDOR_CONNECTION_CONFIGURATION_VERSION = "1.0.0" as const;
export const VENDOR_CONNECTION_STATES = Object.freeze(["draft", "active", "suspended", "archived"] as const);
export const VENDOR_CONNECTION_ACTIONS = Object.freeze(["activate", "suspend", "resume", "archive", "restore"] as const);
export type VendorConnectionState = typeof VENDOR_CONNECTION_STATES[number];
export type VendorConnectionAction = typeof VENDOR_CONNECTION_ACTIONS[number];

export interface VendorConnectionLifecycle {
    readonly state: VendorConnectionState;
    /** Optimistic concurrency revision; actual atomic enforcement is deferred. */
    readonly revision: number;
    readonly createdAt: string;
    readonly updatedAt: string;
}

/** Application-owned metadata only. No endpoint URLs, secrets, raw credentials,
 * network/operation authorization, authentication or persistence.
 * Scope is the immutable identity of a connection: changing its connector,
 * environment or catalog namespace requires a distinct trusted connection.
 */
export interface VendorConnectionConfiguration {
    readonly schemaVersion: typeof VENDOR_CONNECTION_CONFIGURATION_VERSION;
    readonly scope: VendorCatalogScope;
    readonly connectorContractVersion: string;
    readonly displayName: string;
    readonly authenticationMethod: VendorAuthenticationMethod;
    /** Opaque application policy identifier, not a URL or hostname. */
    readonly endpointProfileId?: string;
    /** Opaque application reference, not a credential or proof of existence. */
    readonly credentialReferenceId?: string;
    readonly enabledCapabilities: readonly VendorCapability[];
    readonly lifecycle: VendorConnectionLifecycle;
}
export interface VendorConnectionDraftInput {
    readonly displayName: string;
    readonly endpointProfileId?: string;
    readonly credentialReferenceId?: string;
    readonly enabledCapabilities: readonly VendorCapability[];
}
export interface VendorConnectionTransitionCommand {
    readonly action: VendorConnectionAction;
    readonly expectedRevision: number;
    /** Trusted application timestamp; the caller must authorize the action. */
    readonly occurredAt: string;
}

const label: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: 120 })(value, path);
    if (result.trim() !== result || /[\u0000-\u001f\u007f]/u.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
const profileId: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: 128 })(value, path);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
/** The prefix and syntax help avoid accidental use of URLs or secret values.
 * They cannot prove that a reference is genuine or contains no secret.
 */
export const vendorCredentialReferenceIdDecoder: VendorDecoder<string> = (value, path) => {
    const result = profileId(value, path);
    if (!/^credref-[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
const capabilities = vendorArray(vendorEnum(VENDOR_CAPABILITIES), VENDOR_CAPABILITIES.length, 1);
const authentication = vendorEnum(VENDOR_AUTHENTICATION_METHODS);
const version = vendorLiteral(SUPPORTED_VENDOR_CONTRACT_VERSION);
const lifecycleShape = vendorObject({
    state: required(vendorEnum(VENDOR_CONNECTION_STATES)),
    revision: required(vendorInteger(1)),
    createdAt: required(vendorTimestamp),
    updatedAt: required(vendorTimestamp),
});
export const vendorConnectionLifecycleDecoder: VendorDecoder<VendorConnectionLifecycle> = (value, path) => {
    const result = lifecycleShape(value, path);
    if (compareVendorTimestampInstants(result.createdAt, result.updatedAt) > 0) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "updatedAt"));
    }
    return result;
};

const draft: VendorDecoder<VendorConnectionDraftInput> = vendorObject({
    displayName: required(label),
    endpointProfileId: optional(profileId),
    credentialReferenceId: optional(vendorCredentialReferenceIdDecoder),
    enabledCapabilities: required(capabilities),
});
export const vendorConnectionTransitionCommandDecoder: VendorDecoder<VendorConnectionTransitionCommand> = vendorObject({
    action: required(vendorEnum(VENDOR_CONNECTION_ACTIONS)),
    expectedRevision: required(vendorInteger(1)),
    occurredAt: required(vendorTimestamp),
});

const descriptorShape = vendorObject({
    connectorId: required(vendorText({ maximumLength: 64 })),
    displayName: required(vendorText({ maximumLength: 120 })),
    contractVersion: required(version),
    environment: required(vendorEnum(VENDOR_ENVIRONMENTS)),
    authenticationMethod: required(authentication),
    capabilities: required(capabilities),
});
interface TrustedContext {
    readonly scope: VendorCatalogScope;
    readonly descriptor: VendorConnectorDescriptor;
}
function snapshotContext(expectedScope: VendorCatalogScope, descriptor: VendorConnectorDescriptor): TrustedContext {
    const scope = validateVendorPayload(expectedScope, vendorCatalogScopeDecoder);
    const validated = validateVendorPayload(descriptor, descriptorShape);
    if (!scope.ok || !validated.ok) throw new Error("Invalid trusted vendor connection context.");
    try {
        validateVendorDescriptor(validated.data);
    } catch (error) {
        if (!(error instanceof VendorCapabilityError)) throw error;
        throw new Error("Invalid trusted vendor connector descriptor.");
    }
    if (scope.data.connectorId !== validated.data.connectorId || scope.data.environment !== validated.data.environment) {
        throw new Error("Trusted connector descriptor does not match the connection scope.");
    }
    if (scope.data.environment === "demonstration" && validated.data.authenticationMethod !== "none") {
        throw new Error("Demonstration connections must use an offline unauthenticated descriptor.");
    }
    return Object.freeze({ scope: scope.data, descriptor: validated.data });
}
function checkCapabilitySubset(
    enabled: readonly VendorCapability[], descriptor: VendorConnectorDescriptor, path: VendorValidationPath,
): void {
    const allowed = new Set(descriptor.capabilities);
    const seen = new Set<VendorCapability>();
    for (const [index, capability] of enabled.entries()) {
        if (!allowed.has(capability) || seen.has(capability)) {
            return rejectVendorValue("CONFLICT", vendorPath(path, index));
        }
        seen.add(capability);
    }
    // Reuse the existing dependency rules, including compound dependencies.
    // No capability may be implicitly enabled just to satisfy a dependency.
    try {
        validateVendorDescriptor({ ...descriptor, capabilities: enabled });
    } catch (error) {
        if (!(error instanceof VendorCapabilityError)) throw error;
        return rejectVendorValue("CONFLICT", path);
    }
}
function checkConfiguration(
    result: VendorConnectionConfiguration, descriptor: VendorConnectorDescriptor, path: VendorValidationPath,
): void {
    if (result.authenticationMethod !== descriptor.authenticationMethod) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "authenticationMethod"));
    }
    checkCapabilitySubset(result.enabledCapabilities, descriptor, vendorPath(path, "enabledCapabilities"));
    if (result.scope.environment === "demonstration" && result.endpointProfileId !== undefined) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "endpointProfileId"));
    }
    if (result.authenticationMethod === "none" && result.credentialReferenceId !== undefined) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "credentialReferenceId"));
    }
    // Activation only establishes structural readiness, not entitlement,
    // endpoint approval, secret resolution, health or network authorization.
    if (result.lifecycle.state === "active") {
        if (result.scope.environment !== "demonstration" && result.endpointProfileId === undefined) {
            return rejectVendorValue("MISSING_FIELD", vendorPath(path, "endpointProfileId"));
        }
        if (result.authenticationMethod !== "none" && result.credentialReferenceId === undefined) {
            return rejectVendorValue("MISSING_FIELD", vendorPath(path, "credentialReferenceId"));
        }
    }
}
function fromContext(context: TrustedContext): VendorDecoder<VendorConnectionConfiguration> {
    const shape = vendorObject({
        schemaVersion: required(vendorLiteral(VENDOR_CONNECTION_CONFIGURATION_VERSION)),
        scope: required(createScopedVendorCatalogDecoder(context.scope)),
        connectorContractVersion: required(version),
        displayName: required(label),
        authenticationMethod: required(authentication),
        endpointProfileId: optional(profileId),
        credentialReferenceId: optional(vendorCredentialReferenceIdDecoder),
        enabledCapabilities: required(capabilities),
        lifecycle: required(vendorConnectionLifecycleDecoder),
    });
    return (value, path) => {
        const result = shape(value, path);
        checkConfiguration(result, context.descriptor, path);
        return result;
    };
}

/** The caller must select a trusted scope and registered descriptor; this
 * offline structural validation cannot establish that an input is a stored,
 * authentic connection or that the caller can use it.
 */
export function createVendorConnectionConfigurationDecoder(
    expectedScope: VendorCatalogScope, descriptor: VendorConnectorDescriptor,
): VendorDecoder<VendorConnectionConfiguration> {
    return fromContext(snapshotContext(expectedScope, descriptor));
}
export function validateVendorConnectionConfiguration(
    value: unknown, expectedScope: VendorCatalogScope, descriptor: VendorConnectorDescriptor,
): VendorValidationResult<VendorConnectionConfiguration> {
    return validateVendorPayload(value, createVendorConnectionConfigurationDecoder(expectedScope, descriptor));
}

/** Creates a draft from application-assigned identity and clock inputs.
 * The draft input cannot assign scope, authentication method, state or revision.
 * This function does not reserve an identifier or persist anything.
 */
export function createVendorConnectionDraft(
    value: unknown, expectedScope: VendorCatalogScope, descriptor: VendorConnectorDescriptor, createdAt: string,
): VendorValidationResult<VendorConnectionConfiguration> {
    const context = snapshotContext(expectedScope, descriptor);
    const config = fromContext(context);
    return validateVendorPayload(value, (input, path) => {
        const fields = draft(input, path);
        const time = vendorTimestamp(createdAt, vendorPath(path, "createdAt"));
        return config({
            schemaVersion: VENDOR_CONNECTION_CONFIGURATION_VERSION,
            scope: context.scope,
            connectorContractVersion: context.descriptor.contractVersion,
            authenticationMethod: context.descriptor.authenticationMethod,
            ...fields,
            lifecycle: { state: "draft", revision: 1, createdAt: time, updatedAt: time },
        }, path);
    });
}

const transitions: Readonly<Record<VendorConnectionState, Readonly<Partial<Record<VendorConnectionAction, VendorConnectionState>>>>> = Object.freeze({
    draft: Object.freeze({ activate: "active", archive: "archived" } as const),
    active: Object.freeze({ suspend: "suspended", archive: "archived" } as const),
    suspended: Object.freeze({ resume: "active", archive: "archived" } as const),
    archived: Object.freeze({ restore: "draft" } as const),
});

/** Returns only a proposed next record. No state change occurs here.
 * Caller must authenticate/authorize first, load the current scoped record,
 * verify actual credential & endpoint eligibility separately, and persist
 * using a transaction and compare-and-swap against the expected revision.
 * Archived identity/references are preserved; restore requires reactivation.
 * Revocation, rotation and permanent deletion remain separate future policies.
 */
export function transitionVendorConnection(
    value: unknown, command: unknown, expectedScope: VendorCatalogScope, descriptor: VendorConnectorDescriptor,
): VendorValidationResult<VendorConnectionConfiguration> {
    const config = createVendorConnectionConfigurationDecoder(expectedScope, descriptor);
    const envelope = vendorObject({ configuration: required(config), command: required(vendorConnectionTransitionCommandDecoder) });
    return validateVendorPayload({ configuration: value, command }, (input, path) => {
        const { configuration, command: change } = envelope(input, path);
        const lifecycle = configuration.lifecycle;
        if (change.expectedRevision !== lifecycle.revision) {
            return rejectVendorValue("CONFLICT", [...path, "command", "expectedRevision"]);
        }
        if (compareVendorTimestampInstants(change.occurredAt, lifecycle.updatedAt) < 0) {
            return rejectVendorValue("CONFLICT", [...path, "command", "occurredAt"]);
        }
        const next = transitions[lifecycle.state][change.action];
        if (next === undefined) return rejectVendorValue("CONFLICT", [...path, "command", "action"]);
        if (lifecycle.revision === Number.MAX_SAFE_INTEGER) {
            return rejectVendorValue("OUT_OF_RANGE", [...path, "configuration", "lifecycle", "revision"]);
        }
        return config({
            ...configuration,
            lifecycle: { ...lifecycle, state: next, revision: lifecycle.revision + 1, updatedAt: change.occurredAt },
        }, vendorPath(path, "configuration"));
    });
}
