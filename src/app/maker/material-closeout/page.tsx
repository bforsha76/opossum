import Link from "next/link";
import { Suspense } from "react";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { db } from "@/lib/db";
import { idPattern } from "@/lib/projects/materialRequirements";
import MaterialCloseout from "./MaterialCloseout";

type Props = { searchParams: Promise<{ projectId?: string | string[] }> };

async function Closeout({ searchParams }: Props) {
  const access = await requireCurrentWorkspace();
  const { projectId } = await searchParams;
  const id = typeof projectId === "string" && idPattern.test(projectId) ? projectId.toLowerCase() : "";
  const project = id ? (await db.query<{ name: string; reference: string }>(
    `SELECT p.name,p.reference_number AS reference
       FROM public.projects p
       JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
      WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'`,
    [access.workspaceId, id]
  )).rows[0] : null;
  return (
    <main className="mx-auto max-w-[1600px] space-y-4 bg-[#071525] px-5 py-6 text-[#E8F2FF] sm:px-10">
      <div className="flex flex-wrap gap-4 text-sm font-semibold text-[#E47B72]">
        <Link className="hover:underline" href={id ? `/maker/material-pulls?projectId=${id}` : "/maker/material-pulls"}>Back to material pulls</Link>
        <Link className="hover:underline" href="/knowledge/material-closeouts">Knowledge material history</Link>
      </div>
      <h1 className="text-3xl font-semibold text-[#E47B72]">Material closeout</h1>
      {project ? <>
        <p className="text-[#C7D7EB]">{project.reference} · {project.name}</p>
        <MaterialCloseout workspaceId={access.workspaceId} projectId={id} canConfirm={access.role === "owner" || access.role === "admin"} />
      </> : <p>Select an active job from Material pulls.</p>}
    </main>
  );
}

export default function MaterialCloseoutPage(props: Props) {
  return <Suspense fallback={<p role="status" className="p-5">Loading material closeout…</p>}><Closeout {...props} /></Suspense>;
}
