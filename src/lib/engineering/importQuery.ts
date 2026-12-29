import "server-only";
import { IMPORT_LIMITS, ImportError } from "./importContract";
import type { ImportQuery } from "./importContract";
import { readImportUuid } from "./importCommand";
const bad = (): never => { throw new ImportError(400); };
function positive(s: string | null, max: number): number {
  if (s === null || !/^[1-9][0-9]*$/.test(s) || /[^0-9]/.test(s)) return bad();
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n > max) return bad();
  return n;
}
function timestamp(s: string | null): string {
  if (s === null || s.length !== 27 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(s) || s.startsWith("0000")) return bad();
  const ms = s.slice(0,23)+"Z", d = new Date(ms);
  if (!Number.isFinite(d.getTime()) || d.toISOString() !== ms) return bad();
  return s;
}
export function readImportQuery(params: URLSearchParams): ImportQuery {
  if (Buffer.byteLength(params.toString(),"utf8") > IMPORT_LIMITS.queryBytes) throw new ImportError(413);
  const mode = params.get("mode") ?? "list";
  const keys: Record<string,string[]> = {
    list:["state","limit","beforeCapturedAt","beforeBatchId"],
    detail:["batchId"], observations:["batchId","limit","afterObservationId"],
    observation:["batchId","observationId"], reviewHistory:["batchId","limit","beforeEventNo"],
    associationHistory:["batchId","limit","beforeAssociationNo"], receipt:["requestId"],
  };
  if (!Object.prototype.hasOwnProperty.call(keys,mode)) return bad();
  const allowed = new Set(["mode","workspaceId","projectId",...keys[mode]]);
  const seen = new Set<string>();
  params.forEach((_v,k) => { if (!allowed.has(k) || seen.has(k)) return bad(); seen.add(k); });
  const scope = {workspaceId:readImportUuid(params.get("workspaceId")),projectId:readImportUuid(params.get("projectId"))};
  const limit = () => params.has("limit") ? positive(params.get("limit"),IMPORT_LIMITS.maxPage) : IMPORT_LIMITS.defaultPage;
  if (mode === "list") {
    const state = params.get("state") ?? "active";
    if (state !== "active" && state !== "archived" && state !== "all") return bad();
    if (params.has("beforeCapturedAt") !== params.has("beforeBatchId")) return bad();
    return {...scope,mode,state,limit:limit(),cursor:params.has("beforeCapturedAt") ?
      {beforeCapturedAt:timestamp(params.get("beforeCapturedAt")),beforeBatchId:readImportUuid(params.get("beforeBatchId"))} : null};
  }
  if (mode === "receipt") return {...scope,mode,requestId:readImportUuid(params.get("requestId"))};
  const batchId = readImportUuid(params.get("batchId"));
  if (mode === "detail") return {...scope,mode,batchId};
  if (mode === "observations") return {...scope,mode,batchId,limit:limit(),afterObservationId:params.has("afterObservationId") ? readImportUuid(params.get("afterObservationId")) : null};
  if (mode === "observation") return {...scope,mode,batchId,observationId:readImportUuid(params.get("observationId"))};
  if (mode === "reviewHistory") return {...scope,mode,batchId,limit:limit(),beforeEventNo:params.has("beforeEventNo") ? positive(params.get("beforeEventNo"),2147483647) : null};
  if (mode === "associationHistory") return {...scope,mode,batchId,limit:limit(),beforeAssociationNo:params.has("beforeAssociationNo") ? positive(params.get("beforeAssociationNo"),2147483647) : null};
  return bad();
}
