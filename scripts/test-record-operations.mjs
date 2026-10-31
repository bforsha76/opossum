import pg from "pg";
import { readFileSync } from "node:fs";

const envText = readFileSync(".env.local", "utf8");

const env = Object.fromEntries(
  envText
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trim().startsWith("#"))
    .map((line) => {
      const index = line.indexOf("=");
      return [
        line.slice(0, index).trim(),
        line.slice(index + 1).trim().replace(/^["']|["']$/g, ""),
      ];
    })
);

if (!env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not configured in .env.local");
}

const client = new pg.Client({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
});

async function testRecordOperations() {
  await client.connect();

  try {
    await client.query("BEGIN");

    console.log("\nOPOSSUM RECORD OPERATIONS TEST\n");

    // 1. Find the existing Fibonatree workspace and owner.
    const accountResult = await client.query(`
      SELECT
        w.id AS workspace_id,
        u.id AS user_id
      FROM workspaces w
      JOIN workspace_members wm
        ON wm.workspace_id = w.id
      JOIN users u
        ON u.id = wm.user_id
      WHERE w.slug = 'fibonatree'
        AND wm.role = 'owner'
        AND wm.status = 'active'
        AND u.status = 'active'
      LIMIT 1
    `);

    if (accountResult.rowCount !== 1) {
      throw new Error(
        "Could not identify one active Fibonatree workspace owner."
      );
    }

    const { workspace_id, user_id } = accountResult.rows[0];

    console.log("PASS: Found Fibonatree workspace and owner.");

    // 2. Create a test record.
    const createResult = await client.query(
      `
        INSERT INTO opossum_records (
          workspace_id,
          module_key,
          record_type,
          created_by
        )
        VALUES ($1, 'core', 'database_test', $2)
        RETURNING *
      `,
      [workspace_id, user_id]
    );

    const record = createResult.rows[0];

    console.log("PASS: Created test record:", record.id);

    // 3. Retrieve the record.
    const retrieveResult = await client.query(
      `
        SELECT *
        FROM opossum_records
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'active'
      `,
      [workspace_id, record.id]
    );

    if (retrieveResult.rowCount !== 1) {
      throw new Error("Record retrieval failed.");
    }

    console.log("PASS: Retrieved active record.");

    // 4. Archive the record.
    const archiveResult = await client.query(
      `
        UPDATE opossum_records
        SET
          lifecycle_status = 'archived',
          archived_at = NOW(),
          updated_at = NOW()
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'active'
        RETURNING *
      `,
      [workspace_id, record.id]
    );

    if (archiveResult.rowCount !== 1) {
      throw new Error("Record archival failed.");
    }

    console.log("PASS: Archived record.");

    // 5. Restore the record.
    const restoreResult = await client.query(
      `
        UPDATE opossum_records
        SET
          lifecycle_status = 'active',
          archived_at = NULL,
          updated_at = NOW()
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'archived'
        RETURNING *
      `,
      [workspace_id, record.id]
    );

    if (restoreResult.rowCount !== 1) {
      throw new Error("Record restoration failed.");
    }

    console.log("PASS: Restored record.");

    // 6. Archive it again before permanent deletion.
    const finalArchiveResult = await client.query(
      `
        UPDATE opossum_records
        SET
          lifecycle_status = 'archived',
          archived_at = NOW(),
          updated_at = NOW()
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'active'
        RETURNING *
      `,
      [workspace_id, record.id]
    );

    if (finalArchiveResult.rowCount !== 1) {
      throw new Error("Final archival failed.");
    }

    console.log("PASS: Archived record for permanent deletion.");

    // 7. Verify that no relationships reference the test record.
    const relationshipResult = await client.query(
      `
        SELECT EXISTS (
          SELECT 1
          FROM opossum_relationships
          WHERE workspace_id = $1
            AND (
              source_record_id = $2
              OR target_record_id = $2
            )
        ) AS has_relationships
      `,
      [workspace_id, record.id]
    );

    if (relationshipResult.rows[0].has_relationships) {
      throw new Error("Test record unexpectedly has relationships.");
    }

    console.log("PASS: No relationships prevent deletion.");

    // 8. Write the permanent-deletion audit entry.
    await client.query(
      `
        INSERT INTO opossum_audit_log (
          workspace_id,
          actor_user_id,
          record_id,
          module_key,
          action,
          previous_data
        )
        VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [
        workspace_id,
        user_id,
        record.id,
        record.module_key,
        "record.permanently_deleted",
        JSON.stringify(finalArchiveResult.rows[0]),
      ]
    );

    console.log("PASS: Created permanent-deletion audit entry.");

    // 9. Permanently delete the archived record.
    const deleteResult = await client.query(
      `
        DELETE FROM opossum_records
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'archived'
        RETURNING id
      `,
      [workspace_id, record.id]
    );

    if (deleteResult.rowCount !== 1) {
      throw new Error("Permanent deletion failed.");
    }

    console.log("PASS: Permanently deleted test record.");

    // 10. Verify that the audit entry survived.
    const auditResult = await client.query(
      `
        SELECT id
        FROM opossum_audit_log
        WHERE workspace_id = $1
          AND record_id = $2
          AND action = 'record.permanently_deleted'
      `,
      [workspace_id, record.id]
    );

    if (auditResult.rowCount !== 1) {
      throw new Error("Deletion audit verification failed.");
    }

    console.log("PASS: Audit entry survived permanent deletion.");

    await client.query("COMMIT");

    console.log("\nALL TESTS PASSED.");
    console.log("Test record was permanently removed.");
    console.log("Audit history was preserved.\n");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("\nTEST FAILED. Transaction rolled back.");
    throw error;
  } finally {
    await client.end();
  }
}

testRecordOperations().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});