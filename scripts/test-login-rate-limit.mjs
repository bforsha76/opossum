import { createHmac } from "node:crypto";
import pg from "pg";

const { Pool } = pg;

const secret = process.env.LOGIN_RATE_LIMIT_SECRET;

if (!secret || secret.length < 32) {
  throw new Error("LOGIN_RATE_LIMIT_SECRET is missing or invalid.");
}

const testIdentifier = "opossum-rate-limit-test@example.invalid";

const identifierHash = createHmac("sha256", secret)
  .update(`account:${testIdentifier}`)
  .digest("hex");

console.log("Opossum CORE Rate-Limit Test");
console.log("Test identifier prepared successfully.");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

try {
  const result = await pool.query(
    `
    SELECT
      identifier_hash,
      failed_attempts,
      window_started_at,
      blocked_until
    FROM login_rate_limits
    WHERE identifier_hash = $1
    `,
    [identifierHash]
  );

  console.log(
    "Existing test record:",
    result.rows.length === 0 ? "None" : result.rows[0]
  );
  if (result.rows.length === 1) {
  const updateResult = await pool.query(
    `
    UPDATE login_rate_limits
    SET
      failed_attempts = failed_attempts + 1,
      updated_at = NOW()
    WHERE identifier_hash = $1
    RETURNING failed_attempts, blocked_until
    `,
    [identifierHash]
  );

  console.log("Failed-attempt counter incremented.");
  console.log("Failed attempts:", updateResult.rows[0].failed_attempts);
  console.log("Blocked until:", updateResult.rows[0].blocked_until);
}
  if (result.rows.length === 0) {
  const insertResult = await pool.query(
    `
    INSERT INTO login_rate_limits (
      identifier_hash,
      failed_attempts,
      window_started_at,
      blocked_until,
      updated_at
    )
    VALUES ($1, 1, NOW(), NULL, NOW())
    RETURNING failed_attempts, blocked_until
    `,
    [identifierHash]
  );

  console.log("First failed attempt recorded.");
  console.log("Failed attempts:", insertResult.rows[0].failed_attempts);
  console.log("Blocked until:", insertResult.rows[0].blocked_until);
}
} finally {
  await pool.end();
}