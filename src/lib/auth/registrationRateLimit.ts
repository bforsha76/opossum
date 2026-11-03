import "server-only";

import { createHmac } from "node:crypto";
import type { PoolClient } from "pg";
import { db } from "@/lib/db";

export const REGISTRATION_RATE_LIMIT_CONFIG = {
  maxAttempts: 5,
  windowMinutes: 15,
  blockMinutes: 15,
} as const;

export function hashRegistrationIdentifier(
  email: string
): string {
  const secret = process.env.LOGIN_RATE_LIMIT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      "LOGIN_RATE_LIMIT_SECRET must be configured with at least 32 characters."
    );
  }

  const normalizedEmail = email.trim().toLowerCase();

  if (!normalizedEmail) {
    throw new Error("Registration identifier cannot be empty.");
  }

  return createHmac("sha256", secret)
    .update(`registration:account:${normalizedEmail}`)
    .digest("hex");
}

export async function recordRegistrationAttempt(
  identifierHash: string,
  client: Pick<PoolClient, "query"> = db
): Promise<boolean> {
  const { maxAttempts, windowMinutes, blockMinutes } =
    REGISTRATION_RATE_LIMIT_CONFIG;
// Use the database clock to evaluate rate-limit windows.
  const result = await client.query<{ allowed: boolean }>(
    `
    INSERT INTO registration_rate_limits (
      identifier_hash,
      attempt_count,
      window_started_at,
      blocked_until,
      updated_at
    )
   VALUES ($1, 1, clock_timestamp(), NULL, clock_timestamp())

    ON CONFLICT (identifier_hash)
    DO UPDATE SET
      attempt_count = CASE
        WHEN registration_rate_limits.blocked_until > clock_timestamp()
          THEN registration_rate_limits.attempt_count

        WHEN registration_rate_limits.window_started_at
          <= clock_timestamp() - ($2::integer * INTERVAL '1 minute')
          THEN 1

        WHEN registration_rate_limits.blocked_until IS NOT NULL
          AND registration_rate_limits.blocked_until <= clock_timestamp()
          THEN 1

        ELSE registration_rate_limits.attempt_count + 1
      END,

      window_started_at = CASE
        WHEN registration_rate_limits.window_started_at
          <= clock_timestamp() - ($2::integer * INTERVAL '1 minute')
          THEN clock_timestamp()

        WHEN registration_rate_limits.blocked_until IS NOT NULL
          AND registration_rate_limits.blocked_until <= clock_timestamp()
          THEN clock_timestamp()

        ELSE registration_rate_limits.window_started_at
      END,

      blocked_until = CASE
        WHEN registration_rate_limits.blocked_until > clock_timestamp()
          THEN registration_rate_limits.blocked_until

        WHEN registration_rate_limits.window_started_at
          <= clock_timestamp() - ($2::integer * INTERVAL '1 minute')
          THEN NULL

        WHEN registration_rate_limits.blocked_until IS NOT NULL
          AND registration_rate_limits.blocked_until <= clock_timestamp()
          THEN NULL

        WHEN registration_rate_limits.attempt_count + 1 >= $3
          THEN clock_timestamp() + ($4::integer * INTERVAL '1 minute')

        ELSE NULL
      END,

      updated_at = clock_timestamp()

    RETURNING (
      blocked_until IS NULL
      OR blocked_until <= clock_timestamp()
    ) AS allowed
    `,
    [
      identifierHash,
      windowMinutes,
      maxAttempts,
      blockMinutes,
    ]
  );

  return result.rows[0]?.allowed ?? false;
}

export async function withRegistrationRateLimitLock<T>(
  identifierHash: string,
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await db.connect();
  let discardConnection = false;

  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '3s'");
    await client.query("SET LOCAL statement_timeout = '10s'");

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
        "Registration transaction rollback failed:",
        rollbackError
      );
    }

    throw error;
  } finally {
    client.release(discardConnection);
  }
}