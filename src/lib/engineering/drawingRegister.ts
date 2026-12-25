import "server-only";
import type { PoolClient } from "pg";
import { assertTransactionSession } from "@/lib/authorization/transactionAccess";
import { workspaceIdPattern } from "@/lib/authorization/workspaceSelection";

export class DrawingError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export type DrawingMetadata = {
  title: string; discipline: string; application: string; units: string;
  fileRef: string; fileVersion: string; sha256: string;
};
export type DrawingOperation = "register" | "revise" | "archive" | "restore";
export type DrawingCommand = {
  workspaceId: string; projectId: string; drawingId: string; requestId: string;
  operation: DrawingOperation; drawingNumber: string;
  expectedEventNo: number; expectedRevisionNo: number;
  metadata: DrawingMetadata | null; reason: string;
};
export type DrawingSummary = {
  drawingId: string; drawingNumber: string; eventNo: number; revisionNo: number;
  archived: boolean; revisionId: string; metadata: DrawingMetadata;
  authorId: string; revisionAt: string;
};
export type DrawingEvent = {
  eventId: string; drawingId: string; drawingNumber: string; eventNo: number;
  revisionNo: number; operation: DrawingOperation; metadata: DrawingMetadata | null;
  reason: string; actorId: string; recordedAt: string;
};

const numberPattern = /^[A-Z0-9][A-Z0-9._/-]{0,63}$/;
const keys = ["title", "discipline", "application", "units", "fileRef", "fileVersion", "sha256"] as const;
const pageSize = 50;

export function readId(value: unknown): string {
  if (typeof value !== "string" || !workspaceIdPattern.test(value))
    throw new DrawingError("Choose valid workspace, project and drawing identifiers.");
  return value.toLowerCase();
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DrawingError("Expected a JSON object.");
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(value).some(k => !allowed.includes(k))) throw new DrawingError("Unexpected drawing request field.");
}
function cleanText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || value.length > max ||
      Array.from(value).some(ch => { const n = ch.charCodeAt(0); return n < 32 || (n >= 127 && n <= 159); }))
    throw new DrawingError("Check " + label + ".");
  const text = value.trim();
  if (!text.length) throw new DrawingError("Enter " + label + ".");
  return text;
}
function number(value: unknown): string {
  const n = cleanText(value, "drawing number", 64).toUpperCase();
  if (!numberPattern.test(n)) throw new DrawingError("Use a drawing number with letters, digits, periods, underscores, slashes or hyphens.");
  return n;
}
function sequence(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value >= 2147483647)
    throw new DrawingError("Invalid drawing version.");
  return value;
}
export function readCommand(input: unknown): DrawingCommand {
  const body = object(input);
  exact(body, ["workspaceId", "projectId", "drawingId", "requestId", "operation", "drawingNumber", "expectedEventNo", "expectedRevisionNo", "metadata", "reason"]);
  const operation = body.operation;
  if (operation !== "register" && operation !== "revise" && operation !== "archive" && operation !== "restore")
    throw new DrawingError("Unknown drawing operation.");
  const expectedEventNo = sequence(body.expectedEventNo), expectedRevisionNo = sequence(body.expectedRevisionNo);
  if (operation === "register" ? expectedEventNo !== 0 || expectedRevisionNo !== 0 :
      expectedEventNo < 1 || expectedRevisionNo < 1 || expectedRevisionNo > expectedEventNo)
    throw new DrawingError("Invalid expected drawing version.");
  let metadata: DrawingMetadata | null = null;
  if (operation === "register" || operation === "revise") {
    const m = object(body.metadata);
    exact(m, keys);
    const value = Object.fromEntries(keys.map(k => [k, cleanText(m[k], k, 512)])) as DrawingMetadata;
    if (!/^[a-fA-F0-9]{64}$/.test(value.sha256)) throw new DrawingError("Provide a SHA-256 digest (64 hexadecimal characters).");
    metadata = {...value, sha256: value.sha256.toLowerCase()};
  } else if (body.metadata !== undefined && body.metadata !== null) {
    throw new DrawingError("Archive and restore cannot change technical metadata.");
  }
  return {
    workspaceId: readId(body.workspaceId), projectId: readId(body.projectId),
    drawingId: readId(body.drawingId), requestId: readId(body.requestId), operation,
    drawingNumber: number(body.drawingNumber), expectedEventNo, expectedRevisionNo,
    reason: cleanText(body.reason, "revision or lifecycle reason", 500), metadata,
  };
}

type Query = { workspaceId: string; projectId: string; drawingId: string | null; after: string | null; before: number | null };
export function readQuery(params: URLSearchParams): Query {
  const allowed = ["workspaceId", "projectId", "drawingId", "after", "before"];
  for (const key of params.keys()) if (!allowed.includes(key) || params.getAll(key).length !== 1)
    throw new DrawingError("Unexpected or repeated query parameter.");
  const drawing = params.get("drawingId"), after = params.get("after"), before = params.get("before");
  if (drawing !== null ? after !== null : before !== null) throw new DrawingError("Invalid cursor for this query.");
  if (after !== null && !numberPattern.test(after)) throw new DrawingError("Invalid register cursor.");
  if (before !== null && (!/^[1-9][0-9]{0,9}$/.test(before) || Number(before) > 2147483647))
    throw new DrawingError("Invalid history cursor.");
  return {workspaceId: readId(params.get("workspaceId")), projectId: readId(params.get("projectId")),
    drawingId: drawing === null ? null : readId(drawing), after, before: before === null ? null : Number(before)};
}

const registerColumns = `drawing_id AS "drawingId",drawing_number AS "drawingNumber",
 event_no AS "eventNo",revision_no AS "revisionNo",archived,revision_id AS "revisionId",
 metadata,author AS "authorId",revision_at AS "revisionAt"`;
const eventColumns = `event_id AS "eventId",drawing_id AS "drawingId",drawing_number AS "drawingNumber",
 event_no AS "eventNo",revision_no AS "revisionNo",kind AS operation,metadata,reason,
 actor AS "actorId",recorded_at AS "recordedAt"`;

async function project(c: PoolClient, w: string, p: string, u: string, write: boolean) {
  const {rows} = await c.query<{role:string;status:string;stage:string;released:boolean;closed:boolean}>(`
    SELECT wm.role,p.status,p.workflow_stage stage,p.board_release IS NOT NULL released,
     EXISTS(SELECT FROM public.knowledge_production_closeouts x WHERE (x.workspace_id,x.project_id)=(p.workspace_id,p.record_id)) closed
    FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
    JOIN public.workspace_members wm ON wm.workspace_id=p.workspace_id AND wm.user_id=$3 AND wm.status='active'
    WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'
    AND r.module_key='projects' AND r.record_type='project'
    ${write ? "FOR UPDATE OF p FOR SHARE OF r" : "FOR SHARE OF p,r"}`,[w,p,u]);
  if (rows.length !== 1) throw new DrawingError("Project unavailable.",404);
  const row=rows[0];
  return {canWrite: ["owner","admin"].includes(row.role) && ["active","planning"].includes(row.status) &&
    row.stage === "design" && !row.released && !row.closed};
}

// Called only inside the transaction after requireTransactionAccess.
// References are metadata only. The service never accesses the referenced file.
export async function readDrawingRegister(c: PoolClient, q: Query, userId: string, sessionId: string) {
  const {workspaceId:w,projectId:p,drawingId:d,after,before}=q;
  const {canWrite}=await project(c,w,p,userId,false);
  await assertTransactionSession(c,sessionId,userId);
  if (d !== null) {
    const result=await c.query<DrawingSummary>(`SELECT ${registerColumns} FROM public.engineering_drawing_register
      WHERE workspace_id=$1 AND project_id=$2 AND drawing_id=$3`,[w,p,d]);
    const drawing=result.rows[0];
    if (!drawing) throw new DrawingError("Drawing unavailable.",404);
    const {rows}=await c.query<DrawingEvent>(`SELECT ${eventColumns} FROM public.engineering_drawing_events
      WHERE workspace_id=$1 AND project_id=$2 AND drawing_id=$3 AND ($4::integer IS NULL OR event_no<$4)
      ORDER BY event_no DESC LIMIT 51`,[w,p,d,before]);
    return {workspaceId:w,projectId:p,canWrite,drawing,events:rows.slice(0,pageSize),
      nextCursor:rows.length>pageSize?String(rows[pageSize-1].eventNo):null};
  }
  const {rows}=await c.query<DrawingSummary>(`SELECT ${registerColumns} FROM public.engineering_drawing_register
    WHERE workspace_id=$1 AND project_id=$2 AND ($3::text IS NULL OR drawing_number COLLATE "C"> $3::text COLLATE "C")
    ORDER BY drawing_number COLLATE "C" LIMIT 51`,[w,p,after]);
  return {workspaceId:w,projectId:p,canWrite,drawings:rows.slice(0,pageSize),
    nextCursor:rows.length>pageSize?rows[pageSize-1].drawingNumber:null};
}

export async function appendDrawing(c: PoolClient, b: DrawingCommand, userId:string, sessionId:string) {
  const {workspaceId:w,projectId:p,drawingId:d,requestId,operation,drawingNumber,expectedEventNo,expectedRevisionNo,metadata,reason}=b;
  const {canWrite}=await project(c,w,p,userId,true);
  await assertTransactionSession(c,sessionId,userId);
  if (!canWrite) throw new DrawingError("Drawings can only be changed on active, unreleased Design projects.",409);
  const eventNo=expectedEventNo+1, revisionNo=expectedRevisionNo+(operation==="register"||operation==="revise"?1:0);
  // The 079 trigger checks sequence, transition, number, actor, session and exact
  // replay content. It resets session_check before storage. Do not bypass it.
  const result=await c.query<DrawingEvent>(`INSERT INTO public.engineering_drawing_events
    (workspace_id,project_id,drawing_id,request_id,event_no,revision_no,kind,drawing_number,metadata,reason,actor,session_check)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12)
    RETURNING ${eventColumns}`,[w,p,d,requestId,eventNo,revisionNo,operation,drawingNumber,metadata===null?null:JSON.stringify(metadata),reason,userId,sessionId]);
  let event=result.rows[0];
  const replayed=!event;
  if (replayed) {
    const prior=await c.query<DrawingEvent>(`SELECT ${eventColumns} FROM public.engineering_drawing_events
      WHERE workspace_id=$1 AND project_id=$2 AND drawing_id=$3 AND request_id=$4 AND actor=$5`,[w,p,d,requestId,userId]);
    event=prior.rows[0];
    if (!event) throw new DrawingError("Request conflict. Refresh drawing history.",409);
  } else {
    await c.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
      VALUES($1,$2,$3,'projects','project.engineering_drawing',$4::jsonb)`,
      [w,userId,p,JSON.stringify({drawingId:d,eventId:event.eventId,requestId,operation,eventNo,revisionNo})]);
  }
  return {workspaceId:w,projectId:p,event,replayed};
}
