'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const base=process.env.FIN4D_DIST||__dirname,ext=process.env.FIN4D_DIST?'.js':'.ts';
const get=n=>require(path.join(base,n+ext));
const C=get('readContext'),R=get('projectPerformanceEndpoint'),S=get('readProjectPerformance'),Q=get('projectPerformanceQueries'),F=get('queries'),D=get('contracts');
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const w=id(1),p=id(2),user=id(3),session=id(4),other=id(9),hash='a'.repeat(64),token='b'.repeat(43),asOf='2026-12-31T20:00:00.000000Z';
const identity=(role='owner')=>({session_id:session,user_id:user,role});
const foundation=()=>({ledger_count:'1',ledger_match:true,table_count:'8',sealed_count:'8',guard_count:'1',policy_count:'0'});
const project=()=>({workspaceId:w,projectId:p,reference:'P-1',name:'Shop job',status:'in_progress',recordedValue:'100.00'});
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
 return f
}
const reg=f=>C.authorizedProjectRegister(f.deps,hash,w,{limit:10,after:null}),detail=f=>C.authorizedProjectDetail(f.deps,hash,w,p);
function stop(name,edit,code,load=detail){test(name,async()=>{const f=fixture();edit(f);await a.rejects(load(f),{code});return f})}
test('register uses two read-only transactions, fresh auth and foundation, no evidence on second',async()=>{const f=fixture(),r=await reg(f);a.equal(r.items.length,1);a.equal(r.workspaceId,w);a.deepEqual(f.bindings,[session,session]);a.equal(f.connections,2);
 for(let i=0;i<2;i++){const c=f.calls[i];a.equal(c[0].sql,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');a.equal(c[1].sql,"SET LOCAL statement_timeout = '5000ms'");a.equal(c[2].sql,"SET LOCAL lock_timeout = '1000ms'");a.equal(c[3].sql,"SET LOCAL idle_in_transaction_session_timeout = '10000ms'");a.equal(c[4].sql,'SET LOCAL search_path = pg_catalog');a.equal(c[5].sql,C.AUTH_SQL);a.deepEqual(c[5].params,[hash,w]);a.equal(c[6].sql,F.FOUNDATION_SQL);a.equal(c.at(-1).sql,'ROLLBACK')}
 a.equal(f.calls[1].length,8);a.deepEqual(f.released,[{n:0,destroy:false},{n:1,destroy:false}])});
test('detail owner returns exact authorized project',async()=>{const f=fixture(),r=await detail(f);a.equal(r.item.project.id,p);a.equal(r.item.performance.postingEnabled,false);a.deepEqual(f.calls[0].find(x=>x.sql===Q.PROJECT_DETAIL).params,[w,p])});
test('admin authorized independently',async()=>{const f=fixture();f.auth=[[identity('admin')],[identity('admin')]];a.equal((await detail(f)).workspaceId,w)});
for(const role of ['manager','member','viewer',null])test('denied role '+role+' before source reads',async()=>{const f=fixture();f.auth[0]=[identity(role)];await a.rejects(detail(f),{code:'FINANCE_FORBIDDEN'});a.equal(f.connections,1);a.ok(!f.calls[0].some(x=>x.sql===F.FOUNDATION_SQL||x.sql===Q.PROJECT_DETAIL));a.equal(f.calls[0].at(-1).sql,'ROLLBACK');a.equal(f.released.length,1)});
stop('missing/revoked/expired session result',f=>f.auth[0]=[],'AUTH_REQUIRED');
stop('missing workspace preference',f=>f.binding[0]=null,'WORKSPACE_BIND_REQUIRED');
stop('wrong workspace preference',f=>f.binding[0]=other,'WORKSPACE_MISMATCH');
stop('duplicate identity rows fail closed',f=>f.auth[0].push(identity()),'INVALID_SOURCE_RESULT');
stop('malformed identity',f=>f.auth[0][0].session_id='bad','INVALID_SOURCE_RESULT');
for(const [k,v] of [['ledger_count','0'],['ledger_match',false],['table_count','7'],['sealed_count','7'],['guard_count','2'],['policy_count','1']])stop('foundation drift '+k,f=>f.found[0][0][k]=v,'INCONSISTENT_FOUNDATION');
stop('not-installed foundation also blocked',f=>f.found[0]=[{ledger_count:'0',ledger_match:false,table_count:'0',sealed_count:'0',guard_count:'0',policy_count:'0'}],'INCONSISTENT_FOUNDATION');
stop('duplicate foundation rows',f=>f.found[0].push(foundation()),'INVALID_SOURCE_RESULT');
stop('reauth revocation after read',f=>f.auth[1]=[],'AUTH_REQUIRED');
stop('reauth role revoked after read',f=>f.auth[1]=[identity('manager')],'FINANCE_FORBIDDEN');
stop('reauth owner to admin changes role',f=>f.auth[1]=[identity('admin')],'FINANCE_FORBIDDEN');
stop('reauth changed session id',f=>f.auth[1][0].session_id=other,'AUTH_REQUIRED');
stop('reauth changed user id',f=>f.auth[1][0].user_id=other,'AUTH_REQUIRED');
stop('reauth changed workspace binding',f=>f.binding[1]=other,'WORKSPACE_MISMATCH');
stop('reauth removed workspace binding',f=>f.binding[1]=null,'WORKSPACE_BIND_REQUIRED');
stop('foundation changed between snapshots',f=>f.found[1][0].sealed_count='7','INCONSISTENT_FOUNDATION');
stop('first connection unavailable',f=>f.failAt=0,'SOURCE_UNAVAILABLE');
stop('fresh connection unavailable suppresses response',f=>f.failAt=1,'SOURCE_UNAVAILABLE');
stop('set local failure suppresses response',f=>f.failOp=(n,q)=>n===0&&q.startsWith('SET LOCAL lock_timeout'),'SOURCE_UNAVAILABLE');
stop('failure during first authorization',f=>f.failOp=(n,q)=>n===0&&q===C.AUTH_SQL,'SOURCE_UNAVAILABLE');
stop('failure during fresh authorization',f=>f.failOp=(n,q)=>n===1&&q===C.AUTH_SQL,'SOURCE_UNAVAILABLE');
stop('service failure remains sanitized',f=>f.failOp=(n,q)=>q===Q.PURCHASES,'SOURCE_UNAVAILABLE');
test('rollback failure destroys first connection and suppresses output',async()=>{const f=fixture();f.failOp=(n,q)=>n===0&&q==='ROLLBACK';await a.rejects(detail(f),{code:'SOURCE_UNAVAILABLE'});a.deepEqual(f.released,[{n:0,destroy:true}]);a.equal(f.connections,1)});
test('fresh rollback failure destroys fresh connection and suppresses output',async()=>{const f=fixture();f.failOp=(n,q)=>n===1&&q==='ROLLBACK';await a.rejects(detail(f),{code:'SOURCE_UNAVAILABLE'});a.deepEqual(f.released,[{n:0,destroy:false},{n:1,destroy:true}])});
test('begin failure destroys connection',async()=>{const f=fixture();f.failOp=(n,q)=>q.startsWith('BEGIN');await a.rejects(detail(f),{code:'SOURCE_UNAVAILABLE'});a.deepEqual(f.released,[{n:0,destroy:true}])});
stop('release failure suppresses output',f=>f.failRelease=0,'SOURCE_UNAVAILABLE');
stop('missing project controlled error survives auth wrapper',f=>f.data.set(Q.PROJECT_DETAIL,[]),'PROJECT_NOT_FOUND');
stop('overflow controlled error survives auth wrapper',f=>f.data.set(Q.AWARDS,Array(2001).fill({})),'SOURCE_LIMIT_EXCEEDED');
test('invalid hash and invalid workspace never connect',async()=>{const f=fixture();await a.rejects(C.authorizedProjectDetail(f.deps,'bad',w,p),{code:'AUTH_REQUIRED'});await a.rejects(C.authorizedProjectDetail(f.deps,hash,'bad',p),{code:'READ_CONTEXT_REQUIRED'});a.equal(f.connections,0)});
function endpointFixture(){
 const f=fixture(),calls=[];const deps={getToken:async()=>{calls.push('cookie');return token},hashToken:t=>{a.equal(t,token);calls.push('hash');return hash},loadRegister:(h,workspace,r)=>{calls.push({h,workspace,r});return C.authorizedProjectRegister(f.deps,h,workspace,r)},loadDetail:(h,workspace,projectId)=>{calls.push({h,workspace,projectId});return C.authorizedProjectDetail(f.deps,h,workspace,projectId)}};
 return {f,deps,calls}
}
const input=(query,over={})=>({params:new URLSearchParams(query),origin:null,fetchSite:'same-origin',originAllowed:false,...over});
const regQ='workspaceId='+w,detailQ=regQ+'&projectId='+p;
function ep(name,kind,query,edit,status,code,check){test(name,async()=>{const f=endpointFixture(),x=input(query);edit(f,x);const r=await R.handleProjectPerformance(kind,x,f.deps);a.equal(r.status,status);if(code)a.equal(r.body.error.code,code);if(check)check(r,f)})}
ep('GET register default limit','register',regQ,()=>{},200,null,(r,f)=>{a.deepEqual(f.calls[2],{h:hash,workspace:w,r:{limit:10,after:null}});a.equal(r.body.items.length,1)});
ep('GET register explicit limit/cursor','register',regQ+'&limit=1&after='+id(0),()=>{},200,null,(r,f)=>a.deepEqual(f.calls[2].r,{limit:1,after:id(0)}));
ep('GET detail passes authenticated workspace and project','detail',detailQ,()=>{},200,null,(r,f)=>a.deepEqual(f.calls[2],{h:hash,workspace:w,projectId:p}));
for(const q of ['',regQ+'&workspaceId='+w,regQ+'&role=owner',regQ+'&limit=0',regQ+'&limit=11',regQ+'&limit=01',regQ+'&limit=1e0',regQ+'&limit=',regQ+'&limit=1&limit=1',regQ+'&after=',regQ+'&after=abc',regQ+'&projectId='+p,'workspaceId=invalid'])ep('invalid register query '+q,'register',q,()=>{},400,'INVALID_PARAMETERS',(r,f)=>a.equal(f.calls.length,0));
for(const q of [regQ,detailQ+'&projectId='+p,detailQ+'&limit=1',regQ+'&projectId=bad',detailQ+'&workspaceId='+other,detailQ+'&userId='+user])ep('invalid detail query '+q,'detail',q,()=>{},400,'INVALID_PARAMETERS',(r,f)=>a.equal(f.calls.length,0));
ep('origin mismatch blocks before cookie','detail',detailQ,(f,x)=>{x.origin='https://other.test'},403,'INVALID_ORIGIN',(r,f)=>a.equal(f.calls.length,0));
for(const site of ['cross-site','same-site','unexpected'])ep('fetch site '+site+' denied','detail',detailQ,(f,x)=>x.fetchSite=site,403,'INVALID_ORIGIN',(r,f)=>a.equal(f.calls.length,0));
ep('configured same origin accepted','detail',detailQ,(f,x)=>{x.origin='http://127.0.0.1:3001';x.originAllowed=true},200,null);
ep('absent origin and fetch site allowed exactly as FIN3','detail',detailQ,(f,x)=>x.fetchSite=null,200,null);
for(const t of [null,'bad','a'.repeat(42),'a'.repeat(44)])ep('missing or malformed cookie '+String(t),'detail',detailQ,f=>f.deps.getToken=async()=>t,401,'AUTH_REQUIRED',(r,f)=>a.equal(f.f.connections,0));
ep('bad hash adapter result blocked','detail',detailQ,f=>f.deps.hashToken=()=> 'bad',401,'AUTH_REQUIRED',(r,f)=>a.equal(f.f.connections,0));
ep('revoked auth mapped 401','detail',detailQ,f=>f.f.auth[1]=[],401,'AUTH_REQUIRED');
ep('workspace preference required maps 409','detail',detailQ,f=>f.f.binding[0]=null,409,'WORKSPACE_BIND_REQUIRED');
ep('workspace mismatch maps 403','detail',detailQ,f=>f.f.binding[0]=other,403,'WORKSPACE_MISMATCH');
ep('role denied maps 403','detail',detailQ,f=>f.f.auth[0]=[identity('manager')],403,'FINANCE_FORBIDDEN');
ep('missing and foreign project generic 404','detail',detailQ,f=>f.f.data.set(Q.PROJECT_DETAIL,[]),404,'PROJECT_NOT_FOUND',r=>a.equal(r.body.error.message,'Project unavailable.'));
ep('bounded source overflow maps 503','register',regQ,f=>f.f.data.set(Q.AWARDS,Array(2001).fill({})),503,'FINANCE_SOURCE_LIMIT');
ep('foundation drift maps generic finance unavailable','detail',detailQ,f=>f.f.found[0][0].policy_count='1',503,'FINANCE_UNAVAILABLE');
ep('unexpected error does not leak raw SQL or token','detail',detailQ,f=>f.deps.loadDetail=async()=>{throw Error('private '+token)},500,'INTERNAL_ERROR',r=>a.ok(!JSON.stringify(r).includes(token)));
ep('unexpected workspace response fails closed','detail',detailQ,f=>f.deps.loadDetail=async()=>({workspaceId:other,mode:'operational_read_only',item:{project:{id:p}}}),503,'FINANCE_UNAVAILABLE');
ep('unexpected project response fails closed','detail',detailQ,f=>f.deps.loadDetail=async()=>({workspaceId:w,mode:'operational_read_only',item:{project:{id:other}}}),503,'FINANCE_UNAVAILABLE');
test('no-store and cookie-bound response headers',()=>{a.equal(R.headers['Cache-Control'],'private, no-store, max-age=0');a.equal(R.headers.Vary,'Cookie');a.equal(R.headers['X-Content-Type-Options'],'nosniff')});
test('actual adapter candidates explicitly GET only and server-only',()=>{const root=process.env.FIN4D_SOURCE||path.resolve(__dirname,'../candidate/src');for(const route of ['app/api/finance/projects/route.ts','app/api/finance/projects/detail/route.ts']){const s=fs.readFileSync(path.join(root,route),'utf8');a.match(s,/import "server-only"/);a.match(s,/getToken:getSessionCookie,hashToken:hashSessionToken/);a.match(s,/boundWorkspaceId/);a.match(s,/dynamic="force-dynamic"/);for(const method of ['HEAD','POST','PUT','PATCH','DELETE','OPTIONS'])a.match(s,new RegExp('export async function '+method+'\\('));a.match(s,/Allow:"GET"/);a.doesNotMatch(s,/readProjectRegister|readProjectDetail/)}});
