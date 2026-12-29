import {
    CANONICAL_VENDOR_PRICING_VERSION,
    type CanonicalVendorPriceOffer,
    type CanonicalVendorPricingObservation,
    type VendorCurrency,
    type VendorMonetaryAmount,
    type VendorPricingUnit,
    type VendorQuantityPriceTier,
} from "../contracts/pricing";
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
import { createVendorProductIdentityDecoder } from "./product";

export const VENDOR_PRICING_VALIDATION_VERSION = "1.0.0" as const;
export const VENDOR_PRICING_VALIDATION_LIMITS = Object.freeze({
    offers: 256,
    quantityTiers: 256,
    currencyCodes: 256,
    textLength: 4096,
});

/** The application must supply a trusted approved currency vocabulary.
 * No default currency or inferred currency code is provided.
 */
export interface VendorPricingValidationPolicy {
    readonly approvedCurrencyCodes: readonly string[];
}

const nonnegative = vendorDecimal();
const positive = vendorDecimal({ strictlyPositive: true });
const text = vendorText({ maximumLength: VENDOR_PRICING_VALIDATION_LIMITS.textLength });
const unitName = vendorText({ maximumLength: 512 });

function readStatus<T extends string>(
    value: unknown,
    path: VendorValidationPath,
    statuses: readonly T[],
): T {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    const statusPath = vendorPath(path, "status");
    const descriptor = Object.getOwnPropertyDescriptor(value, "status");
    if (!descriptor) {
        return rejectVendorValue("MISSING_FIELD", statusPath);
    }
    if (!descriptor.enumerable || !("value" in descriptor)) {
        return rejectVendorValue("INVALID_PAYLOAD", statusPath);
    }
    return vendorEnum(statuses)(descriptor.value, statusPath);
}

const currencyCode: VendorDecoder<string> = (value, path) => {
    if (typeof value !== "string") {
        return rejectVendorValue("INVALID_TYPE", path);
    }
    if (!/^[A-Z]{3}$/u.test(value) || value.length !== 3) {
        return rejectVendorValue("INVALID_FORMAT", path);
    }
    return value;
};

export function createVendorCurrencyDecoder(
    policy: VendorPricingValidationPolicy,
): VendorDecoder<VendorCurrency> {
    const config = validateVendorPayload(
        policy,
        vendorObject({
            approvedCurrencyCodes: required(vendorArray(currencyCode, VENDOR_PRICING_VALIDATION_LIMITS.currencyCodes)),
        }),
    );
    if (!config.ok) {
        throw new Error("Invalid trusted vendor currency policy.");
    }
    const approved = new Set(config.data.approvedCurrencyCodes);
    if (approved.size !== config.data.approvedCurrencyCodes.length) {
        throw new Error("Duplicate currency in trusted vendor currency policy.");
    }

    const known = vendorObject({
        status: required(vendorLiteral("known")),
        currencyCode: required((value, path) => {
            const code = currencyCode(value, path);
            if (!approved.has(code)) {
                return rejectVendorValue("INVALID_VALUE", path);
            }
            return code;
        }),
    });
    const unknown = vendorObject({
        status: required(vendorLiteral("unknown")),
        sourceValue: optional(text),
    });

    return (value, path) => readStatus(value, path, ["known", "unknown"]) === "known"
        ? known(value, path)
        : unknown(value, path);
}

export const vendorPricingUnitDecoder: VendorDecoder<VendorPricingUnit> = vendorObject({
    sourceUnitCode: optional(vendorIdentifier),
    sourceUnitName: required(unitName),
});

function unitKey(unit: VendorPricingUnit): string {
    return JSON.stringify([unit.sourceUnitCode ?? null, unit.sourceUnitName]);
}

const basis = vendorObject({
    kind: required(vendorEnum([
        "per-unit", "per-package", "per-length", "per-area", "per-volume",
        "per-weight", "per-service", "other", "unknown",
    ])),
    quantity: required(positive),
    unit: required(vendorPricingUnitDecoder),
});

const constraintsShape = vendorObject({
    orderUnit: required(vendorPricingUnitDecoder),
    minimumOrderQuantity: optional(nonnegative),
    maximumOrderQuantity: optional(nonnegative),
    orderQuantityIncrement: optional(positive),
});

const constraints: VendorDecoder<ReturnType<typeof constraintsShape>> = (value, path) => {
    const result = constraintsShape(value, path);
    if (result.minimumOrderQuantity !== undefined && result.maximumOrderQuantity !== undefined &&
        compareVendorDecimals(result.minimumOrderQuantity, result.maximumOrderQuantity) > 0) {
        return rejectVendorValue("CONFLICT", vendorPath(path, "maximumOrderQuantity"));
    }
    return result;
};

/** Validity fields accept explicit dates or timestamps, with no coercion. */
const validityValue: VendorDecoder<string> = (value, path) => {
    if (typeof value === "string" && value.length === 10) {
        return vendorDate(value, path);
    }
    return vendorTimestamp(value, path);
};

/** Compare validated explicit-offset instants, retaining nanosecond precision. */
export function compareVendorTimestampInstants(left: string, right: string): -1 | 0 | 1 {
    function instant(value: string): bigint {
        vendorTimestamp(value, []);
        const fraction = /\.([0-9]+)(?=Z|[+-])/u.exec(value)?.[1] ?? "";
        const seconds = value.replace(/\.[0-9]+(?=Z|[+-])/u, "");
        const milliseconds = Date.parse(seconds);
        if (!Number.isSafeInteger(milliseconds)) {
            return rejectVendorValue("INVALID_FORMAT", []);
        }
        return BigInt(milliseconds) * 1000000n + BigInt(fraction.padEnd(9, "0"));
    }
    const a = instant(left);
    const b = instant(right);
    return a < b ? -1 : a > b ? 1 : 0;
}

const validityShape = vendorObject({
    effectiveFrom: optional(validityValue),
    effectiveUntil: optional(validityValue),
});
const validity: VendorDecoder<ReturnType<typeof validityShape>> = (value, path) => {
    const result = validityShape(value, path);
    const from = result.effectiveFrom;
    const until = result.effectiveUntil;
    if (from !== undefined && until !== undefined) {
        const fromDateOnly = from.length === 10;
        const untilDateOnly = until.length === 10;
        // Mixed date-only and timestamp boundaries require an explicit
        // timezone/calendar policy; never silently assume midnight UTC.
        if (fromDateOnly !== untilDateOnly ||
            (fromDateOnly ? from > until : compareVendorTimestampInstants(from, until) > 0)) {
            return rejectVendorValue("CONFLICT", vendorPath(path, "effectiveUntil"));
        }
    }
    return result;
};

const terms = vendorObject({
    taxTreatment: required(vendorEnum(["included", "excluded", "not-applicable", "unknown"])),
    freightTreatment: required(vendorEnum(["included", "excluded", "conditional", "not-applicable", "unknown"])),
});

const audienceShape = vendorObject({
    visibility: required(vendorEnum(["public", "account-restricted", "contract-restricted", "unknown"])),
    externalAccountReference: optional(vendorIdentifier),
    externalContractReference: optional(vendorIdentifier),
});
const audience: VendorDecoder<ReturnType<typeof audienceShape>> = (value, path) => {
    const result = audienceShape(value, path);
    // A public offer with account/contract references is contradictory.
    // Restricted offers may legitimately omit opaque references.
    if (result.visibility === "public") {
        if (result.externalAccountReference !== undefined) {
            return rejectVendorValue("CONFLICT", vendorPath(path, "externalAccountReference"));
        }
        if (result.externalContractReference !== undefined) {
            return rejectVendorValue("CONFLICT", vendorPath(path, "externalContractReference"));
        }
    }
    return result;
};

const base = {
    externalOfferId: optional(vendorIdentifier),
    priceType: required(vendorEnum([
        "list", "public-sale", "account", "contract", "promotional", "quoted", "quantity-tier", "unknown",
    ])),
    audience: required(audience),
    validity: optional(validity),
    orderConstraints: optional(constraints),
    terms: required(terms),
};

const percentage: VendorDecoder<string> = (value, path) => {
    const result = nonnegative(value, path);
    if (compareVendorDecimals(result, "100") > 0) {
        return rejectVendorValue("OUT_OF_RANGE", path);
    }
    return result;
};

/**
 * Verify half-open quantity tiers [minimum, maximumExclusive), using exact
 * decimal comparisons. Units must be explicitly identical within one
 * schedule; no quantity-unit conversion is available here. Sorting is
 * performed only on an auxiliary array and never on the returned data.
 */
function validateTiers(
    tiers: readonly VendorQuantityPriceTier[],
    path: VendorValidationPath,
): void {
    if (tiers.length < 2) {
        return;
    }
    const key = unitKey(tiers[0].qualifyingUnit);
    for (let index = 1; index < tiers.length; index++) {
        if (unitKey(tiers[index].qualifyingUnit) !== key) {
            return rejectVendorValue("CONFLICT", vendorPath(vendorPath(path, index), "qualifyingUnit"));
        }
    }
    const ordered = tiers.map((tier, index) => ({ tier, index }))
        .sort((a, b) => compareVendorDecimals(a.tier.minimumQuantity, b.tier.minimumQuantity));
    for (let index = 1; index < ordered.length; index++) {
        const previous = ordered[index - 1].tier;
        const current = ordered[index];
        if (previous.maximumQuantityExclusive === undefined ||
            compareVendorDecimals(previous.maximumQuantityExclusive, current.tier.minimumQuantity) > 0) {
            return rejectVendorValue("CONFLICT", vendorPath(vendorPath(path, current.index), "minimumQuantity"));
        }
    }
}

export function createVendorPricingDecoder(
    expectedScope: VendorCatalogScope,
    policy: VendorPricingValidationPolicy,
): VendorDecoder<CanonicalVendorPricingObservation> {
    const currency = createVendorCurrencyDecoder(policy);
    const monetary: VendorDecoder<VendorMonetaryAmount> = vendorObject({
        amount: required(nonnegative),
        currency: required(currency),
    });
    const tierShape = vendorObject({
        minimumQuantity: required(nonnegative),
        maximumQuantityExclusive: optional(nonnegative),
        qualifyingUnit: required(vendorPricingUnitDecoder),
        price: required(monetary),
        priceBasis: required(basis),
    });
    const tier: VendorDecoder<VendorQuantityPriceTier> = (value, path) => {
        const result = tierShape(value, path);
        if (result.maximumQuantityExclusive !== undefined &&
            compareVendorDecimals(result.minimumQuantity, result.maximumQuantityExclusive) >= 0) {
            return rejectVendorValue("CONFLICT", vendorPath(path, "maximumQuantityExclusive"));
        }
        return result;
    };

    const available = vendorObject({
        ...base,
        status: required(vendorLiteral("available")),
        price: required(monetary),
        priceBasis: required(basis),
        quantityTiers: optional(vendorArray(tier, VENDOR_PRICING_VALIDATION_LIMITS.quantityTiers)),
        discount: optional(vendorObject({
            description: optional(text),
            percentage: optional(percentage),
            referencePrice: optional(monetary),
        })),
    });
    const unavailable = vendorObject({
        ...base,
        status: required(vendorEnum(["quote-required", "unavailable", "unknown"])),
        reason: optional(text),
    });

    const offer: VendorDecoder<CanonicalVendorPriceOffer> = (value, path) => {
        const status = readStatus(value, path, ["available", "quote-required", "unavailable", "unknown"]);
        if (status !== "available") {
            // The exact schema rejects all price, discount and tier fields.
            return unavailable(value, path);
        }

        const result = available(value, path);
        const tiers = result.quantityTiers ?? [];
        const tiersPath = vendorPath(path, "quantityTiers");
        validateTiers(tiers, tiersPath);

        // Known currencies within one offer must not contradict each other.
        // Explicit unknown currencies remain unknown; they are not inferred.
        let knownCode: string | undefined;
        function checkCurrency(value: VendorCurrency, currencyPath: VendorValidationPath) {
            if (value.status === "known") {
                if (knownCode !== undefined && value.currencyCode !== knownCode) {
                    return rejectVendorValue("CONFLICT", currencyPath);
                }
                knownCode = value.currencyCode;
            }
        }
        checkCurrency(result.price.currency, vendorPath(vendorPath(path, "price"), "currency"));
        tiers.forEach((item, index) => checkCurrency(item.price.currency,
            vendorPath(vendorPath(vendorPath(tiersPath, index), "price"), "currency")));
        if (result.discount?.referencePrice !== undefined) {
            checkCurrency(result.discount.referencePrice.currency,
                vendorPath(vendorPath(vendorPath(path, "discount"), "referencePrice"), "currency"));
        }
        return result;
    };

    const shape = vendorObject({
        schemaVersion: required(vendorLiteral(CANONICAL_VENDOR_PRICING_VERSION)),
        productIdentity: required(createVendorProductIdentityDecoder(expectedScope)),
        observedAt: required(vendorTimestamp),
        sourceUpdatedAt: optional(vendorTimestamp),
        offers: required(vendorArray(offer, VENDOR_PRICING_VALIDATION_LIMITS.offers)),
    });
    return (value, path) => {
        const result = shape(value, path);
        const seen = new Set<string>();
        for (const [index, item] of result.offers.entries()) {
            if (item.externalOfferId !== undefined) {
                if (seen.has(item.externalOfferId)) {
                    return rejectVendorValue("CONFLICT", vendorPath(vendorPath(vendorPath(path, "offers"), index), "externalOfferId"));
                }
                seen.add(item.externalOfferId);
            }
        }
        return result;
    };
}

export function validateCanonicalVendorPricing(
    value: unknown,
    expectedScope: VendorCatalogScope,
    policy: VendorPricingValidationPolicy,
): VendorValidationResult<CanonicalVendorPricingObservation> {
    return validateVendorPayload(value, createVendorPricingDecoder(expectedScope, policy));
}
