import { db } from "../src/lib/db";
import { withLoginRateLimitLock } from "../src/lib/auth/loginRateLimit";

async function main() {
  console.log("Opossum CORE Transaction Rollback Test");

  const identifierHash = "opossum-fictional-rollback-test";

  // First transaction intentionally fails.
  try {
    await withLoginRateLimitLock(identifierHash, async (client) => {
      await client.query("SELECT 1");

      throw new Error("Intentional test failure");
    });

    throw new Error("Expected transaction failure did not occur.");
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error);

    if (message !== "Intentional test failure") {
      throw error;
    }

    console.log("PASS: Transaction failure detected.");
  }

  // A second transaction should acquire the released lock.
  await withLoginRateLimitLock(identifierHash, async (client) => {
    const result = await client.query(
      "SELECT 1 AS connection_healthy"
    );

    if (result.rows[0]?.connection_healthy !== 1) {
      throw new Error("Database connection verification failed.");
    }

    console.log("PASS: Lock released after rollback.");
    console.log("PASS: Database connection remains usable.");
  });
}

main()
  .catch((error) => {
    console.error("Transaction rollback test failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });