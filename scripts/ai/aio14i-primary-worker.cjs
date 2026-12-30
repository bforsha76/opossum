"use strict";
const {Client}=require("pg"),{call}=require("./aio14h-operational-checks.cjs"),{runClaimed}=require("./aio14h-operational-worker.cjs");
async function main(){
 if(process.argv.length!==3||process.argv[2]!=="--approve-local-synthetic-probe"||process.env.OPOSSUM_AI_PRIMARY_PILOT!=="1"||
  !/^[a-f0-9]{64}$/.test(process.env.OPOSSUM_AI_PILOT_WORKER_SECRET??"")||process.env.OPOSSUM_AI_PILOT_APP_SECRET)throw Error("explicit_worker_approval_required");
 const {runOllamaQualification}=require("../../src/lib/ai/orchestration/providers/ollama/qualification.ts");
 const c=new Client({host:"127.0.0.1",port:5432,database:"opossum_dev",user:"opossum_ai_pilot_worker",password:process.env.OPOSSUM_AI_PILOT_WORKER_SECRET,ssl:false,connectionTimeoutMillis:3000,statement_timeout:8000,query_timeout:10000,lock_timeout:3000});
 try{
  await c.connect();
  const r=(await c.query("SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port FROM pg_roles WHERE rolname=current_user")).rows;
  if(r.length!==1||r[0].db!=="opossum_dev"||r[0].role!=="opossum_ai_pilot_worker"||r[0].login!==r[0].role||r[0].host!=="127.0.0.1"||r[0].port!==5432)throw Error("worker_identity_denied");
  if(await call(c,"recover_probe")===true){console.log("RECONCILIATION_REQUIRED: prior attempt recovered; no retry.");process.exitCode=1;return;}
  const ticket=await call(c,"begin_probe");
  if(ticket===null){console.log("IDLE: no currently authorized proposal; no provider call.");return;}
  const result=await runClaimed(c,ticket,runOllamaQualification,(url,init)=>fetch(url,init));
  console.log("AIO14I_PRIMARY_WORKER_RECEIPT "+JSON.stringify(result));
  if(!result.verified)process.exitCode=1;
 }finally{await c.end().catch(()=>{});}
}
main().catch(()=>{console.log("STOP: worker unavailable or outcome uncertain. Do not retry blindly.");process.exitCode=1;});
