import "server-only";
import { AiContextError, parseAiContextIdentity } from "../context/contracts";
import type { AiContextAccess } from "../context/contracts";
import { readContextAccess, withContextReadOnly } from "../context/postgres";
import type { AiContextClient, AiContextPool } from "../context/postgres";
import { boundedList, distinct, record, uuid } from "../registry/metadata";
import { parseReadToolCall, SYNTHETIC_TOOL_POLICY_VERSION, READ_TOOL_LIMITS } from "./catalog";
import type { ReadToolCall, ReadToolDescriptor } from "./catalog";
import { runReadAdapter, ReadToolAdapterError } from "./adapters";
import type { ReadToolOutput } from "./adapters";

export interface ReadToolGrantRequest {
  readonly access: Readonly<AiContextAccess>; readonly descriptor: ReadToolDescriptor;
  readonly callId: string; readonly recordIds: readonly string[]; readonly limit: number;
  readonly terms: readonly string[]; readonly policyVersion: string;
  readonly classification: "workspace_private"; readonly purpose: "synthetic_local_read";
}
type AuthorizationClient = Pick<AiContextClient, "query">;
export interface ReadToolDependencies {
  readonly pool: AiContextPool; readonly identity: unknown; readonly workspaceId: string; readonly policyVersion: string;
  readonly selectedWorkspace: (client: AuthorizationClient) => Promise<string | null>;
  /** Trusted server resolver; independently checks every record, tool policy and classification.
   * Not a client/model value, and never a default workspace-wide grant. */
  readonly authorize: (request: ReadToolGrantRequest, client: AuthorizationClient) => Promise<unknown>;
}
export type ReadToolFailure = "invalid_input" | "denied" | "unavailable" | "invalid_output";
export interface ReadToolReceipt {
  readonly callId: string; readonly toolId: string; readonly toolVersion: string; readonly schemaVersion: string;
  readonly policyVersion: string; readonly workspaceId: string; readonly startedAt: string; readonly finishedAt: string;
  readonly outcome: "success" | "failure"; readonly reason: ReadToolFailure | "ok"; readonly returnedCount: number;
}
export type ReadToolResult = { readonly outcome: "success"; readonly output: ReadToolOutput; readonly receipt: ReadToolReceipt } |
  { readonly outcome: "failure"; readonly code: ReadToolFailure; readonly receipt: ReadToolReceipt | null };
const TARGET_SQL = `SELECT current_database() AS db,current_user AS role,session_user AS login,
host(inet_server_addr()) AS host,inet_server_port() AS port,r.rolsuper,r.rolbypassrls,
current_setting('transaction_read_only') AS read_only,
current_setting('opossum.ai_workspace_id',true) AS w,current_setting('opossum.ai_user_id',true) AS u,
current_setting('opossum.ai_session_id',true) AS s FROM pg_roles r WHERE r.rolname=current_user`;
const SYNTHETIC_SQL = `SELECT 1 AS valid FROM public.workspaces w JOIN public.users u ON u.id=$2::uuid
WHERE w.id=$1::uuid AND w.slug='aio6-synthetic-'||w.id::text AND u.email=u.id::text||'@aio6.invalid'`;
const deny = (): never => { throw new AiContextError("denied"); };
async function verifyTarget(c: AiContextClient) {
  const rows = (await c.query(TARGET_SQL)).rows, g = rows[0];
  if (rows.length !== 1 || !g || typeof g.db !== "string" || !/^opossum_aio6_db_[0-9a-f]{12}$/.test(g.db) ||
    g.host !== "127.0.0.1" || g.port !== 5432 || g.role !== "opossum_dev_user" || g.login !== g.role ||
    g.rolsuper !== false || g.rolbypassrls !== false || g.read_only !== "on" ||
    ![g.w, g.u, g.s].every(x => x === null || x === "")) deny();
}
function verifyGrant(value: unknown, access: AiContextAccess, call: ReadToolCall, policyVersion: string): void {
  try {
    const g = record(value, "tool grant", ["version", "workspaceId", "userId", "sessionId", "role", "callId", "toolId",
      "toolVersion", "schemaVersion", "policyKey", "policyVersion", "recordIds", "limit", "terms", "classification", "purpose"]);
    if (g.version !== 1 || uuid(g.workspaceId, "workspace") !== access.workspaceId ||
      uuid(g.userId, "user") !== access.userId || uuid(g.sessionId, "session") !== access.sessionId || g.role !== access.role ||
      uuid(g.callId, "call") !== call.callId || g.toolId !== call.tool.toolId || g.toolVersion !== call.tool.toolVersion ||
      g.schemaVersion !== call.tool.schemaVersion || g.policyKey !== call.tool.policyKey || g.policyVersion !== policyVersion ||
      g.limit !== call.limit || g.classification !== "workspace_private" || g.purpose !== "synthetic_local_read") deny();
    const ids = boundedList(g.recordIds, "grant ids", READ_TOOL_LIMITS.maxIds).map(x => uuid(x, "grant id"));
    distinct(ids, x => x, "grant id"); ids.sort();
    const terms = boundedList(g.terms, "grant terms", 12);
    if (JSON.stringify(ids) !== JSON.stringify(call.recordIds) ||
      terms.length !== call.terms.length || terms.some((term, i) => term !== call.terms[i])) deny();
  } catch { deny(); }
}
/** Synthetic local read boundary. No model calls, writes, automatic tool execution, persistent receipts or live routes.
 * Dependencies are trusted server code, not model/browser data; the transaction is not a sandbox for hostile server callbacks. */
export async function executeReadTool(raw: unknown, deps: ReadToolDependencies): Promise<ReadToolResult> {
  let call: ReadToolCall, identity: ReturnType<typeof parseAiContextIdentity>, workspace: string;
  try {
    call = parseReadToolCall(raw); identity = parseAiContextIdentity(deps.identity); workspace = uuid(deps.workspaceId, "workspace");
    if (deps.policyVersion !== SYNTHETIC_TOOL_POLICY_VERSION || typeof deps.authorize !== "function" ||
      typeof deps.selectedWorkspace !== "function") throw Error("Invalid synthetic policy.");
  } catch { return { outcome: "failure", code: "invalid_input", receipt: null }; }
  const policy = SYNTHETIC_TOOL_POLICY_VERSION, startedAt = new Date().toISOString();
  const receipt = (reason: ReadToolFailure | "ok", returnedCount: number): ReadToolReceipt => Object.freeze({
    callId: call.callId, toolId: call.tool.toolId, toolVersion: call.tool.toolVersion, schemaVersion: call.tool.schemaVersion,
    policyVersion: policy, workspaceId: workspace, startedAt, finishedAt: new Date().toISOString(),
    outcome: reason === "ok" ? "success" : "failure", reason, returnedCount,
  });
  let outputInvalid = false;
  try {
    const output = await withContextReadOnly(deps.pool, async c => {
      await verifyTarget(c);
      // Restrict callback surface to query only; trusted callback code must remain read-only.
      const authClient = Object.freeze({ query: c.query.bind(c) }) as AuthorizationClient;
      const accessCheck = async () => {
        try {
          if (await deps.selectedWorkspace(authClient) !== workspace) deny();
          const a = await readContextAccess(c, identity, workspace);
          if (a.role !== "owner" && a.role !== "admin") deny();
          const marker = (await c.query(SYNTHETIC_SQL, [workspace, identity.userId])).rows;
          if (marker.length !== 1 || marker[0].valid !== 1) deny();
          return a;
        } catch (e) { if (e instanceof AiContextError) throw e; return deny(); }
      };
      const grant = async (a: AiContextAccess) => {
        await verifyGrant(await deps.authorize(Object.freeze({ access: Object.freeze({ ...a }),
          descriptor: call.tool, callId: call.callId, recordIds: call.recordIds, limit: call.limit, terms: call.terms,
          policyVersion: policy, classification: "workspace_private", purpose: "synthetic_local_read" }), authClient)
          .catch(() => deny()), a, call, policy);
      };
      const before = await accessCheck(); await grant(before); await verifyTarget(c);
      let data: ReadToolOutput;
      try { data = await runReadAdapter(c, call, workspace); }
      catch (e) {
        if (e instanceof ReadToolAdapterError) { outputInvalid = true; throw new AiContextError("invalid_data"); }
        throw e;
      }
      const after = await accessCheck(); if (after.role !== before.role) deny();
      await grant(after); await verifyTarget(c);
      return data;
    });
    return Object.freeze({ outcome: "success", output, receipt: receipt("ok", output.returnedCount) });
  } catch (e) {
    const code: ReadToolFailure = outputInvalid && e instanceof AiContextError && e.code === "invalid_data" ? "invalid_output" :
      e instanceof AiContextError && e.code === "denied" ? "denied" : "unavailable";
    return Object.freeze({ outcome: "failure", code, receipt: receipt(code, 0) });
  }
}
