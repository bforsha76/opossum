import pg from "pg";
import argon2 from "argon2";
import nextEnv from "@next/env";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";

const { loadEnvConfig } = nextEnv;

// Load local development environment.
loadEnvConfig(process.cwd(), true);

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is missing.");
}

const url = new URL(connectionString);

// Restrict setup to the local development database.
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  url.pathname !== "/opossum_dev" ||
  url.port !== "5432"
) {
  throw new Error(
    "SAFETY CHECK FAILED: Local owner setup requires opossum_dev."
  );
}

const pool = new pg.Pool({
  connectionString,
  max: 1,
  connectionTimeoutMillis: 5000,
});

const rl = readline.createInterface({
  input: stdin,
  output: stdout,
});

async function main() {
  const client = await pool.connect();

  try {
    const identity = await client.query(`
      SELECT
        current_database() AS database,
        inet_server_addr()::text AS host,
        inet_server_port() AS port
    `);

    const target = identity.rows[0];
    const serverHost = target.host?.split("/")[0];

    if (
      target.database !== "opossum_dev" ||
      !["127.0.0.1", "::1"].includes(serverHost) ||
      Number(target.port) !== 5432
    ) {
      throw new Error("Unexpected database connection.");
    }

    console.log("\nOPOSSUM CORE - Local Owner Setup");
    console.log("Database:", target.database);
    console.log("Server:", serverHost);
    console.log("Port:", target.port);

    const email = (
      await rl.question("Development account email: ")
    ).trim().toLowerCase();

    const displayName = (
      await rl.question("Display name: ")
    ).trim();

    const password = await rl.question(
      "Development password (12+ characters): "
    );

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254
    ) {
      throw new Error("Invalid email address.");
    }

    if (!displayName || displayName.length > 150) {
      throw new Error("Invalid display name.");
    }

    if (password.length < 12 || password.length > 1024) {
      throw new Error("Password must contain 12-1024 characters.");
    }

    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });

    await client.query("BEGIN");

    try {
      const userResult = await client.query(
        `INSERT INTO users (
           email,
           display_name,
           status,
           email_verified_at
         )
         VALUES ($1, $2, 'active', NOW())
         RETURNING id`,
        [email, displayName]
      );

      const userId = userResult.rows[0].id;

      await client.query(
        `INSERT INTO user_credentials (
           user_id,
           password_hash
         )
         VALUES ($1, $2)`,
        [userId, passwordHash]
      );

      const workspaceResult = await client.query(
        `INSERT INTO workspaces (
           name,
           slug,
           status
         )
         VALUES (
           'Fibonatree Development',
           'fibonatree-dev',
           'active'
         )
         RETURNING id`
      );

      const workspaceId = workspaceResult.rows[0].id;

      await client.query(
        `INSERT INTO workspace_members (
           workspace_id,
           user_id,
           role,
           status
         )
         VALUES ($1, $2, 'owner', 'active')`,
        [workspaceId, userId]
      );

      await client.query("COMMIT");

      console.log("\nSUCCESS!");
      console.log("Local development owner created.");
      console.log("Workspace: Fibonatree Development");
      console.log("Role: Owner");
      console.log("Email verified for local development.");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    client.release();
  }
}

main()
  .catch((error) => {
    console.error("Setup failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    rl.close();
    await pool.end();
  });