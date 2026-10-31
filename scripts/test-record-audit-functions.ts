import { loadEnvConfig } from "@next/env";

async function runTest(): Promise<void> {
  // Load environment variables before importing database modules.
  loadEnvConfig(process.cwd());

  const {
    createRecord,
    archiveRecord,
    restoreRecord,
    permanentlyDeleteRecord,
  } = await import("../src/lib/database/records");

  const { db } = await import("../src/lib/db");

  const workspaceId = "5f1aa8d6-b11a-48f9-a540-608f74e65a49";
  const actorUserId = "2257ee27-02cb-4c45-8b1c-bee66691f197";

  let recordId: string | null = null;

  function assert(condition: boolean, message: string): void {
    if (!condition) {
      throw new Error(message);
    }

    console.log(`PASS: ${message}`);
  }

  try {
    console.log("\nOPOSSUM RECORD AUDIT FUNCTION TEST\n");

    // 1. Create a temporary record.
    const record = await createRecord({
      workspaceId,
      moduleKey: "core",
      recordType: "audit_function_test",
      createdBy: actorUserId,
    });

    recordId = record.id;

    console.log(`PASS: Created test record: ${recordId}`);

    // 2. Archive using the actual Opossum function.
    const archived = await archiveRecord(
      workspaceId,
      recordId,
      actorUserId
    );

    assert(
      archived?.lifecycle_status === "archived",
      "Archived record using archiveRecord()."
    );

    // 3. Verify archive audit entry.
    const archiveAudit = await db.query(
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
      "Archive function created exactly one audit entry."
    );

    assert(
      archiveAudit.rows[0].previous_data.lifecycle_status === "active" &&
        archiveAudit.rows[0].new_data.lifecycle_status === "archived",
      "Archive audit contains correct before-and-after states."
    );

    assert(
      archiveAudit.rows[0].actor_user_id === actorUserId,
      "Archive audit identifies the acting user."
    );

    // 4. Restore using the actual Opossum function.
    const restored = await restoreRecord(
      workspaceId,
      recordId,
      actorUserId
    );

    assert(
      restored?.lifecycle_status === "active",
      "Restored record using restoreRecord()."
    );

    // 5. Verify restore audit entry.
    const restoreAudit = await db.query(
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
      "Restore function created exactly one audit entry."
    );

    assert(
      restoreAudit.rows[0].previous_data.lifecycle_status === "archived" &&
        restoreAudit.rows[0].new_data.lifecycle_status === "active",
      "Restore audit contains correct before-and-after states."
    );

    assert(
      restoreAudit.rows[0].actor_user_id === actorUserId,
      "Restore audit identifies the acting user."
    );

    // 6. Archive again and permanently delete.
    const archivedAgain = await archiveRecord(
      workspaceId,
      recordId,
      actorUserId
    );

    assert(
      archivedAgain?.lifecycle_status === "archived",
      "Re-archived test record before cleanup."
    );

    const deleted = await permanentlyDeleteRecord(
      workspaceId,
      recordId,
      actorUserId
    );

    assert(
      deleted,
      "Permanently deleted test record through Opossum."
    );

    recordId = null;

    console.log("\nALL RECORD AUDIT FUNCTION TESTS PASSED.");
  } finally {
    // Safety cleanup if the test fails before permanent deletion.
    if (recordId) {
      await db.query(
        `
          UPDATE opossum_records
          SET lifecycle_status = 'archived',
              archived_at = NOW(),
              updated_at = NOW()
          WHERE workspace_id = $1
            AND id = $2
            AND lifecycle_status = 'active'
        `,
        [workspaceId, recordId]
      );

      await permanentlyDeleteRecord(
        workspaceId,
        recordId,
        actorUserId
      );
    }

    await db.end();
  }
}

runTest().catch((error: unknown) => {
  console.error("\nRECORD AUDIT FUNCTION TEST FAILED.");

  console.error(
    error instanceof Error ? error.message : error
  );

  process.exitCode = 1;
});