"use strict";
// Pure in-memory rehearsal of transaction composition, NOT a transaction/persistence adapter.
// No db client, network call, runtime write interface or actual privilege checks.
const F=require("../finance-service-candidates/OPSM-FIN-2C-canonical-financial-contracts.cjs");
const S=require("../finance-service-candidates/source-service.cjs");
const schema=require("./schema-contract.json");
const {createHash}=require("node:crypto");
const ok=(v,m)=>{if(!v)throw new Error(m)};
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const stable=x=>{if(x===null||typeof x==="string"||typeof x==="boolean")return JSON.stringify(x);if(typeof x==="number"){ok(Number.isSafeInteger(x),"unsafe number");return String(x)}if(Array.isArray(x))return "["+x.map(stable).join(",")+"]";ok(x&&Object.getPrototypeOf(x)===Object.prototype,"invalid object");return "{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+stable(x[k])).join(",")+"}"};
const digest=x=>createHash("sha256").update(stable(x)).digest("hex");
const MAP=Object.freeze({origins:"finance_material_cost_origins",events:"finance_material_cost_events",issues:"finance_material_issue_cost_slices",returns:"finance_material_return_cost_slices",purchaseEvents:"finance_purchase_allocation_events"});
function checkRow(table,row,w){
 const t=schema.tables[table];ok(t&&row&&Object.getPrototypeOf(row)===Object.prototype,"unknown table/row");
 ok(row.workspace_id===w&&uuid(w),"row workspace mismatch");
 for(const [key,col] of Object.entries(t.columns)){if(col.required)ok(Object.hasOwn(row,key)&&row[key]!==null,"required column absent: "+key)}
 for(const [key,val] of Object.entries(row)){
  const col=t.columns[key];ok(col&&!col.generated,"unexpected/generated column: "+key);
  if(val===null){ok(col.nullable,"null not allowed: "+key);continue}
  if(col.type==="uuid")ok(uuid(val),"invalid UUID: "+key);
  else if(col.type==="integer")ok(Number.isSafeInteger(val)&&val>=1&&val<=2147483647,"invalid positive integer: "+key);
  else if(col.type==="text")ok(typeof val==="string","invalid text: "+key);
  else if(col.type==="timestamptz")ok(typeof val==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(val)&&new Date(val).toISOString()===val,"invalid UTC timestamp: "+key);
  else{const m=/^numeric\((\d+),(\d+)\)$/.exec(col.type);ok(m,"unrecognized column type");F.decimal(val,Number(m[2]),Number(m[1]),key==="quantity_delta")}
 }
 for(const col of t.primaryKey)ok(Object.hasOwn(row,col)&&row[col]!==null,"primary key missing");
 if(Object.hasOwn(row,"source_sha256"))ok(/^[0-9a-f]{64}$/.test(row.source_sha256),"invalid source digest");
 return t.primaryKey.map(k=>row[k]).join("/");
}
function rehearsal({workspaceId:w,policyVersion,balanceRows,purchaseApprovals=[]}){
 ok(uuid(w)&&Number.isSafeInteger(policyVersion)&&policyVersion>0,"invalid rehearsal scope");
 balanceRows=structuredClone(balanceRows);
 const approved=new Map();
 for(const e of purchaseApprovals){const b=S.planPurchaseVersion(structuredClone(e));ok(b.state==="candidate-only"&&b.spec.workspaceId===w,"unsupported purchase basis");const k=b.spec.orderId+"/"+b.spec.itemId;ok(!approved.has(k),"duplicate purchase basis");
  checkRow("finance_purchase_allocation_versions",b.versionRow,w);for(const r of b.rows)checkRow("finance_purchase_allocation_lines",r,w);approved.set(k,b)}
 let state={revision:0,history:[],journal:[],rows:Object.fromEntries(Object.values(MAP).map(t=>[t,[]])),receipts:[]};
 const snapshot=()=>structuredClone(state);
 function submit({source,expectedRevision,fault=null}){
  ok([null,"after-source","after-origins","after-events","after-exposure","before-commit"].includes(fault),"unsupported failure injection");
  ok(Number.isSafeInteger(expectedRevision)&&expectedRevision>=0,"invalid expected revision");
  source=structuredClone(source);
  const c=S.adapt(w,source),hash=digest({policyVersion,source}),prior=state.receipts.find(r=>r.requestId===c.requestId);
  if(prior){ok(prior.hash===hash,"conflicting request replay");return {state:"rehearsal-replay",replayed:true,revision:prior.revision,requestId:c.requestId}}
  ok(expectedRevision===state.revision,"stale transaction revision");
  // A material issue or return may consume a PO-attributed origin. No assertion
  // of complete exposure parity until durable allocation lineage is implemented.
  if(c.type==="issue"||c.type==="return"){
   ok(!state.history.some(x=>x.links.receipts.length>0),"purchase exposure issue/return unresolved; activation blocked");
  }
  const m=S.planMaterial({workspaceId:w,policyVersion,balanceRows,history:state.history,next:source});
  ok(!m.replayed,"unexpected planner replay");
  let p=null;
  if(c.po){
   const key=c.po.orderId+"/"+c.po.itemId,basis=approved.get(key);ok(basis,"approved zero-start purchase basis required for combined receipt");
   const h=state.history.filter(x=>x.links.receipts.some(z=>z.receipt.order_id===c.po.orderId&&z.receipt.item_id===c.po.itemId));
   p=S.planPurchaseReceipt({basis,history:h,next:source});
   ok(!p.replayed&&p.rows.length===1,"combined PO receipt intent missing");
   const e=p.rows[0];ok(e.operation_id===c.operationId&&e.source_receipt_id===c.po.receiptId&&e.source_sha256===m.rows.events[0].source_sha256,"material/exposure source parity failed");
   ok(F.decimal(e.quantity,6,20)===F.decimal(m.rows.origins[0].originating_quantity,6,20),"material/exposure quantity mismatch");
  }
  const next=structuredClone(state),failIf=k=>{if(fault===k)throw new Error("injected rollback: "+k)};
  next.history.push(source);failIf("after-source");
  for(const [key,table] of Object.entries(MAP)){
   const rows=key==="purchaseEvents"?(p?.rows||[]):m.rows[key];
   const keys=new Set(next.rows[table].map(x=>checkRow(table,x,w)));
   for(const row of rows){const k=checkRow(table,row,w);ok(!keys.has(k),"duplicate candidate primary key");keys.add(k);next.rows[table].push(structuredClone(row))}
   if(key==="origins")failIf("after-origins");
   if(key==="events")failIf("after-events");
   if(key==="purchaseEvents")failIf("after-exposure");
  }
  next.revision++;next.receipts.push({requestId:c.requestId,hash,revision:next.revision});
  next.journal.push({requestId:c.requestId,sourceHash:hash,materialVersion:m.snapshot.version,purchaseVersion:p?.snapshot.version??null});
  failIf("before-commit");
  state=next;return {state:"rehearsal-commit",replayed:false,revision:next.revision,requestId:c.requestId};
 }
 return Object.freeze({snapshot,submit});
}
function runtimeExecute(){throw new Error("FINANCE WRITES SEALED: in-memory verification only")}
module.exports=Object.freeze({rehearsal,checkRow,runtimeExecute});
