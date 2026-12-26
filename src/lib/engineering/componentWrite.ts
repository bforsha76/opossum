import "server-only";
import type { PoolClient } from "pg";
import { withTransaction } from "@/lib/database";
import { workspaceIdPattern } from "@/lib/authorization/workspaceSelection";
import { assertTransactionSession, requireTransactionAccess } from "@/lib/authorization/transactionAccess";
import { readComponentCommand, type ComponentCommand } from "./componentCommand";
import { ComponentError } from "./componentRegister";

type EventResult = {
  eventId: string;
  componentId: string;
  eventNo: number;
  revisionNo: number;
  kind: ComponentCommand["kind"];
};
export type ComponentWriteResult = EventResult & { replayed: boolean };

function authenticatedId(value: string): string {
  if (typeof value !== "string" || !workspaceIdPattern.test(value))
    throw new ComponentError("Authentication required.", 401);
  return value.toLowerCase();
}

// Use the same lock order as migration 080: transaction access, project,
// then the request-specific advisory lock inside the append trigger.
async function requireWritableProject(c: PoolClient, command: ComponentCommand) {
  const {rows} = await c.query<{ editable: boolean }>(`
    SELECT (p.status IN ('active','planning') AND p.workflow_stage='design'
      AND p.board_release IS NULL AND NOT EXISTS (
        SELECT 1 FROM public.knowledge_production_closeouts x
        WHERE x.workspace_id=p.workspace_id AND x.project_id=p.record_id)) AS editable
    FROM public.projects p
    JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
    WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'
      AND r.module_key='projects' AND r.record_type='project'
    FOR UPDATE OF p FOR SHARE OF r`, [command.workspaceId, command.projectId]);
  if (rows.length !== 1) throw new ComponentError("Project unavailable.", 404);
  if (rows[0].editable !== true)
    throw new ComponentError("Components can only be changed on active, unreleased Design projects.", 409);
}

function projectResult(row: EventResult, command: ComponentCommand, replayed: boolean): ComponentWriteResult {
  // Every event advances the event counter. Only technical revisions advance
  // the revision counter; archive and restore retain the exact prior revision.
  // Replay returns the original event counters even after later lifecycle changes.
  const revisionIncrement = command.kind === "register" || command.kind === "revise" ? 1 : 0;
  if (!workspaceIdPattern.test(row.eventId) ||
      row.componentId !== command.componentId || row.kind !== command.kind ||
      !Number.isInteger(row.eventNo) || row.eventNo <= 0 || row.eventNo > 2147483647 ||
      !Number.isInteger(row.revisionNo) || row.revisionNo <= 0 || row.revisionNo > row.eventNo ||
      row.eventNo !== command.payload.expectedEventNo + 1 ||
      row.revisionNo !== command.payload.expectedRevisionNo + revisionIncrement)
    throw new Error("Unexpected component append result.");
  return {
    eventId: row.eventId,
    componentId: row.componentId,
    eventNo: row.eventNo,
    revisionNo: row.revisionNo,
    kind: row.kind,
    replayed,
  };
}

async function append(c: PoolClient, command: ComponentCommand, actor: string, sessionId: string) {
  const payload = JSON.stringify(command.payload);
  const {workspaceId,projectId,componentId,requestId,kind}=command;

  // Exactly one event insert. Never use ON CONFLICT: migration 080 itself
  // returns no row on a verified replay and seals the event and any new technical evidence.
  // Actor/session come exclusively from trusted server authentication.
  const inserted = await c.query<EventResult>(`
    INSERT INTO public.engineering_component_events
      (workspace_id,project_id,component_id,request_id,kind,actor,session_check,command_payload)
    VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::uuid,$7::uuid,$8::jsonb)
    RETURNING event_id AS "eventId",component_id AS "componentId",
      event_no AS "eventNo",revision_no AS "revisionNo",kind`,
    [workspaceId,projectId,componentId,requestId,kind,actor,sessionId,payload]);

  if (inserted.rowCount === 1 && inserted.rows.length === 1)
    return projectResult(inserted.rows[0],command,false);
  if (inserted.rowCount !== 0 || inserted.rows.length !== 0)
    throw new Error("Unexpected component append row count.");

  // The trigger only skips an insert for an identical normalized request.
  // Confirm that original event by exact scoped identity and SQL normalization.
  // Do not look up the latest revision or retry the insert.
  const original = await c.query<EventResult>(`
    SELECT event_id AS "eventId",component_id AS "componentId",
      event_no AS "eventNo",revision_no AS "revisionNo",kind
    FROM public.engineering_component_events
    WHERE workspace_id=$1::uuid AND project_id=$2::uuid AND component_id=$3::uuid
      AND request_id=$4::uuid AND kind=$5::text AND actor=$6::uuid
      AND command_payload=public.engineering_component_normalize($5::text,$7::jsonb)`,
    [workspaceId,projectId,componentId,requestId,kind,actor,payload]);
  if (original.rowCount !== 1 || original.rows.length !== 1)
    throw new ComponentError("Component request conflict. Refresh component history.",409);
  return projectResult(original.rows[0],command,true);
}

/**
 * Register, revise, archive or restore using a server-validated user/session pair.
 * The HTTP adapter must authenticate independently before calling this service.
 * Migration 080 enforces technical validity, concurrency, authorization,
 * lifecycle and audit correspondence atomically. Database errors propagate
 * through the transaction helper for rollback and later safe HTTP mapping.
 */
export async function appendComponentCommand(value: unknown, userId: string, sessionId: string): Promise<ComponentWriteResult> {
  const actor=authenticatedId(userId), session=authenticatedId(sessionId);
  const command=readComponentCommand(value);

  return withTransaction(async c => {
    // The shared helper begins a transaction. Override isolation before
    // any authorization or other data query, irrespective of pool defaults.
    await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await requireTransactionAccess(c,{
      workspaceId:command.workspaceId,userId:actor,sessionId:session,
      allowedRoles:["owner","admin"],
    });
    await requireWritableProject(c,command);
    // Locks can take time to acquire.
    await assertTransactionSession(c,session,actor);
    const result=await append(c,command,actor,session);
    // Do not return a successful response if the session expired during the operation.
    // Throwing here rolls back any new event and trigger side effects.
    await assertTransactionSession(c,session,actor);
    return result;
  });
}
