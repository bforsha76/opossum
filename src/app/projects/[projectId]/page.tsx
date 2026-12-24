import { Suspense } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";

import { db } from "@/lib/db";

import {
  requireCurrentWorkspace,
} from "@/lib/authorization/currentWorkspace";

import ProjectWorkspaceClient from "./ProjectWorkspaceClient";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PageProps = {
  params: Promise<{
    projectId: string;
  }>;
};

async function ProtectedProjectWorkspace({
  params,
}: PageProps) {

  const access = await requireCurrentWorkspace();

  const { projectId } = await params;

  if (!uuidPattern.test(projectId)) {
    notFound();
  }

  const normalizedId = projectId.toLowerCase();

  const result = await db.query(
    `
      SELECT p.record_id

      FROM public.projects p

      INNER JOIN public.opossum_records r
        ON r.id = p.record_id
       AND r.workspace_id = p.workspace_id

      WHERE p.workspace_id = $1
        AND p.record_id = $2
        AND r.module_key = 'projects'
        AND r.record_type = 'project'
        AND r.lifecycle_status = 'active'

        AND EXISTS (
          SELECT 1
          FROM public.workspace_members wm

          INNER JOIN public.users u
            ON u.id = wm.user_id

          INNER JOIN public.workspaces w
            ON w.id = wm.workspace_id

          WHERE wm.workspace_id = p.workspace_id
            AND wm.user_id = $3
            AND wm.status = 'active'
            AND u.status = 'active'
            AND w.status = 'active'
        )
    `,
    [
      access.workspaceId,
      normalizedId,
      access.userId,
    ]
  );

  if (result.rowCount !== 1) {
    notFound();
  }

  const canManageProjects =
    access.role === "owner" ||
    access.role === "admin";

  const customers=await db.query<{id:string;name:string;opportunity:string;archived:boolean}>(`
    SELECT DISTINCT c.record_id id,c.name,o.title opportunity,(r.lifecycle_status='archived') archived
    FROM public.estimate_awards a JOIN public.market_estimate_links l ON (l.workspace_id,l.estimate_id)=(a.workspace_id,a.estimate_id)
    JOIN public.market_opportunities o ON (o.workspace_id,o.record_id)=(l.workspace_id,l.opportunity_id)
    JOIN public.market_customers c ON (c.workspace_id,c.record_id)=(o.workspace_id,o.customer_id)
    JOIN public.opossum_records r ON (r.workspace_id,r.id)=(c.workspace_id,c.record_id)
    WHERE a.workspace_id=$1 AND a.project_id=$2 ORDER BY c.name,o.title`,[access.workspaceId,normalizedId]);
  return (
    <>
    {customers.rows.length>0&&<section className="bg-[#071525] px-6 pt-5 text-[#E8F2FF]">
      <div className="rounded-xl border border-[#294A70] bg-[#10263E] p-4">
        <h2 className="mb-2 text-sm font-semibold">Market customer</h2>
        {customers.rows.map(c=><p className="text-sm text-[#A7C4DC]" key={c.id+":"+c.opportunity}><Link href={c.archived?"/market?tab=archived":"/market?tab=customers&customer="+c.id} className="font-semibold text-[#76C7FF] hover:underline">{c.name}{c.archived?" (archived)":""}</Link> · {c.opportunity}</p>)}
      </div>
    </section>}
    <ProjectWorkspaceClient
      key={`${access.userId}:${access.workspaceId}:${access.role}:${normalizedId}`}
      projectId={normalizedId}
      workspaceId={access.workspaceId}
      canManageProjects={canManageProjects}
    />
    </>
  );
}

export default function ProjectWorkspacePage({
  params,
}: PageProps) {

  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#071525] text-[#93C5FD]">
          <p role="status" className="text-sm font-medium">
            Resolving Project workspace...
          </p>
        </main>
      }
    >
      <ProtectedProjectWorkspace params={params} />
    </Suspense>
  );
}
