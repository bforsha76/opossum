import {
    CANONICAL_VENDOR_AVAILABILITY_VERSION,
    type CanonicalVendorAvailabilityObservation,
    type VendorAvailabilityQuantity,
    type VendorAvailabilityRecord,
    type VendorAvailabilityScope,
    type VendorAvailabilityUnit,
    type VendorDurationRange,
    type VendorScheduleValue,
    type VendorScheduleWindow,
    type VendorWarehouseIdentity,
} from "../contracts/availability";
import type { VendorCatalogScope } from "../contracts/product";
import {
    compareVendorDecimals,
    optionalVendorField as optional,
    requiredVendorField as required,
    rejectVendorValue,
    validateVendorPayload,
    vendorArray,
    vendorDate,
    vendorDecimal,
    vendorEnum,
    vendorIdentifier,
    vendorLiteral,
    vendorObject,
    vendorPath,
    vendorText,
    vendorTimestamp,
    type VendorDecoder,
    type VendorValidationPath,
    type VendorValidationResult,
} from "./core";
import { compareVendorTimestampInstants } from "./pricing";
import { createVendorProductIdentityDecoder } from "./product";

export const VENDOR_AVAILABILITY_VALIDATION_VERSION = "1.0.0" as const;

export const VENDOR_AVAILABILITY_VALIDATION_LIMITS = Object.freeze({
    records: 256,
    stockQuantities: 64,
    fulfillmentMethods: 32,
    leadTimes: 64,
    scheduleWindows: 128,
    incomingStock: 256,
    nameLength: 512,
    textLength: 4096,
});

const nonnegative = vendorDecimal();
const name = vendorText({ maximumLength: VENDOR_AVAILABILITY_VALIDATION_LIMITS.nameLength });
const text = vendorText({ maximumLength: VENDOR_AVAILABILITY_VALIDATION_LIMITS.textLength });
const confidence = vendorEnum(["estimated", "vendor-confirmed", "unknown"]);

function readTag<T extends string>(
    value: unknown,
    path: VendorValidationPath,
    key: "kind" | "status",
    values: readonly T[],
): T {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    const tagPath = vendorPath(path, key);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) {
        return rejectVendorValue("MISSING_FIELD", tagPath);
    }
    if (!descriptor.enumerable || !("value" in descriptor)) {
        return rejectVendorValue("INVALID_PAYLOAD", tagPath);
    }
    return vendorEnum(values)(descriptor.value, tagPath);
}

export const vendorAvailabilityUnitDecoder: VendorDecoder<VendorAvailabilityUnit> = vendorObject({
    sourceUnitCode: optional(vendorIdentifier),
    sourceUnitName: required(name),
});

const knownQuantity = vendorObject({
    status: required(vendorLiteral("known")),
    quantity: required(nonnegative),
    unit: required(vendorAvailabilityUnitDecoder),
});
const unknownQuantity = vendorObject({
    status: required(vendorLiteral("unknown")),
    reason: optional(vendorEnum(["not-reported", "restricted", "not-applicable", "unrecognized", "unknown"])),
});

/** Explicit zero and explicit unknown remain different observations. */
export const vendorAvailabilityQuantityDecoder: VendorDecoder<VendorAvailabilityQuantity> = (value, path) =>
    readTag(value, path, "status", ["known", "unknown"]) === "known"
        ? knownQuantity(value, path)
        : unknownQuantity(value, path);

const stock = vendorObject({
    basis: required(vendorEnum([
        "available-to-order", "physical-on-hand", "available-to-promise",
        "incoming", "vendor-reported", "unknown",
    ])),
    quantity: required(vendorAvailabilityQuantityDecoder),
});

/** Syntax only. No claim that an assigned country code has been verified. */
const countryCode: VendorDecoder<string> = (value, path) => {
    if (typeof value !== "string") {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    if (value.length !== 2 || !/^[A-Z]{2}$/u.test(value)) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return value;
};

export const vendorWarehouseIdentityDecoder: VendorDecoder<VendorWarehouseIdentity> = vendorObject({
    externalWarehouseId: required(vendorIdentifier),
    name: optional(name),
    city: optional(name),
    region: optional(name),
    postalCode: optional(vendorText({ maximumLength: 64 })),
    countryCode: optional(countryCode),
});

const aggregate = vendorObject({ kind: required(vendorLiteral("aggregate")) });
const warehouse = vendorObject({
    kind: required(vendorLiteral("warehouse")),
    warehouse: required(vendorWarehouseIdentityDecoder),
});
const unspecified = vendorObject({ kind: required(vendorLiteral("unspecified")) });

export const vendorAvailabilityScopeDecoder: VendorDecoder<VendorAvailabilityScope> = (value, path) => {
    const kind = readTag(value, path, "kind", ["aggregate", "warehouse", "unspecified"]);
    if (kind === "aggregate") {
        return aggregate(value, path);
    }
    return kind === "warehouse" ? warehouse(value, path) : unspecified(value, path);
};

const durationShape = vendorObject({
    minimum: required(nonnegative),
    maximum: optional(nonnegative),
    unit: required(vendorEnum(["hours", "calendar-days", "business-days", "calendar-weeks", "unknown"])),
    confidence: required(confidence),
});

export const vendorDurationRangeDecoder: VendorDecoder<VendorDurationRange> = (value, path) => {
    const result = durationShape(value, path);
    if (result.maximum !== undefined && compareVendorDecimals(result.minimum, result.maximum) > 0) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "maximum"));
    }
    return result;
};

const leadTime = vendorObject({
    stage: required(vendorEnum([
        "manufacturing", "replenishment", "order-processing", "dispatch",
        "transit", "total-fulfillment", "unspecified",
    ])),
    duration: required(vendorDurationRangeDecoder),
    sourceDescription: optional(text),
});

const dateValue = vendorObject({
    kind: required(vendorLiteral("date")),
    value: required(vendorDate),
});
const timestampValue = vendorObject({
    kind: required(vendorLiteral("timestamp")),
    value: required(vendorTimestamp),
});

export const vendorScheduleValueDecoder: VendorDecoder<VendorScheduleValue> = (value, path) =>
    readTag(value, path, "kind", ["date", "timestamp"]) === "date"
        ? dateValue(value, path)
        : timestampValue(value, path);

const windowShape = vendorObject({
    event: required(vendorEnum([
        "expected-replenishment", "expected-manufacturing-completion",
        "expected-dispatch", "expected-delivery", "available-for-pickup",
    ])),
    earliest: required(vendorScheduleValueDecoder),
    latest: optional(vendorScheduleValueDecoder),
    confidence: required(confidence),
});

export const vendorScheduleWindowDecoder: VendorDecoder<VendorScheduleWindow> = (value, path) => {
    const result = windowShape(value, path);
    if (result.latest !== undefined) {
        const earliest = result.earliest;
        const latest = result.latest;
        if (earliest.kind !== latest.kind ||
            (earliest.kind === "date"
                ? earliest.value > latest.value
                : compareVendorTimestampInstants(earliest.value, latest.value) > 0)) {
            return rejectVendorValue("CONFLICT", vendorPath(path, "latest"));
        }
    }
    return result;
};

const backorder = vendorObject({
    status: required(vendorEnum(["accepted", "not-accepted", "conditional", "unknown"])),
    conditions: optional(text),
    expectedFulfillment: optional(vendorScheduleWindowDecoder),
});

const incomingStock = vendorObject({
    externalShipmentReference: optional(vendorIdentifier),
    quantity: required(vendorAvailabilityQuantityDecoder),
    expectedArrival: optional(vendorScheduleWindowDecoder),
});

// The canonical contract allows only coarse destination fields. This is
// not permission to transmit destination data to any third party.
const destination = vendorObject({
    countryCode: optional(countryCode),
    region: optional(name),
    postalCode: optional(vendorText({ maximumLength: 64 })),
});

export const vendorAvailabilityRecordDecoder: VendorDecoder<VendorAvailabilityRecord> = vendorObject({
    scope: required(vendorAvailabilityScopeDecoder),
    status: required(vendorEnum([
        "in-stock", "low-stock", "out-of-stock", "backorder", "preorder",
        "made-to-order", "discontinued", "unavailable", "unknown",
    ])),
    stockQuantities: required(vendorArray(stock, VENDOR_AVAILABILITY_VALIDATION_LIMITS.stockQuantities)),
    fulfillmentMethods: required(vendorArray(vendorEnum([
        "warehouse-shipment", "local-pickup", "drop-shipment", "manufacturer-direct",
        "made-to-order", "digital-delivery", "other", "unknown",
    ]), VENDOR_AVAILABILITY_VALIDATION_LIMITS.fulfillmentMethods)),
    leadTimes: required(vendorArray(leadTime, VENDOR_AVAILABILITY_VALIDATION_LIMITS.leadTimes)),
    scheduleWindows: required(vendorArray(vendorScheduleWindowDecoder, VENDOR_AVAILABILITY_VALIDATION_LIMITS.scheduleWindows)),
    incomingStock: optional(vendorArray(incomingStock, VENDOR_AVAILABILITY_VALIDATION_LIMITS.incomingStock)),
    backorder: optional(backorder),
    sourceStatus: optional(text),
    sourceUpdatedAt: optional(vendorTimestamp),
});

/**
 * Verify that declared coverage agrees with concrete scope records.
 * No aggregate and warehouse quantity is summed, converted, or inferred.
 * Empty records remain a valid empty observation, regardless of coverage.
 * Multiple unspecified records have no concrete identity and are retained.
 */
function validateCoverage(
    observation: CanonicalVendorAvailabilityObservation,
    path: VendorValidationPath,
): void {
    let hasAggregate = false;
    const warehouseIds = new Set<string>();

    for (const [index, record] of observation.records.entries()) {
        const scopePath = vendorPath(vendorPath(vendorPath(path, "records"), index), "scope");
        const scope = record.scope;
        const coverage = observation.coverage;
        if ((coverage === "aggregate-only" && scope.kind !== "aggregate") ||
            (coverage === "warehouse-only" && scope.kind !== "warehouse") ||
            (coverage === "aggregate-and-warehouse" && scope.kind === "unspecified")) {
            return rejectVendorValue("CONFLICT", scopePath);
        }

        if (scope.kind === "aggregate") {
            if (hasAggregate) {
                return rejectVendorValue("CONFLICT", scopePath);
            }
            hasAggregate = true;
        } else if (scope.kind === "warehouse") {
            const id = scope.warehouse.externalWarehouseId;
            if (warehouseIds.has(id)) {
                return rejectVendorValue("CONFLICT", vendorPath(vendorPath(scopePath, "warehouse"), "externalWarehouseId"));
            }
            warehouseIds.add(id);
        }
    }

    if (observation.records.length > 0 && observation.coverage === "aggregate-and-warehouse" &&
        (!hasAggregate || warehouseIds.size === 0)) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "coverage"));
    }
}

/** Canonical observational data only; no stock posting or scheduling. */
export function createVendorAvailabilityDecoder(
    expectedScope: VendorCatalogScope,
): VendorDecoder<CanonicalVendorAvailabilityObservation> {
    const shape = vendorObject({
        schemaVersion: required(vendorLiteral(CANONICAL_VENDOR_AVAILABILITY_VERSION)),
        productIdentity: required(createVendorProductIdentityDecoder(expectedScope)),
        observedAt: required(vendorTimestamp),
        validUntil: optional(vendorTimestamp),
        coverage: required(vendorEnum(["aggregate-only", "warehouse-only", "aggregate-and-warehouse", "unspecified"])),
        requestedQuantity: optional(vendorAvailabilityQuantityDecoder),
        destination: optional(destination),
        records: required(vendorArray(vendorAvailabilityRecordDecoder, VENDOR_AVAILABILITY_VALIDATION_LIMITS.records)),
    });

    return (value, path) => {
        const result = shape(value, path);
        validateCoverage(result, path);
        // An already expired source observation is still valid historical
        // evidence. Freshness evaluation and fulfillment are separate.
        return result;
    };
}

export function validateCanonicalVendorAvailability(
    value: unknown,
    expectedScope: VendorCatalogScope,
): VendorValidationResult<CanonicalVendorAvailabilityObservation> {
    return validateVendorPayload(value, createVendorAvailabilityDecoder(expectedScope));
}
