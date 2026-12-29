/**
 * OPOSSUM CORE
 * Optimized Processes & Smart Management
 *
 * VC.4A.4 - Universal Vendor Connector Registry
 *
 * In-memory registration and discovery only.
 *
 * No database access, credential storage, network requests,
 * operational imports or purchasing authorization.
 */

import type {
    VendorCapability,
    VendorConnector,
    VendorConnectorDescriptor,
    VendorEnvironment
} from "./contracts/connector";

import {
    VENDOR_CAPABILITIES,
    VENDOR_ENVIRONMENTS,
    assertVendorCapability,
    assertVendorEnvironment,
    validateVendorConnector
} from "./contracts/capabilities";

export const SUPPORTED_VENDOR_CONTRACT_VERSION = "1.0.0";

export type VendorRegistryErrorCode =
    | "DUPLICATE_CONNECTOR"
    | "CONNECTOR_NOT_FOUND"
    | "INVALID_CONNECTOR_ID"
    | "INVALID_ENVIRONMENT"
    | "INVALID_CAPABILITY"
    | "UNSUPPORTED_CONTRACT_VERSION"
    | "REGISTRY_SEALED";

export class VendorRegistryError extends Error {
    readonly code: VendorRegistryErrorCode;

    constructor(
        code: VendorRegistryErrorCode,
        message: string
    ) {
        super(message);
        this.name = "VendorRegistryError";
        this.code = code;
    }
}

export interface VendorConnectorLookup {
    readonly connectorId: string;
    readonly environment: VendorEnvironment;
}

export interface VendorRegistryFilter {
    readonly environment?: VendorEnvironment;
    readonly capability?: VendorCapability;
}

interface RegistryEntry {
    readonly descriptor: VendorConnectorDescriptor;
    readonly connector: VendorConnector;
}

function fail(
    code: VendorRegistryErrorCode,
    message: string
): never {
    throw new VendorRegistryError(code, message);
}

function validateEnvironment(
    environment: VendorEnvironment
): void {
    if (!VENDOR_ENVIRONMENTS.includes(environment)) {
        fail(
            "INVALID_ENVIRONMENT",
            "Registry environment is invalid."
        );
    }
}

function validateCapability(
    capability: VendorCapability
): void {
    if (!VENDOR_CAPABILITIES.includes(capability)) {
        fail(
            "INVALID_CAPABILITY",
            "Registry capability is invalid."
        );
    }
}

function registryKey(
    connectorId: string,
    environment: VendorEnvironment
): string {
    if (
        typeof connectorId !== "string" ||
        !/^[a-z][a-z0-9-]{1,63}$/.test(connectorId)
    ) {
        fail(
            "INVALID_CONNECTOR_ID",
            "Registry connector identifier is invalid."
        );
    }

    validateEnvironment(environment);

    return `${environment}:${connectorId}`;
}

function snapshotDescriptor(
    descriptor: VendorConnectorDescriptor
): VendorConnectorDescriptor {
    return Object.freeze({
        connectorId: descriptor.connectorId,
        displayName: descriptor.displayName,
        contractVersion: descriptor.contractVersion,
        environment: descriptor.environment,
        authenticationMethod: descriptor.authenticationMethod,
        capabilities: Object.freeze([
            ...descriptor.capabilities
        ])
    });
}

/**
 * Capture bound method references and an immutable descriptor.
 *
 * This prevents later replacement of methods or descriptor
 * fields on the original object from changing registry entries.
 *
 * Connector implementation state is not made immutable.
 */
function snapshotConnector(
    connector: VendorConnector,
    descriptor: VendorConnectorDescriptor
): VendorConnector {
    return Object.freeze({
        descriptor,

        checkConnection:
            connector.checkConnection?.bind(connector),

        searchProducts:
            connector.searchProducts?.bind(connector),

        getProduct:
            connector.getProduct?.bind(connector),

        getPricing:
            connector.getPricing?.bind(connector),

        getAvailability:
            connector.getAvailability?.bind(connector),

        browseCategories:
            connector.browseCategories?.bind(connector)
    });
}

export class VendorConnectorRegistry {
    readonly #entries = new Map<string, RegistryEntry>();

    #sealed = false;

    get size(): number {
        return this.#entries.size;
    }

    get isSealed(): boolean {
        return this.#sealed;
    }

    register(
        connector: VendorConnector
    ): VendorConnectorDescriptor {
        if (this.#sealed) {
            fail(
                "REGISTRY_SEALED",
                "Connector registry is sealed."
            );
        }

        validateVendorConnector(connector);

        if (
            connector.descriptor.contractVersion !==
            SUPPORTED_VENDOR_CONTRACT_VERSION
        ) {
            fail(
                "UNSUPPORTED_CONTRACT_VERSION",
                "Connector contract version is not supported."
            );
        }

        const descriptor = snapshotDescriptor(
            connector.descriptor
        );

        const key = registryKey(
            descriptor.connectorId,
            descriptor.environment
        );

        if (this.#entries.has(key)) {
            fail(
                "DUPLICATE_CONNECTOR",
                "Connector is already registered in this environment."
            );
        }

        const registeredConnector = snapshotConnector(
            connector,
            descriptor
        );

        validateVendorConnector(registeredConnector);

        this.#entries.set(
            key,
            Object.freeze({
                descriptor,
                connector: registeredConnector
            })
        );

        return descriptor;
    }

    seal(): void {
        this.#sealed = true;
    }

    has(
        lookup: VendorConnectorLookup
    ): boolean {
        return this.#entries.has(
            registryKey(
                lookup.connectorId,
                lookup.environment
            )
        );
    }

    getDescriptor(
        lookup: VendorConnectorLookup
    ): VendorConnectorDescriptor {
        return this.#requireEntry(lookup).descriptor;
    }

    list(
        filter: VendorRegistryFilter = {}
    ): readonly VendorConnectorDescriptor[] {
        if (filter.environment !== undefined) {
            validateEnvironment(filter.environment);
        }

        if (filter.capability !== undefined) {
            validateCapability(filter.capability);
        }

        const descriptors = Array.from(
            this.#entries.values(),
            entry => entry.descriptor
        );

        const filtered = descriptors.filter(descriptor => {
            if (
                filter.environment !== undefined &&
                descriptor.environment !== filter.environment
            ) {
                return false;
            }

            if (
                filter.capability !== undefined &&
                !descriptor.capabilities.includes(
                    filter.capability
                )
            ) {
                return false;
            }

            return true;
        });

        filtered.sort((left, right) => {
            const a = registryKey(
                left.connectorId,
                left.environment
            );

            const b = registryKey(
                right.connectorId,
                right.environment
            );

            return a < b ? -1 : a > b ? 1 : 0;
        });

        return Object.freeze(filtered);
    }

    /**
     * Internal resolution primitive.
     *
     * The future server-side execution layer must derive
     * the environment from trusted connection configuration
     * and authorize the workspace before resolving a connector.
     *
     * Resolution does not itself authorize execution.
     */
    resolve(
        lookup: VendorConnectorLookup,
        capability: VendorCapability
    ): VendorConnector {
        validateCapability(capability);

        const entry = this.#requireEntry(lookup);

        assertVendorEnvironment(
            entry.descriptor,
            lookup.environment
        );

        assertVendorCapability(
            entry.descriptor,
            capability
        );

        return entry.connector;
    }

    #requireEntry(
        lookup: VendorConnectorLookup
    ): RegistryEntry {
        const key = registryKey(
            lookup.connectorId,
            lookup.environment
        );

        const entry = this.#entries.get(key);

        if (!entry) {
            fail(
                "CONNECTOR_NOT_FOUND",
                "Connector is not registered in the requested environment."
            );
        }

        return entry;
    }
}