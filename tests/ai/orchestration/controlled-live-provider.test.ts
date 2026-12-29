import assert from "node:assert/strict";
import {test} from "node:test";
import type {Pool} from "pg";
import {AIO7_POLICY_VERSION} from "../../../src/lib/ai/orchestration/policy/engine";
import {GROQ_MODEL,GROQ_ENDPOINT,QUALIFICATION_PROMPT} from "../../../src/lib/ai/orchestration/providers/groq/qualification";
import {OLLAMA_ORIGIN} from "../../../src/lib/ai/orchestration/providers/ollama/qualification";
import {QUALIFIED_OLLAMA_MODEL,QUALIFIED_OLLAMA_DIGEST} from "../../../src/lib/ai/orchestration/routing/controlled";
import {ControlledLiveTest,GROQ_MODELS_ENDPOINT,validateProviderMetadata} from "../../../src/lib/ai/orchestration/execution/controlledLive";
import {LIVE_RATES,LIVE_METER_REGISTRY_VERSION} from "../../../src/lib/ai/orchestration/metering/controlledLiveService";
import type {LiveTestProvider} from "../../../src/lib/ai/orchestration/metering/controlledLiveService";
const id=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const W=id(1),U=id(2),S=id(3),P=id(4),R=id(5),RUN=id(6),A=id(7),RC=id(8),DB="opossum_aio12e_db_abcdef012345";
const NOW="2026-12-29T12:00:00.000Z",at=(ms:number)=>new Date(Date.parse(NOW)+ms).toISOString();
const key="gsk_fixture_only_abcdefghijklmnop";
const cmd=(provider:LiveTestProvider="groq",patch:Record<string,unknown>={})=>({version:1,workspaceId:W,periodId:P,requestId:R,runId:RUN,attemptId:A,receiptId:RC,provider,...patch});
const actor=()=>({version:1,principal:{kind:"user",workspaceId:W,userId:U,role:"owner"},sessionId:S,selectedWorkspaceId:W,policyVersion:AIO7_POLICY_VERSION,
 authorityCeiling:2,workspaceActive:true,membershipActive:true,sessionActive:true,syntheticOnly:true,checkedAt:at(-1000),expiresAt:at(59000)});
const groqMeta=()=>({object:"list",data:[{id:GROQ_MODEL,object:"model"}]});
const ollamaMeta=(digest=QUALIFIED_OLLAMA_DIGEST)=>({models:[{name:QUALIFIED_OLLAMA_MODEL,model:QUALIFIED_OLLAMA_MODEL,digest,size:5000000000,details:{format:"gguf"}}]});
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
type Row=Record<string,unknown>;
type Opt={provider?:LiveTestProvider;denyBudget?:boolean;denyActor?:boolean;wrongDatabase?:boolean;commitUnknownAt?:number;invalidMetadata?:boolean;failPost?:boolean;badAnswer?:boolean;overrun?:boolean;digestChanged?:boolean;
 context?:(n:number)=>unknown};
function harness(opt:Opt={}){
 const provider=opt.provider??"groq",rate=LIVE_RATES[provider];
 let reads=0,connections=0,commits=0,posts=0,metadata=0,row:Row|null=null,receiptId:string|null=null;
 const calls:string[]=[];
 const pool={connect:async()=>{
  connections++;let saved=row?{...row}:null,savedReceipt=receiptId;
  return {query:async(sql:string,values:unknown[]=[])=>{
   calls.push(sql);const v=values;
   if(sql.startsWith("SELECT current_database()"))return {rows:[{db:opt.wrongDatabase?"opossum_dev":DB,role:"opossum_dev_user",login:"opossum_dev_user",owner:"opossum_dev_user",host:"127.0.0.1",port:5432,version:160000,rolsuper:false,rolbypassrls:false,rolcreaterole:false}]};
   if(sql.includes("slug='aio12e"))return {rows:[{ok:true}]};
   if(sql.startsWith("SELECT clock_timestamp()"))return {rows:[{now:NOW}]};
   if(sql.includes("public.ai_job_actor"))return {rows:[{ok:!opt.denyActor}]};
   if(sql.includes("SELECT input_rate,output_rate"))return {rows:[{input_rate:rate.price.inputMicrounitsPerMillionTokens,output_rate:rate.price.outputMicrounitsPerMillionTokens}]};
   if(sql.includes("FROM public.ai_meter_attempts a JOIN"))return {rows:row&&((sql.includes("a.attempt_id=$2")&&row.attempt_id===v[1])||(sql.includes("a.request_id=$2")&&row.request_id===v[1]))?[{...row}]:[]};
   if(sql.includes("FROM public.ai_meter_reserve(")){
    if(opt.denyBudget)throw Object.assign(Error("AI_METER_BUDGET_DENIED"),{code:"23514"});
    row={workspace_id:v[0],period_id:v[3],request_id:v[4],run_id:v[5],attempt_id:v[6],provider_id:v[8],model_id:v[9],registry_version:v[7],
     price_version:v[10],currency:v[11],creator_id:v[1],initiating_session_id:v[2],policy_version:v[12],request_fingerprint:v[13],input_max:v[14],
     output_max:v[15],request_limit:v[16],max_fallbacks:v[17],attempt_no:1,status:"reserved",revision:1,reserved_at:NOW,expires_at:at(120000),
     reserved_microunits:String(v[16]),held_microunits:String(v[16]),settled_microunits:"0",usage_state:"unknown",input_tokens:null,output_tokens:null,
     disposition:null,outcome:null,failure:null,overrun:false,reviewer_id:null,input_rate:rate.price.inputMicrounitsPerMillionTokens,output_rate:rate.price.outputMicrounitsPerMillionTokens};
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
 const transport=async(url:string,init:RequestInit)=>{
  if(init.method==="GET"){metadata++;
   if(opt.invalidMetadata)return json({});
   if(provider==="groq"){assert.equal(url,GROQ_MODELS_ENDPOINT);return json(groqMeta());}
   assert.equal(url,OLLAMA_ORIGIN+"/api/tags");return json(ollamaMeta(opt.digestChanged&&metadata>=2?"a".repeat(64):undefined));
  }
  posts++;assert.equal(posts,1);assert(row?.status==="inflight");assert.equal(row.provider_id,provider);assert(commits>=3);
  assert.equal(url,provider==="groq"?GROQ_ENDPOINT:OLLAMA_ORIGIN+"/api/chat");
  const payload=JSON.parse(String(init.body));assert.equal(payload.messages[0].content,QUALIFICATION_PROMPT);
  if(opt.failPost)throw Error("network failure");
  const input=opt.overrun?1025:62,output=2,content=opt.badAnswer?"incorrect":"4";
  if(provider==="groq")return json({model:GROQ_MODEL,choices:[{index:0,finish_reason:"stop",message:{role:"assistant",content}}],usage:{prompt_tokens:input,completion_tokens:output,total_tokens:input+output}});
  return json({model:QUALIFIED_OLLAMA_MODEL,done:true,done_reason:"stop",message:{role:"assistant",content},prompt_eval_count:input,eval_count:output});
 };
 const deps={pool,database:DB,approvedProvider:provider,approved:true,...(provider==="groq"?{groqKey:key}:{}),transport,
  readContext:async()=>opt.context?.(++reads)??actor(),clock:()=>NOW};
 return {service:new ControlledLiveTest(deps),deps,posts:()=>posts,metadata:()=>metadata,connections:()=>connections,row:()=>row,calls};
}
const safe=(r:Awaited<ReturnType<ControlledLiveTest["execute"]>>)=>{assert.equal(r.syntheticOnly,true);assert.equal(r.ordinaryGatewayLiveAllowed,false);assert.equal(r.productionActivation,false);assert(!JSON.stringify(r).includes(key));assert(!JSON.stringify(r).includes(QUALIFICATION_PROMPT));};
test("only exact qualified Groq model in bounded catalog",()=>{assert(validateProviderMetadata("groq",groqMeta()));for(const v of [{data:[{id:GROQ_MODEL}]},{object:"list",data:[]},{object:"list",data:[...groqMeta().data,...groqMeta().data]}])assert(!validateProviderMetadata("groq",v));});
test("Ollama must match pinned local gguf digest, not a remote tag",()=>{assert(validateProviderMetadata("ollama",ollamaMeta()));assert(!validateProviderMetadata("ollama",ollamaMeta("a".repeat(64))));const x=ollamaMeta();assert(!validateProviderMetadata("ollama",{models:[{...x.models[0],remote_host:"https://example.invalid"}]}));});
test("production, existing isolated, and prior synthetic DB names denied before network",()=>{const f=harness();for(const database of ["opossum_dev","opossum_dev_migration_test","opossum_aio9d_db_abcdef012345"])assert.throws(()=>new ControlledLiveTest({...f.deps,database}));assert.equal(f.metadata(),0);});
test("explicit approval and valid private Groq credential required",()=>{const f=harness();for(const p of [{approved:false},{groqKey:undefined},{groqKey:"bad"}])assert.throws(()=>new ControlledLiveTest({...f.deps,...p}));assert.equal(f.posts(),0);});
test("Ollama never permits a hosted credential",()=>{const f=harness({provider:"ollama"});assert.throws(()=>new ControlledLiveTest({...f.deps,groqKey:key}));});
test("command cannot add arbitrary prompt, URL, sensitivity, token cap or extra flags",async()=>{for(const p of [{text:"custom"},{endpoint:"https://example.invalid"},{sensitivity:"public"},{maxOutputTokens:1},{live:true},{receiptId:A}]){const f=harness(),r=await f.service.execute(cmd("groq",p));assert.equal(r.status,"denied");assert.equal(f.metadata(),0);}});
test("exact operator-selected provider required",async()=>{const f=harness(),r=await f.service.execute(cmd("ollama"));assert.equal(r.status,"denied");assert.equal(f.metadata(),0);});
test("inactive or incorrect owner/session scope denied before metadata",async()=>{for(const patch of [{sessionActive:false},{selectedWorkspaceId:id(10)},{authorityCeiling:1},{principal:{...actor().principal,role:"admin"}}]){const f=harness({context:()=>({...actor(),...patch})});assert.equal((await f.service.execute(cmd())).status,"denied");assert.equal(f.metadata(),0);}});
test("model eligibility probe missing blocks inference and reservation",async()=>{const f=harness({invalidMetadata:true}),r=await f.service.execute(cmd());assert.equal(r.reason,"qualified_model_unavailable");assert.equal(f.posts(),0);assert.equal(f.connections(),0);});
test("actual target database guard blocks inference",async()=>{const f=harness({wrongDatabase:true}),r=await f.service.execute(cmd());assert.equal(r.status,"denied");assert.equal(f.posts(),0);});
test("SQL actor denial blocks inference",async()=>{const f=harness({denyActor:true}),r=await f.service.execute(cmd());assert.equal(r.reason,"denied");assert.equal(f.posts(),0);});
test("real Groq provider identity persisted and reported usage settled after committed begin and inspection",async()=>{const f=harness(),r=await f.service.execute(cmd());safe(r);assert.equal(r.status,"pass",r.reason);assert.equal(r.liveRequests,1);assert.equal(r.metadataRequests,1);assert.equal(r.settledMicrounits,"12");assert.equal(f.row()?.provider_id,"groq");assert.equal(f.row()?.model_id,GROQ_MODEL);assert.equal(f.row()?.registry_version,LIVE_METER_REGISTRY_VERSION);});
test("Ollama real local identity settles zero provider charge with before/after digest pin",async()=>{const f=harness({provider:"ollama"}),r=await f.service.execute(cmd("ollama"));safe(r);assert.equal(r.status,"pass",r.reason);assert.equal(r.metadataRequests,3);assert.equal(r.liveRequests,1);assert.equal(r.settledMicrounits,"0");assert.equal(f.row()?.model_id,QUALIFIED_OLLAMA_MODEL);});
test("budget transaction refusal prevents inference",async()=>{const f=harness({denyBudget:true}),r=await f.service.execute(cmd());assert.equal(r.reason,"budget_exceeded");assert.equal(f.posts(),0);});
test("uncertain reserve or begin commit prevents inference",async()=>{for(const commitUnknownAt of [1,2]){const f=harness({commitUnknownAt}),r=await f.service.execute(cmd());assert.equal(r.status,"reconciliation_required");assert.equal(r.reason,"commit_unknown");assert.equal(f.posts(),0);}});
test("uncertain committed inspection prevents inference; no retry",async()=>{const f=harness({commitUnknownAt:3}),r=await f.service.execute(cmd());assert.equal(r.status,"failed",r.reason);assert.equal(f.posts(),0);assert.equal(r.meterStatus,"released");});
test("provider transport exception retains full durable hold",async()=>{const f=harness({failPost:true}),r=await f.service.execute(cmd());safe(r);assert.equal(r.status,"reconciliation_required");assert.equal(r.liveRequests,1);assert.equal(r.heldMicrounits,"360");assert.equal(f.posts(),1);});
test("wrong answer with reported usage remains ambiguous and does not release",async()=>{const f=harness({badAnswer:true}),r=await f.service.execute(cmd());assert.equal(r.status,"reconciliation_required");assert.equal(r.usage.state,"reported");assert.equal(r.heldMicrounits,"360");});
test("reported overrun retains full exposure and durable sticky overrun",async()=>{const f=harness({overrun:true}),r=await f.service.execute(cmd());assert.equal(r.status,"reconciliation_required");assert.equal(r.reason,"reported_overrun");assert.equal(f.row()?.overrun,true);assert.equal(f.posts(),1);});
test("changed local digest before chat confirms no inference and releases hold",async()=>{const f=harness({provider:"ollama",digestChanged:true}),r=await f.service.execute(cmd("ollama"));assert.equal(r.status,"failed",r.reason);assert.equal(r.liveRequests,0);assert.equal(r.meterStatus,"released");assert.equal(f.posts(),0);});
test("uncertain settlement commit never retries provider",async()=>{const f=harness({commitUnknownAt:4}),r=await f.service.execute(cmd());assert.equal(r.status,"reconciliation_required");assert.equal(r.reason,"commit_unknown");assert.equal(f.posts(),1);});
test("exact replay of terminal command never posts twice",async()=>{const f=harness(),first=await f.service.execute(cmd());assert.equal(first.status,"pass");const second=await new ControlledLiveTest(f.deps).execute(cmd());assert.equal(second.liveRequests,0);assert.equal(f.posts(),1);});
