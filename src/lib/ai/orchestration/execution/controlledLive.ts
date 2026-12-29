import "server-only";
import {record,choice,uuid} from "../registry/metadata";
import {requireCurrentContext,digest,instant} from "../policy/engine";
import {planControlledRouting,QUALIFIED_OLLAMA_DIGEST,QUALIFIED_OLLAMA_MODEL} from "../routing/controlled";
import type {ModelObservation} from "../routing/controlled";
import {createAiRegistry} from "../registry/registry";
import type {AiRouteRequest,AiRoutingPolicy} from "../routing/route";
import {GROQ_MODEL,GROQ_ENDPOINT,QUALIFICATION_PROMPT,runGroqQualification} from "../providers/groq/qualification";
import {OLLAMA_ORIGIN,runOllamaQualification} from "../providers/ollama/qualification";
import {ControlledLiveMeterService,LiveMeterError,CONTROLLED_LIVE_DB,LIVE_RATES,LIVE_METER_REGISTRY_VERSION} from "../metering/controlledLiveService";
import type {LiveTestProvider,LiveMeterDependencies} from "../metering/controlledLiveService";
import {meterUsage,tokenCostMicrounits} from "../metering/contracts";
import type {MeterAttempt,MeterObservation} from "../metering/contracts";

export const LIVE_TEST_VERSION="aio12e-isolated-live-v1";
export const GROQ_MODELS_ENDPOINT="https://api.groq.com/openai/v1/models";
const TAGS=OLLAMA_ORIGIN+"/api/tags",CHAT=OLLAMA_ORIGIN+"/api/chat";
const MAX_BYTES=64000;
type Transport=(url:string,init:RequestInit)=>Promise<Response>;
type Command=Readonly<{version:1;workspaceId:string;periodId:string;requestId:string;runId:string;attemptId:string;receiptId:string;provider:LiveTestProvider}>;
export interface LiveTestDependencies{
 readonly pool:LiveMeterDependencies["pool"];readonly database:string;
 /** Independently queried fixture actor/session evidence. Never accept request-body fields. */
 readonly readContext:()=>Promise<unknown>;
 /** Operator launcher supplies explicit approval and a private, in-process credential only for Groq. */
 readonly approvedProvider:LiveTestProvider;readonly approved:boolean;readonly groqKey?:string;
 readonly transport?:Transport;readonly clock?:()=>string;
}
export type LiveTestResult=Readonly<{version:1;provider:LiveTestProvider|null;modelId:string|null;attemptId:string|null;
 status:"pass"|"denied"|"reconciliation_required"|"failed";reason:string;liveRequests:number;metadataRequests:number;
 upperCostMicrounits:string|null;meterStatus:MeterAttempt["status"]|null;heldMicrounits:string|null;settledMicrounits:string|null;
 usage:ReturnType<typeof meterUsage>;syntheticOnly:true;ordinaryGatewayLiveAllowed:false;productionActivation:false}>;
const reject=():never=>{throw Error("controlled_live_denied");};
function own(v:unknown,key:string):unknown{
 if(!v||typeof v!=="object")return undefined;
 const d=Object.getOwnPropertyDescriptor(v,key);return d&&"value" in d?d.value:undefined;
}
function command(raw:unknown):Command{
 const r=record(raw,"live command",["version","workspaceId","periodId","requestId","runId","attemptId","receiptId","provider"]);
 if(r.version!==1)reject();
 const c={version:1 as const,workspaceId:uuid(r.workspaceId,"workspace"),periodId:uuid(r.periodId,"period"),requestId:uuid(r.requestId,"request"),
  runId:uuid(r.runId,"run"),attemptId:uuid(r.attemptId,"attempt"),receiptId:uuid(r.receiptId,"receipt"),provider:choice(r.provider,["groq","ollama"],"provider")};
 if(new Set([c.workspaceId,c.periodId,c.requestId,c.runId,c.attemptId,c.receiptId]).size!==6)reject();return Object.freeze(c);
}
const exact=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
async function safeJson(res:Response):Promise<unknown>{
 const length=res.headers.get("content-length");
 if(res.status!==200||!/^application\/json(?:;|$)/i.test(res.headers.get("content-type")??"")||
  length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_BYTES)||!res.body){await res.body?.cancel();return reject();}
 const reader=res.body.getReader(),parts:Uint8Array[]=[];let n=0;
 try{for(;;){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>MAX_BYTES){await reader.cancel();return reject();}parts.push(r.value);}
  const data=new Uint8Array(n);let offset=0;for(const p of parts){data.set(p,offset);offset+=p.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
 }finally{reader.releaseLock();}
}
export function validateProviderMetadata(provider:LiveTestProvider,raw:unknown):boolean{
 if(provider==="groq"){
  const list=own(raw,"data");
  return own(raw,"object")==="list"&&Array.isArray(list)&&list.length<=200&&list.filter(m=>own(m,"id")===GROQ_MODEL&&own(m,"object")==="model").length===1;
 }
 const list=own(raw,"models");
 if(!Array.isArray(list)||list.length>200)return false;
 const matches=list.filter(m=>own(m,"name")===QUALIFIED_OLLAMA_MODEL&&own(m,"model")===QUALIFIED_OLLAMA_MODEL);
 if(matches.length!==1)return false;
 const m=matches[0],size=own(m,"size");
 return own(m,"digest")===QUALIFIED_OLLAMA_DIGEST&&typeof size==="number"&&Number.isSafeInteger(size)&&size>=1000000&&
  own(m,"remote_model")==null&&own(m,"remote_host")==null&&own(own(m,"details"),"format")==="gguf";
}
function approvalWindow(now:string){return new Date(Date.parse(now)+55000).toISOString();}
function bound(a:MeterAttempt,c:Command,owner:string,registryVersion:string,upper:string,revision:number,status:MeterAttempt["status"]){
 const r=LIVE_RATES[c.provider],b=a.binding;
 if(a.revision!==revision||a.status!==status||a.creatorId!==owner||b.workspaceId!==c.workspaceId||b.periodId!==c.periodId||
  b.requestId!==c.requestId||b.runId!==c.runId||b.attemptId!==c.attemptId||b.providerId!==c.provider||b.modelId!==r.modelId||
  b.registryVersion!==registryVersion||b.priceVersion!==r.price.priceVersion||!exact(a.price,r.price)||a.inputTokenUpperBound!==1024||
  a.maxOutputTokens!==512||a.reservedMicrounits!==upper||a.syntheticOnly!==true||a.liveDispatchAllowed!==false)reject();
 if((status==="reserved"||status==="inflight")&&(a.heldMicrounits!==upper||a.settledMicrounits!=="0"||a.overrun))reject();
}
function ref(a:MeterAttempt){return {attemptId:a.binding.attemptId,revision:a.revision};}
/** Isolated operator-only, exactly one possible live inference per newly approved command.
 * No application route or ordinary gateway bypass is added. The qualified provider-specific
 * operator harness is reused, with a transport gate that independently enforces the committed
 * durable attempt, current actor, pinned route and exact qualification payload. */
export class ControlledLiveTest{
 readonly #deps:LiveTestDependencies;
 constructor(deps:LiveTestDependencies){
  if(typeof deps.database!=="string"||!CONTROLLED_LIVE_DB.test(deps.database)||!["groq","ollama"].includes(deps.approvedProvider)||
   deps.approved!==true||typeof deps.readContext!=="function"||deps.approvedProvider==="groq"&&
   (typeof deps.groqKey!=="string"||!/^gsk_[A-Za-z0-9_-]{20,200}$/.test(deps.groqKey))||
   deps.approvedProvider==="ollama"&&deps.groqKey!==undefined)reject();
  this.#deps=Object.freeze({...deps});
 }
 async execute(raw:unknown):Promise<LiveTestResult>{
  let c:Command|null=null,last:MeterAttempt|null=null,liveRequests=0,metadataRequests=0,upper:string|null=null,usage:ReturnType<typeof meterUsage>={state:"unknown"};
  let possibleCommit=false,qualificationPassed=false;
  const out=(status:LiveTestResult["status"],reason:string):LiveTestResult=>Object.freeze({version:1,provider:c?.provider??null,
   modelId:c?LIVE_RATES[c.provider].modelId:null,attemptId:c?.attemptId??null,status,reason,liveRequests,metadataRequests,
   upperCostMicrounits:upper,meterStatus:last?.status??null,heldMicrounits:last?.heldMicrounits??null,
   settledMicrounits:last?.settledMicrounits??null,usage:Object.freeze({...usage}),syntheticOnly:true,ordinaryGatewayLiveAllowed:false,productionActivation:false});
  const now=()=>instant(this.#deps.clock?this.#deps.clock():new Date().toISOString());
  const send=this.#deps.transport??((url,init)=>fetch(url,init));
  try{
   c=command(raw);const cmd=c,provider=cmd.provider,r=LIVE_RATES[provider],key=this.#deps.groqKey;
   if(provider!==this.#deps.approvedProvider)reject();
   const initial=requireCurrentContext(await this.#deps.readContext(),now(),cmd.workspaceId,2);
   if(initial.principal.role!=="owner")reject();
   const current=async()=>{
    const a=requireCurrentContext(await this.#deps.readContext(),now(),cmd.workspaceId,2);
    if(a.principal.role!=="owner"||a.principal.userId!==initial.principal.userId||a.sessionId!==initial.sessionId)reject();
    return a;
   };
   const metadataUrl=provider==="groq"?GROQ_MODELS_ENDPOINT:TAGS;
   // Authenticated model-list/loopback tags probe, not an inference.
   metadataRequests++;
   const metadata=await safeJson(await send(metadataUrl,{method:"GET",headers:{Accept:"application/json",...(provider==="groq"?{Authorization:"Bearer "+key}:{})},
    signal:AbortSignal.timeout(10000),redirect:"error",credentials:"omit",cache:"no-store"}));
   if(!validateProviderMetadata(provider,metadata))return out("denied","qualified_model_unavailable");
   const checked=now(),expires=approvalWindow(checked);
   const observation:ModelObservation={version:1,providerId:provider,modelId:r.modelId,availability:"available",checkedAt:checked,expiresAt:expires,
    priceVersion:r.price.priceVersion,localModelDigest:provider==="ollama"?QUALIFIED_OLLAMA_DIGEST:null,estimatedLatencyMs:null};
   const config={version:1,workspaceId:cmd.workspaceId,enabled:true,syntheticOnly:true,allowHostedPublic:provider==="groq",allowLocalPrivate:false,
    allowPublicCrossProviderFallback:false,allowedTasks:["advisory_question"],preferences:{advisory_question:provider==="groq"?"hosted_first":"local_first",
     operational_summary:"local_first",industry_guidance:"lowest_provider_token_cost"},maxTotalCostMicrounits:provider==="groq"?360:0,maxEstimatedLatencyMs:null};
   const request:AiRouteRequest={version:1,workspaceId:cmd.workspaceId,requestId:cmd.requestId,task:"advisory_question",mode:"advisor",sensitivity:"public",
    inputTokenUpperBound:1024,maxOutputTokens:512,requiredCapabilities:["text"]};
   const challenge=async()=>{
    const actor=await current(),time=now();if(time>=expires||time<checked)reject();
    const p=planControlledRouting(request,"public",actor,config,[observation],time),pick=p.route?.selected;
    if(p.outcome!=="selected"||p.executionAllowed!==false||!p.route||p.route.decision.outcome!=="selected"||!pick||
     pick.providerId!==provider||pick.modelId!==r.modelId||pick.priceVersion!==r.price.priceVersion||pick.currency!=="USD"||
     BigInt(pick.estimatedUpperCostMicrounits)!==tokenCostMicrounits(r.price,1024,512))return reject();
    const binding=digest("opossum.aio12e.operator-approval.v1",[LIVE_TEST_VERSION,cmd.workspaceId,cmd.periodId,cmd.requestId,cmd.runId,cmd.attemptId,cmd.receiptId,
     provider,r.modelId,p.route.decision.policyVersion,p.route.registryVersion,pick.estimatedUpperCostMicrounits,actor.principal.userId,actor.sessionId,checked,expires]);
    return {actor,binding,cost:pick.estimatedUpperCostMicrounits};
   };
   const approved=await challenge();upper=String(approved.cost);
   const fresh=async()=>{const fresh=await challenge();if(fresh.binding!==approved.binding)reject();return fresh.actor;};
   const registry=createAiRegistry({version:1,registryVersion:LIVE_METER_REGISTRY_VERSION,providers:[{providerId:provider,configuration:"configured",capabilities:["text"],modelIds:[r.modelId]}],
    models:[{descriptor:{providerId:provider,modelId:r.modelId,availability:"available",capabilities:["text"],contextTokenLimit:1536,outputTokenLimit:512,price:r.price},estimatedLatencyMs:null}]});
   const policy:AiRoutingPolicy={version:1,policyVersion:"aio12e-"+approved.binding,workspaceId:cmd.workspaceId,enabled:true,allowedTasks:["advisory_question"],ranking:"priority_then_cost",
    currency:"USD",maxTotalCostMicrounits:approved.cost,maxEstimatedLatencyMs:null,maxFallbacks:0,allowCrossProviderFallback:false,
    routes:[{providerId:provider,modelId:r.modelId,priority:0,allowedSensitivities:["public"],allowFallback:false}]};
   const meter=new ControlledLiveMeterService({pool:this.#deps.pool,database:this.#deps.database,workspaceId:cmd.workspaceId,periodId:cmd.periodId,registry,policy},
    {userId:initial.principal.userId,sessionId:initial.sessionId});
   possibleCommit=true;
   last=await meter.reserve({version:1,runId:cmd.runId,attemptId:cmd.attemptId,routeRequest:request},await fresh());
   if(last.status!=="reserved")return out(last.status==="inflight"||last.status==="reconciliation_required"?"reconciliation_required":"denied","attempt_already_recorded");
   bound(last,cmd,initial.principal.userId,LIVE_METER_REGISTRY_VERSION,upper,1,"reserved");
   last=await meter.begin(ref(last),await fresh());
   bound(last,cmd,initial.principal.userId,LIVE_METER_REGISTRY_VERSION,upper,2,"inflight");
   let tagsVerified=false;
   const guarded:Transport=async(url,init)=>{
    if(provider==="ollama"&&url===TAGS&&init.method==="GET"){
     if(metadataRequests>=3)reject();metadataRequests++;
     const body=await safeJson(await send(url,init));
     if(!validateProviderMetadata("ollama",body))return reject();
     tagsVerified=true;
     // Reconstruct only the bounded, validated metadata response for the prior qualification parser.
     return new Response(JSON.stringify(body),{status:200,headers:{"content-type":"application/json"}});
    }
    const expected=provider==="groq"?GROQ_ENDPOINT:CHAT;
    if(url!==expected||init.method!=="POST"||init.redirect!=="error"||init.credentials!=="omit"||init.cache!=="no-store"||
     liveRequests!==0||init.signal?.aborted||provider==="ollama"&&!tagsVerified||typeof init.body!=="string")return reject();
    const expectedBody=provider==="groq"?{model:GROQ_MODEL,messages:[{role:"user",content:QUALIFICATION_PROMPT}],max_completion_tokens:512,reasoning_effort:"low",stream:false,n:1}:
     {model:QUALIFIED_OLLAMA_MODEL,messages:[{role:"user",content:QUALIFICATION_PROMPT}],stream:false,keep_alive:0,options:{temperature:0,num_predict:512,num_ctx:2048}};
    if(!exact(JSON.parse(init.body),expectedBody))reject();
    const headers=new Headers(init.headers);
    if(provider==="groq"?headers.get("authorization")!=="Bearer "+key:headers.has("authorization"))reject();
    // This SQL read, with a current fixture actor lock/check, occurs after committed begin and immediately before the one possible inference.
    const confirmed=await meter.inspect(cmd.attemptId,await fresh());
    bound(confirmed,cmd,initial.principal.userId,LIVE_METER_REGISTRY_VERSION,upper!,2,"inflight");
    if(now()>=confirmed.expiresAt||init.signal?.aborted)reject();
    await fresh();
    if(init.signal?.aborted||now()>=confirmed.expiresAt)reject();
    liveRequests=1; // mark possible dispatch BEFORE starting transport; no retry on timeout
    return send(url,init);
   };
   let report:Awaited<ReturnType<typeof runGroqQualification>>|Awaited<ReturnType<typeof runOllamaQualification>>|null=null;
   try{report=provider==="groq"?await runGroqQualification(key,true,guarded):await runOllamaQualification(QUALIFIED_OLLAMA_MODEL,true,guarded);}catch{}
   if(report)usage=meterUsage(report.usage);
   qualificationPassed=!!report&&report.status==="pass"&&report.code==="ok"&&report.attempts===1&&liveRequests===1&&report.gatewayLiveBlocked&&report.httpStatus===200&&
    report.provider===provider&&report.model===r.modelId&&report.syntheticOnly&&report.productionActivation===false&&usage.state==="reported"&&
    usage.inputTokens>=1&&usage.inputTokens<=1024&&usage.outputTokens>=1&&usage.outputTokens<=512&&
    (provider==="groq"||"modelDigest" in report&&report.modelDigest===QUALIFIED_OLLAMA_DIGEST&&report.digestRechecked);
   // Failure/unknown completion is deliberately treated as ambiguous even with a usage count.
   const observationReceipt:MeterObservation={version:1,syntheticOnly:true,receiptId:cmd.receiptId,...last.binding,
    disposition:qualificationPassed?"confirmed_no_inflight":liveRequests===0?"not_dispatched":"ambiguous",
    outcome:qualificationPassed?"success":"failure",failure:qualificationPassed?null:liveRequests===0?"denied":"unavailable",
    usage:liveRequests===0?{state:"unknown"}:usage};
   last=await meter.observe(ref(last),observationReceipt,await current());
   const expectedStatus=qualificationPassed?"settled":liveRequests===0?"released":"reconciliation_required";
   bound(last,cmd,initial.principal.userId,LIVE_METER_REGISTRY_VERSION,upper,3,expectedStatus);
   if(qualificationPassed&&!last.overrun&&usage.state==="reported"&&last.settledMicrounits===String(tokenCostMicrounits(r.price,usage.inputTokens,usage.outputTokens)))
    return out("pass","qualified_usage_settled");
   return out(liveRequests===0?"failed":"reconciliation_required",last.overrun?"reported_overrun":"provider_qualification_not_passed");
  }catch(e){
   const code=e instanceof LiveMeterError?e.code:"controlled_live_verification_failed";
   return out(last!==null||liveRequests>0||possibleCommit&&code==="commit_unknown"?"reconciliation_required":"denied",code);
  }
 }
}
