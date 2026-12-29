import assert from "node:assert/strict";
import { test } from "node:test";
import {
    CANONICAL_VENDOR_AVAILABILITY_VERSION,
    type CanonicalVendorAvailabilityObservation,
    type VendorAvailabilityQuantity,
    type VendorAvailabilityRecord,
    type VendorScheduleWindow,
} from "../../../src/lib/integrations/vendors/contracts/availability";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import {
    validateVendorPayload,
    type VendorValidationCode,
    type VendorValidationResult,
} from "../../../src/lib/integrations/vendors/validation/core";
import {
    createVendorAvailabilityDecoder,
    validateCanonicalVendorAvailability as validate,
    vendorAvailabilityQuantityDecoder as quantity,
    vendorAvailabilityScopeDecoder as availabilityScope,
    vendorDurationRangeDecoder as duration,
    vendorScheduleValueDecoder as scheduleValue,
    vendorScheduleWindowDecoder as scheduleWindow,
    VENDOR_AVAILABILITY_VALIDATION_LIMITS as limits,
} from "../../../src/lib/integrations/vendors/validation/availability";

const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a",
    connectionId: "connection-a",
    connectorId: "fixture-vendor",
    environment: "demonstration",
    catalogNamespace: "hardware",
});
const each = { sourceUnitCode: "EA", sourceUnitName: "Each" } as const;
function known(value = "500"): VendorAvailabilityQuantity {
    return { status: "known", quantity: value, unit: each };
}
function window(): VendorScheduleWindow {
    return {
        event: "expected-delivery",
        earliest: { kind: "date", value: "2027-01-05" },
        latest: { kind: "date", value: "2027-01-07" },
        confidence: "estimated",
    };
}
function record(): VendorAvailabilityRecord {
    return {
        scope: { kind: "aggregate" },
        status: "in-stock",
        stockQuantities: [{ basis: "available-to-order", quantity: known() }],
        fulfillmentMethods: ["warehouse-shipment"],
        leadTimes: [{
            stage: "dispatch",
            duration: { minimum: "1", maximum: "2", unit: "business-days", confidence: "estimated" },
        }],
        scheduleWindows: [window()],
    };
}
function warehouse(id = "0001"): VendorAvailabilityRecord {
    return {
        ...record(),
        scope: { kind: "warehouse", warehouse: { externalWarehouseId: id, name: "Fixture Warehouse" } },
        stockQuantities: [{ basis: "available-to-order", quantity: known("300") }],
    };
}
function fixture(): CanonicalVendorAvailabilityObservation {
    return {
        schemaVersion: CANONICAL_VENDOR_AVAILABILITY_VERSION,
        productIdentity: { scope, externalProductId: "00042" },
        observedAt: "2026-12-26T17:00:00Z",
        coverage: "aggregate-only",
        records: [record()],
    };
}
function withRecord(input: unknown): VendorValidationResult<CanonicalVendorAvailabilityObservation> {
    return validate({ ...fixture(), records: [input] }, scope);
}
function accepted<T>(result: VendorValidationResult<T>): T {
    assert.equal(result.ok, true);
    if (!result.ok) {
        throw new Error("Expected accepted fixture");
    }
    return result.data;
}
function rejected<T>(result: VendorValidationResult<T>, code: VendorValidationCode, path = ""): void {
    assert.deepEqual(result, { ok: false, issue: { code, path } });
}
const r = "/records/0";

test("A01: complete aggregate observation accepted", () => {
    assert.deepEqual(accepted(validate(fixture(), scope)), fixture());
});
test("A02: canonical version enforced", () => {
    rejected(validate({ ...fixture(), schemaVersion: "2.0.0" }, scope), "INVALID_VALUE", "/schemaVersion");
});
test("A03: product scope bound to trusted connection", () => {
    const input = fixture();
    rejected(validate({ ...input, productIdentity: { ...input.productIdentity, scope: { ...scope, connectionId: "other" } } }, scope), "SCOPE_MISMATCH", "/productIdentity/scope");
});
test("A04: internal inventory adjustment fields rejected", () => {
    rejected(validate({ ...fixture(), inventoryAdjustment: 100 }, scope), "UNKNOWN_FIELD");
});
test("A05: zero known quantity is explicitly retained", () => {
    assert.deepEqual(accepted(validateVendorPayload(known("0.00"), quantity)), known("0.00"));
});
test("A06: unknown quantity has no implied zero", () => {
    const input = { status: "unknown", reason: "restricted" };
    const output = accepted(validateVendorPayload(input, quantity));
    assert.deepEqual(output, input);
    assert.equal(Object.hasOwn(output, "quantity"), false);
});
test("A07: unknown quantity reason may be absent", () => {
    assert.deepEqual(accepted(validateVendorPayload({ status: "unknown" }, quantity)), { status: "unknown" });
});
test("A08: unknown quantity cannot provide a numeric value", () => {
    rejected(validateVendorPayload({ status: "unknown", quantity: "0" }, quantity), "UNKNOWN_FIELD");
});
test("A09: known quantity requires source unit", () => {
    rejected(validateVendorPayload({ status: "known", quantity: "1" }, quantity), "MISSING_FIELD", "/unit");
});
test("A10: known quantity requires decimal string, not binary number", () => {
    rejected(validateVendorPayload({ status: "known", quantity: 1.5, unit: each }, quantity), "INVALID_TYPE", "/quantity");
});
test("A11: negative stock rejected", () => {
    rejected(validateVendorPayload(known("-1"), quantity), "OUT_OF_RANGE", "/quantity");
});
test("A12: stock decimal precision preserved", () => {
    assert.deepEqual(accepted(validateVendorPayload(known("000012.500000"), quantity)), known("000012.500000"));
});
test("A13: excess source decimal precision rejected", () => {
    rejected(validateVendorPayload(known("0." + "1".repeat(19)), quantity), "OUT_OF_RANGE", "/quantity");
});
test("A14: unknown reason must be canonical", () => {
    rejected(validateVendorPayload({ status: "unknown", reason: "random" }, quantity), "INVALID_VALUE", "/reason");
});
test("A15: source unit code optional but name required", () => {
    const input = { status: "known", quantity: "10", unit: { sourceUnitName: "Sheet" } };
    assert.deepEqual(accepted(validateVendorPayload(input, quantity)), input);
    rejected(validateVendorPayload({ ...input, unit: {} }, quantity), "MISSING_FIELD", "/unit/sourceUnitName");
});
test("A16: source unit cannot claim internal unit identity", () => {
    rejected(validateVendorPayload({ status: "known", quantity: "1", unit: { ...each, internalUnitId: "internal" } }, quantity), "UNKNOWN_FIELD", "/unit");
});
test("A17: multiple stock bases preserved, not summed", () => {
    const stockQuantities = [
        { basis: "physical-on-hand", quantity: known("500") },
        { basis: "available-to-order", quantity: known("200") },
        { basis: "incoming", quantity: known("1000") },
    ];
    assert.deepEqual(accepted(withRecord({ ...record(), stockQuantities })).records[0].stockQuantities, stockQuantities);
});
test("A18: invalid stock quantity basis rejected", () => {
    rejected(withRecord({ ...record(), stockQuantities: [{ basis: "inventory", quantity: known() }] }), "INVALID_VALUE", r + "/stockQuantities/0/basis");
});
test("A19: external stock states remain independent from basis", () => {
    const input = { ...record(), status: "out-of-stock", stockQuantities: [{ basis: "incoming", quantity: known("25") }] };
    assert.deepEqual(accepted(withRecord(input)).records[0], input);
});
test("A20: unsupported external inventory status rejected", () => {
    rejected(withRecord({ ...record(), status: "reserved" }), "INVALID_VALUE", r + "/status");
});
test("A21: requested quantity may be explicitly unknown", () => {
    const requestedQuantity = { status: "unknown", reason: "not-reported" };
    assert.deepEqual(accepted(validate({ ...fixture(), requestedQuantity }, scope)).requestedQuantity, requestedQuantity);
});
test("A22: requested quantity preserved without conversion", () => {
    assert.deepEqual(accepted(validate({ ...fixture(), requestedQuantity: known("10.5") }, scope)).requestedQuantity, known("10.5"));
});
test("A23: aggregate scope cannot include a warehouse", () => {
    rejected(validateVendorPayload({ kind: "aggregate", warehouse: { externalWarehouseId: "1" } }, availabilityScope), "UNKNOWN_FIELD");
});
test("A24: warehouse scope requires warehouse identity", () => {
    rejected(validateVendorPayload({ kind: "warehouse" }, availabilityScope), "MISSING_FIELD", "/warehouse");
});
test("A25: warehouse ID remains opaque", () => {
    const input = { kind: "warehouse", warehouse: { externalWarehouseId: "000AbC" } };
    assert.deepEqual(accepted(validateVendorPayload(input, availabilityScope)), input);
});
test("A26: warehouse cannot assert internal inventory location", () => {
    rejected(validateVendorPayload({ kind: "warehouse", warehouse: { externalWarehouseId: "1", internalLocationId: "location" } }, availabilityScope), "UNKNOWN_FIELD", "/warehouse");
});
test("A27: warehouse metadata preserves source postal code", () => {
    const input = { kind: "warehouse", warehouse: { externalWarehouseId: "1", countryCode: "US", region: "TX", city: "Austin", postalCode: "00123" } };
    assert.deepEqual(accepted(validateVendorPayload(input, availabilityScope)), input);
});
test("A28: country code syntax not silently repaired", () => {
    rejected(validateVendorPayload({ kind: "warehouse", warehouse: { externalWarehouseId: "1", countryCode: "us" } }, availabilityScope), "INVALID_FORMAT", "/warehouse/countryCode");
});
test("A29: aggregate-and-warehouse records preserved without adding quantities", () => {
    const input = { ...fixture(), coverage: "aggregate-and-warehouse", records: [record(), warehouse()] };
    assert.deepEqual(accepted(validate(input, scope)), input);
});
test("A30: warehouse-only coverage validates concrete warehouse records", () => {
    const input = { ...fixture(), coverage: "warehouse-only", records: [warehouse("A"), warehouse("B")] };
    assert.deepEqual(accepted(validate(input, scope)), input);
});
test("A31: aggregate-only coverage rejects warehouse record", () => {
    rejected(validate({ ...fixture(), records: [warehouse()] }, scope), "CONFLICT", r + "/scope");
});
test("A32: warehouse-only coverage rejects aggregate record", () => {
    rejected(validate({ ...fixture(), coverage: "warehouse-only" }, scope), "CONFLICT", r + "/scope");
});
test("A33: aggregate-and-warehouse requires both when nonempty", () => {
    rejected(validate({ ...fixture(), coverage: "aggregate-and-warehouse" }, scope), "CONFLICT", "/coverage");
});
test("A34: duplicate concrete warehouse identity rejected", () => {
    rejected(validate({ ...fixture(), coverage: "warehouse-only", records: [warehouse("1"), warehouse("1")] }, scope), "CONFLICT", "/records/1/scope/warehouse/externalWarehouseId");
});
test("A35: duplicate aggregate record rejected", () => {
    rejected(validate({ ...fixture(), records: [record(), record()] }, scope), "CONFLICT", "/records/1/scope");
});
test("A36: unspecified coverage never creates a concrete scope", () => {
    const unspecified = { ...record(), scope: { kind: "unspecified" } };
    const input = { ...fixture(), coverage: "unspecified", records: [unspecified, unspecified] };
    assert.deepEqual(accepted(validate(input, scope)), input);
});
test("A37: unspecified record cannot pretend to be declared aggregate", () => {
    rejected(withRecord({ ...record(), scope: { kind: "unspecified" } }), "CONFLICT", r + "/scope");
});
test("A38: empty observation remains empty, not out-of-stock", () => {
    assert.deepEqual(accepted(validate({ ...fixture(), records: [] }, scope)).records, []);
});
test("A39: fulfillment methods preserved as source evidence", () => {
    const fulfillmentMethods = ["warehouse-shipment", "local-pickup", "drop-shipment"];
    assert.deepEqual(accepted(withRecord({ ...record(), fulfillmentMethods })).records[0].fulfillmentMethods, fulfillmentMethods);
});
test("A40: unsupported fulfillment method rejected", () => {
    rejected(withRecord({ ...record(), fulfillmentMethods: ["internal-transfer"] }), "INVALID_VALUE", r + "/fulfillmentMethods/0");
});
test("A41: business and calendar days not converted", () => {
    for (const unit of ["business-days", "calendar-days"]) {
        const input = { minimum: "1.25", maximum: "2.00", unit, confidence: "estimated" };
        assert.deepEqual(accepted(validateVendorPayload(input, duration)), input);
    }
});
test("A42: zero lead time is explicit", () => {
    const input = { minimum: "0", unit: "hours", confidence: "vendor-confirmed" };
    assert.deepEqual(accepted(validateVendorPayload(input, duration)), input);
});
test("A43: negative lead time rejected", () => {
    rejected(validateVendorPayload({ minimum: "-1", unit: "hours", confidence: "unknown" }, duration), "OUT_OF_RANGE", "/minimum");
});
test("A44: exact contradictory duration bounds rejected", () => {
    rejected(validateVendorPayload({ minimum: "9007199254740993.02", maximum: "9007199254740993.01", unit: "hours", confidence: "estimated" }, duration), "CONFLICT", "/maximum");
});
test("A45: equal duration endpoints accepted", () => {
    const input = { minimum: "2.0", maximum: "2.00", unit: "calendar-weeks", confidence: "unknown" };
    assert.deepEqual(accepted(validateVendorPayload(input, duration)), input);
});
test("A46: unknown duration unit remains unknown", () => {
    const input = { minimum: "2", unit: "unknown", confidence: "unknown" };
    assert.deepEqual(accepted(validateVendorPayload(input, duration)), input);
});
test("A47: invalid lead-time stage rejected", () => {
    rejected(withRecord({ ...record(), leadTimes: [{ stage: "install", duration: { minimum: "1", unit: "hours", confidence: "estimated" } }] }), "INVALID_VALUE", r + "/leadTimes/0/stage");
});
test("A48: date-only schedule stays date-only", () => {
    const input = { kind: "date", value: "2028-02-29" };
    assert.deepEqual(accepted(validateVendorPayload(input, scheduleValue)), input);
});
test("A49: impossible date and mismatched temporal kind rejected", () => {
    rejected(validateVendorPayload({ kind: "date", value: "2027-02-29" }, scheduleValue), "INVALID_FORMAT", "/value");
    rejected(validateVendorPayload({ kind: "timestamp", value: "2027-01-01" }, scheduleValue), "INVALID_FORMAT", "/value");
});
test("A50: timestamp offset and fractional precision preserved", () => {
    const input = { kind: "timestamp", value: "2027-01-05T08:30:00.123456789-07:00" };
    assert.deepEqual(accepted(validateVendorPayload(input, scheduleValue)), input);
});
test("A51: schedule date window ordered", () => {
    assert.deepEqual(accepted(validateVendorPayload(window(), scheduleWindow)), window());
});
test("A52: reversed date window rejected", () => {
    rejected(validateVendorPayload({ ...window(), latest: { kind: "date", value: "2027-01-04" } }, scheduleWindow), "CONFLICT", "/latest");
});
test("A53: mixed date and timestamp window rejected", () => {
    rejected(validateVendorPayload({ ...window(), latest: { kind: "timestamp", value: "2027-01-07T00:00:00Z" } }, scheduleWindow), "CONFLICT", "/latest");
});
test("A54: timestamp window considers explicit timezone offsets", () => {
    const input = { ...window(), earliest: { kind: "timestamp", value: "2027-01-05T08:00:00-07:00" }, latest: { kind: "timestamp", value: "2027-01-05T15:00:00Z" } };
    assert.deepEqual(accepted(validateVendorPayload(input, scheduleWindow)), input);
});
test("A55: timestamp window detects nanosecond reversal", () => {
    const input = { ...window(), earliest: { kind: "timestamp", value: "2027-01-05T15:00:00.000000002Z" }, latest: { kind: "timestamp", value: "2027-01-05T15:00:00.000000001Z" } };
    rejected(validateVendorPayload(input, scheduleWindow), "CONFLICT", "/latest");
});
test("A56: incoming stock is separate from available stock", () => {
    const incomingStock = [{ externalShipmentReference: "000-SHIP", quantity: known("100"), expectedArrival: window() }];
    assert.deepEqual(accepted(withRecord({ ...record(), incomingStock })).records[0].incomingStock, incomingStock);
});
test("A57: backorder conditions remain source text", () => {
    const backorder = { status: "conditional", conditions: "Supplier confirmation required", expectedFulfillment: window() };
    assert.deepEqual(accepted(withRecord({ ...record(), backorder })).records[0].backorder, backorder);
});
test("A58: unsupported backorder decision rejected", () => {
    rejected(withRecord({ ...record(), backorder: { status: "approved-purchase" } }), "INVALID_VALUE", r + "/backorder/status");
});
test("A59: only coarse destination fields allowed", () => {
    const destination = { countryCode: "US", region: "TX", postalCode: "78701" };
    assert.deepEqual(accepted(validate({ ...fixture(), destination }, scope)).destination, destination);
    rejected(validate({ ...fixture(), destination: { ...destination, streetAddress: "not-canonical" } }, scope), "UNKNOWN_FIELD", "/destination");
});
test("A60: observation timestamps require timezone", () => {
    rejected(validate({ ...fixture(), observedAt: "2026-12-26" }, scope), "INVALID_FORMAT", "/observedAt");
    rejected(withRecord({ ...record(), sourceUpdatedAt: "2026-12-26T17:00:00" }), "INVALID_FORMAT", r + "/sourceUpdatedAt");
});
test("A61: expired source observation retained as historical evidence", () => {
    const validUntil = "2026-12-25T00:00:00Z";
    assert.equal(accepted(validate({ ...fixture(), validUntil }, scope)).validUntil, validUntil);
});
test("A62: resource limits for record and lead-time arrays", () => {
    rejected(validate({ ...fixture(), records: Array.from({ length: limits.records + 1 }, () => ({})) }, scope), "OUT_OF_RANGE", "/records");
    rejected(withRecord({ ...record(), leadTimes: Array.from({ length: limits.leadTimes + 1 }, () => ({})) }), "OUT_OF_RANGE", r + "/leadTimes");
});
test("A63: immutable nested output and source not modified", () => {
    const input = fixture();
    const output = accepted(validate(input, scope));
    assert.deepEqual(output, input);
    assert.notEqual(output.records[0], input.records[0]);
    assert.ok(!Object.isFrozen(input.records[0]));
    const first = output.records[0];
    for (const object of [output, output.records, first, first.stockQuantities, first.stockQuantities[0].quantity, first.leadTimes[0].duration, first.scheduleWindows[0].earliest]) {
        assert.ok(Object.isFrozen(object));
    }
});
test("A64: expected scope cannot be changed after decoder construction", () => {
    const configured = { ...scope };
    const decoder = createVendorAvailabilityDecoder(configured);
    configured.connectionId = "other";
    assert.deepEqual(accepted(validateVendorPayload(fixture(), decoder)), fixture());
});
