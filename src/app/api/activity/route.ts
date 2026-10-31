import { NextResponse } from "next/server";
import { getAuditHistory } from "@/lib/database/audit";

const WORKSPACE_ID = "5f1aa8d6-b11a-48f9-a540-608f74e65a49";

export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { error: "Not found." },
      { status: 404 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);

    const requestedLimit = Number(searchParams.get("limit") ?? 50);

    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100)
      : 50;

    const history = await getAuditHistory(WORKSPACE_ID, {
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
    console.error("Opossum activity API error:", error);

    return NextResponse.json(
      { error: "Unable to retrieve activity history." },
      { status: 500 }
    );
  }
}