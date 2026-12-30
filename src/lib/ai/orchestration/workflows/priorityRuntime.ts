import "server-only";
import {Client} from "pg";
import {cookies} from "next/headers";
import {getSessionCookie} from "../../../auth/sessionCookies";
import {hashSessionToken} from "../../../auth/session";
import {WORKSPACE_COOKIE} from "../../../authorization/workspaceSelection";
import {parseExplicitSelection} from "../activation/readiness";
import {AiContextError} from "../context/contracts";
import {runtimeTarget,runtimeIdentitySQL,identityMatches} from "./priorityRuntimeTarget";
import type {PriorityCommand} from "./priorityRuntimeContract";
export async function executePriorityRuntime(command:PriorityCommand){
 const target=runtimeTarget(process.env,"app");
 if(!target)throw new AiContextError("unavailable");
 const token=await getSessionCookie();
 if(typeof token!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(token))throw new AiContextError("unauthenticated");
 const selected=parseExplicitSelection((await cookies()).get(WORKSPACE_COOKIE)?.value??null);
 const c=new Client(target);c.on("error",()=>{});
 try{
  await c.connect();
  if(!identityMatches((await c.query(runtimeIdentitySQL)).rows,target))throw new AiContextError("unavailable");
  const args=[selected.workspaceId,selected.sessionId,hashSessionToken(token),command.probeId];
  const r=command.action==="propose"?await c.query("SELECT ai_priority_brief.propose($1,$2,$3,$4) result",args):
   command.action==="inspect"?await c.query("SELECT ai_priority_brief.inspect($1,$2,$3,$4) result",args):
   await c.query("SELECT ai_priority_brief.decide($1,$2,$3,$4,$5) result",[...args,command.action==="approve"]);
  if(r.rows.length!==1)throw new AiContextError("unavailable");
  return r.rows[0].result;
 }catch(e){
  if(e instanceof AiContextError)throw e;
  if(e&&typeof e==="object"&&"code" in e&&(e.code==="42501"||e.code==="23505"))throw new AiContextError("denied");
  throw new AiContextError("unavailable");
 }finally{await c.end().catch(()=>{});}
}
