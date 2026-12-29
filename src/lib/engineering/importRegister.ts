import "server-only";
import type { PoolClient } from "pg";
import {
  IMPORT_PROVIDER, IMPORT_SOURCE_CONTRACT, IMPORT_NORMALIZED_SCHEMA, IMPORT_LIMITATIONS,
  IMPORT_LIMITS, ImportError,
} from "./importContract";
import type {
  ImportQuery, ImportReadResponse, BatchSummary, BatchCursor, ObservationSummary,
  ImportObservation, ReviewEvent, AssociationEvent,
} from "./importContract";
import { readImportCommand, readImportUuid, importObservationKey } from "./importCommand";
import { readImportQuery } from "./importQuery";
import { authenticatedImportIdentity, authorizeImportProject, recheckImportSession, withImportTransaction } from "./importAccess";
import { readImportReceipt } from "./importWrite";

type Row = Record<string,unknown>;
type BatchQuery = Exclude<ImportQuery,{mode:"list"|"receipt"}>;
type DocumentContext = { documentId:string; sourceFileSha256:string; byteLength:number; pageCount:number };
const internal = (): never => { throw new ImportError(500); };
function id(v:unknown):string {
  try { const normalized=readImportUuid(v); if (normalized===v) return normalized; } catch { /* invalid DB result */ }
  return internal();
}
function nullableId(v:unknown):string|null { return v===null?null:id(v); }
function int(v:unknown,min:number,max:number):number {
  if(typeof v!=="number"||!Number.isSafeInteger(v)||v<min||v>max) return internal();
  return v;
}
function seq(v:unknown):number { return int(v,1,2147483647); }
function bool(v:unknown):boolean { if(typeof v!=="boolean")return internal();return v; }
function hash(v:unknown):string {
  if(typeof v!=="string"||v.length!==64||!/^[0-9a-f]{64}$/.test(v))return internal();return v;
}
function timestamp(v:unknown):string {
  if(typeof v!=="string"||v.length!==27||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(v)||v.startsWith("0000"))return internal();
  const ms=v.slice(0,23)+"Z",d=new Date(ms);
  if(!Number.isFinite(d.getTime())||d.toISOString()!==ms)return internal();
  return v;
}
function text(v:unknown,max:number):string {
  if(typeof v!=="string"||!v.trim()||/[\x00-\x1f\x7f-\x9f]/.test(v)||Buffer.byteLength(v,"utf8")>max||Buffer.from(v,"utf8").toString("utf8")!==v)return internal();
  return v;
}
function document(r:Row):DocumentContext {
  return {documentId:id(r.documentId),sourceFileSha256:hash(r.sourceFileSha256),
    byteLength:int(r.byteLength,1,536870912),pageCount:int(r.pageCount,1,1000000)};
}
function limitations(v:unknown):void {
  if(!v||typeof v!=="object"||Object.getPrototypeOf(v)!==Object.prototype||
    Object.keys(v).length!==Object.keys(IMPORT_LIMITATIONS).length||
    Object.entries(IMPORT_LIMITATIONS).some(([k,x])=>!Object.prototype.hasOwnProperty.call(v,k)||(v as Row)[k]!==x))return internal();
}
function batch(r:Row):BatchSummary {
  const doc=document(r);
  if(r.provider!==IMPORT_PROVIDER||r.sourceContract!==IMPORT_SOURCE_CONTRACT||
    r.normalizedSchema!==IMPORT_NORMALIZED_SCHEMA||r.trustClass!=="unverified-submission"||
    r.eligibleForOperationalImport!==false)return internal();
  limitations(r.sourceLimitations);
  const status=r.reviewStatus;
  if(status!=="pending"&&status!=="in_review"&&status!=="acknowledged_evidence_only"&&status!=="rejected"&&status!=="archived")return internal();
  const associationId=nullableId(r.associationId),associationNo=r.associationNo===null?null:seq(r.associationNo),
    drawingEventId=nullableId(r.drawingEventId),reviewEventNo=int(r.reviewEventNo,0,2147483647),
    reviewEventId=nullableId(r.reviewEventId),reviewedAssociationId=nullableId(r.reviewedAssociationId),
    lastReviewer=nullableId(r.lastReviewer),reviewedAt=r.reviewedAt===null?null:timestamp(r.reviewedAt),
    currentRevisionMatch=bool(r.currentRevisionMatch),acknowledgementStale=bool(r.acknowledgementStale);
  if((associationId===null)!==(associationNo===null)||(associationId===null)!==(drawingEventId===null)||
     (associationId===null&&currentRevisionMatch))return internal();
  const noReview=reviewEventNo===0;
  if(noReview!==(reviewEventId===null)||noReview!==(lastReviewer===null)||noReview!==(reviewedAt===null)||
     (noReview&&status!=="pending")||(status==="acknowledged_evidence_only")!==(reviewedAssociationId!==null)||
     acknowledgementStale!==(status==="acknowledged_evidence_only"&&(reviewedAssociationId!==associationId||!currentRevisionMatch)))return internal();
  return {...doc,batchId:id(r.batchId),provider:IMPORT_PROVIDER,sourceContract:IMPORT_SOURCE_CONTRACT,
    normalizedSchema:IMPORT_NORMALIZED_SCHEMA,trustClass:"unverified-submission",sourceLimitations:{...IMPORT_LIMITATIONS},
    annotationCount:int(r.annotationCount,0,IMPORT_LIMITS.annotations),scheduleCount:int(r.scheduleCount,0,IMPORT_LIMITS.schedules),
    reportedOverlapCount:int(r.reportedOverlapCount,0,10000),capturedBy:id(r.capturedBy),capturedAt:timestamp(r.capturedAt),
    reviewStatus:status,reviewEventNo,reviewEventId,reviewedAssociationId,lastReviewer,reviewedAt,
    associationId,associationNo,drawingEventId,currentRevisionMatch,acknowledgementStale,
    conflictingEvidence:bool(r.conflictingEvidence),eligibleForOperationalImport:false};
}
// Explicit SQL projections. PostgreSQL timestamps retain their microseconds.
const batchSelect=`
  SELECT batch_id AS "batchId",document_id AS "documentId",sha256 AS "sourceFileSha256",
    byte_length::integer AS "byteLength",page_count AS "pageCount",provider,
    source_contract AS "sourceContract",normalized_schema AS "normalizedSchema",trust_class AS "trustClass",
    source_limitations AS "sourceLimitations",annotation_count AS "annotationCount",schedule_count AS "scheduleCount",
    reported_overlap_count AS "reportedOverlapCount",captured_by AS "capturedBy",
    to_char(captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "capturedAt",
    review_status AS "reviewStatus",review_event_no AS "reviewEventNo",review_event_id AS "reviewEventId",
    reviewed_association_id AS "reviewedAssociationId",last_reviewer AS "lastReviewer",
    to_char(reviewed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "reviewedAt",
    association_id AS "associationId",association_no AS "associationNo",drawing_event_id AS "drawingEventId",
    current_revision_match AS "currentRevisionMatch",acknowledgement_stale AS "acknowledgementStale",
    conflicting_evidence AS "conflictingEvidence",eligible_for_operational_import AS "eligibleForOperationalImport"
  FROM public.engineering_import_review_register
  WHERE workspace_id=$1::uuid AND project_id=$2::uuid`;
async function rows(c:PoolClient,sql:string,params:unknown[],max:number):Promise<Row[]> {
  const r=await c.query<Row>(sql,params);
  if(r.rowCount!==r.rows.length||r.rows.length>max)return internal();
  return r.rows;
}
function one(list:Row[]):Row {
  if(list.length===0)throw new ImportError(404);
  if(list.length!==1)return internal();
  return list[0];
}
function before(a:BatchCursor,b:BatchCursor):boolean {
  return a.beforeCapturedAt<b.beforeCapturedAt||(a.beforeCapturedAt===b.beforeCapturedAt&&a.beforeBatchId<b.beforeBatchId);
}
function cursorOf(b:BatchSummary):BatchCursor {return {beforeCapturedAt:b.capturedAt,beforeBatchId:b.batchId};}
async function list(c:PoolClient,q:Extract<ImportQuery,{mode:"list"}>,canWrite:boolean):Promise<ImportReadResponse> {
  const all=(await rows(c,batchSelect+`
    AND ($3::text='all' OR (review_status='archived')=($3::text='archived'))
    AND ($4::timestamptz IS NULL OR (captured_at,batch_id)<($4::timestamptz,$5::uuid))
    ORDER BY captured_at DESC,batch_id DESC LIMIT $6::integer`,
    [q.workspaceId,q.projectId,q.state,q.cursor?.beforeCapturedAt??null,q.cursor?.beforeBatchId??null,q.limit+1],q.limit+1)).map(batch);
  let previous=q.cursor;
  const seen=new Set<string>();
  for(const b of all){
    const current=cursorOf(b);
    if((q.state!=="all"&&(b.reviewStatus==="archived")!==(q.state==="archived"))||
       (previous&&!before(current,previous))||seen.has(b.batchId))return internal();
    seen.add(b.batchId);previous=current;
  }
  const batches=all.slice(0,q.limit);
  return {mode:"list",canWrite,batches,nextCursor:all.length>q.limit?cursorOf(batches[batches.length-1]):null};
}
async function detail(c:PoolClient,q:Extract<ImportQuery,{mode:"detail"}>,canWrite:boolean):Promise<ImportReadResponse> {
  const b=batch(one(await rows(c,batchSelect+" AND batch_id=$3::uuid",[q.workspaceId,q.projectId,q.batchId],1)));
  if(b.batchId!==q.batchId)return internal();
  return {mode:"detail",canWrite,batch:b};
}
// A batch must exist in the authorized project even if its children are empty.
async function context(c:PoolClient,q:BatchQuery):Promise<DocumentContext> {
  const r=one(await rows(c,`
    SELECT b.batch_id AS "batchId",d.document_id AS "documentId",d.sha256 AS "sourceFileSha256",
      d.byte_length::integer AS "byteLength",d.page_count AS "pageCount"
    FROM public.engineering_import_batches b
    JOIN public.engineering_import_documents d USING(workspace_id,project_id,document_id)
    WHERE b.workspace_id=$1::uuid AND b.project_id=$2::uuid AND b.batch_id=$3::uuid`,
    [q.workspaceId,q.projectId,q.batchId],1));
  if(r.batchId!==q.batchId)return internal();
  return document(r);
}
const observationColumns=`
    o.observation_id AS "observationId",o.kind,o.source_id AS "sourceId",
    o.observation_key AS "observationKey",o.reported_evidence_digest AS "reportedEvidenceDigest",
    o.stored_payload_digest AS "storedPayloadDigest",o.classification,o.page_no AS page,
    m.receipt_disposition AS "receiptDisposition"`;
const observationFrom=`
  FROM public.engineering_import_batch_observations m
  JOIN public.engineering_import_observations o
    ON (o.workspace_id,o.project_id,o.observation_id,o.document_id,o.provider,o.source_contract,o.normalized_schema,o.kind,o.source_id)
     =(m.workspace_id,m.project_id,m.observation_id,m.document_id,m.provider,m.source_contract,m.normalized_schema,m.kind,m.source_id)
  WHERE m.workspace_id=$1::uuid AND m.project_id=$2::uuid AND m.batch_id=$3::uuid AND m.document_id=$4::uuid`;
function observation(r:Row,doc:DocumentContext):ObservationSummary {
  const kind=r.kind,classification=r.classification,disposition=r.receiptDisposition;
  if(kind!=="annotation"&&kind!=="schedule")return internal();
  if(classification!=="measurement-candidate"&&classification!=="unresolved-measurement"&&classification!=="unresolved-physical-count"&&
    classification!=="presentation-only"&&classification!=="review-markup"&&classification!=="unclassified"&&classification!=="schedule-observation")return internal();
  if((kind==="schedule")!==(classification==="schedule-observation")||
    (kind==="schedule"&&r.page!==null)||
    (disposition!=="new"&&disposition!=="replay"&&disposition!=="conflict"))return internal();
  const sourceId=text(r.sourceId,256),observationKey=hash(r.observationKey);
  if(observationKey!==importObservationKey(kind,doc.sourceFileSha256,sourceId))return internal();
  return {observationId:id(r.observationId),kind,sourceId,observationKey,reportedEvidenceDigest:hash(r.reportedEvidenceDigest),
    storedPayloadDigest:hash(r.storedPayloadDigest),classification,page:kind==="annotation"?int(r.page,1,doc.pageCount):null,receiptDisposition:disposition};
}
function boundedPayload(r:Row,o:ObservationSummary,doc:DocumentContext,q:BatchQuery):ImportObservation {
  if(r.digestMatches!==true)return internal();
  // Reuse exact allowlist and quantity/provenance validator. Return a detached
  // redacted object, not arbitrary database JSON. DB-only larger payloads
  // outside API pilot limits intentionally fail closed.
  let payload:ImportObservation;
  try {
    const command=readImportCommand({workspaceId:q.workspaceId,projectId:q.projectId,requestId:q.batchId,
      kind:"capture",payload:{provider:IMPORT_PROVIDER,sourceContract:IMPORT_SOURCE_CONTRACT,normalizedSchema:IMPORT_NORMALIZED_SCHEMA,
        sourceFileSha256:doc.sourceFileSha256,byteLength:doc.byteLength,pageCount:doc.pageCount,
        sourceLimitations:{...IMPORT_LIMITATIONS},reportedOverlapCount:0,observations:[r.payload]}});
    if(command.kind!=="capture")return internal();
    payload=command.payload.observations[0];
  }catch{return internal();}
  if(payload.kind!==o.kind||payload.sourceId!==o.sourceId||payload.observationKey!==o.observationKey||
    payload.reportedEvidenceDigest!==o.reportedEvidenceDigest||payload.classification!==o.classification||
    (payload.kind==="annotation"&&payload.page!==o.page))return internal();
  return payload;
}
async function observations(c:PoolClient,q:Extract<ImportQuery,{mode:"observations"}>,canWrite:boolean,doc:DocumentContext):Promise<ImportReadResponse>{
  const all=(await rows(c,"SELECT "+observationColumns+observationFrom+`
    AND ($5::uuid IS NULL OR m.observation_id>$5::uuid)
    ORDER BY m.observation_id ASC LIMIT $6::integer`,
    [q.workspaceId,q.projectId,q.batchId,doc.documentId,q.afterObservationId,q.limit+1],q.limit+1)).map(r=>observation(r,doc));
  let previous=q.afterObservationId;
  for(const o of all){if(previous!==null&&o.observationId<=previous)return internal();previous=o.observationId;}
  const page=all.slice(0,q.limit);
  return {mode:"observations",canWrite,batchId:q.batchId,observations:page,nextCursor:all.length>q.limit?page[page.length-1].observationId:null};
}
async function observationDetail(c:PoolClient,q:Extract<ImportQuery,{mode:"observation"}>,canWrite:boolean,doc:DocumentContext):Promise<ImportReadResponse>{
  const r=one(await rows(c,"SELECT "+observationColumns+`,
    o.payload,(o.stored_payload_digest=public.engineering_import_hash(o.payload)) AS "digestMatches"`+observationFrom+
    " AND m.observation_id=$5::uuid",[q.workspaceId,q.projectId,q.batchId,doc.documentId,q.observationId],1));
  const o=observation(r,doc);
  if(o.observationId!==q.observationId)return internal();
  return {mode:"observation",canWrite,batchId:q.batchId,observation:{...o,payload:boundedPayload(r,o,doc,q)}};
}
function review(r:Row,q:BatchQuery,doc:DocumentContext):ReviewEvent {
  const d=r.decision;
  if(d!=="start"&&d!=="acknowledge"&&d!=="reject"&&d!=="archive"&&d!=="restore")return internal();
  const associationId=nullableId(r.associationId);
  if((d==="acknowledge")!==(associationId!==null)||r.batchId!==q.batchId||r.documentId!==doc.documentId)return internal();
  return {reviewEventId:id(r.reviewEventId),eventNo:seq(r.eventNo),batchId:q.batchId,documentId:doc.documentId,
    associationId,decision:d,reason:text(r.reason,500),actor:id(r.actor),recordedAt:timestamp(r.recordedAt)};
}
function association(r:Row,doc:DocumentContext):AssociationEvent {
  if(r.documentId!==doc.documentId)return internal();
  return {associationId:id(r.associationId),associationNo:seq(r.associationNo),documentId:doc.documentId,
    drawingEventId:id(r.drawingEventId),reason:text(r.reason,500),actor:id(r.actor),recordedAt:timestamp(r.recordedAt)};
}
function historyPage<T>(all:T[],limit:number,beforeNo:number|null,numberOf:(e:T)=>number,idOf:(e:T)=>string){
  let previous=beforeNo;const seen=new Set<string>();
  for(const e of all){const n=numberOf(e);if((previous!==null&&n>=previous)||seen.has(idOf(e)))return internal();previous=n;seen.add(idOf(e));}
  const events=all.slice(0,limit);
  return {events,nextCursor:all.length>limit?numberOf(events[events.length-1]):null};
}
async function reviewHistory(c:PoolClient,q:Extract<ImportQuery,{mode:"reviewHistory"}>,canWrite:boolean,doc:DocumentContext):Promise<ImportReadResponse>{
  const all=(await rows(c,`
    SELECT r.review_event_id AS "reviewEventId",r.event_no AS "eventNo",r.batch_id AS "batchId",
      r.document_id AS "documentId",r.association_id AS "associationId",r.decision,r.reason,c.actor,
      to_char(c.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "recordedAt"
    FROM public.engineering_import_review_events r
    JOIN public.engineering_import_commands c ON (c.workspace_id,c.project_id,c.command_id)=(r.workspace_id,r.project_id,r.review_event_id)
      AND c.kind='review'
    WHERE r.workspace_id=$1::uuid AND r.project_id=$2::uuid AND r.batch_id=$3::uuid AND r.document_id=$4::uuid
      AND ($5::integer IS NULL OR r.event_no<$5::integer)
    ORDER BY r.event_no DESC LIMIT $6::integer`,
    [q.workspaceId,q.projectId,q.batchId,doc.documentId,q.beforeEventNo,q.limit+1],q.limit+1)).map(r=>review(r,q,doc));
  return {mode:"reviewHistory",canWrite,batchId:q.batchId,...historyPage(all,q.limit,q.beforeEventNo,e=>e.eventNo,e=>e.reviewEventId)};
}
async function associationHistory(c:PoolClient,q:Extract<ImportQuery,{mode:"associationHistory"}>,canWrite:boolean,doc:DocumentContext):Promise<ImportReadResponse>{
  const all=(await rows(c,`
    SELECT l.association_id AS "associationId",l.association_no AS "associationNo",l.document_id AS "documentId",
      l.drawing_event_id AS "drawingEventId",l.reason,c.actor,
      to_char(c.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "recordedAt"
    FROM public.engineering_import_revision_links l
    JOIN public.engineering_import_commands c ON (c.workspace_id,c.project_id,c.command_id)=(l.workspace_id,l.project_id,l.association_id)
      AND c.kind='associate'
    WHERE l.workspace_id=$1::uuid AND l.project_id=$2::uuid AND l.document_id=$3::uuid
      AND ($4::integer IS NULL OR l.association_no<$4::integer)
    ORDER BY l.association_no DESC LIMIT $5::integer`,
    [q.workspaceId,q.projectId,doc.documentId,q.beforeAssociationNo,q.limit+1],q.limit+1)).map(r=>association(r,doc));
  return {mode:"associationHistory",canWrite,batchId:q.batchId,...historyPage(all,q.limit,q.beforeAssociationNo,e=>e.associationNo,e=>e.associationId)};
}
/** Adapter authenticates independently. All returned records remain evidence-only.
 * No database mutation; authorization uses existing transaction row locks.
 */
export async function readImportRegister(params:URLSearchParams,userId:string,sessionId:string):Promise<ImportReadResponse>{
  const identity=authenticatedImportIdentity(userId,sessionId);
  const q=readImportQuery(params);
  if(q.mode==="receipt")return readImportReceipt(params,identity.actor,identity.sessionId);
  return withImportTransaction(async c=>{
    const canWrite=await authorizeImportProject(c,q,identity,false);
    let result:ImportReadResponse;
    if(q.mode==="list")result=await list(c,q,canWrite);
    else if(q.mode==="detail")result=await detail(c,q,canWrite);
    else {
      const doc=await context(c,q);
      if(q.mode==="observations")result=await observations(c,q,canWrite,doc);
      else if(q.mode==="observation")result=await observationDetail(c,q,canWrite,doc);
      else if(q.mode==="reviewHistory")result=await reviewHistory(c,q,canWrite,doc);
      else result=await associationHistory(c,q,canWrite,doc);
    }
    await recheckImportSession(c,identity);
    return result;
  });
}
