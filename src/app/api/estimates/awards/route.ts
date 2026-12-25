import { planAwardMaterials, linkAwardMaterials } from "@/lib/estimates/awardMaterials";
import { MarketError,assertMarketAwardAllowed } from "@/lib/market/store";
import { productionRows } from "@/lib/estimates/production";
import { NextRequest, NextResponse } from "next/server";
import { estimateAwardProjectReference } from "@/lib/estimates/jobDetails";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import {
  requireTransactionAccess,
  TransactionAccessError,
} from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";

const editors = ["owner", "admin", "manager"] as const;
const projectCreators = ["owner", "admin"] as const;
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
  if (error instanceof AwardError || error instanceof TransactionAccessError || error instanceof MarketError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  const code = (error as {code?:string} | null)?.code;
  if (code && ["40001","40P01","55P03","23505","55000","22023"].includes(code)) {
    return NextResponse.json({ error: "Material or project data changed or requires review. Refresh the award and try again." }, { status: 409 });
  }
  if (code === "42501") return NextResponse.json({error:"You do not have permission to register award materials."},{status:403});
  console.error("Estimate award request failed", error);
  return NextResponse.json({ error: "Could not process the estimate award." }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    const session = await authenticatedSession();
    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    const estimateId = request.nextUrl.searchParams.get("estimateId");
    const projectId = request.nextUrl.searchParams.get("projectId");
    const previewRevision = request.nextUrl.searchParams.get("previewRevision");
    if (previewRevision !== null && (!isId(estimateId) || projectId !== null || !isRevision(previewRevision))) {
      throw new AwardError(400,"Choose a saved estimate revision.");
    }
    if (!isId(workspaceId) || (estimateId === null ? !isId(projectId) : !isId(estimateId) || projectId !== null)) {
      throw new AwardError(400, "Choose an estimate or project.");
    }
    const data = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: previewRevision !== null ? editors : readers,
      });
      if (previewRevision !== null) {
        const {rows:[saved]}=await client.query<{lines:unknown}>(
          `SELECT h.snapshot->'lines' AS lines FROM public.estimate_revisions h
           JOIN public.opossum_records r ON (r.workspace_id,r.id)=(h.workspace_id,h.estimate_record_id)
           WHERE h.workspace_id=$1 AND h.estimate_record_id=$2 AND h.revision=$3 AND r.lifecycle_status='active'`,
           [workspaceId,estimateId,previewRevision]);
        if(!saved)throw new AwardError(404,"Saved estimate revision is unavailable.");
        return {plan:await planAwardMaterials(client,workspaceId,saved.lines)};
      }
      const result = await client.query(
        `SELECT a.estimate_id AS "estimateId", a.revision::text, a.project_id AS "projectId",
                a.recorded_at AS "recordedAt", p.name AS "projectName", p.reference_number AS "projectReference",
                h.snapshot->>'reference_number' AS reference, h.snapshot->>'title' AS title,
                h.snapshot->>'estimatedPrice' AS price,
                h.snapshot->'production' AS production, h.snapshot->'lines' AS parts_source
         FROM public.estimate_awards a
         JOIN public.estimate_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision) =
                                            (a.workspace_id,a.estimate_id,a.revision)
         JOIN public.projects p ON (p.workspace_id,p.record_id) = (a.workspace_id,a.project_id)
         WHERE a.workspace_id=$1
           AND ($2::uuid IS NULL OR a.estimate_id=$2::uuid)
           AND ($3::uuid IS NULL OR a.project_id=$3::uuid)
         ORDER BY a.recorded_at DESC, a.estimate_id`, [workspaceId, estimateId, projectId]
      );
      const creator = estimateId ? await client.query(
        `SELECT 1 FROM public.workspace_members WHERE workspace_id=$1 AND user_id=$2
         AND status='active' AND role IN ('owner','admin')`, [workspaceId, session.user.id]
      ) : null;
      return { awards: result.rows.map(({production,parts_source,...award})=>({
        ...award, components: production && Array.isArray(parts_source) ? productionRows(production,parts_source) : []
      })), canCreateProject: Boolean(creator?.rowCount) };
    });
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await authenticatedSession();
    if (!hasLocalRequestOrigin(request, request.headers.get("origin"))) throw new AwardError(403, "Invalid request origin.");
    const data = await request.json().catch(() => null);
    const { workspaceId, estimateId, revision, projectId } = data ?? {};
    const createProject = data?.createProject === true;
    if (!isId(workspaceId) || !isId(estimateId) || !isRevision(revision) ||
        (createProject ? projectId != null : !isId(projectId))) {
      throw new AwardError(400, "Choose a saved estimate revision and how to assign its project.");
    }
    const targetId = createProject ? null : (projectId as string).toLowerCase();

    const award = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id,
        allowedRoles: createProject ? projectCreators : editors,
      });
      // Serialize catalog/registration writers during the final review and award.
      // Ordinary reads remain available; a lock conflict returns a retryable error.
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query(`LOCK TABLE public.estimate_material_catalog, public.inventory_items,
        public.inventory_categories, public.inventory_units, public.inventory_locations,
        public.inventory_warehouses, public.project_material_matches IN SHARE ROW EXCLUSIVE MODE`);
      const existingProject = targetId ? (await client.query<{ id: string; name: string; reference: string }>(
        `SELECT p.record_id AS id,p.name,p.reference_number AS reference FROM public.projects p
         JOIN public.opossum_records r ON (r.workspace_id,r.id) = (p.workspace_id,p.record_id)
         WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'
         FOR NO KEY UPDATE OF p FOR SHARE OF r`, [workspaceId, targetId]
      )).rows[0] : null;
      if (targetId && !existingProject) throw new AwardError(404, "Choose an active project in this workspace.");

      const { rows: [estimate] } = await client.query<{
        projectId: string | null;
        snapshotProjectId: string | null;
        title: string | null;
        description: string | null;
        price: string | null;
        reference: string | null;
        lines: unknown;
      }>(
        `SELECT e.project_record_id AS "projectId", h.snapshot->>'projectId' AS "snapshotProjectId",
                coalesce(nullif(btrim(h.snapshot#>>'{jobDetails,projectTitle}'),''),h.snapshot->>'title') AS title,
                h.snapshot->>'description' AS description,h.snapshot->>'estimatedPrice' AS price,
                h.snapshot->>'reference_number' AS reference, h.snapshot->'lines' AS lines
         FROM public.estimate_records e
         JOIN public.opossum_records r ON (r.workspace_id,r.id) = (e.workspace_id,e.record_id)
         JOIN public.estimate_revisions h ON (h.workspace_id,h.estimate_record_id) = (e.workspace_id,e.record_id)
         WHERE e.workspace_id=$1 AND e.record_id=$2 AND h.revision=$3 AND r.lifecycle_status='active'
         FOR UPDATE OF e,r`, [workspaceId, estimateId, revision]
      );
      if (!estimate) throw new AwardError(404, "This saved estimate revision is unavailable.");

      const { rows: [prior] } = await client.query<{ revision: string; projectId: string; projectName: string; projectReference: string }>(
        `SELECT a.revision::text,a.project_id AS "projectId",p.name AS "projectName",p.reference_number AS "projectReference"
         FROM public.estimate_awards a
         JOIN public.projects p ON (p.workspace_id,p.record_id)=(a.workspace_id,a.project_id)
         WHERE a.workspace_id=$1 AND a.estimate_id=$2`, [workspaceId, estimateId]
      );
      if (prior) {
        if (prior.revision !== revision || (targetId && prior.projectId !== targetId)) {
          throw new AwardError(409, "An accepted revision has already been recorded for this estimate.");
        }
        return prior;
      }

      if ([estimate.projectId, estimate.snapshotProjectId].some(id => id !== null && id !== targetId)) {
        throw new AwardError(409, "Use the project already linked to this estimate or revision.");
      }

      await assertMarketAwardAllowed(client,workspaceId,estimateId,targetId);
      const plan=await planAwardMaterials(client,workspaceId,estimate.lines,true);
      if(plan.materials.some(row=>row.action==="review"))throw new AwardError(409,"Resolve the materials marked for review in a saved revision before awarding.");
      if(data?.materialToken!==plan.token)throw new AwardError(409,"Review the current materials before confirming the award.");
      const newItems=Array.from(new Set(plan.materials.filter(row=>row.action==="register").map(row=>row.sourceId!)));
      const locations=data?.materialLocations;
      if(newItems.length){
        await requireTransactionAccess(client,{workspaceId,userId:session.user.id,sessionId:session.id,allowedRoles:projectCreators});
        if(!locations||typeof locations!=="object"||Array.isArray(locations)||Object.keys(locations).length!==newItems.length||
          newItems.some(id=>!Object.hasOwn(locations,id)||!plan.locations.some(loc=>loc.id===locations[id]))) {
          throw new AwardError(400,"Choose an active preferred stock location for every new material.");
        }
      }

      let project = existingProject;
      if (!project) {
        const title = estimate.title?.trim();
        if (!title || title.length > 200 || !estimate.price || !/^\d{1,12}(\.\d{1,2})?$/.test(estimate.price)) {
          throw new AwardError(409, "This revision needs a valid title and project value before creating a project.");
        }

        const { rows: [record] } = await client.query<{ id: string }>(
          `INSERT INTO public.opossum_records (workspace_id,module_key,record_type,created_by)
           VALUES ($1,'projects','project',$2) RETURNING id`, [workspaceId, session.user.id]
        );
        const { rows } = await client.query<{ id: string; name: string; reference: string }>(
          `INSERT INTO public.projects
             (record_id,workspace_id,reference_number,name,description,owner_user_id,status,priority,workflow_stage,project_value)
           VALUES ($1,$2,$7,$3,$4,$5,'planning','normal','planning',$6::numeric)
           RETURNING record_id AS id,name,reference_number AS reference`,
          [record.id, workspaceId, title, estimate.description?.trim() || null, session.user.id, estimate.price,
            estimateAwardProjectReference(title, estimate.reference)]
        );
        project = rows[0];
        if (!project) throw new Error("Project was not created for the estimate award.");
        await client.query(
          `INSERT INTO public.opossum_audit_log (workspace_id,actor_user_id,record_id,module_key,action,new_data)
           VALUES ($1,$2,$3,'projects','project.created_from_estimate',
             jsonb_build_object('estimateId',$4::uuid,'revision',$5::text,'projectValue',$6::numeric))`,
          [workspaceId, session.user.id, project.id, estimateId, revision, estimate.price]
        );
      }

      await client.query(
        `INSERT INTO public.estimate_awards (workspace_id,estimate_id,revision,project_id,recorded_by)
         VALUES ($1,$2,$3,$4,$5)`, [workspaceId, estimateId, revision, project.id, session.user.id]
      );
      const counts=await linkAwardMaterials(client,workspaceId,estimateId,session.user.id,session.id,plan,locations??{});
      await client.query(
        `INSERT INTO public.opossum_audit_log (workspace_id,actor_user_id,record_id,module_key,action,new_data)
         VALUES ($1,$2,$3,'estimate','estimate.awarded',jsonb_build_object('revision',$4::text,'projectId',$5::uuid,'registeredMaterials',$6::int,'matchedLines',$7::int))`,
        [workspaceId, session.user.id, estimateId, revision, project.id, counts.registered, counts.matched]
      );
      return { projectId: project.id, revision, projectName: project.name, projectReference: project.reference };
    });

    return NextResponse.json({ award });
  } catch (error) {
    return failure(error);
  }
}
