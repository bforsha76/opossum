import {hasConfiguredRequestOrigin} from "../../../../../lib/localRequestOrigin";
import {commandCenterPreviewEnabled} from "../../../../../lib/ai/orchestration/commandCenter/gate";
import {handleRecordOptions} from "../../../../../lib/ai/orchestration/commandCenter/recordOptions";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request):Promise<Response>{
 return handleRecordOptions(request,{
  enabled:()=>commandCenterPreviewEnabled(process.env),originAllowed:hasConfiguredRequestOrigin,
  retrieve:async input=>{
   const {retrieveCurrentRecordOptions}=await import("../../../../../lib/ai/orchestration/commandCenter/recordOptionsRuntime");
   return retrieveCurrentRecordOptions(input);
  }
 });
}
