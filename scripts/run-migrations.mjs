import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;

// Explicitly load development environment settings.
loadEnvConfig(process.cwd(), true);

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const migrationsDirectory = path.resolve(
  __dirname,
  "../database/migrations"
);

const connectionString = process.env.DATABASE_URL;
const dryRun = process.argv.includes("--dry-run");
const migrationTest = process.argv.includes("--migration-test");

const expectedDatabase = migrationTest
  ? "opossum_dev_migration_test"
  : "opossum_dev";

if (!connectionString) {
  throw new Error("DATABASE_URL is not configured.");
}

// Protect the QNAP database.
const databaseUrl = new URL(connectionString);

if (
  !["127.0.0.1", "localhost"].includes(databaseUrl.hostname) ||
  databaseUrl.pathname !== "/opossum_dev" ||
  databaseUrl.port !== "5432"
) {
  throw new Error(
    "DATABASE SAFETY CHECK FAILED: Migrations must target local opossum_dev."
  );
}

// Redirect only after the original development
// database URL has passed its safety checks.
if (migrationTest) {
  databaseUrl.pathname = "/opossum_dev_migration_test";
}

const pool = new Pool({
  connectionString: databaseUrl.toString(),
  max: 1,
  connectionTimeoutMillis: 5000,
});
// Prepare migration SQL while preserving the original migration files.
function prepareMigrationSql(sql, file) {
  const lines = sql.split(/\r?\n/);

  const transactionStatements = lines
    .map((line, index) => ({
      index,
      statement: line.trim().toUpperCase(),
    }))
    .filter(({ statement }) =>
      /^(BEGIN|COMMIT|ROLLBACK)\s*;$/.test(statement)
    );

  if (transactionStatements.length === 0) {
    return sql;
  }

  // Migration 010 predates centralized transaction management.
  if (
    file === "010_project_milestones.sql" &&
    transactionStatements.length === 2 &&
    transactionStatements[0].statement === "BEGIN;" &&
    transactionStatements[1].statement === "COMMIT;"
  ) {
    const excludedLines = new Set(
      transactionStatements.map(({ index }) => index)
    );

    console.log(
      `Transaction wrappers removed for execution: ${file}`
    );

    return lines
      .filter((_, index) => !excludedLines.has(index))
      .join("\n");
  }

  throw new Error(
    `Unexpected transaction statements in migration: ${file}`
  );
}
async function runMigrations() {
  const client = await pool.connect();

  try {
    // Verify the actual PostgreSQL connection.
    const identity = await client.query(`
      SELECT
        current_database() AS database,
        inet_server_addr()::text AS host,
        inet_server_port() AS port
    `);

  const target = identity.rows[0];

// Normalize PostgreSQL's reported IP address.
// Some PostgreSQL configurations return 127.0.0.1/32.
const serverHost = target.host?.split("/")[0];

console.log("Connected database:", target.database);
console.log("Connected server:", serverHost);
console.log("Connected port:", target.port);

// Protect the local development database.
if (
  target.database !== expectedDatabase ||
  !["127.0.0.1", "::1"].includes(serverHost) ||
  Number(target.port) !== 5432
) {
  throw new Error(
    "DATABASE SAFETY CHECK FAILED: Connected to an unexpected database."
  );
}

    // One transaction for the entire migration sequence.
    await client.query("BEGIN");

    // Prevent concurrent migrations.
    await client.query(
      "SELECT pg_advisory_xact_lock(20261029, 1)"
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(50) PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const files = fs
      .readdirSync(migrationsDirectory)
      .filter((file) => /^\d+.*\.sql$/.test(file))
      .sort();

    for (const file of files) {
      const version = file.match(/^(\d+)/)[1];

      const existing = await client.query(
        "SELECT version FROM schema_migrations WHERE version = $1",
        [version]
      );

      if (existing.rowCount > 0) {
        console.log(`Skipping ${file}: already applied.`);
        continue;
      }

     const rawSql = fs.readFileSync(
  path.join(migrationsDirectory, file),
  "utf8"
);

const sql = prepareMigrationSql(rawSql, file);

      console.log(
        `${dryRun ? "[DRY RUN] Validating" : "Applying"} ${file}...`
      );

      await client.query(sql);

      await client.query(
        `INSERT INTO schema_migrations (version, description)
         VALUES ($1, $2)`,
        [version, file]
      );

      console.log(
        `${dryRun ? "Validated" : "Prepared"} ${file}.`
      );
    }

    if (dryRun) {
      await client.query("ROLLBACK");
      console.log(
        "DRY RUN SUCCESS: All migrations validated. Changes rolled back."
      );
    } else {
      await client.query("COMMIT");
      console.log(
        "SUCCESS: All migrations committed."
      );
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    console.error("Migration failed:", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      where: error.where,
    });

    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

runMigrations().catch((error) => {
  console.error("Migration runner failed:", error.message);
  process.exitCode = 1;
  pool.end().catch(() => {});
});