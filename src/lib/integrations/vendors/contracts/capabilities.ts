/**
 * OPOSSUM CORE
 * Optimized Processes & Smart Management
 *
 * VC.4A.3 - Vendor Capability and Environment Enforcement
 *
 * Runtime validation only.
 * No database, network or purchasing operations.
 */

import type {
    VendorAuthenticationMethod,
    VendorCapability,
    VendorConnector,
    VendorConnectorDescriptor,
    VendorEnvironment
} from "./connector";

export const VENDOR_ENVIRONMENTS = Object.freeze([
    "demonstration",
    "sandbox",
    "production"
] as const satisfies readonly VendorEnvironment[]);

export const VENDOR_AUTHENTICATION_METHODS = Object.freeze([
    "none",
    "api-key",
    "bearer-token",
    "oauth2",
    "basic",
    "mutual-tls",
    "custom"
] as const satisfies readonly VendorAuthenticationMethod[]);

export const VENDOR_CAPABILITIES = Object.freeze([
    "connection-health",
    "product-search",
    "product-detail",
    "category-browse",
    "pricing",
    "account-pricing",
    "quantity-pricing",
    "availability",
    "warehouse-availability",
    "lead-time",
    "technical-specifications",
    "technical-documents",
    "product-images",
    "catalog-pagination"
] as const satisfies readonly VendorCapability[]);

export type VendorCapabilityErrorCode =
    | "INVALID_DESCRIPTOR"
    | "INVALID_CONNECTOR_ID"
    | "INVALID_CONTRACT_VERSION"
    | "INVALID_ENVIRONMENT"
    | "INVALID_AUTHENTICATION_METHOD"
    | "INVALID_CAPABILITY"
    | "DUPLICATE_CAPABILITY"
    | "MISSING_CAPABILITY_DEPENDENCY"
    | "MISSING_CAPABILITY_METHOD"
    | "UNDECLARED_CAPABILITY_METHOD"
    | "UNSUPPORTED_CAPABILITY"
    | "ENVIRONMENT_MISMATCH";

export class VendorCapabilityError extends Error {
    readonly code: VendorCapabilityErrorCode;

    constructor(
        code: VendorCapabilityErrorCode,
        message: string
    ) {
        super(message);
        this.name = "VendorCapabilityError";
        this.code = code;
    }
}

function fail(
    code: VendorCapabilityErrorCode,
    message: string
): never {
    throw new VendorCapabilityError(code, message);
}

function includesValue<T extends string>(
    values: readonly T[],
    value: unknown
): value is T {
    return typeof value === "string" &&
        values.some(candidate => candidate === value);
}

const CAPABILITY_METHODS = Object.freeze({
    "connection-health": "checkConnection",
    "product-search": "searchProducts",
    "product-detail": "getProduct",
    "category-browse": "browseCategories",
    "pricing": "getPricing",
    "availability": "getAvailability"
} as const);

const CAPABILITY_DEPENDENCIES:
    Readonly<Partial<Record<
        VendorCapability,
        readonly VendorCapability[]
    >>> = Object.freeze({
        "account-pricing": ["pricing"],
        "quantity-pricing": ["pricing"],
        "warehouse-availability": ["availability"],
        "technical-specifications": ["product-detail"],
        "technical-documents": ["product-detail"],
        "product-images": ["product-detail"]
    });

export function validateVendorDescriptor(
    descriptor: VendorConnectorDescriptor
): void {
    if (
        !descriptor ||
        typeof descriptor !== "object" ||
        Array.isArray(descriptor)
    ) {
        fail(
            "INVALID_DESCRIPTOR",
            "Connector descriptor must be an object."
        );
    }

    if (
        typeof descriptor.connectorId !== "string" ||
        !/^[a-z][a-z0-9-]{1,63}$/.test(
            descriptor.connectorId
        )
    ) {
        fail(
            "INVALID_CONNECTOR_ID",
            "Connector identifier is invalid."
        );
    }

    if (
        typeof descriptor.displayName !== "string" ||
        descriptor.displayName.trim().length === 0 ||
        descriptor.displayName.length > 120
    ) {
        fail(
            "INVALID_DESCRIPTOR",
            "Connector display name is invalid."
        );
    }

    if (
        typeof descriptor.contractVersion !== "string" ||
        !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
            .test(descriptor.contractVersion)
    ) {
        fail(
            "INVALID_CONTRACT_VERSION",
            "Connector contract version must use major.minor.patch."
        );
    }

    if (!includesValue(
        VENDOR_ENVIRONMENTS,
        descriptor.environment
    )) {
        fail(
            "INVALID_ENVIRONMENT",
            "Connector environment is invalid."
        );
    }

    if (!includesValue(
        VENDOR_AUTHENTICATION_METHODS,
        descriptor.authenticationMethod
    )) {
        fail(
            "INVALID_AUTHENTICATION_METHOD",
            "Connector authentication method is invalid."
        );
    }

    if (
        !Array.isArray(descriptor.capabilities) ||
        descriptor.capabilities.length === 0
    ) {
        fail(
            "INVALID_CAPABILITY",
            "Connector must declare at least one capability."
        );
    }

    const seen = new Set<VendorCapability>();

    for (const capability of descriptor.capabilities) {
        if (!includesValue(
            VENDOR_CAPABILITIES,
            capability
        )) {
            fail(
                "INVALID_CAPABILITY",
                "Unknown connector capability."
            );
        }

        if (seen.has(capability)) {
            fail(
                "DUPLICATE_CAPABILITY",
                "Duplicate connector capability."
            );
        }

        seen.add(capability);
    }

    for (const capability of seen) {
        const dependencies =
            CAPABILITY_DEPENDENCIES[capability] ?? [];

        for (const dependency of dependencies) {
            if (!seen.has(dependency)) {
                fail(
                    "MISSING_CAPABILITY_DEPENDENCY",
                    `${capability} requires ${dependency}.`
                );
            }
        }
    }

    if (
        seen.has("catalog-pagination") &&
        !seen.has("product-search") &&
        !seen.has("category-browse")
    ) {
        fail(
            "MISSING_CAPABILITY_DEPENDENCY",
            "Pagination requires search or category browsing."
        );
    }

    if (
        seen.has("lead-time") &&
        !seen.has("availability") &&
        !seen.has("product-detail")
    ) {
        fail(
            "MISSING_CAPABILITY_DEPENDENCY",
            "Lead time requires availability or product detail."
        );
    }
}

export function validateVendorConnector(
    connector: VendorConnector
): void {
    if (
        !connector ||
        typeof connector !== "object" ||
        Array.isArray(connector)
    ) {
        fail(
            "INVALID_DESCRIPTOR",
            "Connector must be an object."
        );
    }

    validateVendorDescriptor(connector.descriptor);

    for (const capability of Object.keys(
        CAPABILITY_METHODS
    ) as Array<keyof typeof CAPABILITY_METHODS>) {
        const method = CAPABILITY_METHODS[capability];

        const declared =
            connector.descriptor.capabilities.includes(
                capability
            );

        const implemented =
            typeof connector[method] === "function";

        if (declared && !implemented) {
            fail(
                "MISSING_CAPABILITY_METHOD",
                `${capability} requires ${method}.`
            );
        }

        if (!declared && connector[method] !== undefined) {
            fail(
                "UNDECLARED_CAPABILITY_METHOD",
                `${method} requires a capability declaration.`
            );
        }
    }
}

export function hasVendorCapability(
    descriptor: VendorConnectorDescriptor,
    capability: VendorCapability
): boolean {
    validateVendorDescriptor(descriptor);

    if (!includesValue(
        VENDOR_CAPABILITIES,
        capability
    )) {
        fail(
            "INVALID_CAPABILITY",
            "Requested capability is invalid."
        );
    }

    return descriptor.capabilities.includes(capability);
}

export function assertVendorCapability(
    descriptor: VendorConnectorDescriptor,
    capability: VendorCapability
): void {
    if (!hasVendorCapability(
        descriptor,
        capability
    )) {
        fail(
            "UNSUPPORTED_CAPABILITY",
            "Connector does not support the requested capability."
        );
    }
}

export function assertVendorEnvironment(
    descriptor: VendorConnectorDescriptor,
    requestedEnvironment: VendorEnvironment
): void {
    validateVendorDescriptor(descriptor);

    if (!includesValue(
        VENDOR_ENVIRONMENTS,
        requestedEnvironment
    )) {
        fail(
            "INVALID_ENVIRONMENT",
            "Requested environment is invalid."
        );
    }

    if (descriptor.environment !== requestedEnvironment) {
        fail(
            "ENVIRONMENT_MISMATCH",
            "Connector environment does not match execution environment."
        );
    }
}