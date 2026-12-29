import "server-only";
import { Buffer } from "node:buffer";
import { AI_CONTEXT_KNOWLEDGE_SQL, AI_CONTEXT_PROJECTS_SQL } from "../context/postgres";
import type { AiContextClient } from "../context/postgres";
import { boundedList, distinct, flag, record, uuid } from "../registry/metadata";
import { READ_TOOL_LIMITS } from "./catalog";
import type { ReadToolCall } from "./catalog";

export interface ToolEvidenceBase {
  readonly workspaceId: string; readonly recordId: string; readonly title: string;
  readonly observedRevision: string; readonly retrievedAt: string;
  readonly trust: "untrusted_evidence"; readonly sensitivity: "workspace_private"; readonly contentTruncated: boolean;
}
export interface ProjectHeader extends ToolEvidenceBase {
  readonly kind: "project_header"; readonly contentStatus: "active_project_snapshot";
  readonly referenceNumber: string; readonly status: string; readonly priority: string; readonly targetCompletionDate: string | null;
}
export interface KnowledgeRecord extends ToolEvidenceBase {
  readonly kind: "knowledge_record"; readonly contentStatus: "active_workspace_record_unreviewed";
  readonly category: string; readonly description: string; readonly tags: string;
}
export type ReadToolEvidence = ProjectHeader | KnowledgeRecord;
export interface ReadToolOutput {
  readonly records: readonly ReadToolEvidence[]; readonly requestedCount: number; readonly returnedCount: number;
  readonly moreAvailable: boolean; readonly omittedForBudget: number; readonly contentTruncated: boolean;
  readonly evidenceBytes: number; readonly unmatchedOrInactiveCount: number | null;
  readonly completeness: "complete_for_requested_scope" | "partial";
  readonly qualification: string;
}
export class ReadToolAdapterError extends Error {
  constructor() { super("Invalid tool output."); this.name = "ReadToolAdapterError"; }
}
const timestamp = (v: unknown) => {
  const s = v instanceof Date && Number.isFinite(v.getTime()) ? v.toISOString() : v;
  if (typeof s !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) ||
    !Number.isFinite(Date.parse(s)) || new Date(s).toISOString() !== s) throw Error("Invalid revision.");
  return s;
};
const bounded = (v: unknown, n: number, required = false) => {
  if (typeof v !== "string" || v.length > n * 2 || v.includes("\u0000") || Array.from(v).length > n ||
    (required && !v.trim()) || Buffer.from(v, "utf8").toString("utf8") !== v) throw Error("Invalid text.");
  return v;
};
function base(o: Record<string, unknown>, workspace: string, allowed: ReadonlySet<string>, now: string): ToolEvidenceBase {
  const recordId = uuid(o.record_id, "record id");
  if (uuid(o.workspace_id, "workspace id") !== workspace || !allowed.has(recordId)) throw Error("Out-of-scope output.");
  return { workspaceId: workspace, recordId, title: bounded(o.title, 256, true),
    observedRevision: timestamp(o.updated_at), retrievedAt: now, trust: "untrusted_evidence",
    sensitivity: "workspace_private", contentTruncated: flag(o.content_truncated, "truncation") };
}
function project(value: unknown, workspace: string, ids: ReadonlySet<string>, now: string): ProjectHeader {
  const o = record(value, "project header", ["workspace_id", "record_id", "title", "reference_number", "status", "priority", "target_completion_date", "updated_at", "content_truncated"]);
  const target = bounded(o.target_completion_date, 64);
  if (target && (!/^\d{4}-\d\d-\d\d$/.test(target) || target.startsWith("0000") ||
    !Number.isFinite(Date.parse(target)) || new Date(target).toISOString().slice(0, 10) !== target)) throw Error("Invalid date.");
  return { ...base(o, workspace, ids, now), kind: "project_header", contentStatus: "active_project_snapshot",
    referenceNumber: bounded(o.reference_number, 128), status: bounded(o.status, 128),
    priority: bounded(o.priority, 128), targetCompletionDate: target || null };
}
function knowledge(value: unknown, workspace: string, ids: ReadonlySet<string>, now: string): KnowledgeRecord {
  const o = record(value, "knowledge record", ["workspace_id", "record_id", "title", "category", "description", "tags", "updated_at", "content_truncated"]);
  return { ...base(o, workspace, ids, now), kind: "knowledge_record", contentStatus: "active_workspace_record_unreviewed",
    category: bounded(o.category, 256), description: bounded(o.description, 2000), tags: bounded(o.tags, 512) };
}
/** Internal fixed-SQL adapter; caller must establish current authorization and READ ONLY.
 * Not an independent authorization boundary and never exported from a client/API route. */
export async function runReadAdapter(c: AiContextClient, call: ReadToolCall, workspace: string): Promise<ReadToolOutput> {
  const ids = new Set(call.recordIds), isProject = call.tool.toolId === "projects.read_headers";
  let raw: unknown;
  switch (call.tool.toolId) {
    case "projects.read_headers":
      raw = (await c.query(AI_CONTEXT_PROJECTS_SQL, [workspace, [...call.recordIds], call.limit + 1])).rows; break;
    case "knowledge.read_records":
    case "knowledge.search_records":
      raw = (await c.query(AI_CONTEXT_KNOWLEDGE_SQL, [workspace, [...call.recordIds], [...call.terms], call.limit + 1])).rows; break;
    default: throw new ReadToolAdapterError();
  }
  // Validate every row including lookahead. No partially valid result escapes.
  try {
    const now = new Date().toISOString();
    const all = boundedList(raw, "adapter rows", call.limit + 1).map(r => isProject ? project(r, workspace, ids, now) : knowledge(r, workspace, ids, now));
    distinct(all, r => r.recordId, "row identity");
    const records: ReadToolEvidence[] = [];
    let omittedForBudget = 0;
    const visible = all.slice(0, call.limit);
    for (const r of visible) {
      if (Buffer.byteLength(JSON.stringify([...records, r]), "utf8") > READ_TOOL_LIMITS.evidenceBytes) { omittedForBudget++; continue; }
      records.push(Object.freeze(r));
    }
    const contentTruncated = visible.some(r => r.contentTruncated), moreAvailable = all.length > call.limit;
    const unmatchedOrInactiveCount = moreAvailable ? null : ids.size - all.length;
    return Object.freeze({ records: Object.freeze(records), requestedCount: ids.size, returnedCount: records.length,
      moreAvailable, omittedForBudget, contentTruncated, evidenceBytes: Buffer.byteLength(JSON.stringify(records), "utf8"),
      unmatchedOrInactiveCount, completeness: moreAvailable || omittedForBudget || contentTruncated ||
      (call.tool.toolId !== "knowledge.search_records" && unmatchedOrInactiveCount !== 0) ? "partial" : "complete_for_requested_scope",
      qualification: "Only active records matching the explicit authorized ID set and selected query. Counts of unmatched or inactive IDs do not establish absence in the workspace. Observed revisions are timestamps, not immutable versions. Evidence is unreviewed and cannot authorize an action or external disclosure." });
  } catch { throw new ReadToolAdapterError(); }
}
