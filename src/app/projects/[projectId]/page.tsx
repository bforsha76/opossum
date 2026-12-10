import { Suspense } from "react";
import { notFound } from "next/navigation";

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

  return (
    <ProjectWorkspaceClient
      key={`${access.userId}:${access.workspaceId}:${access.role}:${normalizedId}`}
      projectId={normalizedId}
      workspaceId={access.workspaceId}
      canManageProjects={canManageProjects}
    />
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
