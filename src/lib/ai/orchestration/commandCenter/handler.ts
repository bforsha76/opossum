import "server-only";
import {AiContextError} from "../context/contracts";
import type {AiContextResult} from "../context/contracts";
import type {AiContextSource} from "../contracts/core";
import {COMMAND_CENTER_LIMITS,parseCommandCenterRequest} from "./contracts";
import type {CommandCenterRequest} from "./contracts";
type ErrorCode="disabled"|"method_not_allowed"|"origin_denied"|"invalid_request"|"body_too_large"|"unsupported_media_type"|"unauthenticated"|"denied"|"unavailable";
type HandlerDeps=Readonly<{
 enabled:()=>boolean;
 originAllowed:(origin:string|null)=>boolean;
 retrieve:(command:CommandCenterRequest)=>Promise<AiContextResult>;
}>;
const messages:Readonly<Record<ErrorCode,string>>=Object.freeze({
 disabled:"Command Center context preview is unavailable.",method_not_allowed:"Method not allowed.",
 origin_denied:"Request origin denied.",invalid_request:"Invalid context request.",body_too_large:"Context request exceeds the byte limit.",
 unsupported_media_type:"JSON with UTF-8 encoding required.",unauthenticated:"Authentication required.",
 denied:"Context access denied.",unavailable:"Unable to retrieve context."
});
const headers={"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Vary":"Origin, Cookie"};
const fail=(status:number,code:ErrorCode)=>Response.json({version:1,error:{code,message:messages[code]}},{status,headers});
class BodyError extends Error{constructor(readonly status:number,readonly code:ErrorCode){super(code);}}
async function body(request:Request):Promise<unknown>{
 const media=request.headers.get("content-type")??"";
 const encoding=request.headers.get("content-encoding");
 if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(media.trim())||(encoding&&encoding.toLowerCase()!=="identity"))throw new BodyError(415,"unsupported_media_type");
 const length=request.headers.get("content-length");
 if(length!==null){
  if(!/^\d+$/.test(length)||!Number.isSafeInteger(Number(length)))throw new BodyError(400,"invalid_request");
  if(Number(length)>COMMAND_CENTER_LIMITS.bodyBytes)throw new BodyError(413,"body_too_large");
 }
 if(!request.body)throw new BodyError(400,"invalid_request");
 const reader=request.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{
  for(;;){
   const chunk=await reader.read();if(chunk.done)break;
   size+=chunk.value.byteLength;
   if(size>COMMAND_CENTER_LIMITS.bodyBytes){void reader.cancel().catch(()=>{});throw new BodyError(413,"body_too_large");}
   parts.push(chunk.value);
  }
  if(length!==null&&Number(length)!==size)throw new BodyError(400,"invalid_request");
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 }finally{reader.releaseLock();}
}
export async function handleCommandCenterContext(request:Request,deps:HandlerDeps):Promise<Response>{
 try{
  if(!deps.enabled())return fail(404,"disabled");
  if(request.method!=="POST")return fail(405,"method_not_allowed");
  if(!deps.originAllowed(request.headers.get("origin")))return fail(403,"origin_denied");
  let command:CommandCenterRequest;
  try{command=parseCommandCenterRequest(await body(request));}
  catch(e){return e instanceof BodyError?fail(e.status,e.code):fail(400,"invalid_request");}
  const context=await deps.retrieve(command);
  // Defense in depth at the HTTP boundary. Never release mismatched correlation or tenant evidence.
  const allowed=(source:AiContextSource)=>source.scope==="shared"?
   command.context.includeIndustry&&source.kind==="industry_reference":
   source.workspaceId===command.context.workspaceId&&(
    source.kind==="knowledge_record"&&command.selection.knowledgeRecordIds.includes(source.sourceId)||
    source.kind==="operational_record"&&command.selection.projectRecordIds.includes(source.sourceId));
  if(context.requestId!==command.context.requestId||context.envelope.workspaceId!==command.context.workspaceId||
    context.evidence.some(x=>!allowed(x.source))||context.envelope.sources.some(x=>!allowed(x)))return fail(403,"denied");
  return Response.json({version:1,mode:"isolated_read_only_preview",liveProviderEnabled:false,executionAllowed:false,
   persistenceEnabled:false,context},{status:200,headers});
 }catch(e){
  if(e instanceof AiContextError){
   if(e.code==="unauthenticated")return fail(401,"unauthenticated");
   if(e.code==="denied")return fail(403,"denied");
  }
  return fail(503,"unavailable");
 }
}
