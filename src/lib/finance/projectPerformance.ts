// OPSM-FIN.4B offline canonical calculation candidate. No I/O, DB, or authorization.
export type Scope = {workspaceId:string; projectId:string};
type Bound = Scope;
type Project = Bound & {recordedValue:string|null; status:string};
type Award = Bound & {estimateId:string; revision:string; snapshot:unknown};
type Change = Bound & {num:string; seq:string; state:string; materials:string; labor:string; otherCost:string; markup:string; price:string};
type Movement = {id:string; workspaceId:string; itemId:string; unitId:string; kind:string; quantityChange:string; reversed:boolean};
type Return = Bound & {id:string; issueId:string; quantity:string; movement:Movement};
type Issue = Bound & {id:string; reservationId:string; itemId:string; unitId:string; quantity:string; unitCost:string|null; movement:Movement; returns:Return[]};
type Rate = {workspaceId:string; version:string; hourlyRate:string; effectiveAt:string};
type Shift = Bound & {id:string; clockIn:string; clockOut:string|null; reviewedAt:string|null; allocations:{process:string; seconds:string}[]};
type PO = Bound & {orderId:string; itemId:string; status:string; ordered:boolean; cancelled:boolean; orderedQuantity:string; receivedQuantity:string; unitCost:string|null; headerProjectId:string|null; jobProjectIds:string[]};
type Source<T> = {complete:boolean; rows:T[]};
export type ProjectPerformanceInput = {
 scope:Scope; asOf:string; project:Project; awards:Source<Award>; changes:Source<Change>;
 issues:Source<Issue>; shifts:Source<Shift>; rates:Source<Rate>; purchasing:Source<PO>;
};
type Coverage={eligible:number;known:number;unknown:number;invalid:number;sourceComplete:boolean};
export type Metric = {currency:'USD';basis:string;coverage:Coverage;issues:string[]} & (
  {state:'complete';amount:string}|{state:'partial';knownSubtotal:string}|{state:'unavailable'}
);
export class PerformanceInputError extends Error { constructor(){super('INVALID_PROJECT_PERFORMANCE_INPUT');this.name='PerformanceInputError'} }
const bad=():never=>{throw new PerformanceInputError()};
function requireTrue(v:unknown):asserts v {if(!v)bad()}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function id(v:unknown):string {requireTrue(typeof v==='string'&&UUID.test(v));return v}
function scoped(s:Scope,row:Bound){requireTrue(row&&id(row.workspaceId)===s.workspaceId&&id(row.projectId)===s.projectId)}
function unique(set:Set<string>,key:string){requireTrue(!set.has(key));set.add(key)}
function source<T>(v:Source<T>):T[]{requireTrue(v&&typeof v.complete==='boolean'&&Array.isArray(v.rows)&&v.rows.length<=10000);return v.rows}
function decimal(v:unknown,scale:number,whole:number,signed=false):bigint{
 requireTrue(typeof v==='string'&&v.length<=whole+scale+2);
 const m=/^(-?)(0|[1-9]\d*)(?:\.(\d+))?$/.exec(v);
 requireTrue(m&&(!m[1]||signed)&&m[2].length<=whole&&(m[3]?.length??0)<=scale);
 return BigInt(m[2]+(m[3]??'').padEnd(scale,'0'))*(m[1]?-1n:1n)
}
function positiveInt(v:unknown, max=19):bigint {const n=decimal(v,0,max);requireTrue(n>0n&&n<=(max===10?2147483647n:9223372036854775807n));return n}
const cents=(v:unknown,signed=false)=>decimal(v,2,12,signed);
const qty=(v:unknown,signed=false)=>decimal(v,6, signed?15:14,signed);
function money(n:bigint):string{requireTrue(n>-(10n**38n)&&n<10n**38n);const x=(n<0n?-n:n).toString().padStart(3,'0');return (n<0n?'-':'')+x.slice(0,-2)+'.'+x.slice(-2)}
function round(n:bigint,d:bigint):bigint{requireTrue(d>0n);return n<0n?-round(-n,d):(n+d/2n)/d}
function instant(v:unknown):bigint{
 requireTrue(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(v));
 const ms=v.slice(0,23)+'Z',d=new Date(ms);requireTrue(Number.isFinite(d.getTime())&&d.toISOString()===ms);
 return BigInt(d.getTime())*1000n+BigInt(v.slice(23,26))
}
type Tot={eligible:number;known:number;unknown:number;invalid:number;sum:bigint;reasons:Set<string>;complete:boolean};
const total=(complete:boolean):Tot=>({eligible:0,known:0,unknown:0,invalid:0,sum:0n,reasons:new Set(),complete});
function known(t:Tot,n:bigint){t.eligible++;t.known++;t.sum+=n}
function gap(t:Tot,reason:string,invalid=false){t.eligible++;if(invalid)t.invalid++;else t.unknown++;t.reasons.add(reason)}
function metric(basis:string,t:Tot):Metric{
 const issues=[...t.reasons,...(t.complete?[]:['SOURCE_SCAN_INCOMPLETE'])].sort();
 const base={currency:'USD' as const,basis,coverage:{eligible:t.eligible,known:t.known,unknown:t.unknown,invalid:t.invalid,sourceComplete:t.complete},issues};
 if(issues.length===0)return {...base,state:'complete',amount:money(t.sum)};
 return t.known?{...base,state:'partial',knownSubtotal:money(t.sum)}:{...base,state:'unavailable'}
}
const val=(m:Metric):bigint|null=>m.state==='complete'?decimal(m.amount,2,36,true):null;
type Budget={material:bigint;labor:bigint;other:bigint};
function snapshot(a:Award):{price:bigint;budget:Budget}{
 requireTrue(a.snapshot&&typeof a.snapshot==='object'&&!Array.isArray(a.snapshot));
 const s=a.snapshot as Record<string,unknown>;
 requireTrue(s.id===a.estimateId&&String(s.revision)===a.revision);
 // JSON bigint revisions are unsafe if serialized as JS numbers.
 requireTrue(typeof s.revision==='string'||typeof s.revision==='number'&&Number.isSafeInteger(s.revision));
 const price=cents(s.estimatedPrice), direct=cents(s.directCost), overhead=cents(s.overheadCost), cost=cents(s.totalCost), profit=cents(s.estimatedProfit);
 requireTrue(direct+overhead===cost&&cost+profit===price&&Array.isArray(s.lines)&&s.lines.length<=10000);
 const b={material:0n,labor:0n,other:0n};const ids=new Set<string>();
 for(const l of s.lines){requireTrue(l&&typeof l==='object');unique(ids,id(l.id));const c=cents(l.extendedCost);
  if(l.category==='material')b.material+=c;else if(l.category==='labor')b.labor+=c;else if(l.category==='equipment'||l.category==='other')b.other+=c;else bad();
  // parent extended cost is authoritative; never count group parts again.
 }
 requireTrue(b.material+b.labor+b.other===direct);return {price,budget:b}
}
function movement(s:Scope,m:Movement,item:string,unit:string,kind:string,amount:bigint,seen:Set<string>){
 requireTrue(m&&id(m.workspaceId)===s.workspaceId&&id(m.itemId)===item&&id(m.unitId)===unit&&m.kind===kind&&m.reversed===false&&qty(m.quantityChange,true)===amount);
 unique(seen,id(m.id))
}
function evaluateMaterial(s:Scope,src:Source<Issue>):Metric{
 const rows=source(src), t=total(src.complete), seen=new Set<string>(), returns=new Set<string>(), moves=new Set<string>();let exact=0n,nested=0;
 for(const i of rows){scoped(s,i);unique(seen,id(i.id));id(i.reservationId);const item=id(i.itemId),unit=id(i.unitId);
  requireTrue(Array.isArray(i.returns)&&(nested+=i.returns.length)<=10000);
  // Scope/identity failures are fatal, not a partial subtotal.
  requireTrue(i.movement&&i.movement.workspaceId===s.workspaceId);unique(moves,id(i.movement.id));
  for(const r of i.returns){scoped(s,r);requireTrue(r.issueId===i.id&&r.movement&&r.movement.workspaceId===s.workspaceId);unique(returns,id(r.id));unique(moves,id(r.movement.id));}
  try{const q=qty(i.quantity);requireTrue(q>0n);
   movement(s,i.movement,item,unit,'consumed',-q,new Set());let returned=0n;
   for(const r of i.returns){const x=qty(r.quantity);requireTrue(x>0n);movement(s,r.movement,item,unit,'received',x,new Set());returned+=x}
   requireTrue(returned<=q);
   const net=q-returned;
   if(i.unitCost===null){if(net===0n)known(t,0n);else gap(t,'MISSING_CAPTURED_ISSUE_COST');continue}
   const rate=decimal(i.unitCost,6,14);known(t,0n);exact+=net*rate
  }catch(e){if(!(e instanceof PerformanceInputError))throw e;gap(t,'INVALID_MATERIAL_LINEAGE_OR_COST',true)}
 }
 t.sum=round(exact,10000000000n);return metric('net_issued_material_at_captured_cost',t)
}
function evaluateLabor(s:Scope,asOf:bigint,shifts:Source<Shift>,rates:Source<Rate>):Metric{
 const rows=source(shifts), rateRows=source(rates), t=total(shifts.complete&&rates.complete), seen=new Set<string>(), versions=new Set<string>();
 const timeline=rateRows.map(r=>{requireTrue(r&&id(r.workspaceId)===s.workspaceId);const version=positiveInt(r.version);unique(versions,r.version);return {version,effective:instant(r.effectiveAt),rate:decimal(r.hourlyRate,2,10)}});
 timeline.sort((a,b)=>a.effective===b.effective?(a.version>b.version?-1:1):(a.effective>b.effective?-1:1));
 let exact=0n,nested=0;
 for(const sh of rows){scoped(s,sh);unique(seen,id(sh.id));requireTrue(Array.isArray(sh.allocations)&&(nested+=sh.allocations.length)<=10000);
  try{const start=instant(sh.clockIn);requireTrue(start<=asOf);
   if(sh.clockOut===null){requireTrue(sh.reviewedAt===null&&sh.allocations.length===0);gap(t,'OPEN_SHIFT');continue}
   const end=instant(sh.clockOut);requireTrue(end>=start&&end<=asOf);
   if(sh.reviewedAt===null){requireTrue(sh.allocations.length===0);gap(t,'UNREVIEWED_SHIFT');continue}
   const review=instant(sh.reviewedAt);requireTrue(review>=end&&review<=asOf);
   const seconds=(end-start)/1000000n;let allocated=0n;const p=new Set<string>();
   for(const a of sh.allocations){requireTrue(typeof a.process==='string'&&a.process.trim().length>0&&a.process.length<=200);unique(p,a.process);allocated+=decimal(a.seconds,0,19)}
   requireTrue(allocated===seconds);
   if(seconds===0n){known(t,0n);continue}
   if(!rates.complete){gap(t,'RATE_HISTORY_INCOMPLETE');continue}
   let lo=0,hi=timeline.length;while(lo<hi){const mid=(lo+hi)>>>1;if(timeline[mid].effective>start)lo=mid+1;else hi=mid}const rate=timeline[lo];
   if(!rate){gap(t,'MISSING_EFFECTIVE_LABOR_RATE');continue}
   known(t,0n);exact+=seconds*rate.rate
  }catch(e){if(!(e instanceof PerformanceInputError))throw e;gap(t,'INVALID_REVIEWED_TIME',true)}
 }
 t.sum=round(exact,3600n);return metric('reviewed_elapsed_time_at_effective_internal_rate',t)
}
function evaluatePO(s:Scope,src:Source<PO>):Metric{
 const t=total(src.complete),seen=new Set<string>();for(const p of source(src)){scoped(s,p);unique(seen,id(p.orderId)+':'+id(p.itemId));
  requireTrue(Array.isArray(p.jobProjectIds)&&p.jobProjectIds.length<=10000);const tags=new Set<string>();for(const j of p.jobProjectIds)unique(tags,id(j));
  if(p.headerProjectId!==null)id(p.headerProjectId);
  requireTrue(p.headerProjectId===s.projectId||tags.has(s.projectId));
  requireTrue(['draft','ordered','received','cancelled'].includes(p.status)&&typeof p.ordered==='boolean'&&typeof p.cancelled==='boolean');
  if(p.status!=='ordered')continue;
  try{const q=qty(p.orderedQuantity),r=qty(p.receivedQuantity);requireTrue(q>0n&&r<=q&&p.ordered&&!p.cancelled);if(q===r)continue;
   if(p.unitCost===null){gap(t,'MISSING_PO_UNIT_COST');continue}
   const price=cents(p.unitCost);known(t,round((q-r)*price,1000000n));
  }catch(e){if(!(e instanceof PerformanceInputError))throw e;gap(t,'INVALID_OPEN_PO_LINE',true)}
 }
 return metric('associated_open_po_line_face_value_not_allocated',t)
}
export function calculateProjectPerformance(input:ProjectPerformanceInput){
 requireTrue(input&&input.scope);const s={workspaceId:id(input.scope.workspaceId),projectId:id(input.scope.projectId)},asOf=instant(input.asOf);
 scoped(s,input.project);requireTrue(typeof input.project.status==='string'&&input.project.status.length>0&&input.project.status.length<=30);
 const a=source(input.awards),c=source(input.changes),seenA=new Set<string>(),seenC=new Set<string>();
 const base=total(input.awards.complete), delta=total(input.changes.complete), budgets=[total(input.awards.complete&&input.changes.complete),total(input.awards.complete&&input.changes.complete),total(input.awards.complete&&input.changes.complete)];
 // Multiple awards have no documented non-overlap/scope reconciliation; never aggregate them.
 for(const row of a){scoped(s,row);unique(seenA,id(row.estimateId));positiveInt(row.revision)}
 if(a.length!==1){gap(base,a.length?'AMBIGUOUS_MULTIPLE_AWARDS':'NO_AWARD');for(const t of budgets)gap(t,a.length?'AMBIGUOUS_MULTIPLE_AWARDS':'NO_AWARD')}
 else{try{const v=snapshot(a[0]);known(base,v.price);[v.budget.material,v.budget.labor,v.budget.other].forEach((v,i)=>known(budgets[i],v))}catch(e){if(!(e instanceof PerformanceInputError))throw e;gap(base,'INVALID_AWARD_SNAPSHOT',true);for(const t of budgets)gap(t,'INVALID_AWARD_SNAPSHOT',true)}}
 for(const row of c){scoped(s,row);positiveInt(row.num,10);positiveInt(row.seq,10);unique(seenC,row.num);
  requireTrue(['draft','submitted','approved','declined','cancelled','implemented'].includes(row.state));if(row.state!=='approved'&&row.state!=='implemented')continue;
  try{const parts=[cents(row.materials,true),cents(row.labor,true),cents(row.otherCost,true)],price=cents(row.price,true),markup=decimal(row.markup,2,4);requireTrue(markup<=100000n&&round(parts.reduce((a,b)=>a+b,0n)*(10000n+markup),10000n)===price);known(delta,price);parts.forEach((p,i)=>known(budgets[i],p))}
  catch(e){if(!(e instanceof PerformanceInputError))throw e;gap(delta,'INVALID_APPROVED_CHANGE',true);for(const t of budgets)gap(t,'INVALID_APPROVED_CHANGE',true)}
 }
 for(const t of budgets)if(t.sum<0n){t.reasons.add('NEGATIVE_REVISED_DOMAIN_BUDGET')}
 const original=metric('single_awarded_revision_price',base),changes=metric('current_approved_or_implemented_changes',delta);
 let recorded:bigint|null=null;try{if(input.project.recordedValue!==null)recorded=cents(input.project.recordedValue)}catch(e){if(!(e instanceof PerformanceInputError))throw e}
 const orig=val(original),d=val(changes),projected=orig!==null&&d!==null&&orig+d>=0n&&orig+d<10n**14n?orig+d:null;
 const reconciliation=projected===null||recorded===null?'unavailable':projected===recorded?'matched':'mismatch';
 const materialBudget=metric('revised_material_estimate_budget',budgets[0]),laborBudget=metric('revised_labor_estimate_budget',budgets[1]),otherBudget=metric('revised_equipment_other_estimate_budget',budgets[2]);
 const material=evaluateMaterial(s,input.issues),labor=evaluateLabor(s,asOf,input.shifts,input.rates),purchase=evaluatePO(s,input.purchasing);
 function variance(b:Metric,a:Metric){const bv=val(b),av=val(a);return reconciliation==='matched'&&bv!==null&&bv>=0n&&av!==null?{state:'available' as const,amount:money(bv-av),basis:'budget_minus_recorded_cost_to_date' as const}:{state:'unavailable' as const}}
 const vM=variance(materialBudget,material),vL=variance(laborBudget,labor);
 const mb=val(materialBudget),lb=val(laborBudget),ob=val(otherBudget);
 const combined=mb!==null&&lb!==null&&ob!==null&&mb>=0n&&lb>=0n&&ob>=0n?money(mb+lb+ob):null;
 const knownCost=(m:Metric)=>m.state==='complete'?m.amount:m.state==='partial'?m.knownSubtotal:null;
 const km=knownCost(material),kl=knownCost(labor);
 return {contractVersion:'1' as const,mode:'operational_read_only' as const,currency:'USD' as const,scope:s,asOf:input.asOf,projectStatus:input.project.status,
  commercial:{original,changes,recordedValue:recorded===null?null:money(recorded),derivedValue:projected===null?null:money(projected),reconciliation},
  planned:{material:materialBudget,labor:laborBudget,equipmentOther:otherBudget,revisedDirectBudget:combined},
  operational:{material,labor,recordedMaterialAndLaborCoverage:material.state==='complete'&&labor.state==='complete'?'complete_recorded_sources_only':'incomplete_recorded_sources',knownMaterialAndLaborSubtotal:km===null&&kl===null?null:money((km===null?0n:decimal(km,2,36))+(kl===null?0n:decimal(kl,2,36))),otherActual:{state:'unavailable',reason:'NO_AUTHORIZED_ACTUAL_EQUIPMENT_OTHER_COST_SOURCE'}},
  variance:{material:vM,labor:vL},purchasing:{associatedLineExposure:purchase,projectAllocatedExposure:{state:'unavailable',reason:'FINANCE_ALLOCATION_INACTIVE'}},
  margin:{state:'unavailable',reason:'NO_COMPLETE_COMPARABLE_DIRECT_COST_SOURCE'},forecast:{state:'unavailable',reason:'NO_VALIDATED_REMAINING_WORK_BASIS'},postingEnabled:false as const
 }
}
