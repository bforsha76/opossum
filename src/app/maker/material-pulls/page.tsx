import Link from "next/link";
import { Suspense } from "react";

import ProjectMaterials from "@/components/projects/ProjectMaterials";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { db } from "@/lib/db";

type Props = { searchParams: Promise<{ projectId?: string | string[] }> };

async function MaterialPulls({ searchParams }: Props) {
  const access = await requireCurrentWorkspace();
  const { projectId } = await searchParams;
  const projects = await db.query<{ id: string; name: string; reference: string; hasPulls: boolean }>(
    `SELECT p.record_id AS id, p.name, p.reference_number AS reference,
            bool_or(m.released_at IS NULL AND m.issued_quantity < m.quantity) AS "hasPulls"
       FROM public.project_material_reservations m
       JOIN public.projects p ON (p.workspace_id,p.record_id)=(m.workspace_id,m.project_id)
       JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
      WHERE m.workspace_id=$1 AND r.lifecycle_status='active'
        AND (m.released_at IS NULL OR m.issued_quantity > 0)
      GROUP BY p.record_id,p.name,p.reference_number
      ORDER BY "hasPulls" DESC,p.name,p.record_id`,
    [access.workspaceId]
  );
  const selected = projects.rows.find(project => project.id === projectId)
    ?? (projectId === undefined ? projects.rows[0] : undefined);
  const canIssue = access.role === "owner" || access.role === "admin";

  return (
    <main className="mx-auto max-w-[1600px] space-y-5 bg-[#071525] px-5 py-6 text-[#E8F2FF] sm:px-10">
      <h1 className="text-3xl font-semibold text-[#E47B72]">Material pulls</h1>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(12rem,17rem)_minmax(0,1fr)]">
        <section className="rounded-xl border border-[#87504D] bg-[#10263E] p-4">
          <h2 className="font-semibold">Jobs</h2>
          {projects.rows.length === 0 ? <p className="mt-2 text-sm text-[#A7C4DC]">No projects have reserved or issued materials yet.</p> : (
            <ul className="mt-2 space-y-1">
              {projects.rows.map(project => (
                <li key={project.id}>
                  <Link href={`/maker/material-pulls?projectId=${project.id}`}
                    aria-current={project.id === selected?.id ? "page" : undefined}
                    className="block rounded-lg px-3 py-2 text-sm hover:bg-[#263047] aria-[current=page]:bg-[#382327]">
                    <span className="block font-semibold">{project.name}</span>
                    <span className="text-xs text-[#A7C4DC]">{project.reference}{project.hasPulls ? " · Ready to pull" : " · Issued materials"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        {selected ? <section className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">{selected.name}</h2>
            <Link className="rounded-lg border border-[#87504D] px-3 py-2 text-sm font-semibold text-[#E47B72] hover:bg-[#382327]"
              href={`/maker/material-closeout?projectId=${selected.id}`}>Material closeout</Link>
          </div>
          {!canIssue && <p className="text-sm text-[#A7C4DC]">A workspace owner or admin can confirm the pull.</p>}
          <ProjectMaterials key={`${access.workspaceId}:${selected.id}`} workspaceId={access.workspaceId} projectId={selected.id} canManage={canIssue} pullOnly />
        </section> : projects.rows.length > 0 && <p className="text-sm text-[#A7C4DC]">Choose a job to see its material pulls.</p>}
      </div>
    </main>
  );
}

export default function MaterialPullsPage(props: Props) {
  return <Suspense fallback={<p role="status" className="p-5">Loading material pulls…</p>}>
    <MaterialPulls {...props} />
  </Suspense>;
}
