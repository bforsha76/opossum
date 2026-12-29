import assert from "node:assert/strict";
import { test } from "node:test";
import { createAiRegistry } from "../../../src/lib/ai/orchestration/registry/registry";
import { createAiGateway } from "../../../src/lib/ai/orchestration/gateway/gateway";
import type { AiGatewayExecutionInput, AiGatewayOutcome } from "../../../src/lib/ai/orchestration/gateway/gateway";
import { parseAiGatewayRequest, parseAiModelRequest, parseAiAdapterResult } from "../../../src/lib/ai/orchestration/gateway/contracts";
import type { AiProviderAdapter, AiAdapterContext } from "../../../src/lib/ai/orchestration/gateway/contracts";
import { createFakeAiAdapter } from "../../../src/lib/ai/orchestration/providers/fake";
import { createOpenAiAdapter, buildOpenAiRequest, normalizeOpenAiResponse } from "../../../src/lib/ai/orchestration/providers/openai/adapter";
import { createOpenAiSdkAdapter } from "../../../src/lib/ai/orchestration/providers/openai/sdkTransport";
import type { AiModelRequest, AiTokenUsage } from "../../../src/lib/ai/orchestration/contracts/core";
import type { AiRoutingPolicy, AiRouteRequest } from "../../../src/lib/ai/orchestration/routing/route";

const W="12345678-1234-1234-1234-123456789abc", X="22345678-1234-1234-1234-123456789abc", R="32345678-1234-1234-1234-123456789abc";
const RUN="42345678-1234-1234-1234-123456789abc", ATTEMPT="52345678-1234-1234-1234-123456789abc";
const route:AiRouteRequest={version:1,requestId:R,workspaceId:W,task:"advisory_question",mode:"advisor",sensitivity:"public",
  inputTokenUpperBound:100,maxOutputTokens:50,requiredCapabilities:["text"]};
const policy:AiRoutingPolicy={version:1,policyVersion:"fixture-v1",workspaceId:W,enabled:true,allowedTasks:["advisory_question"],
  ranking:"priority_then_cost",currency:"USD",maxTotalCostMicrounits:10000,maxEstimatedLatencyMs:null,maxFallbacks:2,allowCrossProviderFallback:false,
  routes:[{providerId:"fake",modelId:"fixture-model",priority:0,allowedSensitivities:["public"],allowFallback:true}]};
function config(providerId="fake") {
  return createAiRegistry({version:1,registryVersion:"fixture-v1",providers:[{providerId,configuration:"configured",capabilities:["text","structured_output","vision"],modelIds:["fixture-model"]}],
    models:[{descriptor:{providerId,modelId:"fixture-model",availability:"available",capabilities:["text","structured_output","vision"],contextTokenLimit:1000,outputTokenLimit:100,
      price:{state:"verified",priceVersion:"synthetic",currency:"USD",inputMicrounitsPerMillionTokens:1000000,outputMicrounitsPerMillionTokens:1000000}},estimatedLatencyMs:10}]});
}
function req(patch:Partial<AiModelRequest>={}):AiModelRequest{
  return {version:1,runId:RUN,attemptId:ATTEMPT,providerId:"fake",modelId:"fixture-model",input:"Synthetic test only.",maxOutputTokens:50,
    deadlineAt:new Date(Date.now()+5000).toISOString(),responseKind:"text",...patch};
}
function envelope(modelRequest:AiModelRequest=req()){return {version:1,workspaceId:W,requestId:R,modelRequest};}
function args(patch:Partial<AiGatewayExecutionInput>={}):AiGatewayExecutionInput{
  return {registry:config(),routeRequest:route,policy,expectedWorkspaceId:W,request:envelope(),...patch};
}
function openArgs(modelRequest=req({providerId:"openai"})):AiGatewayExecutionInput{
  return args({registry:config("openai"),policy:{...policy,routes:[{...policy.routes[0],providerId:"openai"}]},request:envelope(modelRequest)});
}
function success(request:AiModelRequest,text="Fixture answer.",usage:AiTokenUsage={state:"reported",inputTokens:20,outputTokens:4}){
  return {disposition:"confirmed_no_inflight",result:{outcome:"success",runId:request.runId,attemptId:request.attemptId,text,usage}};
}
function stub(invoke:AiProviderAdapter["invoke"],execution:AiProviderAdapter["execution"]="offline_fixture"):AiProviderAdapter{return {providerId:"fake",execution,invoke};}
function fail(out:AiGatewayOutcome,reason:string,disposition:AiGatewayOutcome["disposition"]="not_dispatched"){
  assert.equal(out.result.outcome,"failure");assert.equal(out.reason,reason);assert.equal(out.disposition,disposition);
}
function openResponse(text="Synthetic API response."){
  return {status:"completed",output:[{type:"reasoning",summary:[]},{type:"message",role:"assistant",status:"completed",content:[{type:"output_text",text,annotations:[]}]}],
    usage:{input_tokens:20,output_tokens:4},unrelated_fixture_field:"not returned"};
}

test("normalized model request and gateway envelope round-trip",()=>{
  const request=req();assert.deepEqual(parseAiModelRequest(request),request);assert.deepEqual(parseAiGatewayRequest(envelope(request)),envelope(request));
});
test("strict request limits reject malformed and injected fields",()=>{
  const r=req();
  for(const p of [{version:2},{runId:"invalid"},{attemptId:"00000000-0000-0000-0000-000000000000"},{input:" "},{input:"x".repeat(64001)},{input:"é".repeat(32001)},{input:"x\u0000y"},{maxOutputTokens:0},{maxOutputTokens:100001},{deadlineAt:"2026-02-30T00:00:00.000Z"},{responseKind:"tool"},{apiKey:"fixture"},{endpoint:"fixture"}]) assert.throws(()=>parseAiModelRequest({...r,...p}));
  assert.throws(()=>parseAiGatewayRequest({...envelope(r),authority:4}));
});
test("gateway registers at most one validated adapter per provider",()=>{
  assert.throws(()=>createAiGateway([createFakeAiAdapter("fake"),createFakeAiAdapter("fake")]));
  assert.throws(()=>createAiGateway([{providerId:"fake",execution:"invalid",invoke:async()=>null} as unknown as AiProviderAdapter]));
});
test("fake adapter completes a single deterministic offline attempt",async()=>{
  const gateway=createAiGateway([createFakeAiAdapter("fake")]);
  const out=await gateway.execute(args());
  assert.equal(out.result.outcome,"success");assert.equal(out.disposition,"confirmed_no_inflight");
  if(out.result.outcome==="success"){assert.equal(out.result.text,"Synthetic offline response.");assert.equal(out.result.usage.state,"estimated");}
  assert.equal(out.route?.decision.outcome,"selected");assert.equal(out.result.runId,RUN);assert.equal(out.result.attemptId,ATTEMPT);
});
test("structured offline response is accepted only with approved capability",async()=>{
  const g=createAiGateway([createFakeAiAdapter("fake")]),r=req({responseKind:"structured"});
  fail(await g.execute(args({request:envelope(r)})),"unsupported_capability");
  const result=await g.execute(args({request:envelope(r),routeRequest:{...route,requiredCapabilities:["structured_output"]}}));
  assert.equal(result.result.outcome,"success");
  if(result.result.outcome==="success") assert.equal(JSON.parse(result.result.text).fixture,true);
});
test("gateway refuses workspace and request correlation mismatches before invoking adapter",async()=>{
  let calls=0;const g=createAiGateway([stub(async r=>{calls++;return success(r);})]);
  fail(await g.execute(args({request:{...envelope(),workspaceId:X}})),"workspace_mismatch");
  fail(await g.execute(args({routeRequest:{...route,workspaceId:X}})),"workspace_mismatch");
  fail(await g.execute(args({request:{...envelope(),requestId:X}})),"request_mismatch");
  fail(await g.execute(args({request:envelope(req({maxOutputTokens:49}))})),"request_mismatch");
  assert.equal(calls,0);
});
test("gateway independently reroutes, rejects selected-model substitution and policy denial",async()=>{
  let calls=0;const g=createAiGateway([stub(async r=>{calls++;return success(r);})]);
  fail(await g.execute(args({request:envelope(req({modelId:"forged"}))})),"request_mismatch");
  fail(await g.execute(args({policy:{...policy,enabled:false}})),"route_denied");
  fail(await g.execute(args({routeRequest:{...route,sensitivity:"restricted"}})),"route_denied");
  fail(await g.execute(args({policy:{...policy,maxTotalCostMicrounits:1}})),"route_unavailable");
  assert.equal(calls,0);
});
test("unsupported modalities and inadequate token upper bounds do not dispatch",async()=>{
  const g=createAiGateway([createFakeAiAdapter("fake")]);
  fail(await g.execute(args({routeRequest:{...route,requiredCapabilities:["vision"]}})),"unsupported_capability");
  fail(await g.execute(args({routeRequest:{...route,inputTokenUpperBound:2}})),"token_bound_mismatch");
});
test("missing adapter and explicitly live adapter are blocked",async()=>{
  fail(await createAiGateway([]).execute(args()),"adapter_missing");
  let calls=0;const g=createAiGateway([stub(async r=>{calls++;return success(r);},"live")]);
  fail(await g.execute(args()),"live_disabled");assert.equal(calls,0);
});
test("cancelled, expired and excessive deadlines do not dispatch",async()=>{
  let calls=0;const g=createAiGateway([stub(async r=>{calls++;return success(r);})]);
  const c=new AbortController();c.abort();
  fail(await g.execute(args({signal:c.signal})),"cancelled");
  fail(await g.execute(args({request:envelope(req({deadlineAt:new Date(Date.now()-1000).toISOString()}))})),"deadline_exceeded");
  fail(await g.execute(args({request:envelope(req({deadlineAt:new Date(Date.now()+180000).toISOString()}))})),"deadline_too_far");
  assert.equal(calls,0);
});
test("active cancellation aborts adapter signal and records ambiguous outcome",async()=>{
  const c=new AbortController();let calls=0,aborted=false;
  const g=createAiGateway([stub(async(_r,ctx)=>{calls++;return new Promise(resolve=>{
    ctx.signal.addEventListener("abort",()=>{aborted=true;resolve(null);},{once:true});
    c.abort();
  });})]);
  const out=await g.execute(args({signal:c.signal}));fail(out,"cancelled","ambiguous");
  assert.equal(calls,1);assert.equal(aborted,true);
});
test("deadline bounds wait even when adapter ignores abort; late rejection is consumed",async()=>{
  let calls=0,ctx:AiAdapterContext|undefined;
  const g=createAiGateway([stub(async(_r,c)=>{calls++;ctx=c;return new Promise((_,reject)=>setTimeout(()=>reject(new Error("late fixture")),220));})]);
  const out=await g.execute(args({request:envelope(req({deadlineAt:new Date(Date.now()+100).toISOString()}))}));
  fail(out,"deadline_exceeded","ambiguous");assert.equal(calls,1);assert.equal(ctx?.signal.aborted,true);
  await new Promise(resolve=>setTimeout(resolve,240));
});
test("adapter throw is sanitized and never automatically retried",async()=>{
  let calls=0;const g=createAiGateway([stub(async()=>{calls++;throw new Error("private fixture details");})]);
  const out=await g.execute(args());fail(out,"adapter_exception","ambiguous");
  assert.equal(calls,1);assert.ok(!JSON.stringify(out).includes("private fixture details"));
});
test("malformed or miscorrelated adapter response fails closed",async()=>{
  const g=createAiGateway([stub(async r=>{const response=success(r);return {...response,result:{...response.result,attemptId:X}};})]);
  fail(await g.execute(args()),"invalid_adapter_result","ambiguous");
  const h=createAiGateway([stub(async()=>({unexpected:"response"}))]);
  fail(await h.execute(args()),"invalid_adapter_result","ambiguous");
});
test("invalid output content retains known usage",async()=>{
  const g=createAiGateway([stub(async r=>success(r,"x".repeat(64001)))]);
  const out=await g.execute(args());fail(out,"adapter_result","confirmed_no_inflight");
  assert.deepEqual(out.result.usage,{state:"reported",inputTokens:20,outputTokens:4});
});
test("structured fixture rejects malformed JSON, array and unsafe keys",async()=>{
  for(const text of ["not-json","[]","{\"__proto__\":{}}"]){
    const g=createAiGateway([stub(async r=>success(r,text))]);
    const out=await g.execute(args({request:envelope(req({responseKind:"structured"})),routeRequest:{...route,requiredCapabilities:["structured_output"]}}));
    fail(out,"adapter_result","confirmed_no_inflight");
  }
});
test("token reports exceeding planned limits invalidate output without discarding usage",async()=>{
  for(const usage of [{state:"reported" as const,inputTokens:101,outputTokens:4},{state:"reported" as const,inputTokens:20,outputTokens:51}]){
    const g=createAiGateway([stub(async r=>success(r,"Fixture",usage))]);
    const out=await g.execute(args());fail(out,"usage_limit_exceeded","confirmed_no_inflight");assert.deepEqual(out.result.usage,usage);
  }
});
test("unknown usage remains unknown",async()=>{
  const g=createAiGateway([stub(async r=>success(r,"Fixture",{state:"unknown"}))]);
  assert.deepEqual((await g.execute(args())).result.usage,{state:"unknown"});
});
test("provider error text and retry flags cannot leak or authorize retry",async()=>{
  let calls=0;const g=createAiGateway([stub(async r=>{calls++;return {disposition:"ambiguous",result:{outcome:"failure",runId:r.runId,attemptId:r.attemptId,
    error:{category:"rate_limited",message:"secret debug fixture",retryable:true},usage:{state:"unknown"}}};})]);
  const out=await g.execute(args());fail(out,"adapter_result","ambiguous");
  if(out.result.outcome==="failure"){assert.equal(out.result.error.retryable,false);assert.equal(out.result.error.category,"rate_limited");}
  assert.equal(calls,1);assert.ok(!JSON.stringify(out).includes("secret debug fixture"));
});
test("generic normalized response rejects ambiguous success",()=>{
  const r=req();assert.throws(()=>parseAiAdapterResult({...success(r),disposition:"ambiguous"},r));
});
test("OpenAI request maps only approved text fields with storage, streaming and background off",()=>{
  const r=req({providerId:"openai"}),body=buildOpenAiRequest(r);
  assert.deepEqual(body,{model:r.modelId,input:r.input,max_output_tokens:r.maxOutputTokens,store:false,stream:false,background:false});
  assert.throws(()=>buildOpenAiRequest(req({providerId:"openai",responseKind:"structured"})));
  assert.throws(()=>buildOpenAiRequest(req()));
});
test("OpenAI fixture transport receives cancellation and zero-retry option, not a live request",async()=>{
  let calls=0;const r=req({providerId:"openai"});
  const adapter=createOpenAiAdapter("offline_fixture",async(body,options)=>{
    calls++;assert.equal(body.model,r.modelId);assert.equal(body.store,false);
    assert.equal(options.maxRetries,0);assert.ok(options.timeoutMs>0);assert.equal(options.signal.aborted,false);
    return openResponse();
  });
  const out=await createAiGateway([adapter]).execute(openArgs(r));
  assert.equal(calls,1);assert.equal(out.result.outcome,"success");
  assert.deepEqual(out.result.usage,{state:"reported",inputTokens:20,outputTokens:4});
  if(out.result.outcome==="success") assert.equal(out.result.text,"Synthetic API response.");
  assert.ok(!JSON.stringify(out).includes("unrelated_fixture_field"));
});
test("OpenAI rejects incomplete, failed, queued and cancelled responses",()=>{
  for(const status of ["incomplete","failed","queued","in_progress","cancelled"]){
    const out=normalizeOpenAiResponse({...openResponse(),status},req({providerId:"openai"}));
    assert.equal(out.result.outcome,"failure");
    assert.equal(out.disposition,["queued","in_progress"].includes(status)?"ambiguous":"confirmed_no_inflight");
    assert.equal(out.result.usage.state,"reported");
  }
});
test("OpenAI rejects refusal, unrequested tool output or empty assistant message",()=>{
  const r=req({providerId:"openai"});
  for(const output of [[{type:"function_call",name:"forbidden"}],[{type:"message",role:"assistant",status:"completed",content:[{type:"refusal",refusal:"no"}]}],
    [{type:"message",role:"assistant",status:"completed",content:[{type:"output_text",text:" "}]}],[{type:"reasoning"}]]){
    assert.equal(normalizeOpenAiResponse({...openResponse(),output},r).result.outcome,"failure");
  }
});
test("OpenAI absent or invalid usage remains unknown",()=>{
  const r=req({providerId:"openai"});
  assert.deepEqual(normalizeOpenAiResponse({...openResponse(),usage:null},r).result.usage,{state:"unknown"});
  assert.deepEqual(normalizeOpenAiResponse({...openResponse(),usage:{input_tokens:-1,output_tokens:1}},r).result.usage,{state:"unknown"});
});
test("OpenAI transport maps status codes without raw diagnostics or retry permission",async()=>{
  for(const [status,category] of [[401,"denied"],[429,"rate_limited"],[400,"invalid_input"],[503,"unavailable"],[408,"timeout"],[409,"conflict"]] as const){
    const adapter=createOpenAiAdapter("offline_fixture",async()=>{throw {status,message:"secret fixture"};});
    const out=await createAiGateway([adapter]).execute(openArgs());
    fail(out,"adapter_result","ambiguous");
    if(out.result.outcome==="failure"){assert.equal(out.result.error.category,category);assert.equal(out.result.error.retryable,false);}
    assert.ok(!JSON.stringify(out).includes("secret fixture"));
  }
});
test("OpenAI live adapter and staged SDK wiring cannot dispatch, including direct invocation",async()=>{
  let calls=0;
  const r=req({providerId:"openai"}),ctx={signal:new AbortController().signal,timeoutMs:1000};
  const live=createOpenAiAdapter("live",async()=>{calls++;return openResponse();});
  fail(await createAiGateway([live]).execute(openArgs(r)),"live_disabled");
  assert.equal(parseAiAdapterResult(await live.invoke(r,ctx),r).result.outcome,"failure");
  const sdk=createOpenAiSdkAdapter({responses:{create:()=>{calls++;throw new Error("SDK must not run");}}} as unknown as Parameters<typeof createOpenAiSdkAdapter>[0]);
  fail(await createAiGateway([sdk]).execute(openArgs(r)),"live_disabled");
  assert.equal(parseAiAdapterResult(await sdk.invoke(r,ctx),r).result.outcome,"failure");
  assert.equal(calls,0);
});
