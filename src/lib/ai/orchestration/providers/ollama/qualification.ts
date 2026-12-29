import "server-only";
import {randomUUID} from "node:crypto";
import {createAiRegistry} from "../../registry/registry";
import {selectAiModel} from "../../routing/route";
import {createAiGateway} from "../../gateway/gateway";
import {adapterFailure,parseAiAdapterResult,parseAiGatewayRequest} from "../../gateway/contracts";
import type {AiAdapterResult,AiProviderAdapter} from "../../gateway/contracts";
import type {AiModelRequest,AiTokenUsage} from "../../contracts/core";
import type {AiRouteRequest,AiRoutingPolicy} from "../../routing/route";
import {QUALIFICATION_PROMPT} from "../groq/qualification";

export const OLLAMA_ORIGIN="http://127.0.0.1:11435";
export const OLLAMA_MODELS=["qwen2.5-coder:7b","gpt-oss:20b"] as const;
export type OllamaModel=typeof OLLAMA_MODELS[number];
export const INPUT_BOUND=1024,OUTPUT_BOUND=512,TIMEOUT_MS=120000,MAX_RESPONSE_BYTES=64000;
const isModel=(v:unknown):v is OllamaModel=>typeof v==="string"&&(OLLAMA_MODELS as readonly string[]).includes(v);
export type QualificationTransport=(url:string,init:RequestInit)=>Promise<Response>;
export type OllamaReport=Readonly<{
 version:1;provider:"ollama";model:OllamaModel|null;status:"pass"|"fail";code:string;attempts:number;metadataRequests:number;
 gatewayLiveBlocked:boolean;httpStatus:number|null;modelDigest:string|null;digestRechecked:boolean;usage:AiTokenUsage;
 elapsedMs:number;syntheticOnly:true;productionActivation:false;providerTokenPriceMicroUsd:0;
}>;
function prop(v:unknown,k:string):unknown {
 if(!v||typeof v!=="object")return undefined;
 const d=Object.getOwnPropertyDescriptor(v,k);return d&&"value" in d?d.value:undefined;
}
const token=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=100000000;
function usageOf(v:unknown):AiTokenUsage{
 const i=prop(v,"prompt_eval_count"),o=prop(v,"eval_count");
 return token(i)&&token(o)?{state:"reported",inputTokens:i,outputTokens:o}:{state:"unknown"};
}
export function normalizeOllamaResponse(v:unknown,r:AiModelRequest):AiAdapterResult{
 const usage=usageOf(v),m=prop(v,"message"),content=prop(m,"content");
 if(prop(v,"model")!==r.modelId||prop(v,"done")!==true||prop(v,"done_reason")!=="stop"||
  prop(m,"role")!=="assistant"||prop(m,"tool_calls")!=null||prop(m,"function_call")!=null||prop(m,"images")!=null||
  typeof content!=="string"||content.length>MAX_RESPONSE_BYTES||
  usage.state!=="reported"||usage.inputTokens<1||usage.outputTokens<1||usage.inputTokens>INPUT_BOUND||usage.outputTokens>OUTPUT_BOUND)
  return adapterFailure(r,"invalid_output",prop(v,"done")===true?"confirmed_no_inflight":"ambiguous",usage);
 return {disposition:"confirmed_no_inflight",result:{outcome:"success",runId:r.runId,attemptId:r.attemptId,text:content,usage}};
}
async function boundedJson(response:Response):Promise<unknown>{
 const n=response.headers.get("content-length");
 if(!/^application\/json(?:;|$)/i.test(response.headers.get("content-type")??"")||
  n!==null&&(!/^\d+$/.test(n)||Number(n)>MAX_RESPONSE_BYTES)||!response.body){
  await response.body?.cancel();throw Error("response_shape");
 }
 const reader=response.body.getReader(),parts:Uint8Array[]=[];let bytes=0;
 try{for(;;){const item=await reader.read();if(item.done)break;bytes+=item.value.length;
  if(bytes>MAX_RESPONSE_BYTES){await reader.cancel();throw Error("response_limit");}parts.push(item.value);}
  const all=new Uint8Array(bytes);let offset=0;for(const part of parts){all.set(part,offset);offset+=part.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(all));
 }finally{reader.releaseLock();}
}
function installedDigest(v:unknown,model:OllamaModel):string|null{
 const models=prop(v,"models");if(!Array.isArray(models)||models.length>200)return null;
 const matches=models.filter(m=>prop(m,"name")===model&&prop(m,"model")===model);
 if(matches.length!==1)return null;
 const m=matches[0],d=prop(m,"digest"),size=prop(m,"size");
 if(typeof d!=="string"||!/^[a-f0-9]{64}$/.test(d)||typeof size!=="number"||!Number.isSafeInteger(size)||size<1000000||
   prop(m,"remote_model")!=null||prop(m,"remote_host")!=null||prop(prop(m,"details"),"format")!=="gguf")return null;
 return d;
}
/** Only the controlled local daemon launched by the operator harness is eligible.
 * No caller prompt, arbitrary endpoint, cloud tag, tool, credentials, retries or fallback. */
export async function runOllamaQualification(model:unknown,approved:boolean,transport:QualificationTransport=(url,init)=>fetch(url,init)):Promise<OllamaReport>{
 const started=Date.now();let attempts=0,metadataRequests=0,blocked=false,httpStatus:number|null=null,digest:string|null=null,rechecked=false;
 const report=(status:"pass"|"fail",code:string,usage:AiTokenUsage={state:"unknown"}):OllamaReport=>({
  version:1,provider:"ollama",model:isModel(model)?model:null,status,code,attempts,metadataRequests,gatewayLiveBlocked:blocked,
  httpStatus,modelDigest:digest,digestRechecked:rechecked,usage,elapsedMs:Math.max(0,Date.now()-started),syntheticOnly:true,
  productionActivation:false,providerTokenPriceMicroUsd:0
 });
 if(approved!==true||!isModel(model))return report("fail","approval_or_model_invalid");
 const tags=async():Promise<string|null>=>{
  metadataRequests++;
  const r=await transport(OLLAMA_ORIGIN+"/api/tags",{method:"GET",headers:{Accept:"application/json"},signal:AbortSignal.timeout(10000),
   redirect:"error",credentials:"omit",cache:"no-store"});
  if(r.status!==200){await r.body?.cancel();throw Error("metadata_failed");}
  return installedDigest(await boundedJson(r),model);
 };
 try{digest=await tags();}catch{return report("fail","metadata_unavailable");}
 if(!digest)return report("fail","local_model_not_verified");
 const workspaceId=randomUUID(),requestId=randomUUID(),runId=randomUUID(),attemptId=randomUUID();
 const routeRequest:AiRouteRequest={version:1,workspaceId,requestId,task:"advisory_question",mode:"advisor",sensitivity:"public",
  inputTokenUpperBound:INPUT_BOUND,maxOutputTokens:OUTPUT_BOUND,requiredCapabilities:["text"]};
 const policy:AiRoutingPolicy={version:1,policyVersion:"aio12b-local-synthetic",workspaceId,enabled:true,allowedTasks:["advisory_question"],ranking:"priority_then_cost",
  currency:"USD",maxTotalCostMicrounits:0,maxEstimatedLatencyMs:null,maxFallbacks:0,allowCrossProviderFallback:false,
  routes:[{providerId:"ollama",modelId:model,priority:0,allowedSensitivities:["public"],allowFallback:false}]};
 const registry=createAiRegistry({version:1,registryVersion:"aio12b-ollama-synthetic",providers:[{providerId:"ollama",configuration:"configured",capabilities:["text"],modelIds:[model]}],
  models:[{descriptor:{providerId:"ollama",modelId:model,availability:"available",capabilities:["text"],contextTokenLimit:2048,outputTokenLimit:OUTPUT_BOUND,
   price:{state:"verified",priceVersion:"local-provider-token-charge-zero",currency:"USD",inputMicrounitsPerMillionTokens:0,outputMicrounitsPerMillionTokens:0}},estimatedLatencyMs:null}]});
 const route=selectAiModel(registry,routeRequest,policy,workspaceId);
 if(route.decision.outcome!=="selected"||route.selected?.providerId!=="ollama"||route.selected.modelId!==model||
  route.selected.estimatedUpperCostMicrounits!==0)return report("fail","route_denied");
 const request=parseAiGatewayRequest({version:1,workspaceId,requestId,modelRequest:{version:1,runId,attemptId,providerId:"ollama",modelId:model,
  input:QUALIFICATION_PROMPT,maxOutputTokens:OUTPUT_BOUND,deadlineAt:new Date(Date.now()+TIMEOUT_MS).toISOString(),responseKind:"text"}});
 let invoked=false;
 const adapter:AiProviderAdapter=Object.freeze({providerId:"ollama",execution:"live",async invoke(r:AiModelRequest,ctx:{signal:AbortSignal;timeoutMs:number}){
  if(invoked||r!==request.modelRequest||r.input!==QUALIFICATION_PROMPT||ctx.signal.aborted||Date.now()>=Date.parse(r.deadlineAt))return adapterFailure(r,"denied","confirmed_no_inflight");
  invoked=true;attempts++;
  try{
   const res=await transport(OLLAMA_ORIGIN+"/api/chat",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},
    body:JSON.stringify({model,messages:[{role:"user",content:QUALIFICATION_PROMPT}],stream:false,keep_alive:0,
     ...(model==="gpt-oss:20b"?{think:"low"}:{}),options:{temperature:0,num_predict:OUTPUT_BOUND,num_ctx:2048}}),
    signal:ctx.signal,redirect:"error",credentials:"omit",cache:"no-store"});
   httpStatus=res.status;
   if(res.status!==200){await res.body?.cancel();return adapterFailure(r,res.status===404?"invalid_input":res.status===429?"rate_limited":res.status===401||res.status===403?"denied":"unavailable","ambiguous");}
   try{return normalizeOllamaResponse(await boundedJson(res),r);}catch{return adapterFailure(r,ctx.signal.aborted?"timeout":"invalid_output","ambiguous");}
  }catch{return adapterFailure(r,ctx.signal.aborted?"timeout":"unavailable","ambiguous");}
 }});
 const denied=await createAiGateway([adapter]).execute({registry,routeRequest,policy,expectedWorkspaceId:workspaceId,request});
 if(denied.reason!=="live_disabled"||denied.disposition!=="not_dispatched"||attempts!==0||invoked)return report("fail","ordinary_gateway_boundary_failed");
 blocked=true;
 const remaining=Date.parse(request.modelRequest.deadlineAt)-Date.now();
 if(remaining<=0)return report("fail","deadline_exceeded");
 const signal=AbortSignal.timeout(remaining);
 const parsed=parseAiAdapterResult(await adapter.invoke(request.modelRequest,{signal,timeoutMs:remaining}),request.modelRequest);
 if(signal.aborted)return report("fail","timeout",parsed.result.usage);
 if(parsed.result.outcome!=="success")return report("fail",parsed.result.error.category,parsed.result.usage);
 if(parsed.result.text.trim()!=="4")return report("fail","synthetic_answer_mismatch",parsed.result.usage);
 try{rechecked=await tags()===digest;}catch{return report("fail","metadata_recheck_failed",parsed.result.usage);}
 if(!rechecked)return report("fail","model_digest_changed",parsed.result.usage);
 return report("pass","ok",parsed.result.usage);
}
