import {integratedTarget} from "../../../../../lib/ai/orchestration/integrated/target";
import {handleIntegrated} from "../../../../../lib/ai/orchestration/integrated/handler";
export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(request:Request):Promise<Response>{
 return handleIntegrated(request,{
  enabled:()=>integratedTarget(process.env,"application")!==null,
  execute:async command=>{
   const {cookies}=await import("next/headers");
   const {getSessionCookie}=await import("../../../../../lib/auth/sessionCookies");
   const {executeCommand}=await import("../../../../../lib/ai/orchestration/integrated/service");
   // Same cookie name and format as workspaceSelection.ts, but no fallback
   // and no import of its owner-pool dependency. SQL rechecks membership.
   return executeCommand(process.env,command,await getSessionCookie(),(await cookies()).get("opossum_active_workspace")?.value??null);
  }
 });
}
