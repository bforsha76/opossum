import nextEnv from "@next/env";
import pg from "pg";

const { loadEnvConfig } = nextEnv;

loadEnvConfig(process.cwd());

const { Client } = pg;

const productionUrl = process.env.DATABASE_URL;

if (!productionUrl) {
  throw new Error("DATABASE_URL is not configured.");
}

const testUrl = new URL(productionUrl);

testUrl.pathname = "/opossum_migration_test";

const client = new Client({
  connectionString: testUrl.toString(),
  connectionTimeoutMillis: 5000
});

try {
  await client.connect();

  const result = await client.query(`
    SELECT
      current_database() AS database_name,
      current_user AS database_user
  `);

  const connection = result.rows[0];

  if (connection.database_name !== "opossum_migration_test") {
    throw new Error("SAFETY CHECK FAILED: Wrong database.");
  }

  console.log("==================================");
  console.log("OPOSSUM TEST DATABASE CONNECTION");
  console.log("==================================");

  console.log("Database:", connection.database_name);
  console.log("User:", connection.database_user);
  console.log("Connection: SUCCESS");
  const baseline = await client.query(`
  SELECT
    (SELECT COUNT(*) FROM projects) AS projects,
    (SELECT COUNT(*) FROM tasks) AS tasks,
    (SELECT COUNT(*) FROM legacy_record_mappings) AS mappings
`);

console.log("\nTEST DATABASE BASELINE");
console.log("Projects:", baseline.rows[0].projects);
console.log("Tasks:", baseline.rows[0].tasks);
console.log("Legacy mappings:", baseline.rows[0].mappings);
  console.log("Mode: READ-ONLY VERIFICATION");
  console.log("No records modified.");
} finally {
  await client.end();
}