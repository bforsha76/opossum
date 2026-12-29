import assert from "node:assert/strict";
import { test } from "node:test";
import {
    compareVendorDecimals,
    optionalVendorField as optional,
    requiredVendorField as required,
    validateVendorPayload as validate,
    vendorArray,
    vendorBoolean,
    vendorDate,
    vendorDecimal,
    vendorEnum,
    vendorIdentifier,
    vendorInteger,
    vendorLiteral,
    vendorObject,
    vendorText,
    vendorTimestamp,
    VendorValidationError,
    type VendorDecoder,
    type VendorValidationCode,
} from "../../../src/lib/integrations/vendors/validation/core";
import { VENDOR_SERIALIZATION_LIMITS } from "../../../src/lib/integrations/vendors/provenance/fingerprint";

function accepted<T>(value: unknown, decoder: VendorDecoder<T>): T {
    const result = validate(value, decoder);
    assert.equal(result.ok, true);
    if (!result.ok) {
        throw new Error("Expected accepted fixture");
    }
    return result.data;
}
function rejected<T>(value: unknown, decoder: VendorDecoder<T>, code: VendorValidationCode, path = ""): void {
    const result = validate(value, decoder);
    assert.deepEqual(result, { ok: false, issue: { code, path } });
}

const item = vendorObject({
    id: required(vendorIdentifier),
    count: required(vendorInteger(0, 100)),
    note: optional(vendorText()),
});
const collection = vendorObject({ items: required(vendorArray(item, 2)) });

test("V01: exact object shape accepted", () => {
    assert.deepEqual(accepted({ id: "001", count: 0 }, item), { id: "001", count: 0 });
});
test("V02: optional omitted field remains absent", () => {
    assert.equal(Object.hasOwn(accepted({ id: "x", count: 5 }, item), "note"), false);
});
test("V03: optional provided preserved", () => {
    assert.equal(accepted({ id: "x", count: 5, note: "  source  " }, item).note, "  source  ");
});
test("V04: unknown key rejected without exposing key", () => {
    rejected({ id: "x", count: 1, "private-source-token": true }, item, "UNKNOWN_FIELD");
});
test("V05: missing required field has schema path", () => {
    rejected({ id: "x" }, item, "MISSING_FIELD", "/count");
});
test("V06: null optional does not mean absent", () => {
    rejected({ id: "x", count: 1, note: null }, item, "INVALID_TYPE", "/note");
});
test("V07: explicit undefined rejected", () => {
    rejected({ id: "x", count: 1, note: undefined }, item, "INVALID_PAYLOAD");
});
test("V08: object output and nested array frozen", () => {
    const output = accepted({ items: [{ id: "a", count: 1 }] }, collection);
    assert.ok(Object.isFrozen(output));
    assert.ok(Object.isFrozen(output.items));
    assert.ok(Object.isFrozen(output.items[0]));
});
test("V09: original input never mutated", () => {
    const source = { items: [{ id: "a", count: 1 }] };
    const output = accepted(source, collection);
    assert.notEqual(output.items, source.items);
    assert.notEqual(output.items[0], source.items[0]);
    assert.ok(!Object.isFrozen(source.items[0]));
    assert.deepEqual(source, { items: [{ id: "a", count: 1 }] });
});
test("V10: nested array item failure path", () => {
    rejected({ items: [{ id: "a", count: "1" }] }, collection, "INVALID_TYPE", "/items/0/count");
});
test("V11: array bounds enforced", () => {
    rejected({ items: [{ id: "a", count: 1 }, { id: "b", count: 2 }, { id: "c", count: 3 }] }, collection, "OUT_OF_RANGE", "/items");
});
test("V12: sparse array rejected at boundary", () => {
    rejected(new Array(2), vendorArray(vendorText()), "INVALID_PAYLOAD");
});
test("V13: extended array rejected at boundary", () => {
    rejected(Object.assign(["a"], { extra: 1 }), vendorArray(vendorText()), "INVALID_PAYLOAD");
});
test("V14: accessor never executed", () => {
    let invoked = false;
    const object = { get id() { invoked = true; return "x"; }, count: 1 };
    rejected(object, item, "INVALID_PAYLOAD");
    assert.equal(invoked, false);
});
test("V15: custom object prototype rejected", () => {
    rejected(Object.assign(Object.create({ id: "x" }), { count: 1 }), item, "INVALID_PAYLOAD");
});
test("V16: hidden property rejected", () => {
    rejected(Object.defineProperty({ id: "x", count: 1 }, "hidden", { value: true }), item, "INVALID_PAYLOAD");
});
test("V17: circular reference rejected", () => {
    const input: { self?: unknown } = {};
    input.self = input;
    rejected(input, item, "INVALID_PAYLOAD");
});
test("V18: prototype-sensitive unknown field rejected", () => {
    const input: unknown = JSON.parse('{"id":"x","count":1,"__proto__":{"polluted":true}}');
    rejected(input, item, "UNKNOWN_FIELD");
    assert.equal(Object.hasOwn(Object.prototype, "polluted"), false);
});
test("V19: null-prototype object decoded safely", () => {
    const input: unknown = Object.assign(Object.create(null), { id: "x", count: 1 });
    assert.deepEqual(accepted(input, item), { id: "x", count: 1 });
});
test("V20: opaque identifier preserves case and leading zeros", () => {
    assert.equal(accepted("000AbC", vendorIdentifier), "000AbC");
});
test("V21: opaque identifier whitespace rejected", () => {
    rejected(" x ", vendorIdentifier, "INVALID_FORMAT");
});
test("V22: opaque identifier control character rejected", () => {
    rejected("a\u0000b", vendorIdentifier, "INVALID_FORMAT");
});
test("V23: opaque identifier length bound", () => {
    rejected("x".repeat(513), vendorIdentifier, "OUT_OF_RANGE");
});
test("V24: string values never coerced", () => {
    rejected(123, vendorText(), "INVALID_TYPE");
});
test("V25: explicit empty text policy", () => {
    rejected("", vendorText(), "OUT_OF_RANGE");
    assert.equal(accepted("", vendorText({ allowEmpty: true })), "");
});
test("V26: text length bound", () => {
    rejected("123", vendorText({ maximumLength: 2 }), "OUT_OF_RANGE");
});
test("V27: boolean accepts false, not numeric substitute", () => {
    assert.equal(accepted(false, vendorBoolean), false);
    rejected(0, vendorBoolean, "INVALID_TYPE");
});
test("V28: integer bounds are inclusive", () => {
    assert.equal(accepted(0, vendorInteger(0, 5)), 0);
    assert.equal(accepted(5, vendorInteger(0, 5)), 5);
    rejected(6, vendorInteger(0, 5), "OUT_OF_RANGE");
});
test("V29: noninteger numeric value rejected", () => {
    rejected(1.5, vendorInteger(), "OUT_OF_RANGE");
});
test("V30: nonfinite and negative zero rejected", () => {
    rejected(NaN, vendorInteger(), "INVALID_PAYLOAD");
    rejected(Infinity, vendorInteger(), "INVALID_PAYLOAD");
    rejected(-0, vendorInteger(), "INVALID_PAYLOAD");
});
test("V31: exact schema version", () => {
    assert.equal(accepted("1.0.0", vendorLiteral("1.0.0")), "1.0.0");
    rejected("2.0.0", vendorLiteral("1.0.0"), "INVALID_VALUE");
});
test("V32: enum case preserved and unknown rejected", () => {
    const decoder = vendorEnum(["active", "unknown"]);
    assert.equal(accepted("unknown", decoder), "unknown");
    rejected("Active", decoder, "INVALID_VALUE");
});
test("V33: decimal source precision retained", () => {
    assert.equal(accepted("00012.5000", vendorDecimal()), "00012.5000");
});
test("V34: decimal numeric input rejected", () => {
    rejected(12.5, vendorDecimal(), "INVALID_TYPE");
});
test("V35: scientific notation and unsigned plus rejected", () => {
    rejected("1e3", vendorDecimal(), "INVALID_FORMAT");
    rejected("+1", vendorDecimal(), "INVALID_FORMAT");
});
test("V36: negative decimal policy explicit", () => {
    rejected("-5.00", vendorDecimal(), "OUT_OF_RANGE");
    assert.equal(accepted("-5.00", vendorDecimal({ allowNegative: true })), "-5.00");
});
test("V37: strictly positive decimal rejects all zero representations", () => {
    rejected("000.00", vendorDecimal({ strictlyPositive: true }), "OUT_OF_RANGE");
    assert.equal(accepted("0.001", vendorDecimal({ strictlyPositive: true })), "0.001");
});
test("V38: decimal digit limits enforced", () => {
    rejected("1234", vendorDecimal({ maximumIntegerDigits: 3 }), "OUT_OF_RANGE");
    rejected("1.234", vendorDecimal({ maximumFractionDigits: 2 }), "OUT_OF_RANGE");
});
test("V39: decimal syntax does not trim, repair or round", () => {
    for (const value of [" 1", ".5", "1.", "1,000", "1\n"]) {
        rejected(value, vendorDecimal(), "INVALID_FORMAT");
    }
});
test("V40: exact decimal comparison beyond safe integer", () => {
    assert.equal(compareVendorDecimals("9007199254740993.01", "9007199254740993.02"), -1);
    assert.equal(compareVendorDecimals("9007199254740993.02", "9007199254740993.01"), 1);
});
test("V41: exact comparison ignores representation only for comparison", () => {
    assert.equal(compareVendorDecimals("0001.00", "1.0"), 0);
    assert.equal(compareVendorDecimals("-0.00", "0"), 0);
    assert.equal(compareVendorDecimals("-1.01", "-1.001"), -1);
});
test("V42: strict leap date and date-only preservation", () => {
    assert.equal(accepted("2024-02-29", vendorDate), "2024-02-29");
    rejected("2025-02-29", vendorDate, "INVALID_FORMAT");
    rejected("1900-02-29", vendorDate, "INVALID_FORMAT");
});
test("V43: impossible date and timestamp not interchanged", () => {
    rejected("2026-04-31", vendorDate, "INVALID_FORMAT");
    rejected("2026-01-01T00:00:00Z", vendorDate, "INVALID_FORMAT");
    rejected("2026-01-01", vendorTimestamp, "INVALID_FORMAT");
});
test("V44: timestamp fractional precision and offset preserved", () => {
    const value = "2026-12-26T10:45:00.123456789-07:00";
    assert.equal(accepted(value, vendorTimestamp), value);
    assert.equal(accepted("2026-12-26T17:45:00Z", vendorTimestamp), "2026-12-26T17:45:00Z");
});
test("V45: timestamp timezone required", () => {
    rejected("2026-12-26T10:45:00", vendorTimestamp, "INVALID_FORMAT");
});
test("V46: rollover, leap second and malformed offsets rejected", () => {
    for (const value of ["2026-02-30T12:00:00Z", "2026-01-01T24:00:00Z", "2026-01-01T12:60:00Z", "2026-01-01T12:00:60Z", "2026-01-01T12:00:00+24:00", "2026-01-01T12:00:00+00:60", "2026-01-01T12:00:00Z\n"]) {
        rejected(value, vendorTimestamp, "INVALID_FORMAT");
    }
});
test("V47: serializer resource limit before decoder invoked", () => {
    let invoked = false;
    const decoder: VendorDecoder<string> = () => { invoked = true; return "unexpected"; };
    rejected("x".repeat(VENDOR_SERIALIZATION_LIMITS.maximumBytes), decoder, "LIMIT_EXCEEDED");
    assert.equal(invoked, false);
});
test("V48: decoder programming errors propagate", () => {
    assert.throws(() => validate("x", () => { throw new Error("programming error"); }), /programming error/u);
});
test("V49: validation details use escaped schema paths", () => {
    const decoder = vendorObject({ "a/b~c": required(vendorBoolean) });
    rejected({ "a/b~c": "no" }, decoder, "INVALID_TYPE", "/a~1b~0c");
});
test("V50: result error metadata is frozen and contains no input content", () => {
    const result = validate("sensitive-value", vendorInteger());
    assert.equal(result.ok, false);
    assert.ok(Object.isFrozen(result));
    if (!result.ok) {
        assert.ok(Object.isFrozen(result.issue));
        assert.ok(!JSON.stringify(result).includes("sensitive-value"));
    }
});
test("V51: invalid schema configuration fails explicitly", () => {
    assert.throws(() => vendorInteger(5, 1), /bounds/u);
    assert.throws(() => vendorArray(vendorText(), 1, -1), /bounds/u);
    assert.throws(() => vendorEnum(["x", "x"]), /enum/u);
});
test("V52: direct decoder calls reject accessors without invoking them", () => {
    let invoked = false;
    const input = { get id() { invoked = true; return "x"; }, count: 1 };
    assert.throws(() => item(input, []), VendorValidationError);
    assert.equal(invoked, false);
});
