// FIN.5E: transport contract and bounded JSON read. No database, credentials or writes here.
import {FinanceReadError,uuid} from './contracts';
import {FinanceAccessError,authorizedFinancialPlanning,type PlanningReadRequest} from './readContext';
import {PerformanceReadError} from './readProjectPerformance';
import {PlanningContractError} from './financialPlanning';
import {PlanningServiceError} from './financialPlanningService';
import {headers as baseHeaders,type RequestInput} from './endpoint';
export const headers={...baseHeaders,Vary:'Cookie, Origin, Sec-Fetch-Site'} as const;
export const ALLOW='GET, POST';
export const MAX_BODY_BYTES=1024*1024;
const BODY_TIMEOUT_MS=10000;
type Successful=Awaited<ReturnType<typeof authorizedFinancialPlanning>>;
type Reply={status:number;body:Successful|{error:{code:string;message:string}}};
export type PlanningInput=RequestInput&{method:string;contentType:string|null;contentLength:string|null;contentEncoding:string|null;body:ReadableStream<Uint8Array>|null};
export type PlanningEndpointDependencies={getToken():Promise<string|null>;hashToken(token:string):string;load(hash:string,workspaceId:string,projectId:string,req:PlanningReadRequest):Promise<Successful>};
export function reject(status:number,code:string,message:string):Reply{return {status,body:{error:{code,message}}}}
const access={
 AUTH_REQUIRED:[401,'Please sign in again.'],WORKSPACE_BIND_REQUIRED:[409,'Select your workspace before opening Finance.'],
 FINANCE_FORBIDDEN:[403,'Finance is unavailable for your workspace access.'],WORKSPACE_MISMATCH:[403,'Workspace changed. Reload before continuing.']
} as const;
class BodyError extends Error{constructor(readonly status:number,readonly code:string){super(code)}}
const badBody=()=>new BodyError(400,'INVALID_BODY');
async function readBody(input:PlanningInput):Promise<unknown>{
 if(!input.contentType||!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(input.contentType))throw new BodyError(415,'UNSUPPORTED_MEDIA_TYPE');
 if(input.contentEncoding!==null&&input.contentEncoding.toLowerCase()!=='identity')throw new BodyError(415,'UNSUPPORTED_MEDIA_TYPE');
 let declared:number|null=null;
 if(input.contentLength!==null){
  if(!/^(0|[1-9]\d{0,15})$/.test(input.contentLength))throw badBody();
  declared=Number(input.contentLength);if(!Number.isSafeInteger(declared)||declared>MAX_BODY_BYTES)throw new BodyError(413,'REQUEST_TOO_LARGE');
  if(declared===0)throw badBody();
 }
 if(!input.body)throw badBody();
 const reader=input.body.getReader(),data=new Uint8Array(declared??MAX_BODY_BYTES);let bytes=0,chunks=0,timer:ReturnType<typeof setTimeout>|undefined,done=false;
 const timeout=new Promise<never>((_,j)=>{timer=setTimeout(()=>j(new BodyError(408,'REQUEST_TIMEOUT')),BODY_TIMEOUT_MS)});
 try{
  for(;;){
   const next=await Promise.race([reader.read(),timeout]);if(next.done){done=true;break}
   if(!(next.value instanceof Uint8Array))throw badBody();
   if(++chunks>8192||bytes+next.value.byteLength>MAX_BODY_BYTES)throw new BodyError(413,'REQUEST_TOO_LARGE');
   if(declared!==null&&bytes+next.value.byteLength>declared)throw badBody();
   data.set(next.value,bytes);bytes+=next.value.byteLength;
  }
  if(bytes===0||(declared!==null&&bytes!==declared))throw badBody();
  // Fatal UTF-8 validation; parse only the bounded body. No arbitrary request fields are merged.
  let v:unknown;try{v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,bytes)))}catch{throw badBody()}
  if(!v||typeof v!=='object'||Array.isArray(v))throw badBody();
  const r=v as Record<string,unknown>,keys=['contractVersion','mode','referenceScenarioId','scenarios'];
  if(Object.keys(r).length!==keys.length||keys.some(k=>!Object.hasOwn(r,k))||r.contractVersion!=='1'||r.mode!=='compare_transient_scenarios'||!uuid(r.referenceScenarioId)||!Array.isArray(r.scenarios)||r.scenarios.length<1||r.scenarios.length>5)throw badBody();
  return v
 }catch(e){if(e instanceof BodyError)throw e;throw badBody()}
 finally{if(timer!==undefined)clearTimeout(timer);if(!done)void reader.cancel().catch(()=>{});reader.releaseLock()}
}
function selection(params:URLSearchParams){
 let n=0,valid=true;params.forEach((_v,k)=>{n++;if(k!=='workspaceId'&&k!=='projectId')valid=false});
 const w=params.get('workspaceId'),p=params.get('projectId');
 return valid&&n===2&&params.getAll('workspaceId').length===1&&params.getAll('projectId').length===1&&uuid(w)&&uuid(p)?{workspaceId:w.toLowerCase(),projectId:p.toLowerCase()}:null
}
export async function handleFinancialPlanning(input:PlanningInput,deps:PlanningEndpointDependencies):Promise<Reply>{
 try{
  if(input.method!=='GET'&&input.method!=='POST')return reject(405,'METHOD_NOT_ALLOWED','Only read-only planning and scenario calculations are supported.');
  if((input.origin!==null&&!input.originAllowed)||(input.fetchSite!==null&&!(input.method==='POST'?['same-origin']:['same-origin','none']).includes(input.fetchSite))||(input.method==='POST'&&input.origin===null))return reject(403,'INVALID_ORIGIN','Invalid request origin.');
  const s=selection(input.params);if(!s)return reject(400,'INVALID_PARAMETERS','Choose valid project financial parameters.');
  const token=await deps.getToken();
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return reject(401,'AUTH_REQUIRED',access.AUTH_REQUIRED[1]);
  const hash=deps.hashToken(token);if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))return reject(401,'AUTH_REQUIRED',access.AUTH_REQUIRED[1]);
  if(input.method==='GET'&&input.body!==null)return reject(400,'INVALID_BODY','GET does not accept a body.');
  const req:PlanningReadRequest=input.method==='GET'?{kind:'prepare'}:{kind:'evaluate',input:await readBody(input)};
  const result=await deps.load(hash,s.workspaceId,s.projectId,req);
  if(result.contractVersion!=='1'||result.postingEnabled!==false||result.persistenceEnabled!==false)throw new FinanceReadError('INVALID_SOURCE_RESULT');
  if(req.kind==='prepare'){
   if(result.mode!=='planning_service_read_only'||result.baseline.scope.workspaceId!==s.workspaceId||result.baseline.scope.projectId!==s.projectId||result.baseline.postingEnabled!==false)throw new FinanceReadError('INVALID_SOURCE_RESULT');
  }else{
   if(result.mode!=='transient_scenario_comparison'||result.scope.workspaceId!==s.workspaceId||result.scope.projectId!==s.projectId||result.procurementExposureIncluded!==false||result.scenarios.some(x=>x.scope.workspaceId!==s.workspaceId||x.scope.projectId!==s.projectId||x.postingEnabled!==false||x.persistenceEnabled!==false))throw new FinanceReadError('INVALID_SOURCE_RESULT');
  }
  return {status:200,body:result}
 }catch(e){
  if(e instanceof BodyError)return reject(e.status,e.code,'Invalid or oversized planning request.');
  if(e instanceof FinanceAccessError){const [status,message]=access[e.code];return reject(status,e.code,message)}
  if(e instanceof PerformanceReadError){if(e.code==='PROJECT_NOT_FOUND')return reject(404,'PROJECT_NOT_FOUND','Project unavailable.');if(e.code==='SOURCE_LIMIT_EXCEEDED')return reject(503,'FINANCE_SOURCE_LIMIT','Financial evidence exceeds the current read limit.');return reject(503,'FINANCE_UNAVAILABLE','Finance data is temporarily unavailable.')}
  if(e instanceof FinanceReadError)return reject(503,'FINANCE_UNAVAILABLE','Finance data is temporarily unavailable.');
  if(e instanceof PlanningServiceError){
   if(e.code==='BASELINE_CHANGED'||e.code==='BASELINE_EXPIRED')return reject(409,e.code,'Refresh the financial baseline and reconfirm assumptions.');
   if(e.code==='SOURCE_UNAVAILABLE'||e.code==='INVALID_SOURCE')return reject(503,'FINANCE_UNAVAILABLE','Finance data is temporarily unavailable.');
   if(e.code==='COMPARISON_LIMIT')return reject(413,e.code,'Planning comparison exceeds the current limit.');
   return reject(400,e.code,'Invalid planning request or confirmation.');
  }
  if(e instanceof PlanningContractError){
   if(e.code==='INVALID_BASELINE')return reject(503,'FINANCE_UNAVAILABLE','Finance data is temporarily unavailable.');
   if(e.code==='STALE_BASELINE'||e.code==='SCENARIO_PROJECT_NOT_OPEN')return reject(409,e.code,'Refresh the project baseline before evaluating a scenario.');
   return reject(400,e.code,'Invalid planning scenario.');
  }
  return reject(500,'INTERNAL_ERROR','Could not evaluate financial planning.');
 }
}
