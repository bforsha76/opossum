import { NextRequest, NextResponse } from "next/server";
import { verifyEmailToken } from "@/lib/auth/emailVerification";
import { hasConfiguredRequestOrigin } from "@/lib/localRequestOrigin";

const RESPONSE_HEADERS = {
  "Cache-Control": "no-store",
};

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");

  if (!hasConfiguredRequestOrigin(origin)) {
    return NextResponse.json(
      {
        success: false,
        message: "Forbidden request origin.",
      },
      {
        status: 403,
        headers: RESPONSE_HEADERS,
      }
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        success: false,
        message: "Invalid request format.",
      },
      {
        status: 400,
        headers: RESPONSE_HEADERS,
      }
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("token" in body) ||
    typeof body.token !== "string" ||
    !body.token ||
    body.token.length > 256
  ) {
    return NextResponse.json(
      {
        success: false,
        message: "A valid verification token is required.",
      },
      {
        status: 400,
        headers: RESPONSE_HEADERS,
      }
    );
  }

  try {
    const verified = await verifyEmailToken(body.token);

    if (!verified) {
      return NextResponse.json(
        {
          success: false,
          message:
            "This verification link is invalid, expired, or has already been used.",
        },
        {
          status: 400,
          headers: RESPONSE_HEADERS,
        }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Your email address has been successfully verified.",
      },
      {
        status: 200,
        headers: RESPONSE_HEADERS,
      }
    );
  } catch (error) {
    console.error(
      "Email verification failed:",
      error instanceof Error ? error.name : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        message: "Unable to verify your email address. Please try again.",
      },
      {
        status: 500,
        headers: RESPONSE_HEADERS,
      }
    );
  }
}