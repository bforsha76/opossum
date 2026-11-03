import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

import { db } from "../src/lib/db";
import { createNotification } from "../src/lib/notifications/notificationEngine";

const workspaceId = "5f1aa8d6-b11a-48f9-a540-608f74e65a49";
const ownerUserId = "2257ee27-02cb-4c45-8b1c-bee66691f197";

const testKey = `notification-test-${randomUUID()}`;
const rollbackKey = `${testKey}-rollback`;
const invalidUserId = randomUUID();

function assert(condition: boolean, message: string) {
if (!condition) {
throw new Error(`FAIL: ${message}`);
}

console.log(`PASS: ${message}`);
}

async function runTests() {
console.log("\nOPOSSUM NOTIFICATION ENGINE TEST\n");

try {
const membership = await db.query(
`         SELECT 1
        FROM workspace_members
        WHERE workspace_id = $1
          AND user_id = $2
          AND role = 'owner'
          AND status = 'active'
      `,
[workspaceId, ownerUserId]
);

assert(
  membership.rowCount === 1,
  "Found active Fibonatree workspace owner."
);

// Test 1: Create a notification.
const first = await createNotification({
  workspaceId,
  createdBy: ownerUserId,
  category: "system",
  priority: "informational",
  title: "Notification engine test",
  message: "Testing Opossum notification creation.",
  deduplicationKey: testKey,
  recipientUserIds: [ownerUserId],
});

assert(
  first.workspace_id === workspaceId,
  "Created notification in the correct workspace."
);

assert(
  first.deduplication_key === testKey,
  "Saved the notification deduplication key."
);

// Test 2: Verify recipient assignment.
const recipientResult = await db.query(
  `
    SELECT *
    FROM opossum_notification_recipients
    WHERE notification_id = $1
      AND user_id = $2
  `,
  [first.id, ownerUserId]
);

assert(
  recipientResult.rowCount === 1,
  "Assigned notification to the workspace owner."
);

// Test 3: Attempt duplicate notification creation.
const duplicate = await createNotification({
  workspaceId,
  createdBy: ownerUserId,
  category: "system",
  priority: "warning",
  title: "Duplicate notification test",
  message: "This should reuse the existing notification.",
  deduplicationKey: testKey,
  recipientUserIds: [ownerUserId, ownerUserId],
});

assert(
  duplicate.id === first.id,
  "Reused the existing unresolved notification."
);

// Test 4: Verify duplicate recipient prevention.
const duplicateRecipientResult = await db.query(
  `
    SELECT COUNT(*)::int AS count
    FROM opossum_notification_recipients
    WHERE notification_id = $1
      AND user_id = $2
  `,
  [first.id, ownerUserId]
);

assert(
  duplicateRecipientResult.rows[0].count === 1,
  "Prevented duplicate recipient assignments."
);

// Test 5: Force recipient assignment failure.
let rollbackFailedAsExpected = false;

try {
  await createNotification({
    workspaceId,
    createdBy: ownerUserId,
    category: "system",
    priority: "warning",
    title: "Rollback test",
    message: "This notification should not persist.",
    deduplicationKey: rollbackKey,
    recipientUserIds: [invalidUserId],
  });
} catch {
  rollbackFailedAsExpected = true;
}

assert(
  rollbackFailedAsExpected,
  "Rejected an invalid notification recipient."
);

// Verify that the failed transaction left no notification behind.
const rollbackResult = await db.query(
  `
    SELECT 1
    FROM opossum_notifications
    WHERE workspace_id = $1
      AND deduplication_key = $2
  `,
  [workspaceId, rollbackKey]
);

assert(
  rollbackResult.rowCount === 0,
  "Rolled back notification creation after recipient failure."
);

console.log("\nALL NOTIFICATION TESTS PASSED\n");


} finally {
// Remove only notifications created by this test.
await db.query(
`         DELETE FROM opossum_notifications
        WHERE workspace_id = $1
          AND deduplication_key = ANY($2::text[])
      `,
[workspaceId, [testKey, rollbackKey]]
);
}
}

runTests()
  .catch((error) => {
    console.error("\nNOTIFICATION TEST FAILED:\n", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });

