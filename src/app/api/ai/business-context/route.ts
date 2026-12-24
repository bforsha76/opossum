import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/selectedWorkspaceAccess";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    // Authenticate the current user.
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

    // Validate the selected workspace.
    const workspaceId =
      request.nextUrl.searchParams.get("workspaceId");

    if (!workspaceId || !uuidPattern.test(workspaceId)) {
      return NextResponse.json(
        { error: "A valid workspace ID is required." },
        { status: 400 }
      );
    }

    // Verify workspace authorization.
    const access = await getWorkspaceAccess(
      session.user.id,
      workspaceId
    );

    if (!access) {
      return NextResponse.json(
        { error: "Workspace access denied." },
        { status: 403 }
      );
    }

    // Retrieve active-lifecycle projects.
    const result = await db.query(
      `
      SELECT
        p.record_id AS id,
        p.reference_number,
        p.name,
        p.status,
        p.priority,
        p.target_completion_date
      FROM projects p
      INNER JOIN opossum_records r
        ON r.workspace_id = p.workspace_id
       AND r.id = p.record_id
      WHERE p.workspace_id = $1
        AND r.lifecycle_status = 'active'
      ORDER BY p.created_at DESC
      LIMIT 100
      `,
      [workspaceId]
    );
// Retrieve active-lifecycle tasks belonging to active-lifecycle projects.
const tasksResult = await db.query(
  `
  SELECT
    t.record_id AS id,
    t.project_record_id,
    t.title,
    t.status,
    t.priority,
    t.due_date,
    t.completed_at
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
  ORDER BY t.created_at DESC
  LIMIT 100
  `,
  [workspaceId]
);
    return NextResponse.json({
      source: "opossum_business_database",
      mode: "read_only",
      workspaceId,
      projects: result.rows,
      projectCount: result.rows.length,
      projectLimit: 100,
      projectsTruncated: result.rows.length === 100,
      tasks: tasksResult.rows,
taskCount: tasksResult.rows.length,
taskLimit: 100,
tasksTruncated: tasksResult.rows.length === 100,
    });
  } catch (error) {
    console.error(
      "OPOSSUM Business Context API error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to retrieve business context." },
      { status: 500 }
    );
  }
}