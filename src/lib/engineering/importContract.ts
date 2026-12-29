/** Versioned, evidence-only engineering import API DTOs. No database or provider access. */
export const IMPORT_PROVIDER = "open-pdf-studio" as const;
export const IMPORT_SOURCE_CONTRACT = "opossum.open-pdf-studio.provenance.v1" as const;
export const IMPORT_NORMALIZED_SCHEMA = "opossum.engineering-import.redacted.v1" as const;
export const IMPORT_LIMITATIONS = Object.freeze({
  localFileFingerprintReported: true, opossumDrawingRevisionVerified: false,
  annotationMembershipInFileVerified: false, calibrationVerified: false,
  snapshotIsAtomic: false, eligibleForOperationalImport: false,
} as const);
export const IMPORT_LIMITS = Object.freeze({
  bodyBytes: 8 * 1024 * 1024, payloadBytes: 6 * 1024 * 1024,
  observationBytes: 900 * 1024, queryBytes: 4096, defaultPage: 25,
  maxPage: 50, annotations: 10000, schedules: 100, groups: 1000,
});
export type SourceLimitations = typeof IMPORT_LIMITATIONS;
export type ImportScope = { workspaceId: string; projectId: string };
export type QuantityKind = "length" | "area";
export type ImportQuantity = {
  kind: QuantityKind; sourceValue: number; sourceUnit: string;
  normalizedValue: number; normalizedUnit: "mm" | "m²";
  precision: "display-rounded" | "structured-number"; displayDecimals: number | null;
};
export type AnnotationClassification = "measurement-candidate" | "unresolved-measurement" |
  "unresolved-physical-count" | "presentation-only" | "review-markup" | "unclassified";
type EvidenceIdentity = { sourceId: string; observationKey: string; reportedEvidenceDigest: string };
export type ImportAnnotation = EvidenceIdentity & {
  kind: "annotation"; classification: AnnotationClassification; page: number;
  annotationType: string; layerReference: string | null; quantity: ImportQuantity | null; issues: string[];
};
export type ScheduleTotal =
  | { key: QuantityKind; status: "unlinked-observation"; quantity: ImportQuantity; issue: null }
  | { key: QuantityKind; status: "unresolved"; quantity: null; issue: string }
  | { key: QuantityKind; status: "not-applicable"; quantity: null; issue: null };
export type ScheduleGroup = { includedElementCount: number; totals: ScheduleTotal[] };
export type ImportSchedule = EvidenceIdentity & ScheduleGroup & {
  kind: "schedule"; classification: "schedule-observation"; groups: ScheduleGroup[];
};
export type ImportObservation = ImportAnnotation | ImportSchedule;
export type CapturePayload = {
  provider: typeof IMPORT_PROVIDER; sourceContract: typeof IMPORT_SOURCE_CONTRACT;
  normalizedSchema: typeof IMPORT_NORMALIZED_SCHEMA; sourceFileSha256: string;
  byteLength: number; pageCount: number; sourceLimitations: SourceLimitations;
  reportedOverlapCount: number; observations: ImportObservation[];
};
export type AssociatePayload = { documentId: string; drawingEventId: string; expectedAssociationNo: number; reason: string };
export type ReviewDecision = "start" | "acknowledge" | "reject" | "archive" | "restore";
type ReviewBase = { batchId: string; expectedEventNo: number; reason: string };
export type ReviewPayload = ReviewBase & (
  { decision: "acknowledge"; expectedAssociationId: string } |
  { decision: Exclude<ReviewDecision, "acknowledge">; expectedAssociationId: null }
);
export type ImportCommand = ImportScope & { requestId: string } & (
  { kind: "capture"; payload: CapturePayload } |
  { kind: "associate"; payload: AssociatePayload } |
  { kind: "review"; payload: ReviewPayload }
);
export type ImportStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 500 | 503;
const messages: Record<ImportStatus, string> = {
  400: "Invalid engineering import request.", 401: "Authentication required.",
  403: "Engineering import access denied.", 404: "Engineering import not found.",
  409: "Engineering import conflict. Refresh and retry.", 413: "Engineering import request exceeds limits.",
  415: "Unsupported engineering import request format.", 500: "Engineering import request failed.",
  503: "Engineering import temporarily unavailable.",
};
export class ImportError extends Error {
  constructor(public readonly status: ImportStatus = 400) { super(messages[status]); this.name = "ImportError"; }
}
export function importErrorBody(status: ImportStatus): { error: string } { return { error: messages[status] }; }
export type ReviewStatus = "pending" | "in_review" | "acknowledged_evidence_only" | "rejected" | "archived";
export type BatchCursor = { beforeCapturedAt: string; beforeBatchId: string };
export type ImportQuery = ImportScope & (
  { mode: "list"; state: "active" | "archived" | "all"; limit: number; cursor: BatchCursor | null } |
  { mode: "detail"; batchId: string } |
  { mode: "observations"; batchId: string; limit: number; afterObservationId: string | null } |
  { mode: "observation"; batchId: string; observationId: string } |
  { mode: "reviewHistory"; batchId: string; limit: number; beforeEventNo: number | null } |
  { mode: "associationHistory"; batchId: string; limit: number; beforeAssociationNo: number | null } |
  { mode: "receipt"; requestId: string }
);
export type BatchSummary = {
  batchId: string; documentId: string; sourceFileSha256: string; byteLength: number; pageCount: number;
  provider: typeof IMPORT_PROVIDER; sourceContract: typeof IMPORT_SOURCE_CONTRACT;
  normalizedSchema: typeof IMPORT_NORMALIZED_SCHEMA; trustClass: "unverified-submission";
  sourceLimitations: SourceLimitations; annotationCount: number; scheduleCount: number; reportedOverlapCount: number;
  capturedBy: string; capturedAt: string; reviewStatus: ReviewStatus; reviewEventNo: number;
  reviewEventId: string | null; reviewedAssociationId: string | null; lastReviewer: string | null; reviewedAt: string | null;
  associationId: string | null; associationNo: number | null; drawingEventId: string | null;
  currentRevisionMatch: boolean; acknowledgementStale: boolean; conflictingEvidence: boolean;
  eligibleForOperationalImport: false;
};
export type ObservationSummary = EvidenceIdentity & {
  observationId: string; kind: ImportObservation["kind"]; classification: ImportObservation["classification"];
  page: number | null; storedPayloadDigest: string; receiptDisposition: "new" | "replay" | "conflict";
};
export type AssociationEvent = {
  associationId: string; associationNo: number; documentId: string; drawingEventId: string; reason: string;
  actor: string; recordedAt: string;
};
export type ReviewEvent = {
  reviewEventId: string; eventNo: number; batchId: string; documentId: string; associationId: string | null;
  decision: ReviewDecision; reason: string; actor: string; recordedAt: string;
};
export type ImportReceipt = {
  commandId: string; requestId: string; recordedAt: string; eligibleForOperationalImport: false;
} & (
  { kind: "capture"; batchId: string; documentId: string } |
  { kind: "associate"; documentId: string; associationId: string; associationNo: number; drawingEventId: string } |
  { kind: "review"; batchId: string; reviewEventId: string; eventNo: number; decision: ReviewDecision; associationId: string | null }
);
export type ImportWriteResponse = { receipt: ImportReceipt; replayed: boolean };
export type ImportReadResponse = { canWrite: boolean } & (
  { mode: "list"; batches: BatchSummary[]; nextCursor: BatchCursor | null } |
  { mode: "detail"; batch: BatchSummary } |
  { mode: "observations"; batchId: string; observations: ObservationSummary[]; nextCursor: string | null } |
  { mode: "observation"; batchId: string; observation: ObservationSummary & { payload: ImportObservation } } |
  { mode: "reviewHistory"; batchId: string; events: ReviewEvent[]; nextCursor: number | null } |
  { mode: "associationHistory"; batchId: string; events: AssociationEvent[]; nextCursor: number | null } |
  { mode: "receipt"; receipt: ImportReceipt }
);
