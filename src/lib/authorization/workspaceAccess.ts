import "server-only";
import { db } from "@/lib/db";

export const WORKSPACE_ROLES = [
  "owner",
  "admin",
  "manager",
  "member",
  "viewer",
] as const;

export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export type WorkspaceAccess = {
  workspaceId: string;
  workspaceName: string;
  userId: string;
  role: WorkspaceRole;
};

export async function getWorkspaceAccess(
  userId: string,
  workspaceId: string
): Promise<WorkspaceAccess | null> {
  if (!userId || !workspaceId) {
    return null;
  }

  const result = await db.query<{
    workspace_id: string;
    workspace_name: string;
    user_id: string;
    role: WorkspaceRole;
  }>(
    `
    SELECT
      w.id AS workspace_id,
      w.name AS workspace_name,
      wm.user_id,
      wm.role
    FROM workspace_members wm
    INNER JOIN workspaces w
      ON w.id = wm.workspace_id
    INNER JOIN users u
      ON u.id = wm.user_id
    WHERE wm.user_id = $1
      AND wm.workspace_id = $2
      AND wm.status = 'active'
      AND w.status = 'active'
      AND u.status = 'active'
    LIMIT 1
    `,
    [userId, workspaceId]
  );

  const membership = result.rows[0];

  if (!membership) {
    return null;
  }

  return {
    workspaceId: membership.workspace_id,
    workspaceName: membership.workspace_name,
    userId: membership.user_id,
    role: membership.role,
  };
}

export async function hasWorkspaceRole(
  userId: string,
  workspaceId: string,
  allowedRoles: readonly WorkspaceRole[]
): Promise<boolean> {
  const access = await getWorkspaceAccess(userId, workspaceId);

  if (!access) {
    return false;
  }

  return allowedRoles.includes(access.role);
}