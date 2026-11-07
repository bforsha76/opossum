import { withTransaction } from "@/lib/database";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess, hasWorkspaceRole } from "@/lib/authorization/workspaceAccess";
export async function POST(request: NextRequest) {
  try {
    // 1. Authenticate the user.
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

    // 2. Read and validate the request.
    let body: unknown;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request." },
        { status: 400 }
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Invalid task information." },
        { status: 400 }
      );
    }

    const input = body as Record<string, unknown>;

    const { workspaceId, projectId, title, description } = input;

    if (
      typeof workspaceId !== "string" ||
      !uuidPattern.test(workspaceId) ||
      typeof projectId !== "string" ||
      !uuidPattern.test(projectId)
    ) {
      return NextResponse.json(
        { error: "Valid workspace and project IDs are required." },
        { status: 400 }
      );
    }

    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 200
    ) {
      return NextResponse.json(
        { error: "Task title must contain 1-200 characters." },
        { status: 400 }
      );
    }

    if (
      description !== undefined &&
      description !== null &&
      typeof description !== "string"
    ) {
      return NextResponse.json(
        { error: "Invalid task description." },
        { status: 400 }
      );
    }

    // 3. Verify workspace permissions.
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

    const canCreate = await hasWorkspaceRole(
      session.user.id,
      workspaceId,
      ["owner", "admin"]
    );

    if (!canCreate) {
      return NextResponse.json(
        { error: "Insufficient permissions to create tasks." },
        { status: 403 }
      );
    }

    // 4. Create the task inside one transaction.
    const task = await withTransaction(async (client) => {
      // Verify that the parent project is active.
      const projectResult = await client.query(
        `
        SELECT p.record_id
        FROM projects p
        INNER JOIN opossum_records r
          ON r.workspace_id = p.workspace_id
         AND r.id = p.record_id
        WHERE p.workspace_id = $1
          AND p.record_id = $2
          AND r.lifecycle_status = 'active'
        `,
        [workspaceId, projectId]
      );

      if (projectResult.rowCount === 0) {
        return null;
      }

      // Create the central Opossum record.
      const centralRecord = await client.query<{ id: string }>(
        `
        INSERT INTO opossum_records (
          workspace_id,
          module_key,
          record_type,
          created_by
        )
        VALUES ($1, $2, $3, $4)
        RETURNING id
        `,
        [
          workspaceId,
          "projects",
          "task",
          session.user.id,
        ]
      );

      const recordId = centralRecord.rows[0].id;

      // Create the task. PostgreSQL generates its reference.
      const result = await client.query(
        `
        INSERT INTO tasks (
          record_id,
          workspace_id,
          reference_number,
          project_record_id,
          title,
          description
        )
        VALUES ($1, $2, NULL, $3, $4, $5)
        RETURNING
          record_id AS id,
          reference_number,
          project_record_id,
          title,
          description,
          status,
          priority,
          assigned_user_id,
          due_date,
          completed_at,
          sort_order,
          created_at,
          updated_at
        `,
        [
          recordId,
          workspaceId,
          projectId,
          title.trim(),
          typeof description === "string"
            ? description.trim()
            : null,
        ]
      );

      return result.rows[0];
    });

    if (!task) {
      return NextResponse.json(
        { error: "Active project not found." },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        message: "Task created successfully.",
        task,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error(
      "Opossum task creation error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to create task." },
      { status: 500 }
    );
  }
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    // 1. Authenticate the user.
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

    // 2. Validate the workspace and project IDs.
    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    const projectId = request.nextUrl.searchParams.get("projectId");

    if (!workspaceId || !uuidPattern.test(workspaceId)) {
      return NextResponse.json(
        { error: "A valid workspace ID is required." },
        { status: 400 }
      );
    }

    if (!projectId || !uuidPattern.test(projectId)) {
      return NextResponse.json(
        { error: "A valid project ID is required." },
        { status: 400 }
      );
    }

    // 3. Verify workspace access.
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

    // 4. Confirm that the project exists and is active.
    const projectResult = await db.query(
      `
      SELECT p.record_id
      FROM projects p
      INNER JOIN opossum_records r
        ON r.workspace_id = p.workspace_id
       AND r.id = p.record_id
      WHERE p.workspace_id = $1
        AND p.record_id = $2
        AND r.lifecycle_status = 'active'
      `,
      [workspaceId, projectId]
    );

    if (projectResult.rowCount === 0) {
      return NextResponse.json(
        { error: "Active project not found." },
        { status: 404 }
      );
    }

    // 5. Retrieve active tasks for the selected project.
    const result = await db.query(
      `
      SELECT
        t.record_id AS id,
        t.reference_number,
        t.project_record_id,
        t.title,
        t.description,
        t.status,
        t.priority,
        t.assigned_user_id,
        t.due_date,
        t.completed_at,
        t.sort_order,
        t.created_at,
        t.updated_at,
        r.lifecycle_status
      FROM tasks t
      INNER JOIN opossum_records r
        ON r.workspace_id = t.workspace_id
       AND r.id = t.record_id
      WHERE t.workspace_id = $1
        AND t.project_record_id = $2
        AND r.lifecycle_status = 'active'
      ORDER BY t.sort_order ASC, t.created_at ASC
      `,
      [workspaceId, projectId]
    );

    return NextResponse.json({
      workspaceId,
      projectId,
      count: result.rowCount,
      tasks: result.rows,
    });
  } catch (error) {
    console.error(
      "Opossum Tasks API error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to retrieve tasks." },
      { status: 500 }
    );
  }
}
