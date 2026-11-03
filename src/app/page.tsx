import { Suspense } from "react";
import { redirect } from "next/navigation";

import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/workspaceAccess";
import CoreDashboard from "@/components/CoreDashboard";

async function ProtectedDashboard() {
  // Check the browser's session cookie.
  const sessionToken = await getSessionCookie();

  if (!sessionToken) {
    redirect("/login");
  }

  // Validate the session against PostgreSQL.
  const session = await validateSession(sessionToken);

  if (!session) {
    redirect("/login");
  }

  // Find the user's first active workspace.
  const { db } = await import("@/lib/db");

  const memberships = await db.query<{ workspace_id: string }>(
    `
    SELECT wm.workspace_id
    FROM workspace_members wm
    INNER JOIN workspaces w
      ON w.id = wm.workspace_id
    INNER JOIN users u
      ON u.id = wm.user_id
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

  if (!workspaceId) {
    redirect("/no-workspace");
  }

  // Verify membership using our authorization service.
  const access = await getWorkspaceAccess(
    session.user.id,
    workspaceId
  );

  if (!access) {
    redirect("/no-workspace");
  }

  return <CoreDashboard />;
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#f5f4ef] text-[#536448]">
          <p className="text-sm font-medium">
            Loading Opossum CORE...
          </p>
        </main>
      }
    >
      <ProtectedDashboard />
    </Suspense>
  );
}