import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import ProjectMaterials from "@/components/projects/ProjectMaterials";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { db } from "@/lib/db";

type Props = {params: Promise<{projectId:string}>};
async function Requirements({params}:Props) {
  const access = await requireCurrentWorkspace();
  const {projectId} = await params;
  const result = await db.query<{name:string;ref:string;id:string}>(
    `SELECT p.name,p.reference_number AS ref,p.record_id AS id
     FROM public.projects p JOIN public.opossum_records r
       ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
     WHERE p.workspace_id=$1 AND p.record_id::text=$2 AND r.lifecycle_status='active'`,
    [access.workspaceId,projectId.toLowerCase()]);
  const project=result.rows[0];
  if(!project) notFound();
  return <main className="min-h-screen bg-[#071525] px-5 py-6 text-[#E8F2FF]">
    <div className="mx-auto max-w-[1600px] space-y-5">
      <Link href="/projects" className="inline-block rounded-lg border border-[#416D91] px-4 py-2 font-semibold text-[#9DCCFF] hover:underline">&larr; Return to Projects</Link>
      <header><p className="text-sm text-[#A7C4DC]">{project.ref} &middot; {project.name}</p>
      <h1 className="mt-2 text-2xl font-semibold">Material Requirements</h1></header>
      <ProjectMaterials key={access.workspaceId+":"+project.id} workspaceId={access.workspaceId} projectId={project.id} canManage={access.role==="owner"||access.role==="admin"} />
    </div>
  </main>;
}
export default function MaterialsPage(props:Props){
  return <Suspense fallback={<p role="status">Loading project materials...</p>}><Requirements {...props}/></Suspense>;
}
