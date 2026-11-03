import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function runTests() {
  const { db } = await import("../src/lib/db");

  const {
    createEmailVerificationToken,
    verifyEmailToken,
  } = await import("../src/lib/auth/emailVerification");

  const { hashSessionToken } = await import("../src/lib/auth/session");

  const testUserId = randomUUID();
  const testEmail = `verification-test-${testUserId}@example.invalid`;

  console.log("\nOPOSSUM EMAIL VERIFICATION TEST\n");

  try {
    await db.query(
      `INSERT INTO users (id, email, display_name, status)
       VALUES ($1, $2, $3, 'active')`,
      [testUserId, testEmail, "Temporary Verification Test"]
    );

    console.log("PASS: Temporary test account created.");

    const firstToken = await createEmailVerificationToken(testUserId);

    assert.ok(firstToken.token);
    assert.equal(firstToken.token.length, 43);
    assert.ok(firstToken.expiresAt instanceof Date);

    const storedToken = await db.query(
      `SELECT token_hash, expires_at, used_at
       FROM email_verification_tokens
       WHERE user_id = $1`,
      [testUserId]
    );

    assert.equal(storedToken.rowCount, 1);
    assert.equal(
      storedToken.rows[0].token_hash,
      hashSessionToken(firstToken.token)
    );

    console.log("PASS: Verification token securely stored as a hash.");

    const verified = await verifyEmailToken(firstToken.token);

    assert.equal(verified, true);

    const userResult = await db.query(
      `SELECT email_verified_at
       FROM users
       WHERE id = $1`,
      [testUserId]
    );

    assert.ok(userResult.rows[0].email_verified_at);

    console.log("PASS: Valid token verifies the email address.");

    const reusedToken = await verifyEmailToken(firstToken.token);

    assert.equal(reusedToken, false);

    console.log("PASS: Previously used token cannot be reused.");

    const expiredToken = await createEmailVerificationToken(testUserId);

await db.query(
  `UPDATE email_verification_tokens
   SET created_at = NOW() - INTERVAL '2 hours',
       expires_at = NOW() - INTERVAL '1 hour'
   WHERE token_hash = $1`,
  [hashSessionToken(expiredToken.token)]
);
    const expiredResult = await verifyEmailToken(expiredToken.token);

    assert.equal(expiredResult, false);

    console.log("PASS: Expired token is rejected.");

    console.log("\nALL EMAIL VERIFICATION TESTS PASSED\n");
  } finally {
    await db.query(
      `DELETE FROM users WHERE id = $1`,
      [testUserId]
    );

    console.log("Temporary test account cleaned up.");

    await db.end();
  }
}

runTests().catch((error) => {
  console.error("\nEMAIL VERIFICATION TEST FAILED:", error);
  process.exitCode = 1;
});