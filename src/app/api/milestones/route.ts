import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withTransaction } from "@/lib/database";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess, hasWorkspaceRole } from "@/lib/authorization/selectedWorkspaceAccess";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statuses = ["not_started", "in_progress", "on_hold", "completed"] as const;
type Status = (typeof statuses)[number];
type Input = Record<string, unknown>;
const validId = (v: unknown): v is string => typeof v === "string" && uuidPattern.test(v);
const has = (v: Input, key: string) => Object.prototype.hasOwnProperty.call(v, key);
const errorResponse = (error: string, status: number) => NextResponse.json({ error }, { status });

function validDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const parsed = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === v;
}
function validOptionalDescription(v: unknown) {
  return v === null || (typeof v === "string" && v.length <= 10000);
}
function validTaskIds(v: unknown): v is string[] {
  return Array.isArray(v) && v.length <= 500 && v.every(validId) && new Set(v).size === v.length;
}
async function sessionUserId(): Promise<string | null> {
  const token = await getSessionCookie();
  if (!token) return null;
  const session = await validateSession(token);
  return session?.user?.id ?? null;
}
async function activeProject(workspaceId: string, projectId: string) {
  const result = await db.query(
    `SELECT 1 FROM projects p
     JOIN opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
     WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'`,
    [workspaceId, projectId]
  );
  return (result.rowCount ?? 0) > 0;
}
async function parseBody(request: NextRequest): Promise<Input | null> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value as Input : null;
  } catch { return null; }
}

// GET /api/milestones?workspaceId=...&projectId=...
// Includes active milestone records, their active task associations, and task-based progress.
export async function GET(request: NextRequest) {
  try {
    const userId = await sessionUserId();
    if (!userId) return errorResponse("Authentication required.", 401);
    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    const projectId = request.nextUrl.searchParams.get("projectId");
    if (!validId(workspaceId) || !validId(projectId)) return errorResponse("Valid workspace and project IDs are required.", 400);
    if (!await getWorkspaceAccess(userId, workspaceId)) return errorResponse("Workspace access denied.", 403);
    if (!await activeProject(workspaceId, projectId)) return errorResponse("Active project not found.", 404);

    const result = await db.query(
      `SELECT m.record_id AS id, m.reference_number, m.project_record_id,
              m.name, m.description, m.status, m.target_date, m.completed_at,
              m.sort_order, m.created_at, m.updated_at,
              COALESCE((SELECT json_agg(json_build_object(
                'id', t.record_id, 'title', t.title, 'status', t.status,
                'reference_number', t.reference_number) ORDER BY t.sort_order, t.created_at)
                FROM project_milestone_tasks mt
                JOIN tasks t ON t.workspace_id=mt.workspace_id AND t.record_id=mt.task_record_id
                JOIN opossum_records tr ON tr.workspace_id=t.workspace_id AND tr.id=t.record_id
                WHERE mt.workspace_id=m.workspace_id AND mt.milestone_record_id=m.record_id
                  AND tr.lifecycle_status='active'), '[]'::json) AS tasks,
              (SELECT count(*)::int FROM project_milestone_tasks mt
                JOIN opossum_records tr ON tr.workspace_id=mt.workspace_id AND tr.id=mt.task_record_id
                WHERE mt.workspace_id=m.workspace_id AND mt.milestone_record_id=m.record_id
                  AND tr.lifecycle_status='active') AS task_count,
              (SELECT count(*)::int FROM project_milestone_tasks mt
                JOIN tasks t ON t.workspace_id=mt.workspace_id AND t.record_id=mt.task_record_id
                JOIN opossum_records tr ON tr.workspace_id=t.workspace_id AND tr.id=t.record_id
                WHERE mt.workspace_id=m.workspace_id AND mt.milestone_record_id=m.record_id
                  AND tr.lifecycle_status='active' AND t.status='completed') AS completed_task_count
       FROM project_milestones m
       JOIN opossum_records r ON r.workspace_id=m.workspace_id AND r.id=m.record_id
       WHERE m.workspace_id=$1 AND m.project_record_id=$2 AND r.lifecycle_status='active'
       ORDER BY m.sort_order, m.created_at, m.record_id`,
      [workspaceId, projectId]
    );
    return NextResponse.json({ workspaceId, projectId, milestones: result.rows, count: result.rowCount });
  } catch (error) {
    console.error("Milestones GET:", error);
    return errorResponse("Unable to retrieve milestones.", 500);
  }
}

// POST: { workspaceId, projectId, name, description?, targetDate?, status?, taskIds? }
export async function POST(request: NextRequest) {
  try {
    const userId = await sessionUserId();
    if (!userId) return errorResponse("Authentication required.", 401);
    const input = await parseBody(request);
    if (!input) return errorResponse("Invalid JSON request.", 400);
    const { workspaceId, projectId, name, description, targetDate, status, taskIds } = input;
    if (!validId(workspaceId) || !validId(projectId)) return errorResponse("Valid workspace and project IDs are required.", 400);
    if (typeof name !== "string" || !name.trim() || name.trim().length > 200) return errorResponse("Milestone name must contain 1-200 characters.", 400);
    if (has(input, "description") && !validOptionalDescription(description)) return errorResponse("Invalid description.", 400);
    if (has(input, "targetDate") && targetDate !== null && !validDate(targetDate)) return errorResponse("Invalid target date.", 400);
    if (has(input, "status") && !statuses.includes(status as Status)) return errorResponse("Invalid milestone status.", 400);
    if (has(input, "taskIds") && !validTaskIds(taskIds)) return errorResponse("Invalid task IDs.", 400);
    if (!await getWorkspaceAccess(userId, workspaceId)) return errorResponse("Workspace access denied.", 403);
    if (!await hasWorkspaceRole(userId, workspaceId, ["owner", "admin"])) return errorResponse("Insufficient permissions to create milestones.", 403);

    const result = await withTransaction(async (client) => {
      const project = await client.query(
        `SELECT p.record_id FROM projects p
         JOIN opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
         WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active' FOR UPDATE OF p`,
        [workspaceId, projectId]
      );
      if (!project.rowCount) return { error: "Active project not found.", status: 404 };
      const ids = (taskIds as string[] | undefined) ?? [];
      if (ids.length) {
        const eligible = await client.query(
          `SELECT t.record_id FROM tasks t
           JOIN opossum_records r ON r.workspace_id=t.workspace_id AND r.id=t.record_id
           WHERE t.workspace_id=$1 AND t.project_record_id=$2 AND t.record_id=ANY($3::uuid[])
             AND r.lifecycle_status='active'`, [workspaceId, projectId, ids]
        );
        if (eligible.rowCount !== ids.length) return { error: "One or more tasks are not active in this project.", status: 400 };
      }
      const central = await client.query<{ id: string }>(
        `INSERT INTO opossum_records (workspace_id,module_key,record_type,created_by)
         VALUES ($1,'projects','milestone',$2) RETURNING id`, [workspaceId, userId]
      );
      const next = await client.query<{ position: number }>(
        `SELECT COALESCE(MAX(sort_order),0)+1 AS position FROM project_milestones
         WHERE workspace_id=$1 AND project_record_id=$2`, [workspaceId, projectId]
      );
      const milestone = await client.query(
        `INSERT INTO project_milestones
         (record_id,workspace_id,project_record_id,reference_number,name,description,status,target_date,completed_at,sort_order)
VALUES ($1,$2,$3,NULL,$4,$5,$6::varchar,$7::date,CASE WHEN $6::varchar='completed' THEN NOW() ELSE NULL END,$8)         RETURNING record_id AS id,reference_number,project_record_id,name,description,status,target_date,completed_at,sort_order,created_at,updated_at`,
        [central.rows[0].id, workspaceId, projectId, name.trim(), typeof description === "string" ? description.trim() : null,
         status ?? "not_started", targetDate ?? null, next.rows[0].position]
      );
      for (const taskId of ids) {
        await client.query(
          `INSERT INTO project_milestone_tasks (workspace_id,project_record_id,milestone_record_id,task_record_id)
           VALUES ($1,$2,$3,$4)`, [workspaceId, projectId, central.rows[0].id, taskId]
        );
      }
      return { milestone: milestone.rows[0] };
    });
    if ("error" in result) return errorResponse(result.error as string, result.status as number);
    return NextResponse.json({ message: "Milestone created successfully.", ...result }, { status: 201 });
  } catch (error) {
    console.error("Milestones POST:", error);
    return errorResponse("Unable to create milestone. Check that tasks are not already assigned to another milestone.", 500);
  }
}

// PATCH: { workspaceId, projectId, milestoneId, name?, description?, targetDate?, status?, sortOrder?, taskIds? }
// taskIds, when supplied, replaces the milestone's task associations atomically.
export async function PATCH(request: NextRequest) {
  try {
    const userId = await sessionUserId();
    if (!userId) return errorResponse("Authentication required.", 401);
    const input = await parseBody(request);
    if (!input) return errorResponse("Invalid JSON request.", 400);
    const { workspaceId, projectId, milestoneId, name, description, targetDate, status, sortOrder, taskIds } = input;
    if (!validId(workspaceId) || !validId(projectId) || !validId(milestoneId)) return errorResponse("Valid workspace, project and milestone IDs are required.", 400);
    if (has(input, "name") && (typeof name !== "string" || !name.trim() || name.trim().length > 200)) return errorResponse("Milestone name must contain 1-200 characters.", 400);
    if (has(input, "description") && !validOptionalDescription(description)) return errorResponse("Invalid description.", 400);
    if (has(input, "targetDate") && targetDate !== null && !validDate(targetDate)) return errorResponse("Invalid target date.", 400);
    if (has(input, "status") && !statuses.includes(status as Status)) return errorResponse("Invalid milestone status.", 400);
    if (has(input, "sortOrder") && (typeof sortOrder !== "number" || !Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 2147483647)) return errorResponse("Invalid sort order.", 400);
    if (has(input, "taskIds") && !validTaskIds(taskIds)) return errorResponse("Invalid task IDs.", 400);
    if (!["name", "description", "targetDate", "status", "sortOrder", "taskIds"].some(k => has(input, k))) return errorResponse("No milestone changes provided.", 400);
    if (!await getWorkspaceAccess(userId, workspaceId)) return errorResponse("Workspace access denied.", 403);
    if (!await hasWorkspaceRole(userId, workspaceId, ["owner", "admin"])) return errorResponse("Insufficient permissions to edit milestones.", 403);

    const result = await withTransaction(async (client) => {
      const project = await client.query(
        `SELECT p.record_id FROM projects p
         JOIN opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
         WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active' FOR UPDATE OF p`,
        [workspaceId, projectId]
      );
      if (!project.rowCount) return { error: "Active project not found.", status: 404 };
      const current = await client.query(
        `SELECT m.record_id FROM project_milestones m
         JOIN opossum_records r ON r.workspace_id=m.workspace_id AND r.id=m.record_id
         WHERE m.workspace_id=$1 AND m.project_record_id=$2 AND m.record_id=$3
           AND r.lifecycle_status='active' FOR UPDATE OF m`,
        [workspaceId, projectId, milestoneId]
      );
      if (!current.rowCount) return { error: "Active milestone not found.", status: 404 };
      const ids = has(input, "taskIds") ? taskIds as string[] : null;
      if (ids !== null) {
        if (ids.length) {
          const eligible = await client.query(
            `SELECT t.record_id FROM tasks t
             JOIN opossum_records r ON r.workspace_id=t.workspace_id AND r.id=t.record_id
             WHERE t.workspace_id=$1 AND t.project_record_id=$2 AND t.record_id=ANY($3::uuid[])
               AND r.lifecycle_status='active'`, [workspaceId, projectId, ids]
          );
          if (eligible.rowCount !== ids.length) return { error: "One or more tasks are not active in this project.", status: 400 };
        }
        await client.query(
          `DELETE FROM project_milestone_tasks WHERE workspace_id=$1 AND project_record_id=$2 AND milestone_record_id=$3`,
          [workspaceId, projectId, milestoneId]
        );
        for (const taskId of ids) {
          await client.query(
            `INSERT INTO project_milestone_tasks (workspace_id,project_record_id,milestone_record_id,task_record_id)
             VALUES ($1,$2,$3,$4)`, [workspaceId, projectId, milestoneId, taskId]
          );
        }
      }
      const updated = await client.query(
        `UPDATE project_milestones SET
           name=CASE WHEN $4::boolean THEN $5::varchar ELSE name END,
           description=CASE WHEN $6::boolean THEN $7::text ELSE description END,
           target_date=CASE WHEN $8::boolean THEN $9::date ELSE target_date END,
           status=CASE WHEN $10::boolean THEN $11::varchar ELSE status END,
           completed_at=CASE
             WHEN $10::boolean AND $11='completed' AND status<>'completed' THEN NOW()
             WHEN $10::boolean AND $11<>'completed' THEN NULL
             ELSE completed_at END,
           sort_order=CASE WHEN $12::boolean THEN $13::integer ELSE sort_order END,
           updated_at=NOW()
         WHERE workspace_id=$1 AND project_record_id=$2 AND record_id=$3
         RETURNING record_id AS id,reference_number,project_record_id,name,description,status,target_date,completed_at,sort_order,created_at,updated_at`,
        [workspaceId, projectId, milestoneId,
         has(input, "name"), typeof name === "string" ? name.trim() : null,
         has(input, "description"), typeof description === "string" ? description.trim() : null,
         has(input, "targetDate"), targetDate ?? null,
         has(input, "status"), status ?? null,
         has(input, "sortOrder"), sortOrder ?? null]
      );
      return { milestone: updated.rows[0] };
    });
    if ("error" in result) return errorResponse(result.error as string, result.status as number);
    return NextResponse.json({ message: "Milestone updated successfully.", ...result });
  } catch (error) {
    console.error("Milestones PATCH:", error);
    return errorResponse("Unable to update milestone. Check that tasks are not already assigned to another milestone.", 500);
  }
}
