/**
 * Compile-time rejection tests.
 *
 * This file must be checked by TypeScript but must
 * not be executed by the runtime test runner.
 *
 * An unused @ts-expect-error directive is a failure.
 */

import type {
    CanonicalVendorProductIdentity,
    CanonicalVendorProductKind
} from "../../../src/lib/integrations/vendors/contracts/product";

import type {
    VendorCurrency,
    VendorDecimalString,
    VendorMonetaryAmount,
    CanonicalVendorPriceOffer
} from "../../../src/lib/integrations/vendors/contracts/pricing";

import type {
    VendorAvailabilityQuantity,
    VendorAvailabilityScope,
    VendorDurationUnit
} from "../../../src/lib/integrations/vendors/contracts/availability";

import type {
    VendorMeasurementUnit,
    VendorPackageContent,
    VendorDimensionBasis
} from "../../../src/lib/integrations/vendors/contracts/specifications";

import type {
    VendorComplianceClaim,
    VendorDocumentLocator,
    VendorDocumentApplicability
} from "../../../src/lib/integrations/vendors/contracts/documentation";

export function rejectInvalidContracts(
    identity: CanonicalVendorProductIdentity
): void {

    // @ts-expect-error: External identity is readonly.
    identity.externalProductId = "replacement";

    // @ts-expect-error: Unsupported connector environment.
    const environment: CanonicalVendorProductIdentity["scope"]["environment"] = "live";

    // @ts-expect-error: Unsupported product classification.
    const kind: CanonicalVendorProductKind = "invented-category";

    // @ts-expect-error: Decimal values must be strings.
    const decimal: VendorDecimalString = 125.5;

    // @ts-expect-error: Known currency requires a code.
    const missingCurrency: VendorCurrency = { status: "known" };

    // @ts-expect-error: Unknown currency cannot contain a currency code.
    const unknownCurrency: VendorCurrency = { status: "unknown", currencyCode: "USD" };

    // @ts-expect-error: Monetary amount cannot be a number.
    const amount: VendorMonetaryAmount = { amount: 12.5, currency: { status: "known", currencyCode: "USD" } };

    // @ts-expect-error: Quote-required offers cannot contain a price.
    const quote: CanonicalVendorPriceOffer = { status: "quote-required", priceType: "quoted", audience: { visibility: "public" }, terms: { taxTreatment: "unknown", freightTreatment: "unknown" }, price: { amount: "12", currency: { status: "known", currencyCode: "USD" } } };

    // @ts-expect-error: Available offers require price and price basis.
    const available: CanonicalVendorPriceOffer = { status: "available", priceType: "list", audience: { visibility: "public" }, terms: { taxTreatment: "unknown", freightTreatment: "unknown" } };

    // @ts-expect-error: Known stock requires a quantity and unit.
    const stock: VendorAvailabilityQuantity = { status: "known" };

    // @ts-expect-error: Unknown stock cannot include a quantity.
    const unknownStock: VendorAvailabilityQuantity = { status: "unknown", quantity: "0" };

    // @ts-expect-error: Warehouse scope requires warehouse identity.
    const warehouse: VendorAvailabilityScope = { kind: "warehouse" };

    // @ts-expect-error: Duration unit is not supported.
    const duration: VendorDurationUnit = "fortnights";

    // @ts-expect-error: Recognized units require canonical information.
    const unit: VendorMeasurementUnit = { status: "recognized", sourceUnitName: "Each" };

    // @ts-expect-error: Unknown units cannot claim a canonical code.
    const unknownUnit: VendorMeasurementUnit = { status: "unknown", canonicalUnitCode: "each" };

    // @ts-expect-error: Nested packages require a package reference.
    const packageContent: VendorPackageContent = { kind: "nested-package", quantity: "2" };

    // @ts-expect-error: Engineering approval is not a dimension basis.
    const dimensionBasis: VendorDimensionBasis = "engineering-approved";

    // @ts-expect-error: URL locator requires a URL.
    const locator: VendorDocumentLocator = { kind: "external-url" };

    // @ts-expect-error: Product applicability requires product identity.
    const applicability: VendorDocumentApplicability = { kind: "product" };

    // @ts-expect-error: External certification cannot claim verification.
    const verification: VendorComplianceClaim["verificationStatus"] = "verified";

    void [
        environment,
        kind,
        decimal,
        missingCurrency,
        unknownCurrency,
        amount,
        quote,
        available,
        stock,
        unknownStock,
        warehouse,
        duration,
        unit,
        unknownUnit,
        packageContent,
        dimensionBasis,
        locator,
        applicability,
        verification
    ];
}