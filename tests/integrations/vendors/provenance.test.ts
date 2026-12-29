import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type {
    CanonicalVendorProductIdentity,
    VendorCatalogScope,
} from "../../../src/lib/integrations/vendors/contracts/product";
import {
    CANONICAL_VENDOR_PROVENANCE_VERSION,
    type CanonicalVendorProvenance,
    type VendorEvidenceFingerprint,
    type VendorObservationKind,
} from "../../../src/lib/integrations/vendors/contracts/provenance";
import {
    assertVendorScopeConsistency,
    createProvenancedVendorObservationIdentity,
    createVendorNamespaceKey,
    createVendorObservationIdentity,
    createVendorProductKey,
    VENDOR_OBSERVATION_IDENTITY_VERSION,
    VendorIdentityError,
    type VendorIdentityErrorCode,
} from "../../../src/lib/integrations/vendors/provenance/identity";
import {
    compareVendorFingerprints,
    createVendorCanonicalFingerprint as canonical,
    createVendorRawEvidenceFingerprint as raw,
    serializeVendorCanonicalContent as serialize,
    validateVendorFingerprint,
    VENDOR_FINGERPRINT_VERSION,
    VENDOR_SERIALIZATION_LIMITS,
    VENDOR_SERIALIZATION_VERSION,
    VendorFingerprintError,
    type VendorFingerprintErrorCode,
} from "../../../src/lib/integrations/vendors/provenance/fingerprint";

const scope: VendorCatalogScope = Object.freeze({
    workspaceId: "workspace-a",
    connectionId: "connection-a",
    connectorId: "fixture-vendor",
    environment: "demonstration",
    catalogNamespace: "fixture-catalog",
});

function product(
    activeScope: VendorCatalogScope = scope,
    externalProductId = "00042",
    externalVariantId?: string,
): CanonicalVendorProductIdentity {
    return {
        scope: activeScope,
        externalProductId,
        ...(externalVariantId === undefined ? {} : { externalVariantId }),
    } as CanonicalVendorProductIdentity;
}

function identity(
    productIdentity = product(),
    retrievalEventId = "event-1",
    observationKind: VendorObservationKind = "pricing",
    observationDiscriminator?: string,
) {
    return createVendorObservationIdentity({
        productIdentity,
        retrievalEventId,
        observationKind,
        ...(observationDiscriminator === undefined ? {} : { observationDiscriminator }),
    });
}

function provenance(activeScope = scope): CanonicalVendorProvenance {
    // Isolated synthetic fixture, not a claim of full runtime payload validation.
    return {
        schemaVersion: CANONICAL_VENDOR_PROVENANCE_VERSION,
        scope: activeScope,
        observationKind: "pricing",
    } as CanonicalVendorProvenance;
}

function identityError(code: VendorIdentityErrorCode) {
    return (error: unknown): boolean =>
        error instanceof VendorIdentityError && error.code === code;
}

function fingerprintError(code: VendorFingerprintErrorCode) {
    return (error: unknown): boolean =>
        error instanceof VendorFingerprintError && error.code === code;
}

test("I01: deterministic namespace identity", () => {
    assert.equal(createVendorNamespaceKey(scope), createVendorNamespaceKey({ ...scope }));
});
test("I02: workspace isolation", () => {
    assert.notEqual(createVendorNamespaceKey(scope), createVendorNamespaceKey({ ...scope, workspaceId: "workspace-b" }));
});
test("I03: connection isolation", () => {
    assert.notEqual(createVendorNamespaceKey(scope), createVendorNamespaceKey({ ...scope, connectionId: "connection-b" }));
});
test("I04: environment isolation", () => {
    assert.notEqual(createVendorNamespaceKey(scope), createVendorNamespaceKey({ ...scope, environment: "production" }));
});
test("I05: catalog namespace isolation", () => {
    assert.notEqual(createVendorNamespaceKey(scope), createVendorNamespaceKey({ ...scope, catalogNamespace: "other-catalog" }));
});
test("I06: connector isolation", () => {
    assert.notEqual(createVendorNamespaceKey(scope), createVendorNamespaceKey({ ...scope, connectorId: "other-vendor" }));
});
test("I07: leading zero preservation", () => {
    assert.notEqual(createVendorProductKey(product(scope, "00042")), createVendorProductKey(product(scope, "42")));
});
test("I08: case-sensitive external identity", () => {
    assert.notEqual(createVendorProductKey(product(scope, "abc")), createVendorProductKey(product(scope, "ABC")));
});
test("I09: SKU changes preserve product identity", () => {
    const a = { ...product(), vendorSku: "SKU-A" };
    const b = { ...product(), vendorSku: "SKU-B" };
    assert.equal(createVendorProductKey(a), createVendorProductKey(b));
});
test("I10: variant isolation", () => {
    assert.notEqual(createVendorProductKey(product(scope, "42", "red")), createVendorProductKey(product(scope, "42", "blue")));
});
test("I11: delimiter boundaries preserved", () => {
    assert.notEqual(createVendorProductKey(product(scope, "a:b", "c")), createVendorProductKey(product(scope, "a", "b:c")));
});
test("I12: same event produces same observation", () => {
    assert.deepEqual(identity(), identity());
});
test("I13: independent events remain separate", () => {
    assert.notEqual(identity().observationKey, identity(product(), "event-2").observationKey);
});
test("I14: observation categories remain separate", () => {
    assert.notEqual(identity().observationKey, identity(product(), "event-1", "availability").observationKey);
});
test("I15: observation discriminators remain separate", () => {
    assert.notEqual(identity(product(), "event-1", "pricing", "retail").observationKey, identity(product(), "event-1", "pricing", "account").observationKey);
});
test("I16: matching scopes accepted", () => {
    assert.doesNotThrow(() => assertVendorScopeConsistency(scope, { ...scope }));
});
test("I17: mismatched scopes rejected", () => {
    assert.throws(() => assertVendorScopeConsistency(scope, { ...scope, workspaceId: "workspace-b" }), identityError("SCOPE_MISMATCH"));
});
test("I18: invalid environment rejected", () => {
    assert.throws(() => createVendorNamespaceKey({ ...scope, environment: "invalid" } as unknown as VendorCatalogScope), identityError("INVALID_ENVIRONMENT"));
});
test("I19: empty product identifier rejected", () => {
    assert.throws(() => identity(product(scope, "")), identityError("INVALID_IDENTIFIER"));
});
test("I20: invalid observation kind rejected", () => {
    assert.throws(() => identity(product(), "event-1", "invalid" as VendorObservationKind), identityError("INVALID_OBSERVATION_KIND"));
});
test("I21: empty retrieval event rejected", () => {
    assert.throws(() => identity(product(), ""), identityError("INVALID_IDENTIFIER"));
});
test("I22: observation identity is frozen and versioned", () => {
    assert.ok(Object.isFrozen(identity()));
    assert.equal(identity().schemaVersion, VENDOR_OBSERVATION_IDENTITY_VERSION);
});
test("I23: matching provenance produces expected identity", () => {
    assert.deepEqual(createProvenancedVendorObservationIdentity(product(), provenance(), "event-1"), identity());
});
test("I24: cross-workspace provenance rejected", () => {
    assert.throws(() => createProvenancedVendorObservationIdentity(product(), provenance({ ...scope, workspaceId: "other" }), "event-1"), identityError("SCOPE_MISMATCH"));
});
test("I25: cross-environment provenance rejected", () => {
    assert.throws(() => createProvenancedVendorObservationIdentity(product(), provenance({ ...scope, environment: "production" }), "event-1"), identityError("SCOPE_MISMATCH"));
});
test("I26: cross-connection provenance rejected", () => {
    assert.throws(() => createProvenancedVendorObservationIdentity(product(), provenance({ ...scope, connectionId: "other" }), "event-1"), identityError("SCOPE_MISMATCH"));
});

test("F01: deterministic serialization", () => {
    assert.equal(serialize({ z: 2, a: true }), '{"a":true,"z":2}');
});
test("F02: object ordering normalized", () => {
    assert.equal(serialize({ a: 1, b: 2 }), serialize({ b: 2, a: 1 }));
});
test("F03: nested ordering normalized", () => {
    assert.equal(serialize({ a: { y: 1, x: 2 } }), serialize({ a: { x: 2, y: 1 } }));
});
test("F04: equivalent objects yield same fingerprint", () => {
    assert.deepEqual(canonical({ z: 1, a: 2 }), canonical({ a: 2, z: 1 }));
});
test("F05: changed price changes fingerprint", () => {
    assert.notEqual(canonical({ price: "5.00" }).digest, canonical({ price: "6.00" }).digest);
});
test("F06: array ordering preserved", () => {
    assert.notEqual(canonical([1, 2]).digest, canonical([2, 1]).digest);
});
test("F07: null and absent properties distinguished", () => {
    assert.notEqual(canonical({ value: null }).digest, canonical({}).digest);
});
test("F08: string and number distinguished", () => {
    assert.notEqual(canonical("12").digest, canonical(12).digest);
});
test("F09: decimal representation preserved", () => {
    assert.notEqual(canonical("12.50").digest, canonical("12.500").digest);
});
test("F10: Unicode representation preserved", () => {
    assert.notEqual(canonical("\u00e9").digest, canonical("e\u0301").digest);
});
test("F11: boolean and numeric values distinguished", () => {
    assert.notEqual(canonical(true).digest, canonical(1).digest);
});
test("F12: undefined rejected", () => {
    assert.throws(() => serialize(undefined), fingerprintError("UNSUPPORTED_VALUE"));
});
test("F13: undefined object property rejected", () => {
    assert.throws(() => serialize({ value: undefined }), fingerprintError("UNSUPPORTED_VALUE"));
});
test("F14: function rejected", () => {
    assert.throws(() => serialize(() => 1), fingerprintError("UNSUPPORTED_VALUE"));
});
test("F15: bigint rejected", () => {
    assert.throws(() => serialize(1n), fingerprintError("UNSUPPORTED_VALUE"));
});
test("F16: NaN rejected", () => {
    assert.throws(() => serialize(NaN), fingerprintError("INVALID_NUMBER"));
});
test("F17: infinity rejected", () => {
    assert.throws(() => serialize(Infinity), fingerprintError("INVALID_NUMBER"));
});
test("F18: negative zero rejected", () => {
    assert.throws(() => serialize(-0), fingerprintError("INVALID_NUMBER"));
});
test("F19: unsafe integer rejected", () => {
    assert.throws(() => serialize(Number.MAX_SAFE_INTEGER + 1), fingerprintError("INVALID_NUMBER"));
});
test("F20: date object rejected", () => {
    assert.throws(() => serialize(new Date(0)), fingerprintError("INVALID_OBJECT"));
});
test("F21: map rejected", () => {
    assert.throws(() => serialize(new Map()), fingerprintError("INVALID_OBJECT"));
});
test("F22: sparse array rejected", () => {
    assert.throws(() => serialize(new Array(2)), fingerprintError("INVALID_ARRAY"));
});
test("F23: extended array rejected", () => {
    const array = Object.assign([1], { extra: true });
    assert.throws(() => serialize(array), fingerprintError("INVALID_ARRAY"));
});
test("F24: accessor rejected without invocation", () => {
    let invoked = false;
    const object = { get value() { invoked = true; return 1; } };
    assert.throws(() => serialize(object), fingerprintError("INVALID_OBJECT"));
    assert.equal(invoked, false);
});
test("F25: symbol key rejected", () => {
    assert.throws(() => serialize({ [Symbol("key")]: 1 }), fingerprintError("INVALID_OBJECT"));
});
test("F26: hidden property rejected", () => {
    const object = Object.defineProperty({}, "hidden", { value: 1 });
    assert.throws(() => serialize(object), fingerprintError("INVALID_OBJECT"));
});
test("F27: circular object rejected", () => {
    const object: { self?: unknown } = {};
    object.self = object;
    assert.throws(() => serialize(object), fingerprintError("CIRCULAR_REFERENCE"));
});
test("F28: circular array rejected", () => {
    const array: unknown[] = [];
    array.push(array);
    assert.throws(() => serialize(array), fingerprintError("CIRCULAR_REFERENCE"));
});
test("F29: shared noncircular reference accepted", () => {
    const shared = { value: 1 };
    assert.equal(serialize([shared, shared]), '[{"value":1},{"value":1}]');
});
test("F30: null-prototype object accepted", () => {
    const object: Record<string, unknown> = Object.create(null);
    object.value = 1;
    assert.equal(serialize(object), '{"value":1}');
});
test("F31: depth limit enforced", () => {
    let value: unknown = null;
    for (let i = 0; i <= VENDOR_SERIALIZATION_LIMITS.maximumDepth; i++) {
        value = [value];
    }
    assert.throws(() => serialize(value), fingerprintError("MAXIMUM_DEPTH_EXCEEDED"));
});
test("F32: node limit enforced", () => {
    const value = Array.from({ length: VENDOR_SERIALIZATION_LIMITS.maximumNodes }, () => null);
    assert.throws(() => serialize(value), fingerprintError("MAXIMUM_NODES_EXCEEDED"));
});
test("F33: canonical byte limit enforced", () => {
    assert.throws(() => canonical("x".repeat(VENDOR_SERIALIZATION_LIMITS.maximumBytes)), fingerprintError("MAXIMUM_BYTES_EXCEEDED"));
});
test("F34: raw byte limit enforced", () => {
    assert.throws(() => raw(new Uint8Array(VENDOR_SERIALIZATION_LIMITS.maximumBytes + 1), "raw-response-bytes"), fingerprintError("MAXIMUM_BYTES_EXCEEDED"));
});
test("F35: raw whitespace preserved", () => {
    assert.notEqual(raw(Buffer.from("{}"), "raw-response-bytes").digest, raw(Buffer.from("{ }"), "raw-response-bytes").digest);
});
test("F36: evidence domains separated", () => {
    const bytes = Buffer.from("fixture");
    assert.notEqual(raw(bytes, "raw-response-bytes").digest, raw(bytes, "external-document-bytes").digest);
});
test("F37: canonical and raw evidence separated", () => {
    assert.notEqual(canonical({}).digest, raw(Buffer.from("{}"), "raw-response-bytes").digest);
});
test("F38: independent SHA256 calculation matches", () => {
    const prefix = JSON.stringify(["opossum-vendor-evidence", VENDOR_FINGERPRINT_VERSION, "canonical-content", VENDOR_SERIALIZATION_VERSION]);
    const expected = createHash("sha256").update(prefix, "utf8").update("\u0000", "utf8").update('{"a":1}', "utf8").digest("hex");
    assert.equal(canonical({ a: 1 }).digest, expected);
});
test("F39: fingerprint format and metadata valid", () => {
    const value = canonical(null);
    assert.equal(value.algorithm, "sha256");
    assert.equal(value.scope, "canonical-content");
    assert.equal(value.fingerprintVersion, VENDOR_FINGERPRINT_VERSION);
    assert.match(value.digest, /^[a-f0-9]{64}$/u);
    assert.doesNotThrow(() => validateVendorFingerprint(value));
});
test("F40: fingerprint is frozen", () => {
    assert.ok(Object.isFrozen(canonical({})));
});
test("F41: matching fingerprints recognized", () => {
    assert.equal(compareVendorFingerprints(canonical(1), canonical(1)), "match");
});
test("F42: different fingerprints recognized", () => {
    assert.equal(compareVendorFingerprints(canonical(1), canonical(2)), "different");
});
test("F43: different evidence scopes incomparable", () => {
    assert.equal(compareVendorFingerprints(canonical("1"), raw(Buffer.from('"1"'), "raw-response-bytes")), "incomparable-scope");
});
test("F44: invalid digest rejected", () => {
    assert.throws(() => validateVendorFingerprint({ ...canonical(1), digest: "invalid" }), fingerprintError("INVALID_FINGERPRINT"));
});
test("F45: unsupported fingerprint version rejected", () => {
    assert.throws(() => validateVendorFingerprint({ ...canonical(1), fingerprintVersion: "0.0.0" } as unknown as VendorEvidenceFingerprint), fingerprintError("INVALID_FINGERPRINT"));
});
test("F46: invalid evidence scope rejected", () => {
    assert.throws(() => validateVendorFingerprint({ ...canonical(1), scope: "unknown" } as unknown as VendorEvidenceFingerprint), fingerprintError("INVALID_FINGERPRINT_SCOPE"));
});
test("F47: nonbyte raw evidence rejected", () => {
    assert.throws(() => raw("not bytes" as unknown as Uint8Array, "raw-response-bytes"), fingerprintError("UNSUPPORTED_VALUE"));
});
test("F48: serialization does not mutate source", () => {
    const object = Object.freeze({ z: Object.freeze([2, 1]), a: 3 });
    const original = JSON.stringify(object);
    serialize(object);
    assert.equal(JSON.stringify(object), original);
    assert.deepEqual(Object.keys(object), ["z", "a"]);
});
