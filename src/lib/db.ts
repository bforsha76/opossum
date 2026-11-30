import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
throw new Error("DATABASE_URL is not configured in .env.local");
}
// Prevent local development from accidentally accessing production.
// Protect production data during local development.
if (process.env.NODE_ENV !== "production") {
  const databaseUrl = new URL(connectionString);

  const databaseName = decodeURIComponent(
    databaseUrl.pathname.replace(/^\//, "")
  );

  const databaseHost = databaseUrl.hostname;

  const allowedHosts = ["localhost", "127.0.0.1"];

  if (
    databaseName !== "opossum_dev" ||
    !allowedHosts.includes(databaseHost)
  ) {
    throw new Error(
      "DATABASE SAFETY CHECK FAILED: Local development must use the local opossum_dev database."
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
