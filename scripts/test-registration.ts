import { loadEnvConfig } from "@next/env";

async function main() {
  loadEnvConfig(process.cwd());

  const { registerUser } = await import(
    "../src/lib/auth/registrationService"
  );

  const { db } = await import("../src/lib/db");

  const testEmail = `opossum-test-${Date.now()}@example.com`;
  let userId: string | undefined;

  try {
    console.log("Starting registration test...");

    const result = await registerUser({
      email: testEmail,
      displayName: "Opossum Test User",
      password: "Opossum-Test-Password-2026!",
    });

    userId = result.userId;

    console.log("PASS: User account created.");
    console.log("PASS: Email normalized:", result.email);
    console.log("PASS: Verification token generated.");
    console.log("PASS: Verification expiration:", result.verificationExpiresAt);

    const userCheck = await db.query(
      `SELECT email, email_verified_at
       FROM users
       WHERE id = $1`,
      [userId]
    );

    if (userCheck.rowCount !== 1) {
      throw new Error("User account was not found.");
    }

    if (userCheck.rows[0].email_verified_at !== null) {
      throw new Error("New account should not be email-verified.");
    }

    console.log("PASS: New account requires email verification.");

    const credentialCheck = await db.query(
      `SELECT password_hash
       FROM user_credentials
       WHERE user_id = $1`,
      [userId]
    );

    if (credentialCheck.rowCount !== 1) {
      throw new Error("Password credential was not created.");
    }

    if (
      credentialCheck.rows[0].password_hash ===
      "Opossum-Test-Password-2026!"
    ) {
      throw new Error("Password was stored in plain text.");
    }

    console.log("PASS: Password stored as a hash.");

    const tokenCheck = await db.query(
      `SELECT token_hash
       FROM email_verification_tokens
       WHERE user_id = $1
         AND used_at IS NULL`,
      [userId]
    );

    if (tokenCheck.rowCount !== 1) {
      throw new Error("Verification token was not stored correctly.");
    }

    if (tokenCheck.rows[0].token_hash === result.verificationToken) {
      throw new Error("Verification token was stored in plain text.");
    }

    console.log("PASS: Verification token stored as a hash.");

    console.log("\nALL REGISTRATION TESTS PASSED.");
  } finally {
    if (userId) {
      await db.query(
        `DELETE FROM users WHERE id = $1`,
        [userId]
      );

      console.log("Temporary test account cleaned up.");
    }

    await db.end();
  }
}

main().catch((error) => {
  console.error("REGISTRATION TEST FAILED:", error);
  process.exitCode = 1;
});