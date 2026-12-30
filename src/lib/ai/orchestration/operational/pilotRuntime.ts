import "server-only";
import {Client} from "pg";
import {cookies} from "next/headers";
import {getSessionCookie} from "../../../auth/sessionCookies";
import {hashSessionToken} from "../../../auth/session";
import {WORKSPACE_COOKIE} from "../../../authorization/workspaceSelection";
import {parseExplicitSelection} from "../activation/readiness";
import {AiContextError} from "../context/contracts";
import {operationalReadinessTarget} from "./target";
import type {PilotCommand} from "./pilotContract";
export function pilotEnabled(env:Readonly<Record<string,string|undefined>>){
  return env.OPOSSUM_AI_PRIMARY_PILOT==="1"&&/^[a-f0-9]{64}$/.test(env.OPOSSUM_AI_PILOT_APP_SECRET??"")&&
    !env.OPOSSUM_AI_PILOT_WORKER_SECRET&&operationalReadinessTarget(env);
}
export async function executePilot(command:PilotCommand){
  if(!pilotEnabled(process.env))throw new AiContextError("unavailable");
  const token=await getSessionCookie();
  if(typeof token!=="string"||! /^[A-Za-z0-9_-]{43}$/.test(token))throw new AiContextError("unauthenticated");
  const selected=parseExplicitSelection((await cookies()).get(WORKSPACE_COOKIE)?.value??null);
  const client=new Client({host:"127.0.0.1",port:5432,database:"opossum_dev",user:"opossum_ai_pilot_app",password:process.env.OPOSSUM_AI_PILOT_APP_SECRET,
    ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000,query_timeout:7000,lock_timeout:2000,application_name:"opossum_ai_pilot_app"});
  client.on("error",()=>{});
  try{
    await client.connect();
    const r=(await client.query("SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port,NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit) restricted FROM pg_roles WHERE rolname=current_user")).rows;
    if(r.length!==1||r[0].db!=="opossum_dev"||r[0].role!=="opossum_ai_pilot_app"||r[0].login!==r[0].role||r[0].host!=="127.0.0.1"||r[0].port!==5432||r[0].restricted!==true)throw new AiContextError("unavailable");
    const args=[selected.workspaceId,selected.sessionId,hashSessionToken(token),command.probeId];
    const q=command.action==="propose"?
      await client.query("SELECT ai_operational.propose($1,$2,$3,$4) result",args):
      await client.query("SELECT ai_operational.decide($1,$2,$3,$4,$5) result",[...args,command.action==="approve"]);
    if(q.rows.length!==1)throw new AiContextError("unavailable");
    return q.rows[0].result;
  }catch(e){
    if(e instanceof AiContextError)throw e;
    if(e&&typeof e==="object"&&"code" in e&&(e.code==="42501"||e.code==="23505"))throw new AiContextError("denied");
    throw new AiContextError("unavailable");
  }finally{await client.end().catch(()=>{});}
}
