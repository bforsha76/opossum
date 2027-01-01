// FIN.4D pure HTTP contract. Routes use actual cookie/hash/workspace adapters.
import {FinanceReadError,uuid} from "./contracts";
import {FinanceAccessError,authorizedProjectRegister,authorizedProjectDetail} from "./readContext";
import {PerformanceReadError,type RegisterRequest} from "./readProjectPerformance";
import {headers,type RequestInput} from "./endpoint";
export {headers};
type Register=Awaited<ReturnType<typeof authorizedProjectRegister>>;
type Detail=Awaited<ReturnType<typeof authorizedProjectDetail>>;
type ErrorBody={error:{code:string;message:string}};
type Reply={status:number;body:Register|Detail|ErrorBody};
export type ProjectEndpointDependencies={
  getToken():Promise<string|null>;
  hashToken(token:string):string;
  loadRegister(hash:string,workspaceId:string,req:RegisterRequest):Promise<Register>;
  loadDetail(hash:string,workspaceId:string,projectId:string):Promise<Detail>;
};
export function reject(status:number,code:string,message:string):Reply{return {status,body:{error:{code,message}}}}
const invalid=()=>reject(400,"INVALID_PARAMETERS","Choose valid project financial parameters.");
const access={
 AUTH_REQUIRED:[401,"Please sign in again."],
 WORKSPACE_BIND_REQUIRED:[409,"Select your workspace before opening Finance."],
 FINANCE_FORBIDDEN:[403,"Finance is unavailable for your workspace access."],
 WORKSPACE_MISMATCH:[403,"Workspace changed. Reload before continuing."]
} as const;
type Selection={workspaceId:string;kind:'register';request:RegisterRequest}|{workspaceId:string;kind:'detail';projectId:string};
function selection(params:URLSearchParams,kind:'register'|'detail'):Selection|null{
 const allowed=kind==='register'?['workspaceId','limit','after']:['workspaceId','projectId'];
 let valid=true;const keys=new Set<string>();params.forEach((_v,k)=>{if(!allowed.includes(k)||keys.has(k))valid=false;keys.add(k)});
 if(!valid)return null;
 const w=params.get('workspaceId');if(!uuid(w))return null;
 const workspaceId=w.toLowerCase();
 if(kind==='detail'){const p=params.get('projectId');return uuid(p)?{workspaceId,kind,projectId:p.toLowerCase()}:null}
 const limit=params.get('limit'),cursor=params.get('after');
 if(limit!==null&&!/^(?:[1-9]|10)$/.test(limit))return null;
 if(cursor!==null&&!uuid(cursor))return null;
 return {workspaceId,kind,request:{limit:limit===null?10:Number(limit),after:cursor===null?null:cursor.toLowerCase()}};
}
export async function handleProjectPerformance(kind:'register'|'detail',input:RequestInput,deps:ProjectEndpointDependencies):Promise<Reply>{
 try{
   if((input.origin!==null&&!input.originAllowed)||(input.fetchSite!==null&&!['same-origin','none'].includes(input.fetchSite)))return reject(403,'INVALID_ORIGIN','Invalid request origin.');
   const s=selection(input.params,kind);if(!s)return invalid();
   const token=await deps.getToken();
   if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return reject(401,'AUTH_REQUIRED','Please sign in again.');
   const hash=deps.hashToken(token);
   if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))return reject(401,'AUTH_REQUIRED','Please sign in again.');
   const body=s.kind==='register'?await deps.loadRegister(hash,s.workspaceId,s.request):await deps.loadDetail(hash,s.workspaceId,s.projectId);
   // Defensive response binding independent of the service's source checks.
   if(body.workspaceId!==s.workspaceId||body.mode!=='operational_read_only')throw new FinanceReadError('INVALID_SOURCE_RESULT');
   if(s.kind==='detail'&&(!('item' in body)||body.item.project.id!==s.projectId))throw new FinanceReadError('INVALID_SOURCE_RESULT');
   if(s.kind==='register'&&!('items' in body))throw new FinanceReadError('INVALID_SOURCE_RESULT');
   return {status:200,body};
 }catch(e){
   if(e instanceof FinanceAccessError){const [status,message]=access[e.code];return reject(status,e.code,message)}
   if(e instanceof PerformanceReadError){
     if(e.code==='PROJECT_NOT_FOUND')return reject(404,'PROJECT_NOT_FOUND','Project unavailable.');
     if(e.code==='SOURCE_LIMIT_EXCEEDED')return reject(503,'FINANCE_SOURCE_LIMIT','Financial evidence exceeds the current read limit. Try a smaller project page.');
     return reject(503,'FINANCE_UNAVAILABLE','Finance data is temporarily unavailable.');
   }
   if(e instanceof FinanceReadError)return reject(503,'FINANCE_UNAVAILABLE','Finance data is temporarily unavailable.');
   return reject(500,'INTERNAL_ERROR','Could not load project Finance.');
 }
}
