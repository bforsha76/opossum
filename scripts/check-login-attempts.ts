import { db } from "../src/lib/db";
import { hashLoginIdentifier } from "../src/lib/auth/loginRateLimit";

async function main() {
const email = "opossum-concurrent-test-20261101@example.invalid";

  const identifierHash = hashLoginIdentifier("account", email);

  const result = await db.query(
    `SELECT
       failed_attempts,
       window_started_at,
       blocked_until
     FROM login_rate_limits
     WHERE identifier_hash = $1`,
    [identifierHash]
  );

  if (result.rowCount === 0) {
    console.log("FAIL: No login rate-limit record found.");
  } else {
    console.log("Login rate-limit record:");
    console.log(result.rows[0]);
  }

  await db.end();
}

main().catch((error) => {
  console.error("Database verification failed:", error);
  process.exitCode = 1;
});
