import { withTransaction } from "@/lib/database";
import { hasWorkspaceRole } from "@/lib/authorization/selectedWorkspaceAccess";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/selectedWorkspaceAccess";

export async function GET(request: NextRequest) {
  try {
    // Verify the current user's session.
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

    // Require an explicitly selected workspace.
    const workspaceId = request.nextUrl.searchParams.get("workspaceId");

    if (!workspaceId) {
      return NextResponse.json(
        { error: "Workspace ID is required." },
        { status: 400 }
      );
    }

    // Verify that the user belongs to this active workspace.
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

    // Retrieve projects belonging only to this workspace.
    // The lifecycle is stored separately from project status.
    const result = await db.query(
      `
      SELECT
        p.record_id AS id,
        p.reference_number,
        p.name,
        p.description,
        p.status,
        p.priority,
        p.workflow_stage,
        p.start_date,
        p.target_completion_date,
       p.project_value::text AS project_value,
p.budget,
p.actual_cost,
        p.owner_user_id,
        p.created_at,
        p.updated_at,
        r.lifecycle_status
      FROM projects p
      INNER JOIN opossum_records r
        ON r.workspace_id = p.workspace_id
       AND r.id = p.record_id
      WHERE p.workspace_id = $1
        AND r.lifecycle_status = 'active'
      ORDER BY p.created_at DESC
      `,
      [workspaceId]
    );

    return NextResponse.json({
      workspaceId,
      count: result.rowCount,
      projects: result.rows,
    });
  } catch (error) {
    console.error(
      "Opossum Projects API error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to retrieve projects." },
      { status: 500 }
    );
  }
}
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
        { error: "Invalid project information." },
        { status: 400 }
      );
    }

    const input = body as Record<string, unknown>;

    const {
      workspaceId,
      name,
      description,
  status = "planning",
priority = "normal",
startDate = null,
targetCompletionDate = null,
projectValue = null,
    } = input;

    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (
      typeof workspaceId !== "string" ||
      !uuidPattern.test(workspaceId)
    ) {
      return NextResponse.json(
        { error: "A valid workspace ID is required." },
        { status: 400 }
      );
    }

    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.trim().length > 200
    ) {
      return NextResponse.json(
        { error: "Project name must contain 1-200 characters." },
        { status: 400 }
      );
    }

    if (
      description !== undefined &&
      description !== null &&
      typeof description !== "string"
    ) {
      return NextResponse.json(
        { error: "Invalid project description." },
        { status: 400 }
      );
    }

    // 3. Validate project status and priority.
    const allowedStatuses = [
      "planning",
      "active",
      "on_hold",
      "completed",
      "cancelled",
    ];

    const allowedPriorities = [
      "low",
      "normal",
      "high",
      "urgent",
    ];

    if (
      typeof status !== "string" ||
      !allowedStatuses.includes(status)
    ) {
      return NextResponse.json(
        { error: "Invalid project status." },
        { status: 400 }
      );
    }

    if (
      typeof priority !== "string" ||
      !allowedPriorities.includes(priority)
    ) {
      return NextResponse.json(
        { error: "Invalid project priority." },
        { status: 400 }
      );
    }

    // 4. Validate project dates.
    function isValidOptionalDate(
      value: unknown
    ): value is string | null {
      if (value === null) return true;

      if (
        typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        value.startsWith("0000-")
      ) {
        return false;
      }

      const parsed = new Date(`${value}T00:00:00Z`);

      return (
        Number.isFinite(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === value
      );
    }

    if (!isValidOptionalDate(startDate)) {
      return NextResponse.json(
        { error: "Invalid project start date." },
        { status: 400 }
      );
    }

    if (!isValidOptionalDate(targetCompletionDate)) {
      return NextResponse.json(
        { error: "Invalid target completion date." },
        { status: 400 }
      );
    }

    if (
      startDate !== null &&
      targetCompletionDate !== null &&
      targetCompletionDate < startDate
    ) {
      return NextResponse.json(
        {
          error:
            "Target completion date cannot precede the start date.",
        },
        { status: 400 }
      );
    }
// Validate the optional project financial value.
if (
  projectValue !== null &&
  (
    typeof projectValue !== "string" ||
    !/^\d{1,12}(\.\d{1,2})?$/.test(projectValue)
  )
) {
  return NextResponse.json(
    {
      error:
        "Project value must be a non-negative dollar amount with no more than two decimal places.",
    },
    { status: 400 }
  );
}
    // 5. Verify workspace membership and permissions.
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
        { error: "Insufficient permissions to create projects." },
        { status: 403 }
      );
    }

    // 6. Create both records inside one transaction.
    const project = await withTransaction(async (client) => {
      const centralRecord = await client.query<{
        id: string;
        lifecycle_status: string;
      }>(
        `
        INSERT INTO opossum_records (
          workspace_id,
          module_key,
          record_type,
          created_by
        )
        VALUES ($1, $2, $3, $4)
        RETURNING id, lifecycle_status
        `,
        [
          workspaceId,
          "projects",
          "project",
          session.user.id,
        ]
      );

      const record = centralRecord.rows[0];

      const result = await client.query(
        `
        INSERT INTO projects (
          record_id,
          workspace_id,
          reference_number,
          name,
          description,
          owner_user_id,
          status,
       priority,
start_date,
target_completion_date,
project_value
)
        VALUES (
          $1,
          $2,
          NULL,
          $3,
          $4,
          $5,
          $6,
       $7,
$8::date,
$9::date,
$10::numeric
)
        RETURNING
          record_id AS id,
          reference_number,
          name,
          description,
          status,
          priority,
          workflow_stage,
          start_date,
         target_completion_date,
project_value::text AS project_value,
budget,
actual_cost,
          owner_user_id,
          created_at,
          updated_at
        `,
        [
          record.id,
          workspaceId,
          name.trim(),
          typeof description === "string"
            ? description.trim() || null
            : null,
          session.user.id,
       status,
priority,
startDate,
targetCompletionDate,
projectValue,
]
      );

      return {
        ...result.rows[0],
        lifecycle_status: record.lifecycle_status,
      };
    });

    return NextResponse.json(
      {
        message: "Project created successfully.",
        project,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error(
      "Opossum project creation error:",
      error instanceof Error
        ? error.message
        : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to create project." },
      { status: 500 }
    );
  }
}
export async function PATCH(request: NextRequest) {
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

    // 2. Read the request body.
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
        { error: "Invalid project information." },
        { status: 400 }
      );
    }

    const input = body as Record<string, unknown>;

    // Stage-only changes do not modify project status or other editable fields.
    if (Object.prototype.hasOwnProperty.call(input, "workflowStage")) {
      const { workspaceId, projectId, workflowStage } = input;
const uuid = new RegExp(
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
  "i"
);
      const stages = ["planning", "design", "execution", "review", "completed"];
      if (typeof workspaceId !== "string" || !uuid.test(workspaceId) ||
          typeof projectId !== "string" || !uuid.test(projectId) ||
          typeof workflowStage !== "string" || !stages.includes(workflowStage)) {
        return NextResponse.json({ error: "Valid workspace, project, and workflow stage are required." }, { status: 400 });
      }
      const access = await getWorkspaceAccess(session.user.id, workspaceId);
      if (!access) return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
      const canEdit = await hasWorkspaceRole(session.user.id, workspaceId, ["owner", "admin"]);
      if (!canEdit) return NextResponse.json({ error: "Insufficient permissions to move projects." }, { status: 403 });
      const result = await db.query(`
        UPDATE projects AS p
        SET workflow_stage = $3, updated_at = NOW()
        FROM opossum_records AS r
        WHERE p.workspace_id = $1 AND p.record_id = $2
          AND r.workspace_id = p.workspace_id AND r.id = p.record_id
          AND r.lifecycle_status = 'active'
        RETURNING p.record_id AS id, p.workflow_stage, p.status, p.updated_at
      `, [workspaceId, projectId, workflowStage]);
      if (result.rowCount === 0) return NextResponse.json({ error: "Active project not found in this workspace." }, { status: 404 });
      return NextResponse.json({ message: "Workflow stage updated.", project: result.rows[0] });
    }

const {
  workspaceId,
  projectId,
  name,
  description,
  status,
  priority,
  targetCompletionDate,
  projectValue,
} = input;
  if (
  targetCompletionDate !== undefined &&
  targetCompletionDate !== null &&
  (
    typeof targetCompletionDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(targetCompletionDate)
  )
) {
  return NextResponse.json(
    { error: "Target completion date must use YYYY-MM-DD format." },
    { status: 400 }
  );
}

if (typeof targetCompletionDate === "string") {
  const parsedDate = new Date(`${targetCompletionDate}T00:00:00Z`);

  if (
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== targetCompletionDate
  ) {
    return NextResponse.json(
      { error: "Invalid target completion date." },
      { status: 400 }
    );
  }
}

    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

    // 3. Validate editable fields.
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.trim().length > 200
    ) {
      return NextResponse.json(
        { error: "Project name must contain 1-200 characters." },
        { status: 400 }
      );
    }

    if (
      description !== null &&
      description !== undefined &&
      typeof description !== "string"
    ) {
      return NextResponse.json(
        { error: "Invalid project description." },
        { status: 400 }
      );
    }

    const allowedStatuses = [
      "planning",
      "active",
      "on_hold",
      "completed",
      "cancelled",
    ];

    const allowedPriorities = [
      "low",
      "normal",
      "high",
      "urgent",
    ];

    if (
      typeof status !== "string" ||
      !allowedStatuses.includes(status)
    ) {
      return NextResponse.json(
        { error: "Invalid project status." },
        { status: 400 }
      );
    }

    if (
      typeof priority !== "string" ||
      !allowedPriorities.includes(priority)
    ) {
      return NextResponse.json(
        { error: "Invalid project priority." },
        { status: 400 }
      );
    }
// Validate the optional project financial value.
if (
  projectValue !== undefined &&
  projectValue !== null &&
  (
    typeof projectValue !== "string" ||
    !/^\d{1,12}(\.\d{1,2})?$/.test(projectValue)
  )
) {
  return NextResponse.json(
    {
      error:
        "Project value must be a non-negative dollar amount with no more than two decimal places.",
    },
    { status: 400 }
  );
}
    // 4. Verify workspace access and editing permissions.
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
        { error: "Insufficient permissions to edit projects." },
        { status: 403 }
      );
    }

    // 5. Update only an active project in the selected workspace.
    const result = await db.query(
      `
      UPDATE projects AS p
    SET
  name = $3,
  description = $4,
  status = $5,
  priority = $6,
  target_completion_date =
    CASE
      WHEN $7::boolean THEN $8::date
      ELSE p.target_completion_date
    END,
project_value =
    CASE
      WHEN $9::boolean THEN $10::numeric
      ELSE p.project_value
    END,
updated_at = NOW()
      FROM opossum_records AS r
      WHERE p.workspace_id = $1
        AND p.record_id = $2
        AND r.workspace_id = p.workspace_id
        AND r.id = p.record_id
        AND r.lifecycle_status = 'active'
      RETURNING
        p.record_id AS id,
        p.reference_number,
        p.name,
        p.description,
        p.status,
        p.priority,
        p.workflow_stage,
        p.owner_user_id,
        p.created_at,
        p.updated_at,
       p.target_completion_date,
p.project_value::text AS project_value,
r.lifecycle_status
      `,
   [
  workspaceId,
  projectId,
  name.trim(),
  typeof description === "string"
    ? description.trim()
    : null,
  status,
  priority,
Object.prototype.hasOwnProperty.call(input, "targetCompletionDate"),
targetCompletionDate ?? null,
Object.prototype.hasOwnProperty.call(input, "projectValue"),
projectValue ?? null,
]
    );

    if (result.rowCount === 0) {
      return NextResponse.json(
        { error: "Active project not found in this workspace." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      message: "Project updated successfully.",
      project: result.rows[0],
    });
  } catch (error) {
    console.error(
      "Opossum project update error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to update project." },
      { status: 500 }
    );
  }
}