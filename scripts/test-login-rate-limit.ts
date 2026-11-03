import { createHmac } from "node:crypto";
import { db } from "../src/lib/db";
import { recordFailedLogin } from "../src/lib/auth/loginRateLimit";

const secret = process.env.LOGIN_RATE_LIMIT_SECRET;

if (!secret || secret.length < 32) {
  throw new Error("LOGIN_RATE_LIMIT_SECRET is missing or invalid.");
}

const testIdentifier = "opossum-function-test@example.invalid";

const identifierHash = createHmac("sha256", secret)
  .update(`account:${testIdentifier}`)
  .digest("hex");

async function main() {
  console.log("Opossum CORE Application Rate-Limit Test");

  try {
    // Remove any previous record for this fictional test identifier.
    await db.query(
      `DELETE FROM login_rate_limits WHERE identifier_hash = $1`,
      [identifierHash]
    );

    // Execute the actual application function.
  for (let attempt = 1; attempt <= 5; attempt++) {
  await recordFailedLogin(identifierHash);

  console.log(`Recorded failed login attempt ${attempt}`);
}

    // Read the result from PostgreSQL.
    const result = await db.query<{
      failed_attempts: number;
      blocked_until: Date | null;
    }>(
      `
      SELECT failed_attempts, blocked_until
      FROM login_rate_limits
      WHERE identifier_hash = $1
      `,
      [identifierHash]
    );

    console.log("Failed attempts:", result.rows[0]?.failed_attempts);
    console.log("Blocked until:", result.rows[0]?.blocked_until);

const record = result.rows[0];

if (!record) {
  throw new Error("Rate-limit record was not created.");
}

if (record.failed_attempts !== 5) {
  throw new Error(
    `Expected 5 failed attempts, received ${record.failed_attempts}.`
  );
}

if (!record.blocked_until) {
  throw new Error(
    "Expected a temporary login restriction after 5 failures."
  );
}

if (record.blocked_until.getTime() <= Date.now()) {
  throw new Error("The login restriction has already expired.");
}

console.log("PASS: Five failed attempts recorded.");
// Verify that an active restriction is preserved.
const originalBlockedUntil = record.blocked_until;

await recordFailedLogin(identifierHash);

const activeBlockResult = await db.query<{
  failed_attempts: number;
  blocked_until: Date | null;
}>(
  `
  SELECT failed_attempts, blocked_until
  FROM login_rate_limits
  WHERE identifier_hash = $1
  `,
  [identifierHash]
);

const activeBlockRecord = activeBlockResult.rows[0];

if (
  !activeBlockRecord ||
  activeBlockRecord.failed_attempts !== 5 ||
  activeBlockRecord.blocked_until?.getTime() !==
    originalBlockedUntil.getTime()
) {
  throw new Error(
    "Active restriction was incorrectly modified."
  );
}

console.log("PASS: Active restriction was preserved.");
console.log("PASS: Temporary login restriction activated.");
// Simulate an expired restriction for our fictional test account.
await db.query(
  `
  UPDATE login_rate_limits
  SET blocked_until = NOW() - INTERVAL '1 minute'
  WHERE identifier_hash = $1
  `,
  [identifierHash]
);

console.log("Simulated an expired login restriction.");

// Record another failed attempt after the restriction expires.
await recordFailedLogin(identifierHash);

// Verify that the counter starts a new window.
const resetResult = await db.query<{
  failed_attempts: number;
  blocked_until: Date | null;
}>(
  `
  SELECT failed_attempts, blocked_until
  FROM login_rate_limits
  WHERE identifier_hash = $1
  `,
  [identifierHash]
);

const resetRecord = resetResult.rows[0];

if (
  !resetRecord ||
  resetRecord.failed_attempts !== 1 ||
  resetRecord.blocked_until !== null
) {
  throw new Error(
    "Expired restriction did not reset the counter correctly."
  );
}

console.log("PASS: Expired restriction reset the counter to 1.");
  } finally {
    // Clean up our fictional test record.
    await db.query(
      `DELETE FROM login_rate_limits WHERE identifier_hash = $1`,
      [identifierHash]
    );

    await db.end();
  }
}

main().catch((error) => {
  console.error("Rate-limit test failed:", error);
  process.exitCode = 1;
});