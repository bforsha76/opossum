import { withTransaction } from "@/lib/database";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import {
  getWorkspaceAccess,
  hasWorkspaceRole,
} from "@/lib/authorization/selectedWorkspaceAccess";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
        { error: "Invalid reorder request." },
        { status: 400 }
      );
    }

    const input = body as Record<string, unknown>;
    const { workspaceId, projectId, taskId, direction } = input;

    if (
      typeof workspaceId !== "string" ||
      !uuidPattern.test(workspaceId) ||
      typeof projectId !== "string" ||
      !uuidPattern.test(projectId) ||
      typeof taskId !== "string" ||
      !uuidPattern.test(taskId) ||
      (direction !== -1 && direction !== 1)
    ) {
      return NextResponse.json(
        { error: "Invalid task reorder information." },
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
        { error: "Insufficient permissions to reorder tasks." },
        { status: 403 }
      );
    }

    const result = await withTransaction(async (client) => {
      // Lock the parent project to serialize task ordering changes.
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
        FOR UPDATE OF p
        `,
        [workspaceId, projectId]
      );

      if (projectResult.rowCount === 0) {
        return { error: "Project not found.", status: 404 };
      }

      // Retrieve active tasks in their current database order.
      const tasksResult = await client.query<{
        id: string;
        sort_order: number;
      }>(
        `
        SELECT
          t.record_id AS id,
          t.sort_order
        FROM tasks t
        INNER JOIN opossum_records r
          ON r.workspace_id = t.workspace_id
         AND r.id = t.record_id
        WHERE t.workspace_id = $1
          AND t.project_record_id = $2
          AND r.lifecycle_status = 'active'
        ORDER BY
          t.sort_order ASC,
          t.created_at ASC,
          t.record_id ASC
        FOR UPDATE OF t
        `,
        [workspaceId, projectId]
      );

      const tasks = tasksResult.rows;
      const currentIndex = tasks.findIndex(
        (task) => task.id === taskId
      );

      if (currentIndex === -1) {
        return { error: "Task not found.", status: 404 };
      }

      const targetIndex = currentIndex + direction;

      if (targetIndex < 0 || targetIndex >= tasks.length) {
        return { error: "Task cannot move further.", status: 400 };
      }

      // Swap the requested task with its neighbor.
      [tasks[currentIndex], tasks[targetIndex]] = [
        tasks[targetIndex],
        tasks[currentIndex],
      ];

      // Normalize all active task positions to 1, 2, 3, ...
      for (let index = 0; index < tasks.length; index++) {
        await client.query(
          `
          UPDATE tasks
          SET
            sort_order = $3,
            updated_at = NOW()
          WHERE workspace_id = $1
            AND record_id = $2
          `,
          [workspaceId, tasks[index].id, index + 1]
        );
      }

      return {
        success: true,
        tasks: tasks.map((task, index) => ({
          id: task.id,
          sort_order: index + 1,
        })),
      };
    });

    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status as number }
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("Task reorder error:", error);

    return NextResponse.json(
      { error: "Unable to reorder tasks." },
      { status: 500 }
    );
  }
}