'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const base=path.join(__dirname,'../dist/lib/finance'),ext='.js';
const get=n=>require(path.join(base,n+ext));
const C=get('readContext'),R=get('projectPerformanceEndpoint'),S=get('readProjectPerformance'),Q=get('projectPerformanceQueries'),F=get('queries'),D=get('contracts');
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const w=id(1),p=id(2),user=id(3),session=id(4),other=id(9),hash='a'.repeat(64),token='b'.repeat(43),asOf='2026-12-31T20:00:00.000000Z';
const identity=(role='owner')=>({session_id:session,user_id:user,role});
const foundation=()=>({ledger_count:'1',ledger_match:true,table_count:'8',sealed_count:'8',guard_count:'1',policy_count:'0'});
const project=()=>({workspaceId:w,projectId:p,reference:'P-1',name:'Shop job',status:'active',recordedValue:'150.00'});
const empty=[Q.AWARDS,Q.CHANGES,Q.ISSUES,Q.RETURNS,Q.SHIFTS,Q.ALLOCATIONS,Q.RATES,Q.PURCHASES];
function fixture(){
 const f={calls:[[],[]],released:[],bindings:[],auth:[[identity()],[identity()]],found:[[foundation()],[foundation()]],binding:[w,w],connections:0,failAt:null,failOp:null};
 f.data=new Map([[Q.SNAPSHOT,[{asOf,readOnly:'on',isolation:'repeatable read'}]],[Q.PROJECT_DETAIL,[project()]],[Q.PROJECT_PAGE,[project()]],...empty.map(sql=>[sql,[]])]);
 f.deps={connect:async()=>{const n=f.connections++;if(n===f.failAt)throw Error('private connect');return {
   query:async(sql,params)=>{f.calls[n].push({sql,params});if(f.failOp&&f.failOp(n,sql))throw Error('private SQL context');
    if(sql===C.AUTH_SQL)return {rows:f.auth[n]};if(sql===F.FOUNDATION_SQL)return {rows:f.found[n]};
    if(f.data.has(sql)){a.equal(n,0,'no project evidence in fresh transaction');return {rows:f.data.get(sql)}}
    if(sql==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'||sql==='ROLLBACK'||sql.startsWith('SET LOCAL '))return {rows:[]};
    throw Error('unexpected query')},
   release:(destroy)=>{f.released.push({n,destroy});if(f.failRelease===n)throw Error('private release')}
  }},boundWorkspaceId:async(s)=>{f.bindings.push(s);return f.binding[f.bindings.length-1]}};
 f.data.set(Q.AWARDS,[{workspaceId:w,projectId:p,estimateId:id(10),revision:'1',snapshot:{id:id(10),revision:'1',estimatedPrice:'150.00',directCost:'100.00',overheadCost:'20.00',totalCost:'120.00',estimatedProfit:'30.00',lines:[{id:id(11),category:'material',extendedCost:'50.00'},{id:id(12),category:'labor',extendedCost:'40.00'},{id:id(13),category:'equipment',extendedCost:'10.00'}]}}]);
 return f
}
const E=get('financialPlanningEndpoint');
const query='workspaceId='+w+'&projectId='+p;
const scope={workspaceId:w,projectId:p};
const getInput=(q=query,over={})=>({method:'GET',params:new URLSearchParams(q),origin:null,fetchSite:'same-origin',originAllowed:false,contentType:null,contentLength:null,contentEncoding:null,body:null,...over});
const stream=(bytes)=>new ReadableStream({start(c){c.enqueue(bytes);c.close()}});
const encoded=x=>new TextEncoder().encode(JSON.stringify(x));
const postInput=(body,over={})=>getInput(query,{method:'POST',origin:'http://127.0.0.1:3001',originAllowed:true,contentType:'application/json',body:stream(encoded(body)),...over});
function endpointFixture(){const f=fixture(),calls=[];const deps={getToken:async()=>{calls.push('cookie');return token},hashToken:t=>{a.equal(t,token);calls.push('hash');return hash},load:(h,workspaceId,projectId,req)=>{calls.push({h,workspaceId,projectId,req});return C.authorizedFinancialPlanning(f.deps,h,workspaceId,projectId,req)}};return {f,deps,calls}}
const prepare=async()=>{const ef=endpointFixture(),r=await E.handleFinancialPlanning(getInput(),ef.deps);a.equal(r.status,200);return r.body.baseline};
const source=()=>({kind:'user_assumption',reference:'Synthetic input',asOfDate:'2026-12-31'});
const confirm=async()=>{const b=await prepare();const s={contractVersion:'1',mode:'explicit_transient_scenario',currency:'USD',scope,scenarioId:id(100),baselineAsOf:b.asOf,baselineFingerprint:b.baselineFingerprint,confirmedAt:b.asOf,noOverlapConfirmed:true,directScopeConfirmed:true,material:{scopeComplete:true,lines:[{key:'mat',quantity:'1',unit:'sheet',rateUnit:'sheet',unitRateUSD:'15',source:source()}],zeroReason:null},labor:{scopeComplete:true,lines:[],zeroReason:'No remaining hours'},equipmentOther:{basis:'user_assumed_not_recorded',toDateUSD:'0',remainingUSD:'0',source:source()},overhead:null};return {contractVersion:'1',mode:'compare_transient_scenarios',referenceScenarioId:s.scenarioId,scenarios:[s]}};
function noWrite(f){for(const calls of f.calls)for(const {sql} of calls){a.ok(sql==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'||sql==='ROLLBACK'||sql.startsWith('SET LOCAL ')||[C.AUTH_SQL,F.FOUNDATION_SQL,Q.SNAPSHOT,Q.PROJECT_DETAIL,...empty].includes(sql),'unexpected SQL');}}
function assertFailure(r,status,code){a.equal(r.status,status,JSON.stringify(r));a.equal(r.body.error.code,code);a.deepEqual(Object.keys(r.body),['error']);a.ok(!JSON.stringify(r).includes(token));a.ok(!JSON.stringify(r).includes(hash));}
test('GET baseline reuses real readContext; both read-only auth checks',async()=>{const e=endpointFixture(),r=await E.handleFinancialPlanning(getInput(),e.deps);a.equal(r.status,200);a.deepEqual(r.body.baseline.scope,scope);a.equal(r.body.persistenceEnabled,false);a.equal(r.body.postingEnabled,false);a.equal(e.f.connections,2);a.deepEqual(e.f.bindings,[session,session]);for(const calls of e.f.calls){a.equal(calls[0].sql,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');a.equal(calls.at(-1).sql,'ROLLBACK');a.deepEqual(calls.find(x=>x.sql===C.AUTH_SQL).params,[hash,w])}a.equal(e.f.calls[1].length,8);noWrite(e.f)});
test('POST calculation returns result without persistence; scoped SQL',async()=>{const e=endpointFixture(),body=await confirm(),r=await E.handleFinancialPlanning(postInput(body),e.deps);a.equal(r.status,200,JSON.stringify(r));a.equal(r.body.scenarios[0].direct.eac.amountUSD,'15.00');a.equal(r.body.scenarios[0].direct.contribution.amountUSD,'135.00');a.equal(r.body.procurementExposureIncluded,false);a.equal(r.body.persistenceEnabled,false);a.deepEqual(e.f.calls[0].find(x=>x.sql===Q.PROJECT_DETAIL).params,[w,p]);a.equal(e.f.connections,2);noWrite(e.f)});
test('POST fresh equivalent authorized snapshot returns both times',async()=>{const e=endpointFixture(),body=await confirm();e.f.data.set(Q.SNAPSHOT,[{asOf:'2026-12-31T20:02:00.000000Z',readOnly:'on',isolation:'repeatable read'}]);const r=await E.handleFinancialPlanning(postInput(body),e.deps);a.equal(r.status,200);a.equal(r.body.baselineMatch,'canonical_values_and_evidence_unchanged')});
test('POST five scenarios one data snapshot',async()=>{const e=endpointFixture(),b=await confirm();for(let i=1;i<5;i++)b.scenarios.push({...structuredClone(b.scenarios[0]),scenarioId:id(100+i)});const r=await E.handleFinancialPlanning(postInput(b),e.deps);a.equal(r.status,200);a.equal(r.body.scenarios.length,5);a.equal(e.f.connections,2);a.equal(e.f.calls[0].filter(x=>x.sql===Q.PROJECT_DETAIL).length,1)});
test('admin read authorized independently',async()=>{const e=endpointFixture();e.f.auth=[[identity('admin')],[identity('admin')]];a.equal((await E.handleFinancialPlanning(getInput(),e.deps)).status,200)});
for(const method of ['HEAD','PUT','PATCH','DELETE','OPTIONS','TRACE','CONNECT'])test('deny '+method+' before session or source',async()=>{const e=endpointFixture();assertFailure(await E.handleFinancialPlanning(getInput(query,{method}),e.deps),405,'METHOD_NOT_ALLOWED');a.equal(e.calls.length,0)});
for(const q of ['', 'workspaceId='+w,query+'&role=owner',query+'&workspaceId='+other,query+'&projectId='+other,query+'&userId='+user,'workspaceId=bad&projectId='+p,'workspaceId='+w+'&projectId=bad'])test('reject invalid query '+q,async()=>{const e=endpointFixture();assertFailure(await E.handleFinancialPlanning(getInput(q),e.deps),400,'INVALID_PARAMETERS');a.equal(e.calls.length,0)});
for(const [label,over] of [['foreign origin',{origin:'https://evil.test'}],['cross site',{fetchSite:'cross-site'}],['same site',{fetchSite:'same-site'}],['invalid fetch site',{fetchSite:'weird'}]])test('GET rejects '+label,async()=>{const e=endpointFixture();assertFailure(await E.handleFinancialPlanning(getInput(query,over),e.deps),403,'INVALID_ORIGIN');a.equal(e.calls.length,0)});
for(const [label,over] of [['missing origin',{origin:null}],['foreign origin',{origin:'https://evil.test',originAllowed:false}],['cross site',{fetchSite:'cross-site'}],['same site',{fetchSite:'same-site'}],['none',{fetchSite:'none'}]])test('POST rejects '+label,async()=>{const e=endpointFixture();assertFailure(await E.handleFinancialPlanning(postInput({},over),e.deps),403,'INVALID_ORIGIN');a.equal(e.calls.length,0)});
test('GET no origin fetch metadata accepted per existing read API',async()=>{const e=endpointFixture();a.equal((await E.handleFinancialPlanning(getInput(query,{fetchSite:null}),e.deps)).status,200)});
test('POST same-origin explicit header without fetch metadata accepted',async()=>{const e=endpointFixture();a.equal((await E.handleFinancialPlanning(postInput(await confirm(),{fetchSite:null}),e.deps)).status,200)});
for(const t of [null,'bad','a'.repeat(42),'a'.repeat(44)])test('invalid cookie '+String(t),async()=>{const e=endpointFixture();e.deps.getToken=async()=>t;assertFailure(await E.handleFinancialPlanning(getInput(),e.deps),401,'AUTH_REQUIRED');a.equal(e.f.connections,0)});
test('invalid cookie hash denied',async()=>{const e=endpointFixture();e.deps.hashToken=()=> 'bad';assertFailure(await E.handleFinancialPlanning(getInput(),e.deps),401,'AUTH_REQUIRED');a.equal(e.f.connections,0)});
for(const [label,edit,status,code] of [
 ['missing session',f=>f.auth[0]=[],401,'AUTH_REQUIRED'],['expired/revoked on reauth',f=>f.auth[1]=[],401,'AUTH_REQUIRED'],
 ['first role manager',f=>f.auth[0]=[identity('manager')],403,'FINANCE_FORBIDDEN'],['membership inactive',f=>f.auth[0]=[identity(null)],403,'FINANCE_FORBIDDEN'],
 ['role downgraded between reads',f=>f.auth[1]=[identity('member')],403,'FINANCE_FORBIDDEN'],['role changed owner to admin',f=>f.auth[1]=[identity('admin')],403,'FINANCE_FORBIDDEN'],
 ['binding absent',f=>f.binding[0]=null,409,'WORKSPACE_BIND_REQUIRED'],['binding foreign',f=>f.binding[0]=other,403,'WORKSPACE_MISMATCH'],
 ['fresh binding changed',f=>f.binding[1]=other,403,'WORKSPACE_MISMATCH'],['fresh binding missing',f=>f.binding[1]=null,409,'WORKSPACE_BIND_REQUIRED'],
 ['fresh identity user changed',f=>f.auth[1][0].user_id=other,401,'AUTH_REQUIRED'],['fresh session changed',f=>f.auth[1][0].session_id=other,401,'AUTH_REQUIRED'],
 ['missing project',f=>f.data.set(Q.PROJECT_DETAIL,[]),404,'PROJECT_NOT_FOUND'],['foreign project returned',f=>f.data.set(Q.PROJECT_DETAIL,[{...project(),projectId:other}]),503,'FINANCE_UNAVAILABLE'],
 ['foreign workspace returned',f=>f.data.set(Q.PROJECT_DETAIL,[{...project(),workspaceId:other}]),503,'FINANCE_UNAVAILABLE'],
 ['foreign award returned',f=>f.data.get(Q.AWARDS)[0].workspaceId=other,503,'FINANCE_UNAVAILABLE'],
 ['source overflow',f=>f.data.set(Q.AWARDS,Array(2001).fill({})),503,'FINANCE_SOURCE_LIMIT'],
 ['foundation first seal drift',f=>f.found[0][0].sealed_count='7',503,'FINANCE_UNAVAILABLE'],
 ['foundation fresh policy drift',f=>f.found[1][0].policy_count='1',503,'FINANCE_UNAVAILABLE'],
 ['connect first failure',f=>f.failAt=0,503,'FINANCE_UNAVAILABLE'],['connect second failure',f=>f.failAt=1,503,'FINANCE_UNAVAILABLE'],
 ['rollback first failure',f=>f.failOp=(n,q)=>n===0&&q==='ROLLBACK',503,'FINANCE_UNAVAILABLE'],
 ['rollback fresh failure',f=>f.failOp=(n,q)=>n===1&&q==='ROLLBACK',503,'FINANCE_UNAVAILABLE'],
 ['release failure',f=>f.failRelease=1,503,'FINANCE_UNAVAILABLE'],
 ['query failure',f=>f.failOp=(n,q)=>q===Q.PURCHASES,503,'FINANCE_UNAVAILABLE'],
 ['non-readonly source',f=>f.data.set(Q.SNAPSHOT,[{asOf,readOnly:'off',isolation:'repeatable read'}]),503,'FINANCE_UNAVAILABLE']
])test('POST fail closed '+label,async()=>{const e=endpointFixture(),b=await confirm();edit(e.f);assertFailure(await E.handleFinancialPlanning(postInput(b),e.deps),status,code);noWrite(e.f)});
for(const [label,over,status,code] of [
 ['missing content type',{contentType:null},415,'UNSUPPORTED_MEDIA_TYPE'],['form body',{contentType:'application/x-www-form-urlencoded'},415,'UNSUPPORTED_MEDIA_TYPE'],
 ['wrong charset',{contentType:'application/json; charset=iso-8859-1'},415,'UNSUPPORTED_MEDIA_TYPE'],['compression',{contentEncoding:'gzip'},415,'UNSUPPORTED_MEDIA_TYPE'],
 ['invalid length',{contentLength:'1e3'},400,'INVALID_BODY'],['zero length',{contentLength:'0'},400,'INVALID_BODY'],
 ['declared excess',{contentLength:String(E.MAX_BODY_BYTES+1)},413,'REQUEST_TOO_LARGE'],['declared less than actual',{contentLength:'1'},400,'INVALID_BODY'],
 ['declared more than actual',{contentLength:'1000000'},400,'INVALID_BODY'],['actual excess',{body:stream(new Uint8Array(E.MAX_BODY_BYTES+1))},413,'REQUEST_TOO_LARGE'],
 ['empty body',{body:stream(new Uint8Array())},400,'INVALID_BODY'],['no body',{body:null},400,'INVALID_BODY'],
 ['invalid UTF8',{body:stream(Uint8Array.of(0xff))},400,'INVALID_BODY'],['malformed JSON',{body:stream(new TextEncoder().encode('{'))},400,'INVALID_BODY'],
 ['null JSON',{body:stream(encoded(null))},400,'INVALID_BODY'],['array JSON',{body:stream(encoded([]))},400,'INVALID_BODY']
])test('body guard '+label,async()=>{const e=endpointFixture();assertFailure(await E.handleFinancialPlanning(postInput(await confirm(),over),e.deps),status,code);a.equal(e.f.connections,0)});
test('chunked JSON with no declared length works',async()=>{const e=endpointFixture(),x=encoded(await confirm()),body=new ReadableStream({start(c){c.enqueue(x.slice(0,50));c.enqueue(x.slice(50));c.close()}});a.equal((await E.handleFinancialPlanning(postInput({}, {body}),e.deps)).status,200)});
test('exact UTF-8 content length and charset supported',async()=>{const e=endpointFixture(),b=await confirm();b.scenarios[0].material.lines[0].source.reference='Évidence';const r=await E.handleFinancialPlanning(postInput(b,{contentType:'application/json; charset=UTF-8',contentLength:String(encoded(b).length)}),e.deps);a.equal(r.status,200)});
test('body read failure sanitized',async()=>{const e=endpointFixture(),body=new ReadableStream({start(c){c.error(Error('private body error'))}});assertFailure(await E.handleFinancialPlanning(postInput({}, {body}),e.deps),400,'INVALID_BODY');a.equal(e.f.connections,0)});
test('GET unexpected body denied',async()=>{const e=endpointFixture();assertFailure(await E.handleFinancialPlanning(getInput(query,{body:stream(encoded({}))}),e.deps),400,'INVALID_BODY');a.equal(e.f.connections,0)});
for(const [label,mutate] of [['inject role',q=>q.role='owner'],['client baseline',q=>q.detail={} ],['wrong mode',q=>q.mode='persist'],['no scenarios',q=>q.scenarios=[]],['six scenarios',q=>q.scenarios=Array(6).fill(q.scenarios[0])]])test('before SQL reject '+label,async()=>{const e=endpointFixture(),q=await confirm();mutate(q);assertFailure(await E.handleFinancialPlanning(postInput(q),e.deps),400,'INVALID_BODY');a.equal(e.f.connections,0)});
for(const [label,mutate,status,code] of [
 ['scenario workspace mismatch',q=>q.scenarios[0].scope={workspaceId:other,projectId:p},400,'INVALID_REQUEST'],
 ['scenario project mismatch',q=>q.scenarios[0].scope={workspaceId:w,projectId:other},400,'INVALID_REQUEST'],
 ['scenario duplicate',q=>q.scenarios.push(structuredClone(q.scenarios[0])),400,'INVALID_REQUEST'],
 ['mismatched unit',q=>q.scenarios[0].material.lines[0].rateUnit='foot',400,'INVALID_SCENARIO'],
 ['future confirmation',q=>q.scenarios[0].confirmedAt='2026-12-31T20:00:00.000001Z',400,'INVALID_CONFIRMATION'],
 ['forged fingerprint',q=>q.scenarios[0].baselineFingerprint='a'.repeat(64),409,'BASELINE_CHANGED'],
 ['body write flag',q=>q.scenarios[0].postingEnabled=true,400,'INVALID_REQUEST'],
 ['nested excessive string',q=>q.scenarios[0].material.lines[0].source.reference='x'.repeat(2001),413,'COMPARISON_LIMIT']
])test('scenario contract denial '+label,async()=>{const e=endpointFixture(),q=await confirm();mutate(q);assertFailure(await E.handleFinancialPlanning(postInput(q),e.deps),status,code);noWrite(e.f);a.equal(e.f.connections,1);a.equal(e.f.calls[0].at(-1).sql,'ROLLBACK')});
test('expired baseline maps 409',async()=>{const e=endpointFixture(),q=await confirm();e.f.data.set(Q.SNAPSHOT,[{asOf:'2026-12-31T20:15:00.000001Z',readOnly:'on',isolation:'repeatable read'}]);assertFailure(await E.handleFinancialPlanning(postInput(q),e.deps),409,'BASELINE_EXPIRED')});
test('changed evidence maps 409',async()=>{const e=endpointFixture(),q=await confirm();e.f.data.get(Q.PROJECT_DETAIL)[0].name='New name';assertFailure(await E.handleFinancialPlanning(postInput(q),e.deps),409,'BASELINE_CHANGED')});
test('completed project unavailable even with exact baseline',async()=>{const e=endpointFixture();e.f.data.get(Q.PROJECT_DETAIL)[0].status='completed';const pre=await E.handleFinancialPlanning(getInput(),e.deps),q=await confirm();q.scenarios[0].baselineFingerprint=pre.body.baseline.baselineFingerprint;const f=endpointFixture();f.f.data.get(Q.PROJECT_DETAIL)[0].status='completed';assertFailure(await E.handleFinancialPlanning(postInput(q),f.deps),409,'SCENARIO_PROJECT_NOT_OPEN')});
test('response mismatch rejected independently',async()=>{const e=endpointFixture(),b=await prepare();e.deps.load=async()=>({contractVersion:'1',mode:'planning_service_read_only',postingEnabled:false,persistenceEnabled:false,baseline:{...b,scope:{workspaceId:other,projectId:p}}});assertFailure(await E.handleFinancialPlanning(getInput(),e.deps),503,'FINANCE_UNAVAILABLE')});
test('unknown exceptions sanitized',async()=>{const e=endpointFixture();e.deps.load=async()=>{throw Error('private '+token)};assertFailure(await E.handleFinancialPlanning(getInput(),e.deps),500,'INTERNAL_ERROR')});
test('private no-store cookie and origin metadata',()=>{a.equal(E.headers['Cache-Control'],'private, no-store, max-age=0');a.equal(E.headers.Vary,'Cookie, Origin, Sec-Fetch-Site');a.equal(E.headers['X-Content-Type-Options'],'nosniff');a.equal(E.ALLOW,'GET, POST')});
test('route uses real cookies, origin and trusted readContext only',()=>{const s=fs.readFileSync(path.join(__dirname,'../src/app/api/finance/planning/route.ts'),'utf8');a.match(s,/import "server-only"/);a.match(s,/getToken:getSessionCookie,hashToken:hashSessionToken/);a.match(s,/authorizedFinancialPlanning\(\{connect:\(\)=>db.connect\(\),boundWorkspaceId\}/);a.match(s,/hasLocalRequestOrigin\(request,origin\)/);a.match(s,/dynamic="force-dynamic"/);a.match(s,/body:request.body/);a.doesNotMatch(s,/request.json\(|request.text\(|readProjectDetail\(|db.query\(/);for(const m of ['GET','POST','HEAD','PUT','PATCH','DELETE','OPTIONS'])a.match(s,new RegExp('export async function '+m+'\\('))});
test('body chunk count bounded even for zero-length chunks',async()=>{const e=endpointFixture();let n=0;const body=new ReadableStream({pull(c){if(n++<8193)c.enqueue(new Uint8Array());else c.close()}});assertFailure(await E.handleFinancialPlanning(postInput({}, {body}),e.deps),413,'REQUEST_TOO_LARGE');a.equal(e.f.connections,0)});
test('body timeout cancels stalled stream before database',async t=>{t.mock.timers.enable({apis:['setTimeout']});try{const e=endpointFixture();let start,cancelled=false;const ready=new Promise(r=>{start=r}),body=new ReadableStream({pull(){start();return new Promise(()=>{})},cancel(){cancelled=true}});const pending=E.handleFinancialPlanning(postInput({}, {body}),e.deps);await ready;await Promise.resolve();await Promise.resolve();t.mock.timers.tick(10000);const r=await pending;assertFailure(r,408,'REQUEST_TIMEOUT');a.equal(e.f.connections,0);a.equal(cancelled,true)}finally{t.mock.timers.reset()}});
test('query targeting a different workspace rejected even when project matches',async()=>{const e=endpointFixture();assertFailure(await E.handleFinancialPlanning(getInput('workspaceId='+other+'&projectId='+p),e.deps),403,'WORKSPACE_MISMATCH');a.ok(!e.f.calls[0].some(x=>x.sql===F.FOUNDATION_SQL||x.sql===Q.PROJECT_DETAIL))});
test('first auth denied without project evidence access',async()=>{const e=endpointFixture();e.f.auth[0]=[identity('viewer')];assertFailure(await E.handleFinancialPlanning(postInput(await confirm()),e.deps),403,'FINANCE_FORBIDDEN');a.equal(e.f.connections,1);a.ok(!e.f.calls[0].some(x=>x.sql===F.FOUNDATION_SQL||x.sql===Q.PROJECT_DETAIL));a.equal(e.f.calls[0].at(-1).sql,'ROLLBACK')});
test('nested scenario response scope rejected independently',async()=>{const q=await confirm(),valid=endpointFixture(),r=await E.handleFinancialPlanning(postInput(q),valid.deps);a.equal(r.status,200);r.body.scenarios[0].scope.workspaceId=other;const e=endpointFixture();e.deps.load=async()=>r.body;assertFailure(await E.handleFinancialPlanning(postInput(q),e.deps),503,'FINANCE_UNAVAILABLE')});
