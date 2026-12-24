import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/selectedWorkspaceAccess";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/dashboard/metrics?workspaceId=<uuid>
 * Returns live counts for the authenticated user's authorized workspace.
 * Archived records are excluded; completed/cancelled tasks are not open.
 */
export async function GET(request: NextRequest) {
  try {
    const token = await getSessionCookie();
    if (!token) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const session = await validateSession(token);
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    if (!workspaceId || !uuidPattern.test(workspaceId)) {
      return NextResponse.json(
        { error: "A valid workspace ID is required." },
        { status: 400 }
      );
    }

    const access = await getWorkspaceAccess(session.user.id, workspaceId);
    if (!access) {
      return NextResponse.json(
        { error: "Workspace access denied." },
        { status: 403 }
      );
    }

    const result = await db.query<{
      active_projects: string;
      open_tasks: string;
    }>(
      `
        SELECT
          (
            SELECT COUNT(*)::text
            FROM projects p
            INNER JOIN opossum_records pr
              ON pr.workspace_id = p.workspace_id
             AND pr.id = p.record_id
            WHERE p.workspace_id = $1
              AND pr.lifecycle_status = 'active'
              AND p.status = 'active'
          ) AS active_projects,
          (
            SELECT COUNT(*)::text
            FROM tasks t
            INNER JOIN opossum_records tr
              ON tr.workspace_id = t.workspace_id
             AND tr.id = t.record_id
            INNER JOIN projects p
              ON p.workspace_id = t.workspace_id
             AND p.record_id = t.project_record_id
            INNER JOIN opossum_records pr
              ON pr.workspace_id = p.workspace_id
             AND pr.id = p.record_id
            WHERE t.workspace_id = $1
              AND tr.lifecycle_status = 'active'
              AND pr.lifecycle_status = 'active'
              AND t.status IN ('not_started', 'in_progress', 'blocked')
          ) AS open_tasks
      `,
      [workspaceId]
    );

    const counts = result.rows[0];
    return NextResponse.json({
      success: true,
      workspaceId,
      metrics: {
        activeProjects: Number(counts.active_projects),
        openTasks: Number(counts.open_tasks),
        inventoryItems: null,
        estimates: null,
      },
    });
  } catch (error) {
    console.error(
      "OPOSSUM dashboard metrics error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { error: "Unable to retrieve dashboard metrics." },
      { status: 500 }
    );
  }
}
