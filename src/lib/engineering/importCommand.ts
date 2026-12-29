import "server-only";
import { createHash } from "node:crypto";
import {
  IMPORT_PROVIDER, IMPORT_SOURCE_CONTRACT, IMPORT_NORMALIZED_SCHEMA, IMPORT_LIMITATIONS,
  IMPORT_LIMITS, ImportError,
} from "./importContract";
import type { ImportCommand, QuantityKind } from "./importContract";

type Obj = Record<string, unknown>;
const bad = (): never => { throw new ImportError(400); };
const large = (): never => { throw new ImportError(413); };
function object(value: unknown, keys: string[]): Obj {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return bad();
  const props = Reflect.ownKeys(value);
  if (props.length !== keys.length || keys.some(k => !props.includes(k))) return bad();
  for (const key of props) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !d.enumerable || !("value" in d)) return bad();
  }
  return value as Obj;
}
function array(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return bad();
  if (value.length > max) return large();
  if (Reflect.ownKeys(value).length !== value.length + 1) return bad();
  for (let i=0; i<value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !("value" in d)) return bad();
  }
  return value;
}
function string(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || /[\x00-\x1f\x7f-\x9f]/.test(value) ||
      Buffer.byteLength(value, "utf8") > max || Buffer.from(value, "utf8").toString("utf8") !== value) return bad();
  return value;
}
export function readImportUuid(value: unknown): string {
  if (typeof value !== "string" || value.length !== 36 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return bad();
  return value.toLowerCase();
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) return bad();
  return value;
}
function hash(value: unknown): string {
  if (typeof value !== "string" || value.length !== 64 || !/^[0-9a-f]{64}$/.test(value)) return bad();
  return value;
}
function issue(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(value) || /[^A-Z0-9_]/.test(value)) return bad();
  return value;
}
export function importObservationKey(kind: "annotation" | "schedule", fileHash: string, sourceId: string): string {
  return createHash("sha256").update(JSON.stringify([IMPORT_SOURCE_CONTRACT, kind, fileHash, sourceId]), "utf8").digest("hex");
}
function quantity(value: unknown, kind: QuantityKind, zero: boolean): void {
  const q = object(value, ["kind","sourceValue","sourceUnit","normalizedValue","normalizedUnit","precision","displayDecimals"]);
  if (q.kind !== kind || q.normalizedUnit !== (kind === "length" ? "mm" : "m²")) return bad();
  const source = q.sourceValue, normalized = q.normalizedValue;
  if (typeof source !== "number" || typeof normalized !== "number" ||
      !Number.isFinite(source) || !Number.isFinite(normalized) ||
      [source, normalized].some(n => n < 0 || n > 1e15 || (n !== 0 && n < 1e-15)) ||
      (source === 0) !== (normalized === 0) || (!zero && source === 0)) return bad();
  let unit = string(q.sourceUnit, 32).replace(/^ +| +$/g, "").toLowerCase();
  const length = new Map([["mm",1],["cm",10],["m",1000],["in",25.4],["ft",304.8],["yd",914.4]]);
  const area = new Map([["mm",0.000001],["cm",0.0001],["m",1],["in",0.00064516],["ft",0.09290304],["yd",0.83612736]]);
  let factor: number | undefined;
  if (kind === "length") factor = length.get(unit);
  else if (["ac","acre","acres"].includes(unit)) factor = 4046.8564224;
  else if (["ha","hectare","hectares"].includes(unit)) factor = 10000;
  else {
    if (unit.startsWith("sq ")) unit = unit.slice(3);
    else if (unit.endsWith("^2")) unit = unit.slice(0,-2);
    else if (unit.endsWith("2") || unit.endsWith("²")) unit = unit.slice(0,-1);
    else return bad();
    factor = area.get(unit);
  }
  if (factor === undefined || Math.abs(normalized-source*factor) > Math.max(normalized,source*factor)*1e-12) return bad();
  if (q.precision === "display-rounded" && kind === "length" && !zero) integer(q.displayDecimals,0,15);
  else if (q.precision !== "structured-number" || q.displayDecimals !== null || (!zero && kind === "length")) return bad();
}
function totals(value: unknown): void {
  const seen = new Set<string>();
  for (const item of array(value,2)) {
    const x = object(item,["key","status","quantity","issue"]);
    const key = x.key;
    if ((key !== "length" && key !== "area") || seen.has(key)) return bad();
    seen.add(key);
    if (x.status === "unlinked-observation") {
      quantity(x.quantity,key,true);
      if (x.issue !== null) return bad();
    } else if (x.status === "unresolved") {
      if (x.quantity !== null) return bad();
      issue(x.issue);
    } else if (x.status !== "not-applicable" || x.quantity !== null || x.issue !== null) return bad();
  }
}
function capture(payload: unknown): void {
  const p = object(payload,["provider","sourceContract","normalizedSchema","sourceFileSha256","byteLength","pageCount","sourceLimitations","reportedOverlapCount","observations"]);
  if (p.provider !== IMPORT_PROVIDER || p.sourceContract !== IMPORT_SOURCE_CONTRACT || p.normalizedSchema !== IMPORT_NORMALIZED_SCHEMA) return bad();
  const limits = object(p.sourceLimitations,Object.keys(IMPORT_LIMITATIONS));
  if (Object.entries(IMPORT_LIMITATIONS).some(([k,v]) => limits[k] !== v)) return bad();
  const fileHash = hash(p.sourceFileSha256);
  integer(p.byteLength,1,536870912);
  const pages = integer(p.pageCount,1,1000000);
  integer(p.reportedOverlapCount,0,10000);
  let annotations=0, schedules=0, groups=0;
  const seen = new Set<string>();
  const common = ["kind","sourceId","observationKey","reportedEvidenceDigest","classification"];
  for (const item of array(p.observations,IMPORT_LIMITS.annotations+IMPORT_LIMITS.schedules)) {
    // Inspect the data property before dispatching, never invoke a getter.
    if (!item || typeof item !== "object") return bad();
    const kind = Object.getOwnPropertyDescriptor(item,"kind")?.value;
    let x: Obj;
    if (kind === "annotation") {
      x = object(item,[...common,"page","annotationType","layerReference","quantity","issues"]);
      if (++annotations > IMPORT_LIMITS.annotations) return large();
      integer(x.page,1,pages);
      const type = string(x.annotationType,128);
      if (x.layerReference !== null) string(x.layerReference,256);
      const issues = array(x.issues,32).map(issue);
      if (type === "measureDistance" || type === "measureArea") {
        if (x.classification === "measurement-candidate") {
          if (issues.length) return bad();
          quantity(x.quantity,type === "measureDistance" ? "length" : "area",false);
        } else if (x.classification !== "unresolved-measurement" || x.quantity !== null || !issues.length) return bad();
      } else {
        const expected = type === "count" ? "unresolved-physical-count" : type === "scheduleTable" ? "presentation-only" :
          ["textbox","comment","callout"].includes(type) ? "review-markup" : "unclassified";
        if (x.classification !== expected || x.quantity !== null ||
            (type === "count" && !issues.includes("COUNT_CONTRACT_UNVERIFIED"))) return bad();
      }
    } else if (kind === "schedule") {
      x = object(item,[...common,"includedElementCount","totals","groups"]);
      if (++schedules > IMPORT_LIMITS.schedules) return large();
      if (x.classification !== "schedule-observation") return bad();
      integer(x.includedElementCount,0,Number.MAX_SAFE_INTEGER);
      totals(x.totals);
      const list = array(x.groups,IMPORT_LIMITS.groups);
      groups += list.length;
      if (groups > IMPORT_LIMITS.groups) return large();
      for (const group of list) {
        const g = object(group,["includedElementCount","totals"]);
        integer(g.includedElementCount,0,Number.MAX_SAFE_INTEGER);
        totals(g.totals);
      }
    } else return bad();
    const id = string(x.sourceId,256);
    const key = importObservationKey(kind,fileHash,id);
    if (hash(x.observationKey) !== key || seen.has(key)) return bad();
    seen.add(key);
    hash(x.reportedEvidenceDigest);
    if (Buffer.byteLength(JSON.stringify(x),"utf8") > IMPORT_LIMITS.observationBytes) return large();
  }
}
export function readImportCommand(value: unknown): ImportCommand {
  const cmd = object(value,["workspaceId","projectId","requestId","kind","payload"]);
  const scope = {workspaceId:readImportUuid(cmd.workspaceId),projectId:readImportUuid(cmd.projectId),requestId:readImportUuid(cmd.requestId)};
  let payload: unknown = cmd.payload;
  if (cmd.kind === "capture") capture(payload);
  else if (cmd.kind === "associate") {
    const p = object(payload,["documentId","drawingEventId","expectedAssociationNo","reason"]);
    payload = {documentId:readImportUuid(p.documentId),drawingEventId:readImportUuid(p.drawingEventId),
      expectedAssociationNo:integer(p.expectedAssociationNo,0,2147483646),reason:string(p.reason,500)};
  } else if (cmd.kind === "review") {
    const p = object(payload,["batchId","expectedEventNo","decision","reason","expectedAssociationId"]);
    const decision = p.decision;
    if (decision !== "start" && decision !== "acknowledge" && decision !== "reject" && decision !== "archive" && decision !== "restore") return bad();
    if (decision !== "acknowledge" && p.expectedAssociationId !== null) return bad();
    payload = {batchId:readImportUuid(p.batchId),expectedEventNo:integer(p.expectedEventNo,0,2147483646),
      decision,reason:string(p.reason,500),expectedAssociationId:decision === "acknowledge" ? readImportUuid(p.expectedAssociationId) : null};
  } else return bad();
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized,"utf8") > IMPORT_LIMITS.payloadBytes) return large();
  return {...scope,kind:cmd.kind,payload:JSON.parse(serialized)} as ImportCommand;
}
/** Parse JSON text after the route has bounded and strictly decoded the UTF-8 stream.
 * Reject duplicates (including escaped keys), excessive nesting, and invalid syntax.
 */
export function parseImportJson(input: string): ImportCommand {
  if (typeof input !== "string") return bad();
  if (Buffer.byteLength(input,"utf8") > IMPORT_LIMITS.bodyBytes) return large();
  let i = 0, nodes = 0;
  const ws = () => { while (i < input.length && /[ \r\n\t]/.test(input[i])) i++; };
  const token = (): string => {
    const begin = i++;
    while (i < input.length) {
      const c = input[i++];
      if (c === "\\") { i++; continue; }
      if (c === '"') {
        try { return JSON.parse(input.slice(begin,i)); } catch { return bad(); }
      }
    }
    return bad();
  };
  const value = (depth: number): void => {
    if (depth > 32 || ++nodes > 1000000) return large();
    ws();
    const c = input[i];
    if (c === '"') { token(); return; }
    if (c === "{" || c === "[") {
      i++; ws();
      const close = c === "{" ? "}" : "]";
      if (input[i] === close) { i++; return; }
      const seen = new Set<string>();
      while (i < input.length) {
        if (c === "{") {
          if (input[i] !== '"') return bad();
          const key = token();
          if (seen.has(key)) return bad();
          seen.add(key); ws();
          if (input[i++] !== ":") return bad();
        }
        value(depth+1); ws();
        if (input[i] === close) { i++; return; }
        if (input[i++] !== ",") return bad();
        ws();
      }
      return bad();
    }
    const scalar = /(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;
    scalar.lastIndex = i;
    const match = scalar.exec(input);
    if (!match) return bad();
    if (/^[-0-9]/.test(match[0])) {
      const n = Number(match[0]);
      // Never let a nonzero decimal underflow to a valid zero or overflow to infinity.
      if (!Number.isFinite(n) || (n === 0 && /[1-9]/.test(match[0].split(/[eE]/)[0]))) return bad();
    }
    i = scalar.lastIndex;
  };
  value(0); ws();
  if (i !== input.length) return bad();
  let parsed: unknown;
  try { parsed = JSON.parse(input); } catch { return bad(); }
  return readImportCommand(parsed);
}
