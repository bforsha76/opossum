import type { VendorCapability, VendorCatalogPage, VendorConnectionHealth, VendorConnector, VendorConnectorDescriptor, VendorConnectorErrorCode, VendorConnectorResult, VendorProductReference, VendorRequestContext } from "../contracts/connector";
import type { CanonicalVendorProductIdentity, VendorCatalogScope, VendorSourceCategory } from "../contracts/product";
import type { CanonicalVendorPricingObservation, CanonicalVendorPriceOffer } from "../contracts/pricing";
import type { CanonicalVendorAvailabilityObservation, VendorAvailabilityRecord } from "../contracts/availability";
import type { VendorDimensionAxis, VendorMaterialProfile } from "../contracts/specifications";
import { VendorConnectorRegistry } from "../registry";
import { createVendorConnectionDraft } from "../connections/configuration";
import type { VendorCredentialResolutionDependencies } from "../connections/credentials";
import { createVendorExecutor, type VendorExecutionDispatch, type VendorExecutionPolicy } from "../execution/executor";
import type { VendorAdapter, VendorAdapterMappingContext, VendorMappedObservation } from "./mapping";
import { createVendorNamespaceKey } from "../provenance/identity";
import { createVendorCanonicalFingerprint } from "../provenance/fingerprint";
import { vendorCatalogScopeDecoder } from "../validation/product";
import { vendorArray, vendorEnum, vendorIdentifier, vendorInteger, vendorLiteral, vendorObject, vendorText, vendorTimestamp, requiredVendorField as required, optionalVendorField as optional, validateVendorPayload, type VendorDecoder } from "../validation/core";

export const DEMONSTRATION_VENDOR_ID = "opsm-demonstration-industrial" as const;
export const DEMONSTRATION_CATALOG_NAMESPACE = "opsm-demo-catalog-v1" as const;
export const DEMONSTRATION_VENDOR_NAME = "OPSM Demonstration Industrial Supply (Fictional)" as const;
export const DEMONSTRATION_VENDOR_DESCRIPTOR: VendorConnectorDescriptor = Object.freeze({
    connectorId: DEMONSTRATION_VENDOR_ID, displayName: DEMONSTRATION_VENDOR_NAME, contractVersion: "1.0.0",
    environment: "demonstration", authenticationMethod: "none",
    capabilities: Object.freeze<VendorCapability[]>(["connection-health", "product-search", "product-detail", "category-browse",
        "pricing", "quantity-pricing", "availability", "warehouse-availability", "lead-time", "technical-specifications", "technical-documents", "catalog-pagination"]),
});
interface RawCategory { readonly code: string; readonly label: string; readonly parent?: string }
const categories: readonly RawCategory[] = Object.freeze([
    { code: "hardware", label: "Hardware" }, { code: "materials", label: "Materials" }, { code: "tools", label: "Tools" },
    { code: "fasteners", label: "Fasteners", parent: "hardware" }, { code: "fittings", label: "Fittings", parent: "hardware" },
    { code: "sheet", label: "Sheet Stock", parent: "materials" }, { code: "extrusion", label: "Extrusions", parent: "materials" },
    { code: "cutting", label: "Cutting Tools", parent: "tools" },
]);
const categoryById = (code: string) => categories.find(c => c.code === code);
const categoryCodes = ["fasteners", "fittings", "sheet", "extrusion", "cutting"] as const;
type CategoryCode = typeof categoryCodes[number];
const families = ["FASTENER", "FITTING", "SHEET", "EXTRUSION", "TOOL"] as const;
type Family = typeof families[number];
interface RawProduct {
    readonly item_no: string; readonly sku: string; readonly title: string; readonly category_code: CategoryCode;
    readonly family: Family; readonly manufacturer_part: string; readonly state: "CURRENT" | "RETIRED";
}
interface RawPrice { readonly status: "LIST" | "QUOTE"; readonly amount?: string; readonly bulk_amount?: string; readonly currency?: "USD" }
interface RawStock { readonly warehouse_code: "DEMO-NORTH" | "DEMO-SOUTH"; readonly on_hand: number }
interface RawDimension { readonly axis: "length" | "width" | "thickness" | "diameter"; readonly mm: string }
interface Fixture { readonly product: RawProduct; readonly price: RawPrice; readonly stock: readonly RawStock[]; readonly dimensions: readonly RawDimension[]; readonly document_id?: string }
function fixture(id: string, sku: string, title: string, category: CategoryCode, family: Family, price: string | null, bulk: string | null,
    north: number, south: number, dimensions: readonly RawDimension[], retired = false, docs = true): Fixture {
    return {
        product: { item_no: id, sku, title, category_code: category, family, manufacturer_part: "SYN-" + sku, state: retired ? "RETIRED" : "CURRENT" },
        price: price === null ? { status: "QUOTE" } : { status: "LIST", amount: price, currency: "USD", ...(bulk === null ? {} : { bulk_amount: bulk }) },
        stock: [{ warehouse_code: "DEMO-NORTH", on_hand: north }, { warehouse_code: "DEMO-SOUTH", on_hand: south }],
        dimensions, ...(docs ? { document_id: "SYN-DOC-" + sku } : {}),
    };
}
// All quantities, prices, part numbers and dimensions are invented examples.
// Never identify these as a real manufacturer, supplier or engineering authority.
const catalog: readonly Fixture[] = [
    fixture("0001", "DEMO-BOLT-25", "Hex bolt M6 x 25 mm", "fasteners", "FASTENER", "0.4200", "0.3500", 120, 80, [{ axis: "length", mm: "25.000" }, { axis: "diameter", mm: "6.000" }]),
    fixture("1", "DEMO-BOLT-40", "Hex bolt M6 x 40 mm", "fasteners", "FASTENER", "0.5900", "0.4900", 10, 0, [{ axis: "length", mm: "40.000" }, { axis: "diameter", mm: "6.000" }]),
    fixture("0002", "DEMO-NUT-6", "Hex nut M6", "fasteners", "FASTENER", "0.1800", "0.1500", 300, 150, [{ axis: "diameter", mm: "6.000" }]),
    fixture("0003", "DEMO-HINGE-50", "Cabinet hinge 50 mm", "fittings", "FITTING", "3.2500", null, 25, 15, [{ axis: "length", mm: "50.000" }]),
    fixture("0004", "DEMO-PLY-18", "Birch plywood sheet 18 mm", "sheet", "SHEET", "79.9500", null, 8, 0, [{ axis: "length", mm: "2440" }, { axis: "width", mm: "1220" }, { axis: "thickness", mm: "18.000" }]),
    fixture("0005", "DEMO-AL-20", "Aluminum extrusion 20 mm", "extrusion", "EXTRUSION", null, null, 0, 0, [{ axis: "length", mm: "1000" }, { axis: "width", mm: "20" }], false, false),
    fixture("0006", "DEMO-BIT-6", "Carbide router bit 6 mm", "cutting", "TOOL", "24.5000", null, 3, 7, [{ axis: "diameter", mm: "6" }]),
    fixture("0007", "DEMO-BIT-OLD", "Legacy router bit 8 mm", "cutting", "TOOL", null, null, 0, 0, [{ axis: "diameter", mm: "8" }], true, false),
];
const rawCategory: VendorDecoder<RawCategory> = vendorObject({ code: required(vendorIdentifier), label: required(vendorIdentifier), parent: optional(vendorIdentifier) });
const rawProduct: VendorDecoder<RawProduct> = vendorObject({
    item_no: required(vendorIdentifier), sku: required(vendorIdentifier), title: required(vendorIdentifier),
    category_code: required(vendorEnum(categoryCodes)), family: required(vendorEnum(families)),
    manufacturer_part: required(vendorIdentifier), state: required(vendorEnum(["CURRENT", "RETIRED"])),
});
const decimal = vendorText({ maximumLength: 128 });
const rawPrice: VendorDecoder<RawPrice> = vendorObject({
    status: required(vendorEnum(["LIST", "QUOTE"])), amount: optional(decimal), bulk_amount: optional(decimal), currency: optional(vendorLiteral("USD")),
});
const rawStock: VendorDecoder<RawStock> = vendorObject({ warehouse_code: required(vendorEnum(["DEMO-NORTH", "DEMO-SOUTH"])), on_hand: required(vendorInteger()) });
const rawDimension: VendorDecoder<RawDimension> = vendorObject({ axis: required(vendorEnum(["length", "width", "thickness", "diameter"])), mm: required(decimal) });
const pricePayload = vendorObject({ product: required(rawProduct), price: required(rawPrice), observed_at: required(vendorTimestamp), requested_qty: optional(vendorInteger(1)) });
const stockPayload = vendorObject({ product: required(rawProduct), stock: required(vendorArray(rawStock, 2)), observed_at: required(vendorTimestamp),
    requested_qty: optional(vendorInteger(1)), warehouse: optional(vendorEnum(["DEMO-NORTH", "DEMO-SOUTH"])) });
const detailPayload = vendorObject({
    product: required(rawProduct), price: required(rawPrice), stock: required(vendorArray(rawStock, 2)), observed_at: required(vendorTimestamp),
    dimensions: required(vendorArray(rawDimension, 4)), document_id: optional(vendorIdentifier),
});
function read<T>(value: unknown, decoder: VendorDecoder<T>): T {
    const result = validateVendorPayload(value, decoder);
    if (!result.ok) throw new Error("Invalid demonstration payload.");
    return result.data;
}
function demoScope(scope: VendorCatalogScope) {
    const s = read(scope, vendorCatalogScopeDecoder);
    if (s.connectorId !== DEMONSTRATION_VENDOR_ID || s.environment !== "demonstration" || s.catalogNamespace !== DEMONSTRATION_CATALOG_NAMESPACE) throw new Error("Demonstration scope required.");
    return s;
}
export function createDemonstrationVendorScope(workspaceId: string, connectionId: string): VendorCatalogScope {
    return demoScope({ workspaceId, connectionId, connectorId: DEMONSTRATION_VENDOR_ID, environment: "demonstration", catalogNamespace: DEMONSTRATION_CATALOG_NAMESPACE });
}
export function createDemonstrationVendorDraft(scope: VendorCatalogScope, createdAt: string) {
    return createVendorConnectionDraft({ displayName: DEMONSTRATION_VENDOR_NAME, enabledCapabilities: DEMONSTRATION_VENDOR_DESCRIPTOR.capabilities },
        demoScope(scope), DEMONSTRATION_VENDOR_DESCRIPTOR, createdAt);
}
function clone<T>(value: T): T { return structuredClone(value); }
function ok<T>(context: VendorRequestContext, data: T): VendorConnectorResult<T> { return { ok: true, requestId: context.requestId, data }; }
function error(context: VendorRequestContext, code: VendorConnectorErrorCode, retryable = false): VendorConnectorResult<never> {
    return { ok: false, error: { code, message: "Synthetic demonstration response", retryable, requestId: context.requestId } };
}
function guard(context: VendorRequestContext, scope: VendorCatalogScope) {
    if (context.signal?.aborted) return error(context, "REQUEST_CANCELLED");
    if (context.workspaceId !== scope.workspaceId || context.connectionId !== scope.connectionId) return error(context, "ACCESS_DENIED");
    return undefined;
}
function lookup(ref: VendorProductReference) {
    return catalog.find(x => x.product.item_no === ref.externalProductId && (ref.vendorSku === undefined || x.product.sku === ref.vendorSku));
}
function positive(n: number | undefined) { return n === undefined || Number.isSafeInteger(n) && n > 0; }
function page<T>(items: readonly T[], cursor: string | undefined, limit: number | undefined, filter: unknown): VendorCatalogPage<T> | null {
    const size = limit ?? 20;
    if (!Number.isSafeInteger(size) || size < 1 || size > 1000) return null;
    const binding = createVendorCanonicalFingerprint({ filter, size }).digest;
    let start = 0;
    if (cursor !== undefined) {
        const match = /^demo-v1\.([0-9a-f]{64})\.([1-9][0-9]*)$/u.exec(cursor);
        if (!match || match[1] !== binding) return null;
        start = Number(match[2]);
        if (!Number.isSafeInteger(start) || start >= items.length || start % size !== 0) return null;
    }
    const next = start + size;
    return { items: clone(items.slice(start, next)), total: items.length, ...(next < items.length ? { nextCursor: "demo-v1." + binding + "." + next } : {}) };
}
/** Raw in-memory supplier connector. Registry access is not authorization;
 * the execution runtime below is the intended application boundary. */
export function createDemonstrationVendorConnector(expectedScope: VendorCatalogScope, now: () => string = () => new Date().toISOString()): VendorConnector {
    const scope = demoScope(expectedScope);
    const connector: VendorConnector = {
        descriptor: DEMONSTRATION_VENDOR_DESCRIPTOR,
        async checkConnection(c) { return guard(c, scope) ?? ok(c, { status: "healthy", checkedAt: read(now(), vendorTimestamp), latencyMs: 0 }); },
        async searchProducts(c, r) {
            const denied = guard(c, scope); if (denied) return denied;
            if (r.category !== undefined && !categoryById(r.category)) return error(c, "NOT_FOUND");
            const q = r.query?.trim().toLowerCase() ?? "";
            const terms = q.split(/\s+/u).filter(Boolean);
            const rows = catalog.map(x => x.product).filter(p => {
                const cat = categoryById(p.category_code);
                if (r.category !== undefined && p.category_code !== r.category && cat?.parent !== r.category) return false;
                const haystack = [p.title, p.sku, p.item_no, p.manufacturer_part, cat?.label ?? ""].join(" ").toLowerCase();
                return terms.every(term => haystack.includes(term));
            });
            const result = page(rows, r.cursor, r.limit, { operation: "product-search", scope, query: q, category: r.category ?? null });
            return result === null ? error(c, "INVALID_REQUEST") : ok(c, result);
        },
        async browseCategories(c, r) {
            const denied = guard(c, scope); if (denied) return denied;
            if (r.parentCategoryId !== undefined && !categoryById(r.parentCategoryId)) return error(c, "NOT_FOUND");
            const rows = categories.filter(cat => cat.parent === r.parentCategoryId);
            const result = page(rows, r.cursor, r.limit, { operation: "category-browse", scope, parent: r.parentCategoryId ?? null });
            return result === null ? error(c, "INVALID_REQUEST") : ok(c, result);
        },
        async getProduct(c, r) {
            const denied = guard(c, scope); if (denied) return denied;
            const item = lookup(r);
            return item === undefined ? error(c, "NOT_FOUND") : ok(c, { ...clone(item), observed_at: read(now(), vendorTimestamp) });
        },
        async getPricing(c, r) {
            const denied = guard(c, scope); if (denied) return denied;
            if (!positive(r.quantity)) return error(c, "INVALID_REQUEST");
            const item = lookup(r.product);
            if (!item) return error(c, "NOT_FOUND");
            return ok(c, { product: clone(item.product), price: clone(item.price), observed_at: read(now(), vendorTimestamp),
                ...(r.quantity === undefined ? {} : { requested_qty: r.quantity }) });
        },
        async getAvailability(c, r) {
            const denied = guard(c, scope); if (denied) return denied;
            if (!positive(r.quantity)) return error(c, "INVALID_REQUEST");
            if (r.warehouseId !== undefined && r.warehouseId !== "DEMO-NORTH" && r.warehouseId !== "DEMO-SOUTH") return error(c, "NOT_FOUND");
            const item = lookup(r.product);
            if (!item) return error(c, "NOT_FOUND");
            return ok(c, { product: clone(item.product), stock: clone(item.stock.filter(s => r.warehouseId === undefined || s.warehouse_code === r.warehouseId)),
                observed_at: read(now(), vendorTimestamp), ...(r.quantity === undefined ? {} : { requested_qty: r.quantity }),
                ...(r.warehouseId === undefined ? {} : { warehouse: r.warehouseId }) });
        },
    };
    return Object.freeze(connector);
}
const unit = { sourceUnitCode: "EA", sourceUnitName: "Each" } as const;
const mm = { status: "recognized", sourceUnitName: "Millimeter", sourceUnitCode: "MM", canonicalUnitCode: "mm", family: "length", system: "metric" } as const;
const normalization = { completeness: "partial", transformations: [{ kind: "direct-mapping", description: "Synthetic source fields mapped; not real commercial or engineering data." }] } as const;
const productNormalization = { ...normalization, transformations: [...normalization.transformations, { kind: "classification-mapping", description: "Synthetic family code mapped to external product classification." }] } as const;
const specificationNormalization = { ...normalization, transformations: [...normalization.transformations, { kind: "unit-mapping", description: "Millimeter source values retained without numeric conversion." }] } as const;
const classification = { FASTENER: "fastener", FITTING: "hardware", SHEET: "sheet-material", EXTRUSION: "raw-material", TOOL: "tool" } as const;
const manufacturer = "OPSM Synthetic Manufacturer";
function identity(p: RawProduct, scope: VendorCatalogScope): CanonicalVendorProductIdentity { return { scope, externalProductId: p.item_no, vendorSku: p.sku }; }
function category(c: RawCategory): VendorSourceCategory {
    const parent = c.parent === undefined ? undefined : categoryById(c.parent);
    if (c.parent !== undefined && !parent) throw new Error("Invalid demonstration category.");
    return { externalCategoryId: c.code, name: c.label, path: parent ? [parent.label, c.label] : [c.label] };
}
function mappedProduct(p: RawProduct, c: VendorAdapterMappingContext): VendorMappedObservation<"product"> {
    const cat = categoryById(p.category_code);
    if (!cat) throw new Error("Invalid demonstration category.");
    return {
        kind: "product", normalization: productNormalization, data: {
            schemaVersion: "1.0.0", identity: identity(p, c.scope), description: { name: p.title, shortDescription: "Fictional catalog example; not for purchasing or engineering use." },
            manufacturer: { name: manufacturer, partNumber: p.manufacturer_part }, identifiers: [{ scheme: "manufacturer-part-number", value: p.manufacturer_part }],
            classification: { kind: classification[p.family], basis: "connector-mapped", sourceCategories: [category(cat)] },
            lifecycleStatus: p.state === "CURRENT" ? "active" : "discontinued",
        },
    };
}
function mappedPricing(p: RawProduct, price: RawPrice, observedAt: string, c: VendorAdapterMappingContext, quantity?: number): VendorMappedObservation<"pricing"> {
    const base = { audience: { visibility: "public" }, terms: { taxTreatment: "excluded", freightTreatment: "excluded" } } as const;
    let offer: CanonicalVendorPriceOffer;
    if (price.status === "QUOTE") {
        if (price.amount !== undefined || price.bulk_amount !== undefined || price.currency !== undefined) throw new Error("Invalid demonstration price.");
        offer = { ...base, status: "quote-required", priceType: "list", reason: "Synthetic quote-required example; no quote is sent." };
    } else {
        if (price.amount === undefined || price.currency !== "USD") throw new Error("Invalid demonstration price.");
        const monetary = (amount: string) => ({ amount, currency: { status: "known", currencyCode: "USD" } } as const);
        const basis = { kind: "per-unit", quantity: "1", unit } as const;
        const bulkSelected = quantity !== undefined && quantity >= 100 && price.bulk_amount !== undefined;
        offer = { ...base, status: "available", priceType: bulkSelected ? "quantity-tier" : "list", price: monetary(bulkSelected ? price.bulk_amount! : price.amount), priceBasis: basis,
            ...(price.bulk_amount === undefined ? {} : { quantityTiers: [{ minimumQuantity: "100", qualifyingUnit: unit, price: monetary(price.bulk_amount), priceBasis: basis }] }) };
    }
    const data: CanonicalVendorPricingObservation = { schemaVersion: "1.0.0", productIdentity: identity(p, c.scope), observedAt, offers: [offer] };
    return { kind: "pricing", normalization: quantity !== undefined && quantity >= 100 && price.bulk_amount !== undefined
        ? { ...normalization, transformations: [...normalization.transformations, { kind: "derived-value", description: "Selected the supplied synthetic tier at the requested quantity; no currency or unit conversion." }] }
        : normalization, sourceTiming: { sourceObservedAt: observedAt }, data };
}
function mappedAvailability(p: RawProduct, stock: readonly RawStock[], observedAt: string, c: VendorAdapterMappingContext, warehouse?: string, requestedQuantity?: number): VendorMappedObservation<"availability"> {
    if (new Set(stock.map(s => s.warehouse_code)).size !== stock.length || (warehouse === undefined ? stock.length !== 2 : stock.length !== 1 || stock[0].warehouse_code !== warehouse)) throw new Error("Invalid demonstration stock.");
    const records: VendorAvailabilityRecord[] = stock.map(s => ({
        scope: { kind: "warehouse", warehouse: { externalWarehouseId: s.warehouse_code, name: "Fictional " + s.warehouse_code } },
        status: p.state === "RETIRED" ? "discontinued" : s.on_hand > 0 ? "in-stock" : "out-of-stock", stockQuantities: [{ basis: "physical-on-hand", quantity: { status: "known", quantity: String(s.on_hand), unit } }],
        fulfillmentMethods: ["warehouse-shipment"], leadTimes: s.on_hand > 0 ? [{ stage: "dispatch", duration: { minimum: "1", maximum: "3", unit: "business-days", confidence: "estimated" } }] : [], scheduleWindows: [],
    }));
    const data: CanonicalVendorAvailabilityObservation = { schemaVersion: "1.0.0", productIdentity: identity(p, c.scope), observedAt, coverage: "warehouse-only", records,
        ...(requestedQuantity === undefined ? {} : { requestedQuantity: { status: "known", quantity: String(requestedQuantity), unit } }) };
    return { kind: "availability", normalization, sourceTiming: { sourceObservedAt: observedAt }, data };
}
function mappedDetail(raw: ReturnType<typeof detailPayload>, c: VendorAdapterMappingContext): readonly VendorMappedObservation[] {
    const { product: p, observed_at: observedAt } = raw;
    const base = { schemaVersion: "1.0.0" as const, productIdentity: identity(p, c.scope), observedAt };
    const materialProfile: VendorMaterialProfile = p.family === "SHEET" ? "sheet" : p.family === "EXTRUSION" ? "extrusion" : "discrete-component";
    return c.expectedKinds.map((kind): VendorMappedObservation => {
        switch (kind) {
            case "product": return mappedProduct(p, c);
            case "pricing": return mappedPricing(p, raw.price, observedAt, c);
            case "availability": return mappedAvailability(p, raw.stock, observedAt, c);
            case "specifications": return { kind, normalization: specificationNormalization, sourceTiming: { sourceObservedAt: observedAt }, data: {
                ...base, materialProfile, dimensions: raw.dimensions.map(d => ({ scope: "product", axis: d.axis as VendorDimensionAxis, basis: "actual", measurement: { value: d.mm, unit: mm }, authority: "manufacturer-reported" })),
                weights: [], directionalProperties: [], unitRelationships: [], technicalProperties: [],
            } };
            case "documentation": return { kind, normalization, sourceTiming: { sourceObservedAt: observedAt }, data: {
                ...base, manufacturer: { identity: { name: manufacturer, partNumber: p.manufacturer_part } },
                documents: raw.document_id === undefined ? [] : [{
                    identity: { externalDocumentId: raw.document_id, externalRevisionId: "SYN-A" }, kind: "engineering-drawing",
                    title: "Fictional drawing metadata (no document exists)", format: { format: "pdf" },
                    locator: { kind: "vendor-document-id", externalDocumentId: raw.document_id }, revision: { lifecycleStatus: "current" },
                    applicability: [{ kind: "product", productIdentity: base.productIdentity }], usage: { access: "unknown" },
                }], complianceClaims: [],
            } };
        }
    });
}
function rawPage<T>(decoder: VendorDecoder<T>) {
    return vendorObject({ items: required(vendorArray(decoder, 1000)), nextCursor: optional(vendorText({ maximumLength: 4096 })), total: optional(vendorInteger()) });
}
export function createDemonstrationVendorAdapter(): VendorAdapter {
    const adapter: VendorAdapter = {
        descriptor: Object.freeze({ schemaVersion: "1.0.0", connectorId: DEMONSTRATION_VENDOR_ID, environment: "demonstration", connectorImplementationVersion: "1.0.0", normalizationVersion: "1.0.0",
            source: Object.freeze({ authority: "demonstration-provider", channel: "demonstration-api", sourceName: DEMONSTRATION_VENDOR_NAME }) }),
        mapResponse(raw, c) {
            demoScope(c.scope);
            switch (c.operation) {
                case "connection-health": {
                    const data: VendorConnectionHealth = read(raw, vendorObject({ status: required(vendorEnum(["healthy", "degraded", "unavailable"])), checkedAt: required(vendorTimestamp), latencyMs: optional(vendorInteger()) }));
                    return { kind: "health", data };
                }
                case "category-browse": {
                    const p = read(raw, rawPage(rawCategory));
                    return { kind: "category-page", data: { ...p, items: p.items.map(category) } };
                }
                case "product-search": {
                    const p = read(raw, rawPage(rawProduct));
                    return { kind: "product-page", ...p, items: p.items.map(x => mappedProduct(x, c)) };
                }
                case "product-detail": return { kind: "observations", items: mappedDetail(read(raw, detailPayload), c) };
                case "pricing": {
                    const p = read(raw, pricePayload);
                    return { kind: "observations", items: [mappedPricing(p.product, p.price, p.observed_at, c, p.requested_qty)] };
                }
                case "availability": {
                    const p = read(raw, stockPayload);
                    return { kind: "observations", items: [mappedAvailability(p.product, p.stock, p.observed_at, c, p.warehouse, p.requested_qty)] };
                }
            }
        },
    };
    return Object.freeze(adapter);
}
export const DEMONSTRATION_SCENARIOS = Object.freeze(["normal", "rate-limit-once", "unavailable-once", "always-unavailable", "malformed-response", "mismatched-request", "delayed-response"] as const);
export type DemonstrationScenario = typeof DEMONSTRATION_SCENARIOS[number];
function simulatedDelay(signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        if (signal.aborted) { resolve(); return; }
        const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
        const timer = setTimeout(finish, 150);
        signal.addEventListener("abort", finish, { once: true });
    });
}
/** Private registry + offline transport bridge. No automatic installation,
 * authorization grants, credentials, endpoint profiles, or persistent writes.
 * Caller supplies actual trusted authorization/configuration callbacks.
 */
export function createDemonstrationVendorRuntime(options: {
    readonly scope: VendorCatalogScope;
    readonly loadConfiguration: (scope: VendorCatalogScope) => unknown | Promise<unknown>;
    readonly authorize: VendorCredentialResolutionDependencies["authorize"];
    readonly now?: () => string;
    readonly policy?: VendorExecutionPolicy;
    readonly scenario?: DemonstrationScenario;
}) {
    const scope = demoScope(options.scope);
    const scopeKey = createVendorNamespaceKey(scope);
    const scenario = read(options.scenario ?? "normal", vendorEnum(DEMONSTRATION_SCENARIOS));
    const registry = new VendorConnectorRegistry();
    const clock = options.now?.bind(options) ?? (() => new Date().toISOString());
    const load = options.loadConfiguration.bind(options);
    const authorize = options.authorize.bind(options);
    registry.register(createDemonstrationVendorConnector(scope, clock));
    registry.seal();
    const dispatch = async (d: VendorExecutionDispatch): Promise<unknown> => {
        const r = d.request;
        const c = { workspaceId: r.scope.workspaceId, connectionId: r.scope.connectionId, requestId: r.requestId, signal: d.signal };
        if (scopeKey !== createVendorNamespaceKey(r.scope) || d.endpoint !== undefined || d.authorization.kind !== "no-credential-required" ||
            !d.authorizedCapabilities.includes(r.operation)) return error(c, "ACCESS_DENIED");
        if (d.signal.aborted) return error(c, "REQUEST_CANCELLED");
        if (scenario === "rate-limit-once" && d.attempt === 1) return error(c, "RATE_LIMITED", true);
        if (scenario === "always-unavailable" || scenario === "unavailable-once" && d.attempt === 1) return error(c, "SERVICE_UNAVAILABLE", true);
        if (scenario === "delayed-response") {
            await simulatedDelay(d.signal);
            if (d.signal.aborted) return error(c, "REQUEST_CANCELLED");
        }
        if (scenario === "malformed-response") return ok(c, { invalid: true });
        if (scenario === "mismatched-request") return ok({ ...c, requestId: "synthetic-mismatched-id" }, {});
        const connector = registry.resolve(scope, r.operation);
        const ref = r.product === undefined ? undefined : { externalProductId: r.product.externalProductId, ...(r.product.vendorSku === undefined ? {} : { vendorSku: r.product.vendorSku }) };
        // These fixtures have no external variant IDs; do not silently conflate variants.
        if (r.product?.externalVariantId !== undefined) return error(c, "NOT_FOUND");
        const paging = { ...(r.cursor === undefined ? {} : { cursor: r.cursor }), ...(r.pageLimit === undefined ? {} : { limit: r.pageLimit }) };
        const quantity = r.quantity === undefined ? {} : { quantity: r.quantity };
        switch (r.operation) {
            case "connection-health": return connector.checkConnection!(c);
            case "product-search": return connector.searchProducts!(c, { ...paging, ...(r.query === undefined ? {} : { query: r.query }), ...(r.categoryId === undefined ? {} : { category: r.categoryId }) });
            case "category-browse": return connector.browseCategories!(c, { ...paging, ...(r.categoryId === undefined ? {} : { parentCategoryId: r.categoryId }) });
            case "product-detail": return ref ? connector.getProduct!(c, ref) : error(c, "INVALID_REQUEST");
            case "pricing": return ref ? connector.getPricing!(c, { product: ref, ...quantity }) : error(c, "INVALID_REQUEST");
            case "availability": return ref ? connector.getAvailability!(c, { product: ref, ...quantity, ...(r.warehouseId === undefined ? {} : { warehouseId: r.warehouseId }) }) : error(c, "INVALID_REQUEST");
        }
    };
    const execute = createVendorExecutor({
        connector: registry.getDescriptor(scope), adapter: createDemonstrationVendorAdapter(), endpointProfiles: [], pricingPolicy: { approvedCurrencyCodes: ["USD"] },
        policy: options.policy, dependencies: {
            mode: "offline-fixture", now: clock,
            loadConfiguration: s => createVendorNamespaceKey(s) === scopeKey ? load(s) : null,
            authorize: q => createVendorNamespaceKey(q.scope) === scopeKey ? authorize(q) : false,
            lookupMetadata: () => { throw new Error("Demonstration credential lookup prohibited."); },
            dispatch,
        },
    });
    return Object.freeze({ descriptor: registry.getDescriptor(scope), execute });
}
