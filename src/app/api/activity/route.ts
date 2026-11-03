import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getAuditHistory } from "@/lib/database/audit";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/workspaceAccess";

export async function GET(request: Request) {
  // Keep this endpoint development-only for now.
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { error: "Not found." },
      { status: 404 }
    );
  }

  try {
    // 1. Authenticate the requester.
    const sessionToken = await getSessionCookie();

    if (!sessionToken) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const session = await validateSession(sessionToken);

    if (!session) {
      return NextResponse.json(
        { error: "Invalid or expired session." },
        { status: 401 }
      );
    }

    // 2. Find the user's first active workspace.
    const memberships = await db.query<{
      workspace_id: string;
    }>(
      `
      SELECT wm.workspace_id
      FROM workspace_members wm
      INNER JOIN workspaces w
        ON w.id = wm.workspace_id
      INNER JOIN users u
        ON u.id = wm.user_id
      WHERE wm.user_id = $1
        AND wm.status = 'active'
        AND w.status = 'active'
        AND u.status = 'active'
      ORDER BY wm.created_at ASC
      LIMIT 1
      `,
      [session.user.id]
    );

    const workspaceId = memberships.rows[0]?.workspace_id;

    if (!workspaceId) {
      return NextResponse.json(
        { error: "Workspace access denied." },
        { status: 403 }
      );
    }

    // 3. Verify authorization.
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

    // 4. Validate request parameters.
    const { searchParams } = new URL(request.url);

    const requestedLimit = Number(
      searchParams.get("limit") ?? 50
    );

    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100)
      : 50;

    // 5. Retrieve activity for the authorized workspace only.
    const history = await getAuditHistory(access.workspaceId, {
      limit,
      moduleKey: searchParams.get("module") || undefined,
      action: searchParams.get("action") || undefined,
    });

    return NextResponse.json({
      success: true,
      count: history.length,
      entries: history,
    });
  } catch (error) {
    console.error(
      "Opossum activity API error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to retrieve activity history." },
      { status: 500 }
    );
  }
}