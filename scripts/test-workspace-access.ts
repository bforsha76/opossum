import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const { db } = await import("../src/lib/db");
  const { getWorkspaceAccess, hasWorkspaceRole } =
    await import("../src/lib/authorization/workspaceAccess");

  try {
    // Find an existing active workspace owner.
    const ownerResult = await db.query<{
      user_id: string;
      workspace_id: string;
    }>(
      `
      SELECT
        wm.user_id,
        wm.workspace_id
      FROM workspace_members wm
      INNER JOIN users u ON u.id = wm.user_id
      INNER JOIN workspaces w ON w.id = wm.workspace_id
      WHERE wm.role = 'owner'
        AND wm.status = 'active'
        AND u.status = 'active'
        AND w.status = 'active'
      LIMIT 1
      `
    );

    const owner = ownerResult.rows[0];

    if (!owner) {
      throw new Error("No active workspace owner found.");
    }

    // Test 1: Authorized owner.
    const ownerAccess = await getWorkspaceAccess(
      owner.user_id,
      owner.workspace_id
    );

    if (!ownerAccess || ownerAccess.role !== "owner") {
      throw new Error("TEST FAILED: Owner access was not granted.");
    }

    console.log("PASS: Active workspace owner has access.");

    // Test 2: Owner role permission.
    const canManage = await hasWorkspaceRole(
      owner.user_id,
      owner.workspace_id,
      ["owner", "admin"]
    );

    if (!canManage) {
      throw new Error("TEST FAILED: Owner role permission was denied.");
    }

    console.log("PASS: Owner has administrative permission.");

    // Find an active user who has no membership in this workspace.
    const unassignedResult = await db.query<{
      id: string;
    }>(
      `
      SELECT u.id
      FROM users u
      WHERE u.status = 'active'
        AND NOT EXISTS (
          SELECT 1
          FROM workspace_members wm
          WHERE wm.user_id = u.id
            AND wm.workspace_id = $1
        )
      LIMIT 1
      `,
      [owner.workspace_id]
    );

    const unassignedUser = unassignedResult.rows[0];

    if (!unassignedUser) {
      throw new Error(
        "No unassigned user available. Cannot complete denial test."
      );
    }

    const unauthorizedAccess = await getWorkspaceAccess(
      unassignedUser.id,
      owner.workspace_id
    );

    if (unauthorizedAccess !== null) {
      throw new Error(
        "TEST FAILED: Unassigned user was granted workspace access."
      );
    }

    console.log("PASS: Unassigned user is denied workspace access.");

    const unauthorizedRole = await hasWorkspaceRole(
      unassignedUser.id,
      owner.workspace_id,
      ["owner", "admin"]
    );

    if (unauthorizedRole) {
      throw new Error(
        "TEST FAILED: Unassigned user received administrative permission."
      );
    }

    console.log("PASS: Unassigned user has no administrative permission.");

    console.log("\nAll workspace authorization tests passed.");
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error("Workspace authorization test failed:", error.message);
  process.exitCode = 1;
});