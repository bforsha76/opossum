import { strict as assert } from "node:assert";
import { test } from "node:test";

import {
    CANONICAL_VENDOR_PRODUCT_VERSION,
    type CanonicalVendorProduct,
    type CanonicalVendorProductIdentity
} from "../../../src/lib/integrations/vendors/contracts/product";

import {
    CANONICAL_VENDOR_PRICING_VERSION,
    type CanonicalVendorPricingObservation,
    type VendorCurrency
} from "../../../src/lib/integrations/vendors/contracts/pricing";

import {
    CANONICAL_VENDOR_AVAILABILITY_VERSION,
    type CanonicalVendorAvailabilityObservation,
    type VendorAvailabilityQuantity
} from "../../../src/lib/integrations/vendors/contracts/availability";

import {
    CANONICAL_VENDOR_SPECIFICATIONS_VERSION,
    type CanonicalVendorSpecificationObservation,
    type VendorMeasurementUnit
} from "../../../src/lib/integrations/vendors/contracts/specifications";

import {
    CANONICAL_VENDOR_DOCUMENTATION_VERSION,
    type CanonicalVendorDocumentationObservation
} from "../../../src/lib/integrations/vendors/contracts/documentation";

const identity = {
    scope: {
        workspaceId: "fixture-workspace",
        connectionId: "fixture-connection",
        connectorId: "fixture-vendor",
        environment: "demonstration",
        catalogNamespace: "hardware"
    },
    externalProductId: "fixture-hinge-001",
    vendorSku: "TEST-HINGE-110"
} as const satisfies CanonicalVendorProductIdentity;

const observedAt = "2026-12-26T12:00:00Z";

const each = {
    status: "recognized",
    sourceUnitName: "Each",
    canonicalUnitCode: "each",
    family: "count",
    system: "unitless"
} as const satisfies VendorMeasurementUnit;

const box = {
    status: "recognized",
    sourceUnitName: "Box",
    canonicalUnitCode: "box",
    family: "package",
    system: "vendor-specific"
} as const satisfies VendorMeasurementUnit;

const degree = {
    status: "recognized",
    sourceUnitName: "Degrees",
    canonicalUnitCode: "degree",
    family: "angle",
    system: "unitless"
} as const satisfies VendorMeasurementUnit;

const product = {
    schemaVersion: CANONICAL_VENDOR_PRODUCT_VERSION,
    identity,
    description: {
        name: "Concealed cabinet hinge"
    },
    manufacturer: {
        name: "OPOSSUM Test Manufacturer",
        partNumber: "FIXTURE-110"
    },
    identifiers: [],
    classification: {
        kind: "hardware",
        basis: "connector-mapped",
        sourceCategories: [
            { name: "Cabinet Hardware" }
        ]
    },
    lifecycleStatus: "active"
} as const satisfies CanonicalVendorProduct;

const pricing = {
    schemaVersion: CANONICAL_VENDOR_PRICING_VERSION,
    productIdentity: identity,
    observedAt,
    offers: [
        {
            status: "available",
            priceType: "list",
            audience: { visibility: "public" },
            price: {
                amount: "125.000000",
                currency: {
                    status: "known",
                    currencyCode: "USD"
                }
            },
            priceBasis: {
                kind: "per-package",
                quantity: "1",
                unit: { sourceUnitName: "Box" }
            },
            orderConstraints: {
                orderUnit: { sourceUnitName: "Box" },
                minimumOrderQuantity: "1",
                orderQuantityIncrement: "1"
            },
            terms: {
                taxTreatment: "excluded",
                freightTreatment: "excluded"
            },
            quantityTiers: [
                {
                    minimumQuantity: "1",
                    maximumQuantityExclusive: "10",
                    qualifyingUnit: {
                        sourceUnitName: "Box"
                    },
                    price: {
                        amount: "125.000000",
                        currency: {
                            status: "known",
                            currencyCode: "USD"
                        }
                    },
                    priceBasis: {
                        kind: "per-package",
                        quantity: "1",
                        unit: { sourceUnitName: "Box" }
                    }
                }
            ]
        },
        {
            status: "quote-required",
            priceType: "quoted",
            audience: {
                visibility: "account-restricted"
            },
            terms: {
                taxTreatment: "unknown",
                freightTreatment: "unknown"
            }
        }
    ]
} as const satisfies CanonicalVendorPricingObservation;

const availability = {
    schemaVersion: CANONICAL_VENDOR_AVAILABILITY_VERSION,
    productIdentity: identity,
    observedAt,
    coverage: "aggregate-and-warehouse",
    records: [
        {
            scope: { kind: "aggregate" },
            status: "in-stock",
            stockQuantities: [
                {
                    basis: "available-to-order",
                    quantity: {
                        status: "known",
                        quantity: "500",
                        unit: { sourceUnitName: "Each" }
                    }
                }
            ],
            fulfillmentMethods: ["warehouse-shipment"],
            leadTimes: [
                {
                    stage: "dispatch",
                    duration: {
                        minimum: "1",
                        maximum: "2",
                        unit: "business-days",
                        confidence: "estimated"
                    }
                }
            ],
            scheduleWindows: []
        },
        {
            scope: {
                kind: "warehouse",
                warehouse: {
                    externalWarehouseId: "fixture-warehouse"
                }
            },
            status: "in-stock",
            stockQuantities: [
                {
                    basis: "available-to-order",
                    quantity: {
                        status: "known",
                        quantity: "300",
                        unit: { sourceUnitName: "Each" }
                    }
                }
            ],
            fulfillmentMethods: ["warehouse-shipment"],
            leadTimes: [],
            scheduleWindows: []
        }
    ]
} as const satisfies CanonicalVendorAvailabilityObservation;

const specifications = {
    schemaVersion: CANONICAL_VENDOR_SPECIFICATIONS_VERSION,
    productIdentity: identity,
    observedAt,
    materialProfile: "discrete-component",
    dimensions: [],
    weights: [],
    directionalProperties: [],
    packaging: {
        levels: [
            {
                externalPackageId: "fixture-box",
                packageUnit: box,
                contents: [
                    {
                        kind: "product",
                        quantity: {
                            value: "50",
                            unit: each
                        }
                    }
                ]
            }
        ],
        defaultSellingPackageId: "fixture-box"
    },
    unitRelationships: [
        {
            from: { value: "1", unit: box },
            to: { value: "50", unit: each },
            scope: "package-specific",
            externalPackageId: "fixture-box",
            evidence: [
                { kind: "vendor-package-definition" }
            ]
        }
    ],
    technicalProperties: [
        {
            sourcePropertyName: "Opening angle",
            value: {
                kind: "measurement",
                value: {
                    value: "110",
                    unit: degree
                }
            },
            authority: "manufacturer-reported"
        }
    ]
} as const satisfies CanonicalVendorSpecificationObservation;

const documentation = {
    schemaVersion: CANONICAL_VENDOR_DOCUMENTATION_VERSION,
    productIdentity: identity,
    observedAt,
    manufacturer: {
        identity: {
            name: "OPOSSUM Test Manufacturer",
            partNumber: "FIXTURE-110"
        }
    },
    documents: [
        {
            identity: {
                externalDocumentId: "fixture-installation",
                externalRevisionId: "rev-1"
            },
            kind: "installation-instructions",
            title: "Fixture installation instructions",
            format: { format: "pdf" },
            locator: {
                kind: "vendor-document-id",
                externalDocumentId: "fixture-installation"
            },
            revision: {
                lifecycleStatus: "current",
                revisionLabel: "1"
            },
            applicability: [
                { kind: "product", productIdentity: identity }
            ],
            usage: { access: "public" }
        },
        {
            identity: {
                externalDocumentId: "fixture-cad"
            },
            kind: "cad-model",
            title: "Fixture STEP model",
            format: { format: "step" },
            locator: {
                kind: "request-required"
            },
            revision: {
                lifecycleStatus: "unknown"
            },
            applicability: [
                { kind: "product", productIdentity: identity }
            ],
            usage: { access: "request-required" }
        }
    ],
    complianceClaims: [
        {
            kind: "manufacturer-declaration",
            schemeName: "Fictional fixture declaration",
            reportedStatus: "unknown",
            verificationStatus: "unverified",
            applicability: [
                { kind: "product", productIdentity: identity }
            ],
            supportingDocuments: []
        }
    ]
} as const satisfies CanonicalVendorDocumentationObservation;

test("A01: product schema version", () => {
    assert.equal(product.schemaVersion, "1.0.0");
});

test("A02: pricing schema version", () => {
    assert.equal(pricing.schemaVersion, "1.0.0");
});

test("A03: availability schema version", () => {
    assert.equal(availability.schemaVersion, "1.0.0");
});

test("A04: specifications schema version", () => {
    assert.equal(specifications.schemaVersion, "1.0.0");
});

test("A05: documentation schema version", () => {
    assert.equal(documentation.schemaVersion, "1.0.0");
});

test("B01: demonstration environment retained", () => {
    assert.equal(identity.scope.environment, "demonstration");
});

test("B02: external identity and SKU remain distinct", () => {
    assert.notEqual(identity.externalProductId, identity.vendorSku);
});

test("B03: manufacturer part number retained", () => {
    assert.equal(product.manufacturer.partNumber, "FIXTURE-110");
});

test("B04: product classification retained", () => {
    assert.equal(product.classification.kind, "hardware");
});

test("B05: internal material identity absent", () => {
    assert.equal("materialId" in product, false);
    assert.equal("internalMaterialId" in identity, false);
});

test("C01: decimal precision preserved", () => {
    assert.equal(pricing.offers[0].price.amount, "125.000000");
    assert.equal(typeof pricing.offers[0].price.amount, "string");
});

test("C02: package price basis retained", () => {
    assert.equal(pricing.offers[0].priceBasis.kind, "per-package");
});

test("C03: minimum order retained", () => {
    assert.equal(
        pricing.offers[0].orderConstraints.minimumOrderQuantity,
        "1"
    );
});

test("C04: quote-required offer contains no price", () => {
    assert.equal(pricing.offers[1].status, "quote-required");
    assert.equal("price" in pricing.offers[1], false);
});

test("C05: tax and freight terms remain independent", () => {
    assert.equal(pricing.offers[0].terms.taxTreatment, "excluded");
    assert.equal(pricing.offers[1].terms.freightTreatment, "unknown");
});

test("D01: known currency retained", () => {
    assert.equal(pricing.offers[0].price.currency.currencyCode, "USD");
});

test("D02: unknown currency has no default code", () => {
    const currency: VendorCurrency = {
        status: "unknown"
    };

    assert.equal("currencyCode" in currency, false);
});

test("E01: quantity tier minimum retained", () => {
    assert.equal(
        pricing.offers[0].quantityTiers[0].minimumQuantity,
        "1"
    );
});

test("E02: exclusive upper boundary retained", () => {
    assert.equal(
        pricing.offers[0].quantityTiers[0].maximumQuantityExclusive,
        "10"
    );
});

test("E03: qualifying unit explicitly retained", () => {
    assert.equal(
        pricing.offers[0].quantityTiers[0].qualifyingUnit.sourceUnitName,
        "Box"
    );
});

test("F01: aggregate coverage explicitly identified", () => {
    assert.equal(availability.coverage, "aggregate-and-warehouse");
});

test("F02: aggregate quantity independently represented", () => {
    assert.equal(
        availability.records[0].stockQuantities[0].quantity.quantity,
        "500"
    );
});

test("F03: warehouse quantity independently represented", () => {
    assert.equal(
        availability.records[1].stockQuantities[0].quantity.quantity,
        "300"
    );
});

test("F04: external warehouse identity retained", () => {
    assert.equal(
        availability.records[1].scope.warehouse.externalWarehouseId,
        "fixture-warehouse"
    );
});

test("F05: internal inventory balance absent", () => {
    assert.equal("inventoryBalance" in availability, false);
    assert.equal("reservationId" in availability, false);
});

test("G01: known zero quantity represented", () => {
    const quantity: VendorAvailabilityQuantity = {
        status: "known",
        quantity: "0",
        unit: { sourceUnitName: "Each" }
    };

    assert.equal(quantity.quantity, "0");
});

test("G02: unknown quantity contains no numeric value", () => {
    const quantity: VendorAvailabilityQuantity = {
        status: "unknown",
        reason: "not-reported"
    };

    assert.equal("quantity" in quantity, false);
});

test("H01: dispatch lead-time stage retained", () => {
    assert.equal(availability.records[0].leadTimes[0].stage, "dispatch");
});

test("H02: business-day duration retained", () => {
    assert.equal(
        availability.records[0].leadTimes[0].duration.unit,
        "business-days"
    );
});

test("H03: estimated confidence retained", () => {
    assert.equal(
        availability.records[0].leadTimes[0].duration.confidence,
        "estimated"
    );
});

test("I01: original unit name retained", () => {
    assert.equal(each.sourceUnitName, "Each");
});

test("I02: canonical measurement family retained", () => {
    assert.equal(each.family, "count");
});

test("I03: unknown unit has no canonical code", () => {
    const unit: VendorMeasurementUnit = {
        status: "unknown",
        sourceUnitName: "Unspecified vendor unit"
    };

    assert.equal("canonicalUnitCode" in unit, false);
});

test("I04: opening angle measurement retained", () => {
    assert.equal(
        specifications.technicalProperties[0].value.value.value,
        "110"
    );
});

test("I05: manufacturer authority remains source metadata", () => {
    assert.equal(
        specifications.technicalProperties[0].authority,
        "manufacturer-reported"
    );
    assert.equal("engineeringApproved" in specifications, false);
});

test("J01: package identity retained", () => {
    assert.equal(
        specifications.packaging.levels[0].externalPackageId,
        "fixture-box"
    );
});

test("J02: package contents retained", () => {
    assert.equal(
        specifications.packaging.levels[0].contents[0].quantity.value,
        "50"
    );
});

test("J03: default package reference matches fixture level", () => {
    assert.equal(
        specifications.packaging.defaultSellingPackageId,
        specifications.packaging.levels[0].externalPackageId
    );
});

test("K01: package-specific relationship retained", () => {
    assert.equal(
        specifications.unitRelationships[0].scope,
        "package-specific"
    );
});

test("K02: conversion evidence retained", () => {
    assert.equal(
        specifications.unitRelationships[0].evidence[0].kind,
        "vendor-package-definition"
    );
});

test("K03: relationship retains both quantities", () => {
    assert.equal(specifications.unitRelationships[0].from.value, "1");
    assert.equal(specifications.unitRelationships[0].to.value, "50");
});

test("L01: installation document represented", () => {
    assert.equal(
        documentation.documents[0].kind,
        "installation-instructions"
    );
});

test("L02: STEP format represented", () => {
    assert.equal(documentation.documents[1].format.format, "step");
});

test("L03: external revision retained", () => {
    assert.equal(
        documentation.documents[0].identity.externalRevisionId,
        "rev-1"
    );
});

test("L04: restricted retrieval requirement retained", () => {
    assert.equal(
        documentation.documents[1].locator.kind,
        "request-required"
    );
});

test("L05: document applicability retains product identity", () => {
    assert.deepEqual(
        documentation.documents[0].applicability[0].productIdentity,
        identity
    );
});

test("M01: certification claim remains unverified", () => {
    assert.equal(
        documentation.complianceClaims[0].verificationStatus,
        "unverified"
    );
});

test("M02: internal engineering approval absent", () => {
    assert.equal("engineeringApproved" in documentation, false);
    assert.equal("internalDrawingId" in documentation.documents[0], false);
});

test("N01: pricing identity matches product identity", () => {
    assert.deepEqual(pricing.productIdentity, product.identity);
});

test("N02: availability identity matches product identity", () => {
    assert.deepEqual(availability.productIdentity, product.identity);
});

test("N03: specification identity matches product identity", () => {
    assert.deepEqual(specifications.productIdentity, product.identity);
});

test("N04: documentation identity matches product identity", () => {
    assert.deepEqual(documentation.productIdentity, product.identity);
});

test("N05: manufacturer identity consistent across fixture", () => {
    assert.deepEqual(
        documentation.manufacturer.identity,
        product.manufacturer
    );
});

test("N06: pricing and package source units align in fixture", () => {
    assert.equal(
        pricing.offers[0].priceBasis.unit.sourceUnitName,
        specifications.packaging.levels[0].packageUnit.sourceUnitName
    );
});

test("N07: observation timestamps retained", () => {
    for (const observation of [
        pricing,
        availability,
        specifications,
        documentation
    ]) {
        assert.equal(observation.observedAt, observedAt);
    }
});

test("O01: product JSON round trip", () => {
    assert.deepEqual(JSON.parse(JSON.stringify(product)), product);
});

test("O02: pricing JSON round trip", () => {
    assert.deepEqual(JSON.parse(JSON.stringify(pricing)), pricing);
});

test("O03: availability JSON round trip", () => {
    assert.deepEqual(
        JSON.parse(JSON.stringify(availability)),
        availability
    );
});

test("O04: specifications JSON round trip", () => {
    assert.deepEqual(
        JSON.parse(JSON.stringify(specifications)),
        specifications
    );
});

test("O05: documentation JSON round trip", () => {
    assert.deepEqual(
        JSON.parse(JSON.stringify(documentation)),
        documentation
    );
});