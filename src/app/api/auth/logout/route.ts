import { NextResponse } from "next/server";
import { revokeSession } from "@/lib/auth/sessionService";
import {
  getSessionCookie,
  clearSessionCookie,
} from "@/lib/auth/sessionCookies";


export async function POST(request: Request) {
  const origin = request.headers.get("origin");

  if (!origin || origin !== new URL(request.url).origin) {
    return NextResponse.json(
      { error: "Forbidden request origin." },
      { status: 403 }
    );
  }
  try {
    const token = await getSessionCookie();

    if (token) {
      await revokeSession(token);
    }

    await clearSessionCookie();

    return NextResponse.json(
      { success: true, message: "Successfully logged out." },
      { status: 200 }
    );
  } catch (error) {
    console.error(
      "Opossum logout error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to complete logout." },
      { status: 500 }
    );
  }
}