import { db } from "../db";

import type {
  Notification,
  NotificationCategory,
  NotificationPriority,
} from "./notificationEngine";

export interface NotificationFilters {
  workspaceId: string;
  userId: string;
  category?: NotificationCategory;
  priority?: NotificationPriority;
  unreadOnly?: boolean;
  includeResolved?: boolean;
  limit?: number;
  offset?: number;
}

export interface UserNotification extends Notification {
  delivered_at: Date;
  read_at: Date | null;
  dismissed_at: Date | null;
}

export async function getNotifications(
  filters: NotificationFilters
): Promise<UserNotification[]> {
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);
  const offset = Math.max(filters.offset ?? 0, 0);

  const conditions: string[] = [
    "r.workspace_id = $1",
    "r.user_id = $2",
    "r.dismissed_at IS NULL",
  ];

  const values: unknown[] = [
    filters.workspaceId,
    filters.userId,
  ];

  if (filters.category) {
    values.push(filters.category);
    conditions.push(`n.category = $${values.length}`);
  }

  if (filters.priority) {
    values.push(filters.priority);
    conditions.push(`n.priority = $${values.length}`);
  }

  if (filters.unreadOnly) {
    conditions.push("r.read_at IS NULL");
  }

  if (!filters.includeResolved) {
    conditions.push("n.resolved_at IS NULL");
  }

  values.push(limit);
  const limitPosition = values.length;

  values.push(offset);
  const offsetPosition = values.length;

  const result = await db.query<UserNotification>(
    `
      SELECT
        n.*,
        r.delivered_at,
        r.read_at,
        r.dismissed_at
      FROM opossum_notifications n
      INNER JOIN opossum_notification_recipients r
        ON r.notification_id = n.id
        AND r.workspace_id = n.workspace_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT $${limitPosition}
      OFFSET $${offsetPosition}
    `,
    values
  );

  return result.rows;
}

export async function getUnreadNotificationCount(
  workspaceId: string,
  userId: string
): Promise<number> {
  const result = await db.query<{ count: string }>(
    `
      SELECT COUNT(*) AS count
      FROM opossum_notification_recipients r
      INNER JOIN opossum_notifications n
        ON n.id = r.notification_id
        AND n.workspace_id = r.workspace_id
      WHERE r.workspace_id = $1
        AND r.user_id = $2
        AND r.read_at IS NULL
        AND r.dismissed_at IS NULL
        AND n.resolved_at IS NULL
    `,
    [workspaceId, userId]
  );

  return Number(result.rows[0]?.count ?? 0);
}

export async function markNotificationAsRead(
  workspaceId: string,
  userId: string,
  notificationId: string
): Promise<boolean> {
  const result = await db.query(
    `
      UPDATE opossum_notification_recipients
      SET read_at = COALESCE(read_at, NOW())
      WHERE workspace_id = $1
        AND user_id = $2
        AND notification_id = $3
        AND dismissed_at IS NULL
      RETURNING id
    `,
    [workspaceId, userId, notificationId]
  );

  return result.rowCount === 1;
}

export async function dismissNotification(
  workspaceId: string,
  userId: string,
  notificationId: string
): Promise<boolean> {
  const result = await db.query(
    `
      UPDATE opossum_notification_recipients
      SET dismissed_at = COALESCE(dismissed_at, NOW())
      WHERE workspace_id = $1
        AND user_id = $2
        AND notification_id = $3
      RETURNING id
    `,
    [workspaceId, userId, notificationId]
  );

  return result.rowCount === 1;
}

export async function resolveNotification(
  workspaceId: string,
  notificationId: string
): Promise<boolean> {
  const result = await db.query(
    `
      UPDATE opossum_notifications
      SET resolved_at = COALESCE(resolved_at, NOW())
      WHERE workspace_id = $1
        AND id = $2
      RETURNING id
    `,
    [workspaceId, notificationId]
  );

  return result.rowCount === 1;
}