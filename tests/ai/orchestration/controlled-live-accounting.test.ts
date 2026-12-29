import assert from "node:assert/strict";
import {test} from "node:test";
import type {Pool} from "pg";
import {AIO7_POLICY_VERSION} from "../../../src/lib/ai/orchestration/policy/engine";
import {GROQ_MODEL,PRICE_VERSION} from "../../../src/lib/ai/orchestration/providers/groq/qualification";
import {QUALIFIED_OLLAMA_MODEL,QUALIFIED_OLLAMA_DIGEST} from "../../../src/lib/ai/orchestration/routing/controlled";
import {ControlledExecutionCoordinator,previewControlledExecution,FIXTURE_RATES,METER_REGISTRY_VERSION} from "../../../src/lib/ai/orchestration/execution/controlled";
import type {ExecutionEvidence} from "../../../src/lib/ai/orchestration/execution/controlled";
const id=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const W=id(1),U=id(2),S=id(3),P=id(4),R=id(5),RUN=id(6),A=id(7),RC=id(8),DB="opossum_aio9d_db_abcdef012345";
const NOW="2026-12-29T12:00:00.000Z",at=(ms:number)=>new Date(Date.parse(NOW)+ms).toISOString();
const command=(patch:Record<string,unknown>={})=>({version:1,workspaceId:W,periodId:P,requestId:R,runId:RUN,attemptId:A,receiptId:RC,scenario:"reported_success",...patch});
const actor=(patch:Record<string,unknown>={})=>({version:1,principal:{kind:"user",workspaceId:W,userId:U,role:"owner"},sessionId:S,selectedWorkspaceId:W,policyVersion:AIO7_POLICY_VERSION,
 authorityCeiling:2,workspaceActive:true,membershipActive:true,sessionActive:true,syntheticOnly:true,checkedAt:at(-1000),expiresAt:at(59000),...patch});
const config=(patch:Record<string,unknown>={})=>({version:1,workspaceId:W,enabled:true,syntheticOnly:true,allowHostedPublic:true,allowLocalPrivate:false,allowPublicCrossProviderFallback:true,
 allowedTasks:["advisory_question"],preferences:{advisory_question:"hosted_first",operational_summary:"local_first",industry_guidance:"lowest_provider_token_cost"},
 maxTotalCostMicrounits:360,maxEstimatedLatencyMs:null,...patch});
const groq=(patch:Record<string,unknown>={})=>({version:1,providerId:"groq",modelId:GROQ_MODEL,availability:"available",checkedAt:at(-1000),expiresAt:at(59000),
 priceVersion:PRICE_VERSION,localModelDigest:null,estimatedLatencyMs:null,...patch});
const ollama=(patch:Record<string,unknown>={})=>({version:1,providerId:"ollama",modelId:QUALIFIED_OLLAMA_MODEL,availability:"available",checkedAt:at(-1000),expiresAt:at(59000),
 priceVersion:FIXTURE_RATES.ollama.price.priceVersion,localModelDigest:QUALIFIED_OLLAMA_DIGEST,estimatedLatencyMs:null,...patch});
const evidence=(patch:Partial<ExecutionEvidence>={}):ExecutionEvidence=>({context:actor(),config:config(),observations:[groq(),ollama()],...patch});
const approve=(c=command(),e=evidence(),patch:Record<string,unknown>={})=>({version:1,syntheticOnly:true,decision:"approved",binding:previewControlledExecution(c,e,NOW)!.binding,
 workspaceId:W,ownerId:U,sessionId:S,checkedAt:at(-1000),expiresAt:at(59000),...patch});
type Row=Record<string,unknown>;
type Opt={denyAuth?:boolean;denyBudget?:boolean;commitUnknownAt?:number;readEvidence?:(n:number)=>ExecutionEvidence;initialRow?:Row};
function harness(opt:Opt={}){
 let reads=0,connections=0,commits=0,row:Row|null=opt.initialRow??null,receiptId:string|null=null;
 const calls:string[]=[];
 const pool={connect:async()=>{
  connections++;let saved=row?{...row}:null,savedReceipt=receiptId;
  return {query:async(sql:string,values:unknown[]=[])=>{
   calls.push(sql);
   const v=values;
   if(sql.startsWith("SELECT current_database()"))return {rows:[{db:DB,role:"opossum_dev_user",login:"opossum_dev_user",owner:"opossum_dev_user",host:"127.0.0.1",port:5432,version:160000,rolsuper:false,rolbypassrls:false,rolcreaterole:false}]};
   if(sql.includes("slug='aio9d"))return {rows:[{ok:true}]};
   if(sql.startsWith("SELECT clock_timestamp()"))return {rows:[{now:NOW}]};
   if(sql.includes("public.ai_job_actor"))return {rows:[{ok:!opt.denyAuth}]};
   if(sql.includes("SELECT input_rate,output_rate")){const r=String(v[3]).startsWith("groq")?FIXTURE_RATES.groq:FIXTURE_RATES.ollama;return {rows:[{input_rate:r.price.inputMicrounitsPerMillionTokens,output_rate:r.price.outputMicrounitsPerMillionTokens}]};}
   if(sql.includes("FROM public.ai_meter_attempts a JOIN"))return {rows:row&&((sql.includes("a.attempt_id=$2")&&row.attempt_id===v[1])||(sql.includes("a.request_id=$2")&&row.request_id===v[1]))?[{...row}]:[]};
   if(sql.includes("FROM public.ai_meter_reserve(")){
    if(opt.denyBudget)throw Object.assign(Error("AI_METER_BUDGET_DENIED"),{code:"23514"});
    const f=String(v[9]).startsWith("groq")?FIXTURE_RATES.groq:FIXTURE_RATES.ollama;
    // SQL parameter positions: workspace,user,session,period,request,run,attempt,registry,provider,model,price,currency,policy,fingerprint,input,output,limit,max_fallbacks
    row={workspace_id:v[0],period_id:v[3],request_id:v[4],run_id:v[5],attempt_id:v[6],provider_id:v[8],model_id:v[9],registry_version:v[7],
     price_version:v[10],currency:v[11],creator_id:v[1],initiating_session_id:v[2],policy_version:v[12],request_fingerprint:v[13],input_max:v[14],
     output_max:v[15],request_limit:v[16],max_fallbacks:v[17],attempt_no:1,status:"reserved",revision:1,reserved_at:NOW,expires_at:at(120000),
     reserved_microunits:String(v[16]),held_microunits:String(v[16]),settled_microunits:"0",usage_state:"unknown",input_tokens:null,output_tokens:null,
     disposition:null,outcome:null,failure:null,overrun:false,reviewer_id:null,input_rate:f.price.inputMicrounitsPerMillionTokens,output_rate:f.price.outputMicrounitsPerMillionTokens};
    return {rows:[{workspace_id:W,attempt_id:A,revision:1}]};
   }
   if(sql.includes("FROM public.ai_meter_transition(")){
    if(!row||row.status!=="reserved"||row.revision!==v[4])throw Object.assign(Error("denied"),{code:"42501"});
    row={...row,status:"inflight",revision:2};return {rows:[{workspace_id:W,attempt_id:A,revision:2}]};
   }
   if(sql.includes("FROM public.ai_meter_receipt(")){
    assert(row&&row.status==="inflight");receiptId=String(v[5]);
    const usage=String(v[7]),i=v[8] as number|null,o=v[9] as number|null,disposition=v[10],outcome=v[11],failure=v[12];
    const cost=usage==="unknown"?0:Math.ceil((i??0)*Number(row.input_rate)/1000000)+Math.ceil((o??0)*Number(row.output_rate)/1000000);
    const status=disposition==="not_dispatched"&&usage==="unknown"?"released":disposition==="confirmed_no_inflight"&&usage==="reported"?"settled":"reconciliation_required";
    row={...row,revision:3,status,usage_state:usage,input_tokens:i,output_tokens:o,disposition,outcome,failure,
     overrun:(i??0)>1024||(o??0)>512||cost>Number(row.reserved_microunits),
     held_microunits:status==="reconciliation_required"?String(Math.max(Number(row.reserved_microunits),cost)):"0",
     settled_microunits:status==="settled"?String(cost):"0"};
    return {rows:[{workspace_id:W,attempt_id:A,revision:3}]};
   }
   if(sql.includes("FROM public.ai_meter_events WHERE"))return {rows:receiptId===v[1]?[{attempt_id:A,revision:3}]:[]};
   if(sql==="COMMIT"){commits++;saved=row?{...row}:null;savedReceipt=receiptId;if(commits===opt.commitUnknownAt)throw Error("connection lost");return {command:"COMMIT",rows:[]};}
   if(sql==="ROLLBACK"){row=saved;receiptId=savedReceipt;}
   return {rows:[]};
  },release:()=>{}};
 }} as unknown as Pick<Pool,"connect">;
 const deps={pool,database:DB,readEvidence:async()=>opt.readEvidence?.(++reads)??evidence(),clock:()=>NOW};
 return {coordinator:new ControlledExecutionCoordinator(deps),deps,calls,connections:()=>connections,row:()=>row};
}
const assertDisabled=(r:Awaited<ReturnType<ControlledExecutionCoordinator["execute"]>>)=>{assert.equal(r.syntheticOnly,true);assert.equal(r.liveDispatchAllowed,false);assert.equal(r.externalEgressAllowed,false);assert.equal(r.productionBillingEnabled,false);};
test("challenge selects qualified Groq and exact 360 microUSD upper estimate",()=>{const p=previewControlledExecution(command(),evidence(),NOW)!;assert.equal(p.provider,"groq");assert.equal(p.upperCostMicrounits,360);assert.equal(p.liveDispatchAllowed,false);assert(Object.isFrozen(p));});
test("local selection is a zero provider-token cost fixture",()=>{const p=previewControlledExecution(command(),evidence({observations:[ollama()]}),NOW)!;assert.equal(p.provider,"ollama");assert.equal(p.upperCostMicrounits,0);});
test("challenge binds period, request, run, attempt, receipt and scenario",()=>{const original=previewControlledExecution(command(),evidence(),NOW)!.binding;for(const p of [{periodId:id(10)},{requestId:id(11)},{runId:id(12)},{attemptId:id(13)},{receiptId:id(14)},{scenario:"unknown_usage"}])assert.notEqual(previewControlledExecution(command(p),evidence(),NOW)!.binding,original);});
test("challenge binds actor, session, policy and observation snapshot",()=>{const a=previewControlledExecution(command(),evidence(),NOW)!.binding;for(const e of [evidence({context:actor({sessionId:id(10)})}),evidence({config:config({maxTotalCostMicrounits:361})}),evidence({observations:[groq({checkedAt:at(-900)}),ollama()]})])assert.notEqual(previewControlledExecution(command(),e,NOW)!.binding,a);});
test("admin is not enough; owner authority two, active selected workspace and current session required",()=>{for(const c of [actor({principal:{kind:"user",workspaceId:W,userId:U,role:"admin"}}),actor({authorityCeiling:1}),actor({sessionActive:false}),actor({selectedWorkspaceId:id(10)}),actor({expiresAt:NOW})])assert.equal(previewControlledExecution(command(),evidence({context:c}),NOW),null);});
test("unsolicited input, classification, endpoint or live flag rejected",()=>{for(const p of [{prompt:"private"},{sensitivity:"public"},{endpoint:"https://example.invalid"},{live:true},{scenario:"arbitrary"},{attemptId:R}])assert.equal(previewControlledExecution(command(p),evidence(),NOW),null);});
test("unqualified model or stale health cannot gain approval",()=>{for(const observations of [[groq({modelId:"other"})],[groq({expiresAt:NOW})],[ollama({localModelDigest:"a".repeat(64)})],[]])assert.equal(previewControlledExecution(command(),evidence({observations}),NOW),null);});
test("primary, existing migration-test and arbitrary databases rejected before connect",()=>{const f=harness();for(const database of ["opossum_dev","opossum_dev_migration_test","other"])assert.throws(()=>new ControlledExecutionCoordinator({...f.deps,database}));assert.equal(f.connections(),0);});
test("unapproved or malformed grants denied without accounting connection",async()=>{for(const a of [null,{...approve(),decision:"denied"},{...approve(),approved:true},{...approve(),syntheticOnly:false},{...approve(),binding:"a".repeat(64)}]){const f=harness(),r=await f.coordinator.execute(command(),a);assertDisabled(r);assert.equal(r.outcome,"denied");assert.equal(f.connections(),0);}});
test("actor/workspace/session mismatch and approval expiry fail closed",async()=>{for(const p of [{ownerId:id(10)},{workspaceId:id(10)},{sessionId:id(10)},{expiresAt:NOW},{checkedAt:at(1)},{expiresAt:at(59001)}]){const f=harness(),r=await f.coordinator.execute(command(),approve(command(),evidence(),p));assert.equal(r.outcome,"denied");assert.equal(f.connections(),0);}});
test("changed request cannot reuse an approval",async()=>{const f=harness();assert.equal((await f.coordinator.execute(command({receiptId:id(11)}),approve())).outcome,"denied");assert.equal(f.connections(),0);});
test("changed route between authorization and reserve stops before database",async()=>{const f=harness({readEvidence:n=>n===1?evidence():evidence({observations:[ollama()]})});const r=await f.coordinator.execute(command(),approve());assert.equal(r.outcome,"denied");assert.equal(f.connections(),0);});
test("database actor independently denies metadata-approved attempt",async()=>{const f=harness({denyAuth:true});const r=await f.coordinator.execute(command(),approve());assert.equal(r.outcome,"denied");assert.equal(r.fixtureInvocations,0);assert.equal(r.reason,"denied");assert(f.calls.includes("ROLLBACK"));});
test("durable reservation budget denial invokes no fixture",async()=>{const f=harness({denyBudget:true});const r=await f.coordinator.execute(command(),approve());assert.equal(r.reason,"budget_exceeded");assert.equal(r.fixtureInvocations,0);assert.equal(r.outcome,"denied");});
test("Groq accounting fixture reserves, begins, observes and settles exact reported cost",async()=>{const f=harness(),r=await f.coordinator.execute(command(),approve());assertDisabled(r);assert.equal(r.outcome,"settled",r.reason);assert.equal(r.provider,"groq");assert.equal(r.fixtureInvocations,1);assert.equal(r.heldMicrounits,"0");assert.equal(r.settledMicrounits,"12");assert.equal(f.row()?.provider_id,"fake");assert.equal(f.row()?.registry_version,METER_REGISTRY_VERSION);assert.equal(f.calls.filter(s=>s==="COMMIT").length,3);});
test("Ollama fixture uses same durable path with zero charge",async()=>{const e=evidence({observations:[ollama()]}),f=harness({readEvidence:()=>e});const r=await f.coordinator.execute(command(),approve(command(),e));assertDisabled(r);assert.equal(r.outcome,"settled",r.reason);assert.equal(r.provider,"ollama");assert.equal(r.settledMicrounits,"0");assert.equal(f.row()?.model_id,FIXTURE_RATES.ollama.modelId);});
test("ambiguous timeout and unknown usage retain full reserve",async()=>{for(const scenario of ["ambiguous_timeout","unknown_usage"]){const c=command({scenario}),f=harness();const r=await f.coordinator.execute(c,approve(c));assert.equal(r.outcome,"reconciliation_required",r.reason);assert.equal(r.meterStatus,"reconciliation_required");assert.equal(r.heldMicrounits,"360");assert.equal(r.fixtureInvocations,1);}});
test("known undispatched observation releases reserve",async()=>{const c=command({scenario:"not_dispatched"}),f=harness();const r=await f.coordinator.execute(c,approve(c));assert.equal(r.outcome,"released",r.reason);assert.equal(r.fixtureInvocations,0);assert.equal(r.heldMicrounits,"0");});
test("reported token overrun is persisted, not clamped or retried",async()=>{const c=command({scenario:"reported_overrun"}),f=harness();const r=await f.coordinator.execute(c,approve(c));assert.equal(r.outcome,"overrun",r.reason);assert.equal(r.meterStatus,"settled");assert.equal(f.row()?.overrun,true);assert.equal(r.fixtureInvocations,1);});
test("revocation after reserve prevents begin, retains reservation for maintenance",async()=>{const f=harness({readEvidence:n=>n===3?evidence({context:actor({sessionActive:false})}):evidence()});const r=await f.coordinator.execute(command(),approve());assert.equal(r.outcome,"reconciliation_required");assert.equal(r.meterStatus,"reserved");assert.equal(r.fixtureInvocations,0);});
test("revocation after committed begin invokes nothing and preserves inflight hold",async()=>{const f=harness({readEvidence:n=>n===4?evidence({context:actor({sessionActive:false})}):evidence()});const r=await f.coordinator.execute(command(),approve());assert.equal(r.outcome,"reconciliation_required");assert.equal(r.meterStatus,"inflight");assert.equal(r.fixtureInvocations,0);});
test("revocation after fixture leaves existing hold for reconciliation",async()=>{const f=harness({readEvidence:n=>n===5?evidence({context:actor({sessionActive:false})}):evidence()});const r=await f.coordinator.execute(command(),approve());assert.equal(r.outcome,"reconciliation_required");assert.equal(r.meterStatus,"inflight");assert.equal(r.fixtureInvocations,1);});
test("settlement still occurs when routing health changes after invocation",async()=>{const f=harness({readEvidence:n=>n===5?evidence({observations:[]}):evidence()});assert.equal((await f.coordinator.execute(command(),approve())).outcome,"settled");});
test("unknown reserve or begin commit never invokes any fixture",async()=>{for(const commitUnknownAt of [1,2]){const f=harness({commitUnknownAt}),r=await f.coordinator.execute(command(),approve());assert.equal(r.reason,"commit_unknown");assert.equal(r.outcome,"reconciliation_required");assert.equal(r.fixtureInvocations,0);}});
test("unknown settlement commit never calls provider twice and reports uncertainty",async()=>{const f=harness({commitUnknownAt:3}),a=approve(),r=await f.coordinator.execute(command(),a);assert.equal(r.reason,"commit_unknown");assert.equal(r.fixtureInvocations,1);assert.equal(r.outcome,"reconciliation_required");const replay=await f.coordinator.execute(command(),a);assert.equal(replay.fixtureInvocations,0);});
test("terminal replay through a new coordinator cannot redispatch",async()=>{const f=harness(),a=approve();assert.equal((await f.coordinator.execute(command(),a)).outcome,"settled");const replay=await new ControlledExecutionCoordinator(f.deps).execute(command(),a);assert.equal(replay.reason,"attempt_already_recorded");assert.equal(replay.fixtureInvocations,0);});
