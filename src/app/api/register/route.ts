import { NextRequest, NextResponse } from "next/server";
import { registerUser } from "@/lib/auth/registrationService";
import { sendVerificationEmail } from "@/lib/email/sendVerificationEmail";
import {
  hashRegistrationIdentifier,
  recordRegistrationAttempt,
  withRegistrationRateLimitLock,
} from "@/lib/auth/registrationRateLimit";

const SUCCESS_MESSAGE =
  "Registration request received. If eligible, a verification email will be sent.";

export async function POST(request: NextRequest) {
  // Reject cross-origin registration requests.
  const requestOrigin = request.headers.get("origin");
  const expectedOrigin = new URL(request.url).origin;

  if (requestOrigin !== expectedOrigin) {
    return NextResponse.json(
      {
        success: false,
        message: "Forbidden.",
      },
      {
        status: 403,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, message: "Invalid request format." },
      { status: 400 }
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("email" in body) ||
    !("displayName" in body) ||
    !("password" in body)
  ) {
    return NextResponse.json(
      {
        success: false,
        message: "Name, email, and password are required.",
      },
      { status: 400 }
    );
  }

  const { email, displayName, password } = body;

  if (
    typeof email !== "string" ||
    typeof displayName !== "string" ||
    typeof password !== "string"
  ) {
    return NextResponse.json(
      {
        success: false,
        message: "Invalid registration information.",
      },
      { status: 400 }
    );
  }

  try {
    // Record the attempt in its own committed transaction.
    // Registration failures must not reset the rate-limit counter.
    const identifierHash = hashRegistrationIdentifier(email);

    const allowed = await withRegistrationRateLimitLock(
      identifierHash,
      (client) => recordRegistrationAttempt(identifierHash, client)
    );

    if (!allowed) {
      return NextResponse.json(
        {
          success: false,
          message: "Too many registration attempts. Please try again later.",
        },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );
    }

    const registration = await registerUser({
      email,
      displayName,
      password,
    });

    // Registration has committed before email delivery begins.
    try {
      await sendVerificationEmail({
        email: registration.email,
        verificationToken: registration.verificationToken,
      });
    } catch (emailError) {
      // Do not log the verification token or expose provider details.
      console.error(
        "Registration email delivery failed:",
        emailError instanceof Error ? emailError.name : "Unknown error"
      );

      // The account remains unverified.
      // A resend-verification workflow will handle recovery.
    }

    return NextResponse.json(
      {
        success: true,
        message: SUCCESS_MESSAGE,
      },
      { status: 202 }
    );
  } catch (error) {
    if (error instanceof Error) {
      if (
        error.message ===
        "An account with this email address already exists."
      ) {
        // Avoid revealing whether an email address is registered.
        return NextResponse.json(
          {
            success: true,
            message: SUCCESS_MESSAGE,
          },
          { status: 202 }
        );
      }

      const validationErrors = [
        "A valid email address is required.",
        "Display name must be between 1 and 150 characters.",
        "Password must not exceed 1024 characters.",
        "Password must be at least 12 characters long.",
      ];

      if (validationErrors.includes(error.message)) {
        return NextResponse.json(
          {
            success: false,
            message: error.message,
          },
          { status: 400 }
        );
      }
    }

    console.error(
      "Registration failed:",
      error instanceof Error ? error.name : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        message: "Registration could not be completed.",
      },
      { status: 500 }
    );
  }
}