import "server-only";
import {choice,record,uuid} from "../registry/metadata";
import {digest,fingerprint,instant,requireCurrentContext} from "../policy/engine";
import type {TrustedPolicyContext} from "../policy/engine";
import {planControlledRouting,QUALIFIED_OLLAMA_MODEL} from "../routing/controlled";
import {GROQ_MODEL,PRICE_VERSION,QUALIFICATION_PROMPT} from "../providers/groq/qualification";
import {createAiRegistry} from "../registry/registry";
import type {AiRouteRequest,AiRoutingPolicy} from "../routing/route";
import {createAiGateway} from "../gateway/gateway";
import {adapterFailure} from "../gateway/contracts";
import type {AiProviderAdapter} from "../gateway/contracts";
import type {AiModelRequest} from "../contracts/core";
import {SyntheticDurableMeterService,DurableMeterError,DURABLE_METER_DB} from "../metering/durableService";
import type {DurableMeterDependencies} from "../metering/durableService";
import {tokenCostMicrounits} from "../metering/contracts";
import type {MeterAttempt,VerifiedPrice} from "../metering/contracts";

export const EXECUTION_VERSION="aio12d-controlled-simulation-v1";
export const METER_REGISTRY_VERSION="aio12d-qualified-fixtures-v1";
export const FIXTURE_RATES=Object.freeze({
 groq:Object.freeze({modelId:"groq-gpt-oss-20b",qualifiedModel:GROQ_MODEL,price:Object.freeze({state:"verified",priceVersion:PRICE_VERSION,currency:"USD",inputMicrounitsPerMillionTokens:170000,outputMicrounitsPerMillionTokens:360000} as const)}),
 ollama:Object.freeze({modelId:"ollama-qwen2.5-coder-7b",qualifiedModel:QUALIFIED_OLLAMA_MODEL,price:Object.freeze({state:"verified",priceVersion:"local-provider-token-charge-zero",currency:"USD",inputMicrounitsPerMillionTokens:0,outputMicrounitsPerMillionTokens:0} as const)})
});
type Provider=keyof typeof FIXTURE_RATES;
const SCENARIOS=["reported_success","ambiguous_timeout","unknown_usage","reported_overrun","not_dispatched"] as const;
type Scenario=typeof SCENARIOS[number];
type Command=Readonly<{version:1;workspaceId:string;periodId:string;requestId:string;runId:string;attemptId:string;receiptId:string;scenario:Scenario}>;
export type ExecutionEvidence=Readonly<{context:unknown;config:unknown;observations:unknown}>;
type Internal=Readonly<{command:Command;actor:TrustedPolicyContext;request:AiRouteRequest;provider:Provider;modelId:string;cost:number;binding:string}>;
export type ExecutionChallenge=Readonly<{version:1;binding:string;provider:Provider;modelId:string;upperCostMicrounits:number;syntheticOnly:true;liveDispatchAllowed:false}>;
export type ExecutionResult=Readonly<{version:1;outcome:"settled"|"released"|"denied"|"reconciliation_required"|"overrun";reason:string;
 provider:Provider|null;attemptId:string|null;fixtureInvocations:0|1;meterStatus:MeterAttempt["status"]|null;heldMicrounits:string|null;settledMicrounits:string|null;
 syntheticOnly:true;liveDispatchAllowed:false;externalEgressAllowed:false;productionBillingEnabled:false}>;
function reject():never{throw Error("Controlled execution authorization denied.");}
function parseCommand(raw:unknown):Command{
 const r=record(raw,"execution command",["version","workspaceId","periodId","requestId","runId","attemptId","receiptId","scenario"]);
 if(r.version!==1)reject();
 const c={version:1 as const,workspaceId:uuid(r.workspaceId,"workspace"),periodId:uuid(r.periodId,"period"),requestId:uuid(r.requestId,"request"),
  runId:uuid(r.runId,"run"),attemptId:uuid(r.attemptId,"attempt"),receiptId:uuid(r.receiptId,"receipt"),scenario:choice(r.scenario,SCENARIOS,"scenario")};
 if(new Set([c.workspaceId,c.periodId,c.requestId,c.runId,c.attemptId,c.receiptId]).size!==6)reject();
 return Object.freeze(c);
}
function prepare(command:Command,evidence:ExecutionEvidence,nowValue:unknown):Internal{
 const now=instant(nowValue),e=record(evidence,"trusted runtime evidence",["context","config","observations"]);
 const actor=requireCurrentContext(e.context,now,command.workspaceId,2);
 if(actor.principal.role!=="owner")reject();
 // A fixed public synthetic fixture; no caller-provided input, classification, tools or arbitrary task.
 const request:AiRouteRequest={version:1,workspaceId:command.workspaceId,requestId:command.requestId,
  task:"advisory_question",mode:"advisor",sensitivity:"public",inputTokenUpperBound:1024,maxOutputTokens:512,requiredCapabilities:["text"]};
 const p=planControlledRouting(request,"public",actor,e.config,e.observations,now),pick=p.route?.selected;
 if(p.outcome!=="selected"||p.phase!=="initial"||p.executionAllowed!==false||!pick||!p.route||p.route.decision.outcome!=="selected")return reject();
 const provider=choice(pick.providerId,["groq","ollama"],"qualified provider"),rate=FIXTURE_RATES[provider];
 if(pick.modelId!==rate.qualifiedModel||pick.currency!=="USD"||pick.priceVersion!==rate.price.priceVersion||
  BigInt(pick.estimatedUpperCostMicrounits)!==tokenCostMicrounits(rate.price,1024,512))reject();
 const binding=digest("opossum.aio12d.authorization.v1",[EXECUTION_VERSION,command.workspaceId,command.periodId,command.requestId,command.runId,
  command.attemptId,command.receiptId,command.scenario,actor.principal.userId,actor.sessionId,actor.principal.role,actor.authorityCeiling,
  p.route.decision.policyVersion,p.route.registryVersion,provider,pick.modelId,pick.priceVersion,pick.estimatedUpperCostMicrounits]);
 return {command,actor,request,provider,modelId:pick.modelId,cost:pick.estimatedUpperCostMicrounits,binding};
}
/** Server/operator-only challenge. This is not a permission or authentication token. */
export function previewControlledExecution(raw:unknown,evidence:ExecutionEvidence,now:unknown):ExecutionChallenge|null{
 try{const p=prepare(parseCommand(raw),evidence,now);return Object.freeze({version:1,binding:p.binding,provider:p.provider,
  modelId:p.modelId,upperCostMicrounits:p.cost,syntheticOnly:true,liveDispatchAllowed:false});}catch{return null;}
}
function requireApproval(raw:unknown,p:Internal,nowValue:unknown){
 const now=instant(nowValue),a=record(raw,"independent operator approval",["version","syntheticOnly","decision","binding","workspaceId","ownerId","sessionId","checkedAt","expiresAt"]);
 const checked=instant(a.checkedAt),expires=instant(a.expiresAt);
 if(a.version!==1||a.syntheticOnly!==true||a.decision!=="approved"||fingerprint(a.binding)!==p.binding||
  uuid(a.workspaceId,"workspace")!==p.command.workspaceId||uuid(a.ownerId,"owner")!==p.actor.principal.userId||
  uuid(a.sessionId,"session")!==p.actor.sessionId||checked>now||now>=expires||expires<=checked||Date.parse(expires)-Date.parse(checked)>60000)reject();
 // Snapshot normalized immutable approval, never retain unparsed input.
 return Object.freeze({version:1,syntheticOnly:true,decision:"approved",binding:p.binding,workspaceId:p.command.workspaceId,
  ownerId:p.actor.principal.userId,sessionId:p.actor.sessionId,checkedAt:checked,expiresAt:expires});
}
function meterConfiguration(p:Internal){
 const rate=FIXTURE_RATES[p.provider],registry=createAiRegistry({version:1,registryVersion:METER_REGISTRY_VERSION,
  providers:[{providerId:"fake",configuration:"configured",capabilities:["text"],modelIds:[rate.modelId]}],
  models:[{descriptor:{providerId:"fake",modelId:rate.modelId,availability:"available",capabilities:["text"],contextTokenLimit:1536,
   outputTokenLimit:512,price:rate.price},estimatedLatencyMs:null}]});
 // Immutable binding covers selected model, budget, approval scope, actor, request and observation snapshot.
 const policy:AiRoutingPolicy={version:1,policyVersion:"aio12d-"+p.binding,workspaceId:p.command.workspaceId,enabled:true,
  allowedTasks:["advisory_question"],ranking:"priority_then_cost",currency:"USD",maxTotalCostMicrounits:p.cost,
  maxEstimatedLatencyMs:null,maxFallbacks:0,allowCrossProviderFallback:false,
  routes:[{providerId:"fake",modelId:rate.modelId,priority:0,allowedSensitivities:["public"],allowFallback:false}]};
 return {registry,policy};
}
function bound(a:MeterAttempt,p:Internal,status:MeterAttempt["status"],revision:number){
 const b=a.binding,c=p.command,r=FIXTURE_RATES[p.provider];
 const price:VerifiedPrice=r.price;
 if(a.status!==status||a.revision!==revision||a.creatorId!==p.actor.principal.userId||b.workspaceId!==c.workspaceId||b.periodId!==c.periodId||
  b.requestId!==c.requestId||b.runId!==c.runId||b.attemptId!==c.attemptId||b.providerId!=="fake"||b.modelId!==r.modelId||
  b.registryVersion!==METER_REGISTRY_VERSION||b.priceVersion!==price.priceVersion||a.price.currency!==price.currency||
  a.price.inputMicrounitsPerMillionTokens!==price.inputMicrounitsPerMillionTokens||a.price.outputMicrounitsPerMillionTokens!==price.outputMicrounitsPerMillionTokens||
  a.inputTokenUpperBound!==1024||a.maxOutputTokens!==512||a.reservedMicrounits!==String(p.cost)||a.syntheticOnly!==true||a.liveDispatchAllowed!==false)reject();
 if((status==="reserved"||status==="inflight")&&(a.heldMicrounits!==String(p.cost)||a.settledMicrounits!=="0"||a.overrun))reject();
}
function ref(a:MeterAttempt){return {attemptId:a.binding.attemptId,revision:a.revision};}
export interface ControlledExecutionDependencies{
 readonly pool:DurableMeterDependencies["pool"];readonly database:string;
 /** Only a trusted server-side fixture resolver may provide authority/configuration/observations. */
 readonly readEvidence:()=>Promise<ExecutionEvidence>;readonly clock?:()=>string;
}
/** Synthetic durable rehearsal only. Uses AIO.9D's real guarded service and existing AIO.3
 * offline gateway. There is deliberately no transport dependency, real provider adapter,
 * browser endpoint, business input, production billing or automatic fallback. */
export class ControlledExecutionCoordinator{
 readonly #deps:ControlledExecutionDependencies;
 constructor(deps:ControlledExecutionDependencies){
  if(typeof deps.database!=="string"||!DURABLE_METER_DB.test(deps.database)||typeof deps.readEvidence!=="function"||
   (deps.clock!==undefined&&typeof deps.clock!=="function"))reject();
  this.#deps=Object.freeze({...deps});
 }
 async execute(rawCommand:unknown,rawApproval:unknown):Promise<ExecutionResult>{
  let p:Internal|null=null,last:MeterAttempt|null=null,fixtureInvocations:0|1=0,phase:"authorization"|"reserve"|"begin"|"inflight"|"settle"="authorization";
  const result=(outcome:ExecutionResult["outcome"],reason:string):ExecutionResult=>Object.freeze({version:1,outcome,reason,
   provider:p?.provider??null,attemptId:p?.command.attemptId??null,fixtureInvocations,meterStatus:last?.status??null,
   heldMicrounits:last?.heldMicrounits??null,settledMicrounits:last?.settledMicrounits??null,syntheticOnly:true,liveDispatchAllowed:false,
   externalEgressAllowed:false,productionBillingEnabled:false});
  const now=()=>instant(this.#deps.clock?this.#deps.clock():new Date().toISOString());
  try{
   const command=parseCommand(rawCommand),evidence=await this.#deps.readEvidence();
   p=prepare(command,evidence,now());const approval=requireApproval(rawApproval,p,now()),original=p;
   const fresh=async()=>{
    const e=await this.#deps.readEvidence(),next=prepare(command,e,now());
    if(next.binding!==original.binding)reject();requireApproval(approval,next,now());return next.actor;
   };
   const config=meterConfiguration(p),meter=new SyntheticDurableMeterService({pool:this.#deps.pool,database:this.#deps.database,
    workspaceId:command.workspaceId,periodId:command.periodId,...config},{userId:p.actor.principal.userId,sessionId:p.actor.sessionId});
   phase="reserve";last=await meter.reserve({version:1,runId:command.runId,attemptId:command.attemptId,routeRequest:p.request},await fresh());
   // Idempotent reserve may return terminal or inflight state after a process restart. Never redispatch.
   if(last.status!=="reserved")return result(last.status==="inflight"||last.status==="reconciliation_required"?"reconciliation_required":"denied","attempt_already_recorded");
   bound(last,p,"reserved",1);
   phase="begin";last=await meter.begin(ref(last),await fresh());bound(last,p,"inflight",2);
   phase="inflight";await fresh(); // a revoked/expired approval after committed begin never invokes even a fixture
   const scenario=command.scenario;
   const adapter:AiProviderAdapter={providerId:"fake",execution:"offline_fixture",async invoke(r:AiModelRequest){
    if(fixtureInvocations!==0||r.input!==QUALIFICATION_PROMPT)return adapterFailure(r,"denied","ambiguous");
    fixtureInvocations=1;
    if(scenario==="ambiguous_timeout")return adapterFailure(r,"timeout","ambiguous");
    if(scenario==="unknown_usage")return adapterFailure(r,"unavailable","confirmed_no_inflight");
    if(scenario==="reported_overrun")return adapterFailure(r,"invalid_output","confirmed_no_inflight",{state:"reported",inputTokens:1025,outputTokens:512});
    return {disposition:"confirmed_no_inflight",result:{outcome:"success",runId:r.runId,attemptId:r.attemptId,text:"4",usage:{state:"reported",inputTokens:62,outputTokens:2}}};
   }};
   const gateway=createAiGateway(scenario==="not_dispatched"?[]:[adapter]);
   const gatewayResult=await gateway.execute({...config,routeRequest:p.request,expectedWorkspaceId:command.workspaceId,
    request:{version:1,workspaceId:command.workspaceId,requestId:command.requestId,modelRequest:{version:1,runId:command.runId,attemptId:command.attemptId,
    providerId:"fake",modelId:FIXTURE_RATES[p.provider].modelId,input:QUALIFICATION_PROMPT,maxOutputTokens:512,
    deadlineAt:new Date(Date.now()+5000).toISOString(),responseKind:"text"}}});
   phase="settle";
   // Settlement requires independently fresh actor authority, but not current routing health: usage must never be discarded
   // merely because a model is no longer available. The guarded service checks real fixture SQL identity again.
   const current=requireCurrentContext((await this.#deps.readEvidence()).context,now(),command.workspaceId,1);
   if(current.principal.userId!==p.actor.principal.userId||current.sessionId!==p.actor.sessionId||current.principal.role!=="owner")reject();
   last=await meter.observeGateway(ref(last),command.receiptId,gatewayResult,current);
   if(last.revision!==3||!["settled","released","reconciliation_required"].includes(last.status))reject();
   bound(last,p,last.status,3);
   if(last.overrun)return result("overrun","reported_usage_overrun");
   return result(last.status as "settled"|"released"|"reconciliation_required","fixture_observation_recorded");
  }catch(e){
   const code=e instanceof DurableMeterError?e.code:"authorization_or_receipt_denied";
   // An uncertain commit or any failure after reserve leaves exposure for inspection/maintenance, never an automatic retry.
   const uncertain=code==="commit_unknown"||last!==null||phase==="inflight"||phase==="settle";
   return result(uncertain?"reconciliation_required":"denied",code);
  }
 }
}
