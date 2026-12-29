import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { getWorkspaceAccess } from "@/lib/authorization/selectedWorkspaceAccess";
import { searchIndustryFoundation } from "@/lib/ai/industryFoundation";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    const token = await getSessionCookie();
    if (!token) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const session = await validateSession(token);
    if (!session) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    if (!workspaceId || !uuidPattern.test(workspaceId)) {
      return NextResponse.json({ error: "A valid workspace ID is required." }, { status: 400 });
    }

    const access = await getWorkspaceAccess(session.user.id, workspaceId);
    if (!access) {
      return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
    }

    const query = (request.nextUrl.searchParams.get("q") ?? "").trim();
    if (query.length > 500) {
      return NextResponse.json({ error: "Search text must be 500 characters or fewer." }, { status: 400 });
    }

    const category = request.nextUrl.searchParams.get("category") ?? undefined;
    const entries = searchIndustryFoundation(query, { category, limit: 8 });

    return NextResponse.json({
      workspaceId,
      source: "opsm_industry_foundation",
      mode: "read_only",
      contentStatus: "initial_foundation_requires_domain_review",
      query,
      count: entries.length,
      entries,
    });
  } catch (error) {
    console.error(
      "OPSM industry knowledge API error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { error: "Unable to retrieve industry knowledge." },
      { status: 500 }
    );
  }
}
