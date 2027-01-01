'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const lib=process.env.FIN5C_DIST||path.join(__dirname,'../dist/lib/finance');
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
 const input={scope,asOf,project:{...scope,recordedValue:'150.00',status:'active'},awards:src([award()]),changes:src([]),issues:src([issue()]),shifts:src([shift]),rates:src([rate]),purchasing:src([po])};modify(input);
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
test('qualified recorded baseline remains separate and unforecast',async()=>{const {b}=await setup();assert.equal(b.recorded.material.amount,'24.69');assert.equal(b.recorded.labor.amount,'30.00');assert.equal(b.recorded.knownMaterialAndLaborSubtotal,'54.69');assert.equal(b.planned.revisedDirectBudget,'100.00');assert.equal(b.commercial.derivedValue,'150.00');unavailable(b.automaticForecast,'NO_VALIDATED_REMAINING_WORK');assert.equal(b.purchasing.includedInForecast,false);assert.equal(b.postingEnabled,false)});
test('exact example EAC, contribution and variance',async()=>{const {d,s}=await setup(),r=await scenario(scope,d,s);amount(r.material.remaining,'15.00');amount(r.material.eac,'39.69');amount(r.labor.eac,'50.00');amount(r.equipmentOther.eac,'5.00');amount(r.direct.remaining,'38.00');amount(r.direct.eac,'94.69');amount(r.direct.variance,'5.31');amount(r.direct.contribution,'55.31');assert.equal(r.direct.contributionPercent.percent,'36.87');assert.equal(r.equipmentOther.recorded.state,'unavailable');assert.equal(r.equipmentOther.eac.basis,'scenario_assumption');has(r,'SCENARIO_EAC_ABOVE_BUDGET','labor')});
test('overhead stays distinct from direct contribution',async()=>{const {d,s}=await setup();s.overhead=other({toDateUSD:'8',remainingUSD:'12'});const r=await scenario(scope,d,s);amount(r.overhead.assumedTotal,'20.00');amount(r.overhead.directPlusAssumedOverhead,'114.69');amount(r.direct.contribution,'55.31');unavailable(r.accountingProfit,'NO_ACCOUNTING_PROFIT_SOURCE')});
test('omitted overhead never becomes zero',async()=>{const {d,s}=await setup(),r=await scenario(scope,d,s);unavailable(r.overhead.assumedTotal,'OVERHEAD_NOT_PROVIDED');unavailable(r.overhead.directPlusAssumedOverhead,'OVERHEAD_NOT_PROVIDED')});
test('explicit zero remaining domains are not missing',async()=>{const {d,s}=await setup();s.material=lines([]);s.labor=lines([]);s.equipmentOther=other({toDateUSD:'0',remainingUSD:'0'});const r=await scenario(scope,d,s);amount(r.direct.remaining,'0.00');amount(r.direct.eac,'54.69')});
test('missing material remains unavailable',async()=>{const {d,s}=await setup();s.material=null;const r=await scenario(scope,d,s);unavailable(r.material.remaining,'ASSUMPTION_NOT_PROVIDED');unavailable(r.direct.eac,'INCOMPLETE_DIRECT_COST_BASIS')});
test('missing labor remains unavailable',async()=>{const {d,s}=await setup();s.labor=null;const r=await scenario(scope,d,s);unavailable(r.labor.eac,'ASSUMPTION_NOT_PROVIDED');unavailable(r.direct.remaining,'INCOMPLETE_DIRECT_COST_BASIS')});
test('missing other suppresses full direct EAC and contribution',async()=>{const {d,s}=await setup();s.equipmentOther=null;const r=await scenario(scope,d,s);unavailable(r.direct.eac,'INCOMPLETE_DIRECT_COST_BASIS');unavailable(r.direct.contribution,'INCOMPLETE_DIRECT_COST_BASIS');has(r,'SCENARIO_DIRECT_COST_INCOMPLETE')});
test('unconfirmed whole scope suppresses overall but retains domain',async()=>{const {d,s}=await setup();s.directScopeConfirmed=false;const r=await scenario(scope,d,s);amount(r.material.eac,'39.69');unavailable(r.direct.eac,'DIRECT_SCOPE_NOT_CONFIRMED')});
test('material exact products aggregate and round once',async()=>{const {d,s}=await setup();s.material=lines([mat({quantity:'1',unitRateUSD:'0.005'}),mat({key:'mat-2',quantity:'1',unitRateUSD:'0.005'})]);amount((await scenario(scope,d,s)).material.remaining,'0.01')});
test('material half-cent rounds up',async()=>{const {d,s}=await setup();s.material=lines([mat({quantity:'1',unitRateUSD:'0.005'})]);amount((await scenario(scope,d,s)).material.remaining,'0.01')});
test('material below half-cent rounds zero',async()=>{const {d,s}=await setup();s.material=lines([mat({quantity:'1',unitRateUSD:'0.004999'})]);amount((await scenario(scope,d,s)).material.remaining,'0.00')});
test('labor aggregate exact micro hours',async()=>{const {d,s}=await setup();s.labor=lines([lab({hours:'.5'.replace('.','0.'),hourlyRateUSD:'0.01'}),lab({key:'lab-2',hours:'0.5',hourlyRateUSD:'0.01'})]);amount((await scenario(scope,d,s)).labor.remaining,'0.01')});
test('large values preserve exact cents beyond IEEE 754',async()=>{const {d,s}=await setup();s.material=lines([mat({quantity:'10000000000000',unitRateUSD:'123.456789'})]);amount((await scenario(scope,d,s)).material.remaining,'1234567890000000.00')});
test('positive overrun produces negative variance and contribution',async()=>{const {d,s}=await setup();s.material=lines([mat({quantity:'100',unitRateUSD:'10.00'})]);const r=await scenario(scope,d,s);amount(r.direct.variance,'-979.69');amount(r.direct.contribution,'-929.69');assert.equal(r.direct.contributionPercent.percent,'-619.79');has(r,'SCENARIO_EAC_ABOVE_BUDGET','direct')});
test('zero commercial value suppresses ratio only',async()=>{const d=detail(x=>{const a=x.awards.rows[0];Object.assign(a.snapshot,{estimatedPrice:'0',directCost:'0',totalCost:'0',overheadCost:'0',estimatedProfit:'0'});a.snapshot.lines=[];x.project.recordedValue='0'});const {s}=await setup(d),r=await scenario(scope,d,s);amount(r.direct.contribution,'-94.69');unavailable(r.direct.contributionPercent,'NO_POSITIVE_COMMERCIAL_VALUE')});
test('commercial mismatch prevents EAC, variance and contribution',async()=>{const {d,s,b}=await setup(detail(x=>x.project.recordedValue='149'));const r=await scenario(scope,d,s);has(b,'COMMERCIAL_MISMATCH');amount(r.material.remaining,'15.00');unavailable(r.material.eac,'COMMERCIAL_NOT_RECONCILED');unavailable(r.direct.contribution,'COMMERCIAL_NOT_RECONCILED')});
test('signed credit is preserved in revised budget',async()=>{const d=detail(x=>{x.changes.rows=[change({materials:'-10',labor:'0',otherCost:'0',markup:'0',price:'-10'})];x.project.recordedValue='140'});const {b,s}=await setup(d);assert.equal(b.planned.revisedDirectBudget,'90.00');amount((await scenario(scope,d,s)).direct.variance,'-4.69')});
test('no award blocks commercial comparison',async()=>{const {d,s,b}=await setup(detail(x=>x.awards.rows=[]));has(b,'COMMERCIAL_UNAVAILABLE');unavailable((await scenario(scope,d,s)).direct.eac,'COMMERCIAL_NOT_RECONCILED')});
test('multiple awards remain ambiguous',async()=>{const {d,s,b}=await setup(detail(x=>{const a=award();a.estimateId=uid(98);a.snapshot.id=a.estimateId;x.awards.rows.push(a)}));has(b,'COMMERCIAL_UNAVAILABLE');unavailable((await scenario(scope,d,s)).material.eac,'COMMERCIAL_NOT_RECONCILED')});
test('unpriced material cannot be made complete by scenario',async()=>{const {d,s,b}=await setup(detail(x=>x.issues.rows=[issue({unitCost:null})]));has(b,'RECORDED_SOURCE_INCOMPLETE','material');const r=await scenario(scope,d,s);unavailable(r.material.eac,'INCOMPLETE_RECORDED_SOURCE');unavailable(r.direct.eac,'INCOMPLETE_DIRECT_COST_BASIS')});
test('open shift blocks labor EAC',async()=>{const {d,s}=await setup(detail(x=>x.shifts.rows=[{...shift,clockOut:null,reviewedAt:null,allocations:[]} ]));unavailable((await scenario(scope,d,s)).labor.eac,'INCOMPLETE_RECORDED_SOURCE')});
test('missing historical rate blocks labor EAC',async()=>{const {d,s}=await setup(detail(x=>x.rates.rows=[]));unavailable((await scenario(scope,d,s)).labor.eac,'INCOMPLETE_RECORDED_SOURCE')});
test('incomplete source scan blocks eac even with known subtotal',async()=>{const {d,s,b}=await setup(detail(x=>x.issues.complete=false));assert.equal(b.recorded.material.state,'partial');unavailable((await scenario(scope,d,s)).material.eac,'INCOMPLETE_RECORDED_SOURCE')});
test('baseline recorded over budget warning',async()=>{const {b}=await setup(detail(x=>x.issues.rows=[issue({unitCost:'100'})]));has(b,'RECORDED_COST_ABOVE_BUDGET','material')});
test('partial known subtotal over budget warning not complete cost',async()=>{const {b}=await setup(detail(x=>{x.issues.rows=[issue({unitCost:'100'})];x.issues.complete=false}));has(b,'KNOWN_SUBTOTAL_ABOVE_BUDGET','material');assert.equal(b.recorded.material.state,'partial')});
test('PO face value never changes EAC',async()=>{const a=await setup(),b=await setup(detail(x=>x.purchasing.rows=[{...po,unitCost:'99999'}]));assert.equal((await scenario(scope,a.d,a.s)).direct.eac.amountUSD,(await scenario(scope,b.d,b.s)).direct.eac.amountUSD)});
test('FIN4 returned material remains net actual, not repriced',async()=>{const {d,s}=await setup();s.material=lines([mat({unitRateUSD:'100'})]);const r=await scenario(scope,d,s);assert.equal(r.material.recorded.amount,'24.69');amount(r.material.eac,'324.69')});
test('on hold is contextual warning only',async()=>{const {d,s}=await setup(detail(x=>x.project.status='on_hold'));has(await scenario(scope,d,s),'PROJECT_ON_HOLD','project')});
for(const status of ['completed','cancelled'])test('closed lifecycle blocks scenario '+status,async()=>{const {d,s,b}=await setup(detail(x=>x.project.status=status));has(b,'PROJECT_NOT_OPEN_FOR_SCENARIO');await assert.rejects(scenario(scope,d,s),error('SCENARIO_PROJECT_NOT_OPEN'))});
test('fingerprint deterministic across same input',async()=>{const d=detail(),a=await describe(scope,d),b=await describe(scope,JSON.parse(JSON.stringify(d)));assert.equal(a.baselineFingerprint,b.baselineFingerprint);assert.match(a.baselineFingerprint,/^[0-9a-f]{64}$/)});
test('fingerprint changes on different snapshot',async()=>{const a=await setup(),b=await setup(detail(x=>x.asOf='2027-01-01T08:00:00.000001Z'));assert.notEqual(a.b.baselineFingerprint,b.b.baselineFingerprint);await assert.rejects(scenario(scope,b.d,a.s),error('STALE_BASELINE'))});
test('fingerprint changes on different amounts',async()=>{const a=await setup(),b=await setup(detail(x=>x.issues.rows=[issue({unitCost:'10'})]));await assert.rejects(scenario(scope,b.d,a.s),error('STALE_BASELINE'))});
test('fingerprint binds evidence even when amounts unchanged',async()=>{const a=await setup(),d=structuredClone(a.d);d.item.evidence.material[0].issueId=uid(89);await assert.rejects(scenario(scope,d,a.s),error('STALE_BASELINE'))});
test('does not mutate baseline or scenario',async()=>{const {d,s}=await setup(),before=JSON.stringify({d,s});await scenario(scope,d,s);assert.equal(JSON.stringify({d,s}),before)});
test('cross workspace scenario blocked',async()=>{const {d,s}=await setup();s.scope={...scope,workspaceId:uid(99)};await assert.rejects(scenario(scope,d,s),error('SCOPE_MISMATCH'))});
test('cross project scenario blocked',async()=>{const {d,s}=await setup();s.scope={...scope,projectId:uid(99)};await assert.rejects(scenario(scope,d,s),error('SCOPE_MISMATCH'))});
test('foreign baseline rejected',async()=>{await assert.rejects(describe({...scope,workspaceId:uid(99)},detail()),error('INVALID_BASELINE'))});
test('foreign project baseline rejected',async()=>{await assert.rejects(describe({...scope,projectId:uid(99)},detail()),error('INVALID_BASELINE'))});
test('unexpected authority field in scope rejected',async()=>{await assert.rejects(describe({...scope,role:'admin'},detail()),error('SCOPE_MISMATCH'))});
for(const [label,mutate] of [
 ['wrong fingerprint',s=>s.baselineFingerprint='0'.repeat(64)],['wrong asOf',s=>s.baselineAsOf='2027-01-01T07:00:00.000000Z']
])test(label,async()=>{const {d,s}=await setup();mutate(s);await assert.rejects(scenario(scope,d,s),error('STALE_BASELINE'))});
for(const [label,mutate] of [
 ['currency',s=>s.currency='EUR'],['posting flag',s=>s.postingEnabled=true],['unknown progress',s=>s.progress=50],
 ['unconfirmed overlap',s=>s.noOverlapConfirmed=false],['invalid direct confirmation',s=>s.directScopeConfirmed='yes'],
 ['missing currency',s=>delete s.currency],['unknown role',s=>s.role='owner'],['invalid uuid',s=>s.scenarioId='bad'],
 ['bad timestamp',s=>s.confirmedAt='2027-01-01'],['confirmation before snapshot',s=>s.confirmedAt='2027-01-01T07:00:00.000000Z'],
 ['future price date',s=>s.material.lines[0].source.asOfDate='2027-01-02'],['impossible calendar date',s=>s.material.lines[0].source.asOfDate='2026-02-30'],
 ['vendor masquerading as user input',s=>s.material.lines[0].source.kind='vendor_verified'],['empty provenance',s=>s.labor.lines[0].source.reference=''],
 ['control provenance',s=>s.labor.lines[0].source.reference='bad\ntext'],['unit mismatch',s=>s.material.lines[0].rateUnit='ea'],
 ['uppercase unit not canonical',s=>s.material.lines[0].unit='SHEET'],['zero material quantity',s=>s.material.lines[0].quantity='0'],
 ['negative material quantity',s=>s.material.lines[0].quantity='-1'],['scientific quantity',s=>s.material.lines[0].quantity='1e3'],
 ['number quantity',s=>s.material.lines[0].quantity=1],['leading zero quantity',s=>s.material.lines[0].quantity='01'],
 ['excess material precision',s=>s.material.lines[0].unitRateUSD='1.0000001'],['negative material rate',s=>s.material.lines[0].unitRateUSD='-1'],
 ['excess material bound',s=>s.material.lines[0].quantity='100000000000000'],['zero hours',s=>s.labor.lines[0].hours='0'],
 ['negative hours',s=>s.labor.lines[0].hours='-1'],['rate extra precision',s=>s.labor.lines[0].hourlyRateUSD='1.001'],
 ['negative rate',s=>s.labor.lines[0].hourlyRateUSD='-1'],['duplicate material',s=>s.material.lines.push(mat())],
 ['duplicate cross domain key',s=>s.labor.lines[0].key='mat-1'],['bad key',s=>s.material.lines[0].key='BAD'],
 ['empty with no explicit reason',s=>s.material={scopeComplete:true,lines:[],zeroReason:null}],
 ['unconfirmed line scope',s=>s.material.scopeComplete=false],['nonempty zero reason',s=>s.material.zeroReason='zero'],
 ['too many lines',s=>s.material.lines=Array.from({length:501},(_,i)=>mat({key:'m'+i}))],['negative other actual',s=>s.equipmentOther.toDateUSD='-1'],
 ['number other remaining',s=>s.equipmentOther.remainingUSD=0],['other actual claimed recorded',s=>s.equipmentOther.basis='recorded'],
 ['unbounded overhead',s=>s.overhead=other({remainingUSD:'100000000000000'})]
])test('reject '+label,async()=>{const {d,s}=await setup();mutate(s);await assert.rejects(scenario(scope,d,s),error('INVALID_SCENARIO'))});
for(const [label,mutate] of [
 ['malformed baseline',d=>d.item.performance.currency='EUR'],['fabricated variance',d=>d.item.performance.variance.material.amount='99.00'],
 ['wrong baseline scope',d=>d.item.performance.scope.projectId=uid(99)],['fake budget',d=>d.item.performance.planned.revisedDirectBudget='1.00'],
 ['missing matched award evidence',d=>d.item.evidence.awards=[]],['extra matched change evidence',d=>d.item.evidence.changes=[{num:'1',seq:'1',state:'approved'}]],
 ['unknown status',d=>{d.item.project.status='other';d.item.performance.projectStatus='other'}],['posting enabled',d=>d.item.performance.postingEnabled=true]
])test('reject '+label,async()=>{const d=detail();mutate(d);await assert.rejects(describe(scope,d),error('INVALID_BASELINE'))});
test('explicit zero unit price and rate retain provenance',async()=>{const {d,s}=await setup();s.material.lines[0].unitRateUSD='0';s.labor.lines[0].hourlyRateUSD='0';const r=await scenario(scope,d,s);amount(r.material.remaining,'0.00');amount(r.labor.remaining,'0.00');assert.equal(r.assumptions.material.lines[0].source.kind,'user_assumption');assert.equal(r.persistenceEnabled,false)});
