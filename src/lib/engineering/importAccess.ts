import "server-only";
import type { PoolClient } from "pg";
import { withTransaction } from "@/lib/database";
import { TransactionAccessError, assertTransactionSession, requireTransactionAccess } from "@/lib/authorization/transactionAccess";
import { ImportError } from "./importContract";
import type { ImportScope, ImportStatus } from "./importContract";
import { readImportUuid } from "./importCommand";

export type ImportIdentity = { actor: string; sessionId: string };

/** Identities are supplied ONLY by the HTTP adapter's validated server session. */
export function authenticatedImportIdentity(userId: string, sessionId: string): ImportIdentity {
  try { return {actor:readImportUuid(userId),sessionId:readImportUuid(sessionId)}; }
  catch { throw new ImportError(401); }
}

/** Fixed error mapping; never return/log raw SQL, detail, constraint, payload or credential. */
function safeFailure(error: unknown): ImportError {
  if (error instanceof ImportError) return error;
  if (error instanceof TransactionAccessError) return new ImportError(error.status);
  const code = error && typeof error === "object" ? (error as {code?:unknown}).code : undefined;
  let status: ImportStatus = 500;
  if (code === "42501") status = 403;
  // Migration 081 uses these codes for stale sequences, request collisions,
  // incompatible file claims, revision/lifecycle and evidence conflicts.
  else if (code === "40001" || code === "40P01" || code === "23505" ||
           code === "23514" || code === "55000") status = 409;
  // Schema not yet deployed, lock/connection failure or query cancellation.
  else if (typeof code === "string" && (
    /^08[0-9A-Z]{3}$/.test(code) ||
    ["42P01","42703","42883","55P03","57014","57P01","57P02","57P03","53300",
     "ECONNREFUSED","ECONNRESET","ETIMEDOUT","EPIPE","ENOTFOUND"].includes(code))) status = 503;
  return new ImportError(status);
}

/** One transaction per request. No retries or fallback to another database. */
export async function withImportTransaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
  try {
    return await withTransaction(async client => {
      await client.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      return operation(client);
    });
  } catch (error) {
    // The shared transaction helper has already attempted rollback/release.
    throw safeFailure(error);
  }
}

/** Lock ordering matches the existing engineering register and migration 081. */
export async function authorizeImportProject(
  client: PoolClient, scope: ImportScope, identity: ImportIdentity, write: boolean
): Promise<boolean> {
  await requireTransactionAccess(client,{
    workspaceId:scope.workspaceId,userId:identity.actor,sessionId:identity.sessionId,
    allowedRoles:write ? ["owner","admin"] : ["owner","admin","manager","member","viewer"],
  });
  const sql = `
    SELECT (wm.role IN ('owner','admin') AND p.status IN ('active','planning')
      AND p.workflow_stage='design' AND p.board_release IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.knowledge_production_closeouts x
        WHERE x.workspace_id=p.workspace_id AND x.project_id=p.record_id)) AS editable
    FROM public.projects p
    JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
    JOIN public.workspace_members wm ON wm.workspace_id=p.workspace_id
      AND wm.user_id=$3::uuid AND wm.status='active'
    WHERE p.workspace_id=$1::uuid AND p.record_id=$2::uuid AND r.lifecycle_status='active'
      AND r.module_key='projects' AND r.record_type='project'
    ${write ? "FOR UPDATE OF p FOR SHARE OF r" : "FOR SHARE OF p,r"}`;
  const result = await client.query<{editable:boolean}>(sql,[scope.workspaceId,scope.projectId,identity.actor]);
  if (result.rowCount === 0 && result.rows.length === 0) throw new ImportError(404);
  if (result.rowCount !== 1 || result.rows.length !== 1 || typeof result.rows[0].editable !== "boolean")
    throw new ImportError(500);
  if (write && !result.rows[0].editable) throw new ImportError(409);
  await assertTransactionSession(client,identity.sessionId,identity.actor);
  return result.rows[0].editable;
}

export async function recheckImportSession(client: PoolClient, identity: ImportIdentity): Promise<void> {
  await assertTransactionSession(client,identity.sessionId,identity.actor);
}
