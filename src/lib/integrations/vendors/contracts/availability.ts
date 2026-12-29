/**
 * OPOSSUM CORE
 * Optimized Processes & Smart Management
 *
 * VC.4B.3 - Canonical Vendor Availability Contracts
 *
 * External availability observations only.
 *
 * Vendor stock is not OPOSSUM inventory.
 * Vendor availability does not establish reservations,
 * purchasing authorization or guaranteed fulfillment.
 */

import type {
    CanonicalVendorProductIdentity
} from "./product";

import type {
    VendorDecimalString
} from "./pricing";

export const CANONICAL_VENDOR_AVAILABILITY_VERSION =
    "1.0.0" as const;

/**
 * Availability units are external source units.
 *
 * No automatic conversion to internal inventory units
 * is authorized by this contract.
 */
export interface VendorAvailabilityUnit {
    readonly sourceUnitCode?: string;
    readonly sourceUnitName: string;
}

export type VendorAvailabilityStatus =
    | "in-stock"
    | "low-stock"
    | "out-of-stock"
    | "backorder"
    | "preorder"
    | "made-to-order"
    | "discontinued"
    | "unavailable"
    | "unknown";

/**
 * A reported quantity of zero is different from an
 * unknown or undisclosed quantity.
 */
export type VendorAvailabilityQuantity =
    | {
          readonly status: "known";

          readonly quantity:
              VendorDecimalString;

          readonly unit:
              VendorAvailabilityUnit;
      }
    | {
          readonly status: "unknown";

          readonly reason?:
              | "not-reported"
              | "restricted"
              | "not-applicable"
              | "unrecognized"
              | "unknown";
      };

export type VendorQuantityBasis =
    | "available-to-order"
    | "physical-on-hand"
    | "available-to-promise"
    | "incoming"
    | "vendor-reported"
    | "unknown";

export interface VendorStockQuantity {
    readonly basis:
        VendorQuantityBasis;

    readonly quantity:
        VendorAvailabilityQuantity;
}

export type VendorFulfillmentMethod =
    | "warehouse-shipment"
    | "local-pickup"
    | "drop-shipment"
    | "manufacturer-direct"
    | "made-to-order"
    | "digital-delivery"
    | "other"
    | "unknown";

/**
 * External warehouse identity.
 *
 * A vendor warehouse is not an OPOSSUM inventory
 * location and must not automatically create one.
 */
export interface VendorWarehouseIdentity {
    readonly externalWarehouseId: string;

    readonly name?: string;

    readonly city?: string;

    readonly region?: string;

    readonly postalCode?: string;

    readonly countryCode?: string;
}

export type VendorAvailabilityScope =
    | {
          readonly kind: "aggregate";
      }
    | {
          readonly kind: "warehouse";

          readonly warehouse:
              VendorWarehouseIdentity;
      }
    | {
          readonly kind: "unspecified";
      };

export type VendorDurationUnit =
    | "hours"
    | "calendar-days"
    | "business-days"
    | "calendar-weeks"
    | "unknown";

export type VendorScheduleConfidence =
    | "estimated"
    | "vendor-confirmed"
    | "unknown";

/**
 * Lead-time ranges must retain their original units.
 *
 * Business-day calculations require an appropriate
 * calendar and must not assume calendar-day equivalence.
 */
export interface VendorDurationRange {
    readonly minimum:
        VendorDecimalString;

    readonly maximum?:
        VendorDecimalString;

    readonly unit:
        VendorDurationUnit;

    readonly confidence:
        VendorScheduleConfidence;
}

export type VendorLeadTimeStage =
    | "manufacturing"
    | "replenishment"
    | "order-processing"
    | "dispatch"
    | "transit"
    | "total-fulfillment"
    | "unspecified";

export interface VendorLeadTime {
    readonly stage:
        VendorLeadTimeStage;

    readonly duration:
        VendorDurationRange;

    readonly sourceDescription?: string;
}

/**
 * Dates and timestamps remain distinguishable.
 *
 * Date-only values must not automatically be converted
 * into midnight UTC timestamps.
 */
export type VendorScheduleValue =
    | {
          readonly kind: "date";

          readonly value: string;
      }
    | {
          readonly kind: "timestamp";

          readonly value: string;
      };

export type VendorScheduleEvent =
    | "expected-replenishment"
    | "expected-manufacturing-completion"
    | "expected-dispatch"
    | "expected-delivery"
    | "available-for-pickup";

export interface VendorScheduleWindow {
    readonly event:
        VendorScheduleEvent;

    readonly earliest:
        VendorScheduleValue;

    readonly latest?:
        VendorScheduleValue;

    readonly confidence:
        VendorScheduleConfidence;
}

export type VendorBackorderStatus =
    | "accepted"
    | "not-accepted"
    | "conditional"
    | "unknown";

export interface VendorBackorderInformation {
    readonly status:
        VendorBackorderStatus;

    readonly conditions?: string;

    readonly expectedFulfillment?:
        VendorScheduleWindow;
}

export interface VendorIncomingStock {
    readonly externalShipmentReference?: string;

    readonly quantity:
        VendorAvailabilityQuantity;

    readonly expectedArrival?:
        VendorScheduleWindow;
}

/**
 * Fulfillment destination affects shipping estimates.
 *
 * This contract does not authorize transmitting
 * customer addresses or personal information.
 */
export interface VendorFulfillmentDestination {
    readonly countryCode?: string;

    readonly region?: string;

    readonly postalCode?: string;
}

export interface VendorAvailabilityRecord {
    readonly scope:
        VendorAvailabilityScope;

    readonly status:
        VendorAvailabilityStatus;

    readonly stockQuantities:
        readonly VendorStockQuantity[];

    readonly fulfillmentMethods:
        readonly VendorFulfillmentMethod[];

    readonly leadTimes:
        readonly VendorLeadTime[];

    readonly scheduleWindows:
        readonly VendorScheduleWindow[];

    readonly incomingStock?:
        readonly VendorIncomingStock[];

    readonly backorder?:
        VendorBackorderInformation;

    readonly sourceStatus?: string;

    readonly sourceUpdatedAt?: string;
}

/**
 * Aggregate and warehouse quantities may overlap.
 *
 * They must not be summed unless coverage and
 * non-overlap have been independently established.
 */
export type VendorAvailabilityCoverage =
    | "aggregate-only"
    | "warehouse-only"
    | "aggregate-and-warehouse"
    | "unspecified";

export interface CanonicalVendorAvailabilityObservation {
    readonly schemaVersion:
        typeof CANONICAL_VENDOR_AVAILABILITY_VERSION;

    readonly productIdentity:
        CanonicalVendorProductIdentity;

    readonly observedAt: string;

    readonly validUntil?: string;

    readonly coverage:
        VendorAvailabilityCoverage;

    readonly requestedQuantity?:
        VendorAvailabilityQuantity;

    readonly destination?:
        VendorFulfillmentDestination;

    readonly records:
        readonly VendorAvailabilityRecord[];
}

/**
 * Future fulfillment evaluation must consider
 * quantity, unit compatibility, observation freshness
 * and delivery requirements.
 *
 * No evaluation algorithm is implemented here.
 */
export type VendorFulfillmentEvaluationStatus =
    | "potentially-fulfillable"
    | "insufficient-quantity"
    | "quantity-unknown"
    | "unit-conversion-required"
    | "backorder-required"
    | "made-to-order-required"
    | "delivery-date-unknown"
    | "delivery-window-incompatible"
    | "availability-expired"
    | "availability-unknown"
    | "unavailable"
    | "insufficient-information";