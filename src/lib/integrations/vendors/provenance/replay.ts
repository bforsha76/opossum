import type {
    CanonicalVendorProductIdentity,
    VendorCatalogScope,
} from "../contracts/product";
import {
    CANONICAL_VENDOR_PROVENANCE_VERSION,
    type VendorEvidenceFingerprint,
    type VendorProvenancedObservation,
} from "../contracts/provenance";
import {
    assertVendorScopeConsistency,
    createProvenancedVendorObservationIdentity,
    createVendorNamespaceKey,
    VENDOR_OBSERVATION_IDENTITY_VERSION,
    type VendorObservationIdentity,
} from "./identity";
import {
    compareVendorFingerprints,
    createVendorCanonicalFingerprint,
    validateVendorFingerprint,
} from "./fingerprint";

export const VENDOR_REPLAY_VERSION = "1.0.0" as const;

export type VendorReplayErrorCode =
    | "INVALID_RECORD"
    | "INVALID_PROVENANCE"
    | "INVALID_FINGERPRINT_DOMAIN"
    | "EXACT_LOOKUP_MISMATCH"
    | "PREVIOUS_LOOKUP_MISMATCH";

export class VendorReplayError extends Error {
    constructor(
        readonly code: VendorReplayErrorCode,
        message: string,
    ) {
        super(message);
        this.name = "VendorReplayError";
    }
}

export interface VendorReplayRecord {
    readonly schemaVersion: typeof VENDOR_REPLAY_VERSION;
    readonly identity: VendorObservationIdentity;
    readonly fingerprint: VendorEvidenceFingerprint;
}

export interface VendorReplayInput {
    /** Must come from trusted server-side connection configuration. */
    readonly expectedScope: VendorCatalogScope;
    readonly productIdentity: CanonicalVendorProductIdentity;
    /** data must be validated canonical content, not an entire response envelope. */
    readonly observation: VendorProvenancedObservation<unknown>;
    /** Stable for retries; distinct for independent retrievals. */
    readonly retrievalEventId: string;
    readonly observationDiscriminator?: string;
}

export interface VendorReplayHistory {
    /** Existing record found by the candidate's exact observation key. */
    readonly exact?: VendorReplayRecord;
    /** Latest preceding accepted record for the same stream, excluding the candidate. */
    readonly previous?: VendorReplayRecord;
}

export type VendorReplayDecision =
    | Readonly<{ classification: "new-observation"; disposition: "accept" }>
    | Readonly<{ classification: "exact-replay"; disposition: "suppress" }>
    | Readonly<{ classification: "identity-conflict"; disposition: "reject" }>
    | Readonly<{ classification: "unchanged-content"; disposition: "accept" }>
    | Readonly<{ classification: "changed-content"; disposition: "accept" }>;

function invalidRecord(): never {
    throw new VendorReplayError("INVALID_RECORD", "Invalid vendor replay record.");
}

function isOpaqueId(value: unknown): value is string {
    return typeof value === "string" &&
        value.length > 0 && value.length <= 512 &&
        value.trim() === value &&
        !/[\u0000-\u001f\u007f]/u.test(value);
}

function tuple(value: unknown, length: number): readonly unknown[] {
    if (typeof value !== "string" || value.length > 65536) {
        return invalidRecord();
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        return invalidRecord();
    }
    if (!Array.isArray(parsed) || parsed.length !== length ||
        JSON.stringify(parsed) !== value) {
        return invalidRecord();
    }
    return parsed;
}

/**
 * Validate persisted key structure and cross-field consistency.
 * This is structural validation, not authentication or authorization.
 * No caller-supplied stream key is trusted.
 */
function streamKey(record: VendorReplayRecord): string {
    if (!record || typeof record !== "object" ||
        record.schemaVersion !== VENDOR_REPLAY_VERSION ||
        !record.identity || typeof record.identity !== "object") {
        return invalidRecord();
    }
    const identity = record.identity;
    if (identity.schemaVersion !== VENDOR_OBSERVATION_IDENTITY_VERSION) {
        return invalidRecord();
    }

    const ns = tuple(identity.namespaceKey, 7);
    if (ns[0] !== "vendor-namespace" ||
        ns[1] !== VENDOR_OBSERVATION_IDENTITY_VERSION ||
        !isOpaqueId(ns[2]) || !isOpaqueId(ns[3]) ||
        !isOpaqueId(ns[4]) || !isOpaqueId(ns[6]) ||
        (ns[5] !== "demonstration" && ns[5] !== "sandbox" && ns[5] !== "production")) {
        return invalidRecord();
    }
    const scope: VendorCatalogScope = {
        workspaceId: ns[2],
        connectionId: ns[3],
        connectorId: ns[4],
        environment: ns[5],
        catalogNamespace: ns[6],
    };
    if (createVendorNamespaceKey(scope) !== identity.namespaceKey) {
        return invalidRecord();
    }

    const product = tuple(identity.productKey, 5);
    if (product[0] !== "vendor-product" ||
        product[1] !== VENDOR_OBSERVATION_IDENTITY_VERSION ||
        product[2] !== identity.namespaceKey ||
        !isOpaqueId(product[3]) ||
        (product[4] !== null && !isOpaqueId(product[4]))) {
        return invalidRecord();
    }

    const observation = tuple(identity.observationKey, 6);
    const kind = identity.observationKind;
    if (observation[0] !== "vendor-observation" ||
        observation[1] !== VENDOR_OBSERVATION_IDENTITY_VERSION ||
        observation[2] !== identity.productKey ||
        observation[3] !== kind ||
        (kind !== "product" && kind !== "pricing" && kind !== "availability" &&
            kind !== "specifications" && kind !== "documentation") ||
        !isOpaqueId(identity.retrievalEventId) ||
        observation[4] !== identity.retrievalEventId ||
        (observation[5] !== null && !isOpaqueId(observation[5]))) {
        return invalidRecord();
    }

    validateVendorFingerprint(record.fingerprint);
    if (record.fingerprint.scope !== "canonical-content") {
        throw new VendorReplayError(
            "INVALID_FINGERPRINT_DOMAIN",
            "Replay classification requires canonical-content fingerprints.",
        );
    }
    return JSON.stringify([
        "vendor-observation-stream",
        VENDOR_REPLAY_VERSION,
        identity.productKey,
        kind,
        observation[5],
    ]);
}

export function createVendorReplayRecord(input: VendorReplayInput): VendorReplayRecord {
    const provenance = input?.observation?.provenance;
    if (!provenance || provenance.schemaVersion !== CANONICAL_VENDOR_PROVENANCE_VERSION) {
        throw new VendorReplayError("INVALID_PROVENANCE", "Unsupported vendor provenance.");
    }
    assertVendorScopeConsistency(input.expectedScope, provenance.scope);
    const identity = createProvenancedVendorObservationIdentity(
        input.productIdentity,
        provenance,
        input.retrievalEventId,
        input.observationDiscriminator,
    );
    const fingerprint = createVendorCanonicalFingerprint(input.observation.data);
    const record = Object.freeze({
        schemaVersion: VENDOR_REPLAY_VERSION,
        identity,
        fingerprint,
    });
    streamKey(record);
    return record;
}

/** Lookup key excluding retrieval event; includes namespace, product, kind and discriminator. */
export function createVendorReplayStreamKey(record: VendorReplayRecord): string {
    return streamKey(record);
}

/**
 * Pure offline comparison. No history is created or mutated here.
 * The caller must supply exact and previous records from trusted history,
 * determine chronology and perform atomic compare-and-insert in a later phase.
 * Identical canonical content from separate events is still accepted.
 */
export function classifyVendorObservationReplay(
    candidate: VendorReplayRecord,
    history: VendorReplayHistory = {},
): VendorReplayDecision {
    const candidateStream = streamKey(candidate);
    if (!history || typeof history !== "object" || Array.isArray(history)) {
        return invalidRecord();
    }

    const exact = history.exact;
    const previous = history.previous;

    if (exact !== undefined) {
        const exactStream = streamKey(exact);
        if (exactStream !== candidateStream ||
            exact.identity.observationKey !== candidate.identity.observationKey) {
            throw new VendorReplayError("EXACT_LOOKUP_MISMATCH", "Exact history lookup does not match candidate.");
        }
    }

    if (previous !== undefined) {
        const previousStream = streamKey(previous);
        if (previousStream !== candidateStream ||
            previous.identity.observationKey === candidate.identity.observationKey) {
            throw new VendorReplayError("PREVIOUS_LOOKUP_MISMATCH", "Previous history lookup does not match candidate stream.");
        }
    }

    if (exact !== undefined) {
        return compareVendorFingerprints(candidate.fingerprint, exact.fingerprint) === "match"
            ? Object.freeze({ classification: "exact-replay", disposition: "suppress" })
            : Object.freeze({ classification: "identity-conflict", disposition: "reject" });
    }

    if (previous === undefined) {
        return Object.freeze({ classification: "new-observation", disposition: "accept" });
    }

    return compareVendorFingerprints(candidate.fingerprint, previous.fingerprint) === "match"
        ? Object.freeze({ classification: "unchanged-content", disposition: "accept" })
        : Object.freeze({ classification: "changed-content", disposition: "accept" });
}
