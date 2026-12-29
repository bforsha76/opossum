"use strict";
const fs=require("node:fs"),cp=require("node:child_process"),net=require("node:net"),http=require("node:http"),path=require("node:path");
const PORT=11435,ORIGIN="http://127.0.0.1:"+PORT,MODELS=["qwen2.5-coder:7b"];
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

async function startOwned(exe){
 if(typeof exe!=="string"||!path.isAbsolute(exe)||!/^ollama(?:\.exe)?$/i.test(path.basename(exe))||!fs.statSync(exe).isFile())throw fail("OLLAMA_EXECUTABLE_INVALID");
 await start(exe);
 if(!cloudDisabled||state.exited)throw fail("OLLAMA_OWNERSHIP_UNVERIFIED");
 return serverVersion;
}
function ready(){return !!server&&!!state&&!state.exited&&cloudDisabled;}
async function closeOwned(){
 if(!server)return true;
 await stop(server,state);
 for(let i=0;;i++){try{await freePort();break;}catch{if(i>=39)throw fail("PORT_NOT_RELEASED");await pause(250);}}
 return true;
}
module.exports={startOwned,ready,closeOwned};
