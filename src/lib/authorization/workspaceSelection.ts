import "server-only";

import { cookies } from "next/headers";
import type { PoolClient } from "pg";
import { db } from "@/lib/db";

export const WORKSPACE_COOKIE = "opossum_active_workspace";
export const workspaceIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Only a syntactically valid preference from the current session is explicit.
// Membership is still independently checked by every access boundary.
export async function boundWorkspaceId(sessionId: string): Promise<string | null> {
  const preference = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  const [boundSession, selected, extra] = preference?.split(".") ?? [];
  return boundSession === sessionId && selected && !extra && workspaceIdPattern.test(selected)
    ? selected.toLowerCase() : null;
}

// A preference, not an authorization token. The session and active membership
// must still be independently validated on every access.
export async function selectedWorkspaceId(
  userId: string, sessionId: string, queryable: Pick<PoolClient, "query"> = db
): Promise<string | null> {
  const bound = await boundWorkspaceId(sessionId);
  if (bound) return bound;
  const result = await queryable.query<{workspace_id: string}>(`
    SELECT wm.workspace_id FROM public.workspace_members wm
    JOIN public.workspaces w ON w.id=wm.workspace_id
    JOIN public.users u ON u.id=wm.user_id
    WHERE wm.user_id=$1 AND wm.status='active' AND w.status='active' AND u.status='active'
    ORDER BY wm.created_at,wm.workspace_id LIMIT 1
  `, [userId]);
  return result.rows[0]?.workspace_id ?? null;
}

export async function setWorkspaceSelection(sessionId: string, workspaceId: string) {
  if (!workspaceIdPattern.test(sessionId) || !workspaceIdPattern.test(workspaceId)) {
    throw new Error("Invalid workspace selection.");
  }
  (await cookies()).set(WORKSPACE_COOKIE, sessionId + "." + workspaceId.toLowerCase(), {
    httpOnly: true, secure: process.env.APP_URL?.startsWith("https://") ?? false,
    sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60,
  });
}
