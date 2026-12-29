import "server-only";
import type {Pool,PoolClient} from "pg";
import {choice,currency,flag,integer,metadataKey,record,uuid} from "../registry/metadata";
import {assertAiRegistry} from "../registry/registry";
import type {AiRegistry} from "../registry/registry";
import {parseAiRouteRequest,parseAiRoutingPolicy,selectAiFallback,selectAiModel} from "../routing/route";
import type {AiPreviousAttempt,AiRoutingPolicy} from "../routing/route";
import {digest,instant,requireCurrentContext} from "../policy/engine";
import {parseAttemptRef,parseObservation,parsePrice,parseResolution,meterUsage,observationFromGateway,tokenCostMicrounits} from "./contracts";
import type {BudgetSnapshot,MeterAttempt,MeterBinding,MeterObservation,MeterResolution} from "./contracts";

export const DURABLE_METER_DB=/^opossum_aio9d_db_[0-9a-f]{12}$/;
export type DurableMeterErrorCode="invalid_input"|"denied"|"conflict"|"budget_exceeded"|"price_unavailable"|"reconciliation_required"|"unavailable"|"invalid_receipt"|"commit_unknown";
export class DurableMeterError extends Error{
 constructor(readonly code:DurableMeterErrorCode){super("Synthetic durable metering "+code+".");this.name="DurableMeterError";}
}
const fail=(c:DurableMeterErrorCode):never=>{throw new DurableMeterError(c);};
function validate<T>(fn:()=>T,code:DurableMeterErrorCode="invalid_input"):T{
 try{return fn();}catch(e){if(e instanceof DurableMeterError)throw e;return fail(code);}
}
const id=(x:unknown)=>uuid(x,"identity");
const meta=(x:unknown)=>metadataKey(x,"metadata");
const date=(x:unknown)=>instant(x instanceof Date?x.toISOString():x);
const nullableId=(x:unknown)=>x===null?null:id(x);
const eq=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const max=(a:bigint,b:bigint)=>a>b?a:b;
const statuses=["reserved","inflight","settled","released","reconciliation_required"] as const;
const failures=["unavailable","rate_limited","timeout","invalid_output","denied","internal","invalid_input","budget_exceeded","conflict"] as const;
const dispositions=["confirmed_no_inflight","ambiguous","not_dispatched"] as const;
function amount(v:unknown):string{
 if(typeof v!=="string"||!/^(0|[1-9][0-9]{0,37})$/.test(v))return fail("invalid_receipt");
 return v;
}
function safe(v:unknown,min:number,max:number){
 return integer(typeof v==="string"&&/^(0|[1-9][0-9]{0,15})$/.test(v)?Number(v):v,"integer",min,max);
}
function mapped(e:unknown):DurableMeterError{
 if(e instanceof DurableMeterError)return e;
 const code=typeof e==="object"&&e!==null&&"code" in e?String(e.code):"";
 const message=typeof e==="object"&&e!==null&&"message" in e?String(e.message):"";
 if(code==="42501")return new DurableMeterError("denied");
 if(code==="23514"){
  if(["AI_METER_BUDGET_DENIED","AI_METER_BEGIN_DENIED"].includes(message))return new DurableMeterError("budget_exceeded");
  if(message==="AI_METER_PRIOR_PERIOD_HOLD")return new DurableMeterError("reconciliation_required");
  if(message==="AI_METER_PRICE_UNAVAILABLE")return new DurableMeterError("price_unavailable");
 }
 if(["23505","23503","23514","25001","40001","40P01","55P03"].includes(code))return new DurableMeterError("conflict");
 return new DurableMeterError("unavailable");
}
export type DurableMeterEvent=Readonly<{attemptId:string;revision:number;status:MeterAttempt["status"];occurredAt:string;heldMicrounits:string;settledMicrounits:string;overrun:boolean;receiptId:string|null}>;
export interface DurableMeterDependencies{
 readonly pool:Pick<Pool,"connect">;readonly database:string;readonly workspaceId:string;readonly periodId:string;
 readonly registry:AiRegistry;readonly policy:unknown;
}
const GUARD=`SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,
 inet_server_port() port,current_setting('server_version_num')::int version,r.rolsuper,r.rolbypassrls,r.rolcreaterole,
 pg_get_userbyid(d.datdba) owner FROM pg_roles r JOIN pg_database d ON d.datname=current_database() WHERE r.rolname=current_user`;
const ROW_COLS=`a.workspace_id,a.period_id,a.request_id,r.run_id,a.attempt_id,a.provider_id,a.model_id,a.registry_version,a.price_version,a.currency,
 r.creator_id,r.initiating_session_id,r.policy_version,r.request_fingerprint,r.input_max,r.output_max,r.request_limit,r.max_fallbacks,
 a.attempt_no,a.status,a.revision,a.reserved_at,a.expires_at,a.reserved_microunits,a.held_microunits,a.settled_microunits,
 a.usage_state,a.input_tokens,a.output_tokens,a.disposition,a.outcome,a.failure,a.overrun,a.reviewer_id,rate.input_rate,rate.output_rate`;
const ROW_KEYS=ROW_COLS.split(",").map(x=>x.trim().split(".")[1]);
const ROW_FROM=` FROM public.ai_meter_attempts a JOIN public.ai_meter_requests r ON (r.workspace_id,r.request_id,r.period_id,r.currency)=(a.workspace_id,a.request_id,a.period_id,a.currency)
 JOIN public.ai_meter_rates rate ON (rate.workspace_id,rate.registry_version,rate.provider_id,rate.model_id,rate.price_version,rate.currency)=
 (a.workspace_id,a.registry_version,a.provider_id,a.model_id,a.price_version,a.currency)`;
type Internal=Readonly<{attempt:MeterAttempt;sessionId:string;policyVersion:string;fingerprint:string;requestLimit:number;maxFallbacks:number;attemptNo:number}>;
function parseRow(raw:unknown,w:string):Internal{
 return validate(()=>{
  const r=record(raw,"meter row",ROW_KEYS),binding:MeterBinding=Object.freeze({workspaceId:id(r.workspace_id),periodId:id(r.period_id),requestId:id(r.request_id),
   runId:id(r.run_id),attemptId:id(r.attempt_id),providerId:meta(r.provider_id),modelId:meta(r.model_id),registryVersion:meta(r.registry_version),priceVersion:meta(r.price_version)});
  const creatorId=id(r.creator_id),sessionId=id(r.initiating_session_id),policyVersion=meta(r.policy_version);
  if(binding.workspaceId!==w||binding.providerId!=="fake"||typeof r.request_fingerprint!=="string"||!/^[a-f0-9]{64}$/.test(r.request_fingerprint))return fail("invalid_receipt");
  const price=parsePrice({state:"verified",priceVersion:binding.priceVersion,currency:currency(r.currency,"currency"),
   inputMicrounitsPerMillionTokens:safe(r.input_rate,0,Number.MAX_SAFE_INTEGER),outputMicrounitsPerMillionTokens:safe(r.output_rate,0,Number.MAX_SAFE_INTEGER)});
  const status=choice(r.status,statuses,"status"),revision=safe(r.revision,1,4),attemptNo=safe(r.attempt_no,1,4);
  const inputTokenUpperBound=safe(r.input_max,1,100000000),maxOutputTokens=safe(r.output_max,1,100000000),requestLimit=safe(r.request_limit,0,Number.MAX_SAFE_INTEGER),maxFallbacks=safe(r.max_fallbacks,0,3);
  const reservedAt=date(r.reserved_at),expiresAt=date(r.expires_at),reservedMicrounits=amount(r.reserved_microunits),heldMicrounits=amount(r.held_microunits),settledMicrounits=amount(r.settled_microunits);
  const usage=meterUsage(r.usage_state==="unknown"?{state:"unknown"}:{state:r.usage_state,inputTokens:r.input_tokens,outputTokens:r.output_tokens});
  const disposition=r.disposition===null?null:choice(r.disposition,dispositions,"disposition"),outcome=r.outcome===null?null:choice(r.outcome,["success","failure"],"outcome"),
   failure=r.failure===null?null:choice(r.failure,failures,"failure"),overrun=flag(r.overrun,"overrun"),reconciledBy=nullableId(r.reviewer_id);
  const reserved=BigInt(reservedMicrounits),held=BigInt(heldMicrounits),settled=BigInt(settledMicrounits),cost=usage.state==="unknown"?0n:tokenCostMicrounits(price,usage.inputTokens,usage.outputTokens);
  const breach=usage.state!=="unknown"&&(usage.inputTokens>inputTokenUpperBound||usage.outputTokens>maxOutputTokens||cost>reserved);
  if(inputTokenUpperBound+maxOutputTokens>100000000||attemptNo>maxFallbacks+1||expiresAt<reservedAt||Date.parse(expiresAt)-Date.parse(reservedAt)>120000||
    reserved!==tokenCostMicrounits(price,inputTokenUpperBound,maxOutputTokens)||reserved>BigInt(requestLimit)||
    (usage.state==="unknown"&&(r.input_tokens!==null||r.output_tokens!==null))||
    (outcome==="failure")!==(failure!==null)||outcome==="success"&&disposition!=="confirmed_no_inflight"||breach&&!overrun||
    reconciledBy===creatorId||reconciledBy!==null&&status!=="settled"&&status!=="released"||
    (status==="reserved"?(revision!==1||held!==reserved||settled!==0n||usage.state!=="unknown"||outcome!==null||disposition!==null||overrun):
     status==="inflight"?(revision!==2||held!==reserved||settled!==0n||usage.state!=="unknown"||outcome!==null||disposition!==null||overrun):
     status==="reconciliation_required"?(revision!==3||settled!==0n||held!==max(reserved,cost)):
     status==="settled"?(revision<3||held!==0n||usage.state!=="reported"||settled!==cost):
     (revision<2||held!==0n||settled!==0n||usage.state!=="unknown")))return fail("invalid_receipt");
  return Object.freeze({attempt:Object.freeze({binding,creatorId,status,revision,reservedAt,expiresAt,price,inputTokenUpperBound,maxOutputTokens,
   reservedMicrounits,heldMicrounits,settledMicrounits,usage,disposition,outcome,failure,overrun,reconciledBy,syntheticOnly:true,liveDispatchAllowed:false}),sessionId,policyVersion,
   fingerprint:r.request_fingerprint,requestLimit,maxFallbacks,attemptNo});
 },"invalid_receipt");
}
const bind=(a:MeterBinding,b:MeterBinding)=>["workspaceId","periodId","requestId","runId","attemptId","providerId","modelId","registryVersion","priceVersion"].every(k=>a[k as keyof MeterBinding]===b[k as keyof MeterBinding]);
/** Synthetic, server-only. Constructor dependencies and evidence are trusted fixtures, not request body fields.
 * No real auth bridge, provider transport, job worker activation or commercial billing. */
export class SyntheticDurableMeterService{
 readonly #db:string;readonly #workspace:string;readonly #period:string;readonly #pool:DurableMeterDependencies["pool"];
 readonly #registry:AiRegistry;readonly #policy:AiRoutingPolicy;readonly #user:string;readonly #session:string;
 constructor(deps:DurableMeterDependencies,identity:unknown){
  this.#db=validate(()=>{if(typeof deps.database!=="string"||!DURABLE_METER_DB.test(deps.database))return fail("denied");return deps.database;});
  this.#workspace=validate(()=>id(deps.workspaceId));this.#period=validate(()=>id(deps.periodId));this.#pool=deps.pool;
  this.#registry=validate(()=>{assertAiRegistry(deps.registry);return deps.registry;});
  this.#policy=validate(()=>parseAiRoutingPolicy(deps.policy));
  if(this.#policy.workspaceId!==this.#workspace||this.#policy.allowCrossProviderFallback||this.#policy.routes.some(r=>r.providerId!=="fake"))fail("denied");
  const r=validate(()=>record(identity,"fixture identity",["userId","sessionId"]));
  this.#user=validate(()=>id(r.userId));this.#session=validate(()=>id(r.sessionId));
 }
 async #one(c:PoolClient,sql:string,p:unknown[]=[]):Promise<Record<string,unknown>>{const r=await c.query(sql,p);if(r.rows.length!==1)return fail("invalid_receipt");return r.rows[0];}
 async #auth(c:PoolClient,evidence:unknown,required:0|1|2,owner=false){
  const row=await this.#one(c,"SELECT clock_timestamp() AS now"),now=validate(()=>date(row.now),"invalid_receipt");
  const ctx=validate(()=>requireCurrentContext(evidence,now,this.#workspace,required),"denied");
  if(ctx.principal.userId!==this.#user||ctx.sessionId!==this.#session||owner&&ctx.principal.role!=="owner")return fail("denied");
  const auth=await this.#one(c,`SELECT public.ai_job_actor($1,$2,$3,$4) AND EXISTS(
   SELECT 1 FROM public.users u JOIN public.workspace_members m ON m.user_id=u.id
   WHERE u.id=$2 AND u.email=u.id::text||'@aio9d.invalid' AND m.workspace_id=$1 AND m.role=$5) AS ok`,
   [this.#workspace,this.#user,this.#session,owner,ctx.principal.role]);if(auth.ok!==true)fail("denied");
 }
 async #tx<T>(evidence:unknown,required:0|1|2,owner:boolean,op:(c:PoolClient)=>Promise<T>):Promise<T>{
  let c:PoolClient;try{c=await this.#pool.connect();}catch{return fail("unavailable");}
  let begun=false,discard=false,committing=false;
  try{
   const g=await this.#one(c,GUARD);
   if(g.db!==this.#db||g.role!=="opossum_dev_user"||g.login!==g.role||g.owner!==g.role||g.host!=="127.0.0.1"||g.port!==5432||
    typeof g.version!=="number"||g.version<160000||g.version>=170000||g.rolsuper!==false||g.rolbypassrls!==false||g.rolcreaterole!==false){discard=true;return fail("denied");}
   await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
   await c.query("SET LOCAL search_path=pg_catalog,public; SET LOCAL row_security=on; SET LOCAL timezone='UTC'; SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='5s'; SET LOCAL idle_in_transaction_session_timeout='30s'");
   await c.query("SELECT public.ai_meter_lock($1)",[this.#workspace]);
   const f=await this.#one(c,"SELECT EXISTS(SELECT 1 FROM public.workspaces WHERE id=$1 AND slug='aio9d-synthetic-'||id::text) AS ok",[this.#workspace]);
   if(f.ok!==true)fail("denied");
   await this.#auth(c,evidence,required,owner);const value=await op(c);await this.#auth(c,evidence,required,owner);
   await c.query("SET CONSTRAINTS ALL IMMEDIATE");committing=true;
   const result=await c.query("COMMIT");if(result.command!=="COMMIT")return fail("commit_unknown");
   committing=false;begun=false;return value;
  }catch(e){if(committing){discard=true;return fail("commit_unknown");}if(!begun||e instanceof DurableMeterError&&e.code==="invalid_receipt")discard=true;throw mapped(e);}
  finally{if(begun)try{await c.query("ROLLBACK");}catch{discard=true;}c.release(discard?new Error("Discard synthetic metering connection"):undefined);}
 }
 async #get(c:PoolClient,attempt:string,missing=false):Promise<Internal|null>{
  const r=await c.query("SELECT "+ROW_COLS+ROW_FROM+" WHERE a.workspace_id=$1 AND a.attempt_id=$2",[this.#workspace,attempt]);
  if(!r.rows.length){if(missing)return null;return fail("denied");}
  if(r.rows.length!==1)return fail("invalid_receipt");
  const parsed=parseRow(r.rows[0],this.#workspace);if(parsed.attempt.binding.attemptId!==attempt)return fail("invalid_receipt");return parsed;
 }
 #own(a:Internal){if(a.attempt.creatorId!==this.#user||a.sessionId!==this.#session||a.attempt.binding.periodId!==this.#period)return fail("denied");}
 async #command(c:PoolClient,fn:string,params:unknown[],attempt:string){
  const row=await this.#one(c,"SELECT workspace_id,attempt_id,revision FROM public."+fn+"("+params.map((_,i)=>"$"+(i+1)).join(",")+")",params);
  const result=(await this.#get(c,attempt))!;
  if(row.workspace_id!==this.#workspace||row.attempt_id!==attempt||validate(()=>safe(row.revision,1,4),"invalid_receipt")!==result.attempt.revision)return fail("invalid_receipt");
  return result;
 }
 async reserve(raw:unknown,evidence:unknown):Promise<MeterAttempt>{
  const req=validate(()=>{const x=record(raw,"reservation",["version","runId","attemptId","routeRequest"]);if(x.version!==1)throw Error("version");
   return {run:id(x.runId),attempt:id(x.attemptId),request:parseAiRouteRequest(x.routeRequest)};});
  if(req.request.workspaceId!==this.#workspace||req.request.mode==="draft")return fail("denied");
  const fingerprint=digest("opossum.aio9d.request.v1",[this.#period,this.#user,this.#session,req.run,JSON.stringify(req.request),JSON.stringify(this.#policy)]);
  return this.#tx(evidence,1,false,async c=>{
   const existing=await this.#get(c,req.attempt,true);
   const matches=(a:Internal)=>a.fingerprint===fingerprint&&a.attempt.binding.requestId===req.request.requestId&&a.attempt.binding.runId===req.run&&
    a.policyVersion===this.#policy.policyVersion&&a.requestLimit===this.#policy.maxTotalCostMicrounits&&a.maxFallbacks===this.#policy.maxFallbacks&&
    a.attempt.inputTokenUpperBound===req.request.inputTokenUpperBound&&a.attempt.maxOutputTokens===req.request.maxOutputTokens&&a.attempt.price.currency===this.#policy.currency;
   if(existing){this.#own(existing);if(!matches(existing)||existing.attempt.binding.registryVersion!==this.#registry.registryVersion)return fail("conflict");
    const model=this.#registry.getModel(existing.attempt.binding.providerId,existing.attempt.binding.modelId)?.descriptor;
    if(!model||model.price.state!=="verified"||!eq(parsePrice(model.price),existing.attempt.price))return fail("conflict");
    return existing.attempt;}
   const rows=await c.query("SELECT "+ROW_COLS+ROW_FROM+" WHERE a.workspace_id=$1 AND a.request_id=$2 ORDER BY a.attempt_no",[this.#workspace,req.request.requestId]);
   if(rows.rows.length>4)return fail("invalid_receipt");
   const prior=rows.rows.map(row=>parseRow(row,this.#workspace));
   const history:AiPreviousAttempt[]=prior.map((p,i)=>{
    this.#own(p);if(!matches(p)||p.attemptNo!==i+1)return fail("conflict");
    const a=p.attempt;if(a.status!=="settled"&&a.status!=="released")return fail("reconciliation_required");
    if(a.overrun||a.outcome!=="failure"||a.disposition!=="confirmed_no_inflight"||(a.failure!=="unavailable"&&a.failure!=="rate_limited"))return fail("conflict");
    const cost=BigInt(a.settledMicrounits);if(cost>BigInt(Number.MAX_SAFE_INTEGER))return fail("budget_exceeded");
    return {providerId:a.binding.providerId,modelId:a.binding.modelId,disposition:"confirmed_no_inflight",failure:a.failure,consumedOrReservedMicrounits:Number(cost)};
   });
   const plan=validate(()=>history.length?selectAiFallback(this.#registry,req.request,this.#policy,this.#workspace,{version:1,originalRequest:req.request,policyVersion:this.#policy.policyVersion,currency:this.#policy.currency,attempts:history}):
    selectAiModel(this.#registry,req.request,this.#policy,this.#workspace));
   const pick=plan.selected;if(plan.decision.outcome!=="selected"||!pick){
    if(plan.exclusions.some(x=>x.code==="price_unknown"||x.code==="currency_mismatch"))return fail("price_unavailable");
    if(plan.exclusions.some(x=>x.code==="budget_exceeded")||plan.decision.reason==="budget_exhausted")return fail("budget_exceeded");return fail("denied");}
   const model=this.#registry.getModel(pick.providerId,pick.modelId)?.descriptor;
   if(!model||model.price.state!=="verified"||pick.providerId!=="fake")return fail("price_unavailable");
   const price=parsePrice(model.price),cost=tokenCostMicrounits(price,req.request.inputTokenUpperBound,req.request.maxOutputTokens);
   if(cost!==BigInt(pick.estimatedUpperCostMicrounits)||price.currency!==this.#policy.currency||price.priceVersion!==pick.priceVersion)return fail("price_unavailable");
   const stored=await c.query("SELECT input_rate,output_rate FROM public.ai_meter_rates WHERE workspace_id=$1 AND registry_version=$2 AND provider_id=$3 AND model_id=$4 AND price_version=$5 AND currency=$6",
    [this.#workspace,this.#registry.registryVersion,pick.providerId,pick.modelId,price.priceVersion,price.currency]);
   if(stored.rows.length!==1)return fail("price_unavailable");
   const rates=stored.rows[0];
   if(validate(()=>safe(rates.input_rate,0,Number.MAX_SAFE_INTEGER),"invalid_receipt")!==price.inputMicrounitsPerMillionTokens||
    validate(()=>safe(rates.output_rate,0,Number.MAX_SAFE_INTEGER),"invalid_receipt")!==price.outputMicrounitsPerMillionTokens)return fail("price_unavailable");
   const result=await this.#command(c,"ai_meter_reserve",[this.#workspace,this.#user,this.#session,this.#period,req.request.requestId,req.run,req.attempt,
    this.#registry.registryVersion,pick.providerId,pick.modelId,price.priceVersion,price.currency,this.#policy.policyVersion,fingerprint,
    req.request.inputTokenUpperBound,req.request.maxOutputTokens,this.#policy.maxTotalCostMicrounits,this.#policy.maxFallbacks],req.attempt);
   this.#own(result);const a=result.attempt;
   if(!matches(result)||result.attemptNo!==prior.length+1||a.status!=="reserved"||a.binding.registryVersion!==this.#registry.registryVersion||
    a.binding.providerId!==pick.providerId||a.binding.modelId!==pick.modelId||!eq(a.price,price)||BigInt(a.reservedMicrounits)!==cost)return fail("invalid_receipt");
   return a;
  });
 }
 async inspect(attempt:unknown,evidence:unknown):Promise<MeterAttempt>{
  const a=validate(()=>id(attempt));return this.#tx(evidence,0,false,async c=>{const p=(await this.#get(c,a))!;this.#own(p);return p.attempt;});
 }
 async events(attempt:unknown,evidence:unknown):Promise<readonly DurableMeterEvent[]>{
  const a=validate(()=>id(attempt));return this.#tx(evidence,0,false,async c=>{
   const p=(await this.#get(c,a))!;this.#own(p);
   const rows=await c.query("SELECT attempt_id,revision,status,occurred_at,held_microunits,settled_microunits,overrun,receipt_id FROM public.ai_meter_events WHERE workspace_id=$1 AND attempt_id=$2 ORDER BY revision",[this.#workspace,a]);
   return validate(()=>{
    if(rows.rows.length!==p.attempt.revision)return fail("invalid_receipt");
    const events=rows.rows.map((r,i)=>{
     const attemptId=id(r.attempt_id),revision=safe(r.revision,1,4);
     if(attemptId!==a||revision!==i+1)return fail("invalid_receipt");
     return Object.freeze({attemptId,revision,status:choice(r.status,statuses,"status"),occurredAt:date(r.occurred_at),heldMicrounits:amount(r.held_microunits),
      settledMicrounits:amount(r.settled_microunits),overrun:flag(r.overrun,"overrun"),receiptId:nullableId(r.receipt_id)});
    });
    const last=events.at(-1)!;if(last.status!==p.attempt.status||last.heldMicrounits!==p.attempt.heldMicrounits||last.settledMicrounits!==p.attempt.settledMicrounits||last.overrun!==p.attempt.overrun)return fail("invalid_receipt");
    return Object.freeze(events);
   },"invalid_receipt");
  });
 }
 async #transition(refRaw:unknown,evidence:unknown,action:"begin"|"release"){
  const ref=validate(()=>parseAttemptRef(refRaw));return this.#tx(evidence,1,false,async c=>{
   const old=(await this.#get(c,ref.attemptId))!;this.#own(old);
   if(action==="begin"){
    const a=old.attempt,b=a.binding,model=this.#registry.getModel(b.providerId,b.modelId)?.descriptor;
    if(!this.#policy.enabled||old.policyVersion!==this.#policy.policyVersion||old.requestLimit!==this.#policy.maxTotalCostMicrounits||
     old.maxFallbacks!==this.#policy.maxFallbacks||a.price.currency!==this.#policy.currency||b.registryVersion!==this.#registry.registryVersion||
     !this.#policy.routes.some(r=>r.providerId===b.providerId&&r.modelId===b.modelId)||!model||model.availability!=="available"||
     model.price.state!=="verified"||!eq(parsePrice(model.price),a.price))return fail("denied");
   }
   const p=await this.#command(c,"ai_meter_transition",[this.#workspace,this.#user,this.#session,ref.attemptId,ref.revision,action],ref.attemptId);this.#own(p);
   if(!bind(old.attempt.binding,p.attempt.binding)||p.attempt.revision!==ref.revision+1||p.attempt.status!==(action==="begin"?"inflight":"released"))return fail("invalid_receipt");return p.attempt;
  });
 }
 begin(ref:unknown,evidence:unknown){return this.#transition(ref,evidence,"begin");}
 releaseBeforeDispatch(ref:unknown,evidence:unknown){return this.#transition(ref,evidence,"release");}
 async #receipt(refRaw:unknown,evidence:unknown,review:boolean,make:(b:MeterBinding)=>MeterObservation|MeterResolution){
  const ref=validate(()=>parseAttemptRef(refRaw));return this.#tx(evidence,review?2:1,review,async c=>{
   const old=(await this.#get(c,ref.attemptId))!;
   if(review){if(old.attempt.binding.periodId!==this.#period||old.attempt.creatorId===this.#user)return fail("denied");}else this.#own(old);
   const r=validate(()=>make(old.attempt.binding));if(!bind(r,old.attempt.binding))return fail("denied");
   const observation="outcome" in r?r:null,resolution="resolution" in r?r:null;
   if(review!==!!resolution)return fail("invalid_input");
   const usage=r.usage,action=resolution?.resolution??"observe";
   const p=await this.#command(c,"ai_meter_receipt",[this.#workspace,this.#user,this.#session,ref.attemptId,ref.revision,r.receiptId,action,usage.state,
    usage.state==="unknown"?null:usage.inputTokens,usage.state==="unknown"?null:usage.outputTokens,observation?.disposition??null,observation?.outcome??null,observation?.failure??null],ref.attemptId);
   if(!bind(old.attempt.binding,p.attempt.binding)||p.attempt.revision<ref.revision+1)return fail("invalid_receipt");
   const event=await this.#one(c,"SELECT attempt_id,revision FROM public.ai_meter_events WHERE workspace_id=$1 AND receipt_id=$2",[this.#workspace,r.receiptId]);
   if(event.attempt_id!==ref.attemptId||validate(()=>safe(event.revision,1,4),"invalid_receipt")!==ref.revision+1)return fail("invalid_receipt");
   if(p.attempt.revision===ref.revision+1){
    const expected=resolution?(resolution.resolution==="reported"?"settled":"released"):
     observation!.disposition==="not_dispatched"&&usage.state==="unknown"?"released":observation!.disposition==="confirmed_no_inflight"&&usage.state==="reported"?"settled":"reconciliation_required";
    if(p.attempt.status!==expected||!eq(p.attempt.usage,usage)||review&&p.attempt.reconciledBy!==this.#user)return fail("invalid_receipt");
   }
   return p.attempt; // exact legacy receipt replay returns CURRENT state, not historical snapshot
  });
 }
 observe(ref:unknown,raw:unknown,evidence:unknown){return this.#receipt(ref,evidence,false,()=>parseObservation(raw));}
 observeGateway(ref:unknown,receiptId:unknown,outcome:unknown,evidence:unknown){return this.#receipt(ref,evidence,false,b=>observationFromGateway(b,receiptId,outcome));}
 reconcile(ref:unknown,raw:unknown,evidence:unknown){return this.#receipt(ref,evidence,true,()=>parseResolution(raw));}
 async maintain(evidence:unknown){return this.#tx(evidence,2,true,async c=>{
  const r=await this.#one(c,"SELECT public.ai_meter_maintain($1,$2,$3) AS changed",[this.#workspace,this.#user,this.#session]);return validate(()=>safe(r.changed,0,2147483647),"invalid_receipt");
 });}
 async report(evidence:unknown):Promise<BudgetSnapshot>{
  return this.#tx(evidence,0,false,async c=>{
   const r=await this.#one(c,"SELECT m.*,p.starts_at,p.ends_at FROM public.ai_meter_report($1,$2,$3,$4) m JOIN public.ai_meter_periods p ON p.workspace_id=$1 AND p.period_id=$4",[this.#workspace,this.#user,this.#session,this.#period]);
   return validate(()=>{
    const limitMicrounits=amount(r.limit_microunits),heldMicrounits=amount(r.held_microunits),settledMicrounits=amount(r.settled_microunits),availableMicrounits=amount(r.available_microunits),overageMicrounits=amount(r.overage_microunits),
      blocked=flag(r.blocked,"blocked"),attemptCount=safe(r.attempt_count,0,256),unresolvedAttempts=safe(r.unresolved_count,0,256),startsAt=date(r.starts_at),endsAt=date(r.ends_at);
    const delta=BigInt(limitMicrounits)-BigInt(heldMicrounits)-BigInt(settledMicrounits),cur=currency(r.currency,"currency");
    if(cur!==this.#policy.currency||startsAt>=endsAt||unresolvedAttempts>attemptCount||BigInt(availableMicrounits)!==max(0n,delta)||BigInt(overageMicrounits)!==max(0n,-delta)||delta<0n&&!blocked)return fail("invalid_receipt");
    return Object.freeze({workspaceId:this.#workspace,periodId:this.#period,currency:cur,startsAt,endsAt,limitMicrounits,heldMicrounits,settledMicrounits,availableMicrounits,overageMicrounits,blocked,attemptCount,unresolvedAttempts,syntheticOnly:true,liveDispatchAllowed:false});
   },"invalid_receipt");
  });
 }
}
