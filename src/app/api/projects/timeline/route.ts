import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { workspaceIdPattern } from "@/lib/authorization/workspaceSelection";
import { withTransaction } from "@/lib/database";
import { readProjectTimeline } from "@/lib/projects/timeline";

const readers = ["owner", "admin", "manager", "member", "viewer"] as const;
const headers = { "Cache-Control": "private, no-store" };
function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

// Coordination projection only. There are intentionally no write handlers.
export async function GET(request: NextRequest) {
  try {
    const token = await getSessionCookie();
    const session = token ? await validateSession(token) : null;
    if (!session) return failure("Authentication required.", 401);
    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    const projectId = request.nextUrl.searchParams.get("projectId");
    if (!workspaceId || !projectId || !workspaceIdPattern.test(workspaceId) ||
        !workspaceIdPattern.test(projectId) ||
        request.nextUrl.searchParams.getAll("workspaceId").length !== 1 ||
        request.nextUrl.searchParams.getAll("projectId").length !== 1)
      return failure("Choose a valid workspace and project.", 400);
    const cursor = request.nextUrl.searchParams.get("before");
    if (cursor !== null && !/^[a-z0-9:-]{1,100}$/.test(cursor)) return failure("Invalid cursor.", 400);
    const w = workspaceId.toLowerCase(), p = projectId.toLowerCase();
    const timeline = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId: w, userId: session.user.id, sessionId: session.id, allowedRoles: readers,
      });
      return readProjectTimeline(client, w, p, session.user.id, cursor);
    });
    if (!timeline) return failure("Project unavailable.", 404);
    return NextResponse.json({ workspaceId: w, timeline }, { headers });
  } catch (error) {
    if (error instanceof TransactionAccessError) return failure(error.message, error.status);
    console.error("Project timeline query failed.");
    return failure("Unable to load project timeline.", 500);
  }
}
