import { access as accessFile } from "node:fs/promises";
import path from "node:path";
import { Suspense } from "react";

import CoreDashboard from "@/components/CoreDashboard";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { db } from "@/lib/db";
import { commandCenterPreviewEnabled } from "@/lib/ai/orchestration/commandCenter/gate";

async function getWorkspaceLogoUrl(workspaceId: string) {
  // Workspace IDs are used as filenames for deployment-provided logos.
  if (!/^[a-f0-9-]{36}$/i.test(workspaceId)) return undefined;

  const logo = `workspace-logos/${workspaceId}.png`;
  try {
    await accessFile(path.join(process.cwd(), "public", logo));
    return `/${logo}`;
  } catch {
    return undefined;
  }
}

async function ProtectedDashboard() {
  const { userId, workspaceId, role } = await requireCurrentWorkspace();
  const [business, logoUrl] = await Promise.all([
    db.query<{ name: string }>("SELECT name FROM workspaces WHERE id = $1", [workspaceId]),
    getWorkspaceLogoUrl(workspaceId),
  ]);

  return (
    <CoreDashboard
      key={`${workspaceId}:${userId}`}
      userId={userId}
      role={role}
      workspaceId={workspaceId}
      workspaceName={business.rows[0]?.name ?? "Workspace"}
      logoUrl={logoUrl}
      commandCenterPreview={commandCenterPreviewEnabled(process.env)}
    />
  );
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#071525] text-[#BFD3E6]">
          <p className="text-sm font-medium">Loading OPSM CORE...</p>
        </main>
      }
    >
      <ProtectedDashboard />
    </Suspense>
  );
}
