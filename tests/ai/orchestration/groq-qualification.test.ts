import assert from "node:assert/strict";
import {test} from "node:test";
import {runGroqQualification,GROQ_ENDPOINT,GROQ_MODEL,QUALIFICATION_PROMPT,INPUT_BOUND,OUTPUT_BOUND,COST_CEILING_MICRO_USD,MAX_RESPONSE_BYTES} from "../../../src/lib/ai/orchestration/providers/groq/qualification";
import type {QualificationTransport} from "../../../src/lib/ai/orchestration/providers/groq/qualification";
const key="gsk_"+"x".repeat(40);
const response=(patch:Record<string,unknown>={})=>({
 model:GROQ_MODEL,choices:[{index:0,finish_reason:"stop",message:{role:"assistant",content:"4",reasoning:"untrusted fixture reasoning"}}],
 usage:{prompt_tokens:60,completion_tokens:30,total_tokens:90},...patch
});
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
const run=(value:unknown)=>runGroqQualification(key,true,async()=>json(value));
test("explicit approval required with zero egress",async()=>{let calls=0;const r=await runGroqQualification(key,false,async()=>{calls++;return json(response());});assert.equal(r.attempts,0);assert.equal(calls,0);assert.equal(r.status,"fail");});
test("invalid or unsafe credential rejected before routing",async()=>{for(const bad of [undefined,"","sk-other","gsk_short","gsk_"+"x".repeat(30)+"\nextra",{}]){const r=await runGroqQualification(bad,true,async()=>{throw Error("must not be called");});assert.equal(r.code,"approval_or_key_invalid");assert.equal(r.attempts,0);}});
test("one fixed HTTPS request with explicit scope and token ceiling; ordinary gateway remains blocked",async()=>{
 let count=0;const t:QualificationTransport=async(url,init)=>{
  count++;assert.equal(url,GROQ_ENDPOINT);assert.equal(init.method,"POST");assert.equal(init.redirect,"error");assert.equal(init.credentials,"omit");
  assert.deepEqual(init.headers,{"Authorization":"Bearer "+key,"Content-Type":"application/json","Accept":"application/json"});
  assert.deepEqual(JSON.parse(String(init.body)),{model:GROQ_MODEL,messages:[{role:"user",content:QUALIFICATION_PROMPT}],max_completion_tokens:OUTPUT_BOUND,reasoning_effort:"low",stream:false,n:1});
  assert(init.signal&&!init.signal.aborted);return json(response());
 };
 const r=await runGroqQualification(key,true,t);
 assert.equal(count,1);assert.equal(r.attempts,1);assert.equal(r.gatewayLiveBlocked,true);assert.equal(r.status,"pass");
 assert.equal(r.httpStatus,200);assert.deepEqual(r.usage,{state:"reported",inputTokens:60,outputTokens:30});
 assert.equal(r.estimatedUpperCostMicroUsd,360);assert.equal(COST_CEILING_MICRO_USD,360);assert.equal(r.estimatedReportedTokenCostMicroUsd,22);
 assert.equal(r.productionActivation,false);assert.equal(r.syntheticOnly,true);
 assert(!JSON.stringify(r).includes(key));assert(!JSON.stringify(r).includes("fixture reasoning"));
});
test("no tool response is promoted to success",async()=>{for(const p of [{tool_calls:[{}]},{function_call:{}},{refusal:"secret"}]){
 const r=await run(response({choices:[{index:0,finish_reason:"stop",message:{role:"assistant",content:"4",...p}}]}));
 assert.equal(r.status,"fail");assert.equal(r.attempts,1);assert.equal(r.code,"invalid_output");}});
test("wrong model or multiple choices denied",async()=>{for(const p of [{model:"other"},{choices:[]},{choices:[{},{}]}])assert.equal((await run(response(p))).code,"invalid_output");});
test("nonterminal, length, refusal, tool or nonassistant response denied",async()=>{for(const finish_reason of ["length","tool_calls","content_filter",null])assert.equal((await run(response({choices:[{index:0,finish_reason,message:{role:"assistant",content:"4"}}]}))).code,"invalid_output");assert.equal((await run(response({choices:[{index:0,finish_reason:"stop",message:{role:"user",content:"4"}}]}))).code,"invalid_output");});
test("unknown or inconsistent usage never treated as zero",async()=>{for(const usage of [undefined,{prompt_tokens:1,completion_tokens:1,total_tokens:3},{prompt_tokens:-1,completion_tokens:1,total_tokens:0},{prompt_tokens:"1",completion_tokens:1,total_tokens:2}]){const r=await run(response({usage}));assert.equal(r.code,"invalid_output");assert.equal(r.usage.state,"unknown");assert.equal(r.estimatedReportedTokenCostMicroUsd,null);}});
test("reported usage above configured bounds denied and retained",async()=>{for(const [i,o] of [[INPUT_BOUND+1,1],[1,OUTPUT_BOUND+1],[0,1],[1,0]]){const r=await run(response({usage:{prompt_tokens:i,completion_tokens:o,total_tokens:i+o}}));assert.equal(r.code,"invalid_output");assert.deepEqual(r.usage,{state:"reported",inputTokens:i,outputTokens:o});}});
test("answer mismatch is fail and no raw model text is reported",async()=>{const r=await run(response({choices:[{index:0,finish_reason:"stop",message:{role:"assistant",content:"5 secret diagnostic"}}]}));assert.equal(r.code,"synthetic_answer_mismatch");assert(!JSON.stringify(r).includes("secret diagnostic"));});
test("HTTP errors and rate limits sanitized and never retried",async()=>{for(const [status,code] of [[401,"denied"],[403,"denied"],[429,"rate_limited"],[404,"invalid_input"],[503,"unavailable"]] as const){let calls=0;const r=await runGroqQualification(key,true,async()=>{calls++;return json({error:"secret provider details"},status);});assert.equal(r.code,code);assert.equal(r.httpStatus,status);assert.equal(calls,1);assert.equal(r.usage.state,"unknown");assert(!JSON.stringify(r).includes("secret provider details"));}});
test("network failure is sanitized and ambiguous with no retries",async()=>{let calls=0;const r=await runGroqQualification(key,true,async()=>{calls++;throw Error("credential echoed: "+key);});assert.equal(r.code,"unavailable");assert.equal(r.httpStatus,null);assert.equal(calls,1);assert(!JSON.stringify(r).includes(key));});
test("non-JSON, malformed JSON and oversized responses fail closed",async()=>{for(const r of [new Response("4"),new Response("{",{headers:{"Content-Type":"application/json"}}),new Response("x".repeat(MAX_RESPONSE_BYTES+1),{headers:{"Content-Type":"application/json"}}),new Response("{}",{headers:{"Content-Type":"application/json","Content-Length":String(MAX_RESPONSE_BYTES+1)}})])assert.equal((await runGroqQualification(key,true,async()=>r)).code,"invalid_output");});
test("redirect responses are failures and no followup request is made",async()=>{let calls=0;const r=await runGroqQualification(key,true,async(_url,init)=>{calls++;assert.equal(init.redirect,"error");return new Response(null,{status:302,headers:{Location:"https://example.invalid"}});});assert.equal(r.status,"fail");assert.equal(calls,1);});
test("rate-limit result and successful result both use a separate single attempt per explicit execution",async()=>{let calls=0;const transport:QualificationTransport=async()=>{calls++;return json(response(),calls===1?429:200);};assert.equal((await runGroqQualification(key,true,transport)).status,"fail");assert.equal(calls,1);assert.equal((await runGroqQualification(key,true,transport)).status,"pass");assert.equal(calls,2);});
