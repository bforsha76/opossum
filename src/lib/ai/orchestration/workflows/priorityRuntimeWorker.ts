// One-shot worker protocol, with injected transport/SQL for offline regression.
// Caller must have verified actual restricted worker login identity.
import {localPriorityPrompt,parsePriorityModelOutput,QUALIFIED_LOCAL_MODEL} from "./priorityBrief";
import {parseRuntimeClaim,parseRuntimeProjection,PRIORITY_DIGEST} from "./priorityRuntimeContract";
type Call=(operation:"recover_probe"|"begin_probe"|"dispatch_permit"|"finish_probe",args:unknown[])=>Promise<unknown>;
type Send=(url:string,init:RequestInit)=>Promise<Response>;
const origin="http://127.0.0.1:11434";
function requireOk(v:unknown):asserts v{if(!v)throw Error("worker_contract_denied");}
async function bounded(r:Response,limit:number){
 const len=r.headers.get("content-length");
 if(r.status!==200||!r.body||!/^application\/json(?:;|$)/i.test(r.headers.get("content-type")??"")||
   len!==null&&(!/^\d+$/.test(len)||Number(len)>limit)){await r.body?.cancel().catch(()=>{});throw Error("response_denied");}
 const rd=r.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{for(;;){const x=await rd.read();if(x.done)break;size+=x.value.length;requireOk(size<=limit);parts.push(x.value);}
  const out=new Uint8Array(size);let at=0;for(const p of parts){out.set(p,at);at+=p.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(out));
 }finally{void rd.cancel().catch(()=>{});rd.releaseLock();}
}
async function pin(send:Send){
 const v=await bounded(await send(origin+"/api/tags",{method:"GET",redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(5000)}),128000);
 const m=Array.isArray(v?.models)&&v.models.length<=200?v.models.filter((x:Record<string,unknown>)=>x?.name===QUALIFIED_LOCAL_MODEL&&x?.model===QUALIFIED_LOCAL_MODEL):[];
 requireOk(m.length===1&&m[0].digest===PRIORITY_DIGEST&&m[0].details?.format==="gguf"&&m[0].remote_model==null&&m[0].remote_host==null);
}
export async function runPriorityWorker(call:Call,send:Send){
 const recovered=await call("recover_probe",[]);
 if(recovered===true)return {state:"reconciliation_required",attempted:false,verified:false};
 requireOk(recovered===false);
 const raw=await call("begin_probe",[]);
 if(raw===null)return {state:"idle",attempted:false,verified:true};
 const t=parseRuntimeClaim(raw);
 requireOk(t); // malformed claim: no transport or unsafe finish; reconcile later
 let attempted=false,ok=false,input:number|null=null,output:number|null=null,result:string|null=null;
 try{
  const prompt=localPriorityPrompt(t.evidence);requireOk(prompt.length<=8192);
  await pin(send);
  requireOk(await call("dispatch_permit",[t.probeId,t.ticket])===true);
  const ms=Date.parse(t.deadlineAt)-Date.now()-8000;requireOk(ms>1000);
  attempted=true;
  const v=await bounded(await send(origin+"/api/chat",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},
   body:JSON.stringify({model:QUALIFIED_LOCAL_MODEL,messages:[{role:"user",content:prompt}],stream:false,format:"json",keep_alive:0,options:{temperature:0,num_predict:512,num_ctx:2048}}),
   redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(ms)}),64000);
  requireOk(v?.model===QUALIFIED_LOCAL_MODEL&&v.done===true&&v.done_reason==="stop"&&v.message?.role==="assistant"&&typeof v.message.content==="string"&&v.message.tool_calls==null&&v.message.function_call==null&&v.message.images==null);
  requireOk(Number.isSafeInteger(v.prompt_eval_count)&&v.prompt_eval_count>=1&&v.prompt_eval_count<=1024&&Number.isSafeInteger(v.eval_count)&&v.eval_count>=1&&v.eval_count<=512);
  const ranked=parsePriorityModelOutput(JSON.parse(v.message.content),t.evidence);requireOk(ranked);
  await pin(send);requireOk(Date.now()<Date.parse(t.deadlineAt));
  input=v.prompt_eval_count;output=v.eval_count;result=JSON.stringify({recommendations:ranked});ok=true;
 }catch{/* ambiguous or invalid: no retry, no result or usage assertions */}
 const final=parseRuntimeProjection(await call("finish_probe",[t.probeId,t.ticket,ok,input,output,result]),{action:"inspect",probeId:t.probeId});
 requireOk(final&&final.fingerprint===t.fingerprint&&(final.state==="settled"&&ok||final.state==="reconciliation_required"));
 return {state:final.state,attempted,verified:ok&&final.state==="settled"};
}
