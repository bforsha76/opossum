import "server-only";

import type { PoolClient } from "pg";
import { selectedWorkspaceId } from "./workspaceSelection";

import type {
  WorkspaceRole,
} from "@/lib/authorization/workspaceAccess";

export class TransactionAccessError extends Error {

  readonly status: 401 | 403;

  constructor(
    status: 401 | 403,
    message: string
  ) {

    super(message);

    this.name = "TransactionAccessError";

    this.status = status;

  }
}

export interface TransactionAccessInput {

  workspaceId: string;

  userId: string;

  sessionId: string;

  allowedRoles: readonly WorkspaceRole[];

}


// ============================================================
// SESSION VALIDATION
// ============================================================

export async function assertTransactionSession(
  client: PoolClient,
  sessionId: string,
  userId: string
): Promise<void> {

  const result = await client.query<{
    valid: boolean;
  }>(
    `
      SELECT (
        revoked_at IS NULL
        AND expires_at > clock_timestamp()
      ) AS valid

      FROM public.user_sessions

      WHERE id = $1::uuid
        AND user_id = $2::uuid

      FOR SHARE
    `,
    [sessionId, userId]
  );

  if (
    result.rowCount !== 1 ||
    result.rows[0].valid !== true
  ) {

    throw new TransactionAccessError(
      401,
      "Your session is no longer valid. Please sign in again."
    );

  }
}


// ============================================================
// TRANSACTION-LEVEL WORKSPACE AUTHORIZATION
// ============================================================

export async function requireTransactionAccess(
  client: PoolClient,
  input: TransactionAccessInput
): Promise<void> {

  // Session identity must originate from server authentication.

  await assertTransactionSession(
    client,
    input.sessionId,
    input.userId
  );

  const selected = await selectedWorkspaceId(input.userId, input.sessionId, client);
  if (selected !== input.workspaceId.toLowerCase()) {
    throw new TransactionAccessError(403, "Workspace changed. Reload before continuing.");
  }

  const result = await client.query(
    `
      SELECT wm.id

      FROM public.workspace_members AS wm

      INNER JOIN public.workspaces AS w
        ON w.id = wm.workspace_id

      INNER JOIN public.users AS u
        ON u.id = wm.user_id

      WHERE wm.workspace_id = $1::uuid
        AND wm.user_id = $2::uuid
        AND wm.status = 'active'
        AND w.status = 'active'
        AND u.status = 'active'
        AND wm.role = ANY($3::varchar[])

      FOR SHARE OF wm, w, u
    `,
    [
      input.workspaceId,
      input.userId,
      [...input.allowedRoles],
    ]
  );

  if (result.rowCount !== 1) {

    throw new TransactionAccessError(
      403,
      "Your workspace permissions do not allow this operation."
    );

  }

  // Authorization locks may have taken time to acquire.

  await assertTransactionSession(
    client,
    input.sessionId,
    input.userId
  );

}