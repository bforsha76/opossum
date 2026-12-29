import "server-only";
import {uuid} from "../registry/metadata";

export type ExpectedLiveAttempt=Readonly<{provider:"ollama"|"groq";modelId:string;attemptId:string;priceVersion:string;inputRate:string;outputRate:string;
 inputTokens:number;outputTokens:number;upper:string;settled:string}>;
export type AuditRow=Record<string,unknown>;
export type CloseoutDataset=Readonly<{attempts:readonly AuditRow[];events:readonly AuditRow[];counts:Readonly<Record<string,number>>}>;
export const AIO12F_EXPECTED:readonly ExpectedLiveAttempt[]=Object.freeze([
 Object.freeze({provider:"ollama",modelId:"qwen2.5-coder:7b",attemptId:"efb15d4e-a366-433a-a017-4ce56f6f162b",
  priceVersion:"local-provider-token-charge-zero",inputRate:"0",outputRate:"0",inputTokens:62,outputTokens:2,upper:"0",settled:"0"}),
 Object.freeze({provider:"groq",modelId:"openai/gpt-oss-20b",attemptId:"11c67179-6a61-4143-bde6-a73860f1fe97",
  priceVersion:"groq-public-2026-12-28",inputRate:"170000",outputRate:"360000",inputTokens:102,outputTokens:19,upper:"360",settled:"25"})
]);
export const EXPECTED_COUNTS=Object.freeze({ai_job_queues:0,ai_job_workers:0,ai_jobs:0,ai_job_events:0,ai_meter_accounts:2,
 ai_meter_periods:2,ai_meter_rates:2,ai_meter_requests:2,ai_meter_attempts:2,ai_meter_events:6});
export class CloseoutError extends Error{
 constructor(readonly code:string){super("Live accounting closeout: "+code);this.name="CloseoutError";}
}
function check(v:unknown,code:string):asserts v{if(!v)throw new CloseoutError(code);}
function validId(v:unknown):string{try{return uuid(v,"record identity");}catch{throw new CloseoutError("invalid_identity");}}
function money(v:unknown):bigint{
 check(typeof v==="string"&&/^(0|[1-9][0-9]{0,37})$/.test(v),"invalid_amount");return BigInt(v);
}
function exact(a:unknown,b:unknown){return JSON.stringify(a)===JSON.stringify(b);}
function time(x:unknown){check(typeof x==="string"||x instanceof Date,"invalid_time");const t=x instanceof Date?x.getTime():Date.parse(x);check(Number.isFinite(t),"invalid_time");return t;}
export function independentlyCalculateCost(input:number,output:number,inputRate:string,outputRate:string):string{
 check(Number.isSafeInteger(input)&&input>=0&&input<=100000000&&Number.isSafeInteger(output)&&output>=0&&output<=100000000,"invalid_usage");
 const ceil=(v:bigint)=>(v+999999n)/1000000n;
 return (ceil(BigInt(input)*money(inputRate))+ceil(BigInt(output)*money(outputRate))).toString();
}
export type ReconciledAttempt=Readonly<{provider:"ollama"|"groq";modelId:string;attemptId:string;inputTokens:number;outputTokens:number;
 reservedMicrounits:string;heldMicrounits:"0";settledMicrounits:string;availableMicrounits:string;eventCount:3}>;
export type CloseoutResult=Readonly<{version:1;attempts:readonly ReconciledAttempt[];totalReservedMicrounits:string;
 totalHeldMicrounits:"0";totalSettledMicrounits:string;totalReleasedMicrounits:string;eventCount:6;unresolvedAttempts:0;
 providerCallsMade:0;syntheticOnly:true;productionActivation:false;databaseRetained:true;externalInvoiceVerified:false}>;
/** Independent exact reconciliation of the read-only retained ledger with the reviewed AIO12E receipt.
 * Expected values are fixed by the operator report, never read from the ledger as ground truth.
 * No prompts, session hashes, raw provider payloads or credentials are included in the result.
 */
export function reconcileLiveCloseout(data:CloseoutDataset,expected:readonly ExpectedLiveAttempt[]=AIO12F_EXPECTED):CloseoutResult{
 check(expected.length===2&&new Set(expected.map(x=>x.provider)).size===2,"expected_provider_set");
 check(Object.keys(data.counts).length===Object.keys(EXPECTED_COUNTS).length&&Object.entries(EXPECTED_COUNTS).every(([k,v])=>data.counts[k]===v),"ledger_table_counts");
 check(data.attempts.length===2&&data.events.length===6,"ledger_row_count");
 const attempts:ReconciledAttempt[]=[],seen=new Set<string>(),workspaces=new Set<string>(),receipts=new Set<string>(),requests=new Set<string>(),runs=new Set<string>(),periods=new Set<string>(),owners=new Set<string>(),sessions=new Set<string>();
 let totalUpper=0n,totalCost=0n;
 for(const e of expected){
  const matches=data.attempts.filter(a=>a.attempt_id===e.attemptId);check(matches.length===1&&!seen.has(e.attemptId),"attempt_identity");seen.add(e.attemptId);
  const a=matches[0],w=validId(a.workspace_id),creator=validId(a.creator_id),session=validId(a.initiating_session_id),request=validId(a.request_id),run=validId(a.run_id),period=validId(a.period_id),receipt=validId(a.last_receipt_id);
  for(const [set,value] of [[workspaces,w],[receipts,receipt],[requests,request],[runs,run],[periods,period],[owners,creator],[sessions,session]] as const){check(!set.has(value),"identity_reused");set.add(value);}
  check(new Set([w,creator,session,request,run,period,e.attemptId,receipt]).size===8,"identity_collision");
  check(a.provider_id===e.provider&&a.model_id===e.modelId&&a.registry_version==="aio12e-qualified-live-v1"&&a.price_version===e.priceVersion&&a.currency==="USD","provider_identity");
  check(a.input_rate===e.inputRate&&a.output_rate===e.outputRate,"rate_snapshot");
  check(a.workspace_slug==="aio12e-synthetic-"+w&&a.workspace_status==="active"&&a.creator_email===creator+"@aio12e.invalid"&&
   a.creator_status==="active"&&a.membership_role==="owner"&&a.membership_status==="active"&&a.session_user_id===creator&&a.session_revoked_at===null,"fixture_authority");
  check(typeof a.policy_version==="string"&&/^aio12e-[0-9a-f]{64}$/.test(a.policy_version)&&typeof a.request_fingerprint==="string"&&/^[0-9a-f]{64}$/.test(a.request_fingerprint),"request_binding");
  check(a.input_max===1024&&a.output_max===512&&a.max_fallbacks===0&&a.attempt_no===1&&a.request_limit===e.upper&&a.period_limit===e.upper,"request_budget");
  const upper=independentlyCalculateCost(1024,512,e.inputRate,e.outputRate),settled=independentlyCalculateCost(e.inputTokens,e.outputTokens,e.inputRate,e.outputRate);
  check(upper===e.upper&&settled===e.settled,"report_cost");check(a.reserved_microunits===upper&&a.held_microunits==="0"&&a.settled_microunits===settled&&money(settled)<=money(upper),"settlement_amount");
  check(a.revision==="3"&&a.status==="settled"&&a.usage_state==="reported"&&a.input_tokens===e.inputTokens&&a.output_tokens===e.outputTokens&&
   a.disposition==="confirmed_no_inflight"&&a.outcome==="success"&&a.failure===null&&a.overrun===false&&a.reviewer_id===null,"settlement_state");
  const resAt=time(a.reserved_at),expiry=time(a.expires_at),start=time(a.starts_at),end=time(a.ends_at);
  check(start<=resAt&&resAt<end&&expiry>resAt&&expiry<=end&&expiry-resAt<=120000,"reservation_window");
  const payload=["observe",2,creator,session,"reported",e.inputTokens,e.outputTokens,"confirmed_no_inflight","success",null];
  check(exact(a.last_receipt_payload,payload),"receipt_payload");
  const events=data.events.filter(x=>x.attempt_id===e.attemptId).sort((x,y)=>Number(x.revision)-Number(y.revision));
  check(events.length===3,"event_count");
  const states=["reserved","inflight","settled"],priors=[null,"reserved","inflight"];
  let previous=resAt;
  for(const [i,v] of events.entries()){
   check(v.workspace_id===w&&v.attempt_id===e.attemptId&&v.revision===String(i+1)&&v.status===states[i]&&v.prior_status===priors[i]&&v.overrun===false&&v.reviewer_id===null,"event_transition");
   const t=time(v.occurred_at);check(t>=previous&&t<end&&t<time(a.session_expires_at)&& (i!==1||t<expiry),"event_time");previous=t;
   if(i<2)check(v.held_microunits===upper&&v.settled_microunits==="0"&&v.usage_state==="unknown"&&v.input_tokens===null&&v.output_tokens===null&&
    v.disposition===null&&v.outcome===null&&v.failure===null&&v.receipt_id===null&&v.receipt_payload===null,"pre_dispatch_event");
   else check(v.held_microunits==="0"&&v.settled_microunits===settled&&v.usage_state==="reported"&&v.input_tokens===e.inputTokens&&v.output_tokens===e.outputTokens&&
    v.disposition==="confirmed_no_inflight"&&v.outcome==="success"&&v.failure===null&&v.receipt_id===receipt&&exact(v.receipt_payload,payload),"settlement_event");
  }
  totalUpper+=money(upper);totalCost+=money(settled);
  attempts.push(Object.freeze({provider:e.provider,modelId:e.modelId,attemptId:e.attemptId,inputTokens:e.inputTokens,outputTokens:e.outputTokens,
   reservedMicrounits:upper,heldMicrounits:"0",settledMicrounits:settled,availableMicrounits:(money(upper)-money(settled)).toString(),eventCount:3}));
 }
 return Object.freeze({version:1,attempts:Object.freeze(attempts),totalReservedMicrounits:totalUpper.toString(),totalHeldMicrounits:"0",totalSettledMicrounits:totalCost.toString(),
  totalReleasedMicrounits:(totalUpper-totalCost).toString(),eventCount:6,unresolvedAttempts:0,providerCallsMade:0,syntheticOnly:true,productionActivation:false,databaseRetained:true,externalInvoiceVerified:false});
}
