import "server-only";

import { db } from "@/lib/db";
import { redirect } from "next/navigation";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";

import {
  getWorkspaceAccess,
  type WorkspaceAccess,
} from "@/lib/authorization/workspaceAccess";

export type CurrentWorkspaceResult =
  | { status: "unauthenticated" }
  | { status: "no-workspace" }
  | {
      status: "authorized";
      access: WorkspaceAccess;
    };

export async function resolveCurrentWorkspace():
  Promise<CurrentWorkspaceResult> {

  const token = await getSessionCookie();

  if (!token) {
    return { status: "unauthenticated" };
  }

  const session = await validateSession(token);

  if (!session) {
    return { status: "unauthenticated" };
  }

  const memberships = await db.query<{
    workspace_id: string;
  }>(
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
      ORDER BY wm.created_at ASC, wm.workspace_id ASC
      LIMIT 1
    `,
    [session.user.id]
  );

  const workspaceId = memberships.rows[0]?.workspace_id;

  if (!workspaceId) {
    return { status: "no-workspace" };
  }

  const access = await getWorkspaceAccess(
    session.user.id,
    workspaceId
  );

  if (!access) {
    return { status: "no-workspace" };
  }

  return {
    status: "authorized",
    access,
  };
}

export async function requireCurrentWorkspace():
  Promise<WorkspaceAccess> {

  const result = await resolveCurrentWorkspace();

  if (result.status === "unauthenticated") {
    redirect("/login");
  }

  if (result.status === "no-workspace") {
    redirect("/no-workspace");
  }

  return result.access;
}