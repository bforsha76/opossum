import "server-only";
import {assertAiRegistry} from "../registry/registry";
import type {AiRegistry} from "../registry/registry";
import {parseAiRouteRequest,parseAiRoutingPolicy,selectAiModel,selectAiFallback} from "../routing/route";
import type {AiRouteRequest,AiRoutingPolicy,AiPreviousAttempt} from "../routing/route";
import {record,uuid} from "../registry/metadata";
import {digest,instant,requireCurrentContext} from "../policy/engine";
import {checked,reject,parseBudget,parsePrice,parseObservation,parseResolution,parseAttemptRef,tokenCostMicrounits,
 MAX_ATTEMPT_RECORDS,RESERVATION_TTL_MS,METER_POLICY_VERSION} from "./contracts";
import type {BudgetConfig,BudgetSnapshot,MeterAttempt,MeterEvent,MeterBinding,MeterObservation,MeterResolution} from "./contracts";
import type {AiTokenUsage} from "../contracts/core";
type Mutable<T>={-readonly [K in keyof T]:T[K]};
type Entry=Mutable<MeterAttempt> & {requestBinding:string;observation:MeterObservation|null};
type Run={runId:string;creatorId:string;request:AiRouteRequest;key:string;attempts:string[]};
type Receipt={fingerprint:string;attemptId:string;result:MeterAttempt};
const unknown=():AiTokenUsage=>Object.freeze({state:"unknown"});
const max=(a:bigint,b:bigint)=>a>b?a:b;
const eq=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const amount=(n:bigint)=>n.toString();
const time=(s:string,n:number)=>new Date(Date.parse(s)+n).toISOString();
function bindingMatches(r:MeterBinding,b:MeterBinding):boolean{
 return r.workspaceId===b.workspaceId&&r.periodId===b.periodId&&r.requestId===b.requestId&&r.runId===b.runId&&
  r.attemptId===b.attemptId&&r.providerId===b.providerId&&r.modelId===b.modelId&&r.registryVersion===b.registryVersion&&r.priceVersion===b.priceVersion;
}
/**
 * Single-process, synthetic, no-dispatch ledger. All synchronous transitions are atomic within this instance.
 * In production the shared budget row, request/attempt deduplication and transition must commit together in PostgreSQL.
 * Evidence and registry are trusted fixture inputs, never browser/model fields.
 */
export class SyntheticBudgetLedger{
 readonly #budget:BudgetConfig;readonly #policy:AiRoutingPolicy;readonly #clock:()=>string;
 readonly #entries=new Map<string,Entry>();readonly #runs=new Map<string,Run>();
 readonly #runIds=new Map<string,string>();readonly #receipts=new Map<string,Receipt>();readonly #events:MeterEvent[]=[];
 #lastNow="";#blocked=false;
 constructor(budget:unknown,policy:unknown,clock:()=>string){
  this.#budget=checked(()=>parseBudget(budget));this.#policy=checked(()=>parseAiRoutingPolicy(policy));this.#clock=clock;
  if(this.#policy.workspaceId!==this.#budget.workspaceId||this.#policy.currency!==this.#budget.currency)reject("denied");
 }
 #now():string{const now=checked(()=>instant(this.#clock()));if(now<this.#lastNow)reject("clock_regression");this.#lastNow=now;return now;}
 #actor(e:unknown,now:string,required:0|1|2=0){
  try{return requireCurrentContext(e,now,this.#budget.workspaceId,required);}catch{return reject("denied");}
 }
 #get(attemptId:string){return this.#entries.get(attemptId)??reject("denied");}
 #view(a:Entry):MeterAttempt{const {requestBinding:_key,observation:_observation,...v}=a;return Object.freeze({...v});}
 #event(a:Entry,now:string,receiptId:string|null=null){
  this.#events.push(Object.freeze({sequence:this.#events.length+1,attemptId:a.binding.attemptId,revision:a.revision,status:a.status,
   occurredAt:now,heldMicrounits:a.heldMicrounits,settledMicrounits:a.settledMicrounits,overrun:a.overrun,receiptId}));
 }
 #totals(){
  let held=0n,settled=0n,unresolved=0;
  for(const a of this.#entries.values()){held+=BigInt(a.heldMicrounits);settled+=BigInt(a.settledMicrounits);if(a.status==="reconciliation_required")unresolved++;}
  return {held,settled,unresolved};
 }
 #snapshot():BudgetSnapshot{
  const {held,settled,unresolved}=this.#totals(),limit=BigInt(this.#budget.limitMicrounits),exposure=held+settled;
  return Object.freeze({workspaceId:this.#budget.workspaceId,periodId:this.#budget.periodId,currency:this.#budget.currency,
   startsAt:this.#budget.startsAt,endsAt:this.#budget.endsAt,limitMicrounits:amount(limit),heldMicrounits:amount(held),
   settledMicrounits:amount(settled),availableMicrounits:amount(max(0n,limit-exposure)),overageMicrounits:amount(max(0n,exposure-limit)),
   blocked:this.#blocked,unresolvedAttempts:unresolved,attemptCount:this.#entries.size,syntheticOnly:true,liveDispatchAllowed:false});
 }
 report(evidence:unknown):BudgetSnapshot{this.#actor(evidence,this.#now());return this.#snapshot();}
 events(evidence:unknown):readonly MeterEvent[]{this.#actor(evidence,this.#now());return Object.freeze([...this.#events]);}
 inspect(attemptId:unknown,evidence:unknown):MeterAttempt{
  const c=this.#actor(evidence,this.#now()),a=this.#get(checked(()=>uuid(attemptId,"attempt")));
  if(c.principal.userId!==a.creatorId)reject("denied");return this.#view(a);
 }
 #inPeriod(now:string){return now>=this.#budget.startsAt&&now<this.#budget.endsAt;}
 #history(run:Run):AiPreviousAttempt[]{
  return run.attempts.map(id=>{
   const a=this.#get(id);
   if(a.status!=="settled"&&a.status!=="released")return reject("reconciliation_required");
   if(a.overrun||a.outcome!=="failure"||a.disposition!=="confirmed_no_inflight"||!a.failure||
      (a.failure!=="unavailable"&&a.failure!=="rate_limited"))return reject("conflict");
   const cost=BigInt(a.settledMicrounits);
   if(cost>BigInt(Number.MAX_SAFE_INTEGER))return reject("budget_exceeded");
   return {providerId:a.binding.providerId,modelId:a.binding.modelId,failure:a.failure,disposition:"confirmed_no_inflight",consumedOrReservedMicrounits:Number(cost)};
  });
 }
 reserve(raw:unknown,registry:AiRegistry,evidence:unknown):MeterAttempt{
  const now=this.#now(),r=checked(()=>{
   const x=record(raw,"reservation",["version","runId","attemptId","routeRequest"]);
   if(x.version!==1)throw Error("version");
   assertAiRegistry(registry);
   return {runId:uuid(x.runId,"run"),attemptId:uuid(x.attemptId,"attempt"),request:parseAiRouteRequest(x.routeRequest)};
  });
  if(r.request.workspaceId!==this.#budget.workspaceId||r.request.mode==="draft")reject("denied");
  const c=this.#actor(evidence,now,r.request.mode==="advisor"?1:0),creator=c.principal.userId;
  const key=digest("opossum.aio9.request.v1",[METER_POLICY_VERSION,this.#budget.periodId,creator,r.runId,JSON.stringify(r.request),JSON.stringify(this.#policy)]);
  const old=this.#entries.get(r.attemptId);
  if(old){
   if(old.requestBinding!==key||old.binding.registryVersion!==registry.registryVersion)reject("conflict");
   const m=registry.getModel(old.binding.providerId,old.binding.modelId)?.descriptor;
   if(!m||m.price.state!=="verified"||!eq(parsePrice(m.price),old.price))reject("conflict");
   return this.#view(old);
  }
  if(!this.#inPeriod(now))reject("expired");
  if(this.#blocked)reject("budget_exceeded");
  if(this.#entries.size>=MAX_ATTEMPT_RECORDS)reject("capacity");
  const run=this.#runs.get(r.request.requestId),prior=this.#runIds.get(r.runId);
  if(prior&&prior!==r.request.requestId||run&&run.key!==key)reject("conflict");
  const previous=run?this.#history(run):[];
  const plan=checked(()=>previous.length?selectAiFallback(registry,r.request,this.#policy,this.#budget.workspaceId,
   {version:1,originalRequest:r.request,policyVersion:this.#policy.policyVersion,currency:this.#budget.currency,attempts:previous}):
   selectAiModel(registry,r.request,this.#policy,this.#budget.workspaceId));
  if(plan.decision.outcome!=="selected"||!plan.selected){
   if(plan.exclusions.some(x=>x.code==="price_unknown"||x.code==="currency_mismatch"))return reject("price_unavailable");
   if(plan.exclusions.some(x=>x.code==="budget_exceeded")||plan.decision.reason==="budget_exhausted")return reject("budget_exceeded");
   return reject("denied");
  }
  const pick=plan.selected,m=registry.getModel(pick.providerId,pick.modelId)?.descriptor;
  if(!m||m.price.state!=="verified")return reject("price_unavailable");
  const price=checked(()=>parsePrice(m.price));
  const cost=tokenCostMicrounits(price,r.request.inputTokenUpperBound,r.request.maxOutputTokens);
  if(price.currency!==this.#budget.currency||price.priceVersion!==pick.priceVersion||cost!==BigInt(pick.estimatedUpperCostMicrounits))reject("price_unavailable");
  const {held,settled}=this.#totals();
  if(held+settled+cost>BigInt(this.#budget.limitMicrounits))reject("budget_exceeded");
  const b=Object.freeze({workspaceId:this.#budget.workspaceId,periodId:this.#budget.periodId,requestId:r.request.requestId,runId:r.runId,
   attemptId:r.attemptId,providerId:pick.providerId,modelId:pick.modelId,registryVersion:registry.registryVersion,priceVersion:price.priceVersion});
  const expiry=time(now,Math.min(RESERVATION_TTL_MS,Date.parse(this.#budget.endsAt)-Date.parse(now)));
  const entry:Entry={binding:b,creatorId:creator,status:"reserved",revision:1,reservedAt:now,expiresAt:expiry,price,
   inputTokenUpperBound:r.request.inputTokenUpperBound,maxOutputTokens:r.request.maxOutputTokens,reservedMicrounits:amount(cost),
   heldMicrounits:amount(cost),settledMicrounits:"0",usage:unknown(),disposition:null,outcome:null,failure:null,overrun:false,reconciledBy:null,
   syntheticOnly:true,liveDispatchAllowed:false,requestBinding:key,observation:null};
  this.#entries.set(r.attemptId,entry);
  if(run)run.attempts.push(r.attemptId);else{this.#runs.set(r.request.requestId,{runId:r.runId,creatorId:creator,request:r.request,key,attempts:[r.attemptId]});this.#runIds.set(r.runId,r.request.requestId);}
  this.#event(entry,now);return this.#view(entry);
 }
 #ref(raw:unknown,evidence:unknown,now:string){
  const c=this.#actor(evidence,now),ref=checked(()=>parseAttemptRef(raw)),a=this.#get(ref.attemptId);
  if(c.principal.userId!==a.creatorId)reject("denied");
  const run=this.#runs.get(a.binding.requestId)!;
  if(c.authorityCeiling<(run.request.mode==="advisor"?1:0))reject("denied");
  if(a.revision!==ref.revision)reject("conflict");return a;
 }
 /** A logical dispatch marker for synthetic tests only; this method never invokes a model. */
 begin(raw:unknown,evidence:unknown):MeterAttempt{
  const now=this.#now(),a=this.#ref(raw,evidence,now);
  if(a.status!=="reserved")reject("conflict");
  if(this.#blocked)reject("budget_exceeded");
  if(!this.#inPeriod(now)||now>=a.expiresAt)reject("expired");
  a.status="inflight";a.revision++;this.#event(a,now);return this.#view(a);
 }
 releaseBeforeDispatch(raw:unknown,evidence:unknown):MeterAttempt{
  const now=this.#now(),a=this.#ref(raw,evidence,now);if(a.status!=="reserved")reject("conflict");
  a.status="released";a.heldMicrounits="0";a.revision++;a.disposition="not_dispatched";this.#event(a,now);return this.#view(a);
 }
 #receipt(r:MeterObservation|MeterResolution,a:Entry,expectedRevision:number|null=null){
  if(!bindingMatches(r,a.binding))reject("denied");
  const fingerprint=digest("opossum.aio9.receipt.v1",[JSON.stringify(r),expectedRevision]),prior=this.#receipts.get(r.receiptId);
  if(prior&&(prior.attemptId!==a.binding.attemptId||prior.fingerprint!==fingerprint))reject("conflict");
  return {fingerprint,prior};
 }
 #cost(a:Entry,usage:AiTokenUsage){
  const cost=usage.state==="unknown"?0n:tokenCostMicrounits(a.price,usage.inputTokens,usage.outputTokens);
  const overrun=usage.state!=="unknown"&&(usage.inputTokens>a.inputTokenUpperBound||usage.outputTokens>a.maxOutputTokens||cost>BigInt(a.reservedMicrounits));
  return {cost,overrun};
 }
 #charge(a:Entry,cost:bigint){a.heldMicrounits="0";a.settledMicrounits=amount(cost);a.status="settled";}
 #overrun(a:Entry,overrun:boolean){if(overrun){a.overrun=true;this.#blocked=true;}}
 observe(raw:unknown,evidence:unknown):MeterAttempt{
  const now=this.#now(),c=this.#actor(evidence,now),r=checked(()=>parseObservation(raw)),a=this.#get(r.attemptId);
  if(a.creatorId!==c.principal.userId||c.authorityCeiling<(this.#runs.get(a.binding.requestId)!.request.mode==="advisor"?1:0))reject("denied");
  const {fingerprint,prior}=this.#receipt(r,a);if(prior)return prior.result;
  if(a.status!=="inflight")reject("conflict");
  const {cost,overrun}=this.#cost(a,r.usage);
  a.observation=r;a.usage=r.usage;a.outcome=r.outcome;a.failure=r.failure;a.disposition=r.disposition;this.#overrun(a,overrun);
  if(r.disposition==="not_dispatched"&&r.usage.state==="unknown"){a.status="released";a.heldMicrounits="0";}
  else if(r.disposition==="confirmed_no_inflight"&&r.usage.state==="reported"){this.#charge(a,cost);}
  else{a.status="reconciliation_required";a.heldMicrounits=amount(max(BigInt(a.reservedMicrounits),cost));}
  a.revision++;this.#event(a,now,r.receiptId);const result=this.#view(a);this.#receipts.set(r.receiptId,{fingerprint,attemptId:r.attemptId,result});return result;
 }
 reconcile(rawRef:unknown,raw:unknown,evidence:unknown):MeterAttempt{
  const now=this.#now(),c=this.#actor(evidence,now,2),ref=checked(()=>parseAttemptRef(rawRef)),r=checked(()=>parseResolution(raw)),a=this.#get(ref.attemptId);
  if(c.principal.role!=="owner"||c.principal.userId===a.creatorId||ref.attemptId!==r.attemptId)reject("denied");
  const {fingerprint,prior}=this.#receipt(r,a,ref.revision);if(prior){if(prior.result.reconciledBy!==c.principal.userId)reject("denied");return prior.result;}
  if(a.status!=="reconciliation_required"||a.revision!==ref.revision)reject("conflict");
  if(r.resolution==="confirmed_no_charge"&&a.usage.state==="reported"&&(a.usage.inputTokens>0||a.usage.outputTokens>0))reject("conflict");
  const {cost,overrun}=this.#cost(a,r.usage);this.#overrun(a,overrun);a.usage=r.usage;
  if(r.resolution==="confirmed_no_charge"){a.status="released";a.heldMicrounits="0";}else this.#charge(a,cost);
  a.reconciledBy=c.principal.userId;a.revision++;this.#event(a,now,r.receiptId);
  const result=this.#view(a);this.#receipts.set(r.receiptId,{fingerprint,attemptId:r.attemptId,result});return result;
 }
 /** Expired unstarted reservations can release; an in-flight marker is never assumed free. */
 maintain(evidence:unknown):number{
  const now=this.#now(),c=this.#actor(evidence,now,2);if(c.principal.role!=="owner")reject("denied");
  let n=0;for(const a of this.#entries.values()){
   if(now<a.expiresAt||!(a.status==="reserved"||a.status==="inflight"))continue;
   if(a.status==="reserved"){a.status="released";a.heldMicrounits="0";a.disposition="not_dispatched";}
   else{a.status="reconciliation_required";a.disposition="ambiguous";}
   a.revision++;this.#event(a,now);n++;
  }return n;
 }
}
