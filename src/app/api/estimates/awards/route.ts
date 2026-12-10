import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import {
  requireTransactionAccess,
  TransactionAccessError,
} from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";

const editors = ["owner", "admin", "manager"] as const;
const readers = [...editors, "member", "viewer"] as const;

class AwardError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}

function isRevision(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= BigInt("9223372036854775807");
}

async function authenticatedSession() {
  const token = await getSessionCookie();
  const session = token && await validateSession(token);
  if (!session) throw new AwardError(401, "Please sign in.");
  return session;
}

function failure(error: unknown) {
  if (error instanceof AwardError || error instanceof TransactionAccessError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("Estimate award request failed", error);
  return NextResponse.json({ error: "Could not process the estimate award." }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    const session = await authenticatedSession();
    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    const estimateId = request.nextUrl.searchParams.get("estimateId");
    const projectId = request.nextUrl.searchParams.get("projectId");
    if (!isId(workspaceId) || (estimateId === null ? !isId(projectId) : !isId(estimateId) || projectId !== null)) {
      throw new AwardError(400, "Choose an estimate or project.");
    }
    const awards = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: readers,
      });
      const result = await client.query(
        `SELECT a.estimate_id AS "estimateId", a.revision::text, a.project_id AS "projectId",
                a.recorded_at AS "recordedAt", p.name AS "projectName",
                h.snapshot->>'reference_number' AS reference, h.snapshot->>'title' AS title,
                h.snapshot->>'estimatedPrice' AS price
         FROM public.estimate_awards a
         JOIN public.estimate_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision) =
                                            (a.workspace_id,a.estimate_id,a.revision)
         JOIN public.projects p ON (p.workspace_id,p.record_id) = (a.workspace_id,a.project_id)
         WHERE a.workspace_id=$1
           AND ($2::uuid IS NULL OR a.estimate_id=$2::uuid)
           AND ($3::uuid IS NULL OR a.project_id=$3::uuid)
         ORDER BY a.recorded_at DESC, a.estimate_id`, [workspaceId, estimateId, projectId]
      );
      return result.rows;
    });
    return NextResponse.json({ awards }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await authenticatedSession();
    if (request.headers.get("origin") !== request.nextUrl.origin) throw new AwardError(403, "Invalid request origin.");
    const data = await request.json().catch(() => null);
    const { workspaceId, estimateId, revision, projectId } = data ?? {};
    if (!isId(workspaceId) || !isId(estimateId) || !isId(projectId) || !isRevision(revision)) {
      throw new AwardError(400, "Choose a saved estimate revision and a project.");
    }

    const award = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: editors,
      });
      const project = await client.query<{ name: string }>(
        `SELECT p.name FROM public.projects p
         JOIN public.opossum_records r ON (r.workspace_id,r.id) = (p.workspace_id,p.record_id)
         WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'
         FOR NO KEY UPDATE OF p FOR SHARE OF r`, [workspaceId, projectId]
      );
      if (!project.rowCount) throw new AwardError(404, "Choose an active project in this workspace.");

      const estimate = await client.query<{ projectId: string | null; snapshotProjectId: string | null }>(
        `SELECT e.project_record_id AS "projectId", h.snapshot->>'projectId' AS "snapshotProjectId"
         FROM public.estimate_records e
         JOIN public.opossum_records r ON (r.workspace_id,r.id) = (e.workspace_id,e.record_id)
         JOIN public.estimate_revisions h ON (h.workspace_id,h.estimate_record_id) = (e.workspace_id,e.record_id)
         WHERE e.workspace_id=$1 AND e.record_id=$2 AND h.revision=$3 AND r.lifecycle_status='active'
         FOR UPDATE OF e,r`, [workspaceId, estimateId, revision]
      );
      if (!estimate.rowCount) throw new AwardError(404, "This saved estimate revision is unavailable.");

      const existing = await client.query<{ revision: string; projectId: string }>(
        `SELECT revision::text, project_id AS "projectId"
         FROM public.estimate_awards WHERE workspace_id=$1 AND estimate_id=$2`, [workspaceId, estimateId]
      );
      const prior = existing.rows[0];
      if (prior && (prior.revision !== revision || prior.projectId !== projectId.toLowerCase())) {
        throw new AwardError(409, "An accepted revision has already been recorded for this estimate.");
      }

      if (!prior) {
        const selected = projectId.toLowerCase();
        const linked = estimate.rows[0];
        if ([linked.projectId, linked.snapshotProjectId].some(id => id !== null && id !== selected)) {
          throw new AwardError(409, "This estimate or revision is already linked to a different project.");
        }

        await client.query(
          `INSERT INTO public.estimate_awards (workspace_id,estimate_id,revision,project_id,recorded_by)
           VALUES ($1,$2,$3,$4,$5)`, [workspaceId, estimateId, revision, projectId, session.user.id]
        );
        await client.query(
          `INSERT INTO public.opossum_audit_log (workspace_id,actor_user_id,record_id,module_key,action,new_data)
           VALUES ($1,$2,$3,'estimate','estimate.awarded',jsonb_build_object('revision',$4::text,'projectId',$5::uuid))`,
          [workspaceId, session.user.id, estimateId, revision, projectId]
        );
      }
      return { projectId, revision, projectName: project.rows[0].name };
    });

    return NextResponse.json({ award });
  } catch (error) {
    return failure(error);
  }
}
