import { db } from "../src/lib/db";
import { hashLoginIdentifier } from "../src/lib/auth/loginRateLimit";

async function main() {
const email = "farrandhobson@gmail.com";

  const identifierHash = hashLoginIdentifier("account", email);
  console.log("Checking account:", email);

  const result = await db.query(
    `UPDATE login_rate_limits
     SET blocked_until = NOW() - INTERVAL '1 minute',
         updated_at = NOW()
     WHERE identifier_hash = $1
     RETURNING failed_attempts, blocked_until`,
    [identifierHash]
  );

  if (result.rowCount !== 1) {
    throw new Error("Test account rate-limit record not found.");
  }

  console.log("PASS: Simulated an expired login restriction.");
  console.log(result.rows[0]);

  await db.end();
}

main().catch((error) => {
  console.error("Expiration test setup failed:", error);
  process.exitCode = 1;
});