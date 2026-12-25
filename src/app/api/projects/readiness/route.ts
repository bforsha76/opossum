import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { workspaceIdPattern } from "@/lib/authorization/workspaceSelection";
import { withTransaction } from "@/lib/database";
import { readProjectReadiness } from "@/lib/projects/readiness";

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
    const w = workspaceId.toLowerCase(), p = projectId.toLowerCase();
    const readiness = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId: w, userId: session.user.id, sessionId: session.id, allowedRoles: readers,
      });
      return readProjectReadiness(client, w, p, session.user.id);
    });
    if (!readiness) return failure("Project unavailable.", 404);
    return NextResponse.json({ workspaceId: w, readiness }, { headers });
  } catch (error) {
    if (error instanceof TransactionAccessError) return failure(error.message, error.status);
    console.error("Project readiness query failed.");
    return failure("Unable to load project readiness.", 500);
  }
}
