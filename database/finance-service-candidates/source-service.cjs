"use strict";
// FIN.2D.3 — inert, offline-only source reconciliation and posting-intent candidate.
// No database connection, SQL execution, route wiring, or production authorization.
// Use only complete, server-derived evidence in future transaction integration.
const F=require("./OPSM-FIN-2C-canonical-financial-contracts.cjs");
const {createHash}=require("node:crypto");
const ok=(v,m)=>{if(!v)throw new Error(m)};
const uuid=v=>{ok(typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v),"expected canonical UUID");return v};
const utc=v=>{ok(typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v,"expected UTC timestamp");return v};
const q=v=>F.decimal(v,6,20), delta=v=>F.decimal(v,6,21,true), money=v=>F.decimal(v,2,14), rate=v=>F.decimal(v,6,20);
const pos=v=>{ok(q(v)>0n,"positive quantity required");return v};
const textQty=n=>F.format(n,6);
const stable=x=>{if(x===null||["string","boolean"].includes(typeof x))return JSON.stringify(x);if(typeof x==="number"){ok(Number.isSafeInteger(x),"non-integer evidence");return String(x)}if(Array.isArray(x))return "["+x.map(stable).join(",")+"]";ok(x&&Object.getPrototypeOf(x)===Object.prototype,"invalid evidence object");return "{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+stable(x[k])).join(",")+"}"};
const digest=x=>createHash("sha256").update(stable(x)).digest("hex");
const derivedId=(...x)=>{const s=digest(x);return s.slice(0,8)+"-"+s.slice(8,12)+"-8"+s.slice(13,16)+"-a"+s.slice(17,20)+"-"+s.slice(20,32)};
const scoped=(r,w)=>{ok(r&&r.workspace_id===w,"cross-workspace or missing source record");return r};
const same=(a,b,m)=>ok(a===b,m);
const unique=(a,m)=>ok(new Set(a).size===a.length,m);
const inactive=()=>Object.freeze({state:"inactive",writes:[],reason:"FIN.2D.3 candidate; no activation or persistence"});
function execute(){throw new Error("FINANCE WRITES SEALED: runtime integration and activation are not authorized")}
function balanceRow(b,w){scoped(b,w);return {id:uuid(b.id),itemId:uuid(b.item_id),unitId:uuid(b.unit_id),locationId:uuid(b.location_id),lotId:b.lot_id===null?null:uuid(b.lot_id)}}
function registry(r,w){scoped(r,w);uuid(r.request_id);uuid(r.operation_id);return r}
function movement(m,b,w){
 scoped(m,w);const br=balanceRow(b,w);uuid(m.id);uuid(m.request_id);uuid(m.actor_user_id);utc(m.created_at);
 same(m.balance_id,br.id,"movement balance mismatch");same(m.item_id,br.itemId,"movement item mismatch");same(m.unit_id,br.unitId,"movement unit mismatch");same(m.location_id,br.locationId,"movement location mismatch");
 const d=delta(m.quantity_change);same(q(m.quantity_after)-q(m.quantity_before),d,"movement before/after mismatch");ok(d!==0n,"zero movement");
 if(m.purchase_unit_cost===null)same(m.purchase_currency_code,null,"unknown rate has currency");
 else{rate(m.purchase_unit_cost);same(m.purchase_currency_code,"USD","unsupported source currency")}
 return d;
}
function reservation(r,w,project,item,location){scoped(r,w);uuid(r.id);same(uuid(r.project_id),project,"reservation project mismatch");same(r.item_id,item,"reservation item mismatch");same(r.location_id,location,"reservation location mismatch");pos(r.quantity)}
function verifyIssue(i,r,m,b,w){
 scoped(i,w);uuid(i.id);same(i.movement_id,m.id,"issue movement mismatch");same(i.reservation_id,r.id,"issue reservation mismatch");same(i.id,m.request_id,"issue request mismatch");
 reservation(r,w,uuid(r.project_id),b.item_id,b.location_id);same(q(i.quantity),-movement(m,b,w),"issue quantity mismatch");ok(q(i.quantity)<=q(r.quantity),"issue exceeds reservation");same(m.kind,"consumed","issue movement kind mismatch");same(m.purchase_unit_cost,null,"issue contains acquisition rate");return {issueId:i.id,projectId:r.project_id,balanceId:b.id,quantity:pos(i.quantity)}
}
function singleRegistry(r,m,w){registry(r,w);same(r.operation_type,"stock_movement","wrong source registry type");same(r.operation_id,m.id,"registry movement mismatch");same(r.request_id,m.request_id,"registry request mismatch")}
function verifyPurchaseReceipt({receipt,order,line,reservation:res},m,b,w){
 scoped(receipt,w);scoped(order,w);scoped(line,w);uuid(receipt.id);uuid(order.id);
 same(receipt.id,m.request_id,"PO receipt request mismatch");same(receipt.movement_id,m.id,"PO receipt movement mismatch");same(receipt.order_id,order.id,"PO receipt order mismatch");same(line.order_id,order.id,"PO line order mismatch");same(receipt.item_id,line.item_id,"PO receipt item mismatch");same(line.item_id,b.item_id,"PO line item mismatch");same(line.unit_id,b.unit_id,"PO line unit mismatch");same(receipt.location_id,b.location_id,"PO receipt location mismatch");same(receipt.received_by,m.actor_user_id,"PO receipt actor mismatch");same(q(receipt.quantity),movement(m,b,w),"PO receipt quantity mismatch");
 same(m.kind,"received","PO movement kind mismatch");ok(q(receipt.quantity)<=q(line.ordered_quantity),"receipt exceeds line quantity");
 if(line.unit_cost===null)same(m.purchase_unit_cost,null,"PO unknown rate mismatch");else{ok(m.purchase_unit_cost!==null,"missing PO movement rate");same(money(line.unit_cost)*10000n,rate(m.purchase_unit_cost),"PO rate mismatch")}
 if(order.project_id!==null){uuid(order.project_id);ok(res,"project PO receipt missing reservation");same(receipt.project_reservation_id,res.id,"PO reservation identity mismatch");same(res.id,receipt.id,"PO reservation request mismatch");reservation(res,w,order.project_id,b.item_id,b.location_id);same(q(res.quantity),q(receipt.quantity),"PO reservation quantity mismatch")}
 else{same(receipt.project_reservation_id,null,"unattributed receipt has reservation");same(res,null,"unattributed receipt has reservation evidence")}
 return {receiptId:receipt.id,orderId:order.id,itemId:b.item_id,projectId:order.project_id,quantity:receipt.quantity}
}
// source facts are explicit: observed issue/return/PO linkage, not reason text.
// Caller must prove exhaustive link discovery in the SAME transaction. This is
// a pure verifier, not evidence of a trusted transaction or complete history.
function adapt(w,x){
 uuid(w);registry(x.registry,w);
 const {movement:m,balance:b}=x;const d=movement(m,b,w);const req=x.registry.request_id;
 ok(x.links&&Array.isArray(x.links.issues)&&Array.isArray(x.links.returns)&&Array.isArray(x.links.receipts)&&Array.isArray(x.links.registrations),"explicit source linkage inventory required");
 const l=x.links;ok(l.registrations.length===0,"registration opening unsupported");ok(l.issues.length+l.returns.length+l.receipts.length<=1,"ambiguous movement links");
 let type,payload,moves,projectId=null,issueId=null,returnId=null,po=null;
 if(x.registry.operation_type==="stock_transfer"){
  ok(l.issues.length+l.returns.length+l.receipts.length===0,"transfer linked to project or PO");
  const t=scoped(x.transfer,w);uuid(t.id);same(t.id,x.registry.operation_id,"transfer operation mismatch");same(t.request_id,req,"transfer request mismatch");same(t.outgoing_movement_id,m.id,"transfer outgoing movement mismatch");
  const n=x.incomingMovement, dest=x.destinationBalance, nd=movement(n,dest,w);
  ok(x.incomingLinks&&["issues","returns","receipts","registrations"].every(k=>Array.isArray(x.incomingLinks[k])&&x.incomingLinks[k].length===0),"incoming transfer linkage inventory must be empty");
  same(t.incoming_movement_id,n.id,"transfer incoming movement mismatch");same(m.kind,"transfer_out","transfer outgoing kind mismatch");same(n.kind,"transfer_in","transfer incoming kind mismatch");
  same(t.item_id,b.item_id,"transfer item mismatch");same(t.unit_id,b.unit_id,"transfer unit mismatch");same(t.lot_id,b.lot_id,"transfer lot mismatch");same(dest.item_id,b.item_id,"transfer destination item mismatch");same(dest.unit_id,b.unit_id,"transfer destination unit mismatch");same(dest.lot_id,b.lot_id,"transfer destination lot mismatch");
  same(t.source_location_id,b.location_id,"transfer source location mismatch");same(t.destination_location_id,dest.location_id,"transfer destination location mismatch");same(m.actor_user_id,t.actor_user_id,"transfer actor mismatch");same(n.actor_user_id,t.actor_user_id,"transfer incoming actor mismatch");
  same(-d,q(t.quantity),"transfer outgoing quantity mismatch");same(nd,-d,"transfer imbalance");same(m.purchase_unit_cost,null,"transfer acquires cost");same(n.purchase_unit_cost,null,"transfer acquires cost");
  type="transfer";payload={transferId:t.id,fromBalanceId:b.id,toBalanceId:dest.id,quantity:pos(t.quantity)};moves=[{m,b},{m:n,b:dest}];
 }else{
  singleRegistry(x.registry,m,w);moves=[{m,b}];
  if(l.issues.length){type="issue";const z=l.issues[0];payload=verifyIssue(z.issue,z.reservation,m,b,w);projectId=payload.projectId;issueId=payload.issueId}
  else if(l.returns.length){
   type="return";const z=l.returns[0],r=scoped(z.return,w),i=z.originalIssue;
   uuid(r.id);same(r.id,req,"return request mismatch");same(r.movement_id,m.id,"return movement mismatch");same(r.issue_id,i.id,"return issue mismatch");same(m.kind,"received","return movement kind mismatch");same(m.purchase_unit_cost,null,"return cannot reprice");
   const orig=verifyIssue(i,z.originalReservation,z.originalMovement,z.originalBalance,w);
   same(b.item_id,z.originalBalance.item_id,"return item mismatch");same(b.unit_id,z.originalBalance.unit_id,"return unit mismatch");same(b.lot_id,z.originalBalance.lot_id,"return lot mismatch");same(q(r.quantity),d,"return quantity mismatch");
   if(r.restock_reservation_id!==null){ok(z.restockReservation,"return restock reservation absent");same(z.restockReservation.id,r.restock_reservation_id,"restock reservation mismatch");same(r.restock_reservation_id,r.id,"restock request mismatch");reservation(z.restockReservation,w,orig.projectId,b.item_id,b.location_id);same(q(z.restockReservation.quantity),d,"restock quantity mismatch")}else same(z.restockReservation,null,"unexpected restock reservation");
   payload={returnId:r.id,issueId:i.id,projectId:orig.projectId,destinationBalanceId:b.id,quantity:pos(r.quantity)};projectId=orig.projectId;issueId=i.id;returnId=r.id;
  }else if(m.kind==="received"){
   type="receipt";ok(d>0n,"receipt quantity invalid");if(l.receipts.length)po=verifyPurchaseReceipt(l.receipts[0],m,b,w);
   payload={originId:derivedId("origin",w,m.id),balanceId:b.id,quantity:textQty(d),unitCostUsd:m.purchase_unit_cost,currency:"USD"};
  }else throw new Error("unsupported source movement; activation blocked pending writer parity");
 }
 const at=type==="transfer"?utc(x.transfer.created_at):utc(m.created_at);
 return {type,payload,moves,requestId:req,operationId:x.registry.operation_id,at,projectId,issueId,returnId,po,hash:digest(x)};
}
// Replay from a complete, already-reviewed synthetic post-cutoff journal, with
// a zero-stock start. Nonzero opening requires separate cutoff proof; not guessed.
// This returns row-shaped INTENTS ONLY, never actual finance table writes.
function planMaterial({workspaceId:w,policyVersion,balanceRows,history,next}){
 uuid(w);ok(Number.isSafeInteger(policyVersion)&&policyVersion>0,"invalid policy version");
 const balances=balanceRows.map(b=>balanceRow(b,w));unique(balances.map(b=>b.id),"duplicate balances");
 const identities=new Map(balances.map(b=>[b.id,b]));
 const engine=F.materialLedger({workspaceId:w,balances});
 const seen=new Map(), sourceMovementIds=new Set();
 const issueEvidence=new Map();
 const lookup=(snapshot,b)=>snapshot.balances.find(x=>x.balanceId===b.id);
 const diff=(before,after,b)=>{const a=new Map(lookup(before,b).layers.map(x=>[x.originId,q(x.quantity)])),z=new Map(lookup(after,b).layers.map(x=>[x.originId,q(x.quantity)]));return [...new Set([...a.keys(),...z.keys()])].map(originId=>({originId,n:(z.get(originId)||0n)-(a.get(originId)||0n)})).filter(x=>x.n!==0n)};
 const apply=(source,emit)=>{
  const c=adapt(w,source),prior=seen.get(c.requestId);
  if(prior){same(prior.hash,c.hash,"request replay content mismatch");ok(emit,"duplicate historical request");return {replayed:true,result:prior.result,rows:{origins:[],events:[],issues:[],returns:[]}}}
  unique(c.moves.map(x=>x.m.id),"duplicate movement in operation");
  const before=engine.snapshot();
  for(const {m,b} of c.moves){ok(!sourceMovementIds.has(m.id),"duplicate source movement");same(stable(balanceRow(b,w)),stable(identities.get(b.id)),"source balance identity drift");same(q(lookup(before,b).quantity),q(m.quantity_before),"source/finance pre-quantity mismatch; incomplete history")}
  let beforeIssue=c.type==="return"?engine.issue(c.issueId):null;
  if(c.type==="return"){
   const z=source.links.returns[0],old=issueEvidence.get(c.issueId);
   ok(old,"original issue source not in journal");
   same(stable([z.originalIssue.id,z.originalIssue.movement_id,z.originalIssue.reservation_id,q(z.originalIssue.quantity).toString(),z.originalMovement.id,z.originalBalance.id,z.originalReservation.project_id]),old,"original issue source evidence mismatch");
  }
  const result=engine.apply({type:c.type,workspaceId:w,requestId:c.requestId,expectedVersion:before.version,at:c.at,payload:c.payload});
  const after=engine.snapshot(), output={origins:[],events:[],issues:[],returns:[]};
  if(c.type==="receipt"){
   const {m,b}=c.moves[0];output.origins.push({workspace_id:w,origin_id:c.payload.originId,policy_version:policyVersion,item_id:b.item_id,unit_id:b.unit_id,origin_balance_id:b.id,origin_location_id:b.location_id,origin_kind:"receipt",source_movement_id:m.id,originating_quantity:c.payload.quantity,unit_rate_usd:m.purchase_unit_cost,rate_basis:m.purchase_unit_cost===null?"unpriced_receipt":"priced_receipt",effective_at:c.at,actor_user_id:m.actor_user_id,source_sha256:c.hash});
  }
  let ordinal=0;
  for(const {m,b} of c.moves){
   same(q(lookup(after,b).quantity),q(m.quantity_after),"source/finance post-quantity mismatch");
   // Issue/return order is the canonical original slice ordinal, not lexical origin id.
   let changes=diff(before,after,b);
   if(c.type==="issue")changes=result.detail.slices.map(s=>({originId:s.originId,n:-q(s.quantity),sliceOrdinal:Number(s.sliceId)}));
   if(c.type==="return")changes=result.detail.issue.slices.map((s,i)=>({originId:s.originId,n:q(s.returnedQuantity)-q(beforeIssue.slices[i].returnedQuantity),originalOrdinal:Number(s.sliceId)})).filter(s=>s.n!==0n);
   same(changes.reduce((a,z)=>a+z.n,0n),delta(m.quantity_change),"slice/source quantity mismatch");
   for(const z of changes){
    ordinal++;const eventId=derivedId("event",w,c.operationId,m.id,ordinal),common={workspace_id:w,policy_version:policyVersion,origin_id:z.originId,item_id:b.item_id,unit_id:b.unit_id};
    output.events.push({...common,event_id:eventId,balance_id:b.id,location_id:b.location_id,operation_id:c.operationId,slice_ordinal:ordinal,source_movement_id:m.id,source_request_id:c.requestId,event_kind:c.type==="transfer"?m.kind:c.type,quantity_delta:textQty(z.n),effective_at:c.at,actor_user_id:m.actor_user_id,source_sha256:c.hash});
    if(c.type==="issue")output.issues.push({...common,event_id:eventId,issue_id:c.issueId,slice_ordinal:z.sliceOrdinal,quantity:textQty(-z.n)});
    if(c.type==="return")output.returns.push({...common,event_id:eventId,return_id:c.returnId,slice_ordinal:ordinal,original_issue_id:c.issueId,original_slice_ordinal:z.originalOrdinal,quantity:textQty(z.n)});
   }
   sourceMovementIds.add(m.id);
  }
  if(c.type==="issue"){
   const z=source.links.issues[0];
   issueEvidence.set(c.issueId,stable([z.issue.id,z.issue.movement_id,z.issue.reservation_id,q(z.issue.quantity).toString(),source.movement.id,source.balance.id,z.reservation.project_id]));
  }
  seen.set(c.requestId,{hash:c.hash,result});return {replayed:false,result,rows:output,po:c.po};
 };
 ok(Array.isArray(history)&&history.length<=10000,"invalid bounded source history");
 for(const h of history)apply(h,false);
 const out=apply(next,true);
 return {state:"candidate-only",...out,snapshot:engine.snapshot()};
}
// Approved PO basis: current draft/tag-only association never silently becomes
// financial commitment. Existing shared tags cannot stand in for approved shares.
function planPurchaseVersion({workspaceId:w,order,line,tags,approval}){
 uuid(w);scoped(order,w);scoped(line,w);uuid(order.id);uuid(line.item_id);uuid(line.unit_id);same(order.id,line.order_id,"purchase line order mismatch");
 ok(["ordered","received"].includes(order.status),"unapproved PO status");
 ok(Array.isArray(tags),"missing PO tag inventory");
 const jobTags=tags.map(r=>{scoped(r,w);same(r.order_id,order.id,"tag order mismatch");same(r.item_id,line.item_id,"tag item mismatch");return uuid(r.project_id)});unique(jobTags,"duplicate PO tag");
 const mode=order.project_id!==null?"single":jobTags.length?"shared":"general";
 if(mode==="shared")return {state:"unavailable",issues:["shared-quantity-approval-not-present-in-source"],rows:[]};
 ok(approval&&approval.version===1,"only initial candidate allocation supported");
 uuid(approval.actor_user_id);utc(approval.approved_at);ok(typeof approval.reason==="string"&&approval.reason.trim().length>0&&approval.reason.trim().length<=2000,"approval reason required");same(q(line.received_quantity),0n,"historical receipt allocation requires separate reconciliation");
 const spec={workspaceId:w,orderId:order.id,itemId:line.item_id,unitId:line.unit_id,currency:"USD",orderedQuantity:line.ordered_quantity,unitCostUsd:line.unit_cost,mode,headerProjectId:order.project_id===null?null:uuid(order.project_id),jobTags,allocations:[]};
 const model=F.purchaseLine(spec), snap=model.snapshot(),hash=digest({order,line,tags,approval});
 return {state:"candidate-only",evidence:{workspaceId:w,order:structuredClone(order),line:structuredClone(line),tags:structuredClone(tags),approval:structuredClone(approval)},spec,versionRow:{workspace_id:w,order_id:order.id,item_id:line.item_id,allocation_version:1,previous_version:null,unit_id:line.unit_id,attribution_mode:mode,header_project_id:order.project_id,ordered_quantity:line.ordered_quantity,unit_cost_usd:line.unit_cost,currency_code:"USD",approved_by:approval.actor_user_id,approved_at:approval.approved_at,revision_reason:approval.reason,source_sha256:hash},rows:snap.allocations.map(a=>({workspace_id:w,order_id:order.id,item_id:line.item_id,allocation_version:1,allocation_id:derivedId("allocation",w,order.id,line.item_id,1,a.projectId),unit_id:line.unit_id,allocation_kind:a.projectId===null?"general":"project",project_id:a.projectId,allocated_quantity:a.orderedQuantity,settled_share_usd:a.settledOriginalShareUsd}))};
}
// Receipts replay only authoritative PO receipt/movement bundles. Issue/release/
// return/reallocation attribution needs an approved reservation-to-share link.
function planPurchaseReceipt({basis,history,next}){
 ok(basis?.state==="candidate-only"&&basis.versionRow.allocation_version===1,"approved initial basis required");
 same(stable(planPurchaseVersion(basis.evidence)),stable(basis),"purchase basis evidence mismatch");
 const spec=basis.spec,w=spec.workspaceId,model=F.purchaseLine(spec),seen=new Map();
 const apply=(x,emit)=>{
  const c=adapt(w,x);ok(c.type==="receipt"&&c.po,"verified PO receipt required");same(c.po.orderId,spec.orderId,"PO order mismatch");same(c.po.itemId,spec.itemId,"PO item mismatch");same(x.balance.unit_id,spec.unitId,"PO UOM mismatch");same(c.po.projectId,spec.headerProjectId,"PO attribution mismatch");
  const line=x.links.receipts[0].line; same(q(line.ordered_quantity),q(spec.orderedQuantity),"PO ordered quantity drift");
  const receivedRate=x.movement.purchase_unit_cost===null?null:F.format(rate(x.movement.purchase_unit_cost)/10000n,2);
  if(seen.has(c.requestId)){same(seen.get(c.requestId).hash,c.hash,"receipt replay content mismatch");ok(emit,"duplicate historical receipt");return {replayed:true,rows:[],snapshot:seen.get(c.requestId).snapshot}}
  const snapshot=model.apply({type:"receipt",workspaceId:w,requestId:c.requestId,expectedVersion:model.snapshot().version,at:c.at,payload:{unitId:spec.unitId,entries:[{projectId:c.po.projectId,quantity:c.po.quantity}],verifiedRateUsd:receivedRate}});
  same(q(line.received_quantity),q(snapshot.allocations.reduce((n,r)=>textQty(q(n)+q(r.receivedQuantity)),"0")),"PO receipt ledger quantity mismatch");
  const a=basis.rows.find(r=>r.project_id===c.po.projectId);ok(a,"missing approved allocation");
  const row={workspace_id:w,event_id:derivedId("purchase-receipt",w,c.po.receiptId),order_id:spec.orderId,item_id:spec.itemId,allocation_version:1,allocation_id:a.allocation_id,unit_id:spec.unitId,operation_id:c.operationId,slice_ordinal:1,event_kind:"receipt",quantity:c.po.quantity,source_receipt_id:c.po.receiptId,source_reservation_id:x.links.receipts[0].receipt.project_reservation_id,source_issue_id:null,source_return_id:null,actor_user_id:x.movement.actor_user_id,effective_at:c.at,source_sha256:c.hash};
  seen.set(c.requestId,{hash:c.hash,snapshot});return {replayed:false,rows:[row],snapshot};
 };
 ok(Array.isArray(history)&&history.length<=10000,"invalid bounded receipt history");for(const x of history)apply(x,false);
 return {state:"candidate-only",...apply(next,true)};
}
module.exports=Object.freeze({inactive,execute,adapt,planMaterial,planPurchaseVersion,planPurchaseReceipt});
