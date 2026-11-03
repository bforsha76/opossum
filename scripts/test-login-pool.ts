import { db } from "../src/lib/db";
import { withLoginRateLimitLock } from "../src/lib/auth/loginRateLimit";

async function main() {
  console.log("Opossum CORE Connection Pool Test");

  const identifierHash = "opossum-fictional-pool-test";

  console.log("Initial pool state:", {
    total: db.totalCount,
    idle: db.idleCount,
    waiting: db.waitingCount,
  });

  // Run several protected transactions.
  for (let attempt = 1; attempt <= 10; attempt++) {
    await withLoginRateLimitLock(
      identifierHash,
      async (client) => {
        await client.query("SELECT 1");
      }
    );
  }

  console.log("Final pool state:", {
    total: db.totalCount,
    idle: db.idleCount,
    waiting: db.waitingCount,
  });

  if (db.waitingCount !== 0) {
    throw new Error(
      "Database connections are still waiting unexpectedly."
    );
  }

  if (db.idleCount !== db.totalCount) {
    throw new Error(
      "One or more database connections were not released."
    );
  }

  console.log("PASS: Database connections returned to the pool.");
}

main()
  .catch((error) => {
    console.error("Connection pool test failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });