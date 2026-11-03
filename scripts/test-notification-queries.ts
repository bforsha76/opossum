import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const workspaceId = "5f1aa8d6-b11a-48f9-a540-608f74e65a49";
const ownerUserId = "2257ee27-02cb-4c45-8b1c-bee66691f197";

const testKey = `notification-query-test-${randomUUID()}`;

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`FAIL: ${message}`);
  }

  console.log(`PASS: ${message}`);
}

async function runTests() {
      loadEnvConfig(process.cwd());

  const { db } = await import("../src/lib/db");
  const { createNotification } = await import(
    "../src/lib/notifications/notificationEngine"
  );

  const {
    getNotifications,
    getUnreadNotificationCount,
    markNotificationAsRead,
    dismissNotification,
    resolveNotification,
  } = await import("../src/lib/notifications/notificationQueries");
  console.log("\nOPOSSUM NOTIFICATION RETRIEVAL TEST\n");

  const notificationIds: string[] = [];

  try {
    // Verify the test user is an active workspace owner.
    const membership = await db.query(
      `
        SELECT 1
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

    // Create three notifications for retrieval tests.
    const first = await createNotification({
      workspaceId,
      createdBy: ownerUserId,
      category: "system",
      priority: "informational",
      title: "Retrieval test: unread",
      message: "Testing unread notification retrieval.",
      deduplicationKey: `${testKey}-1`,
      recipientUserIds: [ownerUserId],
    });

    notificationIds.push(first.id);

    const second = await createNotification({
      workspaceId,
      createdBy: ownerUserId,
      category: "project",
      priority: "warning",
      title: "Retrieval test: read",
      message: "Testing read notification retrieval.",
      deduplicationKey: `${testKey}-2`,
      recipientUserIds: [ownerUserId],
    });

    notificationIds.push(second.id);

    const third = await createNotification({
      workspaceId,
      createdBy: ownerUserId,
      category: "inventory",
      priority: "critical",
      title: "Retrieval test: dismiss",
      message: "Testing dismissed notification retrieval.",
      deduplicationKey: `${testKey}-3`,
      recipientUserIds: [ownerUserId],
    });

    notificationIds.push(third.id);

    // Test 1: Retrieve all three notifications.
    const allNotifications = await getNotifications({
      workspaceId,
      userId: ownerUserId,
      limit: 100,
    });

    assert(
      notificationIds.every((id) =>
        allNotifications.some((notification) => notification.id === id)
      ),
      "Retrieved all three test notifications."
    );

    // Test 2: Retrieve unread notifications.
    const unreadNotifications = await getNotifications({
      workspaceId,
      userId: ownerUserId,
      unreadOnly: true,
    });

    assert(
      unreadNotifications.some(
        (notification) => notification.id === first.id
      ),
      "Retrieved unread notifications."
    );

    // Test 3: Count unread notifications.
    const initialUnreadCount = await getUnreadNotificationCount(
      workspaceId,
      ownerUserId
    );

    assert(
      initialUnreadCount >= 3,
      "Counted unread notifications."
    );

    // Test 4: Mark one notification as read.
    const markedRead = await markNotificationAsRead(
      workspaceId,
      ownerUserId,
      second.id
    );

    assert(markedRead, "Marked notification as read.");

    const unreadAfterRead = await getNotifications({
      workspaceId,
      userId: ownerUserId,
      unreadOnly: true,
    });

    assert(
      !unreadAfterRead.some(
        (notification) => notification.id === second.id
      ),
      "Excluded the read notification from unread results."
    );

    // Test 5: Dismiss one notification.
    const dismissed = await dismissNotification(
      workspaceId,
      ownerUserId,
      third.id
    );

    assert(dismissed, "Dismissed notification for the recipient.");

    const afterDismissal = await getNotifications({
      workspaceId,
      userId: ownerUserId,
    });

    assert(
      !afterDismissal.some(
        (notification) => notification.id === third.id
      ),
      "Excluded the dismissed notification from retrieval."
    );

    // Test 6: Resolve one notification.
    const resolved = await resolveNotification(
      workspaceId,
      first.id
    );

    assert(resolved, "Resolved notification.");

    const afterResolution = await getNotifications({
      workspaceId,
      userId: ownerUserId,
    });

    assert(
      !afterResolution.some(
        (notification) => notification.id === first.id
      ),
      "Excluded the resolved notification from default results."
    );

    // Test 7: Confirm resolved notifications can be included.
    const includingResolved = await getNotifications({
      workspaceId,
      userId: ownerUserId,
      includeResolved: true,
    });

    assert(
      includingResolved.some(
        (notification) => notification.id === first.id
      ),
      "Retrieved resolved notifications when explicitly requested."
    );

    // Test 8: Verify category filtering.
    const projectNotifications = await getNotifications({
      workspaceId,
      userId: ownerUserId,
      category: "project",
      includeResolved: true,
    });

    assert(
      projectNotifications.some(
        (notification) => notification.id === second.id
      ),
      "Filtered notifications by category."
    );

    // Test 9: Verify priority filtering.
 const warningNotifications = await getNotifications({
  workspaceId,
  userId: ownerUserId,
  priority: "warning",
  includeResolved: true,
});

assert(
  warningNotifications.some(
    (notification) => notification.id === second.id
  ),
  "Filtered notifications by priority."
);

    // Test 10: Verify pagination.
    const paginatedNotifications = await getNotifications({
      workspaceId,
      userId: ownerUserId,
      includeResolved: true,
      limit: 1,
      offset: 0,
    });

    assert(
      paginatedNotifications.length === 1,
      "Applied notification pagination."
    );

    console.log("\nALL NOTIFICATION RETRIEVAL TESTS PASSED\n");
  } finally {
    // Clean up only the test notifications created by this run.
    await db.query(
      `
        DELETE FROM opossum_notifications
        WHERE workspace_id = $1
          AND id = ANY($2::uuid[])
      `,
      [workspaceId, notificationIds]
    );
  }
}

runTests().catch((error) => {
  console.error("\nNOTIFICATION RETRIEVAL TEST FAILED:\n", error);
  process.exitCode = 1;
});