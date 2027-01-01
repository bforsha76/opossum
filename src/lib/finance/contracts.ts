// FIN.3B offline candidate. No I/O or authorization side effects.
export type Basis = 'active_project_recorded_value' | 'ordered_po_remaining_at_line_price';
export type Issue = 'MISSING_PROJECT_VALUE' | 'INVALID_PROJECT_VALUE' | 'MISSING_PO_UNIT_COST' | 'INVALID_PO_LINE';
export type Coverage = Readonly<{eligible:number; known:number; unknown:number; invalid:number}>;
type MetricBase = Readonly<{currency:'USD'; basis:Basis; coverage:Coverage}>;
export type Metric = MetricBase & (
  | {state:'complete'; amount:string}
  | {state:'partial'; knownSubtotal:string; issues:readonly Issue[]}
  | {state:'unavailable'; issues:readonly Issue[]}
);
export type Foundation = Readonly<{state:'installed_inactive'|'not_installed'; postingEnabled:false}>;
export type Unavailable = Readonly<{metric:string; reason:'NO_AUTHORIZED_SOURCE'|'FINANCE_INACTIVE'|'NOT_IMPLEMENTED'}>;
export type Overview = Readonly<{
  contractVersion:'1'; workspaceId:string; asOf:string; mode:'operational_read_only'; currency:'USD';
  foundation:Foundation;
  metrics:Readonly<{activeProjectValue:Metric;openPurchaseCommitment:Metric}>;
  unavailable:readonly Unavailable[];
}>;
export class FinanceReadError extends Error {
  constructor(public readonly code:'INVALID_SOURCE_RESULT'|'INCONSISTENT_FOUNDATION'|'READ_CONTEXT_REQUIRED'|'SOURCE_UNAVAILABLE') {
    super(code); this.name='FinanceReadError';
  }
}
const bad=():never=>{throw new FinanceReadError('INVALID_SOURCE_RESULT')};
export const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function fixed(v:unknown, scale:number, maxWhole:number):bigint {
  if(typeof v!=='string'||v.length>maxWhole+scale+1||!Number.isInteger(scale)||scale<0||scale>6||!Number.isInteger(maxWhole)||maxWhole<1||maxWhole>36) return bad();
  const m=/^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(v);
  if(!m||m[1].length>maxWhole||(m[2]?.length??0)>scale) return bad();
  return BigInt(m[1]+(m[2]??'').padEnd(scale,'0'));
}
export function usd(cents:bigint):string {
  if(typeof cents!=='bigint'||cents<0n||cents>=10n**38n) return bad();
  const s=cents.toString().padStart(3,'0');
  return s.slice(0,-2)+'.'+s.slice(-2);
}
export function poLineCents(ordered:unknown,received:unknown,unitCost:unknown):bigint {
  const q=fixed(ordered,6,14), r=fixed(received,6,14), c=fixed(unitCost,2,12);
  if(q===0n||r>q) return bad();
  return ((q-r)*c+500000n)/1000000n;
}
function count(v:unknown):number {
  if(typeof v!=='string'||!/^(0|[1-9][0-9]{0,15})$/.test(v)) return bad();
  const n=Number(v); if(!Number.isSafeInteger(n)||n<0) return bad(); return n;
}
function object(v:unknown,keys:readonly string[]):Record<string,unknown> {
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(v,k))) return bad();
  return v as Record<string,unknown>;
}
export function decodeMetric(basis:Basis,value:unknown):Metric {
  if(basis!=='active_project_recorded_value'&&basis!=='ordered_po_remaining_at_line_price') return bad();
  const r=object(value,['eligible','known','unknown','invalid','subtotal']);
  const coverage={eligible:count(r.eligible),known:count(r.known),unknown:count(r.unknown),invalid:count(r.invalid)};
  if(BigInt(coverage.eligible)!==BigInt(coverage.known)+BigInt(coverage.unknown)+BigInt(coverage.invalid)) return bad();
  const cents=fixed(r.subtotal,2,36);
  if(coverage.known===0&&cents!==0n) return bad();
  const base:MetricBase={currency:'USD',basis,coverage};
  const issues:Issue[]=[];
  if(coverage.unknown) issues.push(basis==='active_project_recorded_value'?'MISSING_PROJECT_VALUE':'MISSING_PO_UNIT_COST');
  if(coverage.invalid) issues.push(basis==='active_project_recorded_value'?'INVALID_PROJECT_VALUE':'INVALID_PO_LINE');
  if(issues.length===0) return {...base,state:'complete',amount:usd(cents)};
  if(coverage.known===0) return {...base,state:'unavailable',issues};
  return {...base,state:'partial',knownSubtotal:usd(cents),issues};
}
export function decodeFoundation(value:unknown):Foundation {
  const r=object(value,['ledger_count','ledger_match','table_count','sealed_count','guard_count','policy_count']);
  const ledger=count(r.ledger_count), tables=count(r.table_count), seals=count(r.sealed_count), guard=count(r.guard_count), policies=count(r.policy_count);
  if(typeof r.ledger_match!=='boolean') return bad();
  if(ledger===0&&!r.ledger_match&&tables===0&&seals===0&&guard===0&&policies===0) return {state:'not_installed',postingEnabled:false};
  if(ledger===1&&r.ledger_match&&tables===8&&seals===8&&guard===1&&policies===0) return {state:'installed_inactive',postingEnabled:false};
  throw new FinanceReadError('INCONSISTENT_FOUNDATION');
}
export function decodeSnapshot(value:unknown):string {
  const r=object(value,['as_of','read_only','isolation']);
  if(r.read_only!=='on'||r.isolation!=='repeatable read') throw new FinanceReadError('READ_CONTEXT_REQUIRED');
  if(typeof r.as_of!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.as_of)) return bad();
  const date=new Date(r.as_of);
  if(!Number.isFinite(date.getTime())||date.toISOString()!==r.as_of) return bad();
  return r.as_of;
}
