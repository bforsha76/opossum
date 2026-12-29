import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanonicalVendorProductIdentity, VendorCatalogScope } from "../../../src/lib/integrations/vendors/contracts/product";
import { CANONICAL_VENDOR_PROVENANCE_VERSION, type CanonicalVendorProvenance, type VendorObservationKind } from "../../../src/lib/integrations/vendors/contracts/provenance";
import { createVendorCanonicalFingerprint, createVendorRawEvidenceFingerprint } from "../../../src/lib/integrations/vendors/provenance/fingerprint";
import {
    classifyVendorObservationReplay as classify,
    createVendorReplayRecord as create,
    createVendorReplayStreamKey as stream,
    VendorReplayError,
    type VendorReplayInput,
    type VendorReplayRecord,
} from "../../../src/lib/integrations/vendors/provenance/replay";

const scope: VendorCatalogScope = {
    workspaceId: "workspace-a",
    connectionId: "connection-a",
    connectorId: "fixture-vendor",
    environment: "demonstration",
    catalogNamespace: "fixture-catalog",
};

function fixture(
    event = "event-1",
    data: unknown = { price: "12.50", currency: "USD" },
    options: {
        scope?: VendorCatalogScope;
        kind?: VendorObservationKind;
        productId?: string;
        variant?: string;
        discriminator?: string;
    } = {},
): VendorReplayInput {
    const activeScope = options.scope ?? scope;
    // Minimal synthetic provenance: only fields used by this isolated phase.
    // This is deliberately not a full runtime payload-validation fixture.
    const provenance = {
        schemaVersion: CANONICAL_VENDOR_PROVENANCE_VERSION,
        scope: activeScope,
        observationKind: options.kind ?? "pricing",
    } as CanonicalVendorProvenance;
    const productIdentity = {
        scope: activeScope,
        externalProductId: options.productId ?? "00042",
        ...(options.variant === undefined ? {} : { externalVariantId: options.variant }),
    } as CanonicalVendorProductIdentity;
    return {
        expectedScope: activeScope,
        productIdentity,
        observation: { provenance, data },
        retrievalEventId: event,
        ...(options.discriminator === undefined ? {} : { observationDiscriminator: options.discriminator }),
    };
}

function error(code: string) {
    return (value: unknown): boolean =>
        value instanceof VendorReplayError && value.code === code;
}

test("R01: new observation accepted", () => {
    assert.deepEqual(classify(create(fixture())), { classification: "new-observation", disposition: "accept" });
});
test("R02: exact replay suppressed", () => {
    const existing = create(fixture());
    assert.deepEqual(classify(create(fixture()), { exact: existing }), { classification: "exact-replay", disposition: "suppress" });
});
test("R03: reorder of canonical keys is still replay", () => {
    const existing = create(fixture());
    assert.equal(classify(create(fixture("event-1", { currency: "USD", price: "12.50" })), { exact: existing }).classification, "exact-replay");
});
test("R04: same identity with changed content rejected", () => {
    const existing = create(fixture());
    assert.deepEqual(classify(create(fixture("event-1", { price: "13.00" })), { exact: existing }), { classification: "identity-conflict", disposition: "reject" });
});
test("R05: later retrieval of identical content accepted", () => {
    assert.deepEqual(classify(create(fixture("event-2")), { previous: create(fixture()) }), { classification: "unchanged-content", disposition: "accept" });
});
test("R06: later retrieval of different content accepted", () => {
    assert.deepEqual(classify(create(fixture("event-2", { price: "15.00" })), { previous: create(fixture()) }), { classification: "changed-content", disposition: "accept" });
});
test("R07: decimal representation remains distinct", () => {
    assert.equal(classify(create(fixture("event-2", { price: "12.500", currency: "USD" })), { previous: create(fixture()) }).classification, "changed-content");
});
test("R08: exact lookup takes precedence over previous", () => {
    const candidate = create(fixture("event-2"));
    assert.equal(classify(candidate, { exact: candidate, previous: create(fixture("event-1", { price: "8" })) }).classification, "exact-replay");
});
test("R09: conflict takes precedence over matching previous", () => {
    const candidate = create(fixture("event-2"));
    assert.equal(classify(candidate, { exact: create(fixture("event-2", { price: "8" })), previous: create(fixture()) }).classification, "identity-conflict");
});
test("R10: bad exact retrieval lookup rejected", () => {
    assert.throws(() => classify(create(fixture("event-2")), { exact: create(fixture()) }), error("EXACT_LOOKUP_MISMATCH"));
});
test("R11: exact record cannot masquerade as previous", () => {
    const candidate = create(fixture());
    assert.throws(() => classify(candidate, { previous: candidate }), error("PREVIOUS_LOOKUP_MISMATCH"));
});
test("R12: same stream independent retrievals", () => {
    assert.equal(stream(create(fixture())), stream(create(fixture("event-2"))));
});
test("R13: distinct products isolated", () => {
    const candidate = create(fixture("event-2"));
    const previous = create(fixture("event-1", null, { productId: "42" }));
    assert.notEqual(stream(candidate), stream(previous));
    assert.throws(() => classify(candidate, { previous }), error("PREVIOUS_LOOKUP_MISMATCH"));
});
test("R14: variant isolation", () => {
    assert.notEqual(stream(create(fixture())), stream(create(fixture("event-1", null, { variant: "red" }))));
});
test("R15: observation kind isolation", () => {
    assert.notEqual(stream(create(fixture())), stream(create(fixture("event-1", null, { kind: "availability" }))));
});
test("R16: discriminator isolation", () => {
    const one = create(fixture("event-1", null, { discriminator: "retail" }));
    const two = create(fixture("event-2", null, { discriminator: "account" }));
    assert.notEqual(stream(one), stream(two));
    assert.throws(() => classify(two, { previous: one }), error("PREVIOUS_LOOKUP_MISMATCH"));
});
test("R17: same discriminator across retrievals", () => {
    assert.equal(stream(create(fixture("event-1", null, { discriminator: "retail" }))), stream(create(fixture("event-2", null, { discriminator: "retail" }))));
});
const boundaries: ReadonlyArray<readonly [string, VendorCatalogScope]> = [
    ["workspace", { ...scope, workspaceId: "workspace-b" }],
    ["connection", { ...scope, connectionId: "connection-b" }],
    ["connector", { ...scope, connectorId: "other-vendor" }],
    ["environment", { ...scope, environment: "production" }],
    ["namespace", { ...scope, catalogNamespace: "other-catalog" }],
];
for (const [label, other] of boundaries) {
    test("R18: " + label + " history isolation", () => {
        const candidate = create(fixture("event-2"));
        const previous = create(fixture("event-1", null, { scope: other }));
        assert.notEqual(stream(candidate), stream(previous));
        assert.throws(() => classify(candidate, { previous }), error("PREVIOUS_LOOKUP_MISMATCH"));
        assert.throws(() => classify(candidate, { exact: previous }), error("EXACT_LOOKUP_MISMATCH"));
    });
}
test("R19: expected scope boundary enforced", () => {
    assert.throws(() => create({ ...fixture(), expectedScope: { ...scope, workspaceId: "workspace-b" } }), /scopes do not match/);
});
test("R20: product and provenance scope must agree", () => {
    const input = fixture();
    assert.throws(() => create({ ...input, productIdentity: { ...input.productIdentity, scope: { ...scope, connectionId: "other" } } }), /scopes do not match/);
});
test("R21: invalid provenance version rejected", () => {
    const input = fixture();
    assert.throws(() => create({ ...input, observation: { ...input.observation, provenance: { ...input.observation.provenance, schemaVersion: "0.0.0" } as unknown as CanonicalVendorProvenance } }), error("INVALID_PROVENANCE"));
});
test("R22: invalid retrieval event rejected", () => {
    assert.throws(() => create(fixture("")));
});
test("R23: unsupported canonical data rejected", () => {
    assert.throws(() => create(fixture("event-1", { missing: undefined })));
});
test("R24: record contains derived fingerprint and is frozen", () => {
    const record = create(fixture());
    assert.deepEqual(record.fingerprint, createVendorCanonicalFingerprint(fixture().observation.data));
    assert.ok(Object.isFrozen(record));
    assert.ok(Object.isFrozen(record.identity));
    assert.ok(Object.isFrozen(record.fingerprint));
    assert.ok(Object.isFrozen(classify(record)));
});
test("R25: raw evidence domain cannot be used", () => {
    const record = create(fixture());
    assert.throws(() => classify({ ...record, fingerprint: createVendorRawEvidenceFingerprint(new Uint8Array([1]), "raw-response-bytes") }), error("INVALID_FINGERPRINT_DOMAIN"));
});
test("R26: malformed fingerprint rejected", () => {
    const record = create(fixture());
    assert.throws(() => classify({ ...record, fingerprint: { ...record.fingerprint, digest: "invalid" } }));
});
test("R27: inconsistent observation identity rejected", () => {
    const record = create(fixture());
    assert.throws(() => classify({ ...record, identity: { ...record.identity, retrievalEventId: "forged" } }), error("INVALID_RECORD"));
});
test("R28: inconsistent product key rejected", () => {
    const record = create(fixture());
    assert.throws(() => classify({ ...record, identity: { ...record.identity, productKey: create(fixture("event-1", null, { productId: "other" })).identity.productKey } }), error("INVALID_RECORD"));
});
test("R29: inconsistent namespace rejected", () => {
    const record = create(fixture());
    assert.throws(() => classify({ ...record, identity: { ...record.identity, namespaceKey: create(fixture("event-1", null, { scope: { ...scope, workspaceId: "other" } })).identity.namespaceKey } }), error("INVALID_RECORD"));
});
test("R30: serialized history record remains comparable", () => {
    const record = create(fixture());
    const restored = JSON.parse(JSON.stringify(record)) as VendorReplayRecord;
    assert.equal(classify(record, { exact: restored }).classification, "exact-replay");
});
test("R31: malformed history never silently accepted", () => {
    const record = create(fixture());
    assert.throws(() => classify(record, { previous: null as unknown as VendorReplayRecord }), error("INVALID_RECORD"));
});
test("R32: no content or history mutation", () => {
    const data = { price: "5.00" };
    const input = fixture("event-1", data);
    const record = create(input);
    const snapshot = JSON.stringify(record);
    const history = Object.freeze({ exact: record });
    classify(create(input), history);
    assert.deepEqual(data, { price: "5.00" });
    assert.equal(JSON.stringify(record), snapshot);
});
test("R33: delimiter boundaries remain distinct", () => {
    const a = create(fixture("event-1", null, { productId: "a:b", discriminator: "c" }));
    const b = create(fixture("event-1", null, { productId: "a", discriminator: "b:c" }));
    assert.notEqual(stream(a), stream(b));
});
test("R34: malformed version rejected", () => {
    const record = create(fixture());
    assert.throws(() => classify({ ...record, schemaVersion: "0.0.0" } as unknown as VendorReplayRecord), error("INVALID_RECORD"));
});
test("R35: same event changed content never matches", () => {
    const candidate = create(fixture());
    const changed = create(fixture("event-1", { price: "99" }));
    assert.equal(classify(candidate, { exact: changed }).classification, "identity-conflict");
});
