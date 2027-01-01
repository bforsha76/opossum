import {decodeMetric,fixed,usd,uuid,type Basis,type Metric,type Overview,type Unavailable} from "./contracts";
import type {WorkspaceInfo} from "../authorization/workspaceClient";

const projectBasis="active_project_recorded_value";
const poBasis="ordered_po_remaining_at_line_price";
const unavailableNames:Record<string,Unavailable["reason"]>={
 cashPosition:"NO_AUTHORIZED_SOURCE",accountsReceivable:"NO_AUTHORIZED_SOURCE",accountsPayable:"NO_AUTHORIZED_SOURCE",
 recognizedRevenue:"NO_AUTHORIZED_SOURCE",verifiedBudgets:"NO_AUTHORIZED_SOURCE",financialStatements:"NO_AUTHORIZED_SOURCE",
 inventoryValuation:"FINANCE_INACTIVE",financialActualCost:"FINANCE_INACTIVE",allocatedPurchaseCost:"FINANCE_INACTIVE",
 estimatedProjectProfitability:"NOT_IMPLEMENTED",legacyMaterialCost:"NOT_IMPLEMENTED",reviewedLaborCost:"NOT_IMPLEMENTED",receivedPurchaseValue:"NOT_IMPLEMENTED"
};
function invalid():never{throw Error("Invalid Finance response")}
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v))return invalid();return v as Record<string,unknown>}
function exact(r:Record<string,unknown>,keys:string[]){if(Object.keys(r).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(r,k)))invalid()}
function count(v:unknown):number{if(typeof v!=="number"||!Number.isSafeInteger(v)||v<0)return invalid();return v}
function amount(v:unknown):string{if(typeof v!=="string"||usd(fixed(v,2,36))!==v)return invalid();return v}
function decodeLiveMetric(v:unknown,basis:Basis):Metric{
 const r=record(v);if(r.basis!==basis||r.currency!=="USD")return invalid();
 const c=record(r.coverage);exact(c,["eligible","known","unknown","invalid"]);const coverage={eligible:count(c.eligible),known:count(c.known),unknown:count(c.unknown),invalid:count(c.invalid)};
 const base=["basis","currency","coverage","state"];let subtotal="0";
 if(r.state==="complete"){exact(r,[...base,"amount"]);subtotal=amount(r.amount)}
 else if(r.state==="partial"){exact(r,[...base,"knownSubtotal","issues"]);subtotal=amount(r.knownSubtotal)}
 else if(r.state==="unavailable"){exact(r,[...base,"issues"])}
 else return invalid();
 const derived=decodeMetric(basis,{eligible:String(coverage.eligible),known:String(coverage.known),unknown:String(coverage.unknown),invalid:String(coverage.invalid),subtotal});
 if(derived.state!==r.state)return invalid();
 if(derived.state==="complete"&&derived.amount!==r.amount)return invalid();
 if(derived.state==="partial"&&derived.knownSubtotal!==r.knownSubtotal)return invalid();
 if(derived.state!=="complete"&&(!Array.isArray(r.issues)||r.issues.length!==derived.issues.length||derived.issues.some((x,i)=>x!==(r.issues as unknown[])[i])))return invalid();
 return derived;
}
export function parseOverview(v:unknown,workspaceId:string):Overview{
 const r=record(v);exact(r,["contractVersion","workspaceId","asOf","mode","currency","foundation","metrics","unavailable"]);
 if(!uuid(workspaceId)||r.contractVersion!=="1"||r.workspaceId!==workspaceId||r.mode!=="operational_read_only"||r.currency!=="USD"||typeof r.asOf!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.asOf))return invalid();
 const date=new Date(r.asOf);if(!Number.isFinite(date.getTime())||date.toISOString()!==r.asOf)return invalid();
 const f=record(r.foundation);exact(f,["state","postingEnabled"]);if(f.postingEnabled!==false||(f.state!=="installed_inactive"&&f.state!=="not_installed"))return invalid();
 const m=record(r.metrics);exact(m,["activeProjectValue","openPurchaseCommitment"]);
 if(!Array.isArray(r.unavailable)||r.unavailable.length!==Object.keys(unavailableNames).length)return invalid();
 const seen=new Set<string>();const unavailable=r.unavailable.map(v=>{
   const x=record(v);exact(x,["metric","reason"]);if(typeof x.metric!=="string"||!Object.prototype.hasOwnProperty.call(unavailableNames,x.metric)||seen.has(x.metric)||x.reason!==unavailableNames[x.metric])return invalid();
   seen.add(x.metric);return {metric:x.metric,reason:unavailableNames[x.metric]};
 });
 return {contractVersion:"1",workspaceId,asOf:r.asOf,mode:"operational_read_only",currency:"USD",foundation:{state:f.state,postingEnabled:false},metrics:{
  activeProjectValue:decodeLiveMetric(m.activeProjectValue,projectBasis),openPurchaseCommitment:decodeLiveMetric(m.openPurchaseCommitment,poBasis)},unavailable};
}
export function formatUSD(v:string){const canonical=amount(v);const [whole,cents]=canonical.split(".");return "$"+whole.replace(/\B(?=(\d{3})+(?!\d))/g,",")+"."+cents}
export type FinanceState=
 | {kind:"loading"|"signedOut"|"noWorkspace"|"bindingRequired"|"forbidden"|"workspaceChanged"|"error"}
 | {kind:"ready";workspaceName:string;overview:Overview};
export interface FinanceClientDeps{
 readWorkspaceInfo(signal:AbortSignal):Promise<WorkspaceInfo|null>;
 send:typeof fetch;
}
function permitted(role:unknown){return role==="owner"||role==="admin"}
export async function loadFinance(deps:FinanceClientDeps,signal:AbortSignal):Promise<FinanceState>{
 signal.throwIfAborted();
 const initial=await deps.readWorkspaceInfo(signal);signal.throwIfAborted();
 if(!initial)return {kind:"signedOut"};
 if(!initial.current)return {kind:"noWorkspace"};
 if(!initial.selectionBound)return {kind:"bindingRequired"};
 const workspaceId=initial.current.id.toLowerCase();
 if(!uuid(workspaceId)||!uuid(initial.userId)||typeof initial.current.name!=="string")return {kind:"error"};
 if(!permitted(initial.current.role))return {kind:"forbidden"};
 const response=await deps.send("/api/finance/overview?workspaceId="+encodeURIComponent(workspaceId),{method:"GET",cache:"no-store",credentials:"same-origin",redirect:"error",signal});
 signal.throwIfAborted();
 if(response.status===401)return {kind:"signedOut"};
 if(response.status===403)return {kind:"forbidden"};
 if(response.status===409)return {kind:"bindingRequired"};
 if(!response.ok)return {kind:"error"};
 const overview=parseOverview(await response.json(),workspaceId);signal.throwIfAborted();
 // Reconfirm the current authenticated workspace and user after the data read.
 const confirmed=await deps.readWorkspaceInfo(signal);signal.throwIfAborted();
 if(!confirmed)return {kind:"signedOut"};
 if(!confirmed.selectionBound||confirmed.userId!==initial.userId||confirmed.current?.id.toLowerCase()!==workspaceId||confirmed.current.role!==initial.current.role||!permitted(confirmed.current.role))return {kind:"workspaceChanged"};
 if(typeof confirmed.current.name!=="string")return {kind:"error"};
 return {kind:"ready",workspaceName:confirmed.current.name,overview};
}
// Never retain the previous ready payload once a new request or invalidation starts.
export function createFinanceLoader(load:(signal:AbortSignal)=>Promise<FinanceState>,publish:(state:FinanceState)=>void){
 let generation=0,controller:AbortController|null=null,disposed=false;
 function cancel(){generation++;controller?.abort();controller=null}
 function invalidate(){if(disposed)return;cancel();publish({kind:"loading"})}
 async function refresh(){
  if(disposed)return;invalidate();const g=generation;const c=new AbortController();controller=c;
  try{const result=await load(c.signal);if(!disposed&&generation===g&&!c.signal.aborted)publish(result)}
  catch{if(!disposed&&generation===g&&!c.signal.aborted)publish({kind:"error"})}
  finally{if(generation===g)controller=null}
 }
 function dispose(){if(disposed)return;disposed=true;cancel()}
 return {refresh,invalidate,dispose};
}
