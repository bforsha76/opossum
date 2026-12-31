"use strict";
const test=require("node:test"),a=require("node:assert/strict"),S=require("../finance-service-candidates/source-service.cjs");
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const W=id(1),U=id(2),P=id(3),B=id(4),B2=id(5),IT=id(6),UNIT=id(7),L=id(8),L2=id(9),RES=id(10),ORDER=id(11);
const T="2026-12-31T16:00:00.000Z";
const bal=(i=B,loc=L)=>({workspace_id:W,id:i,item_id:IT,unit_id:UNIT,location_id:loc,lot_id:null});
const b=bal(),b2=bal(B2,L2);
const mv=(n,req,kind,b,before,after,rate=null)=>({workspace_id:W,id:id(n),request_id:id(req),balance_id:b.id,item_id:b.item_id,unit_id:b.unit_id,location_id:b.location_id,kind,quantity_before:String(before),quantity_after:String(after),quantity_change:String(after-before),purchase_unit_cost:rate,purchase_currency_code:rate===null?null:"USD",actor_user_id:U,created_at:T});
const reg=(req,op,type="stock_movement")=>({workspace_id:W,request_id:id(req),operation_type:type,operation_id:id(op)});
const links=()=>({issues:[],returns:[],receipts:[],registrations:[]});
const rec=(n,req,before,after,rate="100")=>({registry:reg(req,n),movement:mv(n,req,"received",b,before,after,rate),balance:b,links:links()});
const reservation={workspace_id:W,id:RES,project_id:P,item_id:IT,location_id:L,quantity:"20"};
const issue=(n,req,before,after)=>{const movement=mv(n,req,"consumed",b,before,after),i={workspace_id:W,id:id(req),reservation_id:RES,movement_id:movement.id,quantity:String(before-after)};return{registry:reg(req,n),movement,balance:b,links:{...links(),issues:[{issue:i,reservation}]}}};
const ret=(n,req,original,before,after)=>{const movement=mv(n,req,"received",b2,before,after);return{registry:reg(req,n),movement,balance:b2,links:{...links(),returns:[{return:{workspace_id:W,id:id(req),issue_id:original.links.issues[0].issue.id,movement_id:movement.id,quantity:String(after-before),restock_reservation_id:null},originalIssue:original.links.issues[0].issue,originalReservation:reservation,originalMovement:original.movement,originalBalance:b,restockReservation:null}]}}};
const transfer=()=>({registry:reg(80,81,"stock_transfer"),movement:mv(82,83,"transfer_out",b,5,3),balance:b,incomingLinks:links(),incomingMovement:mv(84,85,"transfer_in",b2,0,2),destinationBalance:b2,transfer:{workspace_id:W,id:id(81),request_id:id(80),item_id:IT,unit_id:UNIT,lot_id:null,source_location_id:L,destination_location_id:L2,quantity:"2",outgoing_movement_id:id(82),incoming_movement_id:id(84),actor_user_id:U,created_at:T},links:links()});
const plan=(history,next)=>S.planMaterial({workspaceId:W,policyVersion:1,balanceRows:[b,b2],history,next});
const r1=()=>rec(21,22,0,5,"100"),r2=()=>rec(23,24,5,10,"120"),i1=()=>issue(25,26,10,3);
const order={workspace_id:W,id:ORDER,project_id:P,status:"ordered"};
const line={workspace_id:W,order_id:ORDER,item_id:IT,unit_id:UNIT,ordered_quantity:"10",received_quantity:"0",unit_cost:"100.00"};
const approval={version:1,actor_user_id:U,approved_at:T,reason:"Approved order"};
const poBasis=(o=order,l=line,tags=[])=>S.planPurchaseVersion({workspaceId:W,order:o,line:l,tags,approval});
const poRec=(n,req,before,after,o=order,l=line)=>{const x=rec(n,req,before,after,"100.000000");x.links.receipts=[{order:o,line:{...l,received_quantity:String(after)},receipt:{workspace_id:W,id:id(req),order_id:ORDER,item_id:IT,location_id:L,movement_id:id(n),quantity:String(after-before),received_by:U,project_reservation_id:o.project_id===null?null:id(req)},reservation:o.project_id===null?null:{...reservation,id:id(req),quantity:String(after-before)}}];return x};
const mutate=(x,f)=>{x=structuredClone(x);f(x);return x};

const R=require("./transaction-rehearsal.cjs"),E=require("./isolated-evidence-reader.cjs");
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const schema=require("./schema-contract.json");
const db="opossum_fin_rehearsal_aabbccddeeff";
const meta={database:db,host:"127.0.0.1",port:5432,role:"rehearsal_fixture",superuser:false,bypass_rls:false,read_only:"on",isolation:"repeatable read",backend_pid:1,transaction_start:"2026-12-31T16:00:00.000000Z"};
function fake(source,{identity=meta,override={},identityAfter=identity}={}){
 const calls=[];let intros=0;
 const tables={registry:[source.registry],movement:[source.movement],balance:[source.balance],transfer:[],issues:[],issue:[],returns:[],receipts:[],registrations:[],transferLinks:[],reversalLinks:[],reservation:[],order:[],line:[]};
 for(const x of source.links.issues){tables.issues.push(x.issue);tables.issue.push(x.issue);tables.reservation.push(x.reservation)}
 for(const x of source.links.returns){tables.returns.push(x.return);tables.issue.push(x.originalIssue);tables.movement.push(x.originalMovement);tables.balance.push(x.originalBalance);tables.reservation.push(x.originalReservation);if(x.restockReservation)tables.reservation.push(x.restockReservation)}
 for(const x of source.links.receipts){tables.receipts.push(x.receipt);tables.order.push(x.order);tables.line.push(x.line);if(x.reservation)tables.reservation.push(x.reservation)}
 if(source.transfer){tables.transfer.push(source.transfer);tables.movement.push(source.incomingMovement);tables.balance.push(source.destinationBalance);tables.transferLinks.push(source.transfer)}
 const client={async query(sql,args){
  const k=Object.keys(E.queries).find(k=>E.queries[k]===sql);a.ok(k,"fixed query expected");calls.push({k,args});
  if(k==="identity")return {rows:[structuredClone(intros++===0?identity:identityAfter)]};
  a.equal(args[0],W);
  if(k in override)return {rows:structuredClone(override[k])};
  const id=args[1],r=tables[k].filter(x=>k==="registry"?x.request_id===id:k==="issues"||k==="returns"||k==="receipts"?x.movement_id===id:k==="registrations"?x.opening_movement_id===id:k==="transferLinks"?x.outgoing_movement_id===id||x.incoming_movement_id===id:k==="line"?x.order_id===id&&x.item_id===args[2]:x.id===id);
  // De-duplicate same identity when source/original balance is identical.
  return {rows:structuredClone([...new Map(r.map(x=>[x.id??x.order_id??x.request_id,x])).values()])};
 }};
 return {client,calls};
}
const read=async (source,opts={})=>{const f=fake(source,opts);return {result:await E.readOperation({client:f.client,expectedDatabase:db,workspaceId:W,requestId:source.registry.request_id}),calls:f.calls}};
const newR=(purchaseApprovals=[])=>R.rehearsal({workspaceId:W,policyVersion:1,balanceRows:[b,b2],purchaseApprovals});
const submit=(x,source,fault=null,rev=x.snapshot().revision)=>x.submit({source,expectedRevision:rev,fault});
const approve=()=>({workspaceId:W,order,line,tags:[],approval});

test("SQL fingerprint and all eight seals intact",()=>{const sql=fs.readFileSync(path.join(__dirname,"../migration-candidates/095_finance_valuation_allocation_foundation.sql"));a.equal(crypto.createHash("sha256").update(sql).digest("hex"),schema.sqlSha256);const s=sql.toString();a.equal(Object.keys(schema.tables).length,8);a.equal((s.match(/CREATE TRIGGER finance_inactive_write_guard/g)||[]).length,8);a.equal((s.match(/FORCE ROW LEVEL SECURITY/g)||[]).length,8);a.equal((s.match(/ENABLE ROW LEVEL SECURITY/g)||[]).length,8);for(const name of Object.keys(schema.tables)){a.ok(s.includes("CREATE TABLE public."+name+" ("));a.ok(s.includes("BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public."+name+" FOR EACH STATEMENT"));a.ok(s.includes("ALTER TABLE public."+name+" FORCE ROW LEVEL SECURITY;"))}});
test("fixed query whitelist consists solely of parameterized SELECTs",()=>{for(const [k,q] of Object.entries(E.queries)){a.match(q,/^SELECT /);a.doesNotMatch(q,/;|\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE)\b/i);if(k!=="identity"){a.match(q,/workspace_id=\$1::uuid/);a.match(q,/LIMIT 2$/)}}});
test("isolated reader receipt projects exact immutable identity",async()=>{const {result,calls}=await read(r1());a.equal(result.state,"isolated-evidence-only");a.equal(S.adapt(W,result.source).type,"receipt");a.equal(calls.filter(c=>c.k==="identity").length,2);a.ok(calls.some(c=>c.k==="registrations"));a.ok(calls.some(c=>c.k==="reversalLinks"))});
test("isolated reader finds linked project issue",async()=>{const {result}=await read(i1());a.equal(S.adapt(W,result.source).projectId,P);a.equal(S.adapt(W,result.source).type,"issue")});
test("isolated reader distinguishes return from receipt",async()=>{const {result}=await read(ret(27,28,i1(),0,2));a.equal(S.adapt(W,result.source).type,"return");a.equal(result.source.links.returns[0].originalIssue.id,id(26))});
test("isolated reader reads both transfer legs",async()=>{const {result,calls}=await read(transfer());a.equal(S.adapt(W,result.source).type,"transfer");a.equal(calls.filter(c=>c.k==="transferLinks").length,2);a.equal(calls.filter(c=>c.k==="reversalLinks").length,2)});
test("isolated reader verifies linked PO receipt",async()=>{const {result}=await read(poRec(31,32,0,3));a.equal(S.adapt(W,result.source).po.orderId,ORDER)});
test("primary name refused before first query",async()=>{const f=fake(r1());await a.rejects(E.readOperation({client:f.client,expectedDatabase:"opossum_dev",workspaceId:W,requestId:id(22)}),/disposable/);a.equal(f.calls.length,0)});
test("identity cannot point to primary despite requested name",async()=>a.rejects(read(r1(),{identity:{...meta,database:"opossum_dev"}}),/identity mismatch/));
test("remote host refused",async()=>a.rejects(read(r1(),{identity:{...meta,host:"10.0.0.1"}}),/identity mismatch/));
test("nonstandard port refused",async()=>a.rejects(read(r1(),{identity:{...meta,port:5433}}),/identity mismatch/));
test("superuser refused",async()=>a.rejects(read(r1(),{identity:{...meta,superuser:true}}),/privileged role/));
test("bypass RLS role refused",async()=>a.rejects(read(r1(),{identity:{...meta,bypass_rls:true}}),/privileged role/));
test("read-write transaction refused",async()=>a.rejects(read(r1(),{identity:{...meta,read_only:"off"}}),/READ ONLY/));
test("read committed refused",async()=>a.rejects(read(r1(),{identity:{...meta,isolation:"read committed"}}),/READ ONLY/));
test("transaction start drift rejected",async()=>a.rejects(read(r1(),{identityAfter:{...meta,transaction_start:"2026-12-31T16:00:01.000000Z"}}),/identity changed/));
test("backend drift rejected",async()=>a.rejects(read(r1(),{identityAfter:{...meta,backend_pid:2}}),/identity changed/));
test("missing registry refused",async()=>a.rejects(read(r1(),{override:{registry:[]}}),/missing source/));
test("cross-workspace returned row refused",async()=>a.rejects(read(r1(),{override:{movement:[{...r1().movement,workspace_id:id(99)}]}}),/cross-workspace/));
test("ambiguous link refused",async()=>a.rejects(read(i1(),{override:{issues:[i1().links.issues[0].issue,i1().links.issues[0].issue]}}),/ambiguous/));
test("registration opening refused",async()=>a.rejects(read(r1(),{override:{registrations:[{workspace_id:W,id:id(9)}]}}),/registration/));
test("reversal leg refused",async()=>a.rejects(read(r1(),{override:{reversalLinks:[{workspace_id:W,id:id(9)}]}}),/reversal/));
test("orphan internal transfer link refused",async()=>a.rejects(read(r1(),{override:{transferLinks:[{workspace_id:W,id:id(9)}]}}),/transfer parent/));
test("runtime execution remains sealed",()=>a.throws(R.runtimeExecute,/SEALED/));
test("atomic rehearsal commits material and PO receipt together",()=>{const x=newR([approve()]);submit(x,poRec(31,32,0,3));const s=x.snapshot();a.equal(s.rows.finance_material_cost_origins.length,1);a.equal(s.rows.finance_material_cost_events.length,1);a.equal(s.rows.finance_purchase_allocation_events.length,1);a.equal(s.receipts.length,1);a.equal(s.history.length,1);a.equal(s.rows.finance_material_cost_origins[0].source_sha256,s.rows.finance_purchase_allocation_events[0].source_sha256)});
for(const fault of ["after-source","after-origins","after-events","after-exposure","before-commit"]){
 test("atomic rehearsal rollback "+fault,()=>{const x=newR([approve()]),before=x.snapshot();a.throws(()=>submit(x,poRec(31,32,0,3),fault),/injected rollback/);a.deepEqual(x.snapshot(),before);a.equal(submit(x,poRec(31,32,0,3)).revision,1)});
}
test("PO without approved allocation is rejected without partial material",()=>{const x=newR(),before=x.snapshot();a.throws(()=>submit(x,poRec(31,32,0,3)),/approved zero-start/);a.deepEqual(x.snapshot(),before)});
test("stale revision after a committed command rejected",()=>{const x=newR();submit(x,r1());const before=x.snapshot();a.throws(()=>submit(x,r2(),null,0),/stale/);a.deepEqual(x.snapshot(),before)});
test("identical request replay has no duplicate rows",()=>{const x=newR();submit(x,r1());const before=x.snapshot();a.equal(submit(x,r1(),null,0).replayed,true);a.deepEqual(x.snapshot(),before)});
test("conflicting replay no change",()=>{const x=newR();submit(x,r1());const before=x.snapshot();a.throws(()=>submit(x,rec(21,22,0,6)),/conflicting/);a.deepEqual(x.snapshot(),before)});
test("receipt/issue/return without PO lineage can be rehearsed",()=>{const x=newR();submit(x,r1());submit(x,r2());submit(x,i1());submit(x,ret(27,28,i1(),0,2));const s=x.snapshot();a.equal(s.rows.finance_material_issue_cost_slices.length,2);a.equal(s.rows.finance_material_return_cost_slices.length,1);a.equal(s.revision,4)});
test("PO-related issue unresolved and blocked before any mutation",()=>{const x=newR([approve()]);submit(x,poRec(31,32,0,3));const before=x.snapshot();a.throws(()=>submit(x,issue(41,42,3,2)),/exposure issue\/return unresolved/);a.deepEqual(x.snapshot(),before)});
test("transfer two legs commit together in rehearsal",()=>{const x=newR();submit(x,r1());submit(x,transfer());const e=x.snapshot().rows.finance_material_cost_events.slice(-2);a.deepEqual(e.map(z=>z.quantity_delta),["-2.000000","2.000000"]);a.equal(e[0].origin_id,e[1].origin_id)});
test("schema shape rejects added field, missing field and invalid precision",()=>{const row=plan([],r1()).rows.origins[0],t="finance_material_cost_origins";a.ok(R.checkRow(t,row,W));a.throws(()=>R.checkRow(t,{...row,extra:1},W),/unexpected/);const r={...row};delete r.item_id;a.throws(()=>R.checkRow(t,r,W),/required/);a.throws(()=>R.checkRow(t,{...row,originating_quantity:"1.0000001"},W),/scale/)});
test("schema shape rejects generated column",()=>{const v=poBasis().versionRow;a.throws(()=>R.checkRow("finance_purchase_allocation_versions",{...v,settled_line_usd:"1000.00"},W),/generated/)});
test("schema shape rejects wrong scope and invalid source fingerprint",()=>{const r=plan([],r1()).rows.origins[0];a.throws(()=>R.checkRow("finance_material_cost_origins",{...r,workspace_id:id(99)},W),/workspace/);a.throws(()=>R.checkRow("finance_material_cost_origins",{...r,source_sha256:"x"},W),/digest/)});
test("all 14 captured source-query fingerprints match manifest",()=>{const contract=require("./query-contract.json");a.equal(contract.queries.length,14);a.equal(Object.keys(E.queries).length,15);for(const q of contract.queries){a.equal(crypto.createHash("sha256").update(E.queries[q.query]).digest("hex"),q.sha256);a.ok(q.columns.includes("workspace_id"));a.ok(E.queries[q.query].includes("FROM public."+q.relation+" "))}});
