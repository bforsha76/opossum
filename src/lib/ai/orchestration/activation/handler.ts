import "server-only";
import {AiContextError} from "../context/contracts";
import {ACTIVATION_READINESS} from "./readiness";
import type {ActivationReadiness} from "./readiness";

type Dependencies=Readonly<{enabled:()=>boolean;originAllowed:(origin:string|null)=>boolean;check:()=>Promise<ActivationReadiness>}>;
type Code="disabled"|"method_not_allowed"|"origin_denied"|"invalid_request"|"unauthenticated"|"denied"|"unavailable";
const headers={"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Vary":"Origin, Cookie"};
const fail=(status:number,code:Code)=>Response.json({version:1,error:{code}},{status,headers});
async function emptyBody(request:Request):Promise<boolean>{
 if(!request.body)return true;
 const reader=request.body.getReader();let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  // Next may represent a bodyless POST as an empty stream. Never buffer any caller bytes.
  const result=await Promise.race([reader.read(),new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),2000);})]);
  return result!==null&&result.done===true;
 }finally{
  if(timer)clearTimeout(timer);
  void reader.cancel().catch(()=>{});
  reader.releaseLock();
 }
}
/** No browser-supplied identity, prompt, provider, authority, approval or arbitrary payload. */
export async function handleActivationReadiness(request:Request,deps:Dependencies):Promise<Response>{
 try{
  if(!deps.enabled())return fail(404,"disabled");
  if(request.method!=="POST")return fail(405,"method_not_allowed");
  if(!deps.originAllowed(request.headers.get("origin")))return fail(403,"origin_denied");
  if((request.headers.get("content-length")!==null&&request.headers.get("content-length")!=="0")||
   request.headers.get("content-type")!==null||request.headers.get("content-encoding")!==null||
   new URL(request.url).search!==""||new URL(request.url).hash!==""||request.headers.get("transfer-encoding")!==null||!await emptyBody(request))return fail(400,"invalid_request");
  const result=await deps.check();
  // Exact internal object identity prevents accidentally projecting a broadened or forged result.
  if(result!==ACTIVATION_READINESS)return fail(503,"unavailable");
  return Response.json(ACTIVATION_READINESS,{status:200,headers});
 }catch(e){
  if(e instanceof AiContextError){
   if(e.code==="unauthenticated")return fail(401,"unauthenticated");
   if(e.code==="denied")return fail(403,"denied");
  }
  return fail(503,"unavailable");
 }
}
