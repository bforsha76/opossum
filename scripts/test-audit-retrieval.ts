import { loadEnvConfig } from "@next/env";
import { randomUUID } from "node:crypto";

async function runTest(): Promise<void> {
  loadEnvConfig(process.cwd());

  const {
    getAuditHistory,
    getRecordAuditHistory,
    getAuditEntry,
    getAuditHistoryCount,
  } = await import("../src/lib/database/audit");

  const { db } = await import("../src/lib/db");

  const workspaceId = "5f1aa8d6-b11a-48f9-a540-608f74e65a49";
  const otherWorkspaceId = randomUUID();

  function assert(condition: boolean, message: string): void {
    if (!condition) {
      throw new Error(message);
    }

    console.log(`PASS: ${message}`);
  }

  try {
    console.log("\nOPOSSUM AUDIT RETRIEVAL TEST\n");

    // 1. Retrieve workspace activity.
    const history = await getAuditHistory(workspaceId);

    assert(
      history.length > 0,
      "Retrieved existing workspace audit history."
    );

    assert(
      history.every((entry) => entry.workspace_id === workspaceId),
      "All returned entries belong to the requested workspace."
    );

    // 2. Verify chronological ordering.
    const correctlyOrdered = history.every((entry, index) => {
      if (index === 0) return true;

      const previous = history[index - 1];

      const previousTime = new Date(previous.created_at).getTime();
      const currentTime = new Date(entry.created_at).getTime();

if (previousTime < currentTime) return false;
      if (
        previousTime === currentTime &&
        previous.id < entry.id
      ) {
        return false;
      }

      return true;
    });

    assert(
      correctlyOrdered,
      "Audit history is ordered newest first."
    );

    // 3. Verify pagination.
    const firstPage = await getAuditHistory(workspaceId, {
      limit: 1,
      offset: 0,
    });

    assert(
      firstPage.length === 1,
      "Pagination returns exactly one entry when requested."
    );

    const secondPage = await getAuditHistory(workspaceId, {
      limit: 1,
      offset: 1,
    });

    assert(
      secondPage.length <= 1,
      "Pagination respects the requested result limit."
    );

    if (secondPage.length === 1) {
      assert(
        firstPage[0].id !== secondPage[0].id,
        "Consecutive pages do not repeat the same entry."
      );
    }

    // 4. Verify total activity count.
    const totalCount = await getAuditHistoryCount(workspaceId);

    assert(
      totalCount >= history.length,
      "Audit count includes the retrieved history."
    );

    // 5. Find an entry associated with a record.
    const recordEntry = history.find(
      (entry) => entry.record_id !== null
    );

    if (!recordEntry) {
      throw new Error(
        "No audit entry associated with a record was found."
      );
    }

    console.log(
      "PASS: Found an audit entry associated with a record."
    );

    // 6. Retrieve the selected record's history.
    const recordHistory = await getRecordAuditHistory(
      workspaceId,
      recordEntry.record_id!
    );

    assert(
      recordHistory.length > 0,
      "Retrieved audit history for an individual record."
    );

    assert(
      recordHistory.every(
        (entry) =>
          entry.workspace_id === workspaceId &&
          entry.record_id === recordEntry.record_id
      ),
      "Record history contains only the requested record."
    );

    // 7. Retrieve one specific audit entry.
    const selectedEntry = await getAuditEntry(
      workspaceId,
      recordEntry.id
    );

    assert(
      selectedEntry?.id === recordEntry.id,
      "Retrieved an individual audit entry by ID."
    );

    // 8. Verify module filtering.
    if (recordEntry.module_key) {
      const moduleHistory = await getAuditHistory(workspaceId, {
        moduleKey: recordEntry.module_key,
      });

      assert(
        moduleHistory.length > 0 &&
          moduleHistory.every(
            (entry) => entry.module_key === recordEntry.module_key
          ),
        "Module filtering returns only matching entries."
      );
    }

    // 9. Verify action filtering.
    const actionHistory = await getAuditHistory(workspaceId, {
      action: recordEntry.action,
    });

    assert(
      actionHistory.length > 0 &&
        actionHistory.every(
          (entry) => entry.action === recordEntry.action
        ),
      "Action filtering returns only matching entries."
    );

    // 10. Verify workspace isolation.
    const isolatedHistory = await getAuditHistory(otherWorkspaceId);

    assert(
      isolatedHistory.length === 0,
      "A different workspace cannot retrieve this workspace's history."
    );

    const isolatedEntry = await getAuditEntry(
      otherWorkspaceId,
      recordEntry.id
    );

    assert(
      isolatedEntry === null,
      "A different workspace cannot retrieve an individual audit entry."
    );

    console.log("\nALL AUDIT RETRIEVAL TESTS PASSED.");
  } finally {
    await db.end();
  }
}

runTest().catch((error: unknown) => {
  console.error("\nAUDIT RETRIEVAL TEST FAILED.");

  console.error(
    error instanceof Error ? error.message : error
  );

  process.exitCode = 1;
});