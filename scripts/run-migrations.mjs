import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;

loadEnvConfig(process.cwd());

const { Pool } = pg;


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const migrationsDirectory = path.resolve(
  __dirname,
  "../database/migrations"
);

const connectionString = process.env.DATABASE_URL;
const dryRun = process.argv.includes("--dry-run");

if (!connectionString) {
  console.error("DATABASE_URL is not configured.");
  process.exit(1);
}

const pool = new Pool({
  connectionString,
  max: 1,
});

async function runMigrations() {
  const client = await pool.connect();
  let lockAcquired = false;

  try {
    // Prevent simultaneous migration processes.
    await client.query(
      "SELECT pg_advisory_lock(20261029, 1)"
    );

    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(50) PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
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

      const sql = fs.readFileSync(
        path.join(migrationsDirectory, file),
        "utf8"
      );

      console.log(
        `${dryRun ? "[DRY RUN] Validating" : "Applying"} ${file}...`
      );

      await client.query("BEGIN");

      try {
        await client.query(sql);

        if (dryRun) {
          await client.query("ROLLBACK");
          console.log(
            `[DRY RUN] ${file} validated successfully. Changes rolled back.`
          );
        } else {
          await client.query(
            `INSERT INTO schema_migrations (version, description)
             VALUES ($1, $2)`,
            [version, file]
          );

          await client.query("COMMIT");

          console.log(`Successfully applied ${file}.`);
        }
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }

    console.log(
      dryRun
        ? "Dry-run validation completed. No migrations were applied."
        : "Migration process completed."
    );
  } finally {
    if (lockAcquired) {
      await client.query(
        "SELECT pg_advisory_unlock(20261029, 1)"
      ).catch(() => {});
    }

    client.release();
  }
}

runMigrations()
  .catch((error) => {
console.error("Migration failed:", {
  message: error.message,
  code: error.code,
  position: error.position,
  detail: error.detail,
  where: error.where,
});
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });