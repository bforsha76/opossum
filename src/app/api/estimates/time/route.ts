import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/selectedWorkspaceAccess";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";

const workers = ["owner", "admin", "manager", "member"] as const;
const readers = [...workers, "viewer"] as const;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
class TimeError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type Line = { category: string; unit: string; quantity: string | number; description: string;
  shopProcess?: string; workQuantity?: string; workUnit?: string; group?: { parts: Line[] } };
function laborProcesses(lines: Line[]) {
  return lines.flatMap((line, i) => (line.group?.parts ?? [line]).flatMap((part, j) => {
    if (part.category !== "labor" || !["hr","hrs","hour","hours"].includes(part.unit.toLowerCase())) return [];
    return [{ key: line.group ? (i+1) + "." + (j+1) : String(i+1),
      name: part.shopProcess || part.description, group: line.group ? line.description : null,
      quotedHours: Number(part.quantity), quotedQuantity: part.workQuantity ?? null, quotedUnit: part.workUnit ?? null }];
  }));
}

async function observe(client: PoolClient, workspace: string, id: string) {
  await client.query(`SELECT public.append_estimate_labor_event(workspace_id, 'actual.logged',
    process_snapshot || jsonb_build_object('basis','actual','entryId',id,'workerId',worker_id,
      'estimateId',estimate_id,'revision',revision::text,'processKey',process_key,'method',method,
      'workDate',work_date,'sessionSeconds',seconds,'startedAt',started_at,'endedAt',ended_at))
    FROM public.estimate_labor_time WHERE workspace_id=$1 AND id=$2`, [workspace,id]);
}

async function handle(req: NextRequest, write: boolean) {
  try {
    const token = await getSessionCookie();
    const session = token && await validateSession(token);
    if (!session) throw new TimeError(401,"Please sign in.");
    if (write && !hasLocalRequestOrigin(req, req.headers.get("origin"))) throw new TimeError(403,"Invalid request origin.");
    if (write && !req.headers.get("content-type")?.startsWith("application/json")) throw new TimeError(415,"Send JSON.");
    const data = write ? await req.json().catch(() => null) : Object.fromEntries(req.nextUrl.searchParams);
    if (!data || !uuid.test(data.workspaceId)) throw new TimeError(400,"Choose a workspace.");
    const {workspaceId, estimateId, revision, processKey, action, entryId, workDate} = data;
    const worker = session.user.id;
    const access = await getWorkspaceAccess(worker,workspaceId);
    if (!access) throw new TimeError(403,"Workspace access required.");
    const result = await withTransaction(async client => {
      await requireTransactionAccess(client,{workspaceId,userId:worker,sessionId:session.id,allowedRoles:write ? workers : readers});
      if (write && (!uuid.test(entryId) || !["manual","start","stop"].includes(action))) throw new TimeError(400,"Invalid time entry.");
      if (write && action === "stop") {
        const timer = await client.query(`SELECT ended_at FROM public.estimate_labor_time
          WHERE id=$1 AND workspace_id=$2 AND worker_id=$3 AND method='timer' FOR UPDATE`,[entryId,workspaceId,worker]);
        if (!timer.rowCount) throw new TimeError(404,"Your timer could not be found.");
        if (!timer.rows[0].ended_at) {
          await client.query(`UPDATE public.estimate_labor_time SET ended_at=t.stop,
            seconds=greatest(1,round(extract(epoch FROM t.stop-started_at))) FROM
            (SELECT clock_timestamp() AS stop) t WHERE id=$1`,[entryId]);
          await observe(client,workspaceId,entryId);
        }
        return {saved:true};
      }
      const active = async () => (await client.query(`SELECT id,estimate_id AS "estimateId",revision::text,
        process_key AS "processKey",process_snapshot->>'name' AS name,started_at AS "startedAt"
        FROM public.estimate_labor_time WHERE workspace_id=$1 AND worker_id=$2 AND method='timer' AND ended_at IS NULL`,
        [workspaceId,worker])).rows[0] ?? null;
      if (!write && estimateId == null && revision == null) return {active:await active(),canLog:access.role !== "viewer", processes:[]};
      if (!uuid.test(estimateId) || !/^[1-9]\d{0,17}$/.test(revision)) throw new TimeError(400,"Choose a saved revision.");
      const target = await client.query(`SELECT h.snapshot,e.project_record_id AS project,
        EXISTS (SELECT 1 FROM public.opossum_records p WHERE p.workspace_id=e.workspace_id AND
            p.id=e.project_record_id AND p.lifecycle_status='active') AS project_active
        FROM public.estimate_revisions h JOIN public.estimate_records e
          ON (e.workspace_id,e.record_id)=(h.workspace_id,h.estimate_record_id)
        JOIN public.opossum_records r ON (r.workspace_id,r.id)=(e.workspace_id,e.record_id)
        WHERE h.workspace_id=$1 AND h.estimate_record_id=$2 AND h.revision=$3 AND r.lifecycle_status='active'
        FOR SHARE OF e,r`,[workspaceId,estimateId,revision]);
      if (!target.rowCount) throw new TimeError(404,"Estimate revision unavailable.");
      const {snapshot,project,project_active} = target.rows[0];
      let linked = Boolean(project && project_active && project === snapshot.projectId);
      if (write && linked) {
        const lockedProject = await client.query(`SELECT id FROM public.opossum_records
          WHERE workspace_id=$1 AND id=$2 AND lifecycle_status='active' FOR SHARE`,[workspaceId,project]);
        linked = lockedProject.rowCount === 1;
      }
      const processes = laborProcesses(snapshot.lines);
      if (!write) {
        const totals = await client.query(`SELECT process_key, sum(seconds) AS seconds FROM public.estimate_labor_time
          WHERE workspace_id=$1 AND estimate_id=$2 AND revision=$3 GROUP BY process_key`,[workspaceId,estimateId,revision]);
        const seconds = new Map(totals.rows.map(row => [row.process_key,Number(row.seconds)]));
        return {title:snapshot.title,linked,canLog:access.role !== "viewer",active:await active(),
          processes:processes.map(p => ({...p,seconds:seconds.get(p.key) ?? 0}))};
      }
      if (!linked) throw new TimeError(409,"Choose a revision linked to an active project.");
      const process = processes.find(p => p.key === processKey);
      if (!process) throw new TimeError(400,"Choose an hourly labor process on this revision.");
      const date = typeof workDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(workDate) && new Date(workDate+"T00:00:00Z");
      if (!date || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0,10) !== workDate || workDate.startsWith("0000")) {
        throw new TimeError(400,"Enter a valid work date.");
      }
      const manual = action === "manual";
      const seconds = manual ? Math.round(Number(data.hours)*3600) : null;
      if (manual && (!/^(?:\d{1,2}(?:\.\d{1,4})?|\.\d{1,4})$/.test(String(data.hours)) ||
          !seconds || Number(data.hours)>24)) throw new TimeError(400,"Enter a duration between one second and 24 hours.");
      const method = manual ? "manual" : "timer";
      const inserted = await client.query(`INSERT INTO public.estimate_labor_time
        (id,workspace_id,estimate_id,revision,process_key,worker_id,method,work_date,started_at,seconds,process_snapshot)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $7='timer' THEN clock_timestamp() END,$9,$10)
        ON CONFLICT DO NOTHING RETURNING id`,[entryId,workspaceId,estimateId,revision,processKey,worker,method,workDate,seconds,{...process,projectId:project}]);
      if (!inserted.rowCount) {
        const retry = await client.query(`SELECT id FROM public.estimate_labor_time WHERE
          id=$1 AND workspace_id=$2 AND estimate_id=$3 AND revision=$4 AND process_key=$5 AND worker_id=$6
          AND method=$7 AND work_date=$8 AND ($7='timer' OR seconds=$9)`,[entryId,workspaceId,estimateId,revision,processKey,worker,method,workDate,seconds]);
        if (!retry.rowCount) throw new TimeError(409,"Another timer is running or the entry has already been used.");
      } else if (manual) await observe(client,workspaceId,entryId);
      return {saved:true};
    });
    return NextResponse.json(result,{headers:{"Cache-Control":"no-store"}});
  } catch (error) {
    if (error instanceof TimeError || error instanceof TransactionAccessError) return NextResponse.json({error:error.message},{status:error.status});
    console.error("Estimate labor time request failed",error);
    return NextResponse.json({error:"Could not load or save labor time."},{status:500});
  }
}
export function GET(req: NextRequest) { return handle(req,false); }
export function POST(req: NextRequest) { return handle(req,true); }
