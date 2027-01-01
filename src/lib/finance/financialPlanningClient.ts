// Browser-only read projection. No calculation of financial results, DB, storage or posting.
import type {PlanningScenarioInput,PlanningScope} from './financialPlanning';
import {formatProjectUSD,type Deps} from './projectPerformanceClient';
type Row=Record<string,unknown>;
const bad=():never=>{throw Error('Invalid planning data')};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const asObject=(v:unknown):Row=>v&&typeof v==='object'&&!Array.isArray(v)?v as Row:bad();
const text=(v:unknown,max=200)=>typeof v==='string'&&v.length>0&&v.length<=max?v:bad();
const id=(v:unknown)=>typeof v==='string'&&uuid.test(v)?v:bad();
const fingerprint=(v:unknown)=>typeof v==='string'&&hash.test(v)?v:bad();
const bool=(v:unknown)=>typeof v==='boolean'?v:bad();
const one=<T extends string>(v:unknown,items:readonly T[]):T=>typeof v==='string'&&items.includes(v as T)?v as T:bad();
const money=(v:unknown)=>typeof v==='string'&&/^-?(0|[1-9]\d{0,35})\.\d{2}$/.test(v)&&v!=='-0.00'?v:bad();
const nullableMoney=(v:unknown)=>v===null?null:money(v);
const count=(v:unknown)=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=10000?v:bad();
const arr=<T>(v:unknown,max:number,fn:(x:unknown,i:number)=>T):T[]=>Array.isArray(v)&&v.length<=max?v.map(fn):bad();
const ts=(v:unknown)=>{const s=text(v,27);if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(s))return bad();const t=s.slice(0,23)+'Z',d=new Date(t);if(!Number.isFinite(d.getTime())||d.toISOString()!==t)return bad();return s};
function matchScope(v:unknown,s:PlanningScope){const r=asObject(v);if(id(r.workspaceId)!==s.workspaceId||id(r.projectId)!==s.projectId)return bad();return {...s}}
const reasons=['NO_VALIDATED_REMAINING_WORK','ASSUMPTION_NOT_PROVIDED','INCOMPLETE_RECORDED_SOURCE','COMMERCIAL_NOT_RECONCILED','DIRECT_SCOPE_NOT_CONFIRMED','INCOMPLETE_DIRECT_COST_BASIS','COMPARABLE_BUDGET_UNAVAILABLE','NO_POSITIVE_COMMERCIAL_VALUE','NO_AUTHORIZED_OTHER_ACTUAL_SOURCE','OVERHEAD_NOT_PROVIDED','NO_ACCOUNTING_PROFIT_SOURCE'] as const;
const warningCodes=['COMMERCIAL_MISMATCH','COMMERCIAL_UNAVAILABLE','REVISED_DIRECT_BUDGET_UNAVAILABLE','RECORDED_SOURCE_INCOMPLETE','RECORDED_COST_ABOVE_BUDGET','KNOWN_SUBTOTAL_ABOVE_BUDGET','OTHER_ACTUAL_UNAVAILABLE','NO_VALIDATED_REMAINING_WORK','ALLOCATION_INACTIVE','PROJECT_ON_HOLD','PROJECT_NOT_OPEN_FOR_SCENARIO','SCENARIO_EAC_ABOVE_BUDGET','SCENARIO_DIRECT_COST_INCOMPLETE'] as const;
const domains=['material','labor','equipmentOther','direct','overhead','commercial','project','purchasing'] as const;
function warnings(v:unknown){return arr(v,40,x=>{const r=asObject(x);return {code:one(r.code,warningCodes),domain:one(r.domain,domains),basis:one(r.basis,['recorded_source','scenario_assumption','readiness'] as const),amount:r.amountUSD===undefined?null:money(r.amountUSD),budget:r.budgetUSD===undefined?null:money(r.budgetUSD)}})}
function unavailable(v:unknown,reason:string){const r=asObject(v);if(r.state!=='unavailable'||r.reason!==reason)return bad()}
function metric(v:unknown,basis:string,signed=false){
 const r=asObject(v),c=asObject(r.coverage),state=one(r.state,['complete','partial','unavailable'] as const);
 if(r.currency!=='USD'||r.basis!==basis)return bad();
 const coverage={eligible:count(c.eligible),known:count(c.known),unknown:count(c.unknown),invalid:count(c.invalid),sourceComplete:bool(c.sourceComplete)};
 if(coverage.eligible!==coverage.known+coverage.unknown+coverage.invalid)return bad();
 const value=state==='complete'?money(r.amount):state==='partial'?money(r.knownSubtotal):null;
 if(value!==null&&!signed&&value.startsWith('-'))return bad();
 if(state==='complete'&&(!coverage.sourceComplete||coverage.unknown||coverage.invalid)||state==='partial'&&!coverage.known||state==='unavailable'&&coverage.known)return bad();
 return {state,value,coverage};
}
function ready(v:unknown){
 const r=asObject(v);
 if(r.equipmentOtherActualAvailable!==false||r.overheadActualAvailable!==false||r.validatedRemainingWorkAvailable!==false||r.reliability!=='evidence_coverage_not_probability')return bad();
 return {projectOpen:bool(r.projectOpen),commercialReconciled:bool(r.commercialReconciled),comparableDirectBudget:bool(r.comparableDirectBudget),scenarioPossible:bool(r.scenarioPossible)};
}
export function parsePlanningBaseline(v:unknown,s:PlanningScope){
 const r=asObject(v),b=asObject(r.baseline),p=asObject(b.project),c=asObject(b.commercial),pl=asObject(b.planned),op=asObject(b.recorded),po=asObject(b.purchasing);
 if(r.contractVersion!=='1'||r.mode!=='planning_service_read_only'||r.postingEnabled!==false||r.persistenceEnabled!==false||r.confirmationWindowSeconds!==900||r.maximumScenarios!==5||b.contractVersion!=='1'||b.mode!=='operational_planning_read_only'||b.currency!=='USD'||b.postingEnabled!==false||po.includedInForecast!==false)return bad();
 matchScope(b.scope,s);if(id(p.id)!==s.projectId)return bad();
 unavailable(b.automaticForecast,'NO_VALIDATED_REMAINING_WORK');unavailable(b.accountingProfit,'NO_ACCOUNTING_PROFIT_SOURCE');unavailable(op.otherActual,'NO_AUTHORIZED_OTHER_ACTUAL_SOURCE');unavailable(po.projectAllocatedExposure,'FINANCE_ALLOCATION_INACTIVE');
 const material=metric(op.material,'net_issued_material_at_captured_cost'),labor=metric(op.labor,'reviewed_elapsed_time_at_effective_internal_rate'),purchase=metric(po.associatedLineExposure,'associated_open_po_line_face_value_not_allocated');
 const reconciliation=one(c.reconciliation,['matched','mismatch','unavailable'] as const),commercial=nullableMoney(c.derivedValue),recordedValue=nullableMoney(c.recordedValue),budget=nullableMoney(pl.revisedDirectBudget),readiness=ready(r.readiness);
 const status=one(p.status,['planning','active','on_hold','completed','cancelled'] as const);
 if(reconciliation==='matched'&&(commercial===null||commercial!==recordedValue)||readiness.commercialReconciled!==(reconciliation==='matched')||readiness.comparableDirectBudget!==(budget!==null)||readiness.projectOpen!==!['completed','cancelled'].includes(status)||readiness.scenarioPossible!==(readiness.projectOpen&&readiness.commercialReconciled&&material.state==='complete'&&labor.state==='complete'))return bad();
 return {scope:{...s},project:{name:text(p.name),reference:text(p.reference,30),status},asOf:ts(b.asOf),baselineFingerprint:fingerprint(b.baselineFingerprint),commercial,reconciliation,budget,material,labor,purchase,readiness,warnings:warnings(b.warnings)};
}
export type PlanningBaseline=ReturnType<typeof parsePlanningBaseline>;
function resultAmount(v:unknown,basis:string){
 const r=asObject(v);
 if(r.state==='unavailable')return {value:null,reason:one(r.reason,reasons)};
 if(r.state!=='available'||r.basis!==basis)return bad();
 return {value:money(r.amountUSD),reason:null}
}
function ratio(v:unknown){const r=asObject(v);if(r.state==='unavailable')return {value:null,reason:one(r.reason,reasons)};if(r.state!=='available'||r.basis!=='scenario_direct_contribution_percent')return bad();return {value:money(r.percent),reason:null}}
function delta(v:unknown,key:'deltaUSD'|'deltaPercentagePoints'){const r=asObject(v);if(r.state==='unavailable'&&r.reason==='INCOMPLETE_COMPARABLE_SCENARIOS')return null;if(r.state!=='available')return bad();return money(r[key])}
export type ComparisonRequest={contractVersion:'1';mode:'compare_transient_scenarios';referenceScenarioId:string;scenarios:PlanningScenarioInput[]};
export function parsePlanningResult(v:unknown,s:PlanningScope,request:ComparisonRequest){
 const r=asObject(v),first=request.scenarios[0];
 if(!first||r.contractVersion!=='1'||r.mode!=='transient_scenario_comparison'||r.currency!=='USD'||r.postingEnabled!==false||r.persistenceEnabled!==false||r.procurementExposureIncluded!==false||r.referenceScenarioId!==request.referenceScenarioId)return bad();
 matchScope(r.scope,s);unavailable(r.automaticForecast,'NO_VALIDATED_REMAINING_WORK');unavailable(r.accountingProfit,'NO_ACCOUNTING_PROFIT_SOURCE');
 const anchor=ts(r.confirmedBaselineAsOf),current=ts(r.currentSourceAsOf),f=fingerprint(r.confirmedBaselineFingerprint),currentFingerprint=fingerprint(r.currentSourceFingerprint);
 if(anchor!==first.baselineAsOf||f!==first.baselineFingerprint||current<anchor||Date.parse(current)-Date.parse(anchor)>900001||r.baselineMatch!==(anchor===current?'exact_snapshot':'canonical_values_and_evidence_unchanged')||(anchor===current&&f!==currentFingerprint))return bad();
 const scenarios=arr(r.scenarios,5,(v,i)=>{
  const x=asObject(v),input=request.scenarios[i];if(!input||x.contractVersion!=='1'||x.mode!=='explicit_transient_scenario'||x.currency!=='USD'||x.scenarioId!==input.scenarioId||x.baselineAsOf!==anchor||x.baselineFingerprint!==f||x.confirmedAt!==input.confirmedAt||x.postingEnabled!==false||x.persistenceEnabled!==false||x.associatedPurchaseExposureIncluded!==false)return bad();
  matchScope(x.scope,s);unavailable(x.automaticForecast,'NO_VALIDATED_REMAINING_WORK');unavailable(x.accountingProfit,'NO_ACCOUNTING_PROFIT_SOURCE');
  const d=asObject(x.direct),m=asObject(x.material),l=asObject(x.labor),o=asObject(x.equipmentOther),h=asObject(x.overhead);
  return {id:id(x.scenarioId),remaining:resultAmount(d.remaining,'scenario_assumption'),eac:resultAmount(d.eac,'scenario_direct_cost'),variance:resultAmount(d.variance,'budget_minus_scenario_cost'),contribution:resultAmount(d.contribution,'scenario_direct_contribution'),percent:ratio(d.contributionPercent),material:resultAmount(m.eac,'recorded_plus_scenario'),labor:resultAmount(l.eac,'recorded_plus_scenario'),other:resultAmount(o.eac,'scenario_assumption'),overhead:resultAmount(h.directPlusAssumedOverhead,'scenario_with_assumed_overhead'),warnings:warnings(x.warnings)};
 });
 const differences=arr(r.comparisons,5,(v,i)=>{const x=asObject(v);if(x.scenarioId!==request.scenarios[i]?.scenarioId||x.referenceScenarioId!==request.referenceScenarioId||x.basis!=='scenario_minus_reference')return bad();return {id:id(x.scenarioId),eac:delta(x.directEAC,'deltaUSD'),variance:delta(x.budgetVariance,'deltaUSD'),contribution:delta(x.directContribution,'deltaUSD'),percent:delta(x.contributionPercentagePoints,'deltaPercentagePoints')}});
 if(scenarios.length!==request.scenarios.length||differences.length!==scenarios.length)return bad();
 const readiness=arr(r.scenarioReadiness,5,(v,i)=>{const x=asObject(v),a=scenarios[i];if(!a||x.scenarioId!==a.id||x.classification!=='assumption_based_not_actual_or_prediction'||x.directEACAvailable!==(a.eac.value!==null)||x.contributionAvailable!==(a.contribution.value!==null)||x.budgetVarianceAvailable!==(a.variance.value!==null))return bad();
  const risk=one(x.risk,['not_assessed','projected_overrun','no_projected_overrun'] as const);if(risk!==(a.variance.value===null?'not_assessed':a.variance.value.startsWith('-')?'projected_overrun':'no_projected_overrun'))return bad();return {id:a.id,risk}});
 if(readiness.length!==scenarios.length)return bad();
 return {anchor,current,reference:request.referenceScenarioId,scenarios,differences,readiness};
}
export type PlanningResult=ReturnType<typeof parsePlanningResult>;
export type Identity={userId:string;role:'owner'|'admin'};
export type Failure='signedOut'|'bindingRequired'|'forbidden'|'workspaceChanged'|'notFound'|'sourceLimit'|'stale'|'invalid'|'error';
export class PlanningClientError extends Error{constructor(readonly kind:Failure){super(kind)}}
const deny=(kind:Failure):never=>{throw new PlanningClientError(kind)};
export async function guardPlanning(deps:Deps,w:string,signal:AbortSignal,expected?:Identity){
 signal.throwIfAborted();const x=await deps.readWorkspaceInfo(signal);signal.throwIfAborted();
 if(!x)return deny('signedOut');if(!x.selectionBound)return deny('bindingRequired');if(x.current?.id.toLowerCase()!==w)return deny('workspaceChanged');
 if(x.current.role!=='owner'&&x.current.role!=='admin')return deny('forbidden');
 const identity:Identity={userId:id(x.userId.toLowerCase()),role:x.current.role};
 if(expected&&(identity.userId!==expected.userId||identity.role!==expected.role))return deny('workspaceChanged');return identity
}
export async function loadPlanning(deps:Deps,scope:PlanningScope,expected:Identity,signal:AbortSignal,request?:ComparisonRequest){
 id(scope.workspaceId);id(scope.projectId);const identity=await guardPlanning(deps,scope.workspaceId,signal,expected);
 const res=await deps.send('/api/finance/planning?'+new URLSearchParams(scope),{method:request?'POST':'GET',...(request?{headers:{'Content-Type':'application/json'},body:JSON.stringify(request)}:{}),credentials:'same-origin',redirect:'error',cache:'no-store',signal});signal.throwIfAborted();
 if(!res.ok){const body=await res.json().catch(()=>null);signal.throwIfAborted();const code=body?.error?.code;
  if(res.status===401)return deny('signedOut');if(res.status===403)return deny('forbidden');if(res.status===404)return deny('notFound');
  if(res.status===409)return deny(['BASELINE_CHANGED','BASELINE_EXPIRED','STALE_BASELINE','SCENARIO_PROJECT_NOT_OPEN'].includes(code)?'stale':code==='WORKSPACE_BIND_REQUIRED'?'bindingRequired':'error');
  if(res.status===503&&code==='FINANCE_SOURCE_LIMIT')return deny('sourceLimit');if([400,413,415,408].includes(res.status))return deny('invalid');return deny('error')}
 const raw=await res.json();signal.throwIfAborted();const data=request?parsePlanningResult(raw,scope,request):parsePlanningBaseline(raw,scope);
 await guardPlanning(deps,scope.workspaceId,signal,identity);signal.throwIfAborted();return data
}
export const formatPlanningMoney=(value:string|null)=>value===null?'Unavailable':formatProjectUSD(value);
export type DraftLine={id:string;quantity:string;unit:string;rate:string};
export type DraftDomain={mode:'missing'|'zero'|'lines';reason:string;lines:DraftLine[]};
export type DraftCost={enabled:boolean;toDate:string;remaining:string};
export type Draft={id:string;name:string;reference:string;date:string;material:DraftDomain;labor:DraftDomain;other:DraftCost;overhead:DraftCost;noOverlap:boolean;directScope:boolean};
export const newLine=():DraftLine=>({id:crypto.randomUUID(),quantity:'',unit:'',rate:''});
export function newDraft(name:string):Draft{
 const domain=():DraftDomain=>({mode:'missing',reason:'',lines:[newLine()]});const cost=():DraftCost=>({enabled:false,toDate:'',remaining:''});
 return {id:crypto.randomUUID(),name,reference:'',date:'',material:domain(),labor:domain(),other:cost(),overhead:cost(),noOverlap:false,directScope:false}
}
function decimalInput(v:string,whole:number,places:number,positive=false){
 if(!new RegExp('^(0|[1-9]\\d{0,'+(whole-1)+'})(?:\\.\\d{1,'+places+'})?$').test(v)||positive&&!/[1-9]/.test(v))throw Error('Enter a valid nonnegative decimal (positive quantity or hours).');return v
}
export function buildComparison(b:PlanningBaseline,drafts:Draft[],reference:string,confirmedAt:string):ComparisonRequest{
 if(!drafts.length||drafts.length>5||new Set(drafts.map(d=>d.id)).size!==drafts.length||!drafts.some(d=>d.id===reference))throw Error('Select a valid reference scenario.');
 ts(confirmedAt);if(confirmedAt<b.asOf||Date.parse(confirmedAt)-Date.parse(b.asOf)>900000)throw Error('Refresh the financial baseline before confirming.');
 const scenarios=drafts.map(d=>{
  if(!d.noOverlap)throw Error(d.name+': confirm that assumptions do not overlap.');
  const needed=d.material.mode==='lines'||d.labor.mode==='lines'||d.other.enabled||d.overhead.enabled;
  if(needed&&(!d.reference.trim()||d.reference.trim().length>200||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d.date)||d.date>confirmedAt.slice(0,10)||!Number.isFinite(Date.parse(d.date+'T00:00:00Z'))||new Date(d.date+'T00:00:00Z').toISOString().slice(0,10)!==d.date))throw Error(d.name+': supply a valid assumption reference and source date.');
  const source={kind:'user_assumption' as const,reference:d.reference.trim(),asOfDate:d.date};
  const lines=<T>(x:DraftDomain,map:(a:DraftLine)=>T)=>{
   if(x.mode==='missing')return null;if(x.mode==='zero'){if(!x.reason.trim())throw Error(d.name+': explain the confirmed zero remaining work.');return {scopeComplete:true as const,lines:[],zeroReason:x.reason.trim()}}
   if(!x.lines.length||x.lines.length>25)throw Error('Add 1–25 assumption lines.');return {scopeComplete:true as const,lines:x.lines.map(map),zeroReason:null}
  };
  const cost=(x:DraftCost)=>x.enabled?{basis:'user_assumed_not_recorded' as const,toDateUSD:decimalInput(x.toDate,14,2),remainingUSD:decimalInput(x.remaining,14,2),source}:null;
  return {contractVersion:'1' as const,mode:'explicit_transient_scenario' as const,currency:'USD' as const,scope:b.scope,scenarioId:id(d.id),baselineAsOf:b.asOf,baselineFingerprint:b.baselineFingerprint,confirmedAt,noOverlapConfirmed:true as const,directScopeConfirmed:d.directScope,
   material:lines(d.material,a=>{const unit=a.unit.trim().toLowerCase();if(!/^[a-z0-9][a-z0-9 _./-]{0,39}$/.test(unit))throw Error('Enter a material unit.');return {key:'m-'+a.id,quantity:decimalInput(a.quantity,14,6,true),unit,rateUnit:unit,unitRateUSD:decimalInput(a.rate,14,6),source}}),
   labor:lines(d.labor,a=>({key:'l-'+a.id,hours:decimalInput(a.quantity,10,6,true),hourlyRateUSD:decimalInput(a.rate,10,2),source})),equipmentOther:cost(d.other),overhead:cost(d.overhead)}
 });
 return {contractVersion:'1',mode:'compare_transient_scenarios',referenceScenarioId:reference,scenarios}
}
