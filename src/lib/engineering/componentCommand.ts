import "server-only";
import { ComponentError } from "./componentRegister";

export const COMPONENT_HTTP_MAX_BYTES = 128 * 1024;
export const COMPONENT_JSONB_MAX_BYTES = 65536;
const MAX_INT = 2147483647;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type ComponentOperation = "register" | "revise" | "archive" | "restore";
export type ComponentKind = "part" | "assembly" | "detail" | "other";
export type DrawingReference = { drawingEventId: string; referenceMode: "current" | "historical" };
export type MaterialReference = {
  slotNo: number;
  materialRole: "body" | "core" | "face" | "edge" | "finish" | "hardware" | "other";
  requirementText: string;
  resolutionKind: "unresolved" | "catalog_only" | "inventory_only" | "linked";
  referenceMode: "selected" | "historical";
  catalogId?: string | null;
  catalogRevision?: number | null;
  inventoryItemId?: string | null;
  inventoryUnitId?: string | null;
  profileId?: string | null;
  profileVersion?: number | null;
};
export type SourceReference = {
  sourceNo: number;
  sourceKind: "award_part" | "award_material_line" | "award_material_revision" | "maker_key" | "unresolved";
  estimateId?: string | null;
  acceptedRevision?: string | null;
  partId?: string | null;
  lineKey?: string | null;
  operationalSeq?: number | null;
  makerComponentKey?: string | null;
  reviewNote: string;
};
export type ComponentSpecification = {
  componentKind: ComponentKind;
  title: string;
  category?: string | null;
  description?: string | null;
  technicalNotes?: string | null;
  length?: string | null;
  width?: string | null;
  thicknessDepth?: string | null;
  dimensionUnit?: "mm" | "in" | null;
  dimensionalTolerance?: string | null;
  parentComponentId?: string | null;
  drawings: DrawingReference[];
  materials: MaterialReference[];
  sources: SourceReference[];
};
export type ComponentCommandScope = {
  workspaceId: string;
  projectId: string;
  componentId: string;
  requestId: string;
};
export type ComponentExpected = {
  expectedEventNo: number;
  expectedRevisionNo: number;
  reason: string;
};
export type ComponentCommand = ComponentCommandScope & (
  | { kind: "register"; payload: ComponentExpected & { componentNumber: string; specification: ComponentSpecification } }
  | { kind: "revise"; payload: ComponentExpected & { specification: ComponentSpecification } }
  | { kind: "archive" | "restore"; payload: ComponentExpected }
);

type Obj = Record<string, unknown>;
const own = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k);
function invalid(field: string): never {
  throw new ComponentError("Invalid component command field: " + field + ".");
}
function object(value: unknown, field: string, required: readonly string[], optional: readonly string[] = []): Obj {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid(field);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) invalid(field);
  const o = value as Obj;
  if (Reflect.ownKeys(o).some(k => typeof k !== "string" || ![...required, ...optional].includes(k))) invalid(field);
  for (const key of Object.getOwnPropertyNames(o)) {
    const descriptor = Object.getOwnPropertyDescriptor(o, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor) || descriptor.value === undefined) invalid(field);
  }
  if (required.some(k => !own(o, k))) invalid(field);
  return o;
}
function option(o: Obj, k: string): unknown {
  return own(o, k) ? o[k] : null;
}
function uuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value)) invalid(field);
  return value.toLowerCase();
}
function optionalUuid(o: Obj, k: string): string | null {
  const v = option(o, k);
  return v === null ? null : uuid(v, k);
}
function choice<T extends string>(value: unknown, field: string, values: readonly T[]): T {
  if (typeof value !== "string" || !values.includes(value as T)) invalid(field);
  return value as T;
}
function integer(value: unknown, field: string, min: number, max = MAX_INT): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) invalid(field);
  return value;
}
function optionalInt(o: Obj, k: string): number | null {
  const v = option(o, k);
  return v === null ? null : integer(v, k, 1);
}

// Count characters by Unicode code point. PostgreSQL owns final locale-sensitive
// trimming, JSONB size checks and canonicalization. Reject invalid UTF-16 and controls early.
function validCharacters(value: string, field: string, multiline = false) {
  for (const ch of value) {
    const cp = ch.codePointAt(0)!;
    if ((cp >= 0xd800 && cp <= 0xdfff) ||
        ((cp < 32 || (cp >= 127 && cp <= 159)) && !(multiline && (cp === 9 || cp === 10))))
      invalid(field);
  }
}
function text(value: unknown, field: string, max: number, required: boolean, multiline = false): string | null {
  if (value === null && !required) return null;
  if (typeof value !== "string") invalid(field);
  validCharacters(value, field, multiline);
  const trimmed = value.replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g, "");
  const length = Array.from(trimmed).length;
  if ((required && !length) || length > max) invalid(field);
  return length ? trimmed : null;
}
function optionalPattern(o: Obj, k: string, pattern: RegExp): string | null {
  const v = option(o, k);
  if (v === null) return null;
  if (typeof v !== "string" || !pattern.test(v)) invalid(k);
  return v;
}
function exactRevision(o: Obj): string | null {
  const v = optionalPattern(o, "acceptedRevision", /^[1-9][0-9]{0,18}$/);
  if (v && v.length === 19 && v > "9223372036854775807") invalid("acceptedRevision");
  return v;
}
// Convert only for exact comparisons; do not replace the submitted decimal
// strings. A scaled integer <= 10^12 is exactly representable in JavaScript.
function scaledDecimal(o: Obj, k: string, zeroAllowed: boolean): number | null {
  const v = optionalPattern(o, k, /^(0|[1-9][0-9]{0,6})(\.[0-9]{1,6})?$/);
  if (v === null) return null;
  const [whole, fraction = ""] = v.split(".");
  const scaled = Number(whole) * 1000000 + Number(fraction.padEnd(6, "0"));
  if (scaled > 1000000000000 || (!zeroAllowed && scaled === 0)) invalid(k);
  return scaled;
}
function array(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max ||
      Object.keys(value).length !== value.length || Reflect.ownKeys(value).length !== value.length + 1) invalid(field);
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) invalid(field);
  }
  return value;
}
function unique(set: Set<string | number>, key: string | number, field: string) {
  if (set.has(key)) invalid(field);
  set.add(key);
}
function drawings(value: unknown) {
  const used = new Set<string | number>();
  for (const item of array(value, "drawings", 32)) {
    const d = object(item, "drawing reference", ["drawingEventId", "referenceMode"]);
    unique(used, uuid(d.drawingEventId, "drawingEventId"), "duplicate drawing reference");
    choice(d.referenceMode, "drawing referenceMode", ["current", "historical"]);
  }
}
function materials(value: unknown) {
  const used = new Set<string | number>();
  for (const item of array(value, "materials", 64)) {
    const m = object(item, "material reference",
      ["slotNo", "materialRole", "requirementText", "resolutionKind", "referenceMode"],
      ["catalogId", "catalogRevision", "inventoryItemId", "inventoryUnitId", "profileId", "profileVersion"]);
    unique(used, integer(m.slotNo, "slotNo", 1, 64), "duplicate material slot");
    choice(m.materialRole, "materialRole", ["body","core","face","edge","finish","hardware","other"]);
    text(m.requirementText, "requirementText", 500, true, true);
    const kind = choice(m.resolutionKind, "resolutionKind", ["unresolved","catalog_only","inventory_only","linked"]);
    const mode = choice(m.referenceMode, "material referenceMode", ["selected","historical"]);
    const catalog = optionalUuid(m, "catalogId"), revision = optionalInt(m, "catalogRevision");
    const inventory = optionalUuid(m, "inventoryItemId"), unit = optionalUuid(m, "inventoryUnitId");
    const profile = optionalUuid(m, "profileId"), version = optionalInt(m, "profileVersion");
    if ((catalog !== null) !== (revision !== null) || (inventory !== null) !== (unit !== null) ||
        (profile !== null) !== (version !== null) || (profile !== null && inventory === null) ||
        (catalog !== null) !== (kind === "catalog_only" || kind === "linked") ||
        (inventory !== null) !== (kind === "inventory_only" || kind === "linked") ||
        (kind === "unresolved" && mode !== "selected")) invalid("material evidence tuple");
  }
}
function sources(value: unknown) {
  const slots = new Set<string | number>(), identities = new Set<string | number>();
  for (const item of array(value, "sources", 32)) {
    const x = object(item, "source reference", ["sourceNo","sourceKind","reviewNote"],
      ["estimateId","acceptedRevision","partId","lineKey","operationalSeq","makerComponentKey"]);
    unique(slots, integer(x.sourceNo, "sourceNo", 1, 32), "duplicate source slot");
    text(x.reviewNote, "reviewNote", 500, true, true);
    const kind = choice(x.sourceKind, "sourceKind", ["award_part","award_material_line","award_material_revision","maker_key","unresolved"]);
    const estimate = optionalUuid(x, "estimateId"), accepted = exactRevision(x);
    const part = optionalPattern(x, "partId", /^[a-zA-Z0-9-]{1,48}$/);
    const line = optionalPattern(x, "lineKey", /^[1-9][0-9]{0,9}(\.[1-9][0-9]{0,9})?$/);
    const seq = optionalInt(x, "operationalSeq");
    const maker = option(x, "makerComponentKey");
    if (maker !== null) {
      if (typeof maker !== "string" || Array.from(maker).length > 160) invalid("makerComponentKey");
      validCharacters(maker, "makerComponentKey");
    }
    if ((estimate !== null) !== (accepted !== null) || (estimate !== null) !== (part !== null) ||
        (line !== null) !== (kind === "award_material_line") ||
        (seq !== null) !== (kind === "award_material_revision") ||
        (maker !== null) !== (kind === "maker_key") ||
        (kind === "unresolved" && estimate !== null) ||
        (kind !== "unresolved" && kind !== "maker_key" && estimate === null) ||
        (kind === "maker_key" && maker !== (estimate === null ? "job" : estimate + ":" + accepted + ":" + part)))
      invalid("source identity tuple");
    if (kind !== "unresolved")
      unique(identities, JSON.stringify([kind, estimate, accepted, part, line, seq, maker]), "duplicate source identity");
  }
}
function specification(value: unknown) {
  const s = object(value, "specification", ["componentKind","title","drawings","materials","sources"],
    ["category","description","technicalNotes","length","width","thicknessDepth","dimensionUnit","dimensionalTolerance","parentComponentId"]);
  choice(s.componentKind, "componentKind", ["part","assembly","detail","other"]);
  text(s.title, "title", 200, true);
  text(option(s, "category"), "category", 80, false);
  text(option(s, "description"), "description", 2000, false, true);
  text(option(s, "technicalNotes"), "technicalNotes", 4000, false, true);
  optionalUuid(s, "parentComponentId");
  const values = ["length","width","thicknessDepth"].map(k => scaledDecimal(s, k, false)).filter((n): n is number => n !== null);
  const unit = option(s, "dimensionUnit");
  if (unit !== null) choice(unit, "dimensionUnit", ["mm","in"]);
  const tolerance = scaledDecimal(s, "dimensionalTolerance", true);
  if ((unit !== null) !== (values.length > 0) ||
      (tolerance !== null && (!values.length || tolerance >= Math.min(...values)))) invalid("dimension unit or tolerance");
  drawings(s.drawings);
  materials(s.materials);
  sources(s.sources);
}

/**
 * Shape, bounds and local consistency only. No source lookups or writes.
 * The SQL append trigger remains authoritative for normalization, authorization,
 * expected counters, hierarchy, source freshness, retention and replay.
 */
export function readComponentCommand(value: unknown): ComponentCommand {
  const b = object(value, "envelope", ["workspaceId","projectId","componentId","requestId","kind","payload"]);
  const workspaceId = uuid(b.workspaceId, "workspaceId"), projectId = uuid(b.projectId, "projectId");
  const componentId = uuid(b.componentId, "componentId"), requestId = uuid(b.requestId, "requestId");
  const kind = choice(b.kind, "kind", ["register","revise","archive","restore"]);
  const extra = kind === "register" ? ["componentNumber","specification"] : kind === "revise" ? ["specification"] : [];
  const payload = object(b.payload, "payload", ["expectedEventNo","expectedRevisionNo","reason",...extra]);
  integer(payload.expectedEventNo, "expectedEventNo", 0);
  integer(payload.expectedRevisionNo, "expectedRevisionNo", 0);
  text(payload.reason, "reason", 500, true, true);
  if (kind === "register") {
    const number = text(payload.componentNumber, "componentNumber", 64, true);
    if (number === null || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/.test(number)) invalid("componentNumber");
  }
  if (kind === "register" || kind === "revise") specification(payload.specification);
  // Compact JSON over the DB limit cannot be a valid command. PostgreSQL also
  // checks its JSONB text representation and the normalized payload separately.
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, "utf8") > COMPONENT_JSONB_MAX_BYTES)
    throw new ComponentError("Component payload exceeds the allowed size.", 413);
  // Detached copy preserves accepted raw payload values and link order. Do not
  // generate identity, trim payloads, replace historical evidence or infer state.
  return {workspaceId,projectId,componentId,requestId,kind,payload:JSON.parse(serialized)} as ComponentCommand;
}
