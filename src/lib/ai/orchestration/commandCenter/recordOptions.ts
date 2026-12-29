import "server-only";
import {AiContextError,parseAiContextIdentity} from "../context/contracts";
import {readContextAccess,withContextReadOnly} from "../context/postgres";
import type {CommandCenterDependencies} from "./service";
import {boundedList,record,uuid} from "../registry/metadata";
import {RECORD_OPTIONS_LIMIT,parseRecordOptionsPage,parseRecordOptionsRequest} from "./recordOptionsContract";
import type {RecordOptionsRequest,RecordOptionsPage} from "./recordOptionsContract";

export const KNOWLEDGE_OPTIONS_SQL=`
SELECT k.workspace_id::text AS workspace_id,k.record_id::text AS record_id,left(coalesce(k.title,''),256) AS title,
 char_length(coalesce(k.title,''))>256 AS title_truncated
FROM public.knowledge_records k JOIN public.opossum_records r
 ON r.workspace_id=k.workspace_id AND r.id=k.record_id
WHERE k.workspace_id=$1::uuid AND r.module_key='knowledge' AND r.record_type='knowledge'
 AND r.lifecycle_status='active' AND ($2::uuid IS NULL OR k.record_id>$2::uuid)
ORDER BY k.record_id LIMIT $3::integer`;
export const PROJECT_OPTIONS_SQL=`
SELECT p.workspace_id::text AS workspace_id,p.record_id::text AS record_id,left(coalesce(p.name,''),256) AS title,
 char_length(coalesce(p.name,''))>256 AS title_truncated
FROM public.projects p JOIN public.opossum_records r
 ON r.workspace_id=p.workspace_id AND r.id=p.record_id
WHERE p.workspace_id=$1::uuid AND r.module_key='projects' AND r.record_type='project'
 AND r.lifecycle_status='active' AND ($2::uuid IS NULL OR p.record_id>$2::uuid)
ORDER BY p.record_id LIMIT $3::integer`;
/** Picker metadata only. IDs returned here are not authorization grants for later retrieval. */
export async function retrieveRecordOptions(raw:RecordOptionsRequest,deps:CommandCenterDependencies):Promise<RecordOptionsPage>{
 const req=parseRecordOptionsRequest(raw),token=await deps.getSessionCookie();
 if(!token)throw new AiContextError("unauthenticated");
 const session=await deps.validateSession(token);
 if(!session||session.userId!==session.user.id)throw new AiContextError("unauthenticated");
 const identity=parseAiContextIdentity({userId:session.user.id,sessionId:session.id});
 return withContextReadOnly(deps.pool,async client=>{
  const check=async()=>{
   if(await deps.selectedWorkspace(identity.userId,identity.sessionId,client)!==req.workspaceId)throw new AiContextError("denied");
   const access=await readContextAccess(client,identity,req.workspaceId);
   if(access.role!=="owner"&&access.role!=="admin")throw new AiContextError("denied");return access.role;
  };
  const role=await check();
  const rows=(await client.query(req.kind==="knowledge"?KNOWLEDGE_OPTIONS_SQL:PROJECT_OPTIONS_SQL,[req.workspaceId,req.after,RECORD_OPTIONS_LIMIT+1])).rows;
  const records=boundedList(rows,"picker rows",RECORD_OPTIONS_LIMIT+1).map(row=>{
   const r=record(row,"picker row",["workspace_id","record_id","title","title_truncated"]);
   if(uuid(r.workspace_id,"workspace_id")!==req.workspaceId)throw new AiContextError("denied");
   return {id:uuid(r.record_id,"record_id"),title:r.title,titleTruncated:r.title_truncated};
  });
  const visible=records.slice(0,RECORD_OPTIONS_LIMIT);
  const page=parseRecordOptionsPage({version:1,workspaceId:req.workspaceId,kind:req.kind,records:visible,
   nextCursor:records.length>RECORD_OPTIONS_LIMIT?visible.at(-1)?.id:null},req);
  if(records.some((r,i)=>r.id<=(i?records[i-1].id:req.after??"")))throw new AiContextError("invalid_data");
  if(await check()!==role)throw new AiContextError("denied");
  return page;
 });
}
type HandlerDeps=Readonly<{enabled:()=>boolean;originAllowed:(origin:string|null)=>boolean;retrieve:(request:RecordOptionsRequest)=>Promise<RecordOptionsPage>}>;
const headers={"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Vary":"Origin, Cookie"};
const error=(status:number,code:string)=>Response.json({version:1,error:{code}},{status,headers});
async function readSmallBody(req:Request):Promise<unknown>{
 const r=req.body?.getReader();if(!r)throw Error("Missing body");
 const buffer=new Uint8Array(1024);let size=0;
 try{for(;;){const item=await r.read();if(item.done)break;if(size+item.value.length>buffer.length){void r.cancel().catch(()=>{});throw Error("Oversized body");}buffer.set(item.value,size);size+=item.value.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(buffer.subarray(0,size)));
 }finally{r.releaseLock();}
}
export async function handleRecordOptions(req:Request,deps:HandlerDeps):Promise<Response>{
 try{
  if(!deps.enabled())return error(404,"disabled");
  if(req.method!=="POST")return error(405,"method_not_allowed");
  if(!deps.originAllowed(req.headers.get("origin")))return error(403,"origin_denied");
  if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test((req.headers.get("content-type")??"").trim())||
    ![null,"identity"].includes(req.headers.get("content-encoding")))return error(415,"unsupported_media_type");
  let input:RecordOptionsRequest;try{input=parseRecordOptionsRequest(await readSmallBody(req));}catch{return error(400,"invalid_request");}
  const page=parseRecordOptionsPage(await deps.retrieve(input),input);
  return Response.json(page,{status:200,headers});
 }catch(e){
  if(e instanceof AiContextError&&e.code==="unauthenticated")return error(401,"unauthenticated");
  if(e instanceof AiContextError&&e.code==="denied")return error(403,"denied");
  return error(503,"unavailable");
 }
}
