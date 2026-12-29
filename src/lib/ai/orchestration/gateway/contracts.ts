import type { AiError, AiErrorCategory, AiModelRequest, AiModelResult, AiTokenUsage } from "../contracts/core";
import { parseAiJson, parseAiTokenUsage } from "../contracts/validation";
import { choice, integer, invalid, metadataKey, record, uuid, version } from "../registry/metadata";

export const AI_GATEWAY_MAX_BYTES = 64000;
export const AI_GATEWAY_MAX_ATTEMPT_MS = 120000;
const ERROR_CATEGORIES = ["invalid_input","denied","unavailable","timeout","rate_limited","budget_exceeded","invalid_output","conflict","internal"] as const;
const ERROR_MESSAGES: Readonly<Record<AiErrorCategory,string>> = {
  invalid_input:"The AI request is invalid.",
  denied:"AI execution is not permitted.",
  unavailable:"The selected AI service is unavailable.",
  timeout:"The AI attempt exceeded its deadline.",
  rate_limited:"The AI service reported a rate limit.",
  budget_exceeded:"The AI request exceeds its configured limits.",
  invalid_output:"The AI response could not be validated.",
  conflict:"The AI request no longer matches its routing decision.",
  internal:"The AI attempt failed."
};
export interface AiGatewayRequest {
  readonly version: 1;
  readonly workspaceId: string;
  readonly requestId: string;
  readonly modelRequest: AiModelRequest;
}
export interface AiAdapterContext {
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}
export type AiAdapterDisposition = "confirmed_no_inflight" | "ambiguous";
export interface AiAdapterResult {
  readonly result: AiModelResult;
  readonly disposition: AiAdapterDisposition;
}
export interface AiProviderAdapter {
  readonly providerId: string;
  readonly execution: "offline_fixture" | "live";
  /** A provider adapter never owns routing or authorization. */
  readonly invoke: (request: AiModelRequest, context: AiAdapterContext) => Promise<unknown>;
}
export function boundedText(value:unknown,field:string):string {
  if(typeof value!=="string"||!value.trim()||value.includes("\u0000")||
      value.length>AI_GATEWAY_MAX_BYTES||new TextEncoder().encode(value).length>AI_GATEWAY_MAX_BYTES) invalid(field);
  return value;
}
function timestamp(value:unknown,field:string):string {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)||
      !Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value) invalid(field);
  return value;
}
export function parseAiModelRequest(value:unknown):AiModelRequest {
  const o=record(value,"model request",["version","runId","attemptId","providerId","modelId","input","maxOutputTokens","deadlineAt","responseKind"]);
  return {version:version(o.version),runId:uuid(o.runId,"runId"),attemptId:uuid(o.attemptId,"attemptId"),
    providerId:metadataKey(o.providerId,"providerId"),modelId:metadataKey(o.modelId,"modelId"),
    input:boundedText(o.input,"input"),maxOutputTokens:integer(o.maxOutputTokens,"maxOutputTokens",1,100000),
    deadlineAt:timestamp(o.deadlineAt,"deadlineAt"),responseKind:choice(o.responseKind,["text","structured"],"responseKind")};
}
export function parseAiGatewayRequest(value:unknown):AiGatewayRequest {
  const o=record(value,"gateway request",["version","workspaceId","requestId","modelRequest"]);
  return {version:version(o.version),workspaceId:uuid(o.workspaceId,"workspaceId"),requestId:uuid(o.requestId,"requestId"),modelRequest:parseAiModelRequest(o.modelRequest)};
}
export function safeAiError(category:AiErrorCategory,disposition:AiAdapterDisposition|"not_dispatched"):AiError {
  return {category,message:ERROR_MESSAGES[category],
    retryable:disposition==="confirmed_no_inflight"&&(category==="unavailable"||category==="rate_limited")};
}
export function failureResult(request:AiModelRequest,category:AiErrorCategory,
  disposition:AiAdapterDisposition|"not_dispatched",usage:AiTokenUsage={state:"unknown"}):AiModelResult {
  return {outcome:"failure",runId:request.runId,attemptId:request.attemptId,error:safeAiError(category,disposition),usage};
}
export function adapterFailure(request:AiModelRequest,category:AiErrorCategory,
  disposition:AiAdapterDisposition="ambiguous",usage:AiTokenUsage={state:"unknown"}):AiAdapterResult {
  return {disposition,result:failureResult(request,category,disposition,usage)};
}
/** Structured AIO.3 fixtures are bounded JSON objects, NOT schema validated domain objects. */
export function verifyResponseText(value:unknown,responseKind:AiModelRequest["responseKind"]):string {
  const text=boundedText(value,"response text");
  if(responseKind==="structured"){
    let parsed:unknown;
    try{parsed=JSON.parse(text);}catch{invalid("structured response JSON");}
    if(!parsed||typeof parsed!=="object"||Array.isArray(parsed)) invalid("structured response object");
    parseAiJson(parsed);
  }
  return text;
}
/** Validate shape, correlation and usage. Never propagate provider-supplied error messages or retry flags. */
export function parseAiAdapterResult(value:unknown,request:AiModelRequest):AiAdapterResult {
  const e=record(value,"adapter result",["result","disposition"]);
  const disposition=choice(e.disposition,["confirmed_no_inflight","ambiguous"],"disposition");
  if(!e.result||typeof e.result!=="object") invalid("result");
  const outcome=Object.getOwnPropertyDescriptor(e.result,"outcome");
  if(!outcome||!("value" in outcome)) invalid("outcome");
  const o=outcome.value==="success"?
    record(e.result,"model result",["outcome","runId","attemptId","text","usage"]):
    record(e.result,"model result",["outcome","runId","attemptId","error","usage"]);
  if(uuid(o.runId,"runId")!==request.runId||uuid(o.attemptId,"attemptId")!==request.attemptId) invalid("result correlation");
  const usage=parseAiTokenUsage(o.usage);
  if(o.outcome==="success"){
    if(disposition!=="confirmed_no_inflight") invalid("ambiguous success");
    // Preserve validated usage if text is rejected; the provider may already have incurred usage.
    try{
      const text=verifyResponseText(o.text,request.responseKind);
      return {disposition,result:{outcome:"success",runId:request.runId,attemptId:request.attemptId,text,usage}};
    }catch{
      return adapterFailure(request,"invalid_output",disposition,usage);
    }
  }
  if(o.outcome!=="failure") invalid("outcome");
  const error=record(o.error,"adapter error",["category","message","retryable"]);
  const category=choice(error.category,ERROR_CATEGORIES,"error.category");
  if(typeof error.message!=="string"||typeof error.retryable!=="boolean") invalid("error shape");
  return adapterFailure(request,category,disposition,usage);
}
