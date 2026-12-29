import type { VendorCapability, VendorConnectorDescriptor, VendorConnectionHealth, VendorCatalogPage } from "../contracts/connector";
import type { CanonicalVendorProduct, CanonicalVendorProductIdentity, VendorCatalogScope, VendorSourceCategory } from "../contracts/product";
import type { CanonicalVendorPricingObservation } from "../contracts/pricing";
import type { CanonicalVendorAvailabilityObservation } from "../contracts/availability";
import type { CanonicalVendorSpecificationObservation } from "../contracts/specifications";
import type { CanonicalVendorDocumentationObservation } from "../contracts/documentation";
import type { CanonicalVendorProvenance, VendorObservationKind, VendorNormalizationAttribution, VendorSourceAttribution, VendorObservationTiming } from "../contracts/provenance";
import { VENDOR_ENVIRONMENTS } from "../contracts/capabilities";
import { validateVendorConnectionConfiguration } from "../connections/configuration";
import {
    optionalVendorField as optional, requiredVendorField as required, rejectVendorValue, validateVendorPayload,
    vendorArray, vendorBoolean, vendorEnum, vendorInteger, vendorLiteral, vendorObject,
    vendorPath, vendorText, vendorTimestamp, type VendorDecoder, type VendorValidationIssue,
} from "../validation/core";
import { createVendorProductIdentityDecoder, createVendorProductPageDecoder, vendorCategoryPageDecoder } from "../validation/product";
import { createVendorCurrencyDecoder, compareVendorTimestampInstants, type VendorPricingValidationPolicy } from "../validation/pricing";
import { createVendorNormalizationOrchestrator, type NormalizedVendorObservation } from "../validation/provenance";

export const VENDOR_ADAPTER_CONTRACT_VERSION = "1.0.0" as const;
export const VENDOR_ADAPTER_MAPPING_VERSION = "1.0.0" as const;
export const VENDOR_ADAPTER_OPERATIONS = Object.freeze(["connection-health", "product-search", "product-detail", "category-browse", "pricing", "availability"] as const);
export type VendorAdapterOperation = typeof VENDOR_ADAPTER_OPERATIONS[number];
const kinds = ["product", "pricing", "availability", "specifications", "documentation"] as const;
const kindDecoder = vendorEnum(kinds);
const operationDecoder = vendorEnum(VENDOR_ADAPTER_OPERATIONS);

export interface VendorAdapterDescriptor {
    readonly schemaVersion: typeof VENDOR_ADAPTER_CONTRACT_VERSION;
    readonly connectorId: string;
    readonly environment: VendorCatalogScope["environment"];
    readonly connectorImplementationVersion: string;
    readonly normalizationVersion: string;
    /** Trusted source attribution, never derived from a raw response. */
    readonly source: Omit<VendorSourceAttribution, "operation">;
}
type CanonicalByKind = {
    product: CanonicalVendorProduct;
    pricing: CanonicalVendorPricingObservation;
    availability: CanonicalVendorAvailabilityObservation;
    specifications: CanonicalVendorSpecificationObservation;
    documentation: CanonicalVendorDocumentationObservation;
};
export type VendorMappedObservation<K extends VendorObservationKind = VendorObservationKind> = {
    [P in K]: Readonly<{
        kind: P;
        data: CanonicalByKind[P];
        normalization: VendorNormalizationAttribution;
        sourceTiming?: Omit<VendorObservationTiming, "retrievedAt" | "normalizedAt">;
    }>;
}[K];
export type VendorAdapterMapping =
    | Readonly<{ kind: "observations"; items: readonly VendorMappedObservation[] }>
    | Readonly<{ kind: "product-page"; items: readonly VendorMappedObservation<"product">[]; nextCursor?: string; total?: number }>
    | Readonly<{ kind: "category-page"; data: VendorCatalogPage<VendorSourceCategory> }>
    | Readonly<{ kind: "health"; data: VendorConnectionHealth }>;
export interface VendorAdapterRequest {
    /** Trusted execution context, not direct client input. */
    readonly operation: VendorAdapterOperation;
    readonly requestId: string;
    readonly retrievalEventId: string;
    readonly expectedConnectionRevision: number;
    readonly retrievedAt: string;
    readonly normalizedAt: string;
    readonly expectedKinds: readonly VendorObservationKind[];
    readonly expectedProductIdentity?: CanonicalVendorProductIdentity;
    readonly pageLimit?: number;
    /** Required for pricing/availability observations to separate commercial query contexts. */
    readonly observationDiscriminator?: string;
    readonly pricingPolicy: VendorPricingValidationPolicy;
}
export interface VendorAdapterMappingContext {
    readonly scope: VendorCatalogScope;
    readonly operation: VendorAdapterOperation;
    readonly requestId: string;
    readonly retrievedAt: string;
    readonly expectedKinds: readonly VendorObservationKind[];
    readonly expectedProductIdentity?: CanonicalVendorProductIdentity;
    readonly pageLimit?: number;
}
export interface VendorAdapter {
    readonly descriptor: VendorAdapterDescriptor;
    /** Trusted, synchronous, pure mapping of a frozen JSON snapshot.
     * No transport, credentials, storage or application callbacks are supplied.
     */
    readonly mapResponse: (raw: unknown, context: VendorAdapterMappingContext) => VendorAdapterMapping;
}

const token: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: 512 })(value, path);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(result)) return rejectVendorValue("INVALID_FORMAT", path);
    return result;
};
const sourceName: VendorDecoder<string> = (value, path) => {
    const result = vendorText({ maximumLength: 2048 })(value, path);
    if (result.trim() !== result || /[\u0000-\u001f\u007f]/u.test(result) ||
        /:\/\/|\b(?:bearer\s+|(?:authorization|api[-_ ]?key|access[-_ ]?token|password|secret|cookie)\s*[:=])/iu.test(result)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return result;
};
const adapterDescriptorDecoder: VendorDecoder<VendorAdapterDescriptor> = vendorObject({
    schemaVersion: required(vendorLiteral(VENDOR_ADAPTER_CONTRACT_VERSION)),
    connectorId: required(token), environment: required(vendorEnum(VENDOR_ENVIRONMENTS)),
    connectorImplementationVersion: required(token), normalizationVersion: required(token),
    source: required(vendorObject({
        authority: required(vendorEnum(["supplier", "manufacturer", "distributor", "marketplace", "aggregator", "demonstration-provider", "unknown"])),
        channel: required(vendorEnum(["vendor-api", "manufacturer-api", "catalog-feed", "document-reference", "authorized-file-import", "manual-entry", "demonstration-api", "unknown"])),
        sourceName: required(sourceName), externalSourceId: optional(token),
    })),
});

const passthrough: VendorDecoder<unknown> = value => value;
const booleanLiteral = <T extends boolean>(expected: T): VendorDecoder<T> => (value, path) => {
    if (value !== expected) return rejectVendorValue("INVALID_VALUE", path);
    return expected;
};
const connectorSuccess = vendorObject({ ok: required(booleanLiteral(true)), data: required(passthrough), requestId: required(token) });
const connectorFailure = vendorObject({
    ok: required(booleanLiteral(false)),
    error: required(vendorObject({
        code: required(vendorEnum(["UNSUPPORTED_CAPABILITY", "INVALID_REQUEST", "AUTHENTICATION_REQUIRED", "AUTHENTICATION_FAILED", "ACCESS_DENIED", "NOT_FOUND", "RATE_LIMITED", "TIMEOUT", "NETWORK_ERROR", "INVALID_RESPONSE", "SERVICE_UNAVAILABLE", "CONFIGURATION_ERROR", "REQUEST_CANCELLED", "UNKNOWN_ERROR"])),
        message: required(vendorText({ maximumLength: 4096, allowEmpty: true })),
        retryable: required(vendorBoolean), retryAfterSeconds: optional(vendorInteger()), requestId: required(token),
    })),
});
function discriminator<T extends string | boolean>(value: unknown, property: string, path: readonly (string | number)[], decoder: VendorDecoder<T>): T {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return rejectVendorValue("INVALID_TYPE", path);
    const field = vendorPath(path, property);
    const descriptor = Object.getOwnPropertyDescriptor(value, property);
    if (!descriptor) return rejectVendorValue("MISSING_FIELD", field);
    if (!descriptor.enumerable || !("value" in descriptor)) return rejectVendorValue("INVALID_PAYLOAD", field);
    return decoder(descriptor.value, field);
}
const responseDecoder: VendorDecoder<ReturnType<typeof connectorSuccess> | ReturnType<typeof connectorFailure>> = (value, path) =>
    discriminator(value, "ok", path, vendorBoolean) ? connectorSuccess(value, path) : connectorFailure(value, path);

const mappedObservation = vendorObject({
    kind: required(kindDecoder), data: required(passthrough), normalization: required(passthrough),
    sourceTiming: optional(vendorObject({
        sourceObservedAt: optional(vendorTimestamp), sourceUpdatedAt: optional(vendorTimestamp), sourcePublishedAt: optional(vendorTimestamp),
    })),
});
const mappedBundle = vendorObject({ kind: required(vendorLiteral("observations")), items: required(vendorArray(mappedObservation, 5, 1)) });
const mappedPage = vendorObject({
    kind: required(vendorLiteral("product-page")), items: required(vendorArray(mappedObservation, 1000)),
    nextCursor: optional(vendorText({ maximumLength: 4096 })), total: optional(vendorInteger()),
});
const mappedCategories = vendorObject({ kind: required(vendorLiteral("category-page")), data: required(vendorCategoryPageDecoder) });
const mappedHealth = vendorObject({ kind: required(vendorLiteral("health")), data: required(vendorObject({
    status: required(vendorEnum(["healthy", "degraded", "unavailable"])),
    checkedAt: required(vendorTimestamp), latencyMs: optional(vendorInteger()),
})) });
type MappedOutput = ReturnType<typeof mappedBundle> | ReturnType<typeof mappedPage> | ReturnType<typeof mappedCategories> | ReturnType<typeof mappedHealth>;
const mappingDecoder: VendorDecoder<MappedOutput> = (value, path) => {
    switch (discriminator(value, "kind", path, vendorEnum(["observations", "product-page", "category-page", "health"] as const))) {
        case "observations": return mappedBundle(value, path);
        case "product-page": return mappedPage(value, path);
        case "category-page": return mappedCategories(value, path);
        case "health": return mappedHealth(value, path);
    }
};

type Staged<K extends VendorObservationKind> = Readonly<Omit<Extract<NormalizedVendorObservation, { kind: K }>, "replayDecision">>;
export type VendorStagedObservation = { [K in VendorObservationKind]: Staged<K> }[VendorObservationKind];
type OutputBase = Readonly<{
    schemaVersion: typeof VENDOR_ADAPTER_MAPPING_VERSION;
    scope: VendorCatalogScope;
    requestId: string;
    retrievalEventId: string;
    connectionRevision: number;
    operation: VendorAdapterOperation;
}>;
export type VendorAdapterOutput = OutputBase & (
    | Readonly<{ kind: "observations"; items: readonly VendorStagedObservation[] }>
    | Readonly<{ kind: "product-page"; items: readonly Staged<"product">[]; nextCursor?: string; total?: number }>
    | Readonly<{ kind: "category-page"; data: VendorCatalogPage<VendorSourceCategory> }>
    | Readonly<{ kind: "health"; data: VendorConnectionHealth }>
);
export type VendorAdapterFailure = "INVALID_CONTEXT" | "INVALID_CONFIGURATION" | "CONNECTION_NOT_ACTIVE" |
    "OPERATION_NOT_ENABLED" | "OBSERVATION_NOT_ENABLED" | "INVALID_RESPONSE" | "REQUEST_MISMATCH" |
    "CONNECTOR_FAILURE" | "MAPPING_FAILED" | "INVALID_MAPPING" | "INVALID_CANONICAL_DATA";
export type VendorAdapterResult = Readonly<{ ok: true; data: VendorAdapterOutput }> |
    Readonly<{ ok: false; code: VendorAdapterFailure; issue?: VendorValidationIssue }>;
function failure(code: VendorAdapterFailure, issue?: VendorValidationIssue): VendorAdapterResult {
    return Object.freeze({ ok: false, code, ...(issue === undefined ? {} : { issue }) });
}
function success(data: VendorAdapterOutput): VendorAdapterResult {
    return Object.freeze({ ok: true, data: Object.freeze(data) });
}
function freezeJson(value: unknown): unknown {
    if (value !== null && typeof value === "object") {
        for (const child of Object.values(value)) freezeJson(child);
        Object.freeze(value);
    }
    return value;
}
function stage(result: NormalizedVendorObservation): VendorStagedObservation {
    // Existing normalizer used empty history solely to prepare identity/fingerprint.
    // Remove its provisional replay decision; actual history must be consulted later.
    const { replayDecision, ...rest } = result;
    if (replayDecision.classification !== "new-observation") throw new Error("Unexpected provisional replay decision.");
    return Object.freeze(rest) as VendorStagedObservation;
}
const capabilityForKind: Readonly<Record<VendorObservationKind, VendorCapability>> = Object.freeze({
    product: "product-detail", pricing: "pricing", availability: "availability",
    specifications: "technical-specifications", documentation: "technical-documents",
});
const names: Readonly<Record<VendorAdapterOperation, string>> = Object.freeze({
    "connection-health": "checkConnection", "product-search": "searchProducts", "product-detail": "getProduct",
    "category-browse": "browseCategories", pricing: "getPricing", availability: "getAvailability",
});

/** Trusted adapter code is registered by the application. No live connector
 * is invoked here, no authorization is granted and no records are persisted.
 * The future execution layer must authorize each requested capability and
 * source the response, connection, clock and request from trusted services.
 */
export function createVendorAdapterMapper(adapter: VendorAdapter):
    (response: unknown, configuration: unknown, expectedScope: VendorCatalogScope, connector: VendorConnectorDescriptor,
     request: VendorAdapterRequest) => VendorAdapterResult {
    const descriptor = validateVendorPayload(adapter?.descriptor, adapterDescriptorDecoder);
    if (!descriptor.ok || typeof adapter?.mapResponse !== "function") throw new Error("Invalid trusted vendor adapter.");
    const d = descriptor.data;
    const demo = d.environment === "demonstration";
    if (demo !== (d.source.authority === "demonstration-provider") || demo !== (d.source.channel === "demonstration-api")) {
        throw new Error("Vendor adapter environment and source attribution mismatch.");
    }
    const mapper = adapter.mapResponse.bind(adapter);
    return (response, configuration, expectedScope, connector, request) => {
        let config: ReturnType<typeof validateVendorConnectionConfiguration>;
        try { config = validateVendorConnectionConfiguration(configuration, expectedScope, connector); }
        catch { return failure("INVALID_CONTEXT"); }
        if (!config.ok) return failure("INVALID_CONFIGURATION", config.issue);
        const c = config.data;
        if (d.connectorId !== c.scope.connectorId || d.environment !== c.scope.environment) return failure("INVALID_CONTEXT");
        if (c.lifecycle.state !== "active") return failure("CONNECTION_NOT_ACTIVE");

        const validatedRequest = validateVendorPayload(request, vendorObject({
            operation: required(operationDecoder), requestId: required(token), retrievalEventId: required(token), expectedConnectionRevision: required(vendorInteger(1)),
            retrievedAt: required(vendorTimestamp), normalizedAt: required(vendorTimestamp),
            expectedKinds: required(vendorArray(kindDecoder, 5)),
            expectedProductIdentity: optional(createVendorProductIdentityDecoder(c.scope)),
            pageLimit: optional(vendorInteger(1, 1000)), observationDiscriminator: optional(token),
            pricingPolicy: required(vendorObject({ approvedCurrencyCodes: required(vendorArray(vendorText({ maximumLength: 3 }), 256)) })),
        }));
        if (!validatedRequest.ok) return failure("INVALID_CONTEXT", validatedRequest.issue);
        const r = validatedRequest.data;
        try { createVendorCurrencyDecoder(r.pricingPolicy); } catch { return failure("INVALID_CONTEXT"); }
        if (r.expectedConnectionRevision !== c.lifecycle.revision || compareVendorTimestampInstants(r.retrievedAt, r.normalizedAt) > 0 ||
            compareVendorTimestampInstants(r.retrievedAt, c.lifecycle.updatedAt) < 0) return failure("INVALID_CONTEXT");
        if (!c.enabledCapabilities.includes(r.operation)) return failure("OPERATION_NOT_ENABLED");
        const page = r.operation === "product-search" || r.operation === "category-browse";
        const specific = r.operation === "product-detail" || r.operation === "pricing" || r.operation === "availability";
        if (page !== (r.pageLimit !== undefined) || specific !== (r.expectedProductIdentity !== undefined)) return failure("INVALID_CONTEXT");
        const wanted = new Set(r.expectedKinds);
        if (wanted.size !== r.expectedKinds.length) return failure("INVALID_CONTEXT");
        if ((r.operation === "product-search" && (wanted.size !== 1 || !wanted.has("product"))) ||
            (r.operation === "pricing" && (wanted.size !== 1 || !wanted.has("pricing"))) ||
            (r.operation === "availability" && (wanted.size !== 1 || !wanted.has("availability"))) ||
            (r.operation === "product-detail" && wanted.size === 0) ||
            (!specific && r.operation !== "product-search" && wanted.size !== 0)) return failure("INVALID_CONTEXT");
        if ((wanted.has("pricing") || wanted.has("availability")) && r.observationDiscriminator === undefined) return failure("INVALID_CONTEXT");
        if (r.operation !== "product-search") {
            for (const kind of wanted) {
                if (!c.enabledCapabilities.includes(capabilityForKind[kind])) return failure("OBSERVATION_NOT_ENABLED");
            }
        }
        let raw: ReturnType<typeof validateVendorPayload<ReturnType<typeof responseDecoder>>>;
        try { raw = validateVendorPayload(response, responseDecoder); }
        catch { return failure("INVALID_RESPONSE"); }
        if (!raw.ok) return failure("INVALID_RESPONSE", raw.issue);
        const responseId = raw.data.ok ? raw.data.requestId : raw.data.error.requestId;
        if (responseId !== r.requestId) return failure("REQUEST_MISMATCH");
        if (!raw.data.ok) return failure("CONNECTOR_FAILURE");
        const mappingContext: VendorAdapterMappingContext = Object.freeze({
            scope: c.scope, operation: r.operation, requestId: r.requestId, retrievedAt: r.retrievedAt,
            expectedKinds: r.expectedKinds,
            ...(r.expectedProductIdentity === undefined ? {} : { expectedProductIdentity: r.expectedProductIdentity }),
            ...(r.pageLimit === undefined ? {} : { pageLimit: r.pageLimit }),
        });
        let mapped: unknown;
        try { mapped = mapper(freezeJson(raw.data.data), mappingContext); }
        catch { return failure("MAPPING_FAILED"); }
        let mapping: ReturnType<typeof validateVendorPayload<MappedOutput>>;
        try { mapping = validateVendorPayload(mapped, mappingDecoder); }
        catch { return failure("INVALID_MAPPING"); }
        if (!mapping.ok) return failure("INVALID_MAPPING", mapping.issue);
        const m = mapping.data;
        const base: OutputBase = Object.freeze({
            schemaVersion: VENDOR_ADAPTER_MAPPING_VERSION, scope: c.scope, requestId: r.requestId,
            retrievalEventId: r.retrievalEventId, connectionRevision: c.lifecycle.revision, operation: r.operation,
        });
        if (r.operation === "connection-health") {
            if (m.kind !== "health") return failure("INVALID_MAPPING");
            if (compareVendorTimestampInstants(m.data.checkedAt, r.normalizedAt) > 0) return failure("INVALID_MAPPING");
            return success({ ...base, kind: "health", data: m.data });
        }
        if (r.operation === "category-browse") {
            if (m.kind !== "category-page" || m.data.items.length > (r.pageLimit ?? 0) ||
                (m.data.nextCursor !== undefined && !c.enabledCapabilities.includes("catalog-pagination"))) return failure("INVALID_MAPPING");
            return success({ ...base, kind: "category-page", data: m.data });
        }
        if (r.operation === "product-search" ? m.kind !== "product-page" : m.kind !== "observations") return failure("INVALID_MAPPING");
        if (m.kind !== "observations" && m.kind !== "product-page") return failure("INVALID_MAPPING");
        if (m.kind === "observations") {
            const observed = new Set(m.items.map(item => item.kind));
            if (observed.size !== m.items.length || observed.size !== wanted.size || [...observed].some(kind => !wanted.has(kind))) {
                return failure("INVALID_MAPPING");
            }
        } else if (m.items.length > (r.pageLimit ?? 0) || m.items.some(item => item.kind !== "product") ||
            (m.nextCursor !== undefined && !c.enabledCapabilities.includes("catalog-pagination"))) {
            return failure("INVALID_MAPPING");
        }
        const items: VendorStagedObservation[] = [];
        for (const item of m.items) {
            const operation = { capability: r.operation, operationName: names[r.operation] };
            const processing = { connectorContractVersion: c.connectorContractVersion,
                connectorImplementationVersion: d.connectorImplementationVersion, normalizationVersion: d.normalizationVersion };
            const provenance = {
                schemaVersion: "1.0.0", scope: c.scope, observationKind: item.kind,
                source: { ...d.source, operation }, processing, request: { requestId: r.requestId },
                timing: { ...item.sourceTiming, retrievedAt: r.retrievedAt, normalizedAt: r.normalizedAt },
                evidence: { status: "not-retained", reason: "Adapter boundary does not retain evidence" },
                verification: { sourceStatus: "unverified", integrityStatus: "not-checked" },
                normalization: item.normalization,
            } satisfies Omit<CanonicalVendorProvenance, "normalization"> & { normalization: unknown };
            const normalize = createVendorNormalizationOrchestrator({
                expectedScope: c.scope, expectedKind: item.kind, expectedOperation: operation, expectedProcessing: processing,
                expectedRequestId: r.requestId, retrievalEventId: r.retrievalEventId,
                ...(r.expectedProductIdentity === undefined ? {} : { expectedProductIdentity: r.expectedProductIdentity }),
                ...(r.observationDiscriminator === undefined ? {} : { observationDiscriminator: r.observationDiscriminator }),
                pricingPolicy: r.pricingPolicy,
            });
            const validated = normalize({ provenance, data: item.data });
            if (!validated.ok) return failure("INVALID_CANONICAL_DATA", validated.issue);
            items.push(stage(validated.data));
        }
        if (m.kind === "product-page") {
            const products = items.filter((item): item is Staged<"product"> => item.kind === "product");
            if (products.length !== items.length) return failure("INVALID_MAPPING");
            // Reuse canonical page checks for duplicate product IDs, count and cursor.
            const pageResult = validateVendorPayload({
                items: products.map(item => item.observation.data),
                ...(m.nextCursor === undefined ? {} : { nextCursor: m.nextCursor }),
                ...(m.total === undefined ? {} : { total: m.total }),
            }, createVendorProductPageDecoder(c.scope));
            if (!pageResult.ok) return failure("INVALID_CANONICAL_DATA", pageResult.issue);
            return success({ ...base, kind: "product-page", items: Object.freeze(products),
                ...(pageResult.data.nextCursor === undefined ? {} : { nextCursor: pageResult.data.nextCursor }),
                ...(pageResult.data.total === undefined ? {} : { total: pageResult.data.total }),
            });
        }
        return success({ ...base, kind: "observations", items: Object.freeze(items) });
    };
}
