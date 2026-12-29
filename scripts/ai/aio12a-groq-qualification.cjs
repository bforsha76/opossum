"use strict";
// Launch with an explicit environment allowlist. No inherited API keys, proxy overrides,
// Node loader options or TLS overrides; no database configuration is read.
const fs=require("node:fs"),cp=require("node:child_process");
try{
 if(process.argv.length!==3||process.argv[2]!=="--approved-synthetic-groq-qualification")throw Error("approval required");
 const input=fs.readFileSync(0,"utf8").trim();
 if(input.length>512||!/^[A-Za-z0-9+/]+={0,2}$/.test(input))throw Error("invalid input");
 const env={};for(const [k,v] of Object.entries(process.env))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|PROGRAMDATA|SYSTEMDRIVE|NUMBER_OF_PROCESSORS|OS|HOMEDRIVE|HOMEPATH)$/i.test(k))env[k]=v;
 const child=cp.spawnSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/ai/aio12a-groq-qualification.ts","--approved-synthetic-groq-qualification"],{env:{...env,NODE_ENV:"test",CI:"1"},input,encoding:"utf8",timeout:35000,maxBuffer:65536,windowsHide:true});
 // Allowlisted report only. Never echo arbitrary stdout, stderr, key, or provider content.
 const lines=(child.stdout??"").split(/\r?\n/).filter(s=>s.startsWith("AIO12A_GROQ_RESULT "));
 if(lines.length!==1)throw Error("result not available");
 const r=JSON.parse(lines[0].slice(19));
 const codes=["ok","approval_or_key_invalid","route_denied","ordinary_gateway_boundary_failed","deadline_exceeded","timeout","invalid_input","denied","unavailable","rate_limited","budget_exceeded","invalid_output","conflict","internal","synthetic_answer_mismatch"];
 const integer=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
 const u=r.usage;
 if(r.version!==1||r.provider!=="groq"||r.model!=="openai/gpt-oss-20b"||!["pass","fail"].includes(r.status)||!codes.includes(r.code)||
  !integer(r.attempts,1)||typeof r.gatewayLiveBlocked!=="boolean"||!(r.httpStatus===null||integer(r.httpStatus,599))||
  r.estimatedUpperCostMicroUsd!==360||!(r.estimatedReportedTokenCostMicroUsd===null||integer(r.estimatedReportedTokenCostMicroUsd,100000000))||
  !integer(r.elapsedMs,60000)||r.syntheticOnly!==true||r.productionActivation!==false||
  !u||!(u.state==="unknown"||u.state==="reported"&&integer(u.inputTokens,100000000)&&integer(u.outputTokens,100000000)))throw Error("invalid result");
 const safe={version:1,provider:r.provider,model:r.model,status:r.status,code:r.code,attempts:r.attempts,gatewayLiveBlocked:r.gatewayLiveBlocked,httpStatus:r.httpStatus,
  usage:u.state==="unknown"?{state:"unknown"}:{state:"reported",inputTokens:u.inputTokens,outputTokens:u.outputTokens},estimatedUpperCostMicroUsd:r.estimatedUpperCostMicroUsd,
  estimatedReportedTokenCostMicroUsd:r.estimatedReportedTokenCostMicroUsd,elapsedMs:r.elapsedMs,syntheticOnly:true,productionActivation:false};
 console.log("AIO12A_GROQ_RESULT "+JSON.stringify(safe));
 if(child.error||child.status!==0||safe.status!=="pass"||safe.code!=="ok"||safe.attempts!==1||!safe.gatewayLiveBlocked||safe.httpStatus!==200||
   safe.usage.state!=="reported"||safe.usage.inputTokens<1||safe.usage.inputTokens>1024||safe.usage.outputTokens<1||safe.usage.outputTokens>512||
   safe.estimatedReportedTokenCostMicroUsd===null||safe.estimatedReportedTokenCostMicroUsd>360)process.exitCode=1;
 else console.log("AIO12A_GROQ_LIVE_PASS");
}catch{console.log("STOP: qualification launcher failed; no automatic retry. Inspect the report and provider usage dashboard.");process.exitCode=1;}
