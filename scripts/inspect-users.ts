import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const { db } = await import("../src/lib/db");

  try {
    const result = await db.query(`
      SELECT
        u.id,
        u.email,
        u.display_name,
        u.status AS user_status,
        w.name AS workspace_name,
        wm.role AS workspace_role,
        wm.status AS membership_status
      FROM users u
      LEFT JOIN workspace_members wm ON wm.user_id = u.id
      LEFT JOIN workspaces w ON w.id = wm.workspace_id
      ORDER BY u.created_at;
    `);

    console.table(result.rows);
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
});
