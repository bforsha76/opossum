import { Suspense } from "react";
import { db } from "@/lib/db";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { getModuleDefinition } from "@/lib/config/modules";
import { ModuleHeader, ModulePage } from "@/components/ui/OpossumUI";
import EngineeringQueue, { type EngineeringJob } from "./EngineeringQueue";

async function EngineeringWorkspace() {
  const access = await requireCurrentWorkspace();
  // Read existing project records, using the authenticated workspace and
  // independent active membership check. Do not advance project stages.
  const result = await db.query<EngineeringJob>(`
    SELECT p.record_id AS id, p.reference_number AS reference, p.name,
      (SELECT count(*)::int FROM public.tasks t
       WHERE t.workspace_id=p.workspace_id AND t.project_record_id=p.record_id
         AND t.board_step BETWEEN 2 AND 7) AS total,
      (SELECT count(*)::int FROM public.tasks t
       WHERE t.workspace_id=p.workspace_id AND t.project_record_id=p.record_id
         AND t.board_step BETWEEN 2 AND 7 AND t.status='completed') AS done,
      (SELECT t.title FROM public.tasks t
       WHERE t.workspace_id=p.workspace_id AND t.project_record_id=p.record_id
         AND t.board_step BETWEEN 2 AND 7 AND t.status<>'completed'
       ORDER BY t.board_step LIMIT 1) AS remaining
    FROM public.projects p
    JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
    WHERE p.workspace_id=$1 AND r.module_key='projects' AND r.record_type='project'
      AND r.lifecycle_status='active' AND p.workflow_stage='design'
      AND p.status NOT IN ('completed','cancelled')
      AND EXISTS (
        SELECT 1 FROM public.workspace_members wm
        JOIN public.users u ON u.id=wm.user_id
        JOIN public.workspaces w ON w.id=wm.workspace_id
        WHERE wm.workspace_id=p.workspace_id AND wm.user_id=$2
          AND wm.status='active' AND u.status='active' AND w.status='active'
      )
    ORDER BY p.reference_number,p.name,p.record_id
  `, [access.workspaceId, access.userId]);

  return (
    <ModulePage>
      <ModuleHeader module={getModuleDefinition("engineering")} />
      <EngineeringQueue key={access.workspaceId + ":" + access.userId} jobs={result.rows}
        workspaceId={access.workspaceId} workspaceName={access.workspaceName}
        canEdit={access.role === "owner" || access.role === "admin"} />
      <section className="space-y-3 rounded-xl border border-[#294A70] bg-[#0C2036] p-5">
        <h2 className="text-xl font-semibold">CAD integrations</h2>
        <p className="text-sm text-[#B9D1E6]">Project metadata CSV is available now for template preparation. Native CAD synchronization and drawing release control are planned, not connected.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["AutoCAD", "Title blocks, finish and hardware schedules, drawings"],
            ["Inventor", "Parts, assemblies, drawings and bills of materials"],
            ["Fusion", "Design components, manufacturing setup and CAM metadata"],
            ["Revit", "Models, families, sheets and schedules"],
          ].map(([name, detail]) => (
            <article key={name} className="rounded-lg border border-[#34516D] bg-[#102942] p-4">
              <h3 className="font-semibold">{name}</h3>
              <p className="mt-2 text-sm text-[#B9D1E6]">{detail}</p>
            </article>
          ))}
        </div>
      </section>
    </ModulePage>
  );
}

export default function EngineeringPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#071525] p-6 text-[#E8F2FF]"><p role="status">Loading Engineering…</p></main>}>
      <EngineeringWorkspace />
    </Suspense>
  );
}
