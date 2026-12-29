import {hasConfiguredRequestOrigin} from "../../../../../lib/localRequestOrigin";
import {activationReadinessTarget} from "../../../../../lib/ai/orchestration/activation/target";
import {handleActivationReadiness} from "../../../../../lib/ai/orchestration/activation/handler";
export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(request:Request):Promise<Response>{
 return handleActivationReadiness(request,{
  enabled:()=>activationReadinessTarget(process.env)!==null,
  originAllowed:hasConfiguredRequestOrigin,
  check:async()=>{
   const {inspectCurrentActivationReadiness}=await import("../../../../../lib/ai/orchestration/activation/runtime");
   return inspectCurrentActivationReadiness();
  }
 });
}
