import "server-only";
import type { PoolClient } from "pg";
import { withTransaction } from "@/lib/database";
import { workspaceIdPattern } from "@/lib/authorization/workspaceSelection";
import { assertTransactionSession, requireTransactionAccess } from "@/lib/authorization/transactionAccess";

export class ComponentError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function uuid(value: string | null) {
  if (!value || !workspaceIdPattern.test(value)) throw new ComponentError("Invalid identifier.");
  return value.toLowerCase();
}

function positive(value: string | null) {
  if (value === null) return null;
  if (!/^[1-9][0-9]{0,9}$/.test(value) || Number(value) > 2147483647)
    throw new ComponentError("Invalid event or revision number.");
  return Number(value);
}

export function readComponentQuery(params: URLSearchParams) {
  const scope = {workspaceId: uuid(params.get("workspaceId")), projectId: uuid(params.get("projectId"))};
  const detail = params.has("componentId");
  const allowed = detail ? ["componentId","beforeEventNo","revisionNo"] : ["state","afterNumber"];
  const seen = new Set<string>();
  for (const key of params.keys()) {
    if (seen.has(key) || !["workspaceId","projectId",...allowed].includes(key))
      throw new ComponentError("Unexpected or repeated query parameter.");
    seen.add(key);
  }
  if (detail) {
    const componentId = uuid(params.get("componentId"));
    const before = positive(params.get("beforeEventNo"));
    const revision = positive(params.get("revisionNo"));
    if (before && revision) throw new ComponentError("Choose history or a revision.");
    return {...scope, mode:"detail" as const, componentId, before, revision};
  }
  const state = params.get("state") ?? "active";
  const after = params.get("afterNumber");
  if (!["active","archived","all"].includes(state) ||
      (after !== null && !/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(after)))
    throw new ComponentError("Invalid state or component cursor.");
  return {...scope, mode:"list" as const, state, after};
}

type Query = ReturnType<typeof readComponentQuery>;
type Summary = {
  componentId:string; componentNumber:string; title:string; componentKind:string;
  parentComponentId:string|null; archived:boolean; eventNo:number; revisionNo:number;
};
type Snapshot = {
  componentId:string; componentNumber:string; revisionNo:number; revisionId:string;
  specification:Record<string,unknown>;
};
type EventRow = {
  eventNo:number; eventId:string; revisionNo:number; kind:string;
  actor:string; reason:string; recordedAt:Date;
};

async function list(c:PoolClient, q:Extract<Query,{mode:"list"}>, canWrite:boolean) {
  const {rows} = await c.query<Summary>(`
    SELECT component_id AS "componentId",component_number AS "componentNumber",
      title,component_kind AS "componentKind",parent_component_id AS "parentComponentId",
      archived,event_no AS "eventNo",revision_no AS "revisionNo"
    FROM public.engineering_component_register
    WHERE workspace_id=$1 AND project_id=$2
      AND ($3::text='all' OR archived=($3::text='archived'))
      AND ($4::text IS NULL OR component_number COLLATE "C" > $4::text)
    ORDER BY component_number COLLATE "C" LIMIT 51`,[q.workspaceId,q.projectId,q.state,q.after]);
  return {mode:"list" as const,canWrite,items:rows.slice(0,50),
    nextAfterNumber:rows.length>50 ? rows[49].componentNumber : null};
}

// Child sets are aggregated independently, pinned to the same immutable revision.
async function snapshot(c:PoolClient, w:string,p:string,id:string,revision:number) {
  const {rows} = await c.query<Snapshot>(`
    SELECT r.component_id AS "componentId", a.component_number AS "componentNumber",
      r.revision_no AS "revisionNo", r.revision_id AS "revisionId",
      jsonb_build_object(
        'componentKind',r.component_kind,'title',r.title,'category',r.category,
        'description',r.description,'technicalNotes',r.technical_notes,
        'length',r.length::text,'width',r.width::text,'thicknessDepth',r.thickness_depth::text,
        'dimensionUnit',r.dimension_unit,'dimensionalTolerance',r.dimensional_tolerance::text,
        'parentComponentId',r.parent_component_id,
        'drawings',COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'drawingEventId',drawing_event_id,'referenceMode',reference_mode) ORDER BY drawing_event_id)
          FROM public.engineering_component_revision_drawings
          WHERE workspace_id=$1 AND project_id=$2 AND component_id=$3 AND revision_no=$4),'[]'::jsonb),
        'materials',COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'slotNo',slot_no,'materialRole',material_role,'requirementText',requirement_text,
          'resolutionKind',resolution_kind,'referenceMode',reference_mode,'catalogId',catalog_id,
          'catalogRevision',catalog_revision,'inventoryItemId',inventory_item_id,
          'inventoryUnitId',inventory_unit_id,'profileId',profile_id,'profileVersion',profile_version,
          'technicalSnapshot',technical_snapshot) ORDER BY slot_no)
          FROM public.engineering_component_revision_materials
          WHERE workspace_id=$1 AND project_id=$2 AND component_id=$3 AND revision_no=$4),'[]'::jsonb),
        'sources',COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'sourceNo',source_no,'sourceKind',source_kind,'estimateId',estimate_id,
          'acceptedRevision',accepted_revision::text,'partId',part_id,'lineKey',line_key,
          'operationalSeq',operational_seq,'makerComponentKey',maker_component_key,
          'reviewNote',review_note,'classification',source_snapshot->'classification',
          'savedMakerRowObserved',source_snapshot->'savedMakerRowObserved') ORDER BY source_no)
          FROM public.engineering_component_revision_sources
          WHERE workspace_id=$1 AND project_id=$2 AND component_id=$3 AND revision_no=$4),'[]'::jsonb)
      ) AS specification
    FROM public.engineering_component_revisions r
    JOIN public.engineering_components a USING (workspace_id,project_id,component_id)
    WHERE r.workspace_id=$1 AND r.project_id=$2 AND r.component_id=$3 AND r.revision_no=$4`,
    [w,p,id,revision]);
  if (rows.length!==1) throw new ComponentError("Component revision unavailable.",404);
  return rows[0];
}

async function detail(c:PoolClient,q:Extract<Query,{mode:"detail"}>,canWrite:boolean) {
  const {workspaceId:w,projectId:p,componentId:id}=q;
  if (q.revision!==null)
    return {mode:"revision" as const,snapshot:await snapshot(c,w,p,id,q.revision)};
  const {rows}=await c.query<{eventNo:number;revisionNo:number;archived:boolean}>(`
    SELECT event_no AS "eventNo",revision_no AS "revisionNo",archived
    FROM public.engineering_component_register
    WHERE workspace_id=$1 AND project_id=$2 AND component_id=$3`,[w,p,id]);
  if (rows.length!==1) throw new ComponentError("Component unavailable.",404);
  const current=rows[0];
  const technical=await snapshot(c,w,p,id,current.revisionNo);
  const {rows:events}=await c.query<EventRow>(`
    SELECT event_no AS "eventNo",event_id AS "eventId",revision_no AS "revisionNo",
      kind,actor,reason,recorded_at AS "recordedAt"
    FROM public.engineering_component_events
    WHERE workspace_id=$1 AND project_id=$2 AND component_id=$3 AND event_no<=$4
      AND ($5::integer IS NULL OR event_no<$5)
    ORDER BY event_no DESC LIMIT 51`,[w,p,id,current.eventNo,q.before]);
  return {mode:"detail" as const,canWrite,component:{...technical,...current},
    events:events.slice(0,50),nextBeforeEventNo:events.length>50 ? events[49].eventNo : null};
}

// The server adapter must supply identity exclusively from its validated session.
export async function readComponentRegister(params:URLSearchParams,userId:string,sessionId:string) {
  const q=readComponentQuery(params);
  return withTransaction(async c=>{
    await requireTransactionAccess(c,{workspaceId:q.workspaceId,userId,sessionId,
      allowedRoles:["owner","admin","manager","member","viewer"]});
    const {rows}=await c.query<{editable:boolean}>(`
      SELECT (wm.role IN ('owner','admin') AND p.status IN ('active','planning')
        AND p.workflow_stage='design' AND p.board_release IS NULL AND NOT EXISTS(
          SELECT 1 FROM public.knowledge_production_closeouts x
          WHERE x.workspace_id=p.workspace_id AND x.project_id=p.record_id)) AS editable
      FROM public.projects p
      JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
      JOIN public.workspace_members wm ON wm.workspace_id=p.workspace_id AND wm.user_id=$3 AND wm.status='active'
      WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'
        AND r.module_key='projects' AND r.record_type='project'
      FOR SHARE OF p,r`,[q.workspaceId,q.projectId,userId]);
    if(rows.length!==1) throw new ComponentError("Project unavailable.",404);
    const canWrite=rows[0].editable===true;
    const result=q.mode==="list" ? await list(c,q,canWrite) : await detail(c,q,canWrite);
    await assertTransactionSession(c,sessionId,userId);
    return result;
  });
}
