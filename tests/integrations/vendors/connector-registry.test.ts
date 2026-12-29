/**
 * OPOSSUM CORE
 * VC.4A.5 - Offline Vendor Connector Regression
 *
 * All connectors in this suite are in-memory fixtures.
 * No network, database or operational business records.
 */

import test from "node:test";
import assert from "node:assert/strict";

import type {
    VendorCapability,
    VendorConnector,
    VendorConnectorDescriptor,
    VendorEnvironment,
    VendorRequestContext
} from "../../../src/lib/integrations/vendors/contracts/connector";

import {
    VendorCapabilityError,
    assertVendorCapability,
    assertVendorEnvironment,
    hasVendorCapability,
    validateVendorConnector,
    validateVendorDescriptor
} from "../../../src/lib/integrations/vendors/contracts/capabilities";

import {
    VendorConnectorRegistry,
    VendorRegistryError,
    SUPPORTED_VENDOR_CONTRACT_VERSION
} from "../../../src/lib/integrations/vendors/registry";

const environments: VendorEnvironment[] = [
    "demonstration",
    "sandbox",
    "production"
];

const context: VendorRequestContext = {
    workspaceId: "offline-test-workspace",
    connectionId: "offline-test-connection",
    requestId: "offline-test-request"
};

function descriptor(
    overrides: Partial<VendorConnectorDescriptor> = {}
): VendorConnectorDescriptor {
    return {
        connectorId: "fixture-vendor",
        displayName: "Offline Fixture Vendor",
        contractVersion: "1.0.0",
        environment: "demonstration",
        authenticationMethod: "none",
        capabilities: ["product-search"],
        ...overrides
    };
}

function fixture(
    overrides: Partial<VendorConnectorDescriptor> = {}
): VendorConnector {
    return {
        descriptor: descriptor(overrides),

        async searchProducts(ctx) {
            return {
                ok: true,
                data: {
                    items: [],
                    total: 0
                },
                requestId: ctx.requestId
            };
        }
    };
}

function capabilityError(
    code: string,
    operation: () => unknown
): void {
    assert.throws(
        operation,
        error =>
            error instanceof VendorCapabilityError &&
            error.code === code
    );
}

function registryError(
    code: string,
    operation: () => unknown
): void {
    assert.throws(
        operation,
        error =>
            error instanceof VendorRegistryError &&
            error.code === code
    );
}

// GROUP A - Valid descriptors

test("A01: valid descriptor accepted", () => {
    assert.doesNotThrow(() =>
        validateVendorDescriptor(descriptor())
    );
});

test("A02: valid connector accepted", () => {
    assert.doesNotThrow(() =>
        validateVendorConnector(fixture())
    );
});

test("A03: declared capability detected", () => {
    assert.equal(
        hasVendorCapability(
            descriptor(),
            "product-search"
        ),
        true
    );
});

test("A04: undeclared capability not detected", () => {
    assert.equal(
        hasVendorCapability(
            descriptor(),
            "pricing"
        ),
        false
    );
});

// GROUP B - Invalid descriptors

test("B01: null descriptor rejected", () => {
    capabilityError("INVALID_DESCRIPTOR", () =>
        validateVendorDescriptor(
            null as unknown as VendorConnectorDescriptor
        )
    );
});

test("B02: invalid connector identifier rejected", () => {
    capabilityError("INVALID_CONNECTOR_ID", () =>
        validateVendorDescriptor(
            descriptor({ connectorId: "../vendor" })
        )
    );
});

test("B03: uppercase identifier rejected", () => {
    capabilityError("INVALID_CONNECTOR_ID", () =>
        validateVendorDescriptor(
            descriptor({ connectorId: "Vendor" })
        )
    );
});

test("B04: empty display name rejected", () => {
    capabilityError("INVALID_DESCRIPTOR", () =>
        validateVendorDescriptor(
            descriptor({ displayName: " " })
        )
    );
});

test("B05: excessive display name rejected", () => {
    capabilityError("INVALID_DESCRIPTOR", () =>
        validateVendorDescriptor(
            descriptor({ displayName: "x".repeat(121) })
        )
    );
});

test("B06: invalid version rejected", () => {
    capabilityError("INVALID_CONTRACT_VERSION", () =>
        validateVendorDescriptor(
            descriptor({ contractVersion: "latest" })
        )
    );
});

test("B07: invalid environment rejected", () => {
    capabilityError("INVALID_ENVIRONMENT", () =>
        validateVendorDescriptor(
            descriptor({
                environment: "live" as VendorEnvironment
            })
        )
    );
});

test("B08: invalid authentication rejected", () => {
    capabilityError("INVALID_AUTHENTICATION_METHOD", () =>
        validateVendorDescriptor(
            descriptor({
                authenticationMethod:
                    "invalid" as VendorConnectorDescriptor[
                        "authenticationMethod"
                    ]
            })
        )
    );
});

test("B09: empty capabilities rejected", () => {
    capabilityError("INVALID_CAPABILITY", () =>
        validateVendorDescriptor(
            descriptor({ capabilities: [] })
        )
    );
});

test("B10: unknown capability rejected", () => {
    capabilityError("INVALID_CAPABILITY", () =>
        validateVendorDescriptor(
            descriptor({
                capabilities: [
                    "submit-order" as VendorCapability
                ]
            })
        )
    );
});

test("B11: duplicate capability rejected", () => {
    capabilityError("DUPLICATE_CAPABILITY", () =>
        validateVendorDescriptor(
            descriptor({
                capabilities: [
                    "product-search",
                    "product-search"
                ]
            })
        )
    );
});

// GROUP C - Capability dependencies

const dependencyCases: Array<
    [VendorCapability, VendorCapability]
> = [
    ["account-pricing", "pricing"],
    ["quantity-pricing", "pricing"],
    ["warehouse-availability", "availability"],
    ["technical-specifications", "product-detail"],
    ["technical-documents", "product-detail"],
    ["product-images", "product-detail"],
    ["catalog-pagination", "product-search"],
    ["lead-time", "availability"]
];

for (const [dependent, required] of dependencyCases) {
    test(`C: ${dependent} requires dependency`, () => {
        capabilityError(
            "MISSING_CAPABILITY_DEPENDENCY",
            () => validateVendorDescriptor(
                descriptor({
                    capabilities: [dependent]
                })
            )
        );
    });

    test(`C: ${dependent} accepts ${required}`, () => {
        assert.doesNotThrow(() =>
            validateVendorDescriptor(
                descriptor({
                    capabilities: [dependent, required]
                })
            )
        );
    });
}

test("C: pagination accepts category browsing", () => {
    assert.doesNotThrow(() =>
        validateVendorDescriptor(
            descriptor({
                capabilities: [
                    "catalog-pagination",
                    "category-browse"
                ]
            })
        )
    );
});

test("C: lead time accepts product detail", () => {
    assert.doesNotThrow(() =>
        validateVendorDescriptor(
            descriptor({
                capabilities: [
                    "lead-time",
                    "product-detail"
                ]
            })
        )
    );
});

// GROUP D - Method enforcement

test("D01: declared method must exist", () => {
    capabilityError("MISSING_CAPABILITY_METHOD", () =>
        validateVendorConnector({
            descriptor: descriptor()
        })
    );
});

test("D02: undeclared method rejected", () => {
    const connector = {
        ...fixture(),
        async getPricing() {
            return {
                ok: true as const,
                data: {},
                requestId: "test"
            };
        }
    };

    capabilityError("UNDECLARED_CAPABILITY_METHOD", () =>
        validateVendorConnector(connector)
    );
});

test("D03: non-function declared method rejected", () => {
    const connector = {
        descriptor: descriptor(),
        searchProducts: "invalid"
    } as unknown as VendorConnector;

    capabilityError("MISSING_CAPABILITY_METHOD", () =>
        validateVendorConnector(connector)
    );
});

test("D04: unsupported capability assertion rejected", () => {
    capabilityError("UNSUPPORTED_CAPABILITY", () =>
        assertVendorCapability(
            descriptor(),
            "pricing"
        )
    );
});

// GROUP E - All environment combinations

for (const actual of environments) {
    for (const requested of environments) {
        test(`E: ${actual} -> ${requested}`, () => {
            const value = descriptor({
                environment: actual
            });

            if (actual === requested) {
                assert.doesNotThrow(() =>
                    assertVendorEnvironment(
                        value,
                        requested
                    )
                );
            } else {
                capabilityError(
                    "ENVIRONMENT_MISMATCH",
                    () => assertVendorEnvironment(
                        value,
                        requested
                    )
                );
            }
        });
    }
}

// GROUP F - Registry registration

test("F01: empty registry initialized", () => {
    const registry = new VendorConnectorRegistry();

    assert.equal(registry.size, 0);
    assert.equal(registry.isSealed, false);
});

test("F02: valid registration accepted", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    assert.equal(registry.size, 1);
});

test("F03: duplicate registration rejected", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    registryError("DUPLICATE_CONNECTOR", () =>
        registry.register(fixture())
    );

    assert.equal(registry.size, 1);
});

test("F04: same connector ID in separate environments", () => {
    const registry = new VendorConnectorRegistry();

    for (const environment of environments) {
        registry.register(fixture({ environment }));
    }

    assert.equal(registry.size, 3);
});

test("F05: invalid registration leaves registry unchanged", () => {
    const registry = new VendorConnectorRegistry();

    capabilityError("INVALID_CONNECTOR_ID", () =>
        registry.register(
            fixture({ connectorId: "INVALID" })
        )
    );

    assert.equal(registry.size, 0);
});

// GROUP G - Discovery

test("G01: environment filtering", () => {
    const registry = new VendorConnectorRegistry();

    for (const environment of environments) {
        registry.register(fixture({ environment }));
    }

    const result = registry.list({
        environment: "production"
    });

    assert.equal(result.length, 1);
    assert.equal(result[0].environment, "production");
});

test("G02: capability filtering", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    assert.equal(
        registry.list({
            capability: "product-search"
        }).length,
        1
    );

    assert.equal(
        registry.list({
            capability: "pricing"
        }).length,
        0
    );
});

test("G03: combined discovery filters", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());
    registry.register(
        fixture({ environment: "production" })
    );

    const result = registry.list({
        environment: "demonstration",
        capability: "product-search"
    });

    assert.equal(result.length, 1);
    assert.equal(result[0].environment, "demonstration");
});

test("G04: deterministic discovery order", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(
        fixture({ connectorId: "z-vendor" })
    );

    registry.register(
        fixture({ connectorId: "a-vendor" })
    );

    assert.deepEqual(
        registry.list().map(item => item.connectorId),
        ["a-vendor", "z-vendor"]
    );
});

test("G05: invalid discovery environment rejected", () => {
    const registry = new VendorConnectorRegistry();

    registryError("INVALID_ENVIRONMENT", () =>
        registry.list({
            environment: "invalid" as VendorEnvironment
        })
    );
});

test("G06: invalid discovery capability rejected", () => {
    const registry = new VendorConnectorRegistry();

    registryError("INVALID_CAPABILITY", () =>
        registry.list({
            capability: "invalid" as VendorCapability
        })
    );
});

// GROUP H - Snapshot integrity

test("H01: registered descriptor is frozen", () => {
    const registry = new VendorConnectorRegistry();

    const registered = registry.register(fixture());

    assert.equal(Object.isFrozen(registered), true);
    assert.equal(
        Object.isFrozen(registered.capabilities),
        true
    );
});

test("H02: original descriptor mutation is isolated", () => {
    const registry = new VendorConnectorRegistry();

    const capabilities: VendorCapability[] = [
        "product-search"
    ];

    const original = fixture({ capabilities });

    registry.register(original);

    capabilities.push("pricing");

    const registered = registry.getDescriptor({
        connectorId: "fixture-vendor",
        environment: "demonstration"
    });

    assert.deepEqual(
        registered.capabilities,
        ["product-search"]
    );
});

test("H03: discovery result is frozen", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    assert.equal(
        Object.isFrozen(registry.list()),
        true
    );
});

test("H04: resolved connector wrapper is frozen", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    const resolved = registry.resolve({
        connectorId: "fixture-vendor",
        environment: "demonstration"
    }, "product-search");

    assert.equal(Object.isFrozen(resolved), true);
});

test("H05: original method replacement is isolated", async () => {
    const registry = new VendorConnectorRegistry();

    const original = fixture();

    registry.register(original);

    original.searchProducts = async () => {
        throw new Error("Replacement method executed");
    };

    const resolved = registry.resolve({
        connectorId: "fixture-vendor",
        environment: "demonstration"
    }, "product-search");

    assert.ok(resolved.searchProducts);

    const result = await resolved.searchProducts(
        context,
        {}
    );

    assert.equal(result.ok, true);
});

// GROUP I - Contract version

test("I01: supported contract version", () => {
    assert.equal(
        SUPPORTED_VENDOR_CONTRACT_VERSION,
        "1.0.0"
    );
});

test("I02: unsupported version rejected", () => {
    const registry = new VendorConnectorRegistry();

    registryError("UNSUPPORTED_CONTRACT_VERSION", () =>
        registry.register(
            fixture({ contractVersion: "2.0.0" })
        )
    );

    assert.equal(registry.size, 0);
});

// GROUP J - Registry sealing

test("J01: sealed registry rejects registration", () => {
    const registry = new VendorConnectorRegistry();

    registry.seal();

    assert.equal(registry.isSealed, true);

    registryError("REGISTRY_SEALED", () =>
        registry.register(fixture())
    );
});

test("J02: sealing preserves existing discovery", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());
    registry.seal();

    assert.equal(registry.list().length, 1);
});

test("J03: repeated sealing is harmless", () => {
    const registry = new VendorConnectorRegistry();

    registry.seal();
    registry.seal();

    assert.equal(registry.isSealed, true);
});

// GROUP K - Resolution

test("K01: registered connector can be resolved", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    const resolved = registry.resolve({
        connectorId: "fixture-vendor",
        environment: "demonstration"
    }, "product-search");

    assert.equal(
        resolved.descriptor.connectorId,
        "fixture-vendor"
    );
});

test("K02: unknown connector rejected", () => {
    const registry = new VendorConnectorRegistry();

    registryError("CONNECTOR_NOT_FOUND", () =>
        registry.resolve({
            connectorId: "unknown-vendor",
            environment: "demonstration"
        }, "product-search")
    );
});

test("K03: demonstration cannot resolve as production", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    registryError("CONNECTOR_NOT_FOUND", () =>
        registry.resolve({
            connectorId: "fixture-vendor",
            environment: "production"
        }, "product-search")
    );
});

test("K04: unsupported capability rejected", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    capabilityError("UNSUPPORTED_CAPABILITY", () =>
        registry.resolve({
            connectorId: "fixture-vendor",
            environment: "demonstration"
        }, "pricing")
    );
});

test("K05: registry existence lookup", () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    assert.equal(
        registry.has({
            connectorId: "fixture-vendor",
            environment: "demonstration"
        }),
        true
    );

    assert.equal(
        registry.has({
            connectorId: "fixture-vendor",
            environment: "production"
        }),
        false
    );
});

// GROUP L - No automatic connector execution

test("L01: registry operations never invoke methods", () => {
    let calls = 0;

    const connector: VendorConnector = {
        descriptor: descriptor(),

        async searchProducts(ctx) {
            calls++;

            return {
                ok: true,
                data: { items: [] },
                requestId: ctx.requestId
            };
        }
    };

    const registry = new VendorConnectorRegistry();

    registry.register(connector);

    registry.list();

    registry.has({
        connectorId: "fixture-vendor",
        environment: "demonstration"
    });

    registry.getDescriptor({
        connectorId: "fixture-vendor",
        environment: "demonstration"
    });

    registry.resolve({
        connectorId: "fixture-vendor",
        environment: "demonstration"
    }, "product-search");

    registry.seal();

    assert.equal(calls, 0);
});

test("L02: explicit fixture execution works", async () => {
    const registry = new VendorConnectorRegistry();

    registry.register(fixture());

    const connector = registry.resolve({
        connectorId: "fixture-vendor",
        environment: "demonstration"
    }, "product-search");

    assert.ok(connector.searchProducts);

    const result = await connector.searchProducts(
        context,
        { query: "offline" }
    );

    assert.equal(result.ok, true);

    if (result.ok) {
        assert.equal(result.requestId, context.requestId);
        assert.equal(result.data.items.length, 0);
    }
});