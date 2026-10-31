import pg from "pg";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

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

const client = new pg.Client({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
});

const workspaceId = "5f1aa8d6-b11a-48f9-a540-608f74e65a49";
const actorUserId = "2257ee27-02cb-4c45-8b1c-bee66691f197";
const recordId = randomUUID();

let transactionStarted = false;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }

  console.log(`PASS: ${message}`);
}

try {
  await client.connect();
  await client.query("BEGIN");
  transactionStarted = true;

  console.log("\nOPOSSUM AUDIT LOGGING TEST\n");

  // Confirm the Fibonatree workspace and owner exist.
  const ownerResult = await client.query(
    `
      SELECT 1
      FROM workspace_members
      WHERE workspace_id = $1
        AND user_id = $2
        AND role = 'owner'
        AND status = 'active'
    `,
    [workspaceId, actorUserId]
  );

  assert(
    ownerResult.rowCount === 1,
    "Found active Fibonatree workspace owner."
  );

  // Create a temporary test record.
  const recordResult = await client.query(
    `
      INSERT INTO opossum_records (
        id,
        workspace_id,
        module_key,
        record_type,
        created_by
      )
      VALUES ($1, $2, 'core', 'audit_test', $3)
      RETURNING *
    `,
    [recordId, workspaceId, actorUserId]
  );

  const originalRecord = recordResult.rows[0];

  console.log(`PASS: Created test record: ${recordId}`);

  // Archive the record.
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
    [workspaceId, recordId]
  );

  const archivedRecord = archiveResult.rows[0];

  assert(
    archivedRecord?.lifecycle_status === "archived",
    "Archived test record."
  );

  // Create the archive audit entry.
  await client.query(
    `
      INSERT INTO opossum_audit_log (
        workspace_id,
        actor_user_id,
        record_id,
        module_key,
        action,
        previous_data,
        new_data
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `,
    [
      workspaceId,
      actorUserId,
      recordId,
      archivedRecord.module_key,
      "record.archived",
      JSON.stringify(originalRecord),
      JSON.stringify(archivedRecord),
    ]
  );

  const archiveAudit = await client.query(
    `
      SELECT *
      FROM opossum_audit_log
      WHERE workspace_id = $1
        AND record_id = $2
        AND action = 'record.archived'
    `,
    [workspaceId, recordId]
  );

  assert(
    archiveAudit.rowCount === 1,
    "Created archive audit entry."
  );

  const archivePrevious = archiveAudit.rows[0].previous_data;
  const archiveNew = archiveAudit.rows[0].new_data;

  assert(
    archivePrevious.lifecycle_status === "active" &&
      archiveNew.lifecycle_status === "archived",
    "Archive audit contains correct before-and-after states."
  );

  assert(
    archiveAudit.rows[0].actor_user_id === actorUserId,
    "Archive audit identifies the acting user."
  );

  // Restore the record.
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
    [workspaceId, recordId]
  );

  const restoredRecord = restoreResult.rows[0];

  assert(
    restoredRecord?.lifecycle_status === "active",
    "Restored test record."
  );

  // Create the restore audit entry.
  await client.query(
    `
      INSERT INTO opossum_audit_log (
        workspace_id,
        actor_user_id,
        record_id,
        module_key,
        action,
        previous_data,
        new_data
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `,
    [
      workspaceId,
      actorUserId,
      recordId,
      restoredRecord.module_key,
      "record.restored",
      JSON.stringify(archivedRecord),
      JSON.stringify(restoredRecord),
    ]
  );

  const restoreAudit = await client.query(
    `
      SELECT *
      FROM opossum_audit_log
      WHERE workspace_id = $1
        AND record_id = $2
        AND action = 'record.restored'
    `,
    [workspaceId, recordId]
  );

  assert(
    restoreAudit.rowCount === 1,
    "Created restore audit entry."
  );

  const restorePrevious = restoreAudit.rows[0].previous_data;
  const restoreNew = restoreAudit.rows[0].new_data;

  assert(
    restorePrevious.lifecycle_status === "archived" &&
      restoreNew.lifecycle_status === "active",
    "Restore audit contains correct before-and-after states."
  );

  assert(
    restoreAudit.rows[0].actor_user_id === actorUserId,
    "Restore audit identifies the acting user."
  );

  // Confirm both audit entries exist.
  const auditCount = await client.query(
    `
      SELECT COUNT(*)::INTEGER AS count
      FROM opossum_audit_log
      WHERE workspace_id = $1
        AND record_id = $2
        AND action IN ('record.archived', 'record.restored')
    `,
    [workspaceId, recordId]
  );

  assert(
    auditCount.rows[0].count === 2,
    "Both lifecycle audit entries are present."
  );

  // Clean up the temporary record and its test audit entries.
  await client.query(
    `
      DELETE FROM opossum_audit_log
      WHERE workspace_id = $1
        AND record_id = $2
    `,
    [workspaceId, recordId]
  );

  await client.query(
    `
      DELETE FROM opossum_records
      WHERE workspace_id = $1
        AND id = $2
    `,
    [workspaceId, recordId]
  );

  console.log("PASS: Removed temporary test data.");

  await client.query("ROLLBACK");
  transactionStarted = false;

  console.log("\nALL AUDIT LOGGING TESTS PASSED.");
  console.log("Temporary test data was rolled back.");
} catch (error) {
  if (transactionStarted) {
    await client.query("ROLLBACK").catch(() => {});
  }

  console.error("\nAUDIT LOGGING TEST FAILED.");
  console.error(error.message);

  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}