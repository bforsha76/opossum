import type { AiToolDescriptor } from "../contracts/core";
import { boundedList, distinct, integer, record, uuid } from "../registry/metadata";
import { tokenizeContextQuery } from "../context/contracts";

export type ReadToolId = "projects.read_headers" | "knowledge.read_records" | "knowledge.search_records";
export const READ_TOOL_LIMITS = Object.freeze({ maxIds: 100, maxRecords: 20, queryChars: 500, evidenceBytes: 24000 });
export const SYNTHETIC_TOOL_POLICY_VERSION = "synthetic-aio6-v1";

export interface ReadToolDescriptor extends AiToolDescriptor {
  readonly toolId: ReadToolId;
  readonly module: "projects" | "knowledge";
  readonly description: string;
  readonly toolVersion: "1.0.0";
  readonly schemaVersion: "1";
  readonly sideEffect: "read";
  readonly approval: "not_applicable";
  readonly idempotency: "not_applicable";
  readonly availability: "synthetic_only";
  readonly inputFields: readonly string[];
  readonly outputKind: "project_headers" | "knowledge_records";
  readonly maxRecords: 20;
  readonly maxIds: 100;
  readonly classification: "workspace_private";
}
function descriptor(toolId: ReadToolId, module: ReadToolDescriptor["module"], description: string,
  fields: string[], outputKind: ReadToolDescriptor["outputKind"]): ReadToolDescriptor {
  return Object.freeze({ toolId, module, description, toolVersion: "1.0.0", schemaVersion: "1",
    policyKey: "ai." + toolId, sideEffect: "read", approval: "not_applicable", idempotency: "not_applicable",
    availability: "synthetic_only", inputFields: Object.freeze(fields), outputKind,
    maxRecords: 20, maxIds: 100, classification: "workspace_private" });
}
const CATALOG = Object.freeze([
  descriptor("projects.read_headers", "projects", "Read bounded active project header fields for an explicit authorized record set.", ["recordIds", "limit"], "project_headers"),
  descriptor("knowledge.read_records", "knowledge", "Read bounded active knowledge records for an explicit authorized record set.", ["recordIds", "limit"], "knowledge_records"),
  descriptor("knowledge.search_records", "knowledge", "Search terms within an explicit authorized knowledge record set only.", ["recordIds", "limit", "query"], "knowledge_records"),
]);
export const DEFERRED_TOOL_MODULES = Object.freeze(["estimates", "inventory", "engineering", "suppliers", "people", "market", "maker", "finance", "dashboard", "activity", "integrations", "industry"] as const);
/** Discovery metadata is not an authorization grant. No provider-facing tool registration. */
export function listReadTools(): readonly ReadToolDescriptor[] { return CATALOG; }
export function lookupReadTool(value: unknown): ReadToolDescriptor | undefined {
  return typeof value === "string" ? CATALOG.find(t => t.toolId === value) : undefined;
}
export interface ReadToolCall {
  readonly callId: string;
  readonly tool: ReadToolDescriptor;
  readonly recordIds: readonly string[];
  readonly limit: number;
  readonly terms: readonly string[];
}
export function parseReadToolCall(value: unknown): ReadToolCall {
  const o = record(value, "tool call", ["version", "callId", "toolId", "toolVersion", "schemaVersion", "input"]);
  const tool = lookupReadTool(o.toolId);
  if (o.version !== 1 || !tool || o.toolVersion !== tool.toolVersion || o.schemaVersion !== tool.schemaVersion)
    throw Error("Invalid tool identity/version.");
  const i = record(o.input, "tool input", tool.inputFields);
  const ids = boundedList(i.recordIds, "record ids", READ_TOOL_LIMITS.maxIds).map(x => uuid(x, "record id"));
  if (!ids.length) throw Error("Explicit nonempty record set required.");
  distinct(ids, x => x, "record ids");
  ids.sort();
  const limit = integer(i.limit, "limit", 1, READ_TOOL_LIMITS.maxRecords);
  let terms: string[] = [];
  if (tool.toolId === "knowledge.search_records") {
    if (typeof i.query !== "string" || !i.query.trim() || i.query.length > READ_TOOL_LIMITS.queryChars || i.query.includes("\u0000") ||
      /[\uD800-\uDFFF]/u.test(i.query)) throw Error("Invalid search query.");
    terms = tokenizeContextQuery(i.query);
    if (!terms.length) throw Error("No meaningful search terms.");
  }
  return Object.freeze({ callId: uuid(o.callId, "callId"), tool, recordIds: Object.freeze(ids),
    limit, terms: Object.freeze(terms) });
}
