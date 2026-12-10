import { Suspense } from "react";

import {
  requireCurrentWorkspace,
} from "@/lib/authorization/currentWorkspace";

import KnowledgeClient from "./KnowledgeClient";

async function ProtectedKnowledge() {

  const access = await requireCurrentWorkspace();

  const canManageKnowledge =
    access.role === "owner" ||
    access.role === "admin";

  return (
    <KnowledgeClient
      key={`${access.userId}:${access.workspaceId}:${access.role}`}
      workspaceId={access.workspaceId}
      workspaceName={access.workspaceName}
      canManageKnowledge={canManageKnowledge}
    />
  );
}

export default function KnowledgePage() {

  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#071525] text-[#B49AFF]">
          <p role="status" className="text-sm font-medium">
            Resolving Knowledge workspace...
          </p>
        </main>
      }
    >
      <ProtectedKnowledge />
    </Suspense>
  );
}