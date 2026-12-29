/**
 * OPOSSUM CORE
 * Optimized Processes & Smart Management
 *
 * VC.4A.2 - Universal Vendor Connector Interface
 *
 * This contract defines read-only external vendor operations.
 *
 * It does not authorize database writes, material registration,
 * inventory adjustments, estimate revisions or purchasing.
 */

export type VendorEnvironment =
    | "demonstration"
    | "sandbox"
    | "production";

export type VendorAuthenticationMethod =
    | "none"
    | "api-key"
    | "bearer-token"
    | "oauth2"
    | "basic"
    | "mutual-tls"
    | "custom";

export type VendorCapability =
    | "connection-health"
    | "product-search"
    | "product-detail"
    | "category-browse"
    | "pricing"
    | "account-pricing"
    | "quantity-pricing"
    | "availability"
    | "warehouse-availability"
    | "lead-time"
    | "technical-specifications"
    | "technical-documents"
    | "product-images"
    | "catalog-pagination";

export interface VendorConnectorDescriptor {
    readonly connectorId: string;
    readonly displayName: string;
    readonly contractVersion: string;
    readonly environment: VendorEnvironment;
    readonly authenticationMethod: VendorAuthenticationMethod;
    readonly capabilities: readonly VendorCapability[];
}

export interface VendorRequestContext {
    readonly workspaceId: string;
    readonly connectionId: string;
    readonly requestId: string;
    readonly signal?: AbortSignal;
}

export interface VendorProductReference {
    readonly externalProductId: string;
    readonly vendorSku?: string;
}

export interface VendorProductSearchRequest {
    readonly query?: string;
    readonly category?: string;
    readonly cursor?: string;
    readonly limit?: number;
}

export interface VendorPricingRequest {
    readonly product: VendorProductReference;
    readonly quantity?: number;
}

export interface VendorAvailabilityRequest {
    readonly product: VendorProductReference;
    readonly quantity?: number;
    readonly warehouseId?: string;
}

export interface VendorCategoryRequest {
    readonly parentCategoryId?: string;
    readonly cursor?: string;
    readonly limit?: number;
}

export type VendorConnectorErrorCode =
    | "UNSUPPORTED_CAPABILITY"
    | "INVALID_REQUEST"
    | "AUTHENTICATION_REQUIRED"
    | "AUTHENTICATION_FAILED"
    | "ACCESS_DENIED"
    | "NOT_FOUND"
    | "RATE_LIMITED"
    | "TIMEOUT"
    | "NETWORK_ERROR"
    | "INVALID_RESPONSE"
    | "SERVICE_UNAVAILABLE"
    | "CONFIGURATION_ERROR"
    | "REQUEST_CANCELLED"
    | "UNKNOWN_ERROR";

export interface VendorConnectorError {
    readonly code: VendorConnectorErrorCode;
    readonly message: string;
    readonly retryable: boolean;
    readonly retryAfterSeconds?: number;
    readonly requestId: string;
}

export type VendorConnectorResult<T> =
    | {
          readonly ok: true;
          readonly data: T;
          readonly requestId: string;
      }
    | {
          readonly ok: false;
          readonly error: VendorConnectorError;
      };

export interface VendorConnectionHealth {
    readonly status:
        | "healthy"
        | "degraded"
        | "unavailable";

    readonly checkedAt: string;
    readonly latencyMs?: number;
}

export interface VendorCatalogPage<T> {
    readonly items: readonly T[];
    readonly nextCursor?: string;
    readonly total?: number;
}

/**
 * Generic response types remain unknown until the canonical
 * response contracts are established during VC.4B.
 *
 * External data must be validated before operational use.
 */
export interface VendorConnector<
    TProduct = unknown,
    TPricing = unknown,
    TAvailability = unknown,
    TCategory = unknown
> {
    readonly descriptor: VendorConnectorDescriptor;

    checkConnection?(
        context: VendorRequestContext
    ): Promise<
        VendorConnectorResult<VendorConnectionHealth>
    >;

    searchProducts?(
        context: VendorRequestContext,
        request: VendorProductSearchRequest
    ): Promise<
        VendorConnectorResult<VendorCatalogPage<TProduct>>
    >;

    getProduct?(
        context: VendorRequestContext,
        reference: VendorProductReference
    ): Promise<VendorConnectorResult<TProduct>>;

    getPricing?(
        context: VendorRequestContext,
        request: VendorPricingRequest
    ): Promise<VendorConnectorResult<TPricing>>;

    getAvailability?(
        context: VendorRequestContext,
        request: VendorAvailabilityRequest
    ): Promise<VendorConnectorResult<TAvailability>>;

    browseCategories?(
        context: VendorRequestContext,
        request: VendorCategoryRequest
    ): Promise<
        VendorConnectorResult<VendorCatalogPage<TCategory>>
    >;
}