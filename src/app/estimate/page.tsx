import { Suspense } from "react";

import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import EstimatesClient from "./EstimatesClient";

async function ProtectedEstimates() {
  const access = await requireCurrentWorkspace();
  const canManageEstimates = ["owner", "admin", "manager"].includes(access.role);

  return (
    <EstimatesClient
      key={`${access.userId}:${access.workspaceId}:${access.role}`}
      workspaceId={access.workspaceId}
      workspaceName={access.workspaceName}
      canManageEstimates={canManageEstimates}
    />
  );
}

export default function EstimatesPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#071525] text-[#20A66A]">
          <p role="status" className="text-sm font-medium">Resolving Estimates workspace...</p>
        </main>
      }
    >
      <ProtectedEstimates />
    </Suspense>
  );
}
