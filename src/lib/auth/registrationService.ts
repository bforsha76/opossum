import "server-only";

import { db } from "@/lib/db";
import { hashPassword } from "./password";
import { createEmailVerificationTokenWithClient } from "./emailVerification";

export interface RegisterUserInput {
  email: string;
  displayName: string;
  password: string;
}

export interface RegisterUserResult {
  userId: string;
  email: string;
  displayName: string;
  verificationToken: string;
  verificationExpiresAt: Date;
}

export async function registerUser(
  input: RegisterUserInput
): Promise<RegisterUserResult> {
  const email = input.email.trim().toLowerCase();
  const displayName = input.displayName.trim();
  const password = input.password;

  if (
    !email ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new Error("A valid email address is required.");
  }

  if (!displayName || displayName.length > 150) {
    throw new Error("Display name must be between 1 and 150 characters.");
  }

  if (typeof password !== "string" || password.length > 1024) {
    throw new Error("Password must not exceed 1024 characters.");
  }

  const passwordHash = await hashPassword(password);
  const client = await db.connect();

  let registrationResult: RegisterUserResult | undefined;

  try {
    await client.query("BEGIN");

    const userResult = await client.query(
      `INSERT INTO users (email, display_name, status)
       VALUES ($1, $2, 'active')
       RETURNING id, email, display_name`,
      [email, displayName]
    );

    const user = userResult.rows[0];

    await client.query(
      `INSERT INTO user_credentials (user_id, password_hash)
       VALUES ($1, $2)`,
      [user.id, passwordHash]
    );

    const verification = await createEmailVerificationTokenWithClient(
      client,
      user.id
    );

    registrationResult = {
      userId: user.id,
      email: user.email,
      displayName: user.display_name,
      verificationToken: verification.token,
      verificationExpiresAt: verification.expiresAt,
    };

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      throw new Error("An account with this email address already exists.");
    }

    throw error;
  } finally {
    client.release();
  }

  if (!registrationResult) {
    throw new Error("Account registration failed.");
  }

  return registrationResult;
}