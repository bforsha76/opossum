import { performance } from "node:perf_hooks";
import { db } from "../src/lib/db";
import { withLoginRateLimitLock } from "../src/lib/auth/loginRateLimit";

async function main() {
  console.log("Opossum CORE Transaction Lock Test");

  const identifierHash = "opossum-fictional-lock-test";
  const events: string[] = [];

  async function attempt(name: string) {
    return withLoginRateLimitLock(identifierHash, async (client) => {
      events.push(`${name}: acquired`);

      // Keep the transaction open briefly to test lock contention.
      await client.query("SELECT pg_sleep(0.5)");

      events.push(`${name}: finished`);
    });
  }

  const start = performance.now();

  await Promise.all([
    attempt("A"),
    attempt("B"),
  ]);

  const elapsed = performance.now() - start;

  console.log("Event order:", events);
  console.log("Elapsed milliseconds:", Math.round(elapsed));

const validOrderA = [
  "A: acquired",
  "A: finished",
  "B: acquired",
  "B: finished",
];

const validOrderB = [
  "B: acquired",
  "B: finished",
  "A: acquired",
  "A: finished",
];

const actualOrder = JSON.stringify(events);

const operationsWereSerialized =
  actualOrder === JSON.stringify(validOrderA) ||
  actualOrder === JSON.stringify(validOrderB);

if (!operationsWereSerialized) {
  throw new Error(
    "Concurrent operations overlapped unexpectedly."
  );
}

  console.log("PASS: Concurrent operations were serialized.");
}

main()
  .catch((error) => {
    console.error("Transaction lock test failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });