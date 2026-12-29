import "server-only";
import type { PoolClient } from "pg";
import { ImportError } from "./importContract";
import type { ImportCommand, ImportReceipt, ImportReadResponse, ImportScope, ImportWriteResponse, ReviewDecision } from "./importContract";
import { readImportCommand, readImportUuid } from "./importCommand";
import { readImportQuery } from "./importQuery";
import { authenticatedImportIdentity, authorizeImportProject, recheckImportSession, withImportTransaction } from "./importAccess";

type ReceiptRow = {
  commandId: string; requestId: string; recordedAt: string; kind: string;
  captureBatchId: string | null; captureDocumentId: string | null;
  associationId: string | null; associationDocumentId: string | null;
  associationNo: number | null; drawingEventId: string | null;
  reviewEventId: string | null; reviewBatchId: string | null;
  eventNo: number | null; decision: string | null; reviewedAssociationId: string | null;
};
const internal = (): never => { throw new ImportError(500); };
function dbUuid(value: unknown): string {
  try {
    const id = readImportUuid(value);
    if (value === id) return id;
  } catch { /* database result is invalid; do not expose it */ }
  return internal();
}
function dbSequence(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647) return internal();
  return value;
}
function dbTimestamp(value: unknown): string {
  if (typeof value !== "string" || value.length !== 27 ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(value) ||
      value.startsWith("0000")) return internal();
  const ms = value.slice(0,23)+"Z", date = new Date(ms);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== ms) return internal();
  return value;
}

// A receipt is always projected from the immutable command and its exact child
// row, never from latest revision/review state, and never from client input.
const receiptSelect = `
  SELECT c.command_id AS "commandId",c.request_id AS "requestId",c.kind,
    to_char(c.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "recordedAt",
    b.batch_id AS "captureBatchId",b.document_id AS "captureDocumentId",
    l.association_id AS "associationId",l.document_id AS "associationDocumentId",
    l.association_no AS "associationNo",l.drawing_event_id AS "drawingEventId",
    r.review_event_id AS "reviewEventId",r.batch_id AS "reviewBatchId",
    r.event_no AS "eventNo",r.decision,r.association_id AS "reviewedAssociationId"
  FROM public.engineering_import_commands c
  LEFT JOIN public.engineering_import_batches b
    ON (b.workspace_id,b.project_id,b.batch_id)=(c.workspace_id,c.project_id,c.command_id)
  LEFT JOIN public.engineering_import_revision_links l
    ON (l.workspace_id,l.project_id,l.association_id)=(c.workspace_id,c.project_id,c.command_id)
  LEFT JOIN public.engineering_import_review_events r
    ON (r.workspace_id,r.project_id,r.review_event_id)=(c.workspace_id,c.project_id,c.command_id)
  WHERE c.workspace_id=$1::uuid AND c.project_id=$2::uuid
    AND c.request_id=$3::uuid AND c.actor=$4::uuid`;

function projectReceipt(row: ReceiptRow, requestId: string): ImportReceipt {
  const commandId = dbUuid(row.commandId);
  if (dbUuid(row.requestId) !== requestId) return internal();
  const base = {commandId,requestId,recordedAt:dbTimestamp(row.recordedAt),eligibleForOperationalImport:false as const};
  if (row.kind === "capture") {
    if (row.captureBatchId !== commandId ||
      [row.associationId,row.associationDocumentId,row.associationNo,row.drawingEventId,
       row.reviewEventId,row.reviewBatchId,row.eventNo,row.decision,row.reviewedAssociationId].some(v=>v!==null)) return internal();
    return {...base,kind:"capture",batchId:dbUuid(row.captureBatchId),documentId:dbUuid(row.captureDocumentId)};
  }
  if (row.kind === "associate") {
    if (row.associationId !== commandId ||
      [row.captureBatchId,row.captureDocumentId,row.reviewEventId,row.reviewBatchId,
       row.eventNo,row.decision,row.reviewedAssociationId].some(v=>v!==null)) return internal();
    return {...base,kind:"associate",documentId:dbUuid(row.associationDocumentId),
      associationId:dbUuid(row.associationId),associationNo:dbSequence(row.associationNo),drawingEventId:dbUuid(row.drawingEventId)};
  }
  if (row.kind === "review") {
    if (row.reviewEventId !== commandId ||
      [row.captureBatchId,row.captureDocumentId,row.associationId,row.associationDocumentId,row.associationNo,row.drawingEventId].some(v=>v!==null)) return internal();
    const d = row.decision;
    if (d !== "start" && d !== "acknowledge" && d !== "reject" && d !== "archive" && d !== "restore") return internal();
    if (d !== "acknowledge" && row.reviewedAssociationId !== null) return internal();
    const decision: ReviewDecision = d;
    return {...base,kind:"review",batchId:dbUuid(row.reviewBatchId),reviewEventId:dbUuid(row.reviewEventId),
      eventNo:dbSequence(row.eventNo),decision,associationId:decision==="acknowledge"?dbUuid(row.reviewedAssociationId):null};
  }
  return internal();
}

function confirmCommand(receipt: ImportReceipt, command: ImportCommand): void {
  if (receipt.kind !== command.kind || receipt.requestId !== command.requestId) return internal();
  if (receipt.kind === "associate" && command.kind === "associate") {
    if (receipt.documentId !== command.payload.documentId || receipt.drawingEventId !== command.payload.drawingEventId ||
      receipt.associationNo !== command.payload.expectedAssociationNo + 1) return internal();
  }
  if (receipt.kind === "review" && command.kind === "review") {
    if (receipt.batchId !== command.payload.batchId || receipt.decision !== command.payload.decision ||
      receipt.eventNo !== command.payload.expectedEventNo + 1 || receipt.associationId !== command.payload.expectedAssociationId) return internal();
  }
}

async function append(client: PoolClient, command: ImportCommand, actor: string, sessionId: string): Promise<ImportWriteResponse> {
  const {workspaceId,projectId,requestId,kind} = command;
  const payload = JSON.stringify(command.payload);
  // Exactly one command insert, no ON CONFLICT. The trigger decides whether an
  // exact authenticated replay returns no row. All effects are DB-owned.
  const inserted = await client.query<{commandId:string}>(`
    INSERT INTO public.engineering_import_commands
      (workspace_id,project_id,request_id,kind,actor,session_check,payload)
    VALUES ($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,$6::uuid,$7::jsonb)
    RETURNING command_id AS "commandId"`,
    [workspaceId,projectId,requestId,kind,actor,sessionId,payload]);
  const replayed = inserted.rowCount === 0 && inserted.rows.length === 0;
  if (!replayed && (inserted.rowCount !== 1 || inserted.rows.length !== 1)) return internal();
  const expectedCommandId = replayed ? null : dbUuid(inserted.rows[0].commandId);
  // A new SQL statement sees the completed AFTER-trigger children. The same
  // scoped lookup proves exact stored JSONB equality on replay and on creation.
  const original = await client.query<ReceiptRow>(receiptSelect+`
    AND c.kind=$5::text AND c.payload=$6::jsonb
    AND c.request_digest=public.engineering_import_hash($6::jsonb)`,
    [workspaceId,projectId,requestId,actor,kind,payload]);
  if (original.rowCount === 0 && original.rows.length === 0)
    throw new ImportError(replayed ? 409 : 500);
  if (original.rowCount !== 1 || original.rows.length !== 1) return internal();
  const receipt = projectReceipt(original.rows[0],requestId);
  if (expectedCommandId !== null && receipt.commandId !== expectedCommandId) return internal();
  confirmCommand(receipt,command);
  return {receipt,replayed};
}

/** HTTP adapter must independently validate origin and authenticate before calling.
 * Migration 081 owns evidence creation, association, lifecycle, duplicate handling and audit.
 */
export async function appendImportCommand(value: unknown, userId: string, sessionId: string): Promise<ImportWriteResponse> {
  const identity = authenticatedImportIdentity(userId,sessionId);
  const command = readImportCommand(value);
  return withImportTransaction(async client => {
    await authorizeImportProject(client,command,identity,true);
    const result = await append(client,command,identity.actor,identity.sessionId);
    await recheckImportSession(client,identity);
    return result;
  });
}

/** Actor-scoped receipt GET. This is not a write replay; read-only roles may
 * retrieve their own historical receipts if still authorized in this project.
 */
export async function readImportReceipt(params: URLSearchParams, userId: string, sessionId: string):
  Promise<Extract<ImportReadResponse,{mode:"receipt"}>> {
  const identity = authenticatedImportIdentity(userId,sessionId);
  const q = readImportQuery(params);
  if (q.mode !== "receipt") throw new ImportError(400);
  const scope: ImportScope = q;
  return withImportTransaction(async client => {
    const canWrite = await authorizeImportProject(client,scope,identity,false);
    const result = await client.query<ReceiptRow>(receiptSelect,[q.workspaceId,q.projectId,q.requestId,identity.actor]);
    if (result.rowCount === 0 && result.rows.length === 0) throw new ImportError(404);
    if (result.rowCount !== 1 || result.rows.length !== 1) return internal();
    const receipt = projectReceipt(result.rows[0],q.requestId);
    await recheckImportSession(client,identity);
    return {mode:"receipt",canWrite,receipt};
  });
}
