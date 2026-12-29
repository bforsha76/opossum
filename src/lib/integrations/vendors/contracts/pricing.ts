/**
 * OPOSSUM CORE
 * Optimized Processes & Smart Management
 *
 * VC.4B.2 - Canonical Vendor Pricing Contracts
 *
 * External pricing observations only.
 *
 * No purchasing authorization, estimate revision,
 * currency conversion or operational persistence.
 */

import type {
    CanonicalVendorProductIdentity
} from "./product";

export const CANONICAL_VENDOR_PRICING_VERSION =
    "1.0.0" as const;

/**
 * Decimal values must preserve their source precision.
 *
 * Runtime syntax, range and precision validation
 * will be established in subsequent phases.
 */
export type VendorDecimalString = string;

/**
 * Known currency codes require subsequent runtime
 * validation against an approved currency vocabulary.
 *
 * Unknown currency must never default to USD.
 */
export type VendorCurrency =
    | {
          readonly status: "known";
          readonly currencyCode: string;
      }
    | {
          readonly status: "unknown";
          readonly sourceValue?: string;
      };

export interface VendorMonetaryAmount {
    readonly amount: VendorDecimalString;
    readonly currency: VendorCurrency;
}

export type VendorPriceType =
    | "list"
    | "public-sale"
    | "account"
    | "contract"
    | "promotional"
    | "quoted"
    | "quantity-tier"
    | "unknown";

export type VendorPricingVisibility =
    | "public"
    | "account-restricted"
    | "contract-restricted"
    | "unknown";

export type VendorPriceStatus =
    | "available"
    | "quote-required"
    | "unavailable"
    | "unknown";

/**
 * Pricing units remain external source values.
 *
 * They must not automatically become internal
 * OPOSSUM inventory or estimating units.
 */
export interface VendorPricingUnit {
    readonly sourceUnitCode?: string;
    readonly sourceUnitName: string;
}

export type VendorPriceBasisKind =
    | "per-unit"
    | "per-package"
    | "per-length"
    | "per-area"
    | "per-volume"
    | "per-weight"
    | "per-service"
    | "other"
    | "unknown";

/**
 * Example:
 *
 * A price of 45.00 USD for 100 individual fasteners
 * may use a basis quantity of "100" with an each unit.
 *
 * No automatic conversion is performed.
 */
export interface VendorPriceBasis {
    readonly kind: VendorPriceBasisKind;

    readonly quantity:
        VendorDecimalString;

    readonly unit:
        VendorPricingUnit;
}

export interface VendorOrderConstraints {
    readonly orderUnit:
        VendorPricingUnit;

    readonly minimumOrderQuantity?:
        VendorDecimalString;

    readonly maximumOrderQuantity?:
        VendorDecimalString;

    readonly orderQuantityIncrement?:
        VendorDecimalString;
}

export interface VendorPricingValidity {
    readonly effectiveFrom?: string;
    readonly effectiveUntil?: string;
}

export type VendorTaxTreatment =
    | "included"
    | "excluded"
    | "not-applicable"
    | "unknown";

export type VendorFreightTreatment =
    | "included"
    | "excluded"
    | "conditional"
    | "not-applicable"
    | "unknown";

export interface VendorPricingTerms {
    readonly taxTreatment:
        VendorTaxTreatment;

    readonly freightTreatment:
        VendorFreightTreatment;
}

/**
 * Account identifiers are opaque references.
 *
 * Credentials, authentication tokens and payment
 * information must never be stored in pricing records.
 */
export interface VendorPricingAudience {
    readonly visibility:
        VendorPricingVisibility;

    readonly externalAccountReference?: string;

    readonly externalContractReference?: string;
}

export interface VendorDiscountInformation {
    readonly description?: string;

    readonly percentage?:
        VendorDecimalString;

    readonly referencePrice?:
        VendorMonetaryAmount;
}

/**
 * Quantity thresholds are expressed in an explicit
 * qualifying unit.
 *
 * Runtime validation must reject overlapping,
 * contradictory or otherwise invalid tiers.
 */
export interface VendorQuantityPriceTier {
    readonly minimumQuantity:
        VendorDecimalString;

    readonly maximumQuantityExclusive?:
        VendorDecimalString;

    readonly qualifyingUnit:
        VendorPricingUnit;

    readonly price:
        VendorMonetaryAmount;

    readonly priceBasis:
        VendorPriceBasis;
}

export interface VendorPriceOfferBase {
    readonly externalOfferId?: string;

    readonly priceType:
        VendorPriceType;

    readonly audience:
        VendorPricingAudience;

    readonly validity?:
        VendorPricingValidity;

    readonly orderConstraints?:
        VendorOrderConstraints;

    readonly terms:
        VendorPricingTerms;
}

/**
 * A zero-valued price is not equivalent to an
 * unavailable or unknown price.
 *
 * Non-available offers intentionally cannot contain
 * a monetary amount under this contract.
 */
export type CanonicalVendorPriceOffer =
    | (
        VendorPriceOfferBase & {
            readonly status: "available";

            readonly price:
                VendorMonetaryAmount;

            readonly priceBasis:
                VendorPriceBasis;

            readonly quantityTiers?:
                readonly VendorQuantityPriceTier[];

            readonly discount?:
                VendorDiscountInformation;
        }
    )
    | (
        VendorPriceOfferBase & {
            readonly status:
                Exclude<VendorPriceStatus, "available">;

            readonly reason?: string;

            readonly price?: never;
            readonly priceBasis?: never;
            readonly quantityTiers?: never;
            readonly discount?: never;
        }
    );

/**
 * An external pricing observation is not an internal
 * supplier quotation or approved estimate price.
 *
 * Provenance, observation identity, replay protection
 * and persistence are established separately.
 */
export interface CanonicalVendorPricingObservation {
    readonly schemaVersion:
        typeof CANONICAL_VENDOR_PRICING_VERSION;

    readonly productIdentity:
        CanonicalVendorProductIdentity;

    readonly observedAt: string;

    readonly sourceUpdatedAt?: string;

    readonly offers:
        readonly CanonicalVendorPriceOffer[];
}

/**
 * Future price comparison must distinguish compatible
 * price bases, currencies and commercial terms.
 *
 * No comparison algorithm is implemented here.
 */
export type VendorPriceComparisonStatus =
    | "comparable"
    | "currency-mismatch"
    | "currency-unknown"
    | "unit-mismatch"
    | "unit-conversion-required"
    | "price-unavailable"
    | "quantity-ineligible"
    | "pricing-expired"
    | "terms-incompatible"
    | "insufficient-information";