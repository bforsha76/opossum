import {FinanceReadError,uuid,type Overview} from "./contracts";
import {FinanceAccessError} from "./readContext";
export const headers={"Cache-Control":"private, no-store, max-age=0","Vary":"Cookie","X-Content-Type-Options":"nosniff"} as const;
type ApiReply={status:number;body:Overview|{error:{code:string;message:string}}};
export function errorReply(status:number,code:string,message:string):ApiReply{return {status,body:{error:{code,message}}}}
const access={
 AUTH_REQUIRED:[401,"Please sign in again."],
 WORKSPACE_BIND_REQUIRED:[409,"Select your workspace before opening Finance."],
 FINANCE_FORBIDDEN:[403,"Finance is unavailable for your workspace access."],
 WORKSPACE_MISMATCH:[403,"Workspace changed. Reload before continuing."]
} as const;
export type RequestInput={params:URLSearchParams;origin:string|null;fetchSite:string|null;originAllowed:boolean};
export type EndpointDependencies={getToken():Promise<string|null>;hashToken(token:string):string;load(hash:string,workspaceId:string):Promise<Overview>};
export async function handleOverview(input:RequestInput,deps:EndpointDependencies):Promise<ApiReply>{
 try{
   if((input.origin!==null&&!input.originAllowed)||(input.fetchSite!==null&&!["same-origin","none"].includes(input.fetchSite)))return errorReply(403,"INVALID_ORIGIN","Invalid request origin.");
   const params=input.params;
   let entries=0;params.forEach(()=>{entries++});
   const workspace=params.get("workspaceId");
   if(entries!==1||params.getAll("workspaceId").length!==1||!uuid(workspace))return errorReply(400,"INVALID_PARAMETERS","Choose a valid workspace.");
   const token=await deps.getToken();
   if(typeof token!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(token))return errorReply(401,"AUTH_REQUIRED","Please sign in again.");
   const result=await deps.load(deps.hashToken(token),workspace.toLowerCase());
   return {status:200,body:result};
 }catch(e){
   if(e instanceof FinanceAccessError){const [status,message]=access[e.code];return errorReply(status,e.code,message)}
   if(e instanceof FinanceReadError)return errorReply(503,"FINANCE_UNAVAILABLE","Finance data is temporarily unavailable.");
   return errorReply(500,"INTERNAL_ERROR","Could not load Finance.");
 }
}
