'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const lib=process.env.FIN5C_DIST||path.join(__dirname,'../dist/lib/finance');
const {createFinancialPlanningService:create,PlanningServiceError}=require(path.join(lib,'financialPlanningService.js'));
const {calculateProjectPerformance:calc}=require(path.join(lib,'projectPerformance.js'));
const {describeFinancialPlanning:describe,calculateFinancialScenario:scenario,PlanningContractError}=require(path.join(lib,'financialPlanning.js'));
const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0'),scope={workspaceId:uid(1),projectId:uid(2)},asOf='2027-01-01T08:00:00.000000Z',confirmedAt='2027-01-01T08:01:00.000000Z';
const src=rows=>({complete:true,rows});
const award=()=>({...scope,estimateId:uid(3),revision:'1',snapshot:{id:uid(3),revision:'1',estimatedPrice:'150.00',directCost:'100.00',overheadCost:'20.00',totalCost:'120.00',estimatedProfit:'30.00',lines:[{id:uid(4),category:'material',extendedCost:'50.00'},{id:uid(5),category:'labor',extendedCost:'40.00'},{id:uid(6),category:'equipment',extendedCost:'10.00'}]}});
const move=(n,kind,q)=>({workspaceId:scope.workspaceId,id:uid(n),itemId:uid(10),unitId:uid(11),kind,quantityChange:q,reversed:false});
const issue=(over={})=>({...scope,id:uid(12),reservationId:uid(13),itemId:uid(10),unitId:uid(11),quantity:'3',unitCost:'12.345678',movement:move(14,'consumed','-3'),returns:[{...scope,id:uid(15),issueId:uid(12),quantity:'1',movement:move(16,'received','1')}],...over});
const rate={workspaceId:scope.workspaceId,version:'1',hourlyRate:'30.00',effectiveAt:'2027-01-01T00:00:00.000000Z'};
const shift={...scope,id:uid(20),clockIn:'2027-01-01T01:00:00.000000Z',clockOut:'2027-01-01T02:00:00.000000Z',reviewedAt:'2027-01-01T03:00:00.000000Z',allocations:[{process:'Cut',seconds:'3600'}]};
const po={...scope,orderId:uid(30),itemId:uid(10),status:'ordered',ordered:true,cancelled:false,orderedQuantity:'5',receivedQuantity:'1',unitCost:'10.00',headerProjectId:scope.projectId,jobProjectIds:[scope.projectId,uid(91)]};
const change=(over={})=>({...scope,num:'1',seq:'2',state:'approved',materials:'10.00',labor:'5.00',otherCost:'5.00',markup:'25.00',price:'25.00',...over});
function detail(modify=()=>{}){
 const input={scope,asOf,project:{...scope,recordedValue:'150.00',status:'active'},awards:src([award()]),changes:src([]),issues:src([issue()]),shifts:src([structuredClone(shift)]),rates:src([structuredClone(rate)]),purchasing:src([structuredClone(po)])};modify(input);
 return {contractVersion:'1',mode:'operational_read_only',workspaceId:scope.workspaceId,asOf:input.asOf,item:{project:{id:scope.projectId,reference:'P-1',name:'Example',status:input.project.status},performance:calc(input),evidence:{awards:input.awards.rows.map(a=>({estimateId:a.estimateId,revision:a.revision})),changes:input.changes.rows.filter(c=>['approved','implemented'].includes(c.state)).map(c=>({num:c.num,seq:c.seq,state:c.state})),material:input.issues.rows.map(i=>({issueId:i.id,reservationId:i.reservationId,returnIds:i.returns.map(r=>r.id)})),purchasing:input.purchasing.rows.map(p=>({orderId:p.orderId,itemId:p.itemId})),labor:{reviewedRecordedShiftCount:input.shifts.rows.filter(s=>s.clockOut&&s.reviewedAt).length}}}}
}
const source=()=>({kind:'user_assumption',reference:'Confirmed planning assumption',asOfDate:'2027-01-01'});
const mat=(over={})=>({key:'mat-1',quantity:'3',unit:'sheet',rateUnit:'sheet',unitRateUSD:'5.00',source:source(),...over});
const lab=(over={})=>({key:'lab-1',hours:'2',hourlyRateUSD:'10.00',source:source(),...over});
const lines=rows=>({scopeComplete:true,lines:rows,zeroReason:rows.length?null:'No remaining work explicitly confirmed'});
const other=(over={})=>({basis:'user_assumed_not_recorded',toDateUSD:'2.00',remainingUSD:'3.00',source:source(),...over});
async function setup(d=detail()){
 const b=await describe(scope,d);return {d,b,s:{contractVersion:'1',mode:'explicit_transient_scenario',currency:'USD',scope,scenarioId:uid(90),baselineAsOf:b.asOf,baselineFingerprint:b.baselineFingerprint,confirmedAt,noOverlapConfirmed:true,directScopeConfirmed:true,material:lines([mat()]),labor:lines([lab()]),equipmentOther:other(),overhead:null}}
}
const amount=(v,a)=>{assert.equal(v.state,'available');assert.equal(v.amountUSD,a)};
const unavailable=(v,r)=>{assert.equal(v.state,'unavailable');assert.equal(v.reason,r)};
const has=(r,code,domain)=>assert.ok(r.warnings.some(w=>w.code===code&&(!domain||w.domain===domain)));
const error=code=>e=>e instanceof PlanningContractError&&e.code===code;
const err=code=>e=>e instanceof PlanningServiceError&&e.code===code;
const fresh=(d,t='2027-01-01T08:02:00.000000Z')=>({...d,asOf:t,item:{...d.item,performance:{...d.item.performance,asOf:t}}});
const request=(...scenarios)=>({contractVersion:'1',mode:'compare_transient_scenarios',referenceScenarioId:scenarios[0].scenarioId,scenarios});
async function fixture(d=detail()){const {s,b}=await setup(d);let current=fresh(d),calls=0;const svc=create(async sc=>{calls++;assert.deepEqual(sc,scope);assert.ok(Object.isFrozen(sc));return current});return {s,b,svc,request:request(s),set:v=>{current=v},calls:()=>calls}}
test('prepare exposes complete coverage, no probability or actual other',async()=>{const f=await fixture();const p=await f.svc.prepare(scope);assert.equal(p.readiness.scenarioPossible,true);assert.equal(p.readiness.equipmentOtherActualAvailable,false);assert.equal(p.readiness.validatedRemainingWorkAvailable,false);assert.equal(p.readiness.reliability,'evidence_coverage_not_probability');assert.equal(p.confirmationWindowSeconds,900);assert.equal(p.postingEnabled,false);assert.equal(f.calls(),1)});
test('single fresh equivalent snapshot accepted with both timestamps',async()=>{const f=await fixture(),r=await f.svc.evaluate(scope,f.request);assert.equal(r.confirmedBaselineAsOf,asOf);assert.equal(r.currentSourceAsOf,'2027-01-01T08:02:00.000000Z');assert.equal(r.baselineMatch,'canonical_values_and_evidence_unchanged');assert.notEqual(r.currentSourceFingerprint,r.confirmedBaselineFingerprint);amount(r.scenarios[0].direct.eac,'94.69');assert.equal(f.calls(),1)});
test('same exact snapshot accepted if confirmation equals snapshot',async()=>{const f=await fixture();f.set(detail());f.s.confirmedAt=asOf;assert.equal((await f.svc.evaluate(scope,f.request)).baselineMatch,'exact_snapshot')});
test('two scenarios share a single authorized read and exact differences',async()=>{const f=await fixture(),s2=structuredClone(f.s);s2.scenarioId=uid(91);s2.material.lines[0].unitRateUSD='10';const r=await f.svc.evaluate(scope,request(f.s,s2));assert.equal(f.calls(),1);assert.equal(r.comparisons[1].directEAC.deltaUSD,'15.00');assert.equal(r.comparisons[1].budgetVariance.deltaUSD,'-15.00');assert.equal(r.comparisons[1].directContribution.deltaUSD,'-15.00');assert.equal(r.comparisons[1].contributionPercentagePoints.deltaPercentagePoints,'-10.00');assert.equal(r.comparisons[0].directEAC.deltaUSD,'0.00');assert.equal(r.scenarioReadiness[1].risk,'projected_overrun');assert.equal(r.scenarioReadiness[0].risk,'no_projected_overrun')});
test('selection of non-first reference reverses sign',async()=>{const f=await fixture(),s2=structuredClone(f.s);s2.scenarioId=uid(91);s2.material.lines[0].unitRateUSD='10';const q=request(f.s,s2);q.referenceScenarioId=s2.scenarioId;const r=await f.svc.evaluate(scope,q);assert.equal(r.comparisons[0].directEAC.deltaUSD,'-15.00');assert.equal(r.comparisons[1].directEAC.deltaUSD,'0.00')});
test('partial scenario suppresses only unavailable comparison metrics',async()=>{const f=await fixture(),s2=structuredClone(f.s);s2.scenarioId=uid(91);s2.labor=null;const r=await f.svc.evaluate(scope,request(f.s,s2));assert.equal(r.comparisons[1].materialEAC.deltaUSD,'0.00');assert.equal(r.comparisons[1].directEAC.state,'unavailable');assert.equal(r.comparisons[1].contributionPercentagePoints.state,'unavailable');assert.equal(r.scenarioReadiness[1].risk,'not_assessed')});
test('overhead deltas suppressed without two supplied assumptions',async()=>{const f=await fixture(),s2=structuredClone(f.s);s2.scenarioId=uid(91);s2.overhead=other();const r=await f.svc.evaluate(scope,request(f.s,s2));assert.equal(r.comparisons[1].directPlusAssumedOverhead.state,'unavailable');assert.equal(r.comparisons[1].directEAC.deltaUSD,'0.00')});
test('overhead comparison is separate direct cost delta',async()=>{const f=await fixture();f.s.overhead=other();const s2=structuredClone(f.s);s2.scenarioId=uid(91);s2.overhead.remainingUSD='10';const r=await f.svc.evaluate(scope,request(f.s,s2));assert.equal(r.comparisons[1].directPlusAssumedOverhead.deltaUSD,'7.00');assert.equal(r.comparisons[1].directEAC.deltaUSD,'0.00')});
test('zero assumption is confirmed, not absent',async()=>{const f=await fixture();f.s.material=lines([]);const r=await f.svc.evaluate(scope,f.request);assert.equal(r.scenarioReadiness[0].materialConfirmed,true);amount(r.scenarios[0].material.remaining,'0.00')});
test('negative contribution and overrun remain signed',async()=>{const f=await fixture();f.s.material.lines[0].unitRateUSD='100';const r=await f.svc.evaluate(scope,f.request);assert.equal(r.scenarioReadiness[0].risk,'projected_overrun');assert.ok(r.scenarios[0].direct.contribution.amountUSD.startsWith('-'))});
test('no accounting profit or purchasing included',async()=>{const f=await fixture(),r=await f.svc.evaluate(scope,f.request);assert.equal(r.accountingProfit.state,'unavailable');assert.equal(r.automaticForecast.state,'unavailable');assert.equal(r.procurementExposureIncluded,false);assert.equal(r.persistenceEnabled,false);assert.equal(r.postingEnabled,false)});
test('partial recorded sources flagged without forecast',async()=>{const d=detail(x=>{x.issues.rows[0].unitCost=null});const f=await fixture(d);const p=await f.svc.prepare(scope);assert.equal(p.readiness.scenarioPossible,false);assert.notEqual(p.readiness.material.state,'complete');assert.equal((await f.svc.evaluate(scope,f.request)).scenarioReadiness[0].directEACAvailable,false)});
test('commercial mismatch prevents comparable forecast',async()=>{const d=detail(x=>x.project.recordedValue='151.00'),f=await fixture(d);assert.equal((await f.svc.prepare(scope)).readiness.commercialReconciled,false);assert.equal((await f.svc.evaluate(scope,f.request)).scenarioReadiness[0].directEACAvailable,false)});
test('completed project baseline read only',async()=>{const f=await fixture(detail(x=>x.project.status='completed'));assert.equal((await f.svc.prepare(scope)).readiness.projectOpen,false);await assert.rejects(f.svc.evaluate(scope,f.request),error('SCENARIO_PROJECT_NOT_OPEN'))});
test('on hold warning remains',async()=>{const f=await fixture(detail(x=>x.project.status='on_hold'));const r=await f.svc.evaluate(scope,f.request);has(r.scenarios[0],'PROJECT_ON_HOLD')});
test('15 minute exact boundary allowed',async()=>{const f=await fixture();f.set(fresh(detail(),'2027-01-01T08:15:00.000000Z'));await f.svc.evaluate(scope,f.request)});
test('one microsecond past window rejected',async()=>{const f=await fixture();f.set(fresh(detail(),'2027-01-01T08:15:00.000001Z'));await assert.rejects(f.svc.evaluate(scope,f.request),err('BASELINE_EXPIRED'))});
test('future anchor rejected',async()=>{const f=await fixture();f.set(fresh(detail(),'2027-01-01T07:59:59.999999Z'));await assert.rejects(f.svc.evaluate(scope,f.request),err('INVALID_CONFIRMATION'))});
test('future confirmation rejected',async()=>{const f=await fixture();f.s.confirmedAt='2027-01-01T08:02:00.000001Z';await assert.rejects(f.svc.evaluate(scope,f.request),err('INVALID_CONFIRMATION'))});
test('confirmation before anchor rejected before loading',async()=>{const f=await fixture();f.s.confirmedAt='2027-01-01T07:59:59.999999Z';await assert.rejects(f.svc.evaluate(scope,f.request),err('INVALID_CONFIRMATION'));assert.equal(f.calls(),0)});
for(const [label,change] of [
 ['commercial value',d=>fresh(detail(x=>x.project.recordedValue='151.00'))],
 ['material price',d=>fresh(detail(x=>x.issues.rows[0].unitCost='12.00'))],
 ['labor rate',d=>fresh(detail(x=>x.rates.rows[0].hourlyRate='35.00'))],
 ['purchase exposure',d=>fresh(detail(x=>x.purchasing.rows[0].unitCost='11.00'))],
 ['project status',d=>fresh(detail(x=>x.project.status='on_hold'))],
 ['project name',d=>{d.item.project.name='Changed';return d}],
 ['evidence reference',d=>{d.item.evidence.material[0].issueId=uid(101);return d}],
 ['coverage',d=>fresh(detail(x=>x.issues.rows[0].unitCost=null))]
])test('changed '+label+' forces reconfirmation',async()=>{const f=await fixture();f.set(change(fresh(detail())));await assert.rejects(f.svc.evaluate(scope,f.request),err('BASELINE_CHANGED'))});
test('forged hash fails',async()=>{const f=await fixture();f.s.baselineFingerprint='a'.repeat(64);await assert.rejects(f.svc.evaluate(scope,f.request),err('BASELINE_CHANGED'))});
test('wrong project from loader rejected',async()=>{const f=await fixture(),d=fresh(detail());d.item.project.id=uid(9);f.set(d);await assert.rejects(f.svc.prepare(scope),err('INVALID_SOURCE'))});
test('wrong workspace from loader rejected',async()=>{const f=await fixture(),d=fresh(detail());d.workspaceId=uid(9);f.set(d);await assert.rejects(f.svc.evaluate(scope,f.request),err('INVALID_SOURCE'))});
test('source failure is sanitized',async()=>{const svc=create(async()=>{throw Error('private connection info')});await assert.rejects(svc.prepare(scope),e=>err('SOURCE_UNAVAILABLE')(e)&&e.message==='SOURCE_UNAVAILABLE')});
test('invalid source fails closed',async()=>{const f=await fixture();f.set(null);await assert.rejects(f.svc.prepare(scope),err('INVALID_SOURCE'))});
test('source posting must remain blocked',async()=>{const f=await fixture(),d=fresh(detail());d.item.performance.postingEnabled=true;f.set(d);await assert.rejects(f.svc.prepare(scope),err('INVALID_SOURCE'))});
for(const [label,mutate,code] of [
 ['extra request field',q=>q.role='owner','INVALID_REQUEST'],['incorrect mode',q=>q.mode='persist','INVALID_REQUEST'],
 ['incorrect version',q=>q.contractVersion='2','INVALID_REQUEST'],['empty batch',q=>q.scenarios=[],'INVALID_REQUEST'],
 ['too many scenarios',q=>q.scenarios=Array.from({length:6},(_,i)=>({...q.scenarios[0],scenarioId:uid(i+100)})),'INVALID_REQUEST'],
 ['missing reference',q=>q.referenceScenarioId=uid(99),'INVALID_REQUEST'],['duplicate id',q=>q.scenarios.push(structuredClone(q.scenarios[0])),'INVALID_REQUEST'],
 ['different project',q=>q.scenarios[0].scope={...scope,projectId:uid(99)},'INVALID_REQUEST'],
 ['different workspace',q=>q.scenarios[0].scope={...scope,workspaceId:uid(99)},'INVALID_REQUEST'],
 ['different anchor',q=>q.scenarios.push({...q.scenarios[0],scenarioId:uid(100),baselineAsOf:'2027-01-01T07:59:00.000000Z'}),'INVALID_REQUEST'],
 ['different fingerprint',q=>q.scenarios.push({...q.scenarios[0],scenarioId:uid(100),baselineFingerprint:'a'.repeat(64)}),'INVALID_REQUEST'],
 ['invalid date',q=>q.scenarios[0].baselineAsOf='2027-02-30T08:00:00.000000Z','INVALID_REQUEST'],
 ['noncanonical timestamp',q=>q.scenarios[0].confirmedAt='2027-01-01T08:01:00Z','INVALID_REQUEST'],
 ['numeric scenario input',q=>q.scenarios[0].material.lines[0].quantity=3,'INVALID_REQUEST'],
 ['oversized string',q=>q.scenarios[0].material.lines[0].source.reference='x'.repeat(2001),'COMPARISON_LIMIT'],
 ['oversized line set',q=>q.scenarios[0].material.lines=Array(501).fill(q.scenarios[0].material.lines[0]),'COMPARISON_LIMIT'],
 ['extra scenario field',q=>q.scenarios[0].postingEnabled=true,'INVALID_REQUEST']
])test('reject '+label+' before source load',async()=>{const f=await fixture();mutate(f.request);await assert.rejects(f.svc.evaluate(scope,f.request),err(code));assert.equal(f.calls(),0)});
test('invalid trusted scope rejected before source load',async()=>{const f=await fixture();await assert.rejects(f.svc.prepare({...scope,role:'owner'}),err('INVALID_SCOPE'));assert.equal(f.calls(),0)});
test('invalid unit still rejected by canonical contract',async()=>{const f=await fixture();f.s.material.lines[0].rateUnit='foot';await assert.rejects(f.svc.evaluate(scope,f.request),error('INVALID_SCENARIO'))});
test('batch fails atomically on invalid second scenario',async()=>{const f=await fixture(),s2=structuredClone(f.s);s2.scenarioId=uid(91);s2.noOverlapConfirmed=false;await assert.rejects(f.svc.evaluate(scope,request(f.s,s2)),error('INVALID_SCENARIO'));assert.equal(f.calls(),1)});
test('request copy protects against mutation during read',async()=>{const {s,d}=await setup();const svc=create(async()=>{s.material.lines[0].unitRateUSD='100';return fresh(d)});const r=await svc.evaluate(scope,request(s));amount(r.scenarios[0].direct.eac,'94.69')});
test('five scenarios allowed, no ranking or selection invented',async()=>{const f=await fixture(),scenarios=Array.from({length:5},(_,i)=>({...structuredClone(f.s),scenarioId:uid(100+i)}));const r=await f.svc.evaluate(scope,request(...scenarios));assert.deepEqual(r.scenarios.map(x=>x.scenarioId),scenarios.map(x=>x.scenarioId));assert.equal(r.comparisons.length,5);assert.equal(f.calls(),1)});
test('concurrent requests never share source values',async()=>{const f=await fixture();const [a,b]=await Promise.all([f.svc.evaluate(scope,f.request),f.svc.evaluate(scope,f.request)]);assert.deepEqual(a,b);assert.equal(f.calls(),2)});
test('canonical key ordering does not invalidate equivalent source',async()=>{const f=await fixture(),d=fresh(detail());const reverse=o=>Array.isArray(o)?o.map(reverse):o&&typeof o==='object'?Object.fromEntries(Object.entries(o).reverse().map(([k,v])=>[k,reverse(v)])):o;f.set(reverse(d));await f.svc.evaluate(scope,f.request)});
test('large exact comparison remains decimal without floating arithmetic',async()=>{const f=await fixture(),s2=structuredClone(f.s);s2.scenarioId=uid(91);s2.material.lines[0]=mat({quantity:'10000000000000',unitRateUSD:'123.456789'});const r=await f.svc.evaluate(scope,request(f.s,s2));assert.equal(r.comparisons[1].materialEAC.deltaUSD,'1234567889999985.00')});
