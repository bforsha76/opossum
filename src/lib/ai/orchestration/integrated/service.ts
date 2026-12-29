import "server-only";
import {hashSessionToken} from "../../../auth/session";
import {IntegratedError,id,verifyProjection,verifyMeter} from "./contracts";
import type {Command} from "./contracts";
import {scalar,withIntegratedClient} from "./database";
import type {Connect} from "./database";
import type {Env} from "./target";

export function sessionBinding(token:unknown,selection:unknown):Readonly<{workspaceId:string;sessionId:string;digest:string}>{
 if(typeof token!=="string"||! /^[A-Za-z0-9_-]{43}$/.test(token))throw new IntegratedError("unauthenticated");
 if(typeof selection!=="string"||selection.length!==73)throw new IntegratedError("denied");
 const [sessionId,workspaceId,extra]=selection.split(".");
 if(extra!==undefined||!id(sessionId)||!id(workspaceId))throw new IntegratedError("denied");
 return Object.freeze({workspaceId,sessionId,digest:hashSessionToken(token)});
}
/** The selected workspace cookie supplies a preference only. The 090 SQL
 * wrappers authenticate the hash + session + current membership atomically. */
export async function executeCommand(env:Env,command:Command,token:unknown,selection:unknown,connect?:Connect){
 const b=sessionBinding(token,selection),auth=[b.workspaceId,b.sessionId,b.digest];
 return withIntegratedClient(env,"application",async(c,t)=>{
  let v:unknown;
  switch(command.action){
   case "meter":return verifyMeter(await scalar(c,"SELECT ai_runtime.app_meter_report($1,$2,$3,$4) result",[...auth,t.period]));
   case "propose":v=await scalar(c,"SELECT ai_runtime.app_propose($1,$2,$3,$4,$5,$6) result",[...auth,command.executionId,t.period,command.fixture]);break;
   case "decide":v=await scalar(c,"SELECT ai_runtime.app_decide($1,$2,$3,$4,$5) result",[...auth,command.executionId,command.decision]);break;
   case "status":v=await scalar(c,"SELECT ai_runtime.app_execution_status($1,$2,$3,$4) result",[...auth,command.executionId]);break;
   case "revoke":v=await scalar(c,"SELECT ai_runtime.app_revoke_execution($1,$2,$3,$4) result",[...auth,command.executionId]);break;
   case "reconcile":v=await scalar(c,"SELECT ai_runtime.app_reconcile_execution($1,$2,$3,$4,$5) result",[...auth,command.executionId,command.resolution]);break;
  }
  return verifyProjection(v,command.executionId);
 },connect);
}
