import "server-only";
import {AiContextError,parseAiAuthorizedScope} from "../context/contracts";
import type {AiContextAccess,AiContextRequest,AiAuthorizedRecordScope} from "../context/contracts";
import type {AiContextClient} from "../context/postgres";
import type {CommandCenterSelection} from "./contracts";
import {boundedList,record,uuid,lexical,distinct} from "../registry/metadata";

// Mirror the current Knowledge and Projects canonical lifecycle and workspace predicates.
// In addition require the expected CORE module and record type, and use narrow ID-only results.
export const COMMAND_KNOWLEDGE_SCOPE_SQL=`
SELECT k.record_id::text AS record_id
FROM public.knowledge_records k
JOIN public.opossum_records r ON r.workspace_id=k.workspace_id AND r.id=k.record_id
WHERE k.workspace_id=$1::uuid AND k.record_id=ANY($2::uuid[])
 AND r.module_key='knowledge' AND r.record_type='knowledge' AND r.lifecycle_status='active'
ORDER BY k.record_id LIMIT $3::integer`;
export const COMMAND_PROJECT_SCOPE_SQL=`
SELECT p.record_id::text AS record_id
FROM public.projects p
JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
WHERE p.workspace_id=$1::uuid AND p.record_id=ANY($2::uuid[])
 AND r.module_key='projects' AND r.record_type='project' AND r.lifecycle_status='active'
ORDER BY p.record_id LIMIT $3::integer`;

export async function resolveCommandCenterScope(access:AiContextAccess,request:AiContextRequest,client:AiContextClient,selection:CommandCenterSelection):Promise<AiAuthorizedRecordScope>{
 if(access.workspaceId!==request.workspaceId||!["owner","admin"].includes(access.role))throw new AiContextError("denied");
 async function authorize(sql:string,ids:readonly string[]):Promise<string[]>{
  if(!ids.length)return [];
  const rows=(await client.query(sql,[access.workspaceId,[...ids],ids.length+1])).rows;
  const result=boundedList(rows,"scope rows",ids.length).map(row=>uuid(record(row,"scope row",["record_id"]).record_id,"record_id")).sort(lexical);
  distinct(result,id=>id,"scope ids");
  // All-or-nothing: foreign, missing, archived, mismatched, duplicated and unrequested IDs cannot be reflected in a response.
  if(result.length!==ids.length||result.some((id,i)=>id!==ids[i]))throw new AiContextError("denied");
  return result;
 }
 const knowledgeRecordIds=await authorize(COMMAND_KNOWLEDGE_SCOPE_SQL,selection.knowledgeRecordIds);
 const projectRecordIds=await authorize(COMMAND_PROJECT_SCOPE_SQL,selection.projectRecordIds);
 return parseAiAuthorizedScope({version:1,workspaceId:request.workspaceId,knowledgeRecordIds,projectRecordIds},access.workspaceId);
}
