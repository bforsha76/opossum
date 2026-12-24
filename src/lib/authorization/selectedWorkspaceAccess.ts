import "server-only";

import { resolveCurrentWorkspace } from "./currentWorkspace";
import type { WorkspaceRole } from "./workspaceAccess";

// Explicit-workspace requests must match the current authenticated browser
// selection. In particular, an old tab must not write to a different workspace.
export async function getWorkspaceAccess(userId: string, workspaceId: string) {
  const current = await resolveCurrentWorkspace();
  return current.status === "authorized" && current.access.userId === userId &&
    current.access.workspaceId === workspaceId.toLowerCase() ? current.access : null;
}

export async function hasWorkspaceRole(userId: string, workspaceId: string, roles: readonly WorkspaceRole[]) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  return !!access && roles.includes(access.role);
}
export type { WorkspaceRole, WorkspaceAccess } from "./workspaceAccess";
