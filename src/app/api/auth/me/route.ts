import { NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";

const AUTH_RESPONSE_HEADERS = {
  "Cache-Control": "no-store",
};
export async function GET() {
  const token = await getSessionCookie();

  try {

    if (!token) {
      return NextResponse.json(
        { authenticated: false },
        { status: 401, headers: AUTH_RESPONSE_HEADERS }
      );
    }

    const session = await validateSession(token);

    if (!session) {
      return NextResponse.json(
        { authenticated: false },
        { status: 401 }
      );
    }

    return NextResponse.json({
      authenticated: true,
      user: {
        id: session.user.id,
        email: session.user.email,
    displayName: session.user.displayName,
      },
      expiresAt: session.expiresAt,
    }, {
      headers: AUTH_RESPONSE_HEADERS,
    });
  } catch (error) {
    console.error("Authentication check failed:", error);

    return NextResponse.json(
      { authenticated: false, error: "Authentication check failed." },
    { status: 500, headers: AUTH_RESPONSE_HEADERS }
    );
  }
}