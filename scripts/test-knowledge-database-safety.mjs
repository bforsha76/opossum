import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";


// ============================================================
// OPOSSUM CORE
// Knowledge API Database Safety Regression
// ============================================================

const PRIMARY = "opossum_dev";

const KNOWLEDGE = "opossum_dev_knowledge_test";

const INVENTORY = "opossum_dev_migration_test";

const ORIGIN = "http://127.0.0.1:3001";

let passed = 0;


// ============================================================
// CONNECTION CONFIGURATION
// ============================================================

function connectionString(
  database,
  host = "127.0.0.1",
  port = "5432",
  username = "opossum_dev_user",
  suffix = ""
) {

  return (
    `postgresql://${username}:` +
    `synthetic-test-password@${host}:${port}/` +
    `${database}${suffix}`
  );

}


// ============================================================
// INDIVIDUAL SAFETY TEST
// ============================================================

function test(
  label,
  databaseUrl,
  testMode,
  nodeEnv,
  appUrl,
  expectedAllowed
) {

  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    NODE_ENV: nodeEnv,
    APP_URL: appUrl,
  };

  delete env.OPOSSUM_TEST_MODE;

  delete env.NODE_OPTIONS;

  if (testMode !== undefined) {

    env.OPOSSUM_TEST_MODE = testMode;

  }

  // Import the database configuration without executing
  // any database queries. PostgreSQL pools connect lazily.
  //
  // This verifies configuration rejection without attempting
  // connections to invalid or remote hosts.

  const code = `
    import("./src/lib/db.ts")
      .then(async (module) => {

        const pool = module.db ?? module.default?.db;

        if (!pool) {
          throw new Error("Database pool export missing.");
        }

        await pool.end();

        console.log("CONFIGURATION_ACCEPTED");

      })
      .catch(error => {

        console.error(error.message);

        process.exitCode = 1;

      });
  `;

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      code,
    ],
    {
      cwd: process.cwd(),
      env,
      encoding: "utf8",
      timeout: 15000,
    }
  );

  if (result.error) {
    throw result.error;
  }

  assert.equal(result.signal, null);

  const output =
    (result.stdout ?? "") +
    "\n" +
    (result.stderr ?? "");

  if (expectedAllowed) {

    assert.equal(
      result.status,
      0,
      output
    );

    assert.match(
      output,
      /CONFIGURATION_ACCEPTED/
    );

  } else {

    assert.notEqual(
      result.status,
      0,
      output
    );

    assert.match(
      output,
      /DATABASE SAFETY CHECK FAILED/
    );

    assert.doesNotMatch(
      output,
      /CONFIGURATION_ACCEPTED/
    );

  }

  passed++;

  console.log(
    `PASS ${String(passed).padStart(2, "0")}: ${label}`
  );

}


// ============================================================
// SAFETY REGRESSION CASES
// ============================================================

try {

  test(
    "Normal primary development configuration accepted",
    connectionString(PRIMARY),
    undefined,
    "development",
    "http://localhost:3000",
    true
  );

  test(
    "Explicit Knowledge test configuration accepted",
    connectionString(KNOWLEDGE),
    "knowledge-api",
    "development",
    ORIGIN,
    true
  );

  test(
    "Knowledge database rejected without explicit test mode",
    connectionString(KNOWLEDGE),
    undefined,
    "development",
    ORIGIN,
    false
  );

  test(
    "Primary database rejected in Knowledge test mode",
    connectionString(PRIMARY),
    "knowledge-api",
    "development",
    ORIGIN,
    false
  );

  test(
    "Inventory database rejected in Knowledge test mode",
    connectionString(INVENTORY),
    "knowledge-api",
    "development",
    ORIGIN,
    false
  );

  test(
    "Knowledge test mode rejected in production",
    connectionString(KNOWLEDGE),
    "knowledge-api",
    "production",
    ORIGIN,
    false
  );

  test(
    "Incorrect application origin rejected",
    connectionString(KNOWLEDGE),
    "knowledge-api",
    "development",
    "http://127.0.0.1:3000",
    false
  );

  test(
    "Incorrect database port rejected",
    connectionString(KNOWLEDGE, "127.0.0.1", "5433"),
    "knowledge-api",
    "development",
    ORIGIN,
    false
  );

  test(
    "Remote database host rejected",
    connectionString(KNOWLEDGE, "example.invalid"),
    "knowledge-api",
    "development",
    ORIGIN,
    false
  );

  test(
    "Incorrect database username rejected",
    connectionString(
      KNOWLEDGE,
      "127.0.0.1",
      "5432",
      "postgres"
    ),
    "knowledge-api",
    "development",
    ORIGIN,
    false
  );

  test(
    "Unknown test mode rejected",
    connectionString(KNOWLEDGE),
    "unknown-test-mode",
    "development",
    ORIGIN,
    false
  );

  test(
    "Connection-string parameter override rejected",
    connectionString(
      KNOWLEDGE,
      "127.0.0.1",
      "5432",
      "opossum_dev_user",
      "?dbname=opossum_dev"
    ),
    "knowledge-api",
    "development",
    ORIGIN,
    false
  );

  assert.equal(passed, 12);

  console.log("\n===== DATABASE SAFETY RESULTS =====");

  console.log(`TOTAL PASSED: ${passed}`);

  console.log("TOTAL FAILED: 0");

  console.log("PASS: All configuration safety tests completed.");

  console.log("PASS: No database queries executed.");

  console.log("PASS: No actual credentials used.");

} catch (error) {

  console.error("DATABASE SAFETY REGRESSION FAILED");

  console.error(error);

  process.exitCode = 1;

}