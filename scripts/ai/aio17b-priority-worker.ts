import {Client} from "pg";
import {runtimeTarget,runtimeIdentitySQL,identityMatches} from "../../src/lib/ai/orchestration/workflows/priorityRuntimeTarget";
import {runPriorityWorker} from "../../src/lib/ai/orchestration/workflows/priorityRuntimeWorker";
async function main(){
 if(process.argv.length!==3||process.argv[2]!=="--approve-isolated-priority-execution")throw Error("explicit_worker_approval_required");
 const target=runtimeTarget(process.env,"worker");
 if(!target)throw Error("isolated_target_required");
 const c=new Client(target);c.on("error",()=>{});
 try{
  await c.connect();
  if(!identityMatches((await c.query(runtimeIdentitySQL)).rows,target))throw Error("worker_identity_denied");
  const result=await runPriorityWorker(async(op,args)=>{
   const q=op==="recover_probe"?"SELECT ai_priority_brief.recover_probe() result":op==="begin_probe"?"SELECT ai_priority_brief.begin_probe() result":op==="dispatch_permit"?"SELECT ai_priority_brief.dispatch_permit($1,$2) result":"SELECT ai_priority_brief.finish_probe($1,$2,$3,$4,$5,$6) result";
   const r=await c.query(q,args);if(r.rows.length!==1)throw Error("worker_projection_denied");return r.rows[0].result;
  },(url,init)=>fetch(url,init));
  console.log("AIO17B_ISOLATED_WORKER_RECEIPT "+JSON.stringify(result));if(!result.verified)process.exitCode=1;
 }finally{await c.end().catch(()=>{});}
}
main().catch(()=>{console.error("STOP: isolated worker unavailable or outcome uncertain. Do not retry blindly.");process.exitCode=1;});
