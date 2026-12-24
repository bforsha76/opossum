import { NextRequest, NextResponse } from "next/server";
import { verifyPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/sessionService";
import { setSessionCookie } from "@/lib/auth/sessionCookies";
import {
  hashLoginIdentifier,
  isLoginBlocked,
  recordFailedLogin,
  clearSuccessfulLogin,
  withLoginRateLimitLock,
} from "@/lib/auth/loginRateLimit";
import {
  getConfiguredAppOrigin,
  hasConfiguredRequestOrigin,
} from "@/lib/localRequestOrigin";

function authResponse(
  body: Record<string, unknown>,
  status: number
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");

  const configuredOrigin = getConfiguredAppOrigin();
  if (!configuredOrigin) {
    return authResponse(
      { error: "Application URL is not configured." },
      500
    );
  }
  if (!hasConfiguredRequestOrigin(origin)) {
       return authResponse(
      { error: "Forbidden request origin." },
      403
    );
  }

  try {
    const body: unknown = await request.json();

    if (
      !body ||
      typeof body !== "object" ||
      !("email" in body) ||
      !("password" in body) ||
      typeof body.email !== "string" ||
      typeof body.password !== "string"
    ) {
      return authResponse(
        { error: "Invalid email or password." },
        400
      );
    }

    const email = body.email.trim().toLowerCase();
    const password = body.password;

    if (
      email.length === 0 ||
      email.length > 254 ||
      password.length === 0 ||
      password.length > 1024
    ) {
          return authResponse(
        { error: "Invalid email or password." },
        400
      );
    }
const accountIdentifierHash = hashLoginIdentifier(
  "account",
  email
);
const authentication = await withLoginRateLimitLock(
  accountIdentifierHash,
  async (client) => {
    const blocked = await isLoginBlocked(
      accountIdentifierHash,
      client
    );

    if (blocked) {
      return {
        authenticated: false as const,
        user: null,
      };
    }

const result = await client.query(
  `SELECT
     u.id,
     u.email,
     c.password_hash
   FROM users u
   JOIN user_credentials c ON c.user_id = u.id
   WHERE LOWER(u.email) = $1
   AND u.email_verified_at IS NOT NULL
     AND u.status = 'active'
   LIMIT 1`,
  [email]
);

if (result.rowCount !== 1) {
  await recordFailedLogin(accountIdentifierHash, client);

  return {
    authenticated: false as const,
    user: null,
  };
}
const user = result.rows[0];

const passwordIsValid = await verifyPassword(
  password,
  user.password_hash
);

if (!passwordIsValid) {
  await recordFailedLogin(accountIdentifierHash, client);

  return {
    authenticated: false as const,
    user: null,
  };
}

await clearSuccessfulLogin(accountIdentifierHash, client);

return {
  authenticated: true as const,
  user: {
    id: user.id as string,
    email: user.email as string,
  },
};
  }
);
if (!authentication.authenticated || !authentication.user) {
  return authResponse(
    { error: "Invalid email or password." },
    401
  );
}

const user = authentication.user;

const session = await createSession(user.id);

await setSessionCookie(session.token);

    return authResponse(
      {
        success: true,
        user: {
          id: user.id,
          email: user.email,
        },
      },
      200
    );
  } catch (error) {
    console.error(
      "Opossum login error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to complete login." },
      { status: 500 }
    );
  }
}