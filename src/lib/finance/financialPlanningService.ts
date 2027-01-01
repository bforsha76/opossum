// FIN.5D server-internal composition candidate. No database, routes, persistence or authority grant.
// The loader MUST be constructed by a trusted server adapter using authorizedProjectDetail.
// Never construct it from a client-supplied detail or role; FIN.5E qualifies that boundary.
import {parseDetail,type Detail} from './projectPerformanceClient';
import {describeFinancialPlanning,calculateFinancialScenario,PlanningContractError,type PlanningScope} from './financialPlanning';

type Baseline=Awaited<ReturnType<typeof describeFinancialPlanning>>;
type Scenario=Awaited<ReturnType<typeof calculateFinancialScenario>>;
export type PlanningDetailLoader=(scope:Readonly<PlanningScope>)=>Promise<unknown>;
export const PLANNING_WINDOW_SECONDS=900;
export const MAX_PLANNING_SCENARIOS=5;
export class PlanningServiceError extends Error {
 constructor(readonly code:'INVALID_SCOPE'|'INVALID_REQUEST'|'SOURCE_UNAVAILABLE'|'INVALID_SOURCE'|'BASELINE_EXPIRED'|'BASELINE_CHANGED'|'INVALID_CONFIRMATION'|'COMPARISON_LIMIT'){super(code);this.name='PlanningServiceError'}
}
const fail=(code:PlanningServiceError['code']):never=>{throw new PlanningServiceError(code)};
type Row=Record<string,unknown>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hash=/^[0-9a-f]{64}$/;
function exact(v:unknown,keys:string[]):Row{
 if(!v||typeof v!=='object'||Array.isArray(v))return fail('INVALID_REQUEST');
 const r=v as Row;if(Object.keys(r).length!==keys.length||keys.some(k=>!Object.hasOwn(r,k)))return fail('INVALID_REQUEST');return r
}
function id(v:unknown):string{if(typeof v!=='string'||!uuid.test(v))return fail('INVALID_REQUEST');return v}
function scope(v:unknown):PlanningScope{try{const r=exact(v,['workspaceId','projectId']);return {workspaceId:id(r.workspaceId),projectId:id(r.projectId)}}catch{return fail('INVALID_SCOPE')}}
function ts(v:unknown):string{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(v))return fail('INVALID_REQUEST');
 const ms=v.slice(0,23)+'Z',d=new Date(ms);if(!Number.isFinite(d.getTime())||d.toISOString()!==ms)return fail('INVALID_REQUEST');return v
}
function micros(t:string){return BigInt(Date.parse(t.slice(0,23)+'Z'))*1000n+BigInt(t.slice(23,26))}
function clonedRequest(raw:unknown):unknown{
 // Bounded defensive copy of JSON-like input before the asynchronous read. HTTP byte limit is a separate FIN.5E gate.
 let nodes=0,chars=0;
 function copy(v:unknown,depth:number):unknown{
  if(++nodes>60000||depth>12)return fail('COMPARISON_LIMIT');
  if(v===null||typeof v==='boolean')return v;
  if(typeof v==='string'){chars+=v.length;if(v.length>2000||chars>750000)return fail('COMPARISON_LIMIT');return v}
  if(Array.isArray(v)){if(v.length>500)return fail('COMPARISON_LIMIT');return Array.from(v,x=>copy(x,depth+1))}
  if(v&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)){
   const keys=Object.keys(v);if(keys.length>20)return fail('COMPARISON_LIMIT');
   const r:Row=Object.create(null);for(const k of keys){if(k.length>80)return fail('COMPARISON_LIMIT');const d=Object.getOwnPropertyDescriptor(v,k);if(!d||!('value' in d))return fail('INVALID_REQUEST');r[k]=copy(d.value,depth+1)}return r
  }
  return fail('INVALID_REQUEST')
 }
 return copy(raw,0)
}
function request(s:PlanningScope,raw:unknown){
 const r=exact(clonedRequest(raw),['contractVersion','mode','referenceScenarioId','scenarios']);
 if(r.contractVersion!=='1'||r.mode!=='compare_transient_scenarios'||!Array.isArray(r.scenarios)||r.scenarios.length<1||r.scenarios.length>MAX_PLANNING_SCENARIOS)return fail('INVALID_REQUEST');
 const reference=id(r.referenceScenarioId),seen=new Set<string>();let anchor:string|undefined,fingerprint:string|undefined;
 for(const value of r.scenarios){
  const x=exact(value,['contractVersion','mode','currency','scope','scenarioId','baselineAsOf','baselineFingerprint','confirmedAt','noOverlapConfirmed','directScopeConfirmed','material','labor','equipmentOther','overhead']);
  const sc=scope(x.scope),key=id(x.scenarioId),t=ts(x.baselineAsOf),confirmed=ts(x.confirmedAt);
  if(sc.workspaceId!==s.workspaceId||sc.projectId!==s.projectId||seen.has(key)||typeof x.baselineFingerprint!=='string'||!hash.test(x.baselineFingerprint))return fail('INVALID_REQUEST');
  if(confirmed<t)return fail('INVALID_CONFIRMATION');
  if(anchor!==undefined&&(anchor!==t||fingerprint!==x.baselineFingerprint))return fail('INVALID_REQUEST');
  anchor=t;fingerprint=x.baselineFingerprint;seen.add(key)
 }
 if(!seen.has(reference)||anchor===undefined||fingerprint===undefined)return fail('INVALID_REQUEST');
 return {reference,anchor,fingerprint,scenarios:r.scenarios as Row[]}
}
async function read(loader:PlanningDetailLoader,s:PlanningScope){
 // Adapter errors are opaque here; FIN.5E will map known auth failures at the trusted boundary.
 let raw:unknown;try{raw=await loader(Object.freeze({...s}))}catch{return fail('SOURCE_UNAVAILABLE')}
 try{const d=parseDetail(raw,s.workspaceId,s.projectId),b=await describeFinancialPlanning(s,d);return {d,b}}catch{return fail('INVALID_SOURCE')}
}
function readiness(b:Baseline){
 const eligible=b.project.status!=='completed'&&b.project.status!=='cancelled';
 return {projectOpen:eligible,commercialReconciled:b.commercial.reconciliation==='matched',comparableDirectBudget:b.planned.revisedDirectBudget!==null,
  material:{state:b.recorded.material.state,coverage:b.recorded.material.coverage},labor:{state:b.recorded.labor.state,coverage:b.recorded.labor.coverage},
  equipmentOtherActualAvailable:false as const,overheadActualAvailable:false as const,validatedRemainingWorkAvailable:false as const,
  scenarioPossible:eligible&&b.commercial.reconciliation==='matched'&&b.recorded.material.state==='complete'&&b.recorded.labor.state==='complete',
  reliability:'evidence_coverage_not_probability' as const}
}
const max=10n**38n-1n;
function delta(a:string,b:string){
 const n=BigInt(a.replace('.',''))-BigInt(b.replace('.',''));
 if(n>max||n< -max)return fail('COMPARISON_LIMIT');
 const t=(n<0n?-n:n).toString().padStart(3,'0');return (n<0n?'-':'')+t.slice(0,-2)+'.'+t.slice(-2)
}
type Amount=Scenario['direct']['eac'];
function difference(a:Amount,b:Amount){
 if(a.state!=='available'||b.state!=='available')return {state:'unavailable' as const,reason:'INCOMPLETE_COMPARABLE_SCENARIOS' as const};
 return {state:'available' as const,deltaUSD:delta(a.amountUSD,b.amountUSD)}
}
function pct(a:Scenario['direct']['contributionPercent'],b:Scenario['direct']['contributionPercent']){
 if(a.state!=='available'||b.state!=='available')return {state:'unavailable' as const,reason:'INCOMPLETE_COMPARABLE_SCENARIOS' as const};
 return {state:'available' as const,deltaPercentagePoints:delta(a.percent,b.percent)}
}
function compare(a:Scenario,b:Scenario){
 return {scenarioId:a.scenarioId,referenceScenarioId:b.scenarioId,basis:'scenario_minus_reference' as const,
  materialEAC:difference(a.material.eac,b.material.eac),laborEAC:difference(a.labor.eac,b.labor.eac),equipmentOtherEAC:difference(a.equipmentOther.eac,b.equipmentOther.eac),
  directRemaining:difference(a.direct.remaining,b.direct.remaining),directEAC:difference(a.direct.eac,b.direct.eac),budgetVariance:difference(a.direct.variance,b.direct.variance),
  directContribution:difference(a.direct.contribution,b.direct.contribution),contributionPercentagePoints:pct(a.direct.contributionPercent,b.direct.contributionPercent),
  directPlusAssumedOverhead:difference(a.overhead.directPlusAssumedOverhead,b.overhead.directPlusAssumedOverhead)}
}
function scenarioReadiness(x:Scenario){
 const i=x.assumptions;
 return {scenarioId:x.scenarioId,materialConfirmed:i.material!==null,laborConfirmed:i.labor!==null,equipmentOtherAssumed:i.equipmentOther!==null,overheadAssumed:i.overhead!==null,
  directScopeConfirmed:i.directScopeConfirmed,directEACAvailable:x.direct.eac.state==='available',contributionAvailable:x.direct.contribution.state==='available',
  budgetVarianceAvailable:x.direct.variance.state==='available',risk:x.direct.variance.state==='unavailable'?'not_assessed' as const:BigInt(x.direct.variance.amountUSD.replace('.',''))<0n?'projected_overrun' as const:'no_projected_overrun' as const,
  classification:'assumption_based_not_actual_or_prediction' as const}
}
// Reconstruct only the two timestamp fields from current validated FIN.4 data.
// FIN.5C verifies the exact prior hash; every other canonical field must match.
// This checks visible evidence equivalence, NOT historical authenticity or raw-row equivalence.
function reanchor(d:Detail,t:string):Detail{return {...d,asOf:t,item:{...d.item,performance:{...d.item.performance,asOf:t}}}}
export function createFinancialPlanningService(loader:PlanningDetailLoader){
 if(typeof loader!=='function')return fail('INVALID_REQUEST');
 return {
  async prepare(expectedScope:unknown){
   const s=scope(expectedScope),{b}=await read(loader,s);
   return {contractVersion:'1' as const,mode:'planning_service_read_only' as const,baseline:b,readiness:readiness(b),confirmationWindowSeconds:PLANNING_WINDOW_SECONDS,
    maximumScenarios:MAX_PLANNING_SCENARIOS,postingEnabled:false as const,persistenceEnabled:false as const}
  },
  async evaluate(expectedScope:unknown,input:unknown){
   const s=scope(expectedScope),req=request(s,input),{d,b}=await read(loader,s);
   const age=micros(b.asOf)-micros(req.anchor);
   if(age<0n)return fail('INVALID_CONFIRMATION');
   if(age>BigInt(PLANNING_WINDOW_SECONDS)*1000000n)return fail('BASELINE_EXPIRED');
   for(const x of req.scenarios)if(micros(ts(x.confirmedAt))>micros(b.asOf))return fail('INVALID_CONFIRMATION');
   const prior=reanchor(d,req.anchor),p=await describeFinancialPlanning(s,prior);
   if(p.baselineFingerprint!==req.fingerprint)return fail('BASELINE_CHANGED');
   const scenarios:Scenario[]=[];
   for(const x of req.scenarios){
    try{scenarios.push(await calculateFinancialScenario(s,prior,x))}catch(e){if(e instanceof PlanningContractError)throw e;return fail('INVALID_REQUEST')}
   }
   const ref=scenarios.find(x=>x.scenarioId===req.reference)!;
   return {contractVersion:'1' as const,mode:'transient_scenario_comparison' as const,currency:'USD' as const,scope:s,
    confirmedBaselineAsOf:req.anchor,confirmedBaselineFingerprint:req.fingerprint,currentSourceAsOf:b.asOf,currentSourceFingerprint:b.baselineFingerprint,
    baselineMatch:b.asOf===req.anchor?'exact_snapshot' as const:'canonical_values_and_evidence_unchanged' as const,
    referenceScenarioId:req.reference,readiness:readiness(b),scenarios,scenarioReadiness:scenarios.map(scenarioReadiness),
    comparisons:scenarios.map(x=>compare(x,ref)),automaticForecast:b.automaticForecast,accountingProfit:b.accountingProfit,
    postingEnabled:false as const,persistenceEnabled:false as const,procurementExposureIncluded:false as const}
  }
 }
}
