import "server-only";
import type {Env} from "./target";
import type {Connect} from "./database";
import {scalar,withIntegratedClient} from "./database";
import {unavailable,verifyProjection,verifyTicket} from "./contracts";

export type WorkerMode="once"|"interrupt_after_begin"|"recover_only";
/** No provider adapter, prompt, network tool, or arbitrary action. One bounded
 * worker tick; the durable SQL lease and receipt are the authority. */
export async function workerTick(env:Env,mode:WorkerMode,connect?:Connect){
 if(!["once","interrupt_after_begin","recover_only"].includes(mode))return unavailable();
 return withIntegratedClient(env,"worker",async c=>{
  const n=await scalar(c,"SELECT ai_runtime.worker_integrated_recover() result");
  if(typeof n!=="number"||!Number.isSafeInteger(n)||n<0)return unavailable();
  if(mode==="recover_only")return {status:"recovered",processed:0,liveProviderCalls:0} as const;
  const t=verifyTicket(await scalar(c,"SELECT ai_runtime.worker_integrated_claim() result"));
  if(!t)return {status:"idle",processed:0,liveProviderCalls:0} as const;
  const args=[t.executionId,t.leaseId,t.fence];
  const started=verifyProjection(await scalar(c,"SELECT ai_runtime.worker_integrated_begin($1,$2,$3) result",args),t.executionId);
  if(started.jobStatus!=="running"||started.meterStatus!=="inflight")return unavailable();
  if(mode==="interrupt_after_begin")return {status:"interrupted",processed:0,liveProviderCalls:0} as const;
  const finished=verifyProjection(await scalar(c,"SELECT ai_runtime.worker_integrated_finish($1,$2,$3) result",args),t.executionId);
  if(!((finished.jobStatus==="completed"&&finished.meterStatus==="settled")||
   (finished.jobStatus==="reconciliation_required"&&finished.meterStatus==="reconciliation_required")))return unavailable();
  return {status:finished.jobStatus,processed:1,liveProviderCalls:0} as const;
 },connect);
}
