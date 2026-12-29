import assert from "node:assert/strict";
import { test } from "node:test";
import {
    CANONICAL_VENDOR_PRICING_VERSION,
    type CanonicalVendorPriceOffer,
    type CanonicalVendorPricingObservation,
    type VendorCurrency,
    type VendorQuantityPriceTier,
} from "../../../src/lib/integrations/vendors/contracts/pricing";
import type { VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import {
    validateVendorPayload,
    type VendorValidationCode,
    type VendorValidationResult,
} from "../../../src/lib/integrations/vendors/validation/core";
import {
    compareVendorTimestampInstants,
    createVendorCurrencyDecoder,
    createVendorPricingDecoder,
    validateCanonicalVendorPricing as validate,
    VENDOR_PRICING_VALIDATION_LIMITS as limits,
    type VendorPricingValidationPolicy,
} from "../../../src/lib/integrations/vendors/validation/pricing";

const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a", connectionId: "connection-a", connectorId: "fixture-vendor",
    environment: "demonstration", catalogNamespace: "hardware",
});
const policy: VendorPricingValidationPolicy = Object.freeze({ approvedCurrencyCodes: Object.freeze(["USD", "CAD", "EUR"]) });
const usd: VendorCurrency = { status: "known", currencyCode: "USD" };
const euro: VendorCurrency = { status: "known", currencyCode: "EUR" };
const unit = { sourceUnitCode: "BOX", sourceUnitName: "Box" };
const basis = { kind: "per-package", quantity: "1", unit } as const;
type Available = Extract<CanonicalVendorPriceOffer, { status: "available" }>;

function offer(): Available {
    return {
        status: "available",
        externalOfferId: "offer-001",
        priceType: "list",
        audience: { visibility: "public" },
        terms: { taxTreatment: "excluded", freightTreatment: "conditional" },
        price: { amount: "125.000000", currency: usd },
        priceBasis: basis,
        orderConstraints: { orderUnit: unit, minimumOrderQuantity: "1", maximumOrderQuantity: "1000", orderQuantityIncrement: "1" },
    };
}
function tier(minimumQuantity: string, maximumQuantityExclusive?: string): VendorQuantityPriceTier {
    return {
        minimumQuantity,
        ...(maximumQuantityExclusive === undefined ? {} : { maximumQuantityExclusive }),
        qualifyingUnit: unit,
        price: { amount: "100.00", currency: usd },
        priceBasis: basis,
    };
}
function fixture(): CanonicalVendorPricingObservation {
    return {
        schemaVersion: CANONICAL_VENDOR_PRICING_VERSION,
        productIdentity: { scope, externalProductId: "00042", vendorSku: "SKU-01" },
        observedAt: "2026-12-26T17:00:00Z",
        offers: [offer()],
    };
}
function withOffer(input: unknown): VendorValidationResult<CanonicalVendorPricingObservation> {
    return validate({ ...fixture(), offers: [input] }, scope, policy);
}
function accepted<T>(result: VendorValidationResult<T>): T {
    assert.equal(result.ok, true);
    if (!result.ok) {
        throw new Error("Expected accepted fixture");
    }
    return result.data;
}
function available(result: VendorValidationResult<CanonicalVendorPricingObservation>): Available {
    const output = accepted(result).offers[0];
    if (output.status !== "available") {
        throw new Error("Expected available offer");
    }
    return output;
}
function rejected<T>(result: VendorValidationResult<T>, code: VendorValidationCode, path = ""): void {
    assert.deepEqual(result, { ok: false, issue: { code, path } });
}
const p = "/offers/0";
const moneyPath = p + "/price";
const currencyPath = moneyPath + "/currency";
const tiersPath = p + "/quantityTiers";
const constraintsPath = p + "/orderConstraints";
const currency = createVendorCurrencyDecoder(policy);

test("Q01: canonical pricing observation accepted", () => {
    assert.deepEqual(accepted(validate(fixture(), scope, policy)), fixture());
});
test("Q02: source decimal precision and leading zeros preserved", () => {
    const output = available(withOffer({ ...offer(), price: { amount: "000125.000000", currency: usd } }));
    assert.equal(output.price.amount, "000125.000000");
});
test("Q03: zero is an available price, not unknown", () => {
    assert.equal(available(withOffer({ ...offer(), price: { amount: "0.00", currency: usd } })).price.amount, "0.00");
});
test("Q04: binary number never accepted as decimal", () => {
    rejected(withOffer({ ...offer(), price: { amount: 125.5, currency: usd } }), "INVALID_TYPE", moneyPath + "/amount");
});
test("Q05: negative monetary price rejected", () => {
    rejected(withOffer({ ...offer(), price: { amount: "-1.00", currency: usd } }), "OUT_OF_RANGE", moneyPath + "/amount");
});
test("Q06: exponent notation rejected", () => {
    rejected(withOffer({ ...offer(), price: { amount: "1e3", currency: usd } }), "INVALID_FORMAT", moneyPath + "/amount");
});
test("Q07: excessive decimal precision rejected, never rounded", () => {
    rejected(withOffer({ ...offer(), price: { amount: "0." + "1".repeat(19), currency: usd } }), "OUT_OF_RANGE", moneyPath + "/amount");
});
test("Q08: canonical version enforced", () => {
    rejected(validate({ ...fixture(), schemaVersion: "2.0.0" }, scope, policy), "INVALID_VALUE", "/schemaVersion");
});
test("Q09: product scope enforced", () => {
    const input = fixture();
    rejected(validate({ ...input, productIdentity: { ...input.productIdentity, scope: { ...scope, workspaceId: "other" } } }, scope, policy), "SCOPE_MISMATCH", "/productIdentity/scope");
});
test("Q10: internal estimate price field rejected", () => {
    rejected(validate({ ...fixture(), approvedEstimatePrice: "125" }, scope, policy), "UNKNOWN_FIELD");
});
test("Q11: approved currency accepted without conversion", () => {
    assert.deepEqual(accepted(validateVendorPayload(euro, currency)), euro);
});
test("Q12: code-shaped but unapproved currency rejected", () => {
    rejected(validateVendorPayload({ status: "known", currencyCode: "ZZZ" }, currency), "INVALID_VALUE", "/currencyCode");
});
test("Q13: currency case not repaired", () => {
    rejected(validateVendorPayload({ status: "known", currencyCode: "usd" }, currency), "INVALID_FORMAT", "/currencyCode");
});
test("Q14: currency code syntax exact", () => {
    rejected(validateVendorPayload({ status: "known", currencyCode: "US$" }, currency), "INVALID_FORMAT", "/currencyCode");
});
test("Q15: unknown currency never defaults", () => {
    const input = { status: "unknown", sourceValue: "vendor points" };
    assert.deepEqual(accepted(validateVendorPayload(input, currency)), input);
});
test("Q16: unknown currency may omit source value", () => {
    const output = accepted(validateVendorPayload({ status: "unknown" }, currency));
    assert.equal(Object.hasOwn(output, "currencyCode"), false);
    assert.equal(Object.hasOwn(output, "sourceValue"), false);
});
test("Q17: unknown currency cannot contain known currency code", () => {
    rejected(validateVendorPayload({ status: "unknown", currencyCode: "USD" }, currency), "UNKNOWN_FIELD");
});
test("Q18: known currency requires code", () => {
    rejected(validateVendorPayload({ status: "known" }, currency), "MISSING_FIELD", "/currencyCode");
});
test("Q19: malformed or duplicate trusted currency policy rejected", () => {
    assert.throws(() => createVendorCurrencyDecoder({ approvedCurrencyCodes: ["usd"] }), /Invalid trusted vendor currency policy/u);
    assert.throws(() => createVendorCurrencyDecoder({ approvedCurrencyCodes: ["USD", "USD"] }), /Duplicate currency/u);
});
test("Q20: currency policy captured against later mutation", () => {
    const codes = ["USD"];
    const decoder = createVendorPricingDecoder(scope, { approvedCurrencyCodes: codes });
    codes[0] = "EUR";
    assert.deepEqual(accepted(validateVendorPayload(fixture(), decoder)), fixture());
});
test("Q21: empty approved vocabulary accepts only unknown currency", () => {
    const decoder = createVendorCurrencyDecoder({ approvedCurrencyCodes: [] });
    assert.deepEqual(accepted(validateVendorPayload({ status: "unknown" }, decoder)), { status: "unknown" });
    rejected(validateVendorPayload(usd, decoder), "INVALID_VALUE", "/currencyCode");
});
test("Q22: currency mismatch error path within offer", () => {
    rejected(withOffer({ ...offer(), price: { amount: "1", currency: { status: "known", currencyCode: "ZZZ" } } }), "INVALID_VALUE", currencyPath + "/currencyCode");
});
const noPrice = {
    status: "quote-required",
    priceType: "quoted",
    audience: { visibility: "account-restricted" },
    terms: { taxTreatment: "unknown", freightTreatment: "unknown" },
} as const;
test("Q23: quote-required offer has no implicit price", () => {
    const output = accepted(withOffer(noPrice)).offers[0];
    assert.equal(output.status, "quote-required");
    assert.equal(Object.hasOwn(output, "price"), false);
});
test("Q24: unavailable and unknown statuses remain distinct", () => {
    for (const status of ["unavailable", "unknown"]) {
        const output = accepted(withOffer({ ...noPrice, status, reason: "Vendor status" })).offers[0];
        assert.equal(output.status, status);
        assert.equal(Object.hasOwn(output, "price"), false);
    }
});
test("Q25: quote-required monetary value rejected even if zero", () => {
    rejected(withOffer({ ...noPrice, price: { amount: "0", currency: usd } }), "UNKNOWN_FIELD", p);
});
test("Q26: nonavailable price basis, discount and tiers rejected", () => {
    for (const fields of [{ priceBasis: basis }, { discount: { percentage: "5" } }, { quantityTiers: [] }]) {
        rejected(withOffer({ ...noPrice, ...fields }), "UNKNOWN_FIELD", p);
    }
});
test("Q27: available offer requires monetary amount", () => {
    const input: Record<string, unknown> = { ...offer() };
    delete input.price;
    rejected(withOffer(input), "MISSING_FIELD", moneyPath);
});
test("Q28: available offer cannot carry unavailable reason", () => {
    rejected(withOffer({ ...offer(), reason: "quote required" }), "UNKNOWN_FIELD", p);
});
test("Q29: price status discriminator required", () => {
    const input: Record<string, unknown> = { ...offer() };
    delete input.status;
    rejected(withOffer(input), "MISSING_FIELD", p + "/status");
});
test("Q30: package quantity basis preserved", () => {
    const output = available(withOffer({ ...offer(), priceBasis: { kind: "per-package", quantity: "100", unit } }));
    assert.equal(output.priceBasis.quantity, "100");
    assert.deepEqual(output.priceBasis.unit, unit);
});
test("Q31: price basis quantity strictly positive", () => {
    rejected(withOffer({ ...offer(), priceBasis: { ...basis, quantity: "0.00" } }), "OUT_OF_RANGE", p + "/priceBasis/quantity");
});
test("Q32: source units are not internal units", () => {
    rejected(withOffer({ ...offer(), priceBasis: { ...basis, unit: { ...unit, internalUnitId: "unit-id" } } }), "UNKNOWN_FIELD", p + "/priceBasis/unit");
});
test("Q33: unit source name required", () => {
    rejected(withOffer({ ...offer(), priceBasis: { ...basis, unit: { sourceUnitCode: "BOX" } } }), "MISSING_FIELD", p + "/priceBasis/unit/sourceUnitName");
});
test("Q34: minimum and maximum order quantities preserve exact decimals", () => {
    const output = available(withOffer({ ...offer(), orderConstraints: { orderUnit: unit, minimumOrderQuantity: "0", maximumOrderQuantity: "100.500", orderQuantityIncrement: "0.125" } }));
    assert.equal(output.orderConstraints?.maximumOrderQuantity, "100.500");
    assert.equal(output.orderConstraints?.orderQuantityIncrement, "0.125");
});
test("Q35: contradictory order quantity range rejected exactly", () => {
    rejected(withOffer({ ...offer(), orderConstraints: { orderUnit: unit, minimumOrderQuantity: "9007199254740993.02", maximumOrderQuantity: "9007199254740993.01" } }), "CONFLICT", constraintsPath + "/maximumOrderQuantity");
});
test("Q36: order increment cannot be zero", () => {
    rejected(withOffer({ ...offer(), orderConstraints: { orderUnit: unit, orderQuantityIncrement: "0" } }), "OUT_OF_RANGE", constraintsPath + "/orderQuantityIncrement");
});
test("Q37: order quantities cannot be negative", () => {
    rejected(withOffer({ ...offer(), orderConstraints: { orderUnit: unit, minimumOrderQuantity: "-1" } }), "OUT_OF_RANGE", constraintsPath + "/minimumOrderQuantity");
});
test("Q38: adjacent half-open tiers accepted", () => {
    const quantityTiers = [tier("0", "10.0"), tier("10.00", "20"), tier("20")];
    assert.deepEqual(available(withOffer({ ...offer(), quantityTiers })).quantityTiers, quantityTiers);
});
test("Q39: tier source order not reordered by validation", () => {
    const quantityTiers = [tier("20"), tier("0", "10"), tier("10", "20")];
    assert.deepEqual(available(withOffer({ ...offer(), quantityTiers })).quantityTiers, quantityTiers);
});
test("Q40: gaps between tiers allowed, not filled", () => {
    assert.equal(available(withOffer({ ...offer(), quantityTiers: [tier("0", "5"), tier("10")] })).quantityTiers?.length, 2);
});
test("Q41: overlapping tiers rejected", () => {
    rejected(withOffer({ ...offer(), quantityTiers: [tier("0", "10"), tier("9", "20")] }), "CONFLICT", tiersPath + "/1/minimumQuantity");
});
test("Q42: unsorted overlapping tiers rejected", () => {
    rejected(withOffer({ ...offer(), quantityTiers: [tier("9", "20"), tier("0", "10")] }), "CONFLICT", tiersPath + "/0/minimumQuantity");
});
test("Q43: equal bounds produce empty tier and are rejected", () => {
    rejected(withOffer({ ...offer(), quantityTiers: [tier("10", "10.00")] }), "CONFLICT", tiersPath + "/0/maximumQuantityExclusive");
});
test("Q44: open-ended tier cannot overlap following tier", () => {
    rejected(withOffer({ ...offer(), quantityTiers: [tier("0"), tier("10")] }), "CONFLICT", tiersPath + "/1/minimumQuantity");
});
test("Q45: decimal overlap beyond floating-point precision detected", () => {
    rejected(withOffer({ ...offer(), quantityTiers: [tier("9007199254740993.00", "9007199254740993.02"), tier("9007199254740993.01")] }), "CONFLICT", tiersPath + "/1/minimumQuantity");
});
test("Q46: incompatible qualifying units cannot be compared", () => {
    const other = { ...tier("10"), qualifyingUnit: { sourceUnitName: "Each" } };
    rejected(withOffer({ ...offer(), quantityTiers: [tier("0", "10"), other] }), "CONFLICT", tiersPath + "/1/qualifyingUnit");
});
test("Q47: identical unit name alone does not prove unit equivalence", () => {
    const other = { ...tier("10"), qualifyingUnit: { sourceUnitName: "Box" } };
    rejected(withOffer({ ...offer(), quantityTiers: [tier("0", "10"), other] }), "CONFLICT", tiersPath + "/1/qualifyingUnit");
});
test("Q48: contradictory known tier currency rejected", () => {
    const other = { ...tier("0"), price: { amount: "100", currency: euro } };
    rejected(withOffer({ ...offer(), quantityTiers: [other] }), "CONFLICT", tiersPath + "/0/price/currency");
});
test("Q49: unknown tier currency remains unknown", () => {
    const other = { ...tier("0"), price: { amount: "100", currency: { status: "unknown" } } };
    const output = available(withOffer({ ...offer(), quantityTiers: [other] }));
    assert.deepEqual(output.quantityTiers?.[0].price.currency, { status: "unknown" });
});
test("Q50: discount percentage boundaries retained", () => {
    for (const percentage of ["0.00", "100.000"]) {
        assert.equal(available(withOffer({ ...offer(), discount: { percentage } })).discount?.percentage, percentage);
    }
});
test("Q51: discount percentage greater than 100 rejected exactly", () => {
    rejected(withOffer({ ...offer(), discount: { percentage: "100.000000000000001" } }), "OUT_OF_RANGE", p + "/discount/percentage");
});
test("Q52: conflicting known reference price currency rejected", () => {
    rejected(withOffer({ ...offer(), discount: { referencePrice: { amount: "200", currency: euro } } }), "CONFLICT", p + "/discount/referencePrice/currency");
});
test("Q53: tax and freight terms independently preserved", () => {
    const output = available(withOffer({ ...offer(), terms: { taxTreatment: "included", freightTreatment: "conditional" } }));
    assert.deepEqual(output.terms, { taxTreatment: "included", freightTreatment: "conditional" });
});
test("Q54: restricted audience may omit or preserve opaque reference", () => {
    const output = available(withOffer({ ...offer(), audience: { visibility: "account-restricted", externalAccountReference: "000-ACCOUNT" } }));
    assert.equal(output.audience.externalAccountReference, "000-ACCOUNT");
    assert.deepEqual(available(withOffer({ ...offer(), audience: { visibility: "contract-restricted" } })).audience, { visibility: "contract-restricted" });
});
test("Q55: public offer with restricted account reference rejected", () => {
    rejected(withOffer({ ...offer(), audience: { visibility: "public", externalAccountReference: "account" } }), "CONFLICT", p + "/audience/externalAccountReference");
});
test("Q56: credential-shaped audience field rejected", () => {
    rejected(withOffer({ ...offer(), audience: { visibility: "account-restricted", apiKey: "sensitive" } }), "UNKNOWN_FIELD", p + "/audience");
});
test("Q57: date-only validity remains date-only", () => {
    const validity = { effectiveFrom: "2026-12-01", effectiveUntil: "2026-12-31" };
    assert.deepEqual(available(withOffer({ ...offer(), validity })).validity, validity);
});
test("Q58: reversed date range rejected", () => {
    rejected(withOffer({ ...offer(), validity: { effectiveFrom: "2026-12-31", effectiveUntil: "2026-12-01" } }), "CONFLICT", p + "/validity/effectiveUntil");
});
test("Q59: mixed date and timestamp validity requires explicit policy", () => {
    rejected(withOffer({ ...offer(), validity: { effectiveFrom: "2026-12-01", effectiveUntil: "2026-12-31T00:00:00Z" } }), "CONFLICT", p + "/validity/effectiveUntil");
});
test("Q60: offset-aware exact timestamp comparison", () => {
    assert.equal(compareVendorTimestampInstants("2026-12-01T10:00:00-07:00", "2026-12-01T17:00:00Z"), 0);
    assert.equal(compareVendorTimestampInstants("2026-12-01T17:00:00.000000001Z", "2026-12-01T17:00:00Z"), 1);
});
test("Q61: reversed nanosecond validity rejected", () => {
    rejected(withOffer({ ...offer(), validity: { effectiveFrom: "2026-12-01T17:00:00.000000002Z", effectiveUntil: "2026-12-01T17:00:00.000000001Z" } }), "CONFLICT", p + "/validity/effectiveUntil");
});
test("Q62: observedAt and sourceUpdatedAt require explicit timezone", () => {
    rejected(validate({ ...fixture(), observedAt: "2026-12-26" }, scope, policy), "INVALID_FORMAT", "/observedAt");
    rejected(validate({ ...fixture(), sourceUpdatedAt: "2026-12-26T17:00:00" }, scope, policy), "INVALID_FORMAT", "/sourceUpdatedAt");
});
test("Q63: duplicate explicit offer IDs rejected", () => {
    rejected(validate({ ...fixture(), offers: [offer(), { ...offer(), priceType: "contract" }] }, scope, policy), "CONFLICT", "/offers/1/externalOfferId");
});
test("Q64: empty offers remain empty, not unavailable price", () => {
    assert.deepEqual(accepted(validate({ ...fixture(), offers: [] }, scope, policy)).offers, []);
});
test("Q65: offer and tier count limits enforced", () => {
    rejected(validate({ ...fixture(), offers: Array.from({ length: limits.offers + 1 }, () => ({})) }, scope, policy), "OUT_OF_RANGE", "/offers");
    rejected(withOffer({ ...offer(), quantityTiers: Array.from({ length: limits.quantityTiers + 1 }, () => ({})) }), "OUT_OF_RANGE", tiersPath);
});
test("Q66: immutable output and source unchanged", () => {
    const input = { ...offer(), quantityTiers: [tier("0", "10"), tier("10")] };
    const snapshot = JSON.stringify(input);
    const output = available(withOffer(input));
    assert.equal(JSON.stringify(input), snapshot);
    for (const object of [output, output.price, output.price.currency, output.priceBasis, output.priceBasis.unit, output.quantityTiers, output.quantityTiers?.[0], output.quantityTiers?.[0].price]) {
        assert.ok(Object.isFrozen(object));
    }
    assert.ok(!Object.isFrozen(input));
});
