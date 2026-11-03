import { withTransaction } from "../database";

export type NotificationCategory =
| "task"
| "project"
| "inventory"
| "supplier"
| "estimate"
| "approval"
| "system";

export type NotificationPriority =
| "informational"
| "warning"
| "critical";

export interface CreateNotificationInput {
workspaceId: string;
createdBy?: string | null;
moduleKey?: string | null;
category: NotificationCategory;
priority: NotificationPriority;
title: string;
message: string;
relatedRecordId?: string | null;
actionUrl?: string | null;
deduplicationKey?: string | null;
recipientUserIds: string[];
}

export interface Notification {
id: string;
workspace_id: string;
created_by: string | null;
module_key: string | null;
category: NotificationCategory;
priority: NotificationPriority;
title: string;
message: string;
related_record_id: string | null;
action_url: string | null;
deduplication_key: string | null;
created_at: Date;
resolved_at: Date | null;
}

export async function createNotification(
input: CreateNotificationInput
): Promise<Notification> {
const recipientUserIds = [...new Set(input.recipientUserIds)];

if (recipientUserIds.length === 0) {
throw new Error("At least one notification recipient is required.");
}

if (!input.title.trim()) {
throw new Error("Notification title is required.");
}

if (!input.message.trim()) {
throw new Error("Notification message is required.");
}

return withTransaction(async (client) => {
const insertResult = await client.query<Notification>(
`         INSERT INTO opossum_notifications (
          workspace_id,
          created_by,
          module_key,
          category,
          priority,
          title,
          message,
          related_record_id,
          action_url,
          deduplication_key
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (workspace_id, deduplication_key)
        WHERE resolved_at IS NULL
          AND deduplication_key IS NOT NULL
        DO NOTHING
        RETURNING *;
      `,
[
input.workspaceId,
input.createdBy ?? null,
input.moduleKey ?? null,
input.category,
input.priority,
input.title.trim(),
input.message.trim(),
input.relatedRecordId ?? null,
input.actionUrl ?? null,
input.deduplicationKey ?? null,
]
);

let notification = insertResult.rows[0];

if (!notification && input.deduplicationKey) {
  const existingResult = await client.query<Notification>(
    `
      SELECT *
      FROM opossum_notifications
      WHERE workspace_id = $1
        AND deduplication_key = $2
        AND resolved_at IS NULL
      FOR UPDATE;
    `,
    [input.workspaceId, input.deduplicationKey]
  );

  notification = existingResult.rows[0];
}

if (!notification) {
  throw new Error("Unable to create or retrieve notification.");
}

await client.query(
  `
    INSERT INTO opossum_notification_recipients (
      notification_id,
      workspace_id,
      user_id
    )
    SELECT
      $1,
      $2,
      recipient_id
    FROM UNNEST($3::uuid[]) AS recipient_id
    ON CONFLICT (notification_id, user_id)
    DO NOTHING;
  `,
  [
    notification.id,
    input.workspaceId,
    recipientUserIds,
  ]
);

return notification;

});
}
