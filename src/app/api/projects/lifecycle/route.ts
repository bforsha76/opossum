import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/workspaceAccess";
import { archiveRecord, restoreRecord } from "@/lib/database/records";
import { permanentlyDeleteProject } from "@/lib/database/projectLifecycle";

// OPOSSUM CORE - Project lifecycle API.
// Business status and workflow stage are independent of record lifecycle.
// Permanent deletion uses DELETE and the owner-only transactional service.
export const runtime = "nodejs";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type LifecycleAction = "archive" | "restore";
type AuthorizationResult =
  | { ok: true; userId: string; canPermanentlyDelete: boolean }
  | { ok: false; response: NextResponse };

function json(body: object, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

async function authorize(workspaceId: string): Promise<AuthorizationResult> {
  const token = await getSessionCookie();
  const session = token ? await validateSession(token) : null;

  if (!session) {
    return { ok: false, response: json({ error: "Authentication required." }, 401) };
  }

  const userId = session.user.id;
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (!access) {
    return { ok: false, response: json({ error: "Workspace access denied." }, 403) };
  }

  const permitted = access.role === "owner" || access.role === "admin";
  if (!permitted) {
    return {
      ok: false,
      response: json({ error: "Only workspace owners and administrators may manage archived projects." }, 403),
    };
  }

  return { ok: true, userId, canPermanentlyDelete: access.role === "owner" };
}

// Cookie-authenticated writes must originate from the configured application.
// Non-browser clients must supply the same Origin header explicitly.
function validateMutationOrigin(request: NextRequest): NextResponse | null {
  const configuredUrl = process.env.APP_URL;
  let expectedOrigin: string;

  try {
    if (!configuredUrl) throw new Error("APP_URL is missing.");
    const url = new URL(configuredUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("APP_URL has an invalid protocol.");
    }
    expectedOrigin = url.origin;
  } catch {
    console.error("Project lifecycle API: APP_URL is not configured correctly.");
    return json({ error: "Project lifecycle service is not configured." }, 500);
  }

  if (request.headers.get("origin") !== expectedOrigin) {
    return json({ error: "Request origin is not permitted." }, 403);
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return json({ error: "Content-Type must be application/json." }, 415);
  }

  return null;
}

/** GET /api/projects/lifecycle?workspaceId=<uuid>
 * Returns archived projects only; active and deleted records are excluded.
 */
export async function GET(request: NextRequest) {
  try {
    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    if (!isUuid(workspaceId)) {
      return json({ error: "A valid workspace ID is required." }, 400);
    }

    const authorization = await authorize(workspaceId);
    if (!authorization.ok) return authorization.response;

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
          p.start_date::text AS start_date,
          p.target_completion_date::text AS target_completion_date,
          p.project_value::text AS project_value,
          p.budget::text AS budget,
          p.actual_cost::text AS actual_cost,
          p.owner_user_id,
          p.created_at,
          p.updated_at,
          r.lifecycle_status,
          r.archived_at,
          r.updated_at AS lifecycle_updated_at
        FROM projects AS p
        INNER JOIN opossum_records AS r
          ON r.workspace_id = p.workspace_id AND r.id = p.record_id
        WHERE p.workspace_id = $1
          AND r.module_key = 'projects'
          AND r.record_type = 'project'
          AND r.lifecycle_status = 'archived'
        ORDER BY r.archived_at DESC NULLS LAST, p.record_id
      `,
      [workspaceId]
    );

    return json({
      workspaceId,
      count: result.rows.length,
      projects: result.rows,
      permissions: { canPermanentlyDelete: authorization.canPermanentlyDelete },
    });
  } catch (error) {
    console.error("Project lifecycle list error:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Unable to retrieve archived projects." }, 500);
  }
}

/** PATCH /api/projects/lifecycle
 * Body: { workspaceId, projectId, action: "archive" | "restore" }
 */
export async function PATCH(request: NextRequest) {
  try {
    const originError = validateMutationOrigin(request);
    if (originError) return originError;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON request." }, 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "Invalid lifecycle request." }, 400);
    }

    const input = body as Record<string, unknown>;
    const { workspaceId, projectId, action } = input;
    if (!isUuid(workspaceId) || !isUuid(projectId)) {
      return json({ error: "Valid workspace and project IDs are required." }, 400);
    }
    if (action !== "archive" && action !== "restore") {
      return json({ error: "Only archive and restore actions are supported." }, 400);
    }
    if (Object.keys(input).some((key) => !["workspaceId", "projectId", "action"].includes(key))) {
      return json({ error: "Unexpected lifecycle request fields." }, 400);
    }

    const authorization = await authorize(workspaceId);
    if (!authorization.ok) return authorization.response;

    const operation: LifecycleAction = action;
    const expectedStatus = operation === "archive" ? "active" : "archived";

    // Verify that the UUID identifies an actual project in this workspace,
    // not a task, milestone, knowledge record, or record in another tenant.
    const result = await db.query<{
      id: string;
      reference_number: string;
      lifecycle_status: string;
    }>(
      `
        SELECT p.record_id AS id, p.reference_number, r.lifecycle_status
        FROM projects AS p
        INNER JOIN opossum_records AS r
          ON r.workspace_id = p.workspace_id AND r.id = p.record_id
        WHERE p.workspace_id = $1 AND p.record_id = $2
          AND r.module_key = 'projects'
          AND r.record_type = 'project'
          AND r.lifecycle_status IN ('active', 'archived')
      `,
      [workspaceId, projectId]
    );

    const project = result.rows[0];
    if (!project) {
      return json({ error: "Project not found in this workspace." }, 404);
    }
    if (project.lifecycle_status !== expectedStatus) {
      return json({ error: `Project must be ${expectedStatus} before it can be ${operation === "archive" ? "archived" : "restored"}.` }, 409);
    }

    // Reuse the central service: it locks the record, rechecks its required
    // lifecycle status, updates it, and writes the audit log in one transaction.
    // Migration 013's shared locks serialize project-owned writes with this lock.
    const record = operation === "archive"
      ? await archiveRecord(workspaceId, projectId, authorization.userId)
      : await restoreRecord(workspaceId, projectId, authorization.userId);

    // Another lifecycle request may have completed since the initial lookup.
    if (!record) {
      return json({ error: "Project lifecycle changed. Refresh and try again." }, 409);
    }

    // Return a lifecycle summary, not a replacement for a full project object.
    // Clients should reload the active/archived lists after a successful change.
    return json({
      message: operation === "archive" ? "Project archived successfully." : "Project restored successfully.",
      project: {
        id: record.id,
        reference_number: project.reference_number,
        lifecycle_status: record.lifecycle_status,
        archived_at: record.archived_at,
        lifecycle_updated_at: record.updated_at,
      },
    });
  } catch (error) {
    console.error("Project lifecycle update error:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Unable to change project lifecycle." }, 500);
  }
}

/** DELETE /api/projects/lifecycle
 * Body: { workspaceId, projectId, confirmationReference }
 * Actor and session identity are derived exclusively from the session cookie.
 */
export async function DELETE(request: NextRequest) {
  try {
    const originError = validateMutationOrigin(request);
    if (originError) return originError;

    const token = await getSessionCookie();
    const session = token ? await validateSession(token) : null;
    if (!session) {
      return json({ error: "Authentication required." }, 401);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON request." }, 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "Invalid deletion request." }, 400);
    }

    const input = body as Record<string, unknown>;
    const { workspaceId, projectId, confirmationReference } = input;
    if (!isUuid(workspaceId) || !isUuid(projectId)) {
      return json({ error: "Valid workspace and project IDs are required." }, 400);
    }
    if (
      typeof confirmationReference !== "string" ||
      confirmationReference.length === 0 ||
      confirmationReference.length > 256 ||
      confirmationReference.includes("\u0000")
    ) {
      return json({ error: "Enter the exact project reference number." }, 400);
    }
    if (Object.keys(input).some((key) =>
      !["workspaceId", "projectId", "confirmationReference"].includes(key)
    )) {
      return json({ error: "Unexpected deletion request fields." }, 400);
    }

    // Migration 014 checks owner membership and active user/workspace under
    // row locks. The service also locks and rechecks the authenticated session.
    // Do not use the owner/admin archive authorization helper for deletion.
    const result = await permanentlyDeleteProject({
      workspaceId,
      projectId,
      actorUserId: session.userId,
      sessionId: session.id,
      confirmationReference,
    });

    switch (result.status) {
      case "deleted":
        return json({
          message: "Project permanently deleted.",
          projectId: result.projectId,
          referenceNumber: result.referenceNumber,
        });
      case "unauthenticated":
        return json({ error: "Authentication required." }, 401);
      case "forbidden":
        return json({ error: "Only active workspace owners may permanently delete projects." }, 403);
      case "not_found":
        return json({ error: "Project not found in this workspace." }, 404);
      case "not_archived":
        return json({ error: "Project must be archived before permanent deletion.", code: result.status }, 409);
      case "confirmation_mismatch":
        return json({ error: "Project reference does not match exactly.", code: result.status }, 400);
      case "dependencies_exist":
        return json({
          error: "Protected dependencies prevent permanent deletion.",
          code: result.status,
          blockers: result.blockers,
        }, 409);
    }
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error
      ? error.code
      : undefined;
    if (code === "40P01" || code === "40001" || code === "55P03") {
      return json({ error: "A concurrent operation prevented deletion. Refresh before retrying." }, 409);
    }
    if (code === "23503") {
      return json({ error: "A protected dependency prevents permanent deletion. Refresh and review dependencies." }, 409);
    }
    // Avoid logging request data, session tokens or SQL parameter values.
    console.error("Project permanent deletion error:", typeof code === "string" ? code : "unexpected error");
    return json({ error: "Unable to complete permanent deletion. Refresh to verify project state." }, 500);
  }
}
