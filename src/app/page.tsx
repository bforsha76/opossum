import { Suspense } from "react";
import { redirect } from "next/navigation";

import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/workspaceAccess";
import CoreDashboard from "@/components/CoreDashboard";

async function ProtectedDashboard() {
  const sessionToken = await getSessionCookie();
  if (!sessionToken) redirect("/login");

  const session = await validateSession(sessionToken);
  if (!session) redirect("/login");

  const { db } = await import("@/lib/db");
  const memberships = await db.query<{ workspace_id: string }>(
    `
    SELECT wm.workspace_id
    FROM workspace_members wm
    INNER JOIN workspaces w ON w.id = wm.workspace_id
    INNER JOIN users u ON u.id = wm.user_id
    WHERE wm.user_id = $1
      AND wm.status = 'active'
      AND w.status = 'active'
      AND u.status = 'active'
    ORDER BY wm.created_at ASC
    LIMIT 1
    `,
    [session.user.id]
  );

  const workspaceId = memberships.rows[0]?.workspace_id;
  if (!workspaceId) redirect("/no-workspace");

  const access = await getWorkspaceAccess(session.user.id, workspaceId);
  if (!access) redirect("/no-workspace");

  return <CoreDashboard workspaceId={workspaceId} />;
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#071525] text-[#BFD3E6]">
          <p className="text-sm font-medium">Loading OPOSSUM CORE...</p>
        </main>
      }
    >
      <ProtectedDashboard />
    </Suspense>
  );
}
