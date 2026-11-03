import { performance } from "node:perf_hooks";
import { db } from "../src/lib/db";
import { withLoginRateLimitLock } from "../src/lib/auth/loginRateLimit";

async function main() {
  console.log("Opossum CORE Lock Timeout Test");

  const identifierHash = "opossum-fictional-timeout-test";

  let signalLockAcquired!: () => void;

  const lockAcquired = new Promise<void>((resolve) => {
    signalLockAcquired = resolve;
  });

  // Transaction A acquires the lock and holds it for five seconds.
  const transactionA = withLoginRateLimitLock(
    identifierHash,
    async (client) => {
      console.log("Transaction A acquired the lock.");

      signalLockAcquired();

      await client.query("SELECT pg_sleep(5)");

      console.log("Transaction A completed.");
    }
  );

  // Wait until A definitely holds the lock.
  await lockAcquired;

  const start = performance.now();

  try {
    // Transaction B attempts to acquire the same lock.
    await withLoginRateLimitLock(
      identifierHash,
      async () => {
        throw new Error(
          "Transaction B unexpectedly acquired the lock."
        );
      }
    );

    throw new Error(
      "Expected lock timeout did not occur."
    );
  } catch (error) {
    const elapsed = performance.now() - start;

    const message =
      error instanceof Error ? error.message : String(error);

    console.log("Transaction B result:", message);
    console.log("Wait time:", Math.round(elapsed), "ms");

    // PostgreSQL error code 55P03 means lock_not_available.
    const postgresError = error as { code?: string };

    if (postgresError.code !== "55P03") {
      throw error;
    }

    if (elapsed < 2500 || elapsed > 4500) {
      throw new Error(
        `Unexpected lock timeout duration: ${Math.round(elapsed)} ms`
      );
    }

    console.log("PASS: Lock timeout enforced.");
  } finally {
    await transactionA;
  }
}

main()
  .catch((error) => {
    console.error("Lock timeout test failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });
