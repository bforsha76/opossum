import "server-only";
import {choice,currency,integer,metadataKey,record,uuid} from "../registry/metadata";
import {instant} from "../policy/engine";
import type {AiModelPrice,AiTokenUsage} from "../contracts/core";

export const METER_POLICY_VERSION="synthetic-aio9-v1";
export const MAX_ATTEMPT_RECORDS=256;
export const RESERVATION_TTL_MS=120_000;
const MAX_TOKENS=100_000_000;
export type VerifiedPrice=Extract<AiModelPrice,{state:"verified"}>;
export type BudgetConfig=Readonly<{version:1;workspaceId:string;periodId:string;currency:string;
 startsAt:string;endsAt:string;limitMicrounits:number}>;
export type MeterStatus="reserved"|"inflight"|"settled"|"released"|"reconciliation_required";
export type Failure="unavailable"|"rate_limited"|"timeout"|"invalid_output"|"denied"|"internal"|"invalid_input"|"budget_exceeded"|"conflict";
export type Disposition="confirmed_no_inflight"|"ambiguous"|"not_dispatched";
export type MeterBinding=Readonly<{workspaceId:string;periodId:string;requestId:string;runId:string;attemptId:string;
 providerId:string;modelId:string;registryVersion:string;priceVersion:string}>;
export type MeterObservation=Readonly<MeterBinding & {version:1;syntheticOnly:true;receiptId:string;
 disposition:Disposition;outcome:"success"|"failure";failure:Failure|null;usage:AiTokenUsage}>;
export type MeterResolution=Readonly<MeterBinding & {version:1;syntheticOnly:true;receiptId:string;
 resolution:"confirmed_no_charge"|"reported";usage:AiTokenUsage}>;
export type MeterAttempt=Readonly<{binding:MeterBinding;creatorId:string;status:MeterStatus;revision:number;
 reservedAt:string;expiresAt:string;price:VerifiedPrice;inputTokenUpperBound:number;maxOutputTokens:number;
 reservedMicrounits:string;heldMicrounits:string;settledMicrounits:string;usage:AiTokenUsage;
 disposition:Disposition|null;outcome:"success"|"failure"|null;failure:Failure|null;
 overrun:boolean;reconciledBy:string|null;syntheticOnly:true;liveDispatchAllowed:false}>;
export type BudgetSnapshot=Readonly<{workspaceId:string;periodId:string;currency:string;startsAt:string;endsAt:string;
 limitMicrounits:string;heldMicrounits:string;settledMicrounits:string;availableMicrounits:string;overageMicrounits:string;
 blocked:boolean;unresolvedAttempts:number;attemptCount:number;syntheticOnly:true;liveDispatchAllowed:false}>;
export type MeterEvent=Readonly<{sequence:number;attemptId:string;revision:number;status:MeterStatus;
 occurredAt:string;heldMicrounits:string;settledMicrounits:string;overrun:boolean;receiptId:string|null}>;
export class MeteringError extends Error{
 constructor(readonly code:"invalid_input"|"denied"|"conflict"|"budget_exceeded"|"price_unavailable"|"reconciliation_required"|"capacity"|"expired"|"clock_regression"){
  super("Synthetic AI metering "+code+".");this.name="MeteringError";}
}
export const reject=(code:MeteringError["code"]):never=>{throw new MeteringError(code);};
export function checked<T>(fn:()=>T):T{try{return fn();}catch(e){if(e instanceof MeteringError)throw e;return reject("invalid_input");}}
export function parseBudget(value:unknown):BudgetConfig{
 const r=record(value,"budget",["version","workspaceId","periodId","currency","startsAt","endsAt","limitMicrounits"]);
 if(r.version!==1)throw Error("version");
 const startsAt=instant(r.startsAt),endsAt=instant(r.endsAt);
 if(startsAt>=endsAt||Date.parse(endsAt)-Date.parse(startsAt)>366*86400000)throw Error("period");
 return Object.freeze({version:1,workspaceId:uuid(r.workspaceId,"workspace"),periodId:uuid(r.periodId,"period"),
  currency:currency(r.currency,"currency"),startsAt,endsAt,limitMicrounits:integer(r.limitMicrounits,"limit",0,Number.MAX_SAFE_INTEGER)});
}
export function parsePrice(value:unknown):VerifiedPrice{
 const r=record(value,"price",["state","priceVersion","currency","inputMicrounitsPerMillionTokens","outputMicrounitsPerMillionTokens"]);
 if(r.state!=="verified")return reject("price_unavailable");
 return Object.freeze({state:"verified",priceVersion:metadataKey(r.priceVersion,"price version"),currency:currency(r.currency,"currency"),
  inputMicrounitsPerMillionTokens:integer(r.inputMicrounitsPerMillionTokens,"input rate",0,Number.MAX_SAFE_INTEGER),
  outputMicrounitsPerMillionTokens:integer(r.outputMicrounitsPerMillionTokens,"output rate",0,Number.MAX_SAFE_INTEGER)});
}
/** Exact nonnegative integer millionths of a currency unit, rounded up separately to match AIO.2.
 * BigInt preserves an actual overrun even if it exceeds JavaScript's safe integer range. */
export function tokenCostMicrounits(price:unknown,input:unknown,output:unknown):bigint{
 return checked(()=>{
  const p=parsePrice(price),i=integer(input,"input tokens",0,MAX_TOKENS),o=integer(output,"output tokens",0,MAX_TOKENS);
  const ceil=(x:bigint)=>(x+999999n)/1000000n;
  return ceil(BigInt(i)*BigInt(p.inputMicrounitsPerMillionTokens))+ceil(BigInt(o)*BigInt(p.outputMicrounitsPerMillionTokens));
 });
}
export function meterUsage(value:unknown):AiTokenUsage{
 if(!value||typeof value!=="object")throw Error("usage");
 const state=Object.getOwnPropertyDescriptor(value,"state");
 if(!state||!("value" in state))throw Error("usage state");
 if(state.value==="unknown"){record(value,"usage",["state"]);return Object.freeze({state:"unknown"});}
 const r=record(value,"usage",["state","inputTokens","outputTokens"]);
 return Object.freeze({state:choice(r.state,["reported","estimated"],"usage"),inputTokens:integer(r.inputTokens,"input tokens",0,MAX_TOKENS),
  outputTokens:integer(r.outputTokens,"output tokens",0,MAX_TOKENS)});
}
const bindingKeys=["workspaceId","periodId","requestId","runId","attemptId","providerId","modelId","registryVersion","priceVersion"];
function binding(r:Record<string,unknown>):MeterBinding{
 return {workspaceId:uuid(r.workspaceId,"workspace"),periodId:uuid(r.periodId,"period"),requestId:uuid(r.requestId,"request"),
 runId:uuid(r.runId,"run"),attemptId:uuid(r.attemptId,"attempt"),providerId:metadataKey(r.providerId,"provider"),
 modelId:metadataKey(r.modelId,"model"),registryVersion:metadataKey(r.registryVersion,"registry"),priceVersion:metadataKey(r.priceVersion,"price")};
}
function receipt(r:Record<string,unknown>){
 if(r.version!==1||r.syntheticOnly!==true)throw Error("receipt authority");
 return {version:1 as const,syntheticOnly:true as const,receiptId:uuid(r.receiptId,"receipt"),...binding(r)};
}
export function parseObservation(value:unknown):MeterObservation{
 const r=record(value,"meter observation",["version","syntheticOnly","receiptId",...bindingKeys,"disposition","outcome","failure","usage"]);
 const outcome=choice(r.outcome,["success","failure"],"outcome"),disposition=choice(r.disposition,["confirmed_no_inflight","ambiguous","not_dispatched"],"disposition"),
  failure=r.failure===null?null:choice(r.failure,["unavailable","rate_limited","timeout","invalid_output","denied","internal","invalid_input","budget_exceeded","conflict"],"failure"),usage=meterUsage(r.usage);
 if((outcome==="success")!==(failure===null)||outcome==="success"&&disposition!=="confirmed_no_inflight")throw Error("outcome correlation");
 return Object.freeze({...receipt(r),outcome,disposition,failure,usage});
}
export function parseResolution(value:unknown):MeterResolution{
 const r=record(value,"meter resolution",["version","syntheticOnly","receiptId",...bindingKeys,"resolution","usage"]);
 const resolution=choice(r.resolution,["confirmed_no_charge","reported"],"resolution"),usage=meterUsage(r.usage);
 if(resolution==="reported"?usage.state!=="reported":usage.state!=="unknown")throw Error("resolution usage");
 return Object.freeze({...receipt(r),resolution,usage});
}
export function parseAttemptRef(value:unknown):{attemptId:string;revision:number}{
 const r=record(value,"attempt reference",["attemptId","revision"]);
 return {attemptId:uuid(r.attemptId,"attempt"),revision:integer(r.revision,"revision",1,Number.MAX_SAFE_INTEGER)};
}

/** Extract only metering metadata from a trusted AIO.3 gateway result. Never retain prompts, text,
 * diagnostics or retry flags. This is not a provider receipt authentication mechanism. */
export function observationFromGateway(b:MeterBinding,receiptId:unknown,value:unknown):MeterObservation{
 return checked(()=>{
  const o=record(value,"gateway outcome",["version","requestId","route","disposition","reason","result"]);
  if(o.version!==1||uuid(o.requestId,"request")!==b.requestId)reject("denied");
  const disposition=choice(o.disposition,["confirmed_no_inflight","ambiguous","not_dispatched"],"disposition");
  if(!o.result||typeof o.result!=="object")throw Error("result");
  const d=Object.getOwnPropertyDescriptor(o.result,"outcome");
  if(!d||!("value" in d))throw Error("outcome");
  const outcome=choice(d.value,["success","failure"],"outcome");
  const r=record(o.result,"model result",outcome==="success"?["outcome","runId","attemptId","text","usage"]:["outcome","runId","attemptId","error","usage"]);
  if(uuid(r.runId,"run")!==b.runId||uuid(r.attemptId,"attempt")!==b.attemptId)reject("denied");
  if(disposition!=="not_dispatched"){
    const route=record(o.route,"route",["version","registryVersion","workspaceId","requestId","decision","selected","exclusions","remainingBudgetBeforeSelectionMicrounits"]);
    const selected=record(route.selected,"candidate",["providerId","modelId","priority","priceVersion","currency","estimatedUpperCostMicrounits","estimatedLatencyMs"]);
    if(route.version!==1||route.registryVersion!==b.registryVersion||uuid(route.workspaceId,"workspace")!==b.workspaceId||
       uuid(route.requestId,"request")!==b.requestId||selected.providerId!==b.providerId||selected.modelId!==b.modelId||selected.priceVersion!==b.priceVersion)reject("denied");
  }
  const error=outcome==="failure"?record(r.error,"gateway error",["category","message","retryable"]):null;
  return parseObservation({version:1,syntheticOnly:true,receiptId,...b,disposition,outcome,failure:error?.category??null,usage:r.usage});
 });
}
