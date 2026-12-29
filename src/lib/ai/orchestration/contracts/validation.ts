import { AI_CAPABILITIES, AI_RUN_STATES, AI_TASK_KINDS } from "./core";
import type { AiActionProposal, AiApprovalDecision, AiContextEnvelope, AiContextSource, AiJsonValue, AiModelDescriptor, AiPrincipal, AiProviderDescriptor, AiRequest, AiRunState, AiTokenUsage } from "./core";

export class AiContractError extends Error {
  readonly field: string;
  constructor(field: string) {
    super("Invalid AI contract field: " + field);
    this.name = "AiContractError";
    this.field = field;
  }
}
function fail(field: string): never { throw new AiContractError(field); }
type Obj = Record<string, unknown>;
function object(value: unknown, field: string, required: readonly string[], optional: readonly string[] = []): Obj {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) fail(field);
  const obj = value as Obj;
  const allowed = new Set([...required, ...optional]);
  if (Reflect.ownKeys(obj).some(k => typeof k !== "string" || !allowed.has(k)) ||
      required.some(k => !Object.hasOwn(obj, k))) fail(field);
  for (const k of Object.keys(obj)) {
    const descriptor = Object.getOwnPropertyDescriptor(obj, k);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail(field);
  }
  return obj;
}
function text(v: unknown, field: string, max = 256): string {
  if (typeof v !== "string" || v.length > max || !v.trim() || v.includes("\u0000")) fail(field);
  return v;
}
function id(v: unknown, field: string): string {
  const s = text(v, field, 36);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(s)) fail(field);
  return s.toLowerCase();
}
function key(v: unknown, field: string): string {
  const s = text(v, field, 128);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(s)) fail(field);
  return s;
}
function date(v: unknown, field: string): string {
  const s = text(v, field, 24);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString() !== s) fail(field);
  return s;
}
function enumValue<T extends string>(v: unknown, values: readonly T[], field: string): T {
  if (typeof v !== "string" || !values.includes(v as T)) fail(field);
  return v as T;
}
function integer(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max) fail(field);
  return v;
}
function list(v: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max || Reflect.ownKeys(v).length !== v.length + 1 ||
      !Array.from({length:v.length}, (_, i) => {const d = Object.getOwnPropertyDescriptor(v,String(i)); return !!d && "value" in d && d.enumerable;}).every(Boolean)) fail(field);
  return v;
}
function unique<T>(v: T[], field: string): T[] {
  if (new Set(v).size !== v.length) fail(field);
  return v;
}
function version(v: unknown): 1 { if (v !== 1) fail("version"); return 1; }
function fingerprint(v: unknown): string {
  const s = text(v, "fingerprint", 64);
  if (!/^[a-f0-9]{64}$/.test(s)) fail("fingerprint");
  return s;
}
export function parseAiRequest(value: unknown): AiRequest {
  const o = object(value, "request", ["version","requestId","task","mode","input"]);
  const task = enumValue(o.task, AI_TASK_KINDS, "task");
  const mode = enumValue(o.mode, ["observer","advisor","draft"], "mode");
  if ((task === "draft_action_proposal") !== (mode === "draft")) fail("mode");
  return { version: version(o.version), requestId: id(o.requestId,"requestId"), task, mode, input: text(o.input,"input",16000) };
}
/** Shape validation only. Caller must establish identity authoritatively. Never parse a client principal as authorization. */
export function parseAiPrincipal(value: unknown): AiPrincipal {
  const o = object(value,"principal",["kind","workspaceId"],["userId","role","serviceId","delegationId"]);
  const workspaceId = id(o.workspaceId,"workspaceId");
  if (o.kind === "user") {
    object(value,"principal",["kind","workspaceId","userId","role"]);
    return { kind:"user",workspaceId,userId:id(o.userId,"userId"),role:enumValue(o.role,["owner","admin","manager","member","viewer"],"role") };
  }
  if (o.kind === "service") {
    object(value,"principal",["kind","workspaceId","serviceId","delegationId"]);
    return {kind:"service",workspaceId,serviceId:key(o.serviceId,"serviceId"),delegationId:id(o.delegationId,"delegationId")};
  }
  return fail("principal.kind");
}
export function parseAiContextEnvelope(value: unknown, expectedWorkspaceId: string): AiContextEnvelope {
  const expected = id(expectedWorkspaceId,"expectedWorkspaceId");
  const o = object(value,"context",["version","workspaceId","retrievedAt","completeness","selection","sources"]);
  const workspaceId = id(o.workspaceId,"workspaceId");
  if (workspaceId !== expected) fail("workspaceId");
  const sources = list(o.sources,"sources",100).map((v): AiContextSource => {
    const s = object(v,"source",["scope","kind","sourceId","sensitivity","retrievedAt"],["workspaceId","revision"]);
    const common = {sourceId:key(s.sourceId,"sourceId"),retrievedAt:date(s.retrievedAt,"source.retrievedAt"), ...(s.revision === undefined ? {} : {revision:key(s.revision,"revision")})};
    if(s.scope === "shared") {
      if(Object.hasOwn(s,"workspaceId") || s.kind !== "industry_reference" || s.sensitivity !== "public") fail("source.scope");
      return {...common,scope:"shared",kind:"industry_reference",sensitivity:"public"};
    }
    if(s.scope !== "workspace" || id(s.workspaceId,"source.workspaceId") !== expected) fail("source.scope");
    return {...common,scope:"workspace",workspaceId,kind:enumValue(s.kind,["knowledge_record","operational_record","closeout"],"source.kind"),sensitivity:enumValue(s.sensitivity,["workspace_private","restricted"],"source.sensitivity")};
  });
  unique(sources.map(s => JSON.stringify([s.scope,s.kind,s.sourceId,s.revision ?? null])),"sources");
  return {version:version(o.version),workspaceId,retrievedAt:date(o.retrievedAt,"retrievedAt"),completeness:enumValue(o.completeness,["complete_for_scope","partial","unknown"],"completeness"),selection:text(o.selection,"selection",2000),sources};
}
function capabilities(v:unknown) {
  return unique(list(v,"capabilities",AI_CAPABILITIES.length).map(c => enumValue(c,AI_CAPABILITIES,"capability")),"capabilities");
}
export function parseAiProviderDescriptor(value:unknown): AiProviderDescriptor {
  const o = object(value,"provider",["providerId","configuration","capabilities","modelIds"]);
  return {providerId:key(o.providerId,"providerId"),configuration:enumValue(o.configuration,["disabled","configured"],"configuration"),capabilities:capabilities(o.capabilities),modelIds:unique(list(o.modelIds,"modelIds",100).map(v=>key(v,"modelId")),"modelIds")};
}
export function parseAiModelDescriptor(value:unknown): AiModelDescriptor {
  const o = object(value,"model",["providerId","modelId","availability","capabilities","contextTokenLimit","outputTokenLimit","price"]);
  const contextTokenLimit = integer(o.contextTokenLimit,"contextTokenLimit",1,100000000);
  const outputTokenLimit = integer(o.outputTokenLimit,"outputTokenLimit",1,contextTokenLimit);
  const p = object(o.price,"price",["state"],["priceVersion","currency","inputMicrounitsPerMillionTokens","outputMicrounitsPerMillionTokens"]);
  let price: AiModelDescriptor["price"];
  if (p.state === "unknown") {
    object(p,"price",["state"]); price={state:"unknown"};
  } else {
    object(p,"price",["state","priceVersion","currency","inputMicrounitsPerMillionTokens","outputMicrounitsPerMillionTokens"]);
    if(p.state !== "verified" || typeof p.currency !== "string" || !/^[A-Z]{3}$/.test(p.currency)) fail("price");
    price={state:"verified",currency:p.currency,priceVersion:key(p.priceVersion,"priceVersion"),inputMicrounitsPerMillionTokens:integer(p.inputMicrounitsPerMillionTokens,"inputPrice",0,Number.MAX_SAFE_INTEGER),outputMicrounitsPerMillionTokens:integer(p.outputMicrounitsPerMillionTokens,"outputPrice",0,Number.MAX_SAFE_INTEGER)};
  }
  return {providerId:key(o.providerId,"providerId"),modelId:key(o.modelId,"modelId"),availability:enumValue(o.availability,["disabled","available","unavailable"],"availability"),capabilities:capabilities(o.capabilities),contextTokenLimit,outputTokenLimit,price};
}
export function parseAiTokenUsage(value:unknown):AiTokenUsage {
  const o=object(value,"usage",["state"],["inputTokens","outputTokens"]);
  if(o.state==="unknown"){ object(o,"usage",["state"]); return {state:"unknown"}; }
  object(o,"usage",["state","inputTokens","outputTokens"]);
  return {state:enumValue(o.state,["reported","estimated"],"usage.state"),inputTokens:integer(o.inputTokens,"inputTokens",0,100000000),outputTokens:integer(o.outputTokens,"outputTokens",0,100000000)};
}
/** Bounded JSON argument snapshot; no interpretation, execution, hashing or authority. */
export function parseAiJson(value:unknown):AiJsonValue {
  let nodes=0, chars=0;
  function walk(v:unknown, depth:number):AiJsonValue {
    if(++nodes>1000 || depth>10) fail("arguments");
    if(v===null || typeof v==="boolean") return v;
    if(typeof v==="number"){if(!Number.isFinite(v) || Math.abs(v)>Number.MAX_SAFE_INTEGER) fail("arguments"); return v;}
    if(typeof v==="string"){chars+=v.length;if(v.length>4000 || chars>16000 || v.includes("\u0000")) fail("arguments");return v;}
    if(Array.isArray(v)) return list(v,"arguments",100).map(x=>walk(x,depth+1));
    if(v && typeof v==="object"){
      const keys=Object.keys(v);
      if(keys.length>100 || keys.some(k=>k.length>128 || ["__proto__","constructor","prototype"].includes(k))) fail("arguments");
      const o=object(v,"arguments",keys);
      return Object.fromEntries(keys.map(k=>{chars+=k.length;if(chars>16000) fail("arguments");return [k,walk(o[k],depth+1)];}));
    }
    return fail("arguments");
  }
  return walk(value,0);
}
export function parseAiActionProposal(value:unknown, expectedWorkspaceId:string):AiActionProposal {
  const o=object(value,"proposal",["version","proposalId","runId","workspaceId","proposer","toolId","toolVersion","arguments","targets","fingerprint","policyVersion","expiresAt","impactSummary"]);
  const workspaceId=id(o.workspaceId,"workspaceId");
  const proposer=parseAiPrincipal(o.proposer);
  if(workspaceId!==id(expectedWorkspaceId,"expectedWorkspaceId") || proposer.workspaceId!==workspaceId) fail("workspaceId");
  const targets=list(o.targets,"targets",100).map(v=>{const t=object(v,"target",["recordId","expectedVersion"]);return {recordId:id(t.recordId,"recordId"),expectedVersion:key(t.expectedVersion,"expectedVersion")};});
  unique(targets.map(t=>t.recordId),"targets");
  return {version:version(o.version),proposalId:id(o.proposalId,"proposalId"),runId:id(o.runId,"runId"),workspaceId,proposer,toolId:key(o.toolId,"toolId"),toolVersion:key(o.toolVersion,"toolVersion"),arguments:parseAiJson(o.arguments),targets,fingerprint:fingerprint(o.fingerprint),policyVersion:key(o.policyVersion,"policyVersion"),expiresAt:date(o.expiresAt,"expiresAt"),impactSummary:text(o.impactSummary,"impactSummary",2000)};
}
export function parseAiApprovalDecision(value:unknown, expectedWorkspaceId:string):AiApprovalDecision {
  const o=object(value,"approval",["proposalId","workspaceId","fingerprint","actorUserId","policyVersion","decision","decidedAt","expiresAt"]);
  const workspaceId=id(o.workspaceId,"workspaceId");
  if(workspaceId!==id(expectedWorkspaceId,"expectedWorkspaceId")) fail("workspaceId");
  const decidedAt=date(o.decidedAt,"decidedAt"), expiresAt=date(o.expiresAt,"expiresAt");
  if(expiresAt<=decidedAt) fail("expiresAt");
  return {proposalId:id(o.proposalId,"proposalId"),workspaceId,fingerprint:fingerprint(o.fingerprint),actorUserId:id(o.actorUserId,"actorUserId"),policyVersion:key(o.policyVersion,"policyVersion"),decision:enumValue(o.decision,["approved","denied"],"decision"),decidedAt,expiresAt};
}
/** A shape/metadata match is not approval or proof that the fingerprint is genuine. */
export function approvalMetadataMatches(proposal:AiActionProposal, approval:AiApprovalDecision, now:string):boolean {
  const t=date(now,"now");
  return approval.decision==="approved" && approval.workspaceId===proposal.workspaceId &&
    approval.proposalId===proposal.proposalId && approval.fingerprint===proposal.fingerprint &&
    approval.policyVersion===proposal.policyVersion && approval.decidedAt<=t &&
    t<approval.expiresAt && t<proposal.expiresAt;
}
const transitions: Readonly<Record<AiRunState, readonly AiRunState[]>> = {
  accepted:["planning","cancelled","denied","expired","failed"],
  planning:["awaiting_model","cancelled","denied","expired","failed"],
  awaiting_model:["validating","cancelled","expired","failed"],
  validating:["completed","awaiting_approval","cancelled","denied","expired","failed"],
  awaiting_approval:["executing","cancelled","denied","expired","failed"],
  executing:["completed","failed","reconciliation_required"],
  reconciliation_required:["completed","failed"],
  completed:[],failed:[],cancelled:[],expired:[],denied:[]
};
export function parseAiRunState(value:unknown):AiRunState {return enumValue(value,AI_RUN_STATES,"run.state");}
export function canTransitionAiRun(from:unknown,to:unknown):boolean {
  const a=parseAiRunState(from), b=parseAiRunState(to);
  return transitions[a].includes(b);
}
export function assertAiRunTransition(from:unknown,to:unknown):void {
  if(!canTransitionAiRun(from,to)) fail("run.transition");
}
