"use strict";
const fs=require("node:fs"),cp=require("node:child_process"),net=require("node:net"),http=require("node:http"),path=require("node:path");
const PORT=11435,ORIGIN="http://127.0.0.1:"+PORT,MODELS=["qwen2.5-coder:7b","gpt-oss:20b"];
let server,state,client,clientState,stage="preflight",logs="",cloudDisabled=false,serverVersion=null;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const fail=code=>Object.assign(Error(code),{code});
async function deadline(p,ms){let timer;try{return await Promise.race([p,new Promise(r=>{timer=setTimeout(()=>r(-1),ms);})]);}finally{clearTimeout(timer);}}
function env(){
 const e={};for(const [k,v] of Object.entries(process.env))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|PROGRAMDATA|SYSTEMDRIVE|NUMBER_OF_PROCESSORS|OS|HOMEDRIVE|HOMEPATH|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|PROCESSOR_ARCHITECTURE|PROCESSOR_IDENTIFIER)$/i.test(k))e[k]=v;
 return e;
}
function freePort(){return new Promise((resolve,reject)=>{const s=net.createServer();s.once("error",reject);s.listen(PORT,"127.0.0.1",()=>s.close(e=>e?reject(e):resolve()));});}
function observe(p,onData){
 let finish;const s={closed:false,exited:false,spawnError:false,done:new Promise(r=>finish=r)};
 p.stdout.on("data",onData);p.stderr.on("data",onData);
 p.once("exit",(code,signal)=>{s.exited=true;s.code=code;s.signalled=!!signal;});
 p.once("error",()=>{s.exited=true;s.spawnError=true;});
 p.once("close",(code,signal)=>{s.closed=true;s.exited=true;s.code=code;s.signalled=!!signal;finish(0);});
 return s;
}
async function stop(p,s){
 if(!p||!s)return;
 if(!s.closed&&!s.exited&&p.pid){
  if(process.platform==="win32"){const r=cp.spawnSync("taskkill",["/PID",String(p.pid),"/T","/F"],{windowsHide:true,stdio:"ignore",timeout:15000});if(r.error)throw fail("OWNED_PROCESS_STOP_FAILED");}
  else {try{process.kill(-p.pid,"SIGTERM");}catch{}}
 }
 if(!s.closed&&await deadline(s.done,20000)===-1)throw fail("OWNED_PROCESS_CLOSE_TIMEOUT");
}
// Explicit direct agent; no inherited HTTP fetch proxy for the readiness check.
function version(){
 return new Promise((resolve,reject)=>{
  const req=http.get({hostname:"127.0.0.1",port:PORT,path:"/api/version",agent:false,timeout:2000,headers:{Accept:"application/json"}},res=>{
   if(res.statusCode!==200){res.resume();reject(fail("VERSION_HTTP_FAILED"));return;}
   let n=0;const parts=[];
   res.on("data",b=>{n+=b.length;if(n>4096){res.destroy();reject(fail("VERSION_BODY_LIMIT"));}else parts.push(b);});
   res.on("error",reject);res.on("end",()=>{try{resolve(JSON.parse(Buffer.concat(parts).toString("utf8")).version);}catch(e){reject(e);}});
  });
  req.on("timeout",()=>{req.destroy(fail("VERSION_TIMEOUT"));});req.on("error",reject);
 });
}
async function start(executable){
 await freePort();
 const serverEnv={...env(),OLLAMA_HOST:"127.0.0.1:"+PORT,OLLAMA_NO_CLOUD:"1",OLLAMA_KEEP_ALIVE:"0"};
 // Respect an explicit local model-store override without inheriting other Ollama settings.
 if(process.env.OLLAMA_MODELS){
  const p=process.env.OLLAMA_MODELS;
  if(!path.isAbsolute(p)||p.startsWith("\\\\")||!fs.statSync(p).isDirectory())throw fail("MODEL_STORE_NOT_LOCAL");
  serverEnv.OLLAMA_MODELS=p;
 }
 server=cp.spawn(executable,["serve"],{env:serverEnv,stdio:["ignore","pipe","pipe"],windowsHide:true,detached:process.platform!=="win32"});
 state=observe(server,b=>{logs=(logs+b.toString()).slice(-32000);if(/Ollama cloud disabled:\s*true/i.test(logs))cloudDisabled=true;});
 const until=Date.now()+30000;
 while(Date.now()<until&&!state.exited){
  if(cloudDisabled)try{
   const v=await version();
   if(typeof v==="string"&&/^\d{1,3}\.\d{1,3}\.\d{1,3}(?:[-+][A-Za-z0-9.-]{1,30})?$/.test(v)&&!state.exited){serverVersion=v;return;}
  }catch{}
  await pause(250);
 }
 throw fail(cloudDisabled?"OLLAMA_START_FAILED":"CLOUD_DISABLED_NOT_CONFIRMED");
}
function safeReport(raw,model){
 const prefix="AIO12B_OLLAMA_RESULT ",lines=raw.split(/\r?\n/).filter(x=>x.startsWith(prefix));if(lines.length!==1)throw fail("RESULT_MISSING");
 const r=JSON.parse(lines[0].slice(prefix.length)),u=r.usage;
 const codes=["ok","approval_or_model_invalid","metadata_unavailable","local_model_not_verified","route_denied","ordinary_gateway_boundary_failed","deadline_exceeded","timeout","invalid_input","denied","unavailable","rate_limited","budget_exceeded","invalid_output","conflict","internal","synthetic_answer_mismatch","metadata_recheck_failed","model_digest_changed"];
 const integer=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
 if(r.version!==1||r.provider!=="ollama"||r.model!==model||!["pass","fail"].includes(r.status)||!codes.includes(r.code)||!integer(r.attempts,1)||
  !integer(r.metadataRequests,2)||typeof r.gatewayLiveBlocked!=="boolean"||!(r.httpStatus===null||integer(r.httpStatus,599))||
  !(r.modelDigest===null||typeof r.modelDigest==="string"&&/^[a-f0-9]{64}$/.test(r.modelDigest))||typeof r.digestRechecked!=="boolean"||
  !u||!(u.state==="unknown"||u.state==="reported"&&integer(u.inputTokens,100000000)&&integer(u.outputTokens,100000000))||
  !integer(r.elapsedMs,160000)||r.syntheticOnly!==true||r.productionActivation!==false||r.providerTokenPriceMicroUsd!==0)throw fail("RESULT_INVALID");
 return {version:1,provider:r.provider,model:r.model,status:r.status,code:r.code,attempts:r.attempts,metadataRequests:r.metadataRequests,
  gatewayLiveBlocked:r.gatewayLiveBlocked,httpStatus:r.httpStatus,modelDigest:r.modelDigest,digestRechecked:r.digestRechecked,
  usage:u.state==="unknown"?{state:"unknown"}:{state:"reported",inputTokens:u.inputTokens,outputTokens:u.outputTokens},
  elapsedMs:r.elapsedMs,syntheticOnly:true,productionActivation:false,providerTokenPriceMicroUsd:0};
}
async function main(){
 let result,success=false,failure=null;
 try{
  if(process.argv.length!==5||process.argv[2]!=="--approved-local-ollama-qualification"||!MODELS.includes(process.argv[3]))throw fail("APPROVAL_REQUIRED");
  const model=process.argv[3],exe=process.argv[4];
  if(!path.isAbsolute(exe)||!/^ollama(?:\.exe)?$/i.test(path.basename(exe))||!fs.statSync(exe).isFile())throw fail("OLLAMA_EXECUTABLE_INVALID");
  stage="owned loopback daemon preflight";await start(exe);
  console.log("PASS: Owned Ollama daemon on 127.0.0.1:"+PORT+"; cloud disabled confirmed in startup log; server version "+serverVersion+".");
  stage="local synthetic qualification";
  let output="",oversize=false;
  client=cp.spawn(process.execPath,["--conditions=react-server","--import","tsx","scripts/ai/aio12b-ollama-qualification.ts","--approved-local-ollama-qualification",model],
   {env:{...env(),NODE_ENV:"test",CI:"1"},stdio:["ignore","pipe","pipe"],windowsHide:true,detached:process.platform!=="win32"});
  clientState=observe(client,b=>{if(output.length+b.length>65536){oversize=true;return;}output+=b.toString();});
  if(await deadline(clientState.done,150000)===-1)throw fail("QUALIFICATION_TIMEOUT");
  if(oversize)throw fail("RESULT_OVERSIZE");
  result=safeReport(output,model);console.log("AIO12B_OLLAMA_RESULT "+JSON.stringify(result));
  success=!state.exited&&clientState.code===0&&result.status==="pass"&&result.code==="ok"&&result.attempts===1&&result.metadataRequests===2&&result.gatewayLiveBlocked&&
   result.httpStatus===200&&result.modelDigest!==null&&result.digestRechecked&&result.usage.state==="reported"&&result.usage.inputTokens>=1&&result.usage.inputTokens<=1024&&
   result.usage.outputTokens>=1&&result.usage.outputTokens<=512;
  if(!success)throw fail("QUALIFICATION_NOT_PASSED");
 }catch(e){failure=typeof e?.code==="string"&&/^[A-Z0-9_]{3,40}$/.test(e.code)?e.code:"VERIFICATION_FAILED";}
 finally{
  try{await stop(client,clientState);}catch{failure="QUALIFICATION_CLEANUP_FAILED";}
  try{await stop(server,state);if(server){for(let i=0;;i++){try{await freePort();break;}catch{if(i>=39)throw fail("PORT_NOT_RELEASED");await pause(250);}}console.log("PASS: Owned Ollama daemon closed and loopback port released.");}}
  catch{failure="OLLAMA_CLEANUP_FAILED";}
 }
 if(failure||!success){console.log("STOP: "+stage+"; code="+(failure??"VERIFICATION_FAILED"));console.log("Ollama diagnostic categories: "+JSON.stringify({cloud_disabled:cloudDisabled,address_in_use:/address already in use|only one usage|EADDRINUSE/i.test(logs),model_load_error:/failed to load|out of memory|insufficient memory|not enough memory/i.test(logs),spawn_error:state?.spawnError===true,exit_code:Number.isInteger(state?.code)?state.code:null}));process.exitCode=1;}
 else console.log("AIO12B_OLLAMA_LIVE_PASS");
}
main().catch(()=>{console.log("STOP: qualification launcher failed. No automatic retry.");process.exitCode=1;});
