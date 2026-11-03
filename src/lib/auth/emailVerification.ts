import "server-only";

import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { db } from "@/lib/db";
import { hashSessionToken } from "./session";

export const EMAIL_VERIFICATION_DURATION_HOURS = 24;

function getVerificationExpiration(): Date {
  const expiration = new Date();

  expiration.setHours(
    expiration.getHours() + EMAIL_VERIFICATION_DURATION_HOURS
  );

  return expiration;
}

/**
 * Creates a verification token using an existing database transaction.
 * Only the SHA-256 hash is stored in PostgreSQL.
 */
export async function createEmailVerificationTokenWithClient(
  client: PoolClient,
  userId: string
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(token);
  const expiresAt = getVerificationExpiration();

  const userResult = await client.query(
    `SELECT id
     FROM users
     WHERE id = $1
     FOR UPDATE`,
    [userId]
  );

  if (userResult.rowCount !== 1) {
    throw new Error("User account not found.");
  }

  await client.query(
    `UPDATE email_verification_tokens
     SET used_at = NOW()
     WHERE user_id = $1
       AND used_at IS NULL`,
    [userId]
  );

  await client.query(
    `INSERT INTO email_verification_tokens (
       user_id,
       token_hash,
       expires_at
     )
     VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt]
  );

  return { token, expiresAt };
}

/**
 * Creates a new email verification token in its own transaction.
 */
export async function createEmailVerificationToken(
  userId: string
): Promise<{ token: string; expiresAt: Date }> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const result = await createEmailVerificationTokenWithClient(
      client,
      userId
    );

    await client.query("COMMIT");

    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Consumes a valid verification token and verifies its user's email.
 * A token can only be used once.
 */
export async function verifyEmailToken(
  token: string
): Promise<boolean> {
  if (!token || typeof token !== "string") {
    return false;
  }

  const tokenHash = hashSessionToken(token);
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const tokenResult = await client.query(
      `UPDATE email_verification_tokens
       SET used_at = NOW()
       WHERE token_hash = $1
         AND used_at IS NULL
         AND expires_at > NOW()
       RETURNING user_id`,
      [tokenHash]
    );

    if (tokenResult.rowCount !== 1) {
      await client.query("ROLLBACK");
      return false;
    }

    const userId = tokenResult.rows[0].user_id;

    await client.query(
      `UPDATE users
       SET email_verified_at = COALESCE(email_verified_at, NOW())
       WHERE id = $1`,
      [userId]
    );

    await client.query("COMMIT");

    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Removes expired or previously consumed verification tokens.
 */
export async function cleanEmailVerificationTokens(): Promise<number> {
  const result = await db.query(
    `DELETE FROM email_verification_tokens
     WHERE expires_at <= NOW()
        OR used_at IS NOT NULL`
  );

  return result.rowCount ?? 0;
}