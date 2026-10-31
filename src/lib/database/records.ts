import type { PoolClient } from "pg";
import { db } from "../db";
import { withTransaction } from "../database";
export interface CreateAuditEntryInput {
  workspaceId: string;
  actorUserId?: string | null;
  recordId?: string | null;
  moduleKey?: string | null;
  action: string;
  previousData?: Record<string, unknown> | null;
  newData?: Record<string, unknown> | null;
}

export type RecordLifecycleStatus =
  | "active"
  | "archived"
  | "deleted";

export interface OpossumRecord {
  id: string;
  workspace_id: string;
  module_key: string;
  record_type: string;
  lifecycle_status: RecordLifecycleStatus;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
  deleted_at: Date | null;
}

export interface CreateRecordInput {
  workspaceId: string;
  moduleKey: string;
  recordType: string;
  createdBy?: string | null;
}

/**
 * Creates a central Opossum record.
 */
export async function createRecord(
  input: CreateRecordInput
): Promise<OpossumRecord> {
  return withTransaction(async (client: PoolClient) => {
    const result = await client.query<OpossumRecord>(
      `
        INSERT INTO opossum_records (
          workspace_id,
          module_key,
          record_type,
          created_by
        )
        VALUES ($1, $2, $3, $4)
        RETURNING *
      `,
      [
        input.workspaceId,
        input.moduleKey,
        input.recordType,
        input.createdBy ?? null,
      ]
    );

    return result.rows[0];
  });
}

/**
 * Retrieves a central record by its ID and workspace.
 * Archived and deleted records are excluded by default.
 */
export async function getRecord(
  workspaceId: string,
  recordId: string,
  includeInactive = false
): Promise<OpossumRecord | null> {
  const result = await db.query<OpossumRecord>(
    `
      SELECT *
      FROM opossum_records
      WHERE workspace_id = $1
        AND id = $2
        ${includeInactive ? "" : "AND lifecycle_status = 'active'"}
      LIMIT 1
    `,
    [workspaceId, recordId]
  );

  return result.rows[0] ?? null;
}
/**
 * Archives an active record and creates an audit entry.
 * Both operations succeed or fail together.
 */
export async function archiveRecord(
  workspaceId: string,
  recordId: string,
  actorUserId?: string | null
): Promise<OpossumRecord | null> {
  return withTransaction(async (client: PoolClient) => {
    const previousResult = await client.query<OpossumRecord>(
      `
        SELECT *
        FROM opossum_records
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'active'
        FOR UPDATE
      `,
      [workspaceId, recordId]
    );

    const previousRecord = previousResult.rows[0];

    if (!previousRecord) {
      return null;
    }

    const result = await client.query<OpossumRecord>(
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

    const archivedRecord = result.rows[0];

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
        actorUserId ?? null,
        recordId,
        archivedRecord.module_key,
        "record.archived",
        JSON.stringify(previousRecord),
        JSON.stringify(archivedRecord),
      ]
    );

    return archivedRecord;
  });
}

/**
 * Restores an archived record and creates an audit entry.
 * Both operations succeed or fail together.
 */
export async function restoreRecord(
  workspaceId: string,
  recordId: string,
  actorUserId?: string | null
): Promise<OpossumRecord | null> {
  return withTransaction(async (client: PoolClient) => {
    const previousResult = await client.query<OpossumRecord>(
      `
        SELECT *
        FROM opossum_records
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'archived'
        FOR UPDATE
      `,
      [workspaceId, recordId]
    );

    const previousRecord = previousResult.rows[0];

    if (!previousRecord) {
      return null;
    }

    const result = await client.query<OpossumRecord>(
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

    const restoredRecord = result.rows[0];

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
        actorUserId ?? null,
        recordId,
        restoredRecord.module_key,
        "record.restored",
        JSON.stringify(previousRecord),
        JSON.stringify(restoredRecord),
      ]
    );

    return restoredRecord;
  });
}
/**
 * Creates an audit entry for a business record operation.
 */
export async function createAuditEntry(
  input: CreateAuditEntryInput
): Promise<void> {
  await db.query(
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
      input.workspaceId,
      input.actorUserId ?? null,
      input.recordId ?? null,
      input.moduleKey ?? null,
      input.action,
      input.previousData
        ? JSON.stringify(input.previousData)
        : null,
      input.newData
        ? JSON.stringify(input.newData)
        : null,
    ]
  );
}
/**
 * Permanently deletes an archived record.
 *
 * Deletion is blocked if relationships still reference the record.
 * The audit entry and deletion occur in the same transaction.
 */
export async function permanentlyDeleteRecord(
  workspaceId: string,
  recordId: string,
  actorUserId?: string | null
): Promise<boolean> {
  return withTransaction(async (client: PoolClient) => {
    // 1. Retrieve and lock the archived record.
    const recordResult = await client.query<OpossumRecord>(
      `
        SELECT *
        FROM opossum_records
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'archived'
        FOR UPDATE
      `,
      [workspaceId, recordId]
    );

    const record = recordResult.rows[0];

    if (!record) {
      return false;
    }

    // 2. Check whether relationships still reference this record.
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
      [workspaceId, recordId]
    );

    if (relationshipResult.rows[0].has_relationships) {
      throw new Error(
        "Cannot permanently delete this record while relationships still exist."
      );
    }

    // 3. Record the deletion before removing the record.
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
        workspaceId,
        actorUserId ?? null,
        record.id,
        record.module_key,
        "record.permanently_deleted",
        JSON.stringify(record),
      ]
    );

    // 4. Permanently delete the archived record.
    await client.query(
      `
        DELETE FROM opossum_records
        WHERE workspace_id = $1
          AND id = $2
          AND lifecycle_status = 'archived'
      `,
      [workspaceId, recordId]
    );

    return true;
  });
}