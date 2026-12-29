import assert from "node:assert/strict";
import {test} from "node:test";
import {createAiRegistry} from "../../../src/lib/ai/orchestration/registry/registry";
import {selectAiModel} from "../../../src/lib/ai/orchestration/routing/route";
import {SyntheticBudgetLedger} from "../../../src/lib/ai/orchestration/metering/ledger";
import {tokenCostMicrounits,MeteringError,MAX_ATTEMPT_RECORDS,RESERVATION_TTL_MS,observationFromGateway} from "../../../src/lib/ai/orchestration/metering/contracts";
import type {MeterAttempt} from "../../../src/lib/ai/orchestration/metering/contracts";
import {AIO7_POLICY_VERSION} from "../../../src/lib/ai/orchestration/policy/engine";
import {createAiGateway} from "../../../src/lib/ai/orchestration/gateway/gateway";
const id=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const W=id(1),X=id(2),U=id(3),V=id(4),S=id(5),P=id(6),R=id(7),RUN=id(8),A=id(9),B=id(10),C=id(11),REC=id(12);
const base="2026-12-28T12:00:00.000Z",add=(t:string,ms:number)=>new Date(Date.parse(t)+ms).toISOString();
const price=(rate=1000000,output=rate,version="price-v1",currency="USD")=>({state:"verified",priceVersion:version,currency,inputMicrounitsPerMillionTokens:rate,outputMicrounitsPerMillionTokens:output});
const config=(limit=10000)=>({version:1,workspaceId:W,periodId:P,currency:"USD",startsAt:base,endsAt:add(base,3600000),limitMicrounits:limit});
const request=(requestId=R,patch:Record<string,unknown>={})=>({version:1,requestId,workspaceId:W,task:"advisory_question",mode:"advisor",sensitivity:"public",inputTokenUpperBound:100,maxOutputTokens:20,requiredCapabilities:["text"],...patch});
const command=(attemptId=A,requestId=R,runId=RUN,patch:Record<string,unknown>={})=>({version:1,attemptId,runId,routeRequest:request(requestId,patch)});
const routing=(patch:Record<string,unknown>={})=>({version:1,policyVersion:"routing-v1",workspaceId:W,enabled:true,allowedTasks:["advisory_question"],ranking:"priority_then_cost",currency:"USD",
 maxTotalCostMicrounits:1000,maxEstimatedLatencyMs:null,maxFallbacks:3,allowCrossProviderFallback:false,
 routes:["first","second","third","fourth"].map((modelId,priority)=>({providerId:"fake",modelId,priority,allowedSensitivities:["public","workspace_private"],allowFallback:true})),...patch});
function registry(rate=1000000,version="registry-v1",pr=price(rate)){
 return createAiRegistry({version:1,registryVersion:version,providers:[{providerId:"fake",configuration:"configured",capabilities:["text"],modelIds:["first","second","third","fourth"]}],
 models:["first","second","third","fourth"].map(modelId=>({descriptor:{providerId:"fake",modelId,availability:"available",capabilities:["text"],
 contextTokenLimit:100000000,outputTokenLimit:100000000,price:pr},estimatedLatencyMs:null}))});
}
const ref=(a:MeterAttempt)=>({attemptId:a.binding.attemptId,revision:a.revision});
const obs=(a:MeterAttempt,patch:Record<string,unknown>={})=>({version:1,syntheticOnly:true,receiptId:REC,...a.binding,disposition:"confirmed_no_inflight",outcome:"success",failure:null,
 usage:{state:"reported",inputTokens:50,outputTokens:10},...patch});
const res=(a:MeterAttempt,patch:Record<string,unknown>={})=>({version:1,syntheticOnly:true,receiptId:id(99),...a.binding,resolution:"reported",usage:{state:"reported",inputTokens:40,outputTokens:10},...patch});
const err=(fn:()=>unknown,code:string)=>assert.throws(fn,(e:unknown)=>e instanceof MeteringError&&e.code===code);
function fixture(limit=10000,policy=routing(),cfg=config(limit)){
 let now=base;const ledger=new SyntheticBudgetLedger(cfg,policy,()=>now);
 const ctx=(who=U,role="owner",workspace=W)=>({version:1,principal:{kind:"user",workspaceId:workspace,userId:who,role},sessionId:S,selectedWorkspaceId:workspace,
  policyVersion:AIO7_POLICY_VERSION,authorityCeiling:2,workspaceActive:true,membershipActive:true,sessionActive:true,syntheticOnly:true,checkedAt:now,expiresAt:add(now,60000)});
 const reg=registry(),reserve=(attemptId=A,requestId=R,runId=RUN)=>ledger.reserve(command(attemptId,requestId,runId),reg,ctx());
 const begin=(a:MeterAttempt)=>ledger.begin(ref(a),ctx()),observe=(a:MeterAttempt,patch:Record<string,unknown>={})=>ledger.observe(obs(a,patch),ctx());
 const start=()=>begin(reserve());
 const report=()=>ledger.report(ctx());
 return {ledger,ctx,reg,reserve,begin,observe,start,report,advance:(ms:number)=>{now=add(now,ms);}};
}
test("exact separate round-up matches AIO.2 and currency microunits",()=>{
 assert.equal(tokenCostMicrounits(price(1,1),1,1),2n);
 assert.equal(tokenCostMicrounits(price(1000000,2000000),100,20),140n);
 assert.equal(tokenCostMicrounits(price(0,0),100,20),0n);
 const f=fixture();const plan=selectAiModel(f.reg,request(),routing(),W);
 assert.equal(f.reserve().reservedMicrounits,String(plan.selected!.estimatedUpperCostMicrounits));
});
test("invalid rates, tokens and unverified price are never free",()=>{
 for(const p of [{...price(),inputMicrounitsPerMillionTokens:-1},{...price(),currency:"usd"},{state:"unknown"},{...price(),outputMicrounitsPerMillionTokens:1.5}])assert.throws(()=>tokenCostMicrounits(p,1,1));
 for(const n of [-1,0.1,100000001,Infinity,NaN])assert.throws(()=>tokenCostMicrounits(price(),n,1));
});
test("BigInt retains expensive outlier beyond safe number range exactly",()=>{
 const max=Number.MAX_SAFE_INTEGER;
 assert.equal(tokenCostMicrounits(price(max,max),100000000,100000000),BigInt(max)*200n);
});
test("budget config validates tenant, currency, limits and period",()=>{
 for(const cfg of [{...config(),workspaceId:X},{...config(),currency:"EUR"},{...config(),limitMicrounits:-1},{...config(),endsAt:base},{...config(),startsAt:"bad"},{...config(),policy:"override"}])
  assert.throws(()=>new SyntheticBudgetLedger(cfg,routing(),()=>base));
});
test("strict raw reservation excludes cost, price, policy, actor and provider overrides",()=>{
 const f=fixture();for(const k of ["cost","price","policy","actor","providerId","workspaceId","liveDispatchAllowed"])err(()=>f.ledger.reserve({...command(),[k]:1},f.reg,f.ctx()),"invalid_input");
 assert.equal(f.report().attemptCount,0);
});
test("unvalidated registry, unknown price, currency mismatch and disabled routes fail closed",()=>{
 const f=fixture();
 err(()=>f.ledger.reserve(command(),{...f.reg},f.ctx()),"invalid_input");
 const unknown=createAiRegistry({version:1,registryVersion:"unknown",providers:f.reg.providers,models:f.reg.models.map(m=>({...m,descriptor:{...m.descriptor,price:{state:"unknown"}}}))});
 err(()=>f.ledger.reserve(command(),unknown,f.ctx()),"price_unavailable");
 err(()=>f.ledger.reserve(command(),registry(1,"foreign",price(1,1,"p","EUR")),f.ctx()),"price_unavailable");
 const g=fixture(1000,routing({enabled:false}));err(()=>g.reserve(),"denied");
});
test("workspace, active session, role and authority must match",()=>{
 const f=fixture();
 err(()=>f.ledger.reserve(command(A,R,RUN,{workspaceId:X}),f.reg,f.ctx()),"denied");
 for(const c of [f.ctx(U,"viewer"),f.ctx(U,"owner",X),{...f.ctx(),sessionActive:false},{...f.ctx(),authorityCeiling:0},{...f.ctx(),expiresAt:base}])
  err(()=>f.ledger.reserve(command(),f.reg,c),"denied");
});
test("reservation uses exact ceiling and refuses competing requests",()=>{
 const f=fixture(120),a=f.reserve();assert.equal(a.status,"reserved");assert.equal(a.heldMicrounits,"120");
 assert.equal(f.report().availableMicrounits,"0");
 err(()=>f.reserve(B,id(20),id(21)),"budget_exceeded");
});
test("concurrent JS callers cannot both reserve last budget within one ledger",async()=>{
 const f=fixture(120);const outcomes=await Promise.allSettled([Promise.resolve().then(()=>f.reserve()),Promise.resolve().then(()=>f.reserve(B,id(20),id(21)))]);
 assert.equal(outcomes.filter(x=>x.status==="fulfilled").length,1);assert.equal(f.report().heldMicrounits,"120");
});
test("exact replay is immutable and does not consume budget twice",()=>{
 const f=fixture();const a=f.reserve();assert.deepEqual(f.reserve(),a);assert.ok(Object.isFrozen(a)&&Object.isFrozen(a.binding)&&Object.isFrozen(a.price));
 assert.equal(f.report().attemptCount,1);assert.equal(f.ledger.events(f.ctx()).length,1);
});
test("attempt replay binds request, run, creator, registry and frozen price version",()=>{
 const f=fixture();f.reserve();
 for(const c of [command(A,R,RUN,{maxOutputTokens:21}),command(A,R,id(22)),command(A,id(23),RUN)])err(()=>f.ledger.reserve(c,f.reg,f.ctx()),"conflict");
 err(()=>f.ledger.reserve(command(),f.reg,f.ctx(V)),"conflict");
 err(()=>f.ledger.reserve(command(),registry(1000000,"registry-v2"),f.ctx()),"conflict");
 err(()=>f.ledger.reserve(command(),registry(2000000),f.ctx()),"conflict");
});
test("request and run identity cannot be rebound to evade request ceiling",()=>{
 const f=fixture();f.reserve();
 err(()=>f.reserve(B,R,id(21)),"conflict");err(()=>f.reserve(B,id(20),RUN),"conflict");
 err(()=>f.reserve(B,R,RUN),"reconciliation_required");
});
test("only creator can inspect or begin; stale revision cannot begin twice",()=>{
 const f=fixture(),a=f.reserve();err(()=>f.ledger.inspect(A,f.ctx(V)),"denied");err(()=>f.ledger.begin(ref(a),f.ctx(V)),"denied");
 const b=f.begin(a);assert.equal(b.status,"inflight");
 err(()=>f.begin(a),"conflict");err(()=>f.begin(b),"conflict");
});
test("reported usage settles actual charge and restores unspent hold",()=>{
 const f=fixture(120),a=f.start(),s=f.observe(a);
 assert.equal(s.status,"settled");assert.equal(s.reservedMicrounits,"120");assert.equal(s.settledMicrounits,"60");
 assert.equal(f.report().availableMicrounits,"60");assert.equal(f.report().heldMicrounits,"0");
});
test("reported bill on failed output still counts",()=>{
 const f=fixture(),s=f.observe(f.start(),{outcome:"failure",failure:"invalid_output",usage:{state:"reported",inputTokens:75,outputTokens:15}});
 assert.equal(s.status,"settled");assert.equal(s.settledMicrounits,"90");
 err(()=>f.reserve(B),"conflict");
});
test("unknown and estimated usage keep full reservation and block fallback",()=>{
 for(const usage of [{state:"unknown"},{state:"estimated",inputTokens:1,outputTokens:1}]){
  const f=fixture(),s=f.observe(f.start(),{outcome:"failure",failure:"rate_limited",usage});
  assert.equal(s.status,"reconciliation_required");assert.equal(s.heldMicrounits,"120");assert.equal(s.settledMicrounits,"0");
  err(()=>f.reserve(B),"reconciliation_required");
 }
});
test("ambiguous reported usage retains hold and cannot be treated as settled",()=>{
 const f=fixture(),s=f.observe(f.start(),{outcome:"failure",failure:"timeout",disposition:"ambiguous"});
 assert.equal(s.status,"reconciliation_required");assert.equal(s.heldMicrounits,"120");assert.equal(f.report().unresolvedAttempts,1);
 err(()=>f.reserve(B),"reconciliation_required");
});
test("not dispatched trusted unknown receipt releases only known no-dispatch hold",()=>{
 const f=fixture(),s=f.observe(f.start(),{outcome:"failure",failure:"unavailable",disposition:"not_dispatched",usage:{state:"unknown"}});
 assert.equal(s.status,"released");assert.equal(f.report().availableMicrounits,"10000");err(()=>f.reserve(B),"conflict");
});
test("contradictory no-dispatch receipt with usage requires reconciliation",()=>{
 const f=fixture(),s=f.observe(f.start(),{outcome:"failure",failure:"unavailable",disposition:"not_dispatched"});
 assert.equal(s.status,"reconciliation_required");assert.equal(s.heldMicrounits,"120");
});
test("receipt binding, exact state, shape and replay are enforced",()=>{
 const f=fixture(),a=f.reserve();err(()=>f.observe(a),"conflict");const b=f.begin(a);
 for(const patch of [{workspaceId:X},{periodId:X},{runId:X},{providerId:"other"},{registryVersion:"other"},{priceVersion:"other"}])err(()=>f.observe(b,patch),"denied");
 err(()=>f.observe(b,{rawText:"sensitive"}),"invalid_input");
 const s=f.observe(b);assert.deepEqual(f.observe(b),s);
 err(()=>f.observe(b,{usage:{state:"reported",inputTokens:51,outputTokens:10}}),"conflict");
 err(()=>f.observe(b,{receiptId:id(98)}),"conflict");
});
test("same receipt ID cannot settle different attempts",()=>{
 const f=fixture(),s=f.observe(f.start());const next=f.begin(f.reserve(B,id(20),id(21)));
 err(()=>f.observe(next),"conflict");assert.equal(f.report().settledMicrounits,s.settledMicrounits);
});
test("observations require current creator and mode authority",()=>{
 const f=fixture(),a=f.start();err(()=>f.ledger.observe(obs(a),f.ctx(V)),"denied");
 err(()=>f.ledger.observe(obs(a),{...f.ctx(),authorityCeiling:0}),"denied");
});
test("overrun posts actual charge, flags sticky block and exposes debt",()=>{
 const f=fixture(120),s=f.observe(f.start(),{usage:{state:"reported",inputTokens:180,outputTokens:30}});
 assert.equal(s.settledMicrounits,"210");assert.equal(s.overrun,true);
 assert.deepEqual([f.report().availableMicrounits,f.report().overageMicrounits,f.report().blocked],["0","90",true]);
 err(()=>f.reserve(B,id(20),id(21)),"budget_exceeded");
});
test("token-bound violation freezes even when zero-price model has no monetary overage",()=>{
 const f=fixture(0),r=f.ledger.reserve(command(),registry(0),f.ctx()),a=f.begin(r);
 const s=f.observe(a,{usage:{state:"reported",inputTokens:101,outputTokens:0}});
 assert.equal(s.settledMicrounits,"0");assert.equal(s.overrun,true);assert.equal(f.report().blocked,true);
});
test("ambiguous overrun conservatively increases hold without truncation",()=>{
 const f=fixture(120),s=f.observe(f.start(),{disposition:"ambiguous",outcome:"failure",failure:"timeout",usage:{state:"reported",inputTokens:500,outputTokens:0}});
 assert.equal(s.heldMicrounits,"500");assert.equal(f.report().overageMicrounits,"380");assert.equal(f.report().blocked,true);
});
test("independent owner reconciliation binds revision, evidence and receipt",()=>{
 const f=fixture(),s=f.observe(f.start(),{outcome:"failure",failure:"rate_limited",usage:{state:"unknown"}});
 err(()=>f.ledger.reconcile(ref(s),res(s),f.ctx()),"denied");
 err(()=>f.ledger.reconcile(ref(s),res(s),f.ctx(V,"admin")),"denied");
 err(()=>f.ledger.reconcile({...ref(s),revision:1},res(s),f.ctx(V)),"conflict");
 const done=f.ledger.reconcile(ref(s),res(s),f.ctx(V));assert.equal(done.status,"settled");assert.equal(done.reconciledBy,V);assert.equal(done.settledMicrounits,"50");
 assert.deepEqual(f.ledger.reconcile(ref(s),res(s),f.ctx(V)),done);
 err(()=>f.ledger.reconcile({...ref(s),revision:1},res(s),f.ctx(V)),"conflict");
});
test("confirmed no charge can release unknown but cannot contradict reported positive usage",()=>{
 const f=fixture(),s=f.observe(f.start(),{outcome:"failure",failure:"rate_limited",usage:{state:"unknown"}});
 const zero=f.ledger.reconcile(ref(s),res(s,{resolution:"confirmed_no_charge",usage:{state:"unknown"}}),f.ctx(V));
 assert.equal(zero.status,"released");assert.equal(f.report().heldMicrounits,"0");
 const g=fixture(),a=g.observe(g.start(),{outcome:"failure",failure:"timeout",disposition:"ambiguous"});
 err(()=>g.ledger.reconcile(ref(a),res(a,{resolution:"confirmed_no_charge",usage:{state:"unknown"}}),g.ctx(V)),"conflict");
});
test("successful or ambiguous attempts cannot fallback even after reconciliation",()=>{
 const f=fixture();f.observe(f.start());err(()=>f.reserve(B),"conflict");
 const g=fixture(),a=g.observe(g.start(),{disposition:"ambiguous",outcome:"failure",failure:"timeout",usage:{state:"unknown"}});
 g.ledger.reconcile(ref(a),res(a),g.ctx(V));err(()=>g.reserve(B),"conflict");
});
test("eligible fallback derives prior actual charge and fresh rate, never user history",()=>{
 const f=fixture(),s=f.observe(f.start(),{outcome:"failure",failure:"rate_limited"});
 assert.equal(s.settledMicrounits,"60");
 const b=f.ledger.reserve(command(B),registry(2000000,"registry-v2",price(2000000,2000000,"price-v2")),f.ctx());
 assert.equal(b.binding.modelId,"second");assert.equal(b.price.priceVersion,"price-v2");assert.equal(b.reservedMicrounits,"240");
 assert.equal(f.report().heldMicrounits,"240");assert.equal(f.report().settledMicrounits,"60");assert.equal(f.ledger.inspect(A,f.ctx()).price.priceVersion,"price-v1");
});
test("retry cumulative request ceiling and workspace ceiling include previous charge",()=>{
 const f=fixture(1000,routing({maxTotalCostMicrounits:150}));f.observe(f.start(),{outcome:"failure",failure:"rate_limited"});
 err(()=>f.reserve(B),"budget_exceeded");
 const g=fixture(150);g.observe(g.start(),{outcome:"failure",failure:"rate_limited"});err(()=>g.reserve(B),"budget_exceeded");
});
test("fallback count and no-repeat provider model enforced",()=>{
 const f=fixture(10000,routing({maxFallbacks:1}));f.observe(f.start(),{outcome:"failure",failure:"unavailable"});
 const b=f.begin(f.reserve(B));assert.equal(b.binding.modelId,"second");f.observe(b,{receiptId:id(55),outcome:"failure",failure:"unavailable"});
 err(()=>f.reserve(C),"denied");
});
test("expired before dispatch releases; started expiry retains and reconciles",()=>{
 const f=fixture(),a=f.reserve(),b=f.begin(f.reserve(B,id(20),id(21)));f.advance(RESERVATION_TTL_MS);
 err(()=>f.begin(a),"expired");assert.equal(f.ledger.maintain(f.ctx()),2);
 assert.equal(f.ledger.inspect(A,f.ctx()).status,"released");assert.equal(f.ledger.inspect(B,f.ctx()).status,"reconciliation_required");
 assert.equal(f.report().heldMicrounits,b.reservedMicrounits);
});
test("explicit pre-dispatch release cannot be used after begin",()=>{
 const f=fixture(),a=f.reserve();assert.equal(f.ledger.releaseBeforeDispatch(ref(a),f.ctx()).status,"released");
 const b=f.begin(f.reserve(B,id(20),id(21)));err(()=>f.ledger.releaseBeforeDispatch(ref(b),f.ctx()),"conflict");
});
test("period boundary rejects new work but allows later reconciliation",()=>{
 const f=fixture(10000,routing(),{...config(),endsAt:add(base,1000)}),a=f.start();
 assert.equal(a.expiresAt,add(base,1000));f.advance(1000);assert.equal(f.ledger.maintain(f.ctx()),1);
 err(()=>f.reserve(B,id(20),id(21)),"expired");
 const pending=f.ledger.inspect(A,f.ctx());assert.equal(f.ledger.reconcile(ref(pending),res(pending),f.ctx(V)).status,"settled");
});
test("ledger capacity retains terminal idempotency records",()=>{
 const f=fixture(1000000);
 for(let i=0;i<MAX_ATTEMPT_RECORDS;i++){const a=f.reserve(id(1000+i),id(2000+i),id(3000+i));f.ledger.releaseBeforeDispatch(ref(a),f.ctx());}
 err(()=>f.reserve(),"capacity");assert.equal(f.report().attemptCount,MAX_ATTEMPT_RECORDS);
 assert.equal(f.reserve(id(1000),id(2000),id(3000)).status,"released");
});
test("report and event history are workspace scoped, immutable, exact and ordered",()=>{
 const f=fixture(),s=f.observe(f.start());
 const e=f.ledger.events(f.ctx());assert.ok(Object.isFrozen(e)&&e.every(Object.isFrozen));assert.deepEqual(e.map(x=>x.status),["reserved","inflight","settled"]);assert.equal(e[2].settledMicrounits,s.settledMicrounits);
 err(()=>f.ledger.events(f.ctx(U,"owner",X)),"denied");err(()=>f.ledger.report(f.ctx(U,"viewer")),"denied");
});
test("clock regression and independent process lack of shared ledger explicit",()=>{
 const f=fixture();f.reserve();f.advance(1000);f.report();f.advance(-1);err(()=>f.report(),"clock_regression");
 const g=fixture();assert.equal(g.report().attemptCount,0);
});
test("gateway offline fixture usage bridge preserves metadata only",async()=>{
 const f=fixture(),a=f.start();const gateway=createAiGateway([{providerId:"fake",execution:"offline_fixture",invoke:async req=>({disposition:"confirmed_no_inflight",
  result:{outcome:"success",runId:req.runId,attemptId:req.attemptId,text:"fixture text only",usage:{state:"reported",inputTokens:5,outputTokens:2}}})}]);
 const result=await gateway.execute({expectedWorkspaceId:W,registry:f.reg,policy:routing(),routeRequest:request(),request:{version:1,workspaceId:W,requestId:R,modelRequest:{
  version:1,runId:RUN,attemptId:A,providerId:"fake",modelId:"first",input:"fixture",maxOutputTokens:20,deadlineAt:new Date(Date.now()+10000).toISOString(),responseKind:"text"}}});
 const receipt=observationFromGateway(a.binding,REC,result);assert.equal("text" in receipt,false);
 assert.equal(f.ledger.observe(receipt,f.ctx()).settledMicrounits,"7");
 err(()=>observationFromGateway({...a.binding,attemptId:B},REC,result),"denied");
});
test("large actual overrun is recorded exactly, not rejected because it exceeds safe integer range",()=>{
 const max=Number.MAX_SAFE_INTEGER,f=fixture(max,routing({maxTotalCostMicrounits:max}));
 const a=f.ledger.reserve(command(A,R,RUN,{inputTokenUpperBound:1,maxOutputTokens:1}),registry(max),f.ctx());
 const s=f.observe(f.begin(a),{usage:{state:"reported",inputTokens:100000000,outputTokens:100000000}});
 assert.equal(s.settledMicrounits,(BigInt(max)*200n).toString());assert.equal(f.report().overageMicrounits,(BigInt(max)*199n).toString());
});
test("sticky overrun blocks beginning a previously reserved attempt but allows safe release",()=>{
 const f=fixture(),a=f.start(),b=f.reserve(B,id(20),id(21));
 f.observe(a,{usage:{state:"reported",inputTokens:101,outputTokens:1}});
 err(()=>f.begin(b),"budget_exceeded");assert.equal(f.ledger.releaseBeforeDispatch(ref(b),f.ctx()).status,"released");
});
test("owner maintenance cannot be invoked by admin or wrong workspace",()=>{
 const f=fixture();f.reserve();f.advance(RESERVATION_TTL_MS);
 err(()=>f.ledger.maintain(f.ctx(U,"admin")),"denied");err(()=>f.ledger.maintain(f.ctx(U,"owner",X)),"denied");
 assert.equal(f.ledger.maintain(f.ctx()),1);
});
