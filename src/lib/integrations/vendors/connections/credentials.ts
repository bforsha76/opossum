import type { VendorAuthenticationMethod, VendorCapability, VendorConnectorDescriptor } from "../contracts/connector";
import type { VendorCatalogScope } from "../contracts/product";
import { VENDOR_CAPABILITIES } from "../contracts/capabilities";
import {
    optionalVendorField as optional, requiredVendorField as required,
    rejectVendorValue, validateVendorPayload, vendorEnum, vendorIdentifier, vendorInteger,
    vendorLiteral, vendorObject, vendorPath, vendorText, vendorTimestamp,
    type VendorDecoder, type VendorValidationResult,
} from "../validation/core";
import { createScopedVendorCatalogDecoder } from "../validation/product";
import { compareVendorTimestampInstants } from "../validation/pricing";
import {
    validateVendorConnectionConfiguration, vendorCredentialReferenceIdDecoder,
} from "./configuration";

export const VENDOR_CREDENTIAL_REFERENCE_VERSION = "1.0.0" as const;
export const VENDOR_CREDENTIAL_RESOLUTION_VERSION = "1.0.0" as const;
export const VENDOR_CREDENTIAL_REFERENCE_STATES = Object.freeze(["active", "disabled", "revoked"] as const);
export type VendorCredentialReferenceState = typeof VENDOR_CREDENTIAL_REFERENCE_STATES[number];
export type VendorCredentialAuthenticationMethod = Exclude<VendorAuthenticationMethod, "none">;

/** Metadata maintained by a trusted application repository. No secret values,
 * secret-provider paths, endpoint URLs, tokens, HTTP headers or certificates.
 * Binding to the exact active connection revision intentionally requires
 * reassessment when a connection is activated, restored or reconfigured.
 */
export interface VendorCredentialReferenceMetadata {
    readonly schemaVersion: typeof VENDOR_CREDENTIAL_REFERENCE_VERSION;
    readonly referenceId: string;
    readonly scope: VendorCatalogScope;
    readonly authenticationMethod: VendorCredentialAuthenticationMethod;
    readonly endpointProfileId: string;
    readonly boundConnectionRevision: number;
    readonly referenceRevision: number;
    readonly state: VendorCredentialReferenceState;
    readonly validFrom: string;
    readonly expiresAt?: string;
}
const method = vendorEnum(["api-key", "bearer-token", "oauth2", "basic", "mutual-tls", "custom"] as const);
const profileId: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: 128 })(value, path);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(result)) return rejectVendorValue("INVALID_FORMAT", path);
    return result;
};
const requestId: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: 512 })(value, path);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(result)) return rejectVendorValue("INVALID_FORMAT", path);
    return result;
};

export function createVendorCredentialReferenceDecoder(expectedScope: VendorCatalogScope): VendorDecoder<VendorCredentialReferenceMetadata> {
    const shape = vendorObject({
        schemaVersion: required(vendorLiteral(VENDOR_CREDENTIAL_REFERENCE_VERSION)),
        referenceId: required(vendorCredentialReferenceIdDecoder),
        scope: required(createScopedVendorCatalogDecoder(expectedScope)),
        authenticationMethod: required(method),
        endpointProfileId: required(profileId),
        boundConnectionRevision: required(vendorInteger(1)),
        referenceRevision: required(vendorInteger(1)),
        state: required(vendorEnum(VENDOR_CREDENTIAL_REFERENCE_STATES)),
        validFrom: required(vendorTimestamp),
        expiresAt: optional(vendorTimestamp),
    });
    return (value, path) => {
        const result = shape(value, path);
        if (result.scope.environment === "demonstration") {
            return rejectVendorValue("CONFLICT", vendorPath(path, "scope"));
        }
        if (result.expiresAt !== undefined && compareVendorTimestampInstants(result.validFrom, result.expiresAt) >= 0) {
            return rejectVendorValue("CONFLICT", vendorPath(path, "expiresAt"));
        }
        return result;
    };
}
/** Structural validation only; does not establish existence or authorization. */
export function validateVendorCredentialReference(
    value: unknown, expectedScope: VendorCatalogScope,
): VendorValidationResult<VendorCredentialReferenceMetadata> {
    return validateVendorPayload(value, createVendorCredentialReferenceDecoder(expectedScope));
}

export interface VendorCredentialResolutionRequest {
    /** All fields must be derived from trusted server execution context. */
    readonly principalId: string;
    readonly requestId: string;
    readonly capability: VendorCapability;
    readonly expectedConnectionRevision: number;
    readonly evaluatedAt: string;
    /** Optional when a preceding trusted read supplied an exact reference revision. */
    readonly expectedReferenceRevision?: number;
}
const request: VendorDecoder<VendorCredentialResolutionRequest> = vendorObject({
    principalId: required(vendorIdentifier),
    requestId: required(requestId),
    capability: required(vendorEnum(VENDOR_CAPABILITIES)),
    expectedConnectionRevision: required(vendorInteger(1)),
    evaluatedAt: required(vendorTimestamp),
    expectedReferenceRevision: optional(vendorInteger(1)),
});
export interface VendorCredentialAuthorizationRequest {
    readonly scope: VendorCatalogScope;
    readonly principalId: string;
    readonly requestId: string;
    readonly capability: VendorCapability;
    readonly connectionRevision: number;
    readonly authenticationMethod: VendorAuthenticationMethod;
    readonly endpointProfileId?: string;
}
/** Exact scoped metadata lookup, not a lookup by a credential ID alone. */
export interface VendorCredentialMetadataLookup {
    readonly scope: VendorCatalogScope;
    readonly referenceId: string;
    readonly authenticationMethod: VendorCredentialAuthenticationMethod;
    readonly endpointProfileId: string;
    readonly boundConnectionRevision: number;
}
export interface VendorCredentialResolutionDependencies {
    /** Trusted authorization service, not a caller-supplied boolean or client callback.
     * Must perform current principal, workspace, connection and capability authorization.
     * Only literal true permits lookup; errors and all other values deny.
     */
    readonly authorize: (request: VendorCredentialAuthorizationRequest) => boolean | Promise<boolean>;
    /** Trusted reference metadata repository. Must not return secret material.
     * Return null for no scoped record. No provider is implemented in VC.4E.3.
     */
    readonly lookupMetadata: (query: VendorCredentialMetadataLookup) => unknown | Promise<unknown>;
}
type ResolutionBase = Readonly<{
    schemaVersion: typeof VENDOR_CREDENTIAL_RESOLUTION_VERSION;
    scope: VendorCatalogScope;
    principalId: string;
    requestId: string;
    capability: VendorCapability;
    connectionRevision: number;
    evaluatedAt: string;
}>;
export type VendorCredentialResolution =
    | (ResolutionBase & Readonly<{ kind: "no-credential-required"; authenticationMethod: "none"; endpointProfileId?: string }>)
    | (ResolutionBase & Readonly<{
        kind: "credential-reference"; authenticationMethod: VendorCredentialAuthenticationMethod;
        endpointProfileId: string; referenceId: string; referenceRevision: number;
        validFrom: string; expiresAt?: string;
    }>);
export type VendorCredentialResolutionFailure =
    | "INVALID_CONTEXT" | "INVALID_CONFIGURATION" | "CONNECTION_NOT_ACTIVE"
    | "STALE_CONNECTION_REVISION" | "CAPABILITY_NOT_ENABLED"
    | "ACCESS_DENIED" | "AUTHORIZATION_FAILED" | "REFERENCE_NOT_FOUND"
    | "LOOKUP_FAILED" | "INVALID_REFERENCE" | "REFERENCE_BINDING_MISMATCH"
    | "STALE_REFERENCE_REVISION" | "REFERENCE_NOT_ACTIVE" | "REFERENCE_NOT_YET_VALID" | "REFERENCE_EXPIRED";
export type VendorCredentialResolutionResult =
    | Readonly<{ ok: true; data: VendorCredentialResolution }>
    | Readonly<{ ok: false; code: VendorCredentialResolutionFailure }>;

function failure(code: VendorCredentialResolutionFailure): VendorCredentialResolutionResult {
    return Object.freeze({ ok: false, code });
}
function success(data: VendorCredentialResolution): VendorCredentialResolutionResult {
    return Object.freeze({ ok: true, data: Object.freeze(data) });
}

/** Offline resolution orchestration for trusted server-side callers.
 * This is not a bearer grant, credential retrieval, authentication mechanism
 * or proof that a reference exists at a real vault. The caller must obtain
 * the current connection from authorized storage, not accept it from a client.
 * Authorization and metadata lookup dependencies must be application-owned.
 * No secrets are accepted or emitted. No network, database or vault adapter
 * is provided here. Revocation/rotation races must be rechecked atomically
 * before future secret access/execution; never cache this as authorization.
 */
export function createVendorCredentialResolver(dependencies: VendorCredentialResolutionDependencies):
    (configuration: unknown, expectedScope: VendorCatalogScope, descriptor: VendorConnectorDescriptor,
     executionContext: VendorCredentialResolutionRequest) => Promise<VendorCredentialResolutionResult> {
    if (typeof dependencies?.authorize !== "function" || typeof dependencies?.lookupMetadata !== "function") {
        throw new Error("Invalid trusted vendor credential resolution dependencies.");
    }
    const authorize = dependencies.authorize.bind(dependencies);
    const lookup = dependencies.lookupMetadata.bind(dependencies);
    return async (configuration, expectedScope, descriptor, executionContext) => {
        // Every value used after awaiting callbacks is a frozen local snapshot.
        let validatedRequest: VendorValidationResult<VendorCredentialResolutionRequest>;
        try {
            validatedRequest = validateVendorPayload(executionContext, request);
        } catch {
            return failure("INVALID_CONTEXT");
        }
        if (!validatedRequest.ok) return failure("INVALID_CONTEXT");
        const r = validatedRequest.data;
        let validatedConfiguration: ReturnType<typeof validateVendorConnectionConfiguration>;
        try {
            validatedConfiguration = validateVendorConnectionConfiguration(configuration, expectedScope, descriptor);
        } catch {
            return failure("INVALID_CONTEXT");
        }
        if (!validatedConfiguration.ok) return failure("INVALID_CONFIGURATION");
        const c = validatedConfiguration.data;
        if (c.lifecycle.state !== "active") return failure("CONNECTION_NOT_ACTIVE");
        if (c.lifecycle.revision !== r.expectedConnectionRevision) return failure("STALE_CONNECTION_REVISION");
        if (!c.enabledCapabilities.includes(r.capability)) return failure("CAPABILITY_NOT_ENABLED");
        if (compareVendorTimestampInstants(r.evaluatedAt, c.lifecycle.updatedAt) < 0) return failure("INVALID_CONTEXT");
        if (c.authenticationMethod === "none" && r.expectedReferenceRevision !== undefined) return failure("INVALID_CONTEXT");
        const authorizationRequest: VendorCredentialAuthorizationRequest = Object.freeze({
            scope: c.scope, principalId: r.principalId, requestId: r.requestId, capability: r.capability,
            connectionRevision: c.lifecycle.revision, authenticationMethod: c.authenticationMethod,
            ...(c.endpointProfileId === undefined ? {} : { endpointProfileId: c.endpointProfileId }),
        });
        try {
            if (await authorize(authorizationRequest) !== true) return failure("ACCESS_DENIED");
        } catch {
            return failure("AUTHORIZATION_FAILED");
        }
        const base: ResolutionBase = Object.freeze({
            schemaVersion: VENDOR_CREDENTIAL_RESOLUTION_VERSION, scope: c.scope, principalId: r.principalId,
            requestId: r.requestId, capability: r.capability, connectionRevision: c.lifecycle.revision, evaluatedAt: r.evaluatedAt,
        });
        if (c.authenticationMethod === "none") {
            return success({
                ...base, kind: "no-credential-required", authenticationMethod: "none",
                ...(c.endpointProfileId === undefined ? {} : { endpointProfileId: c.endpointProfileId }),
            });
        }
        if (c.credentialReferenceId === undefined || c.endpointProfileId === undefined) return failure("INVALID_CONFIGURATION");
        const query: VendorCredentialMetadataLookup = Object.freeze({
            scope: c.scope, referenceId: c.credentialReferenceId, authenticationMethod: c.authenticationMethod,
            endpointProfileId: c.endpointProfileId, boundConnectionRevision: c.lifecycle.revision,
        });
        let value: unknown;
        try {
            value = await lookup(query);
        } catch {
            return failure("LOOKUP_FAILED");
        }
        if (value === null) return failure("REFERENCE_NOT_FOUND");
        let validated: VendorValidationResult<VendorCredentialReferenceMetadata>;
        try {
            validated = validateVendorCredentialReference(value, c.scope);
        } catch {
            return failure("INVALID_REFERENCE");
        }
        if (!validated.ok) return failure("INVALID_REFERENCE");
        const reference = validated.data;
        if (reference.referenceId !== query.referenceId || reference.authenticationMethod !== query.authenticationMethod ||
            reference.endpointProfileId !== query.endpointProfileId || reference.boundConnectionRevision !== query.boundConnectionRevision) {
            return failure("REFERENCE_BINDING_MISMATCH");
        }
        if (r.expectedReferenceRevision !== undefined && reference.referenceRevision !== r.expectedReferenceRevision) {
            return failure("STALE_REFERENCE_REVISION");
        }
        if (reference.state !== "active") return failure("REFERENCE_NOT_ACTIVE");
        if (compareVendorTimestampInstants(r.evaluatedAt, reference.validFrom) < 0) return failure("REFERENCE_NOT_YET_VALID");
        if (reference.expiresAt !== undefined && compareVendorTimestampInstants(r.evaluatedAt, reference.expiresAt) >= 0) {
            return failure("REFERENCE_EXPIRED");
        }
        return success({
            ...base, kind: "credential-reference", authenticationMethod: reference.authenticationMethod,
            endpointProfileId: reference.endpointProfileId, referenceId: reference.referenceId,
            referenceRevision: reference.referenceRevision, validFrom: reference.validFrom,
            ...(reference.expiresAt === undefined ? {} : { expiresAt: reference.expiresAt }),
        });
    };
}
