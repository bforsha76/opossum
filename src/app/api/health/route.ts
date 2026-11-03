import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET() {
  try {
    // Verify that PostgreSQL is responding.
    await db.query("SELECT 1");

    // Return a minimal public health response.
    return NextResponse.json(
      {
        status: "ok",
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch {
    // Avoid exposing infrastructure details.
    return NextResponse.json(
      {
        status: "unavailable",
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }
}