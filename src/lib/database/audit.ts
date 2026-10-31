import { db } from "../db";

/**
 * Represents an individual Opossum audit event.
 */
export interface AuditEntry {
  id: string;
  workspace_id: string;
  actor_user_id: string | null;
  record_id: string | null;
  module_key: string | null;
  action: string;
  previous_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  created_at: Date;
}

/**
 * Optional filters for retrieving audit history.
 */
export interface AuditHistoryFilters {
  moduleKey?: string;
  action?: string;
  actorUserId?: string;
  recordId?: string;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
}

/**
 * Builds parameterized SQL conditions.
 * Workspace isolation is always enforced.
 */
function buildAuditConditions(
  workspaceId: string,
  filters: AuditHistoryFilters = {}
): { conditions: string[]; values: unknown[] } {
  const conditions = ["workspace_id = $1"];
  const values: unknown[] = [workspaceId];

  function addCondition(
    column: string,
    value: unknown,
    operator = "="
  ): void {
    values.push(value);
    conditions.push(`${column} ${operator} $${values.length}`);
  }

  if (filters.moduleKey) {
    addCondition("module_key", filters.moduleKey);
  }

  if (filters.action) {
    addCondition("action", filters.action);
  }

  if (filters.actorUserId) {
    addCondition("actor_user_id", filters.actorUserId);
  }

  if (filters.recordId) {
    addCondition("record_id", filters.recordId);
  }

  if (filters.startDate) {
    addCondition("created_at", filters.startDate, ">=");
  }

  if (filters.endDate) {
    addCondition("created_at", filters.endDate, "<=");
  }

  return { conditions, values };
}

/**
 * Retrieves workspace audit history.
 *
 * Newest activity appears first.
 * Results are paginated and workspace-scoped.
 */
export async function getAuditHistory(
  workspaceId: string,
  filters: AuditHistoryFilters = {}
): Promise<AuditEntry[]> {
  const { conditions, values } = buildAuditConditions(
    workspaceId,
    filters
  );

  const limit = Math.min(
    Math.max(Math.floor(filters.limit ?? 50), 1),
    100
  );

  const offset = Math.max(
    Math.floor(filters.offset ?? 0),
    0
  );

  values.push(limit);
  const limitParameter = `$${values.length}`;

  values.push(offset);
  const offsetParameter = `$${values.length}`;

  const result = await db.query<AuditEntry>(
    `
      SELECT *
      FROM opossum_audit_log
      WHERE ${conditions.join(" AND ")}
      ORDER BY created_at DESC, id DESC
      LIMIT ${limitParameter}
      OFFSET ${offsetParameter}
    `,
    values
  );

  return result.rows;
}

/**
 * Retrieves the complete audit history for one record.
 */
export async function getRecordAuditHistory(
  workspaceId: string,
  recordId: string,
  filters: Omit<AuditHistoryFilters, "recordId"> = {}
): Promise<AuditEntry[]> {
  return getAuditHistory(workspaceId, {
    ...filters,
    recordId,
  });
}

/**
 * Retrieves one specific audit entry.
 */
export async function getAuditEntry(
  workspaceId: string,
  auditEntryId: string
): Promise<AuditEntry | null> {
  const result = await db.query<AuditEntry>(
    `
      SELECT *
      FROM opossum_audit_log
      WHERE workspace_id = $1
        AND id = $2
      LIMIT 1
    `,
    [workspaceId, auditEntryId]
  );

  return result.rows[0] ?? null;
}

/**
 * Counts audit entries matching the supplied filters.
 */
export async function getAuditHistoryCount(
  workspaceId: string,
  filters: AuditHistoryFilters = {}
): Promise<number> {
  const { conditions, values } = buildAuditConditions(
    workspaceId,
    filters
  );

  const result = await db.query<{ count: string }>(
    `
      SELECT COUNT(*) AS count
      FROM opossum_audit_log
      WHERE ${conditions.join(" AND ")}
    `,
    values
  );

  return Number(result.rows[0].count);
}