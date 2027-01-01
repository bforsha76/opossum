'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const lib=process.env.FIN4F_DIST||path.join(__dirname,'../local/dist');
const {calculateProjectPerformance:calc}=require(path.join(lib,'projectPerformance.js'));
const {parseRegister,parseDetail,loadProjectFinance,createProjectLoader,formatProjectUSD}=require(path.join(lib,'projectPerformanceClient.js'));
const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0'),w=uid(1),p=uid(2),scope={workspaceId:w,projectId:p},asOf='2026-12-31T23:00:00.000000Z';
const src=rows=>({complete:true,rows});
const input=()=>({scope,asOf,project:{...scope,recordedValue:'150.00',status:'execution'},awards:src([{...scope,estimateId:uid(3),revision:'1',snapshot:{id:uid(3),revision:'1',estimatedPrice:'150.00',directCost:'100.00',overheadCost:'20.00',totalCost:'120.00',estimatedProfit:'30.00',lines:[{id:uid(4),category:'material',extendedCost:'50.00'},{id:uid(5),category:'labor',extendedCost:'40.00'},{id:uid(6),category:'equipment',extendedCost:'10.00'}]}}]),changes:src([]),issues:src([]),shifts:src([]),rates:src([]),purchasing:src([])});
function item(modify=()=>{}){const x=input();modify(x);return {project:{id:p,reference:'P-1',name:'Example',status:'execution'},performance:calc(x)}}
const base={contractVersion:'1',workspaceId:w,mode:'operational_read_only',asOf};
const register=(modify)=>({...base,items:[item(modify)],nextCursor:null});
const detail=()=>({...base,item:{...item(),evidence:{awards:[{estimateId:uid(3),revision:'1'}],changes:[],material:[],purchasing:[],labor:{reviewedRecordedShiftCount:0}}}});
const req={kind:'register',limit:1,after:null},signal=()=>new AbortController().signal;
test('valid register exact decimal and zero coverage',()=>assert.deepEqual(parseRegister(register(),w,req),register()));
test('valid detail evidence',()=>assert.deepEqual(parseDetail(detail(),w,p),detail()));
test('missing award remains unavailable',()=>{const v=register(x=>x.awards.rows=[]);assert.deepEqual(parseRegister(v,w,req),v)});
test('incomplete scans remain partial',()=>{const v=register(x=>x.awards.complete=false);assert.deepEqual(parseRegister(v,w,req),v)});
test('signed negative change and budget',()=>{const v=register(x=>{x.changes.rows=[{...scope,num:'1',seq:'1',state:'approved',materials:'-60',labor:'0',otherCost:'0',markup:'0',price:'-60'}];x.project.recordedValue='90'});assert.deepEqual(parseRegister(v,w,req),v)});
test('mismatched recorded price blocks variance',()=>{const v=register(x=>x.project.recordedValue='149');assert.deepEqual(parseRegister(v,w,req),v)});
test('exact formatting beyond Number precision',()=>assert.equal(formatProjectUSD('-12345678901234567890.01'),'-$12,345,678,901,234,567,890.01'));
for(const [name,mutate] of [
 ['foreign workspace',v=>v.workspaceId=uid(99)],['foreign nested workspace',v=>v.items[0].performance.scope.workspaceId=uid(99)],
 ['foreign nested project',v=>v.items[0].performance.scope.projectId=uid(99)],['wrong snapshot',v=>v.items[0].performance.asOf='2026-12-31T22:00:00.000000Z'],
 ['posting enabled',v=>v.items[0].performance.postingEnabled=true],['fabricated variance',v=>v.items[0].performance.variance.material.amount='99.00'],
 ['wrong budget',v=>v.items[0].performance.planned.revisedDirectBudget='99.00'],['wrong subtotal',v=>v.items[0].performance.operational.knownMaterialAndLaborSubtotal='99.00'],
 ['wrong reconciliation',v=>v.items[0].performance.commercial.reconciliation='mismatch'],['wrong coverage',v=>v.items[0].performance.operational.material.coverage.known=1],
 ['wrong cursor',v=>v.nextCursor=uid(99)],['unexpected field',v=>v.items[0].worker='secret'],['made up margin',v=>v.items[0].performance.margin={state:'available',amount:'10.00'}],
 ['zero source with nonzero value',v=>v.items[0].performance.operational.material.amount='1.00']
])test('reject '+name,()=>{const v=register();mutate(v);assert.throws(()=>parseRegister(v,w,req))});
test('cursor strictly increases',()=>assert.throws(()=>parseRegister(register(),w,{limit:1,after:p})));
test('detail project binding',()=>assert.throws(()=>parseDetail(detail(),w,uid(99))));
test('detail rejects employee identity',()=>{const v=detail();v.item.evidence.labor.userId=uid(4);assert.throws(()=>parseDetail(v,w,p))});
const auth=(role='owner',workspace=w,user=uid(90),selectionBound=true)=>({userId:user,selectionBound,current:{id:workspace,role}});
function deps(values,status=200,payload=register()){let reads=0,calls=0;return {get calls(){return calls},readWorkspaceInfo:async()=>values[Math.min(reads++,values.length-1)],send:async(url,opt)=>{calls++;assert.equal(opt.method,'GET');assert.equal(opt.cache,'no-store');assert.equal(opt.credentials,'same-origin');assert.equal(opt.redirect,'error');assert.equal(url,'/api/finance/projects?workspaceId='+w+'&limit=1');return new Response(JSON.stringify(payload),{status})}}}
test('owner rechecked before publishing',async()=>{const d=deps([auth(),auth()]);assert.equal((await loadProjectFinance(d,w,req,signal())).kind,'ready');assert.equal(d.calls,1)});
for(const [name,values,kind,calls] of [['signed out',[null],'signedOut',0],['member',[auth('member')],'forbidden',0],['unbound',[auth('owner',w,uid(90),false)],'bindingRequired',0],['wrong workspace',[auth('owner',uid(99))],'workspaceChanged',0],['workspace switched',[auth(),auth('owner',uid(99))],'workspaceChanged',1],['user switched',[auth(),auth('owner',w,uid(99))],'workspaceChanged',1],['role changed',[auth(),auth('admin')],'workspaceChanged',1]])test(name,async()=>{const d=deps(values);assert.equal((await loadProjectFinance(d,w,req,signal())).kind,kind);assert.equal(d.calls,calls)});
for(const [status,kind] of [[401,'signedOut'],[403,'forbidden'],[409,'bindingRequired'],[503,'sourceLimit'],[500,'error']])test('HTTP '+status,async()=>assert.equal((await loadProjectFinance(deps([auth()],status,{error:{code:'FINANCE_SOURCE_LIMIT'}}),w,req,signal())).kind,kind));
test('superseded response never publishes',async()=>{const resolvers=[],states=[];const loader=createProjectLoader(()=>new Promise(r=>resolvers.push(r)),s=>states.push(s));const a=loader.refresh('a'),b=loader.refresh('b');resolvers[1]({kind:'ready',data:'new'});await b;resolvers[0]({kind:'ready',data:'old'});await a;assert.deepEqual(states,[{kind:'loading'},{kind:'loading'},{kind:'ready',data:'new'}])});
test('invalidation discards old response',async()=>{let resolve;const states=[],loader=createProjectLoader(()=>new Promise(r=>resolve=r),s=>states.push(s));const a=loader.refresh('a');loader.invalidate();resolve({kind:'ready',data:'old'});await a;assert.deepEqual(states,[{kind:'loading'},{kind:'loading'}])});
test('disposal discards old response',async()=>{let resolve;const states=[],loader=createProjectLoader(()=>new Promise(r=>resolve=r),s=>states.push(s));const a=loader.refresh('a');loader.dispose();resolve({kind:'ready',data:'old'});await a;assert.deepEqual(states,[{kind:'loading'}])});
