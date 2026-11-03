import "server-only";

import { createHmac } from "node:crypto";
import { db } from "@/lib/db";
import type { PoolClient } from "pg";

export type LoginRateLimitScope = "account" | "network";

export const LOGIN_RATE_LIMIT_CONFIG = {
  maxFailedAttempts: 5,
  windowMinutes: 15,
  blockMinutes: 15,
} as const;

export function hashLoginIdentifier(
  scope: LoginRateLimitScope,
  identifier: string
): string {
  const secret = process.env.LOGIN_RATE_LIMIT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      "LOGIN_RATE_LIMIT_SECRET must be configured with at least 32 characters."
    );
  }

  const normalizedIdentifier =
    scope === "account"
      ? identifier.trim().toLowerCase()
      : identifier.trim();

  if (!normalizedIdentifier) {
    throw new Error("Login rate-limit identifier cannot be empty.");
  }

  return createHmac("sha256", secret)
    .update(`${scope}:${normalizedIdentifier}`)
    .digest("hex");
}

export async function recordFailedLogin(
  identifierHash: string,
  client: Pick<PoolClient, "query"> = db
): Promise<void> {
  const { maxFailedAttempts, windowMinutes, blockMinutes } =
    LOGIN_RATE_LIMIT_CONFIG;

 await client.query(
    `
    INSERT INTO login_rate_limits (
      identifier_hash,
      failed_attempts,
      window_started_at,
      blocked_until,
      updated_at
    )
    VALUES ($1, 1, NOW(), NULL, NOW())

    ON CONFLICT (identifier_hash)
    DO UPDATE SET

      failed_attempts = CASE
        WHEN login_rate_limits.blocked_until IS NOT NULL
          AND login_rate_limits.blocked_until <= NOW()
        THEN 1

        WHEN login_rate_limits.blocked_until > NOW()
        THEN login_rate_limits.failed_attempts

        WHEN login_rate_limits.window_started_at
          <= NOW() - ($2::integer * INTERVAL '1 minute')
        THEN 1

        ELSE login_rate_limits.failed_attempts + 1
      END,

      window_started_at = CASE
        WHEN login_rate_limits.blocked_until IS NOT NULL
          AND login_rate_limits.blocked_until <= NOW()
        THEN NOW()

        WHEN login_rate_limits.window_started_at
          <= NOW() - ($2::integer * INTERVAL '1 minute')
        THEN NOW()

        ELSE login_rate_limits.window_started_at
      END,

      blocked_until = CASE
        WHEN login_rate_limits.blocked_until > NOW()
        THEN login_rate_limits.blocked_until

        WHEN login_rate_limits.blocked_until IS NOT NULL
          AND login_rate_limits.blocked_until <= NOW()
        THEN NULL

        WHEN login_rate_limits.window_started_at
          <= NOW() - ($2::integer * INTERVAL '1 minute')
        THEN NULL

        WHEN login_rate_limits.failed_attempts + 1 >= $3
        THEN NOW() + ($4::integer * INTERVAL '1 minute')

        ELSE NULL
      END,

      updated_at = NOW()
    `,
    [
      identifierHash,
      windowMinutes,
      maxFailedAttempts,
      blockMinutes,
    ]
  );
}

export async function isLoginBlocked(
  identifierHash: string,
  client: Pick<PoolClient, "query"> = db
): Promise<boolean> {
  const result = await client.query<{
    blocked: boolean;
  }>(
    `
    SELECT
      COALESCE(blocked_until > NOW(), FALSE) AS blocked
    FROM login_rate_limits
    WHERE identifier_hash = $1
    LIMIT 1
    `,
    [identifierHash]
  );

  return result.rows[0]?.blocked ?? false;
}

export async function clearSuccessfulLogin(
  accountIdentifierHash: string,
  client: Pick<PoolClient, "query"> = db
): Promise<void> {
 await client.query(
    `
    DELETE FROM login_rate_limits
    WHERE identifier_hash = $1
      AND (
        blocked_until IS NULL
        OR blocked_until <= NOW()
      )
    `,
    [accountIdentifierHash]
  );
}
export async function withLoginRateLimitLock<T>(
  identifierHash: string,
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
const client = await db.connect();
let discardConnection = false;

try {
    await client.query("BEGIN");
    await client.query(
  "SET LOCAL lock_timeout = '3s'"
);

await client.query(
  "SET LOCAL statement_timeout = '10s'"
);

    await client.query(
      `
      SELECT pg_advisory_xact_lock(
        hashtextextended($1::text, 0)
      )
      `,
      [identifierHash]
    );

    const result = await operation(client);

    await client.query("COMMIT");

    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
} catch (rollbackError) {
  discardConnection = true;

  console.error(
    "Login transaction rollback failed:",
    rollbackError
  );
}

    throw error;
} finally {
  client.release(discardConnection);
}
}