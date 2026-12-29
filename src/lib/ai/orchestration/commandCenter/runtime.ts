import "server-only";
import {db} from "../../../db";
import {getSessionCookie} from "../../../auth/sessionCookies";
import {validateSession} from "../../../auth/sessionService";
import {selectedWorkspaceId} from "../../../authorization/workspaceSelection";
import {searchIndustryFoundation} from "../../industryFoundation";
import type {CommandCenterRequest} from "./contracts";
import {retrieveCommandCenterContext} from "./service";
import {AiContextError} from "../context/contracts";
import {commandCenterPreviewTarget} from "./previewTarget";

/** Lazy-loaded by the gated route; no connection on module import. Runtime reads use existing pool. */
export function retrieveCurrentCommandCenterContext(command:CommandCenterRequest){
 const target=commandCenterPreviewTarget(process.env);
 if(!target||db.options.connectionString!==process.env.DATABASE_URL)throw new AiContextError("unavailable");
 return retrieveCommandCenterContext(command,{
  pool:db,getSessionCookie,validateSession,
  selectedWorkspace:async(userId,sessionId,client)=>{
   // Defense in depth: each context transaction must be on the approved isolated database.
   const result=await client.query("SELECT current_database() AS db, inet_server_addr()::text AS address, inet_server_port() AS port, current_user AS role");
   const row=result.rows[0];
   if(result.rows.length!==1||row?.db!==target||row.address!=="127.0.0.1/32"&&row.address!=="127.0.0.1"||row.port!==5432||row.role!=="opossum_dev_user")throw new AiContextError("unavailable");
   return selectedWorkspaceId(userId,sessionId,client);
  },
  searchIndustry:(query,limit)=>searchIndustryFoundation(query,{limit})
 });
}
