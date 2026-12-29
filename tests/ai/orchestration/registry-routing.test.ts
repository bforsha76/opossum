import assert from "node:assert/strict";
import { test } from "node:test";
import { createAiRegistry } from "../../../src/lib/ai/orchestration/registry/registry";
import { AiRegistryError } from "../../../src/lib/ai/orchestration/registry/metadata";
import { parseAiRouteRequest, parseAiRoutingPolicy, selectAiModel, selectAiFallback } from "../../../src/lib/ai/orchestration/routing/route";
import type { AiCapability, AiModelDescriptor, AiProviderDescriptor } from "../../../src/lib/ai/orchestration/contracts/core";
import type { AiRegistryModel } from "../../../src/lib/ai/orchestration/registry/registry";
import type { AiRoutePlan, AiRoutingPolicy, AiRouteRequest, AiRouteRule, AiPreviousAttempt, AiFallbackHistory } from "../../../src/lib/ai/orchestration/routing/route";

const W="12345678-1234-1234-1234-123456789abc", X="22345678-1234-1234-1234-123456789abc", R="32345678-1234-1234-1234-123456789abc";
function model(providerId:string,modelId:string,rate:number,capabilities:AiCapability[]=["text","structured_output"],estimatedLatencyMs:number|null=200):AiRegistryModel {
  return {descriptor:{providerId,modelId,availability:"available",capabilities,contextTokenLimit:10000,outputTokenLimit:1000,
    price:{state:"verified",priceVersion:"synthetic-v1",currency:"USD",inputMicrounitsPerMillionTokens:rate,outputMicrounitsPerMillionTokens:rate}},estimatedLatencyMs};
}
function fixture() {
  const providers:AiProviderDescriptor[]=[
    {providerId:"fake-a",configuration:"configured",capabilities:["text","structured_output","vision"],modelIds:["fast","precise"]},
    {providerId:"fake-b",configuration:"configured",capabilities:["text","structured_output","vision"],modelIds:["economy"]}
  ];
  // All prices and latencies are synthetic fixtures; no real model or provider is configured.
  const models:AiRegistryModel[]=[
    model("fake-a","fast",1000000,["text","structured_output"],100),
    model("fake-a","precise",2000000,["text","structured_output","vision"],400),
    model("fake-b","economy",500000,["text","structured_output","vision"],200)
  ];
  return {version:1,registryVersion:"fixture-v1",providers,models};
}
const req:AiRouteRequest={version:1,requestId:R,workspaceId:W,task:"advisory_question",mode:"advisor",sensitivity:"public",inputTokenUpperBound:1000,maxOutputTokens:100,requiredCapabilities:["structured_output"]};
const rule=(providerId:string,modelId:string,priority:number,allowedSensitivities:AiRouteRule["allowedSensitivities"]=["public","workspace_private"],allowFallback=true):AiRouteRule=>({providerId,modelId,priority,allowedSensitivities,allowFallback});
const policy:AiRoutingPolicy={version:1,policyVersion:"policy-v1",workspaceId:W,enabled:true,allowedTasks:["advisory_question","operational_summary","industry_guidance"],ranking:"priority_then_cost",currency:"USD",maxTotalCostMicrounits:10000,maxEstimatedLatencyMs:null,maxFallbacks:2,allowCrossProviderFallback:false,routes:[rule("fake-a","fast",0),rule("fake-a","precise",1),rule("fake-b","economy",2)]};
const attempt:AiPreviousAttempt={providerId:"fake-a",modelId:"fast",failure:"rate_limited",disposition:"confirmed_no_inflight",consumedOrReservedMicrounits:1100};
const history:AiFallbackHistory={version:1,originalRequest:req,policyVersion:policy.policyVersion,currency:"USD",attempts:[attempt]};
const pick=(r:unknown=req,p:unknown=policy,f=fixture(),wid=W)=>selectAiModel(createAiRegistry(f),r,p,wid);
const fallback=(r:unknown=req,p:unknown=policy,h:unknown=history,f=fixture())=>selectAiFallback(createAiRegistry(f),r,p,W,h);
function decision(plan:AiRoutePlan,modelId:string,providerId="fake-a") {
  assert.equal(plan.decision.outcome,"selected");
  assert.equal(plan.selected?.modelId,modelId);
  assert.equal(plan.selected?.providerId,providerId);
}
function blocked(plan:AiRoutePlan,outcome:"denied"|"unavailable",reason:string) {
  assert.equal(plan.decision.outcome,outcome);
  assert.equal(plan.decision.reason,reason);
  assert.equal(plan.selected,null);
}
function exclusion(plan:AiRoutePlan,code:string){assert.ok(plan.exclusions.some(x=>x.code===code),JSON.stringify(plan.exclusions));}
function only(r:AiRouteRule):AiRoutingPolicy{return {...policy,routes:[r]};}
function updateModel(f:ReturnType<typeof fixture>,index:number,patch:Partial<AiModelDescriptor>) {
  f.models[index]={...f.models[index],descriptor:{...f.models[index].descriptor,...patch}};
  return f;
}
test("registry reuses AIO.1 descriptors, resolves composite identities and versions",()=>{
  const registry=createAiRegistry(fixture());
  assert.equal(registry.registryVersion,"fixture-v1");
  assert.equal(registry.getModel("fake-a","fast")?.descriptor.modelId,"fast");
  assert.equal(registry.getModel("fake-b","fast"),undefined);
  assert.equal(registry.getProvider("unknown"),undefined);
});
test("registry snapshot is detached and deeply frozen",()=>{
  const f=fixture(), registry=createAiRegistry(f);
  f.providers[0]={...f.providers[0],configuration:"disabled"};
  f.models[0]={...f.models[0],estimatedLatencyMs:999};
  assert.equal(registry.getProvider("fake-a")?.configuration,"configured");
  assert.equal(registry.getModel("fake-a","fast")?.estimatedLatencyMs,100);
  const m=registry.getModel("fake-a","fast")!;
  assert.ok(Object.isFrozen(registry)&&Object.isFrozen(registry.models)&&Object.isFrozen(m)&&Object.isFrozen(m.descriptor.capabilities)&&Object.isFrozen(m.descriptor.price));
  assert.ok(Object.isFrozen(registry.providers[0].modelIds));
});
test("registry rejects duplicate providers and models",()=>{
  const f=fixture();
  assert.throws(()=>createAiRegistry({...f,providers:[...f.providers,f.providers[0]]}),AiRegistryError);
  assert.throws(()=>createAiRegistry({...f,models:[...f.models,f.models[0]]}),AiRegistryError);
});
test("model IDs may repeat across different providers without collision",()=>{
  const f=fixture();
  f.providers[1]={...f.providers[1],modelIds:["fast"]};
  f.models[2]={...f.models[2],descriptor:{...f.models[2].descriptor,modelId:"fast"}};
  const registry=createAiRegistry(f);
  assert.equal(registry.getModel("fake-a","fast")?.estimatedLatencyMs,100);
  assert.equal(registry.getModel("fake-b","fast")?.estimatedLatencyMs,200);
});
test("registry rejects orphans, dangling references and unsupported provider capability",()=>{
  const f=fixture();
  assert.throws(()=>createAiRegistry({...f,providers:f.providers.slice(1)}),AiRegistryError);
  assert.throws(()=>createAiRegistry({...f,models:f.models.slice(1)}),AiRegistryError);
  assert.throws(()=>createAiRegistry({...f,providers:[{...f.providers[0],capabilities:["text"]},f.providers[1]]}),AiRegistryError);
  assert.throws(()=>createAiRegistry({...f,providers:[{...f.providers[0],modelIds:["precise"]},f.providers[1]]}),AiRegistryError);
});
test("registry rejects credential/config injection and bogus latency",()=>{
  const f=fixture();
  assert.throws(()=>createAiRegistry({...f,apiKey:"not-allowed"}),AiRegistryError);
  assert.throws(()=>createAiRegistry({...f,models:[{...f.models[0],estimatedLatencyMs:-1},...f.models.slice(1)]}),AiRegistryError);
  assert.throws(()=>createAiRegistry({...f,providers:[{...f.providers[0],apiKey:"not-allowed"},f.providers[1]]}));
});
test("router rejects forged registry facade",()=>{
  const registry=createAiRegistry(fixture());
  assert.throws(()=>selectAiModel({...registry},req,policy,W),AiRegistryError);
});
test("metadata rejects unknown fields, sparse arrays, capabilities, bad IDs and spoofed authority",()=>{
  for(const change of [{providerId:"fake-a"},{input:"secret"},{authority:4},{workspaceId:"bad"},{inputTokenUpperBound:0},{maxOutputTokens:Infinity},{requiredCapabilities:["shell"]},{requiredCapabilities:["text","text"]},{requiredCapabilities:Array(1)}])
    assert.throws(()=>parseAiRouteRequest({...req,...change}),AiRegistryError);
  for(const change of [{enabled:"true"},{maxFallbacks:4},{currency:"usd"},{maxTotalCostMicrounits:-1},{routes:[policy.routes[0],policy.routes[0]]},{routes:[{...policy.routes[0],allowedSensitivities:["restricted"]}]}])
    assert.throws(()=>parseAiRoutingPolicy({...policy,...change}),AiRegistryError);
});
test("workspace and policy denial precedes candidate selection",()=>{
  blocked(pick({...req,workspaceId:X}),"denied","workspace_mismatch");
  const wrong=pick(req,{...policy,workspaceId:X,policyVersion:"other-workspace-version",maxTotalCostMicrounits:9876});
  blocked(wrong,"denied","workspace_mismatch");
  assert.equal(wrong.decision.policyVersion,"unverified");
  assert.equal(wrong.remainingBudgetBeforeSelectionMicrounits,0);
  blocked(pick(req,{...policy,enabled:false}),"denied","policy_disabled");
  blocked(pick({...req,task:"operational_summary"},{...policy,allowedTasks:["advisory_question"]}),"denied","task_not_allowed");
});
test("restricted and draft modes cannot route even when otherwise allowed",()=>{
  blocked(pick({...req,sensitivity:"restricted"}),"denied","restricted_data");
  blocked(pick({...req,task:"draft_action_proposal",mode:"draft"},{...policy,allowedTasks:["draft_action_proposal"]}),"denied","draft_mode_disabled");
});
test("data egress requires an explicit model rule for the classification",()=>{
  blocked(pick({...req,sensitivity:"workspace_private"},{...policy,routes:[rule("fake-a","fast",0,["public"])]}),"denied","no_egress_allowlist");
  const result=pick({...req,sensitivity:"workspace_private"},{...policy,routes:[rule("fake-a","fast",0,["public"]),policy.routes[1]]});
  decision(result,"precise");
  exclusion(result,"sensitivity_not_allowed");
});
test("ranking is explicit, cost-aware and independent of insertion order",()=>{
  const a=pick();decision(a,"fast");
  assert.equal(a.selected?.estimatedUpperCostMicrounits,1100);
  assert.equal(a.decision.policyVersion,"policy-v1");
  const b=pick(req,{...policy,ranking:"lowest_cost"});decision(b,"economy","fake-b");
  const f=fixture();f.models.reverse();f.providers.reverse();
  assert.deepEqual(pick(req,{...policy,routes:[...policy.routes].reverse()},f),a);
});
test("ties break by stable provider and model IDs",()=>{
  let f=fixture();
  f=updateModel(f,1,{price:f.models[0].descriptor.price});
  f=updateModel(f,2,{price:f.models[0].descriptor.price});
  const p={...policy,routes:policy.routes.map(r=>({...r,priority:0}))};
  decision(pick(req,p,f),"fast");
});
test("unknown and missing allowlisted targets fail closed; unlisted registry models are never selected",()=>{
  const a=pick(req,only(rule("unknown","fast",0)));
  blocked(a,"unavailable","no_eligible_model");exclusion(a,"provider_missing");
  const b=pick(req,only(rule("fake-a","missing",0)));
  blocked(b,"unavailable","no_eligible_model");exclusion(b,"model_missing");
  assert.equal(b.exclusions.length,1);
  blocked(pick(req,{...policy,routes:[]}),"denied","no_egress_allowlist");
});
test("provider configuration and model availability are required",()=>{
  const f=fixture();f.providers[0]={...f.providers[0],configuration:"disabled"};
  exclusion(pick(req,only(policy.routes[0]),f),"provider_disabled");
  exclusion(pick(req,only(policy.routes[0]),updateModel(fixture(),0,{availability:"unavailable"})),"model_unavailable");
});
test("capabilities and input plus output context are enforced without downgrade",()=>{
  const a=pick({...req,requiredCapabilities:["vision"]});decision(a,"precise");exclusion(a,"capability_mismatch");
  const b=pick({...req,inputTokenUpperBound:9950});blocked(b,"unavailable","no_eligible_model");exclusion(b,"context_limit");
  exclusion(pick({...req,maxOutputTokens:1001}),"output_limit");
});
test("mandatory text capability cannot be omitted from a textual task",()=>{
  const f=fixture();f.models[0]={...f.models[0],descriptor:{...f.models[0].descriptor,capabilities:["structured_output"]}};
  exclusion(pick({...req,requiredCapabilities:[]},only(policy.routes[0]),f),"capability_mismatch");
});
test("unknown price and currency mismatch cannot be treated as free",()=>{
  exclusion(pick(req,only(policy.routes[0]),updateModel(fixture(),0,{price:{state:"unknown"}})),"price_unknown");
  exclusion(pick(req,{...only(policy.routes[0]),currency:"EUR"}),"currency_mismatch");
});
test("token-cost ceiling is inclusive, exact, rounded conservatively and overflows fail closed",()=>{
  decision(pick(req,{...only(policy.routes[0]),maxTotalCostMicrounits:1100}),"fast");
  exclusion(pick(req,{...only(policy.routes[0]),maxTotalCostMicrounits:1099}),"budget_exceeded");
  const f=fixture();
  f.models[0]=model("fake-a","fast",1);
  const round=pick({...req,inputTokenUpperBound:1,maxOutputTokens:1},only(policy.routes[0]),f);
  assert.equal(round.selected?.estimatedUpperCostMicrounits,2);
  const huge=updateModel(fixture(),0,{contextTokenLimit:100000000,outputTokenLimit:50000000,price:{state:"verified",currency:"USD",priceVersion:"fixture",inputMicrounitsPerMillionTokens:Number.MAX_SAFE_INTEGER,outputMicrounitsPerMillionTokens:Number.MAX_SAFE_INTEGER}});
  exclusion(pick({...req,inputTokenUpperBound:50000000,maxOutputTokens:50000000},{...only(policy.routes[0]),maxTotalCostMicrounits:Number.MAX_SAFE_INTEGER},huge),"budget_exceeded");
});
test("latency ceiling excludes unknown or above-ceiling estimates",()=>{
  const f=fixture();f.models[0]={...f.models[0],estimatedLatencyMs:null};
  exclusion(pick(req,{...only(policy.routes[0]),maxEstimatedLatencyMs:100},f),"latency_unknown");
  exclusion(pick(req,{...only(policy.routes[1]),maxEstimatedLatencyMs:100}),"latency_limit");
  decision(pick(req,{...policy,maxEstimatedLatencyMs:100}),"fast");
});
test("initial fallback flag considers permissions, aggregate prospective cost and fallback count",()=>{
  const flag=(p:AiRoutingPolicy)=>{const d=pick(req,p).decision;return d.outcome==="selected"&&d.fallbackEligible;};
  assert.equal(flag(policy),true);
  assert.equal(flag({...policy,maxFallbacks:0}),false);
  assert.equal(flag({...policy,maxTotalCostMicrounits:3299}),false);
  assert.equal(flag({...policy,routes:[policy.routes[0],{...policy.routes[1],allowFallback:false},policy.routes[2]]}),false);
});
test("fallback re-evaluates a fresh registry and excludes already-attempted models",()=>{
  const a=fallback();decision(a,"precise");assert.equal(a.remainingBudgetBeforeSelectionMicrounits,8900);exclusion(a,"already_attempted");exclusion(a,"cross_provider_blocked");
  const f=updateModel(fixture(),1,{availability:"unavailable"});
  const b=fallback(req,policy,history,f);blocked(b,"unavailable","no_eligible_model");exclusion(b,"model_unavailable");
});
test("public cross-provider fallback requires explicit opt-in; private never crosses providers",()=>{
  const f=updateModel(fixture(),1,{availability:"unavailable"});
  decision(fallback(req,{...policy,allowCrossProviderFallback:true},history,f),"economy","fake-b");
  const privateReq={...req,sensitivity:"workspace_private"};
  const denied=fallback(privateReq,{...policy,allowCrossProviderFallback:true},{...history,originalRequest:privateReq},f);
  blocked(denied,"unavailable","no_eligible_model");exclusion(denied,"cross_provider_blocked");
  const p={...policy,allowCrossProviderFallback:true,routes:[policy.routes[0],policy.routes[1],{...policy.routes[2],allowFallback:false}]};
  exclusion(fallback(req,p,history,f),"not_fallback");
});
test("fallback respects budget remaining and maximum attempts",()=>{
  blocked(fallback(req,{...policy,maxFallbacks:0}),"unavailable","fallback_limit");
  blocked(fallback(req,{...policy,maxTotalCostMicrounits:1099}),"unavailable","budget_exhausted");
  const a=fallback(req,{...policy,maxTotalCostMicrounits:3299});
  blocked(a,"unavailable","no_eligible_model");exclusion(a,"budget_exceeded");
  decision(fallback(req,{...policy,maxTotalCostMicrounits:3300}),"precise");
});
test("ambiguous outcome, timeout and non-transient failure do not produce fallback",()=>{
  blocked(fallback(req,policy,{...history,attempts:[{...attempt,disposition:"ambiguous"}]}),"unavailable","reconciliation_required");
  blocked(fallback(req,policy,{...history,attempts:[{...attempt,failure:"timeout"}]}),"unavailable","reconciliation_required");
  blocked(fallback(req,policy,{...history,attempts:[{...attempt,failure:"invalid_output"}]}),"denied","failure_not_fallback_eligible");
});
test("fallback binding rejects changed request metadata, policy version, currency and unapproved history",()=>{
  blocked(fallback({...req,maxOutputTokens:101}),"denied","fallback_binding_mismatch");
  blocked(fallback(req,{...policy,policyVersion:"policy-v2"}),"denied","fallback_binding_mismatch");
  blocked(fallback(req,policy,{...history,currency:"EUR"}),"denied","fallback_binding_mismatch");
  blocked(fallback(req,policy,{...history,attempts:[{...attempt,providerId:"other"}]}),"denied","fallback_history_policy_mismatch");
  assert.throws(()=>fallback(req,policy,{...history,attempts:[attempt,attempt]}),AiRegistryError);
});
test("no repeated model and no third fallback beyond policy ceiling",()=>{
  const h={...history,attempts:[attempt,{...attempt,modelId:"precise",consumedOrReservedMicrounits:2200}]};
  const p={...policy,maxFallbacks:2,allowCrossProviderFallback:true};
  const selected=fallback(req,p,h);decision(selected,"economy","fake-b");
  assert.equal(selected.decision.outcome==="selected"&&selected.decision.fallbackEligible,false);
  const end={...history,attempts:[...h.attempts,{...attempt,providerId:"fake-b",modelId:"economy",consumedOrReservedMicrounits:550}]};
  blocked(fallback(req,p,end),"unavailable","fallback_limit");
});

test("registry normalizes input array subclass without invoking inherited map",()=>{
  class UntrustedArray extends Array<AiCapability> {
    map():never {throw new Error("must not invoke input array methods");}
  }
  const f=fixture();
  f.providers[0]={...f.providers[0],capabilities:new UntrustedArray("text","structured_output","vision")};
  decision(pick(req,policy,f),"fast");
});
