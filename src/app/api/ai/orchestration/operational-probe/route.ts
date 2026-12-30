import {hasConfiguredRequestOrigin} from "../../../../../lib/localRequestOrigin";
import {handlePilot} from "../../../../../lib/ai/orchestration/operational/pilotHandler";
import {pilotEnabled,executePilot} from "../../../../../lib/ai/orchestration/operational/pilotRuntime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){
  return handlePilot(request,{enabled:()=>pilotEnabled(process.env),originAllowed:hasConfiguredRequestOrigin,execute:executePilot});
}
