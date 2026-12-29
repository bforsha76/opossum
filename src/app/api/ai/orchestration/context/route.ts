import {hasConfiguredRequestOrigin} from "../../../../../lib/localRequestOrigin";
import {commandCenterPreviewEnabled} from "../../../../../lib/ai/orchestration/commandCenter/gate";
import {handleCommandCenterContext} from "../../../../../lib/ai/orchestration/commandCenter/handler";
export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(request:Request):Promise<Response>{
 return handleCommandCenterContext(request,{
  enabled:()=>commandCenterPreviewEnabled(process.env),
  originAllowed:hasConfiguredRequestOrigin,
  retrieve:async command=>{
   // No database/auth runtime module is loaded while the feature, origin or body is invalid.
   const {retrieveCurrentCommandCenterContext}=await import("../../../../../lib/ai/orchestration/commandCenter/runtime");
   return retrieveCurrentCommandCenterContext(command);
  }
 });
}
