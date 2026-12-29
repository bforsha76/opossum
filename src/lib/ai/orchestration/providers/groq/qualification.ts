import "server-only";
import {randomUUID} from "node:crypto";
import {createAiRegistry} from "../../registry/registry";
import {selectAiModel} from "../../routing/route";
import {createAiGateway} from "../../gateway/gateway";
import {adapterFailure,parseAiAdapterResult,parseAiGatewayRequest} from "../../gateway/contracts";
import type {AiAdapterResult,AiProviderAdapter} from "../../gateway/contracts";
import type {AiErrorCategory,AiModelRequest,AiTokenUsage} from "../../contracts/core";
import type {AiRouteRequest,AiRoutingPolicy} from "../../routing/route";

// Operator-only synthetic qualification. Never use this module to send business context.
export const GROQ_MODEL="openai/gpt-oss-20b";
export const GROQ_ENDPOINT="https://api.groq.com/openai/v1/chat/completions";
export const QUALIFICATION_PROMPT="Synthetic arithmetic test only: a fictional shop needs 12 panels and has 8 panels. How many additional panels are required? Reply with only the integer.";
export const INPUT_BOUND=1024,OUTPUT_BOUND=512,TIMEOUT_MS=20000,MAX_RESPONSE_BYTES=64000;
export const PRICE_VERSION="groq-public-2026-12-28";
const UNIT_INPUT=170000,UNIT_OUTPUT=360000;
const estimatedCost=(i:number,o:number)=>Math.ceil(i*UNIT_INPUT/1000000)+Math.ceil(o*UNIT_OUTPUT/1000000);
export const COST_CEILING_MICRO_USD=estimatedCost(INPUT_BOUND,OUTPUT_BOUND);
export type QualificationTransport=(url:string,init:RequestInit)=>Promise<Response>;
export type QualificationReport=Readonly<{
 version:1;provider:"groq";model:string;status:"pass"|"fail";code:string;attempts:number;
 gatewayLiveBlocked:boolean;httpStatus:number|null;usage:AiTokenUsage;estimatedUpperCostMicroUsd:number;
 estimatedReportedTokenCostMicroUsd:number|null;elapsedMs:number;syntheticOnly:true;productionActivation:false;
}>;
function prop(v:unknown,k:string):unknown {
 if(!v||typeof v!=="object")return undefined;
 const d=Object.getOwnPropertyDescriptor(v,k);return d&&"value" in d?d.value:undefined;
}
const validToken=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=100000000;
function readUsage(v:unknown):AiTokenUsage {
 const u=prop(v,"usage"),i=prop(u,"prompt_tokens"),o=prop(u,"completion_tokens"),total=prop(u,"total_tokens");
 return validToken(i)&&validToken(o)&&validToken(total)&&i+o===total?{state:"reported",inputTokens:i,outputTokens:o}:{state:"unknown"};
}
export function normalizeGroqQualificationResponse(v:unknown,r:AiModelRequest):AiAdapterResult {
 const usage=readUsage(v),choices=prop(v,"choices");
 if(prop(v,"model")!==GROQ_MODEL||!Array.isArray(choices)||choices.length!==1)return adapterFailure(r,"invalid_output","ambiguous",usage);
 const choice=prop(choices,"0"),message=prop(choice,"message"),content=prop(message,"content");
 if(prop(choice,"index")!==0||prop(choice,"finish_reason")!=="stop"||prop(message,"role")!=="assistant"||
   prop(message,"tool_calls")!=null||prop(message,"function_call")!=null||prop(message,"refusal")!=null||
   typeof content!=="string"||content.length>MAX_RESPONSE_BYTES)
   return adapterFailure(r,"invalid_output","confirmed_no_inflight",usage);
 if(usage.state!=="reported"||usage.inputTokens<1||usage.outputTokens<1||
   usage.inputTokens>INPUT_BOUND||usage.outputTokens>OUTPUT_BOUND)return adapterFailure(r,"invalid_output","confirmed_no_inflight",usage);
 // No provider reasoning, metadata, tool output, or arbitrary content is emitted by the qualification report.
 return {disposition:"confirmed_no_inflight",result:{outcome:"success",runId:r.runId,attemptId:r.attemptId,text:content,usage}};
}
async function boundedJson(r:Response):Promise<unknown>{
 const n=r.headers.get("content-length");
 if(n!==null&&(!/^\d+$/.test(n)||Number(n)>MAX_RESPONSE_BYTES)) {await r.body?.cancel();throw Error("response_limit");}
 if(!r.body)throw Error("response_body");
 const reader=r.body.getReader(),parts:Uint8Array[]=[];let bytes=0;
 try{
  for(;;){const item=await reader.read();if(item.done)break;bytes+=item.value.length;if(bytes>MAX_RESPONSE_BYTES){await reader.cancel();throw Error("response_limit");}parts.push(item.value);}
  const all=new Uint8Array(bytes);let offset=0;for(const p of parts){all.set(p,offset);offset+=p.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(all));
 }finally{reader.releaseLock();}
}
function httpCategory(status:number):AiErrorCategory{
 if(status===401||status===403)return "denied";
 if(status===429)return "rate_limited";
 if(status===408)return "timeout";
 if(status===400||status===404||status===422)return "invalid_input";
 if(status>=500)return "unavailable";
 return "invalid_output";
}
function approvedKey(key:unknown):key is string{return typeof key==="string"&&/^gsk_[A-Za-z0-9_-]{20,200}$/.test(key);}

/** No caller-supplied prompt, model, endpoint, budget, workspace, policy or tools.
 * One invocation is an operator-approved single synthetic attempt; no retry or fallback.
 * The ordinary gateway must independently deny live dispatch, even for this fixture.
 */
export async function runGroqQualification(key:unknown,approved:boolean,transport:QualificationTransport=(url,init)=>fetch(url,init)):Promise<QualificationReport>{
 const started=Date.now();let attempts=0,blocked=false,httpStatus:number|null=null;
 const report=(status:"pass"|"fail",code:string,usage:AiTokenUsage={state:"unknown"}):QualificationReport=>({
  version:1,provider:"groq",model:GROQ_MODEL,status,code,attempts,gatewayLiveBlocked:blocked,httpStatus,usage,
  estimatedUpperCostMicroUsd:COST_CEILING_MICRO_USD,
  estimatedReportedTokenCostMicroUsd:usage.state==="reported"?estimatedCost(usage.inputTokens,usage.outputTokens):null,
  elapsedMs:Math.max(0,Date.now()-started),syntheticOnly:true,productionActivation:false
 });
 if(approved!==true||!approvedKey(key))return report("fail","approval_or_key_invalid");
 const workspaceId=randomUUID(),requestId=randomUUID(),runId=randomUUID(),attemptId=randomUUID();
 const routeRequest:AiRouteRequest={version:1,workspaceId,requestId,task:"advisory_question",mode:"advisor",sensitivity:"public",
  inputTokenUpperBound:INPUT_BOUND,maxOutputTokens:OUTPUT_BOUND,requiredCapabilities:["text"]};
 const policy:AiRoutingPolicy={version:1,policyVersion:"aio12a-synthetic-only",workspaceId,enabled:true,allowedTasks:["advisory_question"],ranking:"priority_then_cost",
  currency:"USD",maxTotalCostMicrounits:COST_CEILING_MICRO_USD,maxEstimatedLatencyMs:null,maxFallbacks:0,allowCrossProviderFallback:false,
  routes:[{providerId:"groq",modelId:GROQ_MODEL,priority:0,allowedSensitivities:["public"],allowFallback:false}]};
 const registry=createAiRegistry({version:1,registryVersion:"aio12a-groq-synthetic",providers:[{providerId:"groq",configuration:"configured",capabilities:["text"],modelIds:[GROQ_MODEL]}],
  models:[{descriptor:{providerId:"groq",modelId:GROQ_MODEL,availability:"available",capabilities:["text"],contextTokenLimit:131072,outputTokenLimit:65536,
   price:{state:"verified",priceVersion:PRICE_VERSION,currency:"USD",inputMicrounitsPerMillionTokens:UNIT_INPUT,outputMicrounitsPerMillionTokens:UNIT_OUTPUT}},estimatedLatencyMs:null}]});
 const route=selectAiModel(registry,routeRequest,policy,workspaceId);
 if(route.decision.outcome!=="selected"||route.selected?.providerId!=="groq"||route.selected.modelId!==GROQ_MODEL||
  route.selected.estimatedUpperCostMicrounits!==COST_CEILING_MICRO_USD)return report("fail","route_denied");
 const request=parseAiGatewayRequest({version:1,workspaceId,requestId,modelRequest:{version:1,runId,attemptId,providerId:"groq",modelId:GROQ_MODEL,
  input:QUALIFICATION_PROMPT,maxOutputTokens:OUTPUT_BOUND,deadlineAt:new Date(Date.now()+TIMEOUT_MS).toISOString(),responseKind:"text"}});
 let invoked=false;
 const adapter:AiProviderAdapter=Object.freeze({providerId:"groq",execution:"live",async invoke(r:AiModelRequest,ctx:{signal:AbortSignal;timeoutMs:number}){
  if(invoked||r!==request.modelRequest||r.input!==QUALIFICATION_PROMPT||ctx.signal.aborted||Date.now()>=Date.parse(r.deadlineAt))return adapterFailure(r,"denied","confirmed_no_inflight");
  invoked=true;attempts++;
  try{
   const response=await transport(GROQ_ENDPOINT,{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Accept":"application/json"},
    body:JSON.stringify({model:GROQ_MODEL,messages:[{role:"user",content:QUALIFICATION_PROMPT}],max_completion_tokens:OUTPUT_BOUND,reasoning_effort:"low",stream:false,n:1}),
    signal:ctx.signal,redirect:"error",credentials:"omit",cache:"no-store"});
   httpStatus=response.status;
   if(!response.ok){await response.body?.cancel();return adapterFailure(r,httpCategory(response.status),"ambiguous");}
   if(!/^application\/json(?:;|$)/i.test(response.headers.get("content-type")??"")){await response.body?.cancel();return adapterFailure(r,"invalid_output","ambiguous");}
   try{return normalizeGroqQualificationResponse(await boundedJson(response),r);}
   catch{return adapterFailure(r,ctx.signal.aborted?"timeout":"invalid_output","ambiguous");}
  }catch{return adapterFailure(r,ctx.signal.aborted?"timeout":"unavailable","ambiguous");}
 }});
 // Call the real application gateway first: any unexpected dispatch blocks this diagnostic.
 const denied=await createAiGateway([adapter]).execute({registry,routeRequest,policy,expectedWorkspaceId:workspaceId,request});
 if(denied.reason!=="live_disabled"||denied.disposition!=="not_dispatched"||attempts!==0||invoked)return report("fail","ordinary_gateway_boundary_failed");
 blocked=true;
 // This independent operator-only diagnostic is not an application request or a production authorization.
 const remaining=Date.parse(request.modelRequest.deadlineAt)-Date.now();
 if(remaining<=0)return report("fail","deadline_exceeded");
 const signal=AbortSignal.timeout(remaining);
 const parsed=parseAiAdapterResult(await adapter.invoke(request.modelRequest,{signal,timeoutMs:remaining}),request.modelRequest);
 if(signal.aborted)return report("fail","timeout",parsed.result.usage);
 if(parsed.result.outcome!=="success")return report("fail",parsed.result.error.category,parsed.result.usage);
 if(parsed.result.text.trim()!=="4")return report("fail","synthetic_answer_mismatch",parsed.result.usage);
 return report("pass","ok",parsed.result.usage);
}
