import { Suspense } from "react";

import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import ProjectsClient from "../projects/ProjectsClient";

type MakerPageProps = {
  searchParams: Promise<{ projectId?: string | string[] }>;
};

async function MakerBoard({ searchParams }: MakerPageProps) {
  const access = await requireCurrentWorkspace();
  const { projectId } = await searchParams;
  const selectedProjectId = Array.isArray(projectId) ? projectId[0] : projectId;
  const isWorkspaceOwner = access.role === "owner";

  return (
    <ProjectsClient
      key={JSON.stringify([access.userId, access.workspaceId, access.role, selectedProjectId])}
      workspaceId={access.workspaceId}
      canManageProjects={isWorkspaceOwner || access.role === "admin"}
      isWorkspaceOwner={isWorkspaceOwner}
      view="maker"
      selectedProjectId={selectedProjectId}
    />
  );
}

export default function MakerPage({ searchParams }: MakerPageProps) {
  return (
    <Suspense fallback={<p role="status" className="p-6 text-[#93C5FD]">Loading Maker…</p>}>
      <MakerBoard searchParams={searchParams} />
    </Suspense>
  );
}
