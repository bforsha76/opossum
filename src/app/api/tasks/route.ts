import { withTransaction } from "@/lib/database";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess, hasWorkspaceRole } from "@/lib/authorization/selectedWorkspaceAccess";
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

    const {
  workspaceId,
  projectId,
  title,
  description,
  dueDate,
} = input;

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
if (
  dueDate !== undefined &&
  dueDate !== null &&
  (
    typeof dueDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
    Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`)) ||
    new Date(`${dueDate}T00:00:00Z`)
      .toISOString()
      .slice(0, 10) !== dueDate
  )
) {
  return NextResponse.json(
    { error: "Due date must be a valid date in YYYY-MM-DD format." },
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
      // Serialize task creation within this project.
await client.query(
  `
  SELECT record_id
  FROM projects
  WHERE workspace_id = $1
    AND record_id = $2
  FOR UPDATE
  `,
  [workspaceId, projectId]
);

// Determine the next task position within this project.
const orderResult = await client.query<{ next_order: number }>(
  `
  SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order
  FROM tasks
  WHERE workspace_id = $1
    AND project_record_id = $2
  `,
  [workspaceId, projectId]
);

const nextSortOrder = orderResult.rows[0].next_order;

      // Create the task. PostgreSQL generates its reference.
      const result = await client.query(
        `
INSERT INTO tasks (
  record_id,
  workspace_id,
  reference_number,
  project_record_id,
  title,
  description,
  due_date,
  sort_order
)
VALUES ($1, $2, NULL, $3, $4, $5, $6::date, $7)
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
  typeof dueDate === "string" ? dueDate : null,
  nextSortOrder,
]      );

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

    // 2. Validate the request parameters.
    const workspaceId =
      request.nextUrl.searchParams.get("workspaceId");

    const projectId =
      request.nextUrl.searchParams.get("projectId");

    const scope =
      request.nextUrl.searchParams.get("scope");

    const workspaceWide = scope === "workspace";

    if (!workspaceId || !uuidPattern.test(workspaceId)) {
      return NextResponse.json(
        { error: "A valid workspace ID is required." },
        { status: 400 }
      );
    }

    if (scope !== null && scope !== "workspace") {
      return NextResponse.json(
        { error: "Invalid task retrieval scope." },
        { status: 400 }
      );
    }

    if (workspaceWide && projectId !== null) {
      return NextResponse.json(
        {
          error:
            "Do not provide a project ID with workspace scope.",
        },
        { status: 400 }
      );
    }

    if (
      !workspaceWide &&
      (!projectId || !uuidPattern.test(projectId))
    ) {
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

    // 4. Verify the parent project for project-specific requests.
    if (!workspaceWide) {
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
    }

    // 5. Retrieve active tasks belonging to active projects.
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

      INNER JOIN projects p
        ON p.workspace_id = t.workspace_id
       AND p.record_id = t.project_record_id

      INNER JOIN opossum_records pr
        ON pr.workspace_id = p.workspace_id
       AND pr.id = p.record_id

      WHERE t.workspace_id = $1
        AND ($2::uuid IS NULL OR t.project_record_id = $2::uuid)
        AND r.lifecycle_status = 'active'
        AND pr.lifecycle_status = 'active'

      ORDER BY
        t.project_record_id ASC,
        t.sort_order ASC,
        t.created_at ASC,
        t.record_id ASC
      `,
      [
        workspaceId,
        workspaceWide ? null : projectId,
      ]
    );

    return NextResponse.json({
      workspaceId,
      projectId: workspaceWide ? null : projectId,
      count: result.rowCount,
      tasks: result.rows,
    });
  } catch (error) {
    console.error(
      "Opossum Tasks API error:",
      error instanceof Error
        ? error.message
        : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to retrieve tasks." },
      { status: 500 }
    );
  }
}
export async function PATCH(request: NextRequest) {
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

const {
  workspaceId,
  taskId,
  title,
  description,
  status,
  priority,
  dueDate,
} = input;

if (
  typeof workspaceId !== "string" ||
  !uuidPattern.test(workspaceId) ||
  typeof taskId !== "string" ||
  !uuidPattern.test(taskId)
) {
  return NextResponse.json(
    { error: "Valid workspace ID and task ID are required." },
    { status: 400 }
  );
}

if (
  dueDate !== undefined &&
  dueDate !== null &&
  (
    typeof dueDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
    Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`)) ||
    new Date(`${dueDate}T00:00:00Z`)
      .toISOString()
      .slice(0, 10) !== dueDate
  )
) {
  return NextResponse.json(
    { error: "Due date must be a valid date in YYYY-MM-DD format." },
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
      description !== null &&
      description !== undefined &&
      typeof description !== "string"
    ) {
      return NextResponse.json(
        { error: "Invalid task description." },
        { status: 400 }
      );
    }

    const validStatuses = [
      "not_started",
      "in_progress",
      "blocked",
      "completed",
      "cancelled",
    ];

    const validPriorities = [
      "low",
      "normal",
      "high",
      "urgent",
    ];

    if (
      typeof status !== "string" ||
      !validStatuses.includes(status)
    ) {
      return NextResponse.json(
        { error: "Invalid task status." },
        { status: 400 }
      );
    }

    if (
      typeof priority !== "string" ||
      !validPriorities.includes(priority)
    ) {
      return NextResponse.json(
        { error: "Invalid task priority." },
        { status: 400 }
      );
    }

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

    const canEdit = await hasWorkspaceRole(
      session.user.id,
      workspaceId,
      ["owner", "admin"]
    );

    if (!canEdit) {
      return NextResponse.json(
        { error: "Insufficient permissions to edit tasks." },
        { status: 403 }
      );
    }

    const result = await db.query(
      `
UPDATE tasks AS t
SET
  title = $3,
  description = $4,
  status = $5::varchar,
  priority = $6,
  due_date = CASE
    WHEN $7::boolean THEN $8::date
    ELSE t.due_date
  END,
  completed_at = CASE          WHEN $5 = 'completed' AND t.status <> 'completed'
            THEN NOW()
          WHEN $5 <> 'completed'
            THEN NULL
          ELSE t.completed_at
        END,
        updated_at = NOW()
      FROM opossum_records AS r
      WHERE t.workspace_id = $1
        AND t.record_id = $2
        AND r.workspace_id = t.workspace_id
        AND r.id = t.record_id
        AND r.lifecycle_status = 'active'
      RETURNING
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
      `,
[
  workspaceId,
  taskId,
  title.trim(),
  typeof description === "string"
    ? description.trim()
    : null,
  status,
  priority,
  Object.prototype.hasOwnProperty.call(input, "dueDate"),
  typeof dueDate === "string" ? dueDate : null,
]    );

    if (result.rowCount === 0) {
      return NextResponse.json(
        { error: "Active task not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      message: "Task updated successfully.",
      task: result.rows[0],
    });
  } catch (error) {
    console.error(
      "Opossum task editing error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to update task." },
      { status: 500 }
    );
  }
}
