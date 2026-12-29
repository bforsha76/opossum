import { Pool } from "pg";
import { DISPOSABLE_MODE, DISPOSABLE_PATTERN, disposableCommandCenterTarget } from "./ai/orchestration/commandCenter/previewTarget";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
throw new Error("DATABASE_URL is not configured in .env.local");
}
// Prevent local development from accidentally accessing production.
// Protect production data during local development.
const databaseUrl = new URL(connectionString);

const databaseName = decodeURIComponent(
  databaseUrl.pathname.replace(/^\//, "")
);

const testMode = process.env.OPOSSUM_TEST_MODE;

const knowledgeTestDatabase =
  "opossum_dev_knowledge_test";

const allowedHosts = [
  "localhost",
  "127.0.0.1",
];

if (
  testMode !== undefined &&
  testMode !== "knowledge-api" && testMode !== DISPOSABLE_MODE
) {
  throw new Error(
    "DATABASE SAFETY CHECK FAILED: Unknown test mode."
  );
}

if (testMode === DISPOSABLE_MODE) {
  if (disposableCommandCenterTarget(process.env) !== databaseName) {
    throw new Error("DATABASE SAFETY CHECK FAILED: Invalid disposable Command Center test environment.");
  }
} else if (testMode === "knowledge-api") {

  if (
    process.env.NODE_ENV !== "development" ||
    databaseUrl.protocol !== "postgresql:" &&
      databaseUrl.protocol !== "postgres:" ||
    databaseName !== knowledgeTestDatabase ||
    databaseUrl.hostname !== "127.0.0.1" ||
    databaseUrl.port !== "5432" ||
    databaseUrl.search !== "" ||
    databaseUrl.hash !== "" ||
    databaseUrl.username !== "opossum_dev_user" ||
    process.env.APP_URL !== "http://127.0.0.1:3001"
  ) {

    throw new Error(
      "DATABASE SAFETY CHECK FAILED: Invalid Knowledge API test environment."
    );

  }

  console.warn(
    "[OPOSSUM TEST MODE] Isolated Knowledge API database selected."
  );

} else {

  // Never permit the isolated Knowledge database to be
  // accessed through the normal application environment.

  if (DISPOSABLE_PATTERN.test(databaseName)) {
    throw new Error("DATABASE SAFETY CHECK FAILED: Disposable Command Center test mode is required.");
  }
  if (databaseName === knowledgeTestDatabase) {

    throw new Error(
      "DATABASE SAFETY CHECK FAILED: Knowledge test mode is required."
    );

  }

  // Preserve normal development database restrictions.

 if (process.env.NODE_ENV !== "production") {
  const allowedDevelopmentDatabases = [
    "opossum_dev",
    "opossum_dev_migration_test",
  ];

  if (
    !allowedDevelopmentDatabases.includes(databaseName) ||
    !allowedHosts.includes(databaseUrl.hostname) ||
    !["postgres:", "postgresql:"].includes(databaseUrl.protocol) ||
    databaseUrl.port !== "5432" ||
    databaseUrl.search !== "" ||
    databaseUrl.hash !== ""
  ) {
    throw new Error(
      "DATABASE SAFETY CHECK FAILED: Local development must use an approved local OPOSSUM development database."
    );
  }
}

}
declare global {
var opossumDbPool: Pool | undefined;
}

export const db =
(testMode !== undefined
  ? undefined
  : globalThis.opossumDbPool) ??
new Pool({
connectionString,
max: 5,
idleTimeoutMillis: 30_000,
connectionTimeoutMillis: 5_000,
allowExitOnIdle: false,
});

if (
  process.env.NODE_ENV !== "production" &&
  testMode === undefined
) {
  globalThis.opossumDbPool = db;
}

db.on("error", (error) => {
console.error("Opossum PostgreSQL pool error:", error.message);
});
