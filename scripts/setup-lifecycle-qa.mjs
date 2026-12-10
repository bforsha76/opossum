// OPOSSUM CORE - Local lifecycle authorization QA only.
// Run from C:\Opossum. Never deploy or commit this fixture utility.
// Usage: node scripts/setup-lifecycle-qa.mjs setup
//        node scripts/setup-lifecycle-qa.mjs role admin|manager|member|viewer|suspended
//        node scripts/setup-lifecycle-qa.mjs rotate
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import pg from "pg";
import argon2 from "argon2";

const WORKSPACE_ID = "2203c8c2-0839-4c11-88f7-bfc08ac0f418";
const QA_EMAIL = "qa-lifecycle-roles@example.invalid";
const QA_NAME = "OPOSSUM QA - Lifecycle Roles";
const OWNER_ID = "40acbf37-1e97-4930-9db3-72502c978f69";
const ROLES = new Set(["admin", "manager", "member", "viewer", "suspended"]);
const [command, requestedRole, ...extra] = process.argv.slice(2);

async function main() {
  if (extra.length || !(((command === "setup" || command === "rotate") && !requestedRole) ||
      (command === "role" && ROLES.has(requestedRole)))) {
    throw new Error("Usage: setup OR rotate OR role admin|manager|member|viewer|suspended");
  }

  // Parse only the local file; do not let inherited environment override it.
  if (process.env.NODE_ENV === "production") throw new Error("Production execution prohibited.");
  const env = dotenv.parse(readFileSync(resolve(".env.local")));
  const url = new URL(env.DATABASE_URL ?? "");
  const user = decodeURIComponent(url.username);
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      (url.port || "5432") !== "5432" ||
      url.pathname !== "/opossum_dev" || user !== "opossum_dev_user" ||
      url.search || url.hash || !url.password ||
      (env.DB_NAME && env.DB_NAME !== "opossum_dev") ||
      (env.DB_HOST && !["127.0.0.1", "localhost"].includes(env.DB_HOST)) ||
      (env.DB_PORT && env.DB_PORT !== "5432")) {
    throw new Error("Safety check failed: expected local opossum_dev on port 5432.");
  }
  // Explicit parameters prevent connection-string options or inherited PGHOST
  // from selecting a different host or database.
  const pool = new pg.Pool({
    host: "127.0.0.1", port: 5432, database: "opossum_dev", user,
    password: decodeURIComponent(url.password), ssl: false,
    max: 1, connectionTimeoutMillis: 5000,
  });
  let client;
  let password;
  try {
    client = await pool.connect();
    const identity = (await client.query(`SELECT current_database() AS db,
      host(inet_server_addr()) AS host, inet_server_port() AS port,
      current_user AS username`)).rows[0];
    if (identity.db !== "opossum_dev" || identity.host !== "127.0.0.1" ||
        Number(identity.port) !== 5432 || identity.username !== "opossum_dev_user") {
      throw new Error("Connected database failed identity check.");
    }
    console.log("PASS: Local development database verified.");
    if (command === "setup" || command === "rotate") password = `Qa!9${randomBytes(24).toString("base64url")}`;
    const passwordHash = password ? await argon2.hash(password, { type: argon2.argon2id }) : null;
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    const owner = await client.query(`SELECT 1 FROM workspace_members wm
      JOIN workspaces w ON w.id = wm.workspace_id
      JOIN users u ON u.id = wm.user_id
      WHERE wm.workspace_id = $1 AND wm.user_id = $2 AND wm.role = 'owner'
        AND wm.status = 'active' AND w.status = 'active' AND u.status = 'active'`,
      [WORKSPACE_ID, OWNER_ID]);
    if (owner.rowCount !== 1) throw new Error("Expected active QA workspace owner not found.");

    if (command === "setup") {
      const existing = await client.query("SELECT id FROM users WHERE lower(email) = $1", [QA_EMAIL]);
      if (existing.rowCount) throw new Error("QA email already exists. Refusing to overwrite credentials. Use role command if it is this fixture.");
      const created = await client.query(`INSERT INTO users
        (email, display_name, status, email_verified_at)
        VALUES ($1, $2, 'active', NOW()) RETURNING id`, [QA_EMAIL, QA_NAME]);
      const userId = created.rows[0].id;
      await client.query("INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2)",
        [userId, passwordHash]);
      await client.query(`INSERT INTO workspace_members (workspace_id, user_id, role, status)
        VALUES ($1, $2, 'admin', 'active')`, [WORKSPACE_ID, userId]);
      await client.query("COMMIT");
      console.log("PASS: Dedicated QA administrator created.");
      console.log("Email: " + QA_EMAIL);
      console.log("Temporary password (keep local; do not share): " + password);
      console.log("No verification email was sent. Your owner account was not modified.");
    } else {
      const result = await client.query(`SELECT u.id, wm.id AS membership_id, wm.role
        FROM users u JOIN workspace_members wm ON wm.user_id = u.id
        WHERE u.email = $1 AND u.display_name = $2 AND u.status = 'active'
          AND wm.workspace_id = $3 AND u.id <> $4
        FOR UPDATE OF u, wm`, [QA_EMAIL, QA_NAME, WORKSPACE_ID, OWNER_ID]);
      if (result.rowCount !== 1 || result.rows[0].role === "owner") {
        throw new Error("Dedicated non-owner QA membership not found; no changes made.");
      }
      const fixture = result.rows[0];
      if (command === "rotate") {
        const updated = await client.query(`UPDATE user_credentials
          SET password_hash = $1, password_changed_at = NOW(), updated_at = NOW()
          WHERE user_id = $2`, [passwordHash, fixture.id]);
        if (updated.rowCount !== 1) throw new Error("Expected exactly one QA credential record.");
        await client.query(`UPDATE user_sessions SET revoked_at = NOW()
          WHERE user_id = $1 AND revoked_at IS NULL`, [fixture.id]);
        await client.query("COMMIT");
        console.log("PASS: QA password replaced and existing QA sessions revoked.");
        console.log("Email: " + QA_EMAIL);
        console.log("New temporary password (keep local; do not share): " + password);
        console.log("Owner account and QA membership unchanged.");
        return;
      }
      // Suspended admin tests the membership-status gate independently of role.
      const role = requestedRole === "suspended" ? "admin" : requestedRole;
      const status = requestedRole === "suspended" ? "suspended" : "active";
      const updated = await client.query(`UPDATE workspace_members
        SET role = $1, status = $2, updated_at = NOW()
        WHERE id = $3 AND workspace_id = $4 AND user_id = $5 AND role <> 'owner'
        RETURNING role, status`, [role, status, fixture.membership_id, WORKSPACE_ID, fixture.id]);
      if (updated.rowCount !== 1) throw new Error("QA membership update did not affect exactly one row.");
      await client.query("COMMIT");
      console.log(`PASS: QA role = ${role}; membership = ${status}.`);
      console.log("Owner account unchanged.");
    }
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

main().catch((error) => {
  // Do not print connection strings, passwords, or driver error objects.
  console.error("QA setup failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
