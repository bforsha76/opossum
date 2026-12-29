import "server-only";
import {UUID} from "./target";

export type Command=
 |{version:1;action:"propose";executionId:string;fixture:"success"|"ambiguous"}
 |{version:1;action:"decide";executionId:string;decision:"approve"|"deny"}
 |{version:1;action:"status"|"revoke";executionId:string}
 |{version:1;action:"reconcile";executionId:string;resolution:"reported_completed"|"confirmed_no_charge"}
 |{version:1;action:"meter"};
export type Code="disabled"|"method_not_allowed"|"origin_denied"|"invalid_request"|"unauthenticated"|"denied"|"conflict"|"constraint_denied"|"unavailable";
export class IntegratedError extends Error {
 constructor(readonly code:Code){super(code);this.name="IntegratedError";}
}
export function invalid():never{throw new IntegratedError("invalid_request");}
export function unavailable():never{throw new IntegratedError("unavailable");}
export function object(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=="object"||Array.isArray(value))return invalid();
 return value as Record<string,unknown>;
}
export function exact(o:Record<string,unknown>,keys:string[]):boolean{return Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));}
export function id(v:unknown):v is string{return typeof v==="string"&&UUID.test(v)&&v!=="00000000-0000-0000-0000-000000000000";}
export function parseCommand(value:unknown):Command{
 const r=object(value),base=["version","action"];
 if(r.version!==1)return invalid();
 if(r.action==="meter"&&exact(r,base))return {version:1,action:"meter"};
 if(!id(r.executionId))return invalid();
 const k=[...base,"executionId"],executionId=r.executionId;
 switch(r.action){
  case "propose":if(exact(r,[...k,"fixture"])&&(r.fixture==="success"||r.fixture==="ambiguous"))return {version:1,action:"propose",executionId,fixture:r.fixture};break;
  case "decide":if(exact(r,[...k,"decision"])&&(r.decision==="approve"||r.decision==="deny"))return {version:1,action:"decide",executionId,decision:r.decision};break;
  case "status":case "revoke":if(exact(r,k))return {version:1,action:r.action,executionId};break;
  case "reconcile":if(exact(r,[...k,"resolution"])&&(r.resolution==="reported_completed"||r.resolution==="confirmed_no_charge"))return {version:1,action:"reconcile",executionId,resolution:r.resolution};break;
 }
 return invalid();
}
const resultObject=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=="object"||Array.isArray(v))return unavailable();return v as Record<string,unknown>;};
const amount=(x:unknown):boolean=>typeof x==="string"&&/^(?:0|[1-9][0-9]{0,15})$/.test(x);
const nullable=(x:unknown,f:(v:unknown)=>boolean)=>x===null||f(x);
const choice=(x:unknown,values:unknown[])=>values.includes(x);
export function verifyProjection(v:unknown,executionId:string){
 const r=resultObject(v),keys=["executionId","decision","revoked","resolution","jobStatus","jobRevision","meterStatus","meterRevision","heldMicrounits","settledMicrounits","providerId","modelId","priceVersion","inputMax","outputMax","requestLimitMicrounits","syntheticOnly","liveDispatchAllowed"];
 if(!exact(r,keys)||r.executionId!==executionId||!choice(r.decision,["pending","approve","deny"])||typeof r.revoked!=="boolean"||
 !choice(r.resolution,[null,"reported_completed","confirmed_no_charge"])||
 !choice(r.jobStatus,[null,"queued","retry_wait","leased","running","completed","cancelled","failed","expired","reconciliation_required"])||
 !choice(r.meterStatus,[null,"reserved","inflight","settled","released","reconciliation_required"])||
 !["jobRevision","meterRevision","heldMicrounits","settledMicrounits"].every(k=>nullable(r[k],amount))||
 r.providerId!=="synthetic-fixture"||r.modelId!=="synthetic-v1"||r.priceVersion!=="aio13c-fixed-v1"||
 r.inputMax!==10||r.outputMax!==5||r.requestLimitMicrounits!=="125"||r.syntheticOnly!==true||r.liveDispatchAllowed!==false) return unavailable();
 return Object.freeze({...r});
}
export function verifyMeter(v:unknown){
 const r=resultObject(v),numbers=["limitMicrounits","heldMicrounits","settledMicrounits","availableMicrounits","overageMicrounits","attemptCount","unresolvedCount"];
 if(!exact(r,["currency",...numbers,"blocked"])||r.currency!=="USD"||typeof r.blocked!=="boolean"||!numbers.every(k=>amount(r[k])))return unavailable();
 return Object.freeze({...r});
}
export function verifyTicket(v:unknown):Readonly<{executionId:string;leaseId:string;fence:number}>|null{
 if(v===null)return null;
 const r=resultObject(v);
 if(!exact(r,["executionId","leaseId","fence"])||!id(r.executionId)||!id(r.leaseId)||typeof r.fence!=="number"||!Number.isSafeInteger(r.fence)||r.fence<1||r.fence>2147483647)return unavailable();
 return Object.freeze({executionId:r.executionId,leaseId:r.leaseId,fence:r.fence});
}
