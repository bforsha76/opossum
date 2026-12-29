import type { VendorCapability, VendorConnectorDescriptor, VendorConnectorErrorCode } from "../contracts/connector";
import type { CanonicalVendorProductIdentity, VendorCatalogScope } from "../contracts/product";
import type { VendorObservationKind } from "../contracts/provenance";
import { validateVendorConnectionConfiguration, type VendorConnectionConfiguration } from "../connections/configuration";
import { createVendorCredentialResolver, type VendorCredentialResolutionDependencies, type VendorCredentialResolution } from "../connections/credentials";
import { createVendorAdapterMapper, VENDOR_ADAPTER_OPERATIONS, type VendorAdapter, type VendorAdapterOperation, type VendorAdapterOutput } from "../adapters/mapping";
import { createVendorProductIdentityDecoder, vendorCatalogScopeDecoder } from "../validation/product";
import { createVendorCurrencyDecoder, compareVendorTimestampInstants, type VendorPricingValidationPolicy } from "../validation/pricing";
import { createVendorProductKey } from "../provenance/identity";
import { createVendorCanonicalFingerprint, serializeVendorCanonicalContent, VendorFingerprintError, VENDOR_SERIALIZATION_LIMITS } from "../provenance/fingerprint";
import { vendorObject, vendorArray, vendorEnum, vendorInteger, vendorLiteral, vendorBoolean, vendorIdentifier, vendorText, vendorTimestamp, requiredVendorField as required, optionalVendorField as optional, rejectVendorValue, validateVendorPayload, type VendorDecoder } from "../validation/core";

export const VENDOR_EXECUTION_VERSION = "1.0.0" as const;
export interface VendorExecutionPolicy {
    readonly totalTimeoutMs: number;
    readonly attemptTimeoutMs: number;
    readonly maxAttempts: number;
    readonly initialBackoffMs: number;
    readonly maxBackoffMs: number;
    readonly maxResponseBytes: number;
}
export const DEFAULT_VENDOR_EXECUTION_POLICY: VendorExecutionPolicy = Object.freeze({
    totalTimeoutMs: 30000, attemptTimeoutMs: 10000, maxAttempts: 3,
    initialBackoffMs: 250, maxBackoffMs: 5000, maxResponseBytes: 1024 * 1024,
});
const policyDecoder: VendorDecoder<VendorExecutionPolicy> = vendorObject({
    totalTimeoutMs: required(vendorInteger(1, 120000)), attemptTimeoutMs: required(vendorInteger(1, 60000)),
    maxAttempts: required(vendorInteger(1, 5)), initialBackoffMs: required(vendorInteger(1, 30000)),
    maxBackoffMs: required(vendorInteger(1, 30000)), maxResponseBytes: required(vendorInteger(1, VENDOR_SERIALIZATION_LIMITS.maximumBytes)),
});
const operationDecoder = vendorEnum(VENDOR_ADAPTER_OPERATIONS);
const kindDecoder = vendorEnum(["product", "pricing", "availability", "specifications", "documentation"] as const);
const token: VendorDecoder<string> = (value, path) => {
    const t = vendorText({ maximumLength: 512 })(value, path);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(t)) return rejectVendorValue("INVALID_FORMAT", path);
    return t;
};
const profileId: VendorDecoder<string> = (value, path) => {
    const t = vendorText({ maximumLength: 128 })(value, path);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(t)) return rejectVendorValue("INVALID_FORMAT", path);
    return t;
};
/** Exact application-owned HTTPS origin, not a caller-supplied URL or DNS proof.
 * The production transport must additionally enforce resolved-IP egress rules,
 * TLS verification, pin the destination per connection, refuse redirects, and
 * bound actual streamed/decompressed bytes before JSON parsing.
 */
const httpsOrigin: VendorDecoder<string> = (value, path) => {
    const t = vendorText({ maximumLength: 253 })(value, path);
    if (!/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(t) ||
        /\.(?:local|localhost|internal|lan|home|onion)$/u.test(t) || /(?:^|\.)localhost\./u.test(t.slice(8))) return rejectVendorValue("INVALID_FORMAT", path);
    try {
        const u = new URL(t);
        if (u.origin !== t || u.hostname.length > 253 || u.username || u.password || u.port) return rejectVendorValue("INVALID_FORMAT", path);
    } catch { return rejectVendorValue("INVALID_FORMAT", path); }
    return t;
};
export interface VendorEndpointProfile {
    readonly schemaVersion: "1.0.0";
    readonly profileId: string;
    readonly connectorId: string;
    readonly environment: "sandbox" | "production";
    readonly origin: string;
    readonly operations: readonly VendorAdapterOperation[];
    readonly redirectPolicy: "deny";
    readonly tlsPolicy: "required";
}
const endpointDecoder: VendorDecoder<VendorEndpointProfile> = vendorObject({
    schemaVersion: required(vendorLiteral("1.0.0")), profileId: required(profileId), connectorId: required(token),
    environment: required(vendorEnum(["sandbox", "production"] as const)), origin: required(httpsOrigin),
    operations: required(vendorArray(operationDecoder, 6, 1)),
    redirectPolicy: required(vendorLiteral("deny")), tlsPolicy: required(vendorLiteral("required")),
});
export function validateVendorEndpointProfile(value: unknown) {
    return validateVendorPayload(value, (input, path) => {
        const p = endpointDecoder(input, path);
        if (new Set(p.operations).size !== p.operations.length) return rejectVendorValue("CONFLICT", path);
        return p;
    });
}
/** Derived on the server; never use direct client objects as authorization context. */
export interface VendorExecutionRequest {
    readonly principalId: string;
    readonly scope: VendorCatalogScope;
    readonly requestId: string;
    readonly retrievalEventId: string;
    readonly expectedConnectionRevision: number;
    readonly expectedReferenceRevision?: number;
    readonly operation: VendorAdapterOperation;
    readonly expectedKinds: readonly VendorObservationKind[];
    readonly product?: CanonicalVendorProductIdentity;
    readonly query?: string;
    readonly categoryId?: string;
    readonly cursor?: string;
    readonly pageLimit?: number;
    readonly quantity?: number;
    readonly warehouseId?: string;
}
const kindCapability: Readonly<Record<VendorObservationKind, VendorCapability>> = Object.freeze({
    product: "product-detail", pricing: "pricing", availability: "availability",
    specifications: "technical-specifications", documentation: "technical-documents",
});
function decodeRequest(value: unknown) {
    return validateVendorPayload(value, (input, path) => {
        const first = vendorObject({
            principalId: required(vendorIdentifier), scope: required(vendorCatalogScopeDecoder), requestId: required(token),
            retrievalEventId: required(token), expectedConnectionRevision: required(vendorInteger(1)), expectedReferenceRevision: optional(vendorInteger(1)),
            operation: required(operationDecoder), expectedKinds: required(vendorArray(kindDecoder, 5)),
            product: optional((v) => {
                // Validate once the surrounding scope is available below.
                return v as CanonicalVendorProductIdentity;
            }),
            query: optional(vendorIdentifier), categoryId: optional(vendorIdentifier), cursor: optional(vendorText({ maximumLength: 4096 })),
            pageLimit: optional(vendorInteger(1, 1000)), quantity: optional(vendorInteger(1)), warehouseId: optional(vendorIdentifier),
        })(input, path);
        const r = first;
        const page = r.operation === "product-search" || r.operation === "category-browse";
        const specific = r.operation === "product-detail" || r.operation === "pricing" || r.operation === "availability";
        const wanted = new Set(r.expectedKinds);
        if (page !== (r.pageLimit !== undefined) || specific !== (r.product !== undefined) ||
            (!page && (r.categoryId !== undefined || r.cursor !== undefined)) ||
            (r.operation !== "product-search" && r.query !== undefined) ||
            (r.operation !== "pricing" && r.operation !== "availability" && r.quantity !== undefined) ||
            (r.operation !== "availability" && r.warehouseId !== undefined) ||
            wanted.size !== r.expectedKinds.length ||
            (r.operation === "product-search" && (wanted.size !== 1 || !wanted.has("product"))) ||
            (r.operation === "pricing" && (wanted.size !== 1 || !wanted.has("pricing"))) ||
            (r.operation === "availability" && (wanted.size !== 1 || !wanted.has("availability"))) ||
            (r.operation === "product-detail" && wanted.size === 0) ||
            (!specific && r.operation !== "product-search" && wanted.size !== 0)) return rejectVendorValue("CONFLICT", path);
        const product = r.product === undefined ? undefined : createVendorProductIdentityDecoder(r.scope)(r.product, [...path, "product"]);
        return Object.freeze({ ...r, ...(product === undefined ? {} : { product }) }) satisfies VendorExecutionRequest;
    });
}
/** No secret or actual network client is supplied. This phase accepts only an
 * application-owned offline fixture transport. It is NOT a code sandbox.
 * Future live transport must enforce endpoint/credential authorization atomically.
 */
export interface VendorExecutionDispatch {
    readonly request: VendorExecutionRequest;
    readonly authorization: VendorCredentialResolution;
    readonly authorizedCapabilities: readonly VendorCapability[];
    readonly endpoint?: VendorEndpointProfile;
    readonly attempt: number;
    readonly maxResponseBytes: number;
    readonly signal: AbortSignal;
}
export interface VendorExecutionDependencies extends VendorCredentialResolutionDependencies {
    readonly mode: "offline-fixture";
    readonly loadConfiguration: (scope: VendorCatalogScope) => unknown | Promise<unknown>;
    readonly dispatch: (context: VendorExecutionDispatch) => unknown | Promise<unknown>;
    readonly now?: () => string;
}
type FailureCode = VendorConnectorErrorCode | "INVALID_CONTEXT" | "INVALID_CONFIGURATION" | "STALE_CONNECTION" |
    "AUTHORIZATION_DENIED" | "ENDPOINT_DENIED" | "CAPABILITY_DENIED" | "CREDENTIAL_CHANGED" | "RESPONSE_TOO_LARGE" |
    "REQUEST_MISMATCH" | "MAPPING_REJECTED" | "RETRY_BUDGET_EXHAUSTED" | "EXECUTION_FAILED";
export type VendorExecutionResult =
    | Readonly<{ ok: true; data: VendorAdapterOutput; attempts: number }>
    | Readonly<{ ok: false; code: FailureCode; attempts: number }>;
const errorCodes = ["UNSUPPORTED_CAPABILITY", "INVALID_REQUEST", "AUTHENTICATION_REQUIRED", "AUTHENTICATION_FAILED", "ACCESS_DENIED", "NOT_FOUND", "RATE_LIMITED", "TIMEOUT", "NETWORK_ERROR", "INVALID_RESPONSE", "SERVICE_UNAVAILABLE", "CONFIGURATION_ERROR", "REQUEST_CANCELLED", "UNKNOWN_ERROR"] as const;
const remoteError = vendorObject({
    code: required(vendorEnum(errorCodes)), message: required(vendorText({ maximumLength: 4096, allowEmpty: true })),
    retryable: required(vendorBoolean), retryAfterSeconds: optional(vendorInteger()), requestId: required(token),
});
const bool = <T extends boolean>(expected: T): VendorDecoder<T> => (v, path) => {
    if (v !== expected) return rejectVendorValue("INVALID_VALUE", path);
    return expected;
};
const responseSuccess = vendorObject({ ok: required(bool(true)), requestId: required(token), data: required((v) => v) });
const responseError = vendorObject({ ok: required(bool(false)), error: required(remoteError) });
const envelope: VendorDecoder<ReturnType<typeof responseSuccess> | ReturnType<typeof responseError>> = (v, path) => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return rejectVendorValue("INVALID_TYPE", path);
    const tag = Object.getOwnPropertyDescriptor(v, "ok");
    if (!tag || !("value" in tag)) return rejectVendorValue("INVALID_TYPE", path);
    return vendorBoolean(tag.value, [...path, "ok"]) ? responseSuccess(v, path) : responseError(v, path);
};
const retryableCodes = new Set<VendorConnectorErrorCode>(["RATE_LIMITED", "TIMEOUT", "NETWORK_ERROR", "SERVICE_UNAVAILABLE"]);
function neededCapabilities(r: VendorExecutionRequest, c: VendorConnectionConfiguration): VendorCapability[] {
    const needed = new Set<VendorCapability>([r.operation]);
    for (const kind of r.expectedKinds) if (!(kind === "product" && r.operation === "product-search")) needed.add(kindCapability[kind]);
    if (r.cursor !== undefined) needed.add("catalog-pagination");
    if (r.warehouseId !== undefined) needed.add("warehouse-availability");
    if (r.quantity !== undefined && r.operation === "pricing") needed.add("quantity-pricing");
    for (const [primary, auxiliary] of [
        ["pricing", "account-pricing"], ["pricing", "quantity-pricing"], ["availability", "warehouse-availability"],
        ["availability", "lead-time"], ["product-search", "catalog-pagination"], ["category-browse", "catalog-pagination"],
    ] as const) if (needed.has(primary) && c.enabledCapabilities.includes(auxiliary)) needed.add(auxiliary);
    return [...needed];
}
function permittedOutput(data: VendorAdapterOutput, allowed: readonly VendorCapability[]): boolean {
    if (data.kind === "category-page" || data.kind === "product-page") {
        if ((data.kind === "category-page" ? data.data.nextCursor : data.nextCursor) !== undefined && !allowed.includes("catalog-pagination")) return false;
    }
    if (data.kind !== "observations") return true;
    for (const item of data.items) {
        if (item.kind === "pricing") {
            for (const offer of item.observation.data.offers) {
                if ((offer.audience.visibility !== "public" || offer.priceType === "account" || offer.priceType === "contract") && !allowed.includes("account-pricing")) return false;
                if ((offer.priceType === "quantity-tier" || (offer.quantityTiers?.length ?? 0) > 0) && !allowed.includes("quantity-pricing")) return false;
            }
        }
        if (item.kind === "availability") {
            const d = item.observation.data;
            if ((d.coverage === "warehouse-only" || d.coverage === "aggregate-and-warehouse" || d.records.some(x => x.scope.kind === "warehouse")) && !allowed.includes("warehouse-availability")) return false;
            if (d.records.some(x => x.leadTimes.length || x.scheduleWindows.length || x.backorder?.expectedFulfillment !== undefined || x.incomingStock?.some(stock => stock.expectedArrival !== undefined)) && !allowed.includes("lead-time")) return false;
        }
    }
    return true;
}
class ExecutionStop extends Error {
    constructor(readonly code: FailureCode) { super(code); }
}
function check(signal: AbortSignal) {
    if (signal.aborted) throw new ExecutionStop("REQUEST_CANCELLED");
}
/** Race only the wait, not the external work. Late completions are observed
 * and ignored; an uncooperative transport cannot be forcibly stopped. */
function abortable<T>(signal: AbortSignal, action: () => T | Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        if (signal.aborted) { reject(new ExecutionStop("REQUEST_CANCELLED")); return; }
        const cancel = () => reject(new ExecutionStop("REQUEST_CANCELLED"));
        signal.addEventListener("abort", cancel, { once: true });
        Promise.resolve().then(() => { check(signal); return action(); }).then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
    });
}
async function pause(ms: number, signal: AbortSignal) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { await abortable(signal, () => new Promise<void>(resolve => { timer = setTimeout(resolve, ms); })); }
    finally { if (timer !== undefined) clearTimeout(timer); }
}
/** Offline request orchestration. Factory inputs and callbacks belong to the
 * trusted application. No live transport, secret retrieval, persistence,
 * global rate limiter, or atomic revocation transaction is supplied.
 */
export function createVendorExecutor(options: {
    readonly connector: VendorConnectorDescriptor;
    readonly adapter: VendorAdapter;
    readonly dependencies: VendorExecutionDependencies;
    readonly endpointProfiles: readonly VendorEndpointProfile[];
    readonly pricingPolicy: VendorPricingValidationPolicy;
    readonly policy?: VendorExecutionPolicy;
}): (request: VendorExecutionRequest, signal?: AbortSignal) => Promise<VendorExecutionResult> {
    const policyResult = validateVendorPayload(options.policy ?? DEFAULT_VENDOR_EXECUTION_POLICY, policyDecoder);
    if (!policyResult.ok || policyResult.data.attemptTimeoutMs > policyResult.data.totalTimeoutMs ||
        policyResult.data.initialBackoffMs > policyResult.data.maxBackoffMs) throw new Error("Invalid vendor execution policy.");
    const policy = policyResult.data;
    const deps = options.dependencies;
    if (deps.mode !== "offline-fixture" || typeof deps.loadConfiguration !== "function" || typeof deps.dispatch !== "function") throw new Error("Offline fixture dependencies required.");
    const load = deps.loadConfiguration.bind(deps);
    const dispatch = deps.dispatch.bind(deps);
    const now = deps.now?.bind(deps) ?? (() => new Date().toISOString());
    const authorize = deps.authorize.bind(deps);
    const lookupMetadata = deps.lookupMetadata.bind(deps);
    const connector = Object.freeze({ ...options.connector, capabilities: Object.freeze([...options.connector.capabilities]) });
    const map = createVendorAdapterMapper(options.adapter);
    if (options.adapter.descriptor.connectorId !== connector.connectorId || options.adapter.descriptor.environment !== connector.environment) throw new Error("Adapter and connector mismatch.");
    const pricingResult = validateVendorPayload(options.pricingPolicy, vendorObject({ approvedCurrencyCodes: required(vendorArray(vendorText({ maximumLength: 3 }), 256)) }));
    if (!pricingResult.ok) throw new Error("Invalid pricing policy.");
    createVendorCurrencyDecoder(pricingResult.data);
    const profiles = new Map<string, VendorEndpointProfile>();
    for (const value of options.endpointProfiles) {
        const validated = validateVendorEndpointProfile(value);
        if (!validated.ok || profiles.has(validated.data.profileId)) throw new Error("Invalid or duplicate endpoint profile.");
        profiles.set(validated.data.profileId, validated.data);
    }
    return async (input, callerSignal) => {
        let attempts = 0;
        const fail = (code: FailureCode): VendorExecutionResult => Object.freeze({ ok: false, code, attempts });
        if (callerSignal?.aborted) return fail("REQUEST_CANCELLED");
        let validated: ReturnType<typeof decodeRequest>;
        try { validated = decodeRequest(input); } catch { return fail("INVALID_CONTEXT"); }
        if (!validated.ok) return fail("INVALID_CONTEXT");
        const r = validated.data;
        if (r.scope.connectorId !== connector.connectorId || r.scope.environment !== connector.environment) return fail("INVALID_CONTEXT");
        const controller = new AbortController();
        const signal = controller.signal;
        const resolveCredential = createVendorCredentialResolver({
            authorize: request => { check(signal); return authorize(request); },
            lookupMetadata: query => { check(signal); return lookupMetadata(query); },
        });
        const begin = performance.now();
        let expired = false;
        const expire = () => { expired = true; controller.abort(); };
        const onCancel = () => controller.abort();
        callerSignal?.addEventListener("abort", onCancel, { once: true });
        if (callerSignal?.aborted) onCancel();
        const deadline = setTimeout(expire, policy.totalTimeoutMs);
        let referenceRevision = r.expectedReferenceRevision;
        let referenceId: string | undefined;
        let configurationDigest: string | undefined;
        const assertRunning = () => {
            if (performance.now() - begin >= policy.totalTimeoutMs) expire();
            check(signal);
        };
        const readTime = () => {
            const time = validateVendorPayload(now(), vendorTimestamp);
            if (!time.ok) throw new ExecutionStop("INVALID_CONTEXT");
            return time.data;
        };
        async function prepare() {
            assertRunning();
            const raw = await abortable(signal, () => load(r.scope));
            assertRunning();
            const result = validateVendorConnectionConfiguration(raw, r.scope, connector);
            if (!result.ok) throw new ExecutionStop("INVALID_CONFIGURATION");
            const c = result.data;
            if (c.lifecycle.state !== "active" || c.lifecycle.revision !== r.expectedConnectionRevision) throw new ExecutionStop("STALE_CONNECTION");
            const digest = createVendorCanonicalFingerprint(c).digest;
            if (configurationDigest !== undefined && digest !== configurationDigest) throw new ExecutionStop("STALE_CONNECTION");
            configurationDigest = digest;
            const requiredCaps = neededCapabilities(r, c);
            if (requiredCaps.some(cap => !c.enabledCapabilities.includes(cap))) throw new ExecutionStop("CAPABILITY_DENIED");
            const endpoint = c.endpointProfileId === undefined ? undefined : profiles.get(c.endpointProfileId);
            if (c.scope.environment !== "demonstration" && (!endpoint || endpoint.connectorId !== c.scope.connectorId || endpoint.environment !== c.scope.environment || !endpoint.operations.includes(r.operation))) throw new ExecutionStop("ENDPOINT_DENIED");
            let primary: VendorCredentialResolution | undefined;
            for (const capability of requiredCaps) {
                assertRunning();
                const resolution = await abortable(signal, () => resolveCredential(c, r.scope, connector, {
                    principalId: r.principalId, requestId: r.requestId, capability, expectedConnectionRevision: r.expectedConnectionRevision,
                    evaluatedAt: readTime(), ...(referenceRevision === undefined ? {} : { expectedReferenceRevision: referenceRevision }),
                }));
                assertRunning();
                if (!resolution.ok) throw new ExecutionStop(resolution.code === "STALE_REFERENCE_REVISION" ? "CREDENTIAL_CHANGED" : "AUTHORIZATION_DENIED");
                const auth = resolution.data;
                if (auth.kind === "credential-reference") {
                    if (referenceId !== undefined && referenceId !== auth.referenceId) throw new ExecutionStop("CREDENTIAL_CHANGED");
                    referenceId = auth.referenceId;
                    referenceRevision = auth.referenceRevision;
                }
                if (capability === r.operation) primary = auth;
            }
            if (!primary) throw new ExecutionStop("AUTHORIZATION_DENIED");
            // Recheck revision and full configuration after asynchronous authorization.
            const latest = validateVendorConnectionConfiguration(await abortable(signal, () => load(r.scope)), r.scope, connector);
            assertRunning();
            if (!latest.ok || createVendorCanonicalFingerprint(latest.data).digest !== configurationDigest) throw new ExecutionStop("STALE_CONNECTION");
            if (primary.kind === "credential-reference" && primary.expiresAt !== undefined && compareVendorTimestampInstants(readTime(), primary.expiresAt) >= 0) throw new ExecutionStop("AUTHORIZATION_DENIED");
            return { c, endpoint, primary, requiredCaps: Object.freeze(requiredCaps) };
        }
        try {
            for (;;) {
                const ready = await prepare();
                assertRunning();
                const remaining = policy.totalTimeoutMs - (performance.now() - begin);
                if (remaining <= 0) { expire(); throw new ExecutionStop("TIMEOUT"); }
                const attemptController = new AbortController();
                const abortAttempt = () => attemptController.abort();
                signal.addEventListener("abort", abortAttempt, { once: true });
                if (signal.aborted) abortAttempt();
                let attemptExpired = false;
                const attemptDeadline = setTimeout(() => { attemptExpired = true; abortAttempt(); }, Math.min(policy.attemptTimeoutMs, remaining));
                const attemptStarted = performance.now();
                let raw: unknown;
                try {
                    raw = await abortable(attemptController.signal, () => {
                        assertRunning();
                        attempts++;
                        return dispatch(Object.freeze({ request: r, authorization: ready.primary, authorizedCapabilities: ready.requiredCaps,
                            ...(ready.endpoint === undefined ? {} : { endpoint: ready.endpoint }), attempt: attempts, maxResponseBytes: policy.maxResponseBytes, signal: attemptController.signal }));
                    });
                } catch {
                    // Never retry an unconfirmed timeout or exception: transport may still be running.
                    if (signal.aborted) throw new ExecutionStop("REQUEST_CANCELLED");
                    throw new ExecutionStop(attemptExpired ? "TIMEOUT" : "EXECUTION_FAILED");
                } finally {
                    clearTimeout(attemptDeadline);
                    signal.removeEventListener("abort", abortAttempt);
                }
                assertRunning();
                if (performance.now() - attemptStarted >= policy.attemptTimeoutMs) { abortAttempt(); return fail("TIMEOUT"); }
                let serialized: string;
                try { serialized = serializeVendorCanonicalContent(raw); } catch (error) {
                    return fail(error instanceof VendorFingerprintError && error.code === "MAXIMUM_BYTES_EXCEEDED" ? "RESPONSE_TOO_LARGE" : "INVALID_RESPONSE");
                }
                if (Buffer.byteLength(serialized, "utf8") > policy.maxResponseBytes) return fail("RESPONSE_TOO_LARGE");
                const response = validateVendorPayload(JSON.parse(serialized), envelope);
                if (!response.ok) return fail("INVALID_RESPONSE");
                const e = response.data;
                if ((e.ok ? e.requestId : e.error.requestId) !== r.requestId) return fail("REQUEST_MISMATCH");
                if (!e.ok) {
                    if (!e.error.retryable || !retryableCodes.has(e.error.code)) return fail(e.error.code);
                    if (attempts >= policy.maxAttempts) return fail(e.error.code);
                    const backoff = Math.min(policy.maxBackoffMs, policy.initialBackoffMs * (2 ** (attempts - 1)));
                    const delay = Math.max(backoff, (e.error.retryAfterSeconds ?? 0) * 1000);
                    if (delay > policy.maxBackoffMs || delay >= policy.totalTimeoutMs - (performance.now() - begin)) return fail("RETRY_BUDGET_EXHAUSTED");
                    await pause(delay, signal);
                    continue;
                }
                const retrievedAt = readTime();
                // Do not release data if authorization or reference changed while in flight.
                const final = await prepare();
                assertRunning();
                const normalizedAt = readTime();
                if (compareVendorTimestampInstants(retrievedAt, normalizedAt) > 0) return fail("INVALID_CONTEXT");
                const discriminator = r.expectedKinds.includes("pricing") || r.expectedKinds.includes("availability")
                    ? createVendorCanonicalFingerprint({ principalId: r.principalId, productKey: r.product === undefined ? null : createVendorProductKey(r.product), operation: r.operation, quantity: r.quantity ?? null, warehouseId: r.warehouseId ?? null, referenceId: referenceId ?? null, referenceRevision: referenceRevision ?? null }).digest
                    : undefined;
                const mapped = map(e, final.c, r.scope, connector, {
                    operation: r.operation, requestId: r.requestId, retrievalEventId: r.retrievalEventId,
                    expectedConnectionRevision: r.expectedConnectionRevision, retrievedAt, normalizedAt, expectedKinds: r.expectedKinds,
                    ...(r.product === undefined ? {} : { expectedProductIdentity: r.product }),
                    ...(r.pageLimit === undefined ? {} : { pageLimit: r.pageLimit }),
                    ...(discriminator === undefined ? {} : { observationDiscriminator: discriminator }),
                    pricingPolicy: pricingResult.data,
                });
                assertRunning();
                if (!mapped.ok) return fail("MAPPING_REJECTED");
                if (!permittedOutput(mapped.data, final.requiredCaps)) return fail("CAPABILITY_DENIED");
                return Object.freeze({ ok: true, data: mapped.data, attempts });
            }
        } catch (error) {
            return fail(expired ? "TIMEOUT" : signal.aborted ? "REQUEST_CANCELLED" : error instanceof ExecutionStop ? error.code : "EXECUTION_FAILED");
        } finally {
            clearTimeout(deadline);
            callerSignal?.removeEventListener("abort", onCancel);
        }
    };
}
