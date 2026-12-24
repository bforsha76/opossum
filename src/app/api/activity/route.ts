import { NextResponse } from "next/server";
import { resolveCurrentWorkspace } from "@/lib/authorization/currentWorkspace";


import { getAuditHistory } from "@/lib/database/audit";




export async function GET(request: Request) {
  // Keep this endpoint development-only for now.
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { error: "Not found." },
      { status: 404 }
    );
  }

  try {
    const current = await resolveCurrentWorkspace();
    if (current.status !== "authorized") {
      return NextResponse.json({ error: "An active workspace is required." },
        { status: current.status === "unauthenticated" ? 401 : 403 });
    }
    const access = current.access;
    const expected = new URL(request.url).searchParams.get("workspaceId");
    if (expected && expected !== access.workspaceId) {
      return NextResponse.json({error:"Workspace changed. Reload before continuing."},{status:409});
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
    }, { headers: { "Cache-Control": "no-store" } });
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