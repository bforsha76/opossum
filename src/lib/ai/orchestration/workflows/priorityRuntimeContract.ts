import {localModelInput,parsePriorityModelOutput,PRIORITY_BRIEF_VERSION,QUALIFIED_LOCAL_MODEL} from "./priorityBrief";
import type {PriorityBrief,Recommendation} from "./priorityBrief";
export const PRIORITY_DIGEST="dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364";
export const ID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const HASH=/^[a-f0-9]{64}$/;
const states=["proposed","approved","denied","inflight","settled","reconciliation_required","cancelled"] as const;
export type PriorityState=typeof states[number];
export type PriorityCommand=Readonly<{action:"propose"|"approve"|"deny"|"inspect";probeId:string}>;
export type PriorityProjection=Readonly<{probeId:string;state:PriorityState;provider:"ollama";model:typeof QUALIFIED_LOCAL_MODEL;workflow:typeof PRIORITY_BRIEF_VERSION;evidence:PriorityBrief;fingerprint:string;result:{recommendations:readonly Recommendation[]}|null;providerTokenCostMicrounits:"0"}>;
export type PriorityClaim=Readonly<{probeId:string;ticket:string;deadlineAt:string;provider:"ollama";model:typeof QUALIFIED_LOCAL_MODEL;workflow:typeof PRIORITY_BRIEF_VERSION;evidence:PriorityBrief;fingerprint:string}>;
const obj=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
const exact=(v:Record<string,unknown>,ks:string[])=>Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
export const validId=(v:unknown):v is string=>typeof v==="string"&&ID.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const hash=(v:unknown):v is string=>typeof v==="string"&&HASH.test(v);
export function parsePriorityCommand(v:unknown):PriorityCommand|null{
 const r=obj(v);if(!r||!exact(r,["action","probeId"])||!validId(r.probeId)||!(r.action==="propose"||r.action==="approve"||r.action==="deny"||r.action==="inspect"))return null;
 return {action:r.action,probeId:r.probeId};
}
export function parseRuntimeEvidence(v:unknown):PriorityBrief|null{
 try{
  const r=obj(v);if(!r||!exact(r,["version","asOf","counts","recommendations","scope","providerDispatched","recordsChanged"]))return null;
  const b=v as PriorityBrief,input=localModelInput(b);
  if(input.counts.tasks>100||!Array.isArray(b.recommendations)||b.recommendations.length!==input.allowedRecommendations.length||
   !input.allowedRecommendations.every((x,i)=>b.recommendations[i]===x))return null;
  return Object.freeze({version:PRIORITY_BRIEF_VERSION,asOf:input.asOf,counts:input.counts,recommendations:input.allowedRecommendations,scope:"returned_records_only",providerDispatched:false,recordsChanged:false});
 }catch{return null;}
}
function common(r:Record<string,unknown>){return r.provider==="ollama"&&r.model===QUALIFIED_LOCAL_MODEL&&r.workflow===PRIORITY_BRIEF_VERSION&&validId(r.probeId)&&hash(r.fingerprint);}
export function parseRuntimeProjection(v:unknown,c:PriorityCommand):PriorityProjection|null{
 const r=obj(v);if(!r||!exact(r,["probeId","state","provider","model","workflow","evidence","fingerprint","result","providerTokenCostMicrounits"])||!common(r)||r.probeId!==c.probeId||r.providerTokenCostMicrounits!=="0"||!states.includes(r.state as PriorityState))return null;
 if(c.action==="approve"&&r.state!=="approved"||c.action==="deny"&&r.state!=="denied")return null;
 const evidence=parseRuntimeEvidence(r.evidence);if(!evidence)return null;
 const ranked=r.state==="settled"?parsePriorityModelOutput(r.result,evidence):null;
 if(r.state==="settled"?!ranked:r.result!==null)return null;
 return {probeId:c.probeId,state:r.state as PriorityState,provider:"ollama",model:QUALIFIED_LOCAL_MODEL,workflow:PRIORITY_BRIEF_VERSION,evidence,fingerprint:r.fingerprint as string,result:ranked?{recommendations:ranked}:null,providerTokenCostMicrounits:"0"};
}
export function parseRuntimeClaim(v:unknown,now=Date.now()):PriorityClaim|null{
 const r=obj(v);if(!r||!exact(r,["probeId","ticket","deadlineAt","provider","model","workflow","evidence","fingerprint"])||!common(r)||!validId(r.ticket)||typeof r.deadlineAt!=="string")return null;
 const time=Date.parse(r.deadlineAt),evidence=parseRuntimeEvidence(r.evidence);
 if(!evidence||!Number.isFinite(time)||time<=now||time-now>115000)return null;
 return {probeId:r.probeId as string,ticket:r.ticket,deadlineAt:r.deadlineAt,provider:"ollama",model:QUALIFIED_LOCAL_MODEL,workflow:PRIORITY_BRIEF_VERSION,evidence,fingerprint:r.fingerprint as string};
}
