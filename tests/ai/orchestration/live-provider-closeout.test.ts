import assert from "node:assert/strict";
import {test} from "node:test";
import {AIO12F_EXPECTED,EXPECTED_COUNTS,independentlyCalculateCost,reconcileLiveCloseout,CloseoutError} from "../../../src/lib/ai/orchestration/evaluation/liveCloseout";
import type {AuditRow,CloseoutDataset} from "../../../src/lib/ai/orchestration/evaluation/liveCloseout";
const id=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const at=(ms:number)=>new Date(Date.parse("2026-12-29T12:00:00.000Z")+ms).toISOString();
function fixture(){
 const attempts:AuditRow[]=[],events:AuditRow[]=[];
 for(const [i,e] of AIO12F_EXPECTED.entries()){
  const n=10*i+1,workspace=id(n),creator=id(n+1),session=id(n+2),receipt=id(n+3);
  const payload=["observe",2,creator,session,"reported",e.inputTokens,e.outputTokens,"confirmed_no_inflight","success",null];
  const a={attempt_id:e.attemptId,workspace_id:workspace,creator_id:creator,initiating_session_id:session,request_id:id(n+4),run_id:id(n+5),period_id:id(n+6),
   last_receipt_id:receipt,provider_id:e.provider,model_id:e.modelId,registry_version:"aio12e-qualified-live-v1",price_version:e.priceVersion,currency:"USD",
   input_rate:e.inputRate,output_rate:e.outputRate,workspace_slug:"aio12e-synthetic-"+workspace,workspace_status:"active",creator_email:creator+"@aio12e.invalid",
   creator_status:"active",membership_role:"owner",membership_status:"active",session_user_id:creator,session_revoked_at:null,
   policy_version:"aio12e-"+"a".repeat(64),request_fingerprint:"b".repeat(64),input_max:1024,output_max:512,max_fallbacks:0,
   attempt_no:1,request_limit:e.upper,period_limit:e.upper,reserved_microunits:e.upper,held_microunits:"0",settled_microunits:e.settled,
   revision:"3",status:"settled",usage_state:"reported",input_tokens:e.inputTokens,output_tokens:e.outputTokens,disposition:"confirmed_no_inflight",
   outcome:"success",failure:null,overrun:false,reviewer_id:null,reserved_at:at(0),expires_at:at(120000),starts_at:at(-60000),ends_at:at(3600000),
   session_expires_at:at(3600000),last_receipt_payload:payload};
  attempts.push(a);
  for(let j=0;j<3;j++)events.push({workspace_id:workspace,attempt_id:e.attemptId,revision:String(j+1),status:["reserved","inflight","settled"][j],
   prior_status:[null,"reserved","inflight"][j],overrun:false,reviewer_id:null,occurred_at:at(j*1000),held_microunits:j===2?"0":e.upper,
   settled_microunits:j===2?e.settled:"0",usage_state:j===2?"reported":"unknown",input_tokens:j===2?e.inputTokens:null,output_tokens:j===2?e.outputTokens:null,
   disposition:j===2?"confirmed_no_inflight":null,outcome:j===2?"success":null,failure:null,receipt_id:j===2?receipt:null,receipt_payload:j===2?[...payload]:null});
 }
 return {attempts,events,counts:{...EXPECTED_COUNTS}};
}
const reject=(d:CloseoutDataset)=>assert.throws(()=>reconcileLiveCloseout(d),CloseoutError);
test("independent integer rounding of each token direction matches qualification and actual usage",()=>{
 assert.equal(independentlyCalculateCost(1024,512,"170000","360000"),"360");assert.equal(independentlyCalculateCost(102,19,"170000","360000"),"25");
 assert.equal(independentlyCalculateCost(62,2,"0","0"),"0");assert.equal(independentlyCalculateCost(1,1,"1","1"),"2");
});
test("large exact arithmetic avoids floating point overflow and malformed estimates",()=>{
 assert.equal(independentlyCalculateCost(100000000,100000000,"9007199254740991","9007199254740991"),"1801439850948198200");
 for(const x of ["-1","01","1.5","NaN"])assert.throws(()=>independentlyCalculateCost(1,1,x,"0"),CloseoutError);
 assert.throws(()=>independentlyCalculateCost(1.5,1,"1","1"),CloseoutError);
});
test("expected both providers and six event rows fully reconcile",()=>{
 const r=reconcileLiveCloseout(fixture());assert.equal(r.totalReservedMicrounits,"360");assert.equal(r.totalSettledMicrounits,"25");assert.equal(r.totalReleasedMicrounits,"335");
 assert.equal(r.totalHeldMicrounits,"0");assert.equal(r.unresolvedAttempts,0);assert.equal(r.eventCount,6);assert.equal(r.attempts[1].availableMicrounits,"335");
 assert.equal(r.externalInvoiceVerified,false);assert.equal(r.providerCallsMade,0);assert.equal(r.productionActivation,false);assert(Object.isFrozen(r.attempts));assert(Object.isFrozen(r.attempts[0]));
});
test("ordering of database rows does not affect closeout",()=>{const a=fixture(),b=fixture();b.attempts.reverse();b.events.reverse();assert.deepEqual(reconcileLiveCloseout(a),reconcileLiveCloseout(b));});
test("missing or extra attempts, events, counts and job rows denied",()=>{
 const f=fixture();reject({...f,attempts:f.attempts.slice(1)});reject({...f,events:f.events.slice(1)});reject({...f,events:[...f.events,f.events[0]]});
 for(const k of ["ai_job_workers","ai_meter_rates","ai_meter_accounts","ai_meter_events"])reject({...f,counts:{...f.counts,[k]:99}});
});
test("wrong report attempt or duplicated provider identity denied",()=>{const f=fixture();f.attempts[0].attempt_id=id(999);reject(f);const g=fixture();g.attempts[1].attempt_id=g.attempts[0].attempt_id;reject(g);});
test("model, provider, registry, currency or price version drift denied",()=>{for(const k of ["model_id","provider_id","registry_version","currency","price_version"]){const f=fixture();f.attempts[1][k]="different";reject(f);}});
test("immutable input/output rate drift denied even if rounded cost agrees",()=>{for(const k of ["input_rate","output_rate"]){const f=fixture();f.attempts[1][k]="1";reject(f);}});
test("foreign workspace, creator, session membership and role denied",()=>{for(const [k,v] of [["workspace_slug","foreign"],["creator_email","foreign@example.invalid"],["session_user_id",id(999)],["membership_role","admin"],["membership_status","inactive"],["workspace_status","inactive"],["creator_status","inactive"],["session_revoked_at",at(0)]]){const f=fixture();f.attempts[1][String(k)]=v;reject(f);}});
test("distinct workspaces, periods, receipts, actors, sessions, requests and runs required",()=>{for(const k of ["workspace_id","period_id","creator_id","initiating_session_id","request_id","run_id","last_receipt_id"]){const f=fixture();f.attempts[1][k]=f.attempts[0][k];reject(f);}});
test("policy and request fingerprint formats must be bound",()=>{for(const k of ["policy_version","request_fingerprint"]){const f=fixture();f.attempts[0][k]="bad";reject(f);}});
test("request caps, period budgets, fallback, attempt number and reserves must match",()=>{for(const [k,v] of [["input_max",1025],["output_max",513],["max_fallbacks",1],["attempt_no",2],["request_limit","361"],["period_limit","400"],["reserved_microunits","359"]]){const f=fixture();f.attempts[1][String(k)]=v;reject(f);}});
test("settlement must have zero hold, exact cost, reported usage, terminal success and no overrun",()=>{for(const [k,v] of [["held_microunits","1"],["settled_microunits","26"],["status","inflight"],["revision","4"],["usage_state","unknown"],["input_tokens",100],["output_tokens",20],["outcome","failure"],["failure","timeout"],["disposition","ambiguous"],["overrun",true],["reviewer_id",id(999)]]){const f=fixture();f.attempts[1][String(k)]=v;reject(f);}});
test("reject changed receipt payload, arbitrary extra field or wrong correlation",()=>{for(const v of [null,["observe",2],{prompt:"unexpected"}]){const f=fixture();f.attempts[1].last_receipt_payload=v;reject(f);}});
test("event revision, transition, scope and order are checked",()=>{for(const [k,v] of [["revision","7"],["prior_status","released"],["status","inflight"],["workspace_id",id(999)],["occurred_at",at(-1)],["overrun",true]]){const f=fixture();f.events[5][String(k)]=v;reject(f);}});
test("pre-dispatch events have no usage, receipt or settled cost",()=>{for(const [k,v] of [["usage_state","reported"],["input_tokens",1],["receipt_id",id(999)],["receipt_payload",["bad"]],["settled_microunits","1"],["held_microunits","1"]]){const f=fixture();f.events[3][String(k)]=v;reject(f);}});
test("final event must match terminal hold, cost, usage, receipt and result",()=>{for(const [k,v] of [["held_microunits","1"],["settled_microunits","24"],["input_tokens",101],["receipt_id",id(999)],["receipt_payload",["bad"]],["failure","timeout"]]){const f=fixture();f.events[5][String(k)]=v;reject(f);}});
test("expiry windows, budget period and session history are validated",()=>{for(const [k,v] of [["starts_at",at(1)],["expires_at",at(120001)],["ends_at",at(1000)],["session_expires_at",at(1000)]]){const f=fixture();f.attempts[1][String(k)]=v;reject(f);}const g=fixture();g.events[4].occurred_at=at(120001);reject(g);});
test("summary never exposes creator/session/receipt IDs or raw receipt payload",()=>{const f=fixture(),r=JSON.stringify(reconcileLiveCloseout(f));assert(!r.includes(String(f.attempts[0].creator_id)));assert(!r.includes(String(f.attempts[0].initiating_session_id)));assert(!r.includes(String(f.attempts[0].last_receipt_id)));assert(!r.includes("last_receipt_payload"));});
