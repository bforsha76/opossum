"use strict";
// Only the fixed synthetic probe is accepted. No general prompt, arbitrary
// endpoint, provider, hosted fallback, API key, or customer data.
const {call}=require("./aio14h-operational-checks.cjs");
const origin="http://127.0.0.1:11435",model="qwen2.5-coder:7b";
const digest="dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364";
const prompt="Synthetic arithmetic test only: a fictional shop needs 12 panels and has 8 panels. How many additional panels are required? Reply with only the integer.";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
async function metadata(response){
 if(response.status!==200||!response.body||!/^application\/json(?:;|$)/i.test(response.headers.get("content-type")??"")){await response.body?.cancel();throw Error("metadata_denied");}
 const reader=response.body.getReader(),parts=[];let n=0;
 try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.length;if(n>64000){await reader.cancel();throw Error("metadata_limit");}parts.push(Buffer.from(x.value));}}
 finally{reader.releaseLock();}
 const raw=JSON.parse(Buffer.concat(parts).toString("utf8")),matches=Array.isArray(raw.models)?raw.models.filter(x=>x&&x.name===model&&x.model===model):[];
 if(matches.length!==1||matches[0].digest!==digest||!Number.isSafeInteger(matches[0].size)||matches[0].size<1000000||
   matches[0].remote_model!=null||matches[0].remote_host!=null||matches[0].details?.format!=="gguf")throw Error("model_pin_denied");
 return new Response(JSON.stringify(raw),{status:200,headers:{"content-type":"application/json"}});
}
async function runClaimed(c,t,qualify,send){
 if(!t||!uuid.test(t.probeId)||!uuid.test(t.ticket)||t.provider!=="ollama"||t.model!==model||t.syntheticOnly!==true||!Number.isFinite(Date.parse(t.deadlineAt)))throw Error("ticket_invalid");
 let attempted=false,tags=0,ok=false,usage=null;
 try{
  const guarded=async(url,init)=>{
   const remaining=Date.parse(t.deadlineAt)-Date.now()-1000;if(remaining<=0)throw Error("dispatch_deadline");
   const signal=init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(remaining)]):AbortSignal.timeout(remaining);
   if(init.method==="GET"&&url===origin+"/api/tags"&&++tags<=2)return metadata(await send(url,{...init,signal,redirect:"error",credentials:"omit",cache:"no-store"}));
   if(init.method!=="POST"||url!==origin+"/api/chat"||attempted||tags!==1||typeof init.body!=="string")throw Error("dispatch_denied");
   const body=JSON.parse(init.body);
   const expected={model,messages:[{role:"user",content:prompt}],stream:false,keep_alive:0,options:{temperature:0,num_predict:512,num_ctx:2048}};
   if(JSON.stringify(body)!==JSON.stringify(expected))throw Error("payload_denied");
   if(await call(c,"dispatch_permit",[t.probeId,t.ticket])!==true)throw Error("permit_denied");
   attempted=true;
   if(signal.aborted||Date.now()>=Date.parse(t.deadlineAt)-1000)throw Error("dispatch_deadline");
   return send(url,{...init,signal,redirect:"error",credentials:"omit",cache:"no-store"});
  };
  const result=await qualify(model,true,guarded);
  usage=result.usage;
  ok=attempted&&tags===2&&result.status==="pass"&&result.attempts===1&&result.gatewayLiveBlocked===true&&result.digestRechecked===true&&result.modelDigest===digest&&
    usage?.state==="reported"&&Number.isSafeInteger(usage.inputTokens)&&usage.inputTokens>=1&&usage.inputTokens<=1024&&Number.isSafeInteger(usage.outputTokens)&&usage.outputTokens>=1&&usage.outputTokens<=512;
 }catch{/* Unknown outcome is never retried or treated as no-charge evidence. */}
 const final=await call(c,"finish_probe",[t.probeId,t.ticket,ok,ok?usage.inputTokens:null,ok?usage.outputTokens:null]);
 return {state:final?.state,attempted,verified:ok&&final?.state==="settled"};
}
function mockTransport(){
 return async(url,init)=>{
  if(url===origin+"/api/tags"&&init.method==="GET")return Response.json({models:[{name:model,model,digest,size:4000000000,details:{format:"gguf"}}]});
  if(url===origin+"/api/chat"&&init.method==="POST")return Response.json({model,done:true,done_reason:"stop",message:{role:"assistant",content:"4"},prompt_eval_count:12,eval_count:4});
  throw Error("unexpected_transport");
 };
}
module.exports={runClaimed,mockTransport,origin,model,digest};
