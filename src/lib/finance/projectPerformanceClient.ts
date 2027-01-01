// FIN.4F client-only response boundary. No server queries or raw evidence loaded.
import type {calculateProjectPerformance,Metric as ServerMetric} from './projectPerformance';
type WorkspaceInfo={userId:string;selectionBound:boolean;current:{id:string;role:string}|null};
type Performance=ReturnType<typeof calculateProjectPerformance>;
export type Metric=ServerMetric;
export type ProjectItem={project:{id:string;reference:string;name:string;status:string};performance:Performance};
export type Evidence={awards:{estimateId:string;revision:string}[];changes:{num:string;seq:string;state:string}[];material:{issueId:string;reservationId:string;returnIds:string[]}[];purchasing:{orderId:string;itemId:string}[];labor:{reviewedRecordedShiftCount:number}};
type Base={contractVersion:'1';mode:'operational_read_only';workspaceId:string;asOf:string};
export type Register=Base&{items:ProjectItem[];nextCursor:string|null};
export type Detail=Base&{item:ProjectItem&{evidence:Evidence}};
type Row=Record<string,unknown>;
const invalid=():never=>{throw Error('Invalid project Finance response')};
function obj(v:unknown,keys:readonly string[]):Row{if(!v||typeof v!=='object'||Array.isArray(v))return invalid();const r=v as Row;if(Object.keys(r).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(r,k)))return invalid();return r}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function id(v:unknown):string{if(typeof v!=='string'||!uuid.test(v))return invalid();return v}
function str(v:unknown,max:number):string{if(typeof v!=='string'||v.length>max||!v.trim())return invalid();return v}
function count(v:unknown):number{if(typeof v!=='number'||!Number.isInteger(v)||v<0||v>10000)return invalid();return v}
function decimal(v:unknown,signed=false):string{if(typeof v!=='string'||! /^-?(0|[1-9][0-9]{0,35})\.[0-9]{2}$/.test(v)||v==='-0.00'||(!signed&&v.startsWith('-')))return invalid();return v}
const cents=(v:string)=>BigInt(v.replace('.',''));
const money=(v:bigint)=>{const s=(v<0n?-v:v).toString().padStart(3,'0');return (v<0n?'-':'')+s.slice(0,-2)+'.'+s.slice(-2)};
export function formatProjectUSD(v:string){const d=decimal(v,true),negative=d.startsWith('-'),[w,c]=(negative?d.slice(1):d).split('.');return (negative?'-':'')+'$'+w.replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+c}
function timestamp(v:unknown):string{const s=str(v,27);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(s))return invalid();const ms=s.slice(0,23)+'Z',d=new Date(ms);if(!Number.isFinite(d.getTime())||d.toISOString()!==ms)return invalid();return s}
function arr<T>(v:unknown,max:number,fn:(v:unknown)=>T):T[]{if(!Array.isArray(v)||v.length>max)return invalid();return v.map(fn)}
function unique<T>(rows:T[],key:(row:T)=>string):T[]{const set=new Set<string>();for(const row of rows){const k=key(row);if(set.has(k))return invalid();set.add(k)}return rows}
const allowedIssues=new Set(['SOURCE_SCAN_INCOMPLETE','MISSING_CAPTURED_ISSUE_COST','INVALID_MATERIAL_LINEAGE_OR_COST','OPEN_SHIFT','UNREVIEWED_SHIFT','RATE_HISTORY_INCOMPLETE','MISSING_EFFECTIVE_LABOR_RATE','INVALID_REVIEWED_TIME','MISSING_PO_UNIT_COST','INVALID_OPEN_PO_LINE','AMBIGUOUS_MULTIPLE_AWARDS','NO_AWARD','INVALID_AWARD_SNAPSHOT','INVALID_APPROVED_CHANGE','NEGATIVE_REVISED_DOMAIN_BUDGET']);
function metric(v:unknown,basis:string,signed=false):Metric{
 if(!v||typeof v!=='object')return invalid();const state=(v as Row).state;
 if(state!=='complete'&&state!=='partial'&&state!=='unavailable')return invalid();
 const r=obj(v,['currency','basis','coverage','issues','state',...(state==='complete'?['amount']:state==='partial'?['knownSubtotal']:[])]);
 if(r.currency!=='USD'||r.basis!==basis)return invalid();
 const c=obj(r.coverage,['eligible','known','unknown','invalid','sourceComplete']);if(typeof c.sourceComplete!=='boolean')return invalid();
 const coverage={eligible:count(c.eligible),known:count(c.known),unknown:count(c.unknown),invalid:count(c.invalid),sourceComplete:c.sourceComplete};
 if(coverage.eligible!==coverage.known+coverage.unknown+coverage.invalid)return invalid();
 const issues=unique(arr(r.issues,20,x=>{const s=str(x,64);if(!allowedIssues.has(s))return invalid();return s}),x=>x);
 if(issues.includes('SOURCE_SCAN_INCOMPLETE')===coverage.sourceComplete)return invalid();
 const base={currency:'USD' as const,basis,coverage,issues};
 if(state==='complete'){if(issues.length||coverage.unknown||coverage.invalid||!coverage.sourceComplete)return invalid();const amount=decimal(r.amount,signed);if(!coverage.known&&amount!=='0.00')return invalid();return {...base,state,amount}}
 if(!issues.length)return invalid();
 if(state==='partial'){if(!coverage.known)return invalid();return {...base,state,knownSubtotal:decimal(r.knownSubtotal,signed)}}
 if(coverage.known)return invalid();return {...base,state};
}
const value=(m:Metric)=>m.state==='complete'?m.amount:null;
const known=(m:Metric)=>m.state==='complete'?m.amount:m.state==='partial'?m.knownSubtotal:null;
function unavailable<R extends string>(v:unknown,reason:R){const x=obj(v,['state','reason']);if(x.state!=='unavailable'||x.reason!==reason)return invalid();return {state:'unavailable' as const,reason}}
function performance(v:unknown,w:string,p:string,t:string,status:string):Performance{
 const r=obj(v,['contractVersion','mode','currency','scope','asOf','projectStatus','commercial','planned','operational','variance','purchasing','margin','forecast','postingEnabled']);
 const scope=obj(r.scope,['workspaceId','projectId']);
 if(r.contractVersion!=='1'||r.mode!=='operational_read_only'||r.currency!=='USD'||scope.workspaceId!==w||scope.projectId!==p||r.asOf!==t||r.projectStatus!==status||r.postingEnabled!==false)return invalid();
 const c=obj(r.commercial,['original','changes','recordedValue','derivedValue','reconciliation']),original=metric(c.original,'single_awarded_revision_price'),changes=metric(c.changes,'current_approved_or_implemented_changes',true);
 const recordedValue=c.recordedValue===null?null:decimal(c.recordedValue),derivedValue=c.derivedValue===null?null:decimal(c.derivedValue);
 const o=value(original),d=value(changes),sum=o===null||d===null?null:cents(o)+cents(d);
 const expected=sum!==null&&sum>=0n&&sum<10n**14n?money(sum):null;
 if(expected!==derivedValue)return invalid();
 const reconciliation=expected===null||recordedValue===null?'unavailable':expected===recordedValue?'matched':'mismatch';
 if(c.reconciliation!==reconciliation)return invalid();
 const pl=obj(r.planned,['material','labor','equipmentOther','revisedDirectBudget']),materialBudget=metric(pl.material,'revised_material_estimate_budget',true),laborBudget=metric(pl.labor,'revised_labor_estimate_budget',true),equipmentOther=metric(pl.equipmentOther,'revised_equipment_other_estimate_budget',true);
 const budgets=[value(materialBudget),value(laborBudget),value(equipmentOther)],budget=budgets.every(x=>x!==null&&cents(x)>=0n)?money(budgets.reduce<bigint>((a,x)=>a+cents(x!),0n)):null;
 if(pl.revisedDirectBudget!==budget)return invalid();
 const op=obj(r.operational,['material','labor','recordedMaterialAndLaborCoverage','knownMaterialAndLaborSubtotal','otherActual']),material=metric(op.material,'net_issued_material_at_captured_cost'),labor=metric(op.labor,'reviewed_elapsed_time_at_effective_internal_rate');
 const coverage=material.state==='complete'&&labor.state==='complete'?'complete_recorded_sources_only':'incomplete_recorded_sources';
 const km=known(material),kl=known(labor),subtotal=km===null&&kl===null?null:money(cents(km??'0.00')+cents(kl??'0.00'));
 if(op.recordedMaterialAndLaborCoverage!==coverage||op.knownMaterialAndLaborSubtotal!==subtotal)return invalid();
 function variance(v:unknown,b:Metric,a:Metric){const bv=value(b),av=value(a);if(reconciliation==='matched'&&bv!==null&&cents(bv)>=0n&&av!==null){const x=obj(v,['state','amount','basis']),expected=money(cents(bv)-cents(av));if(x.state!=='available'||x.amount!==expected||x.basis!=='budget_minus_recorded_cost_to_date')return invalid();return {state:'available' as const,amount:expected,basis:'budget_minus_recorded_cost_to_date' as const}}const x=obj(v,['state']);if(x.state!=='unavailable')return invalid();return {state:'unavailable' as const}}
 const va=obj(r.variance,['material','labor']),po=obj(r.purchasing,['associatedLineExposure','projectAllocatedExposure']);
 return {contractVersion:'1',mode:'operational_read_only',currency:'USD',scope:{workspaceId:w,projectId:p},asOf:t,projectStatus:status,
 commercial:{original,changes,recordedValue,derivedValue,reconciliation},planned:{material:materialBudget,labor:laborBudget,equipmentOther,revisedDirectBudget:budget},
 operational:{material,labor,recordedMaterialAndLaborCoverage:coverage,knownMaterialAndLaborSubtotal:subtotal,otherActual:unavailable(op.otherActual,'NO_AUTHORIZED_ACTUAL_EQUIPMENT_OTHER_COST_SOURCE')},
 variance:{material:variance(va.material,materialBudget,material),labor:variance(va.labor,laborBudget,labor)},purchasing:{associatedLineExposure:metric(po.associatedLineExposure,'associated_open_po_line_face_value_not_allocated'),projectAllocatedExposure:unavailable(po.projectAllocatedExposure,'FINANCE_ALLOCATION_INACTIVE')},
 margin:unavailable(r.margin,'NO_COMPLETE_COMPARABLE_DIRECT_COST_SOURCE'),forecast:unavailable(r.forecast,'NO_VALIDATED_REMAINING_WORK_BASIS'),postingEnabled:false};
}
function base(r:Row,w:string):Base{if(r.contractVersion!=='1'||r.mode!=='operational_read_only'||r.workspaceId!==id(w))return invalid();return {contractVersion:'1',mode:'operational_read_only',workspaceId:w,asOf:timestamp(r.asOf)}}
function item(v:unknown,b:Base,detail=false):ProjectItem{const x=obj(v,['project','performance',...(detail?['evidence']:[])]),p=obj(x.project,['id','reference','name','status']);const project={id:id(p.id),reference:str(p.reference,30),name:str(p.name,200),status:str(p.status,30)};return {project,performance:performance(x.performance,b.workspaceId,project.id,b.asOf,project.status)}}
function positive(v:unknown,max=19):string{const x=str(v,max);if(!/^[1-9]\d*$/.test(x))return invalid();return x}
function evidence(v:unknown):Evidence{const r=obj(v,['awards','changes','material','purchasing','labor']),l=obj(r.labor,['reviewedRecordedShiftCount']);return {
 awards:unique(arr(r.awards,2000,v=>{const x=obj(v,['estimateId','revision']);return {estimateId:id(x.estimateId),revision:positive(x.revision)}}),x=>x.estimateId),
 changes:unique(arr(r.changes,2000,v=>{const x=obj(v,['num','seq','state']);if(x.state!=='approved'&&x.state!=='implemented')return invalid();return {num:positive(x.num,10),seq:positive(x.seq,10),state:x.state}}),x=>x.num),
 material:unique(arr(r.material,2000,v=>{const x=obj(v,['issueId','reservationId','returnIds']);return {issueId:id(x.issueId),reservationId:id(x.reservationId),returnIds:unique(arr(x.returnIds,2000,id),x=>x)}}),x=>x.issueId),
 purchasing:unique(arr(r.purchasing,2000,v=>{const x=obj(v,['orderId','itemId']);return {orderId:id(x.orderId),itemId:id(x.itemId)}}),x=>x.orderId+':'+x.itemId),labor:{reviewedRecordedShiftCount:count(l.reviewedRecordedShiftCount)}}}
export function parseRegister(v:unknown,w:string,req:{limit:number;after:string|null}):Register{
 if(!Number.isInteger(req.limit)||req.limit<1||req.limit>10||(req.after!==null&&!uuid.test(req.after)))return invalid();
 const r=obj(v,['contractVersion','mode','workspaceId','asOf','items','nextCursor']),b=base(r,w),items=arr(r.items,req.limit,x=>item(x,b));
 let last=req.after;for(const x of items){if(last!==null&&x.project.id<=last)return invalid();last=x.project.id}
 const nextCursor=r.nextCursor===null?null:id(r.nextCursor);if(nextCursor!==null&&(items.length!==req.limit||nextCursor!==last))return invalid();return {...b,items,nextCursor};
}
export function parseDetail(v:unknown,w:string,p:string):Detail{
 const r=obj(v,['contractVersion','mode','workspaceId','asOf','item']),b=base(r,w),i=item(r.item,b,true);if(i.project.id!==id(p))return invalid();
 const x=evidence((r.item as Row).evidence);return {...b,item:{...i,evidence:x}}
}
export type ReadFailure='signedOut'|'bindingRequired'|'forbidden'|'workspaceChanged'|'notFound'|'sourceLimit'|'error';
export type ReadState<T>={kind:'loading'|ReadFailure}|{kind:'ready';data:T};
export type ReadRequest={kind:'register';limit:number;after:string|null}|{kind:'detail';projectId:string};
export type Deps={readWorkspaceInfo(signal:AbortSignal):Promise<WorkspaceInfo|null>;send:typeof fetch};
const permitted=(role:unknown)=>role==='owner'||role==='admin';
export async function loadProjectFinance(deps:Deps,w:string,req:ReadRequest,signal:AbortSignal):Promise<ReadState<Register|Detail>>{
 signal.throwIfAborted();id(w);const initial=await deps.readWorkspaceInfo(signal);signal.throwIfAborted();
 if(!initial)return {kind:'signedOut'};if(!initial.selectionBound)return {kind:'bindingRequired'};
 if(!initial.current||initial.current.id.toLowerCase()!==w)return {kind:'workspaceChanged'};
 if(!permitted(initial.current.role))return {kind:'forbidden'};
 if(!uuid.test(initial.userId.toLowerCase()))return {kind:'error'};
 const params=new URLSearchParams({workspaceId:w});
 if(req.kind==='register'){if(!Number.isInteger(req.limit)||req.limit<1||req.limit>10||(req.after!==null&&!uuid.test(req.after)))return {kind:'error'};params.set('limit',String(req.limit));if(req.after!==null)params.set('after',req.after)}
 else params.set('projectId',id(req.projectId));
 const response=await deps.send('/api/finance/projects'+(req.kind==='detail'?'/detail':'')+'?'+params.toString(),{method:'GET',cache:'no-store',credentials:'same-origin',redirect:'error',signal});signal.throwIfAborted();
 if(response.status===401)return {kind:'signedOut'};if(response.status===403)return {kind:'forbidden'};if(response.status===409)return {kind:'bindingRequired'};if(response.status===404&&req.kind==='detail')return {kind:'notFound'};
 if(response.status===503){const body=await response.json().catch(()=>null);signal.throwIfAborted();return {kind:body?.error?.code==='FINANCE_SOURCE_LIMIT'?'sourceLimit':'error'}}
 if(!response.ok)return {kind:'error'};
 const payload=await response.json();signal.throwIfAborted();const data=req.kind==='register'?parseRegister(payload,w,req):parseDetail(payload,w,req.projectId);
 const confirmed=await deps.readWorkspaceInfo(signal);signal.throwIfAborted();
 if(!confirmed)return {kind:'signedOut'};if(!confirmed.selectionBound||confirmed.userId!==initial.userId||confirmed.current?.id.toLowerCase()!==w||confirmed.current.role!==initial.current.role||!permitted(confirmed.current.role))return {kind:'workspaceChanged'};
 return {kind:'ready',data};
}
export function createProjectLoader<Q,T>(load:(req:Q,signal:AbortSignal)=>Promise<ReadState<T>>,publish:(state:ReadState<T>)=>void){
 let generation=0,controller:AbortController|null=null,disposed=false;
 function cancel(){generation++;controller?.abort();controller=null}
 function invalidate(){if(disposed)return;cancel();publish({kind:'loading'})}
 async function refresh(req:Q){if(disposed)return;invalidate();const g=generation,c=new AbortController();controller=c;
  try{const r=await load(req,c.signal);if(!disposed&&generation===g&&!c.signal.aborted)publish(r)}catch{if(!disposed&&generation===g&&!c.signal.aborted)publish({kind:'error'})}finally{if(generation===g)controller=null}}
 function dispose(){if(disposed)return;disposed=true;cancel()}
 return {refresh,invalidate,dispose};
}
