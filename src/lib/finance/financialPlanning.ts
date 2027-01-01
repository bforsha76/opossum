// OPSM-FIN.5C pure canonical planning contracts. No I/O, database or authority grant.
// The consuming service MUST obtain the FIN.4 detail from the authenticated read boundary.
import {parseDetail,type Detail,type Metric} from "./projectPerformanceClient";
export type PlanningScope={workspaceId:string;projectId:string};
export type AssumptionSource={kind:"user_assumption";reference:string;asOfDate:string};
export type MaterialAssumption={key:string;quantity:string;unit:string;rateUnit:string;unitRateUSD:string;source:AssumptionSource};
export type LaborAssumption={key:string;hours:string;hourlyRateUSD:string;source:AssumptionSource};
type ConfirmedLines<T>={scopeComplete:true;lines:T[];zeroReason:string|null};
export type AssumedCost={basis:"user_assumed_not_recorded";toDateUSD:string;remainingUSD:string;source:AssumptionSource};
export type PlanningScenarioInput={
 contractVersion:"1";mode:"explicit_transient_scenario";currency:"USD";scope:PlanningScope;
 scenarioId:string;baselineAsOf:string;baselineFingerprint:string;confirmedAt:string;
 noOverlapConfirmed:true;directScopeConfirmed:boolean;
 material:ConfirmedLines<MaterialAssumption>|null;labor:ConfirmedLines<LaborAssumption>|null;
 equipmentOther:AssumedCost|null;overhead:AssumedCost|null;
};
type Domain="material"|"labor"|"equipmentOther"|"direct"|"overhead"|"commercial"|"project"|"purchasing";
export type PlanningWarning={code:string;domain:Domain;basis:"recorded_source"|"scenario_assumption"|"readiness";amountUSD?:string;budgetUSD?:string;coverageState?:Metric["state"]};
export type UnavailableReason="NO_VALIDATED_REMAINING_WORK"|"ASSUMPTION_NOT_PROVIDED"|"INCOMPLETE_RECORDED_SOURCE"|"COMMERCIAL_NOT_RECONCILED"|"DIRECT_SCOPE_NOT_CONFIRMED"|"INCOMPLETE_DIRECT_COST_BASIS"|"COMPARABLE_BUDGET_UNAVAILABLE"|"NO_POSITIVE_COMMERCIAL_VALUE"|"NO_AUTHORIZED_OTHER_ACTUAL_SOURCE"|"OVERHEAD_NOT_PROVIDED"|"NO_ACCOUNTING_PROFIT_SOURCE";
type ResultAmount={state:"available";amountUSD:string;basis:"scenario_assumption"|"recorded_plus_scenario"|"scenario_direct_cost"|"scenario_with_assumed_overhead"|"scenario_direct_contribution"|"budget_minus_scenario_cost"}|{state:"unavailable";reason:UnavailableReason};
type Ratio={state:"available";percent:string;basis:"scenario_direct_contribution_percent"}|{state:"unavailable";reason:UnavailableReason};
export class PlanningContractError extends Error{
 constructor(readonly code:"INVALID_BASELINE"|"INVALID_SCENARIO"|"SCOPE_MISMATCH"|"STALE_BASELINE"|"SCENARIO_PROJECT_NOT_OPEN"|"ARITHMETIC_LIMIT"){super(code);this.name="PlanningContractError"}
}
const invalid=():never=>{throw new PlanningContractError("INVALID_SCENARIO")};
function requireTrue(v:unknown):asserts v{if(!v)invalid()}
type Row=Record<string,unknown>;
function obj(v:unknown,keys:readonly string[]):Row{
 requireTrue(v&&typeof v==="object"&&!Array.isArray(v));const r=v as Row;
 requireTrue(Object.keys(r).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(r,k)));return r
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hash=/^[0-9a-f]{64}$/;
function id(v:unknown){requireTrue(typeof v==="string"&&uuid.test(v));return v}
function scope(v:unknown):PlanningScope{const r=obj(v,["workspaceId","projectId"]);return {workspaceId:id(r.workspaceId),projectId:id(r.projectId)}}
function sameScope(a:PlanningScope,b:PlanningScope){return a.workspaceId===b.workspaceId&&a.projectId===b.projectId}
function text(v:unknown,max:number){requireTrue(typeof v==="string"&&v.length>0&&v.length<=max&&v===v.trim()&&!/[\u0000-\u001f\u007f]/.test(v));return v}
function timestamp(v:unknown){
 requireTrue(typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(v));const ms=v.slice(0,23)+"Z",d=new Date(ms);
 requireTrue(Number.isFinite(d.getTime())&&d.toISOString()===ms);return v
}
function day(v:unknown){requireTrue(typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v));const d=new Date(v+"T00:00:00.000Z");requireTrue(Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v);return v}
function decimal(v:unknown,places:number,whole:number):bigint{
 requireTrue(typeof v==="string"&&v.length<=whole+places+1);
 const m=/^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(v);requireTrue(m&&m[1].length<=whole&&(m[2]?.length??0)<=places);
 return BigInt(m[1]+(m[2]??"").padEnd(places,"0"))
}
const MAX_CENTS=10n**38n-1n;
function bounded(v:bigint){if(v>MAX_CENTS||v< -MAX_CENTS)throw new PlanningContractError("ARITHMETIC_LIMIT");return v}
const baseCents=(v:string)=>bounded(BigInt(v.replace(".","")));
function fixed(v:bigint,places:number){
 const neg=v<0n,s=(neg?-v:v).toString().padStart(places+1,"0");return (neg?"-":"")+s.slice(0,-places)+"."+s.slice(-places)
}
const money=(v:bigint)=>fixed(bounded(v),2);
function round(n:bigint,d:bigint):bigint{return n<0n?-round(-n,d):(n+d/2n)/d}
const av=(n:bigint,basis:Extract<ResultAmount,{state:"available"}>["basis"]):ResultAmount=>({state:"available",amountUSD:money(n),basis});
const na=(reason:UnavailableReason):ResultAmount=>({state:"unavailable",reason});
const amount=(m:Metric)=>m.state==="complete"?baseCents(m.amount):null;
const known=(m:Metric)=>m.state==="complete"?baseCents(m.amount):m.state==="partial"?baseCents(m.knownSubtotal):null;
const budget=(m:Metric)=>{const n=amount(m);return n===null||n<0n?null:n};
function validBaseline(expected:PlanningScope,value:unknown):Detail{
 let d:Detail;try{d=parseDetail(value,expected.workspaceId,expected.projectId)}catch{throw new PlanningContractError("INVALID_BASELINE")}
 const x=d.item.performance;
 if(!["planning","active","on_hold","completed","cancelled"].includes(d.item.project.status))throw new PlanningContractError("INVALID_BASELINE");
 // When commercial sources reconcile, evidence must reference one awarded revision
 // and exactly the eligible current approved/implemented changes.
 if(x.commercial.reconciliation==="matched"&&(d.item.evidence.awards.length!==1||d.item.evidence.changes.length!==x.commercial.changes.coverage.eligible))throw new PlanningContractError("INVALID_BASELINE");
 return d
}
async function fingerprint(d:Detail){
 // parseDetail builds a fixed-order data-only object. Order of evidence arrays is
 // preserved; any snapshot/evidence change invalidates a bound scenario.
 const bytes=new TextEncoder().encode(JSON.stringify(d));
 const digest=await crypto.subtle.digest("SHA-256",bytes);
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("")
}
function baselineWarnings(d:Detail):PlanningWarning[]{
 const x=d.item.performance,w:PlanningWarning[]=[];
 const warn=(code:string,domain:Domain)=>w.push({code,domain,basis:"readiness"});
 if(x.commercial.reconciliation!=="matched")warn(x.commercial.reconciliation==="mismatch"?"COMMERCIAL_MISMATCH":"COMMERCIAL_UNAVAILABLE","commercial");
 if(x.planned.revisedDirectBudget===null)warn("REVISED_DIRECT_BUDGET_UNAVAILABLE","direct");
 for(const [domain,m,b] of [["material",x.operational.material,x.planned.material],["labor",x.operational.labor,x.planned.labor]] as const){
  if(m.state!=="complete")w.push({code:"RECORDED_SOURCE_INCOMPLETE",domain,basis:"recorded_source",coverageState:m.state});
  const k=known(m),v=budget(b);
  if(x.commercial.reconciliation==="matched"&&k!==null&&v!==null&&k>v)w.push({code:m.state==="complete"?"RECORDED_COST_ABOVE_BUDGET":"KNOWN_SUBTOTAL_ABOVE_BUDGET",domain,basis:"recorded_source",amountUSD:money(k),budgetUSD:money(v),coverageState:m.state})
 }
 warn("OTHER_ACTUAL_UNAVAILABLE","equipmentOther");warn("NO_VALIDATED_REMAINING_WORK","direct");warn("ALLOCATION_INACTIVE","purchasing");
 if(d.item.project.status==="on_hold")warn("PROJECT_ON_HOLD","project");
 if(["completed","cancelled"].includes(d.item.project.status))warn("PROJECT_NOT_OPEN_FOR_SCENARIO","project");
 return w
}
async function baseline(expected:PlanningScope,value:unknown){
 const d=validBaseline(expected,value),f=await fingerprint(d),x=d.item.performance;
 return {contractVersion:"1" as const,mode:"operational_planning_read_only" as const,currency:"USD" as const,scope:expected,asOf:d.asOf,baselineFingerprint:f,project:{...d.item.project},commercial:x.commercial,planned:x.planned,
 recorded:{material:x.operational.material,labor:x.operational.labor,knownMaterialAndLaborSubtotal:x.operational.knownMaterialAndLaborSubtotal,coverage:x.operational.recordedMaterialAndLaborCoverage,otherActual:na("NO_AUTHORIZED_OTHER_ACTUAL_SOURCE")},
 purchasing:{associatedLineExposure:x.purchasing.associatedLineExposure,projectAllocatedExposure:x.purchasing.projectAllocatedExposure,includedInForecast:false as const},
 evidence:d.item.evidence,automaticForecast:na("NO_VALIDATED_REMAINING_WORK"),accountingProfit:na("NO_ACCOUNTING_PROFIT_SOURCE"),warnings:baselineWarnings(d),postingEnabled:false as const}
}
export async function describeFinancialPlanning(expectedScope:unknown,detail:unknown){let s:PlanningScope;try{s=scope(expectedScope)}catch{throw new PlanningContractError("SCOPE_MISMATCH")}return baseline(s,detail)}
function source(v:unknown,confirmedDay:string):AssumptionSource{
 const r=obj(v,["kind","reference","asOfDate"]);requireTrue(r.kind==="user_assumption");const date=day(r.asOfDate);requireTrue(date<=confirmedDay);
 return {kind:"user_assumption",reference:text(r.reference,200),asOfDate:date}
}
function key(v:unknown){const s=text(v,80);requireTrue(/^[a-z0-9][a-z0-9_.:-]*$/.test(s));return s}
function unit(v:unknown){const s=text(v,40);requireTrue(/^[a-z0-9][a-z0-9 _./-]*$/.test(s));return s}
function lines<T>(v:unknown,parse:(x:unknown)=>T):ConfirmedLines<T>|null{
 if(v===null)return null;const r=obj(v,["scopeComplete","lines","zeroReason"]);requireTrue(r.scopeComplete===true&&Array.isArray(r.lines)&&r.lines.length<=500);
 const rows=r.lines.map(parse);
 const reason=rows.length===0?text(r.zeroReason,200):null;requireTrue(rows.length===0||r.zeroReason===null);
 return {scopeComplete:true,lines:rows,zeroReason:reason}
}
function assumed(v:unknown,date:string):AssumedCost|null{
 if(v===null)return null;const r=obj(v,["basis","toDateUSD","remainingUSD","source"]);requireTrue(r.basis==="user_assumed_not_recorded");
 return {basis:"user_assumed_not_recorded",toDateUSD:money(decimal(r.toDateUSD,2,14)),remainingUSD:money(decimal(r.remainingUSD,2,14)),source:source(r.source,date)}
}
function scenarioInput(v:unknown):PlanningScenarioInput{
 const r=obj(v,["contractVersion","mode","currency","scope","scenarioId","baselineAsOf","baselineFingerprint","confirmedAt","noOverlapConfirmed","directScopeConfirmed","material","labor","equipmentOther","overhead"]);
 requireTrue(r.contractVersion==="1"&&r.mode==="explicit_transient_scenario"&&r.currency==="USD"&&r.noOverlapConfirmed===true&&typeof r.directScopeConfirmed==="boolean");
 requireTrue(typeof r.baselineFingerprint==="string"&&hash.test(r.baselineFingerprint));
 const confirmedAt=timestamp(r.confirmedAt),baselineAsOf=timestamp(r.baselineAsOf);requireTrue(confirmedAt>=baselineAsOf);
 const date=confirmedAt.slice(0,10),seen=new Set<string>();
 function distinct(v:unknown){const k=key(v);requireTrue(!seen.has(k));seen.add(k);return k}
 const material=lines(r.material,v=>{const x=obj(v,["key","quantity","unit","rateUnit","unitRateUSD","source"]),u=unit(x.unit),ru=unit(x.rateUnit);requireTrue(u===ru);
  const q=decimal(x.quantity,6,14);requireTrue(q>0n);
  return {key:distinct(x.key),quantity:fixed(q,6),unit:u,rateUnit:ru,unitRateUSD:fixed(decimal(x.unitRateUSD,6,14),6),source:source(x.source,date)}});
 const labor=lines(r.labor,v=>{const x=obj(v,["key","hours","hourlyRateUSD","source"]),h=decimal(x.hours,6,10);requireTrue(h>0n);
  return {key:distinct(x.key),hours:fixed(h,6),hourlyRateUSD:money(decimal(x.hourlyRateUSD,2,10)),source:source(x.source,date)}});
 return {contractVersion:"1",mode:"explicit_transient_scenario",currency:"USD",scope:scope(r.scope),scenarioId:id(r.scenarioId),baselineAsOf,baselineFingerprint:r.baselineFingerprint,confirmedAt,noOverlapConfirmed:true,directScopeConfirmed:r.directScopeConfirmed,material,labor,equipmentOther:assumed(r.equipmentOther,date),overhead:assumed(r.overhead,date)}
}
function domainETC<T>(rows:ConfirmedLines<T>|null,product:(x:T)=>bigint,den:bigint):bigint|null{
 if(rows===null)return null;
 // Aggregate exact line products; round once per domain to cents.
 return bounded(round(rows.lines.reduce((a,x)=>a+product(x),0n),den))
}
function domainCost(m:Metric,b:Metric,etc:bigint|null,reconciled:boolean){
 const actual=amount(m),v=budget(b);
 const eac=etc===null?na("ASSUMPTION_NOT_PROVIDED"):!reconciled?na("COMMERCIAL_NOT_RECONCILED"):actual===null?na("INCOMPLETE_RECORDED_SOURCE"):av(bounded(actual+etc),"recorded_plus_scenario");
 const variance=eac.state!=="available"?na(eac.reason):v===null?na("COMPARABLE_BUDGET_UNAVAILABLE"):av(v-baseCents(eac.amountUSD),"budget_minus_scenario_cost");
 return {recorded:m,remaining:etc===null?na("ASSUMPTION_NOT_PROVIDED"):av(etc,"scenario_assumption"),eac,variance}
}
export async function calculateFinancialScenario(expectedScope:unknown,detail:unknown,rawScenario:unknown){
 let s:PlanningScope;try{s=scope(expectedScope)}catch{throw new PlanningContractError("SCOPE_MISMATCH")}
 const input=scenarioInput(rawScenario);if(!sameScope(s,input.scope))throw new PlanningContractError("SCOPE_MISMATCH");
 const b=await baseline(s,detail);
 if(input.baselineFingerprint!==b.baselineFingerprint||input.baselineAsOf!==b.asOf)throw new PlanningContractError("STALE_BASELINE");
 if(["completed","cancelled"].includes(b.project.status))throw new PlanningContractError("SCENARIO_PROJECT_NOT_OPEN");
 const matched=b.commercial.reconciliation==="matched",materialETC=domainETC(input.material,x=>decimal(x.quantity,6,14)*decimal(x.unitRateUSD,6,14),10n**10n),
 laborETC=domainETC(input.labor,x=>decimal(x.hours,6,10)*decimal(x.hourlyRateUSD,2,10),10n**6n);
 const material=domainCost(b.recorded.material,b.planned.material,materialETC,matched),labor=domainCost(b.recorded.labor,b.planned.labor,laborETC,matched);
 const other=input.equipmentOther,otherBudget=budget(b.planned.equipmentOther);
 const otherEAC=other===null?na("ASSUMPTION_NOT_PROVIDED"):!matched?na("COMMERCIAL_NOT_RECONCILED"):av(baseCents(other.toDateUSD)+baseCents(other.remainingUSD),"scenario_assumption");
 const equipmentOther={recorded:b.recorded.otherActual,assumedToDate:other===null?na("ASSUMPTION_NOT_PROVIDED"):av(baseCents(other.toDateUSD),"scenario_assumption"),remaining:other===null?na("ASSUMPTION_NOT_PROVIDED"):av(baseCents(other.remainingUSD),"scenario_assumption"),eac:otherEAC,variance:otherEAC.state!=="available"?na(otherEAC.reason):otherBudget===null?na("COMPARABLE_BUDGET_UNAVAILABLE"):av(otherBudget-baseCents(otherEAC.amountUSD),"budget_minus_scenario_cost")};
 const eacs=[material.eac,labor.eac,equipmentOther.eac],all=eacs.every(x=>x.state==="available");
 const directEAC=!matched?na("COMMERCIAL_NOT_RECONCILED"):!input.directScopeConfirmed?na("DIRECT_SCOPE_NOT_CONFIRMED"):!all?na("INCOMPLETE_DIRECT_COST_BASIS"):av(eacs.reduce((n,x)=>n+(x.state==="available"?baseCents(x.amountUSD):0n),0n),"scenario_direct_cost");
 const directETC=!input.directScopeConfirmed?na("DIRECT_SCOPE_NOT_CONFIRMED"):materialETC===null||laborETC===null||other===null?na("INCOMPLETE_DIRECT_COST_BASIS"):av(materialETC+laborETC+baseCents(other.remainingUSD),"scenario_assumption");
 const totalBudget=b.planned.revisedDirectBudget===null?null:baseCents(b.planned.revisedDirectBudget);
 const directVariance=directEAC.state!=="available"?na(directEAC.reason):totalBudget===null?na("COMPARABLE_BUDGET_UNAVAILABLE"):av(totalBudget-baseCents(directEAC.amountUSD),"budget_minus_scenario_cost");
 const commercial=matched&&b.commercial.derivedValue!==null?baseCents(b.commercial.derivedValue):null;
 const contribution=directEAC.state!=="available"?na(directEAC.reason):commercial===null?na("COMMERCIAL_NOT_RECONCILED"):av(commercial-baseCents(directEAC.amountUSD),"scenario_direct_contribution");
 const ratio:Ratio=contribution.state!=="available"?{state:"unavailable",reason:contribution.reason}:commercial===null||commercial<=0n?{state:"unavailable",reason:"NO_POSITIVE_COMMERCIAL_VALUE"}:{state:"available",percent:fixed(bounded(round(baseCents(contribution.amountUSD)*10000n,commercial)),2),basis:"scenario_direct_contribution_percent"};
 const overhead=input.overhead,overheadAmount=overhead===null?na("OVERHEAD_NOT_PROVIDED"):av(baseCents(overhead.toDateUSD)+baseCents(overhead.remainingUSD),"scenario_assumption");
 const directPlusAssumedOverhead=directEAC.state!=="available"?na(directEAC.reason):overheadAmount.state!=="available"?na(overheadAmount.reason):av(baseCents(directEAC.amountUSD)+baseCents(overheadAmount.amountUSD),"scenario_with_assumed_overhead");
 const warnings:PlanningWarning[]=[...b.warnings];
 for(const [domain,x,v] of [["material",material.eac,budget(b.planned.material)],["labor",labor.eac,budget(b.planned.labor)],["equipmentOther",equipmentOther.eac,otherBudget],["direct",directEAC,totalBudget]] as const)
  if(x.state==="available"&&v!==null&&baseCents(x.amountUSD)>v)warnings.push({code:"SCENARIO_EAC_ABOVE_BUDGET",domain,basis:"scenario_assumption",amountUSD:x.amountUSD,budgetUSD:money(v)});
 if(directEAC.state!=="available")warnings.push({code:"SCENARIO_DIRECT_COST_INCOMPLETE",domain:"direct",basis:"readiness"});
 return {contractVersion:"1" as const,mode:"explicit_transient_scenario" as const,currency:"USD" as const,scope:s,baselineAsOf:b.asOf,baselineFingerprint:b.baselineFingerprint,scenarioId:input.scenarioId,confirmedAt:input.confirmedAt,assumptions:input,
 material,labor,equipmentOther,direct:{remaining:directETC,eac:directEAC,variance:directVariance,contribution,contributionPercent:ratio},
 overhead:{assumedTotal:overheadAmount,directPlusAssumedOverhead},warnings,associatedPurchaseExposureIncluded:false as const,automaticForecast:na("NO_VALIDATED_REMAINING_WORK"),accountingProfit:na("NO_ACCOUNTING_PROFIT_SOURCE"),postingEnabled:false as const,persistenceEnabled:false as const}
}
