import { randomBytes } from "node:crypto";
import { db } from "../src/lib/db";
import {
  recordRegistrationAttempt,
  withRegistrationRateLimitLock,
} from "../src/lib/auth/registrationRateLimit";

async function main() {
  const identifierHash =
    "registration-test-" + randomBytes(16).toString("hex");

  try {
    for (let attempt = 1; attempt <= 6; attempt++) {
      const allowed = await withRegistrationRateLimitLock(
        identifierHash,
        (client) => recordRegistrationAttempt(identifierHash, client)
      );

      console.log(
        `Attempt ${attempt}: ${allowed ? "ALLOWED" : "BLOCKED"}`
      );
    }

    const result = await db.query(
      `SELECT attempt_count, blocked_until
       FROM registration_rate_limits
       WHERE identifier_hash = $1`,
      [identifierHash]
    );

    console.log("DATABASE RESULT:", result.rows[0]);
        // Simulate an expired restriction for this temporary test identifier.
    await db.query(
      `UPDATE registration_rate_limits
       SET blocked_until = clock_timestamp() - INTERVAL '1 minute',
           window_started_at = clock_timestamp() - INTERVAL '16 minutes'
       WHERE identifier_hash = $1`,
      [identifierHash]
    );

    const allowedAfterExpiry = await withRegistrationRateLimitLock(
      identifierHash,
      (client) => recordRegistrationAttempt(identifierHash, client)
    );

    console.log(
      "Attempt after expiration:",
      allowedAfterExpiry ? "ALLOWED" : "BLOCKED"
    );
  } finally {
    await db.query(
      "DELETE FROM registration_rate_limits WHERE identifier_hash = $1",
      [identifierHash]
    );

    console.log("Temporary test record removed.");
    await db.end();
  }
}

main().catch((error) => {
  console.error("TEST ERROR:", error.message);
  process.exitCode = 1;
});