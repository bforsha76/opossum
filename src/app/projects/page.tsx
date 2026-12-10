import { Suspense } from "react";

import {
  requireCurrentWorkspace,
} from "@/lib/authorization/currentWorkspace";

import ProjectsClient from "./ProjectsClient";

async function ProtectedProjects() {

  const access = await requireCurrentWorkspace();

  const isWorkspaceOwner = access.role === "owner";

  const canManageProjects =
    isWorkspaceOwner || access.role === "admin";

  return (
    <ProjectsClient
      key={`${access.userId}:${access.workspaceId}:${access.role}`}
      workspaceId={access.workspaceId}
      canManageProjects={canManageProjects}
      isWorkspaceOwner={isWorkspaceOwner}
    />
  );
}

export default function ProjectsPage() {

  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#071525] text-[#93C5FD]">
          <p role="status" className="text-sm font-medium">
            Resolving Projects portfolio...
          </p>
        </main>
      }
    >
      <ProtectedProjects />
    </Suspense>
  );
}
