import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import {
  generateSessionToken,
  hashSessionToken,
  getSessionExpiration,
} from "./session";

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  status: string;
}

export interface AuthenticatedSession {
  id: string;
  userId: string;
  expiresAt: Date;
  user: AuthenticatedUser;
}

/**
 * Creates a new session for an active user.
 * Returns the raw token once so it can be placed in an HTTP-only cookie.
 */
export async function createSession(
  userId: string
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = getSessionExpiration();

  const sessionId = randomUUID();

  const result = await db.query(
    `INSERT INTO user_sessions (
       id,
       user_id,
       token_hash,
       expires_at
     )
     SELECT $1, id, $2, $3
     FROM users
     WHERE id = $4
       AND status = 'active'
     RETURNING id, expires_at`,
    [sessionId, tokenHash, expiresAt, userId]
  );

  if (result.rowCount !== 1) {
    throw new Error("Unable to create session for this user.");
  }

  return {
    token,
    sessionId,
    expiresAt,
  };
}

/**
 * Validates a session token and retrieves its active user.
 */
export async function validateSession(
  token: string
): Promise<AuthenticatedSession | null> {
  if (!token || typeof token !== "string") {
    return null;
  }

  const tokenHash = hashSessionToken(token);

  const result = await db.query(
    `SELECT
       s.id AS session_id,
       s.user_id,
       s.expires_at,
       u.id,
       u.email,
       u.display_name,
       u.status
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > NOW()
       AND u.status = 'active'
     LIMIT 1`,
    [tokenHash]
  );

  if (result.rowCount !== 1) {
    return null;
  }

  const row = result.rows[0];

  return {
    id: row.session_id,
    userId: row.user_id,
    expiresAt: row.expires_at,
    user: {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      status: row.status,
    },
  };
}

/**
 * Revokes one session.
 */
export async function revokeSession(token: string): Promise<boolean> {
  if (!token || typeof token !== "string") {
    return false;
  }

  const tokenHash = hashSessionToken(token);

  const result = await db.query(
    `UPDATE user_sessions
     SET revoked_at = NOW()
     WHERE token_hash = $1
       AND revoked_at IS NULL`,
    [tokenHash]
  );

  return result.rowCount === 1;
}

/**
 * Revokes all active sessions belonging to a user.
 */
export async function revokeAllUserSessions(
  userId: string
): Promise<number> {
  const result = await db.query(
    `UPDATE user_sessions
     SET revoked_at = NOW()
     WHERE user_id = $1
       AND revoked_at IS NULL`,
    [userId]
  );

  return result.rowCount ?? 0;
}

/**
 * Removes expired or previously revoked sessions.
 */
export async function cleanExpiredSessions(): Promise<number> {
  const result = await db.query(
    `DELETE FROM user_sessions
     WHERE expires_at <= NOW()
        OR revoked_at IS NOT NULL`
  );

  return result.rowCount ?? 0;
}