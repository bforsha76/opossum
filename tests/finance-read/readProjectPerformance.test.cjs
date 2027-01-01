'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),path=require('node:path');
const base=process.env.FIN4C_DIST||__dirname,ext=process.env.FIN4C_DIST?'.js':'.ts';
const S=require(path.join(base,'readProjectPerformance'+ext)),Q=require(path.join(base,'projectPerformanceQueries'+ext));
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const w=id(1),p=id(2),p2=id(3),other=id(99),scope={workspaceId:w,role:'owner'};
const bound=(projectId=p)=>({workspaceId:w,projectId}),t=h=>'2026-12-31T'+String(h).padStart(2,'0')+':00:00.000000Z';
const project=(projectId=p)=>({...bound(projectId),reference:'P-1',name:'Project',status:'in_progress',recordedValue:'150.00'});
const award=(projectId=p)=>({...bound(projectId),estimateId:id(10),revision:'1',snapshot:{id:id(10),revision:'1',estimatedPrice:'150',directCost:'100',overheadCost:'20',totalCost:'120',estimatedProfit:'30',lines:[{id:id(11),category:'material',extendedCost:'60'},{id:id(12),category:'labor',extendedCost:'40'}],sensitive:'DO NOT RETURN'}});
const change=()=>({...bound(),num:'1',seq:'3',state:'approved',materials:'10',labor:'5',otherCost:'0',markup:'0',price:'15'});
const movement=(n,kind,quantityChange)=>({id:id(n),workspaceId:w,itemId:id(21),unitId:id(22),kind,quantityChange,reversed:false});
const issue=()=>({...bound(),id:id(20),reservationId:id(23),itemId:id(21),unitId:id(22),quantity:'3',unitCost:'10',movement:movement(24,'consumed','-3')});
const ret=()=>({...bound(),id:id(25),issueId:id(20),quantity:'1',movement:movement(26,'received','1')});
const shift=()=>({...bound(),id:id(30),clockIn:t(1),clockOut:t(2),reviewedAt:t(3)});
const allocation=()=>({...bound(),shiftId:id(30),process:'Cut',seconds:'3600'});
const rate=()=>({workspaceId:w,version:'1',hourlyRate:'30',effectiveAt:t(0)});
const po=()=>({...bound(),orderId:id(40),itemId:id(21),status:'ordered',ordered:true,cancelled:false,orderedQuantity:'5',receivedQuantity:'2',unitCost:'7',headerProjectId:p,jobProjectIds:[other]});
function fixture(){
 const data=new Map([[Q.SNAPSHOT,[{asOf:t(23),readOnly:'on',isolation:'repeatable read'}]],[Q.PROJECT_DETAIL,[project()]],[Q.PROJECT_PAGE,[project()]],
 [Q.AWARDS,[award()]],[Q.CHANGES,[]],[Q.ISSUES,[issue()]],[Q.RETURNS,[ret()]],[Q.SHIFTS,[shift()]],[Q.ALLOCATIONS,[allocation()]],[Q.RATES,[rate()]],[Q.PURCHASES,[po()]]]);
 const calls=[];const c={query:async(sql,params)=>{calls.push({sql,params});a.ok(data.has(sql),'unexpected SQL');const r=data.get(sql);if(r instanceof Error)throw r;return {rows:r}}};
 return {data,c,calls};
}
const detail=f=>S.readProjectDetail(f.c,scope,p),page=(f,req={limit:10,after:null})=>S.readProjectRegister(f.c,scope,req);
function testDetail(name,edit,check){test(name,async()=>{const f=fixture();edit(f);check(await detail(f),f)})}
function stop(name,edit,code='INVALID_SOURCE_RESULT'){test(name,async()=>{const f=fixture();edit(f);await a.rejects(detail(f),e=>e instanceof S.PerformanceReadError&&e.code===code)})}
testDetail('detail cost bridge, provenance refs and no private snapshot or worker data',()=>{},(r,f)=>{
 const x=r.item.performance;a.equal(x.commercial.reconciliation,'matched');a.equal(x.operational.material.amount,'20.00');a.equal(x.operational.labor.amount,'30.00');a.equal(x.variance.material.amount,'40.00');a.equal(x.purchasing.associatedLineExposure.amount,'21.00');a.equal(x.margin.state,'unavailable');a.equal(x.postingEnabled,false);
 a.equal(r.item.evidence.material[0].issueId,id(20));a.deepEqual(r.item.evidence.material[0].returnIds,[id(25)]);a.equal(r.item.evidence.labor.reviewedRecordedShiftCount,1);const j=JSON.stringify(r);a.ok(!j.includes('DO NOT RETURN')&&!j.includes(id(30))&&!j.includes(other));
 a.equal(f.calls.length,10);a.deepEqual(f.calls[1].params,[w,p]);for(const call of f.calls.slice(2)){a.deepEqual(call.params,call.sql===Q.RATES?[w]:[w,[p]])}
});
testDetail('approved change bridge joined independently',f=>{f.data.get(Q.PROJECT_DETAIL)[0].recordedValue='165';f.data.set(Q.CHANGES,[change()])},r=>{a.equal(r.item.performance.commercial.derivedValue,'165.00');a.equal(r.item.performance.planned.material.amount,'70.00')});
testDetail('missing material cost remains unavailable',f=>f.data.get(Q.ISSUES)[0].unitCost=null,r=>a.equal(r.item.performance.operational.material.state,'unavailable'));
testDetail('invalid reservation or movement evidence remains incomplete',f=>f.data.get(Q.ISSUES)[0].quantity='INVALID',r=>a.equal(r.item.performance.operational.material.state,'unavailable'));
testDetail('reversed material return invalid',f=>f.data.get(Q.RETURNS)[0].movement.reversed=true,r=>a.equal(r.item.performance.operational.material.state,'unavailable'));
testDetail('receipt quantity reconciliation failure visible',f=>f.data.get(Q.PURCHASES)[0].receivedQuantity='INVALID',r=>a.equal(r.item.performance.purchasing.associatedLineExposure.state,'unavailable'));
testDetail('missing rates not substituted',f=>f.data.set(Q.RATES,[]),r=>a.equal(r.item.performance.operational.labor.state,'unavailable'));
testDetail('multiple award refs no invented commercial value',f=>f.data.get(Q.AWARDS).push({...award(),estimateId:id(75)}),r=>a.equal(r.item.performance.commercial.original.state,'unavailable'));
testDetail('oversized or missing snapshot unavailable',f=>f.data.get(Q.AWARDS)[0].snapshot=null,r=>a.equal(r.item.performance.commercial.original.state,'unavailable'));
testDetail('missing allocation results in invalid reviewed time',f=>f.data.set(Q.ALLOCATIONS,[]),r=>a.equal(r.item.performance.operational.labor.state,'unavailable'));
testDetail('complete empty domain returns only recorded zero',f=>{for(const q of [Q.ISSUES,Q.RETURNS,Q.SHIFTS,Q.ALLOCATIONS,Q.PURCHASES])f.data.set(q,[])},r=>{a.equal(r.item.performance.operational.material.amount,'0.00');a.equal(r.item.performance.operational.labor.amount,'0.00');a.equal(r.item.performance.margin.state,'unavailable')});
stop('unknown project generic not found',f=>f.data.set(Q.PROJECT_DETAIL,[]),'PROJECT_NOT_FOUND');
stop('wrong project id from source',f=>f.data.set(Q.PROJECT_DETAIL,[project(p2)]));
stop('wrong project workspace',f=>f.data.get(Q.PROJECT_DETAIL)[0].workspaceId=other);
stop('duplicate project detail row rejected',f=>f.data.get(Q.PROJECT_DETAIL).push(project()),'INVALID_SOURCE_RESULT');
stop('not read only',f=>f.data.get(Q.SNAPSHOT)[0].readOnly='off','READ_CONTEXT_REQUIRED');
stop('wrong isolation',f=>f.data.get(Q.SNAPSHOT)[0].isolation='read committed','READ_CONTEXT_REQUIRED');
stop('bad timestamp',f=>f.data.get(Q.SNAPSHOT)[0].asOf='2026-02-31T00:00:00.000000Z');
for(const key of ['AWARDS','CHANGES','ISSUES','RETURNS','SHIFTS','ALLOCATIONS','PURCHASES']){
 stop('foreign workspace '+key,f=>{if(key==='CHANGES')f.data.set(Q.CHANGES,[change()]);f.data.get(Q[key])[0].workspaceId=other});
 stop('foreign project '+key,f=>{if(key==='CHANGES')f.data.set(Q.CHANGES,[change()]);f.data.get(Q[key])[0].projectId=other});
 stop('overflow '+key,f=>f.data.set(Q[key],Array.from({length:2001},()=>({}))),'SOURCE_LIMIT_EXCEEDED');
}
stop('rate foreign workspace',f=>f.data.get(Q.RATES)[0].workspaceId=other);
stop('rate overflow',f=>f.data.set(Q.RATES,Array.from({length:2001},()=>rate())),'SOURCE_LIMIT_EXCEEDED');
stop('orphan return',f=>f.data.get(Q.RETURNS)[0].issueId=other);
stop('orphan process allocation',f=>f.data.get(Q.ALLOCATIONS)[0].shiftId=other);
stop('duplicate issue',f=>f.data.get(Q.ISSUES).push(issue()));
stop('duplicate shift',f=>f.data.get(Q.SHIFTS).push(shift()));
stop('duplicate purchase',f=>f.data.get(Q.PURCHASES).push(po()));
stop('extra unexpected source fields',f=>f.data.get(Q.SHIFTS)[0].worker_name='private');
stop('missing movement',f=>f.data.get(Q.ISSUES)[0].movement=null);
stop('raw DB error sanitized',f=>f.data.set(Q.PURCHASES,new Error('sensitive db context')),'SOURCE_UNAVAILABLE');
test('register batch two projects with only scoped evidence and fixed queries',async()=>{const f=fixture();f.data.set(Q.PROJECT_PAGE,[project(),project(p2)]);f.data.get(Q.AWARDS).push(award(p2));const r=await page(f);a.equal(r.items.length,2);a.equal(r.items[0].performance.operational.material.amount,'20.00');a.equal(r.items[1].performance.operational.material.amount,'0.00');a.equal(r.nextCursor,null);a.equal(f.calls.length,10);a.deepEqual(f.calls[2].params,[w,[p,p2]]);a.ok(!Object.hasOwn(r.items[0],'evidence'))});
test('keyset sentinel not loaded into evidence',async()=>{const f=fixture();f.data.set(Q.PROJECT_PAGE,[project(),project(p2)]);const r=await page(f,{limit:1,after:null});a.equal(r.items.length,1);a.equal(r.nextCursor,p);a.deepEqual(f.calls[1].params,[w,null,2]);a.deepEqual(f.calls[2].params,[w,[p]])});
test('empty register only performs snapshot and projects query',async()=>{const f=fixture();f.data.set(Q.PROJECT_PAGE,[]);const r=await page(f);a.deepEqual(r.items,[]);a.equal(r.nextCursor,null);a.equal(f.calls.length,2)});
test('nonmonotonic project page rejected',async()=>{const f=fixture();f.data.set(Q.PROJECT_PAGE,[project(p2),project()]);await a.rejects(page(f),{code:'INVALID_SOURCE_RESULT'})});
test('repeated cursor rejected',async()=>{const f=fixture();await a.rejects(page(f,{limit:1,after:p}),{code:'INVALID_SOURCE_RESULT'})});
for(const req of [{limit:0,after:null},{limit:11,after:null},{limit:1.2,after:null},{limit:1,after:'bad'}])test('invalid register param '+JSON.stringify(req),async()=>{const f=fixture();await a.rejects(page(f,req),{code:'READ_CONTEXT_REQUIRED'});a.equal(f.calls.length,0)});
test('manager and invalid project rejected before any query',async()=>{const f=fixture();await a.rejects(S.readProjectDetail(f.c,{workspaceId:w,role:'manager'},p),{code:'READ_CONTEXT_REQUIRED'});await a.rejects(S.readProjectDetail(f.c,scope,'x'),{code:'READ_CONTEXT_REQUIRED'});a.equal(f.calls.length,0)});
test('static SQL only selects, no sealed table reads, scoped placeholders and overflow sentinel',()=>{for(const [k,sql] of Object.entries(Q)){a.match(sql,/^SELECT /);a.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE)\b/i);a.doesNotMatch(sql,/public\.finance_/);if(!['SNAPSHOT','PROJECT_PAGE','PROJECT_DETAIL'].includes(k)){a.match(sql,/\$1::uuid/);a.match(sql,/LIMIT 2001/);if(k!=='RATES')a.match(sql,/\$2::uuid\[\]/)}}});
test('receipt guard and workspace joins are explicit',()=>{a.match(Q.PURCHASES,/rec\.qty=l\.received_quantity/);a.match(Q.PURCHASES,/m\.quantity_change=t\.quantity/);a.match(Q.PURCHASES,/inventory_stock_reversals/);a.match(Q.ISSUES,/r\.issued_quantity=/);a.match(Q.RETURNS,/t\.workspace_id,t\.issue_id/);a.match(Q.AWARDS,/h\.workspace_id,h\.estimate_record_id,h\.revision/)});
