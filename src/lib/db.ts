import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
throw new Error("DATABASE_URL is not configured in .env.local");
}
// Prevent local development from accidentally accessing production.
if (process.env.NODE_ENV !== "production") {
  const databaseUrl = new URL(connectionString);
  const databaseName = decodeURIComponent(
    databaseUrl.pathname.replace(/^\//, "")
  );

  if (databaseName !== "opossum_migration_test") {
    throw new Error(
      `DATABASE SAFETY CHECK FAILED: Local development cannot connect to "${databaseName}". Expected "opossum_migration_test".`
    );
  }
}
declare global {
var opossumDbPool: Pool | undefined;
}

export const db =
globalThis.opossumDbPool ??
new Pool({
connectionString,
max: 5,
idleTimeoutMillis: 30_000,
connectionTimeoutMillis: 5_000,
allowExitOnIdle: false,
});

if (process.env.NODE_ENV !== "production") {
globalThis.opossumDbPool = db;
}

db.on("error", (error) => {
console.error("Opossum PostgreSQL pool error:", error.message);
});
