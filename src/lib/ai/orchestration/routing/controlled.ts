import "server-only";
import { createAiRegistry } from "../registry/registry";
import type { AiRegistry } from "../registry/registry";
import { boundedList, choice, distinct, flag, integer, record, uuid } from "../registry/metadata";
import { evaluateDataPolicy, requireCurrentContext, instant, digest } from "../policy/engine";
import { parseAiRouteRequest, parseAiRoutingPolicy, selectAiModel, selectAiFallback } from "./route";
import type { AiRouteRequest, AiRoutingPolicy, AiRoutePlan, AiPreviousAttempt } from "./route";
import { GROQ_MODEL, PRICE_VERSION } from "../providers/groq/qualification";

export const CONTROLLED_ROUTE_VERSION = "aio12c-routing-preview-v1";
export const OBSERVATION_MAX_AGE_MS = 60_000;
export const QUALIFIED_OLLAMA_MODEL = "qwen2.5-coder:7b";
export const QUALIFIED_OLLAMA_DIGEST = "dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364";
const LOCAL_PRICE_VERSION = "local-provider-token-charge-zero";
const TASKS = ["advisory_question","operational_summary","industry_guidance"] as const;
type Task = typeof TASKS[number];
const PREFERENCES = ["local_first","hosted_first","lowest_provider_token_cost"] as const;
type Preference = typeof PREFERENCES[number];
type Provider = "ollama" | "groq";
const PROVIDERS = ["ollama","groq"] as const;
type EvidenceStatus = "eligible" | "missing" | "stale" | "unavailable" | "identity_mismatch" | "price_mismatch";
export type ModelObservation = Readonly<{
 version:1; providerId:Provider; modelId:string; availability:"available"|"unavailable"|"unknown";
 checkedAt:string; expiresAt:string; priceVersion:string; localModelDigest:string|null; estimatedLatencyMs:number|null;
}>;
export type ControlledRoutingConfig = Readonly<{
 version:1; workspaceId:string; enabled:boolean; syntheticOnly:true; allowHostedPublic:boolean; allowLocalPrivate:boolean;
 allowPublicCrossProviderFallback:boolean; allowedTasks:readonly Task[];
 preferences:Readonly<Record<Task,Preference>>; maxTotalCostMicrounits:number; maxEstimatedLatencyMs:number|null;
}>;
export type ControlledRoutePlan = Readonly<{
 version:1; mode:"controlled_synthetic_routing_preview"; outcome:"selected"|"denied"|"unavailable"; reason:string;
 phase:"initial"|"fallback"; route:AiRoutePlan|null; observations:readonly Readonly<{providerId:Provider;modelId:string;status:EvidenceStatus}>[];
 syntheticOnly:true; executionAllowed:false; externalEgressAllowed:false; accountingRequiredBeforeLive:true;
}>;
const definitions = Object.freeze({
 ollama:Object.freeze({modelId:QUALIFIED_OLLAMA_MODEL,priceVersion:LOCAL_PRICE_VERSION,input:0,output:0,digest:QUALIFIED_OLLAMA_DIGEST}),
 groq:Object.freeze({modelId:GROQ_MODEL,priceVersion:PRICE_VERSION,input:170000,output:360000,digest:null})
});
type Review = {request:AiRouteRequest;registry:AiRegistry;policy:AiRoutingPolicy;observations:ControlledRoutePlan["observations"]};
const issued = new WeakMap<ControlledRoutePlan,{request:AiRouteRequest;policyVersion:string;providerId:string;modelId:string}>();
function frozen<T>(value:T):T{
 // Only internally constructed or parsed plain-data results reach this helper.
 if(value&&typeof value==="object"&&!Object.isFrozen(value)){
  for(const v of Object.values(value as object))frozen(v);
  Object.freeze(value);
 }
 return value;
}
function parseConfig(value:unknown):ControlledRoutingConfig{
 const c=record(value,"controlled routing config",["version","workspaceId","enabled","syntheticOnly","allowHostedPublic","allowLocalPrivate",
  "allowPublicCrossProviderFallback","allowedTasks","preferences","maxTotalCostMicrounits","maxEstimatedLatencyMs"]);
 if(c.version!==1||c.syntheticOnly!==true)throw Error("Invalid controlled config.");
 const preferences=record(c.preferences,"task preferences",TASKS);
 const tasks=boundedList(c.allowedTasks,"allowedTasks",TASKS.length).map(x=>choice(x,TASKS,"task"));distinct(tasks,x=>x,"allowedTasks");
 return {version:1,workspaceId:uuid(c.workspaceId,"workspace"),enabled:flag(c.enabled,"enabled"),syntheticOnly:true,
  allowHostedPublic:flag(c.allowHostedPublic,"hosted public"),allowLocalPrivate:flag(c.allowLocalPrivate,"local private"),
  allowPublicCrossProviderFallback:flag(c.allowPublicCrossProviderFallback,"public fallback"),allowedTasks:tasks.sort(),
  preferences:{advisory_question:choice(preferences.advisory_question,PREFERENCES,"preference"),operational_summary:choice(preferences.operational_summary,PREFERENCES,"preference"),
   industry_guidance:choice(preferences.industry_guidance,PREFERENCES,"preference")},
  maxTotalCostMicrounits:integer(c.maxTotalCostMicrounits,"budget",0,Number.MAX_SAFE_INTEGER),
  maxEstimatedLatencyMs:c.maxEstimatedLatencyMs===null?null:integer(c.maxEstimatedLatencyMs,"latency",1,3600000)};
}
function parseObservations(value:unknown):ModelObservation[]{
 const entries=boundedList(value,"provider observations",2).map((raw):ModelObservation=>{
  const o=record(raw,"provider observation",["version","providerId","modelId","availability","checkedAt","expiresAt","priceVersion","localModelDigest","estimatedLatencyMs"]);
  if(o.version!==1||typeof o.modelId!=="string"||o.modelId.length>128||typeof o.priceVersion!=="string"||o.priceVersion.length>128||
   !(o.localModelDigest===null||typeof o.localModelDigest==="string"&&/^[a-f0-9]{64}$/.test(o.localModelDigest)))throw Error("Invalid observation.");
  return {version:1,providerId:choice(o.providerId,PROVIDERS,"provider"),modelId:o.modelId,
   availability:choice(o.availability,["available","unavailable","unknown"],"availability"),checkedAt:instant(o.checkedAt),expiresAt:instant(o.expiresAt),
   priceVersion:o.priceVersion,localModelDigest:o.localModelDigest,
   estimatedLatencyMs:o.estimatedLatencyMs===null?null:integer(o.estimatedLatencyMs,"estimated latency",1,3600000)};
 });
 distinct(entries,x=>x.providerId,"provider observations");
 return entries;
}
function statusFor(provider:Provider,o:ModelObservation|undefined,now:string):EvidenceStatus {
 if(!o)return "missing";
 const d=definitions[provider];
 if(o.modelId!==d.modelId||o.localModelDigest!==d.digest)return "identity_mismatch";
 if(o.priceVersion!==d.priceVersion)return "price_mismatch";
 if(o.checkedAt>now||now>=o.expiresAt||o.expiresAt<=o.checkedAt||
  Date.parse(o.expiresAt)-Date.parse(o.checkedAt)>OBSERVATION_MAX_AGE_MS)return "stale";
 if(o.availability!=="available")return "unavailable";
 return "eligible";
}
function result(phase:ControlledRoutePlan["phase"],outcome:ControlledRoutePlan["outcome"],reason:string,route:AiRoutePlan|null=null,
 observations:ControlledRoutePlan["observations"]=[]):ControlledRoutePlan{
 return frozen({version:1,mode:"controlled_synthetic_routing_preview",outcome,reason,phase,route,observations,
  syntheticOnly:true,executionAllowed:false,externalEgressAllowed:false,accountingRequiredBeforeLive:true});
}
function review(rawRequest:unknown,classification:unknown,rawContext:unknown,rawConfig:unknown,rawObservations:unknown,nowValue:unknown,
 phase:ControlledRoutePlan["phase"]):Review|ControlledRoutePlan {
 const deny=(reason:string)=>result(phase,"denied",reason);
 try{
  const now=instant(nowValue),request=parseAiRouteRequest(rawRequest),config=parseConfig(rawConfig);
  const c=choice(classification,["public","workspace_private","restricted","secret"],"trusted classification");
  if(c==="secret"||c==="restricted"||request.sensitivity==="restricted")return deny("classification_denied");
  if(request.sensitivity!==c)return deny("classification_mismatch");
  if(config.workspaceId!==request.workspaceId)return deny("workspace_mismatch");
  if(!config.enabled)return deny("policy_disabled");
  if(request.mode==="draft"||request.task==="draft_action_proposal")return deny("draft_mode_disabled");
  if(!config.allowedTasks.includes(request.task as Task))return deny("task_not_allowed");
  // AIO.7 independently validates current synthetic actor and authority; never grants actual egress.
  const trusted=requireCurrentContext(rawContext,now,request.workspaceId,request.mode==="observer"?0:1);
  const decision=evaluateDataPolicy({destination:"synthetic_local",mode:request.mode},c,trusted,request.workspaceId,now);
  if(decision.outcome!=="eligible_for_synthetic_review"||decision.executionAllowed!==false)return deny("policy_review_denied");
  if(c==="workspace_private"&&!config.allowLocalPrivate)return deny("local_private_not_allowed");
  if(request.inputTokenUpperBound>1024||request.maxOutputTokens>512)return deny("qualification_token_limit");
  const observations=parseObservations(rawObservations);
  const inspected=PROVIDERS.map(providerId=>({providerId,modelId:definitions[providerId].modelId,
   status:statusFor(providerId,observations.find(o=>o.providerId===providerId),now)}));
  const models=PROVIDERS.map(providerId=>{
   const d=definitions[providerId],o=observations.find(x=>x.providerId===providerId);
   const eligible=inspected.find(x=>x.providerId===providerId)!.status==="eligible";
   return {descriptor:{providerId,modelId:d.modelId,availability:eligible?"available":"unavailable",capabilities:["text"],
    contextTokenLimit:1536,outputTokenLimit:512,price:{state:"verified",priceVersion:d.priceVersion,currency:"USD",
     inputMicrounitsPerMillionTokens:d.input,outputMicrounitsPerMillionTokens:d.output}},estimatedLatencyMs:eligible?o!.estimatedLatencyMs:null};
  });
  const registryVersion="aio12c-"+digest("opossum.aio12c.registry.v1",inspected.map(x=>{const o=observations.find(o=>o.providerId===x.providerId);return [x.providerId,x.modelId,x.status,o?.modelId??null,o?.availability??null,o?.checkedAt??null,o?.expiresAt??null,o?.priceVersion??null,o?.localModelDigest??null,o?.estimatedLatencyMs??null];}));
  const registry=createAiRegistry({version:1,registryVersion,providers:PROVIDERS.map(providerId=>({providerId,configuration:"configured",
   capabilities:["text"],modelIds:[definitions[providerId].modelId]})),models});
  const preference=config.preferences[request.task as Task],publicRequest=c==="public";
  const cross=publicRequest&&config.allowHostedPublic&&config.allowPublicCrossProviderFallback;
  // Pin all policy fields and actor/session binding; fresh observations may change on a later preview,
  // but a changed policy or actor cannot reuse a previous route.
  const policyVersion="aio12c-"+digest("opossum.aio12c.policy.v1",[CONTROLLED_ROUTE_VERSION,config.workspaceId,trusted.principal.userId,trusted.sessionId,
   trusted.principal.role,trusted.authorityCeiling,config.enabled,config.allowHostedPublic,config.allowLocalPrivate,config.allowPublicCrossProviderFallback,
   config.allowedTasks,TASKS.map(t=>config.preferences[t]),config.maxTotalCostMicrounits,config.maxEstimatedLatencyMs,request.task,request.mode,c]);
  const policy=parseAiRoutingPolicy({version:1,policyVersion,workspaceId:request.workspaceId,enabled:true,allowedTasks:config.allowedTasks,
   ranking:preference==="lowest_provider_token_cost"?"lowest_cost":"priority_then_cost",currency:"USD",maxTotalCostMicrounits:config.maxTotalCostMicrounits,
   maxEstimatedLatencyMs:config.maxEstimatedLatencyMs,maxFallbacks:cross?1:0,allowCrossProviderFallback:cross,
   routes:PROVIDERS.filter(p=>p==="ollama"||publicRequest&&config.allowHostedPublic).map(providerId=>({providerId,modelId:definitions[providerId].modelId,
    priority:preference==="hosted_first"?(providerId==="groq"?0:1):(providerId==="ollama"?0:1),
    allowedSensitivities:providerId==="groq"?["public"]:config.allowLocalPrivate?["public","workspace_private"]:["public"],allowFallback:cross}))});
  return {request,policy,registry,observations:inspected};
 }catch{return deny("invalid_or_untrusted_evidence");}
}
function isPlan(value:Review|ControlledRoutePlan):value is ControlledRoutePlan{return "outcome" in value;}
/**
 * Server-only metadata preview. Every argument (including classification, actor, configuration
 * and observations) must originate from trusted server/operator evidence, never browser/model fields.
 * No network, database, prompt, adapter invocation, authorization grant or budget reservation.
 */
export function planControlledRouting(rawRequest:unknown,classification:unknown,rawContext:unknown,rawConfig:unknown,rawObservations:unknown,now:unknown):ControlledRoutePlan{
 const r=review(rawRequest,classification,rawContext,rawConfig,rawObservations,now,"initial");
 if(isPlan(r))return r;
 const route=selectAiModel(r.registry,r.request,r.policy,r.request.workspaceId);
 const p=result("initial",route.decision.outcome,route.decision.reason,route,r.observations);
 if(route.decision.outcome==="selected"&&route.selected)issued.set(p,{request:frozen(r.request),policyVersion:r.policy.policyVersion,providerId:route.selected.providerId,modelId:route.selected.modelId});
 return p;
}
function attemptOf(raw:unknown):AiPreviousAttempt{
 const a=record(raw,"trusted prior attempt",["providerId","modelId","failure","disposition","consumedOrReservedMicrounits"]);
 if(typeof a.modelId!=="string")throw Error("Invalid prior attempt.");
 return {providerId:choice(a.providerId,PROVIDERS,"provider"),modelId:a.modelId,
  failure:choice(a.failure,["unavailable","rate_limited","timeout","invalid_output","denied","internal"],"failure"),
  disposition:choice(a.disposition,["confirmed_no_inflight","ambiguous"],"disposition"),
  consumedOrReservedMicrounits:integer(a.consumedOrReservedMicrounits,"prior cost",0,Number.MAX_SAFE_INTEGER)};
}
/** Synthetic fallback preview only. Requires an actual in-process initial plan and trusted
 * settlement metadata; a serialized plan is not a receipt. No automatic retry/dispatch.
 * Durable attempt settlement, reservations and authenticated live execution are later gates.
 */
export function planControlledFallback(rawRequest:unknown,classification:unknown,rawContext:unknown,rawConfig:unknown,rawObservations:unknown,
 initial:ControlledRoutePlan,rawAttempt:unknown,now:unknown):ControlledRoutePlan{
 const r=review(rawRequest,classification,rawContext,rawConfig,rawObservations,now,"fallback");
 if(isPlan(r))return r;
 const deny=(reason:string)=>result("fallback","denied",reason,null,r.observations);
 const prior=issued.get(initial);
 if(!prior||prior.policyVersion!==r.policy.policyVersion||JSON.stringify(prior.request)!==JSON.stringify(r.request))return deny("fallback_binding_mismatch");
 let attempt:AiPreviousAttempt;
 try{attempt=attemptOf(rawAttempt);}catch{return deny("invalid_prior_attempt");}
 if(attempt.providerId!==prior.providerId||attempt.modelId!==prior.modelId)return deny("fallback_attempt_mismatch");
 // No fallback can be called an authorization, even when the simulated previous attempt settled.
 const route=selectAiFallback(r.registry,r.request,r.policy,r.request.workspaceId,{version:1,originalRequest:prior.request,
  policyVersion:prior.policyVersion,currency:"USD",attempts:[attempt]});
 return result("fallback",route.decision.outcome,route.decision.reason,route,r.observations);
}
