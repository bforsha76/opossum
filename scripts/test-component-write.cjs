"use strict";
// Offline service regression using actual component contract and withTransaction.
// No real application pool, SQL execution or database connection.
const fs=require("node:fs"),assert=require("node:assert/strict"),ts=require("typescript"),vm=require("node:vm");
const base="src/lib/engineering/";
const W="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",P="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",C="cccccccc-cccc-cccc-cccc-cccccccccccc",R="dddddddd-dddd-dddd-dddd-dddddddddddd";
const U="eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",S="ffffffff-ffff-ffff-ffff-ffffffffffff",E="11111111-1111-1111-1111-111111111111",D="22222222-2222-2222-2222-222222222222";
const pattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const command=(kind="register")=>({workspaceId:W.toUpperCase(),projectId:P,componentId:C,requestId:R,kind,payload:{
 expectedEventNo:kind==="register"?0:4,expectedRevisionNo:kind==="register"?0:2,reason:" QA review ",
 ...(kind==="register"?{componentNumber:" qa-01 "}:{}),
 ...(["register","revise"].includes(kind)?{specification:{componentKind:"part",title:" Original ",width:"12.500000",dimensionUnit:"mm",drawings:[{drawingEventId:D,referenceMode:"current"}],materials:[],sources:[]}}:{})}});
const ev=(kind="register")=>({eventId:E,componentId:C,eventNo:kind==="register"?1:5,revisionNo:kind==="register"?1:kind==="revise"?3:2,kind});
const result=(rows)=>({rows,rowCount:rows.length});
let plan,trace,queries,expected,checks=0;
function sqlError(code){return Object.assign(new Error("Synthetic PostgreSQL error"),{code})}
function authError(status){return Object.assign(new Error("Synthetic access failure"),{status})}
const client={
 async query(sql,args){
  const s=sql.trim();
  assert.equal(typeof sql,"string");
  queries.push({sql:s,args});
  if(["BEGIN","COMMIT","ROLLBACK","SET TRANSACTION ISOLATION LEVEL READ COMMITTED"].includes(s)){
   trace.push(s);
   if(plan.failIsolation&&s.startsWith("SET TRANSACTION"))throw plan.failIsolation;
   if(plan.failCommit&&s==="COMMIT")throw plan.failCommit;
   return result([]);
  }
  if(s.startsWith("SELECT (p.status")){
   trace.push("project");
   assert.match(s,/WHERE p\.workspace_id=\$1 AND p\.record_id=\$2/);
   assert.match(s,/r\.lifecycle_status='active'/);
   assert.match(s,/p\.workflow_stage='design'/);
   assert.match(s,/p\.board_release IS NULL/);
   assert.match(s,/knowledge_production_closeouts/);
   assert.match(s,/FOR UPDATE OF p FOR SHARE OF r$/);
   assert.deepEqual(args,[W,P]);
   return result(plan.project??[{editable:true}]);
  }
  if(s.startsWith("INSERT INTO")){
   trace.push("append");
   assert.match(s,/^INSERT INTO public\.engineering_component_events\s*\(workspace_id,project_id,component_id,request_id,kind,actor,session_check,command_payload\)/);
   assert.match(s,/VALUES \(\$1::uuid,\$2::uuid,\$3::uuid,\$4::uuid,\$5::text,\$6::uuid,\$7::uuid,\$8::jsonb\)/);
   assert.doesNotMatch(s,/ON CONFLICT|RETURNING\s+\*/i);
   assert.deepEqual(args,[W,P,C,R,expected.kind,U,S,JSON.stringify(expected.payload)]);
   if(plan.appendError)throw plan.appendError;
   return plan.insert??result([ev(expected.kind)]);
  }
  if(s.startsWith('SELECT event_id AS "eventId"')){
   trace.push("replay");
   assert.match(s,/FROM public\.engineering_component_events/);
   assert.match(s,/workspace_id=\$1::uuid AND project_id=\$2::uuid AND component_id=\$3::uuid/);
   assert.match(s,/request_id=\$4::uuid AND kind=\$5::text AND actor=\$6::uuid/);
   assert.match(s,/command_payload=public\.engineering_component_normalize\(\$5::text,\$7::jsonb\)/);
   assert.doesNotMatch(s,/SELECT\s+\*|ORDER BY|engineering_component_register/);
   assert.deepEqual(args,[W,P,C,R,expected.kind,U,JSON.stringify(expected.payload)]);
   if(plan.replayError)throw plan.replayError;
   return plan.original??result([ev(expected.kind)]);
  }
  throw Error("Unexpected service SQL: "+s);
 },
 release(){trace.push("release")}
};
const authorization={
 async requireTransactionAccess(c,a){
  trace.push("authorize");assert.equal(c,client);
  assert.deepEqual(a,{workspaceId:W,userId:U,sessionId:S,allowedRoles:["owner","admin"]});
  if(plan.deny)throw plan.deny;
 },
 async assertTransactionSession(c,s,u){
  assert.equal(c,client);assert.equal(s,S);assert.equal(u,U);
  trace.push("session");
  if(plan.expireAt===trace.filter(x=>x==="session").length)throw authError(401);
 }
};
const pool={async connect(){trace.push("connect");return client}};
const modules=new Map();
function load(file){
 if(modules.has(file))return modules.get(file).exports;
 const m={exports:{}};modules.set(file,m);
 const source=fs.readFileSync(file,"utf8");
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.equal(js.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 vm.runInThisContext("(function(exports,require,module){"+js.outputText+"\n})",{filename:file})(m.exports,k=>{
  if(k==="server-only")return {};
  if(k==="./db")return {db:pool};
  if(k==="@/lib/database")return load("src/lib/database.ts");
  if(k==="@/lib/authorization/workspaceSelection")return {workspaceIdPattern:pattern};
  if(k==="@/lib/authorization/transactionAccess")return authorization;
  if(k==="./componentRegister"||k==="./componentCommand")return load(base+k.slice(2)+".ts");
  throw Error("Unexpected module: "+k);
 },m);
 return m.exports;
}
const {appendComponentCommand}=load(base+"componentWrite.ts");
const {ComponentError}=load(base+"componentRegister.ts");
const begin=["connect","BEGIN","SET TRANSACTION ISOLATION LEVEL READ COMMITTED"];
const checked=[...begin,"authorize","project","session"];
const rolled=["ROLLBACK","release"],committed=["COMMIT","release"];
function reset(c,p={}){
 expected=structuredClone(c);plan=p;trace=[];queries=[];
}
function pass(name,sequence){
 assert.deepEqual(trace,sequence,name);
 assert.ok(trace.filter(x=>x==="append").length<=1,name);
 assert.ok(trace.filter(x=>x==="replay").length<=1,name);
 checks++;console.log("PASS:",name);
}
async function success(name,c,p,sequence,replayed=false,mutate){
 reset(c,p);
 const promise=appendComponentCommand(c,U.toUpperCase(),S);
 if(mutate)mutate(c);
 const out=await promise;
 assert.deepEqual(out,{...ev(expected.kind),replayed},name);
 assert.deepEqual(Object.keys(out).sort(),["componentId","eventId","eventNo","kind","replayed","revisionNo"]);
 pass(name,sequence);
}
async function fail(name,c,p,sequence,predicate,user=U,session=S){
 reset(c,p);await assert.rejects(()=>appendComponentCommand(c,user,session),predicate,name);
 pass(name,sequence);
}
const status=n=>e=>e instanceof ComponentError&&e.status===n;
const byStatus=n=>e=>e.status===n;
async function main(){
 await success("Register: authorized single append and response after commit",command(),{},[...checked,"append","session",...committed]);
 await success("Revise: full replacement advances both counters",command("revise"),{},[...checked,"append","session",...committed]);
 await success("Request payload detached before transaction",command(),{},[...checked,"append","session",...committed],false,c=>c.payload.specification.title="Changed after call");
 await success("Registration replay retrieves original event",command(),{insert:result([])},[...checked,"append","replay","session",...committed],true);
 await success("Revision replay retrieves original revision, not current head",command("revise"),{insert:result([])},[...checked,"append","replay","session",...committed],true);
 await fail("Missing scoped replay event fails closed",command(),{insert:result([]),original:result([])},[...checked,"append","replay",...rolled],status(409));
 await fail("Ambiguous scoped replay fails closed",command(),{insert:result([]),original:result([ev(),ev()])},[...checked,"append","replay",...rolled],status(409));
 await fail("Unexpected append row count is rejected",command(),{insert:result([ev(),ev()])},[...checked,"append",...rolled],/Unexpected component append row count/);
 for(const [name,change] of [["wrong component",{componentId:P}],["wrong kind",{kind:"revise"}],["wrong event sequence",{eventNo:2}],["wrong revision sequence",{revisionNo:2}],["malformed event identity",{eventId:"bad"}]]){
  await fail("Unexpected returned "+name+" rolls back",command(),{insert:result([{...ev(),...change}])},[...checked,"append",...rolled],/Unexpected component append result/);
 }
 await fail("Project outside scope or archived",command(),{project:[]},[...begin,"authorize","project",...rolled],status(404));
 await fail("Project workflow not editable",command(),{project:[{editable:false}]},[...begin,"authorize","project",...rolled],status(409));
 await fail("Membership or selected-workspace denial",command(),{deny:authError(403)},[...begin,"authorize",...rolled],byStatus(403));
 await fail("Expired session at access gate",command(),{deny:authError(401)},[...begin,"authorize",...rolled],byStatus(401));
 await fail("Session expires while waiting for project lock",command(),{expireAt:1},[...checked,...rolled],byStatus(401));
 await fail("Session expires after append, rollback before commit",command(),{expireAt:2},[...checked,"append","session",...rolled],byStatus(401));
 await fail("Session expires after replay, response withheld",command(),{expireAt:2,insert:result([])},[...checked,"append","replay","session",...rolled],byStatus(401));
 for(const code of ["40001","23505","23514","42501","55000","40P01","55P03","42P01","XX000"]){
  const error=sqlError(code);
  await fail("Database "+code+" propagated without retry",command(),{appendError:error},[...checked,"append",...rolled],e=>e===error);
 }
 const replayError=sqlError("23514");
 await fail("Normalization verification SQL failure rolls back",command(),{insert:result([]),replayError},[...checked,"append","replay",...rolled],e=>e===replayError);
 const isolation=sqlError("25001");
 await fail("Isolation could not be established, no authorization or insert",command(),{failIsolation:isolation},[...begin,...rolled],e=>e===isolation);
 const commit=sqlError("40001");
 await fail("Commit failure never returns a successful result",command(),{failCommit:commit},[...checked,"append","session","COMMIT",...rolled],e=>e===commit);
 const invalid=command();invalid.actor=U;
 await fail("Client-supplied actor rejected before database",invalid,{},[],status(400));
 await fail("Missing authenticated identity",command(),{},[],status(401),"",S);
 await fail("Invalid server session identifier",command(),{},[],status(401),U,"bad");
 // Lifecycle accepts only an event/revision expectation and reason. The SQL
 // trigger owns state transitions and hierarchy checks; no direct row writes.
 for(const kind of ["archive","restore"]){
  const name=kind==="archive"?"Archive":"Restore";
  await success(name+": advances event only, retains technical revision",command(kind),{},[...checked,"append","session",...committed]);
  await success(name+": exact original event returned on replay",command(kind),{insert:result([])},[...checked,"append","replay","session",...committed],true);
  await success(name+": detached lifecycle reason",command(kind),{},[...checked,"append","session",...committed],false,c=>c.payload.reason="Changed after call");
  await fail(name+": unexpected new technical revision rolls back",command(kind),{insert:result([{...ev(kind),revisionNo:3}])},[...checked,"append",...rolled],/Unexpected component append result/);
  await fail(name+": unexpected event counter rolls back",command(kind),{insert:result([{...ev(kind),eventNo:6}])},[...checked,"append",...rolled],/Unexpected component append result/);
  await fail(name+": wrong replay revision rejected",command(kind),{insert:result([]),original:result([{...ev(kind),revisionNo:3}])},[...checked,"append","replay",...rolled],/Unexpected component append result/);
  await fail(name+": missing exact replay row denied",command(kind),{insert:result([]),original:result([])},[...checked,"append","replay",...rolled],status(409));
  await fail(name+": membership denial before append",command(kind),{deny:authError(403)},[...begin,"authorize",...rolled],byStatus(403));
  await fail(name+": project missing or archived",command(kind),{project:[]},[...begin,"authorize","project",...rolled],status(404));
  await fail(name+": project not editable",command(kind),{project:[{editable:false}]},[...begin,"authorize","project",...rolled],status(409));
  await fail(name+": session expires before append",command(kind),{expireAt:1},[...checked,...rolled],byStatus(401));
  await fail(name+": session expires after append",command(kind),{expireAt:2},[...checked,"append","session",...rolled],byStatus(401));
  await fail(name+": session expires during replay",command(kind),{insert:result([]),expireAt:2},[...checked,"append","replay","session",...rolled],byStatus(401));
  for(const [label,code] of [["stale event/revision","40001"],["changed request","23505"],["invalid hierarchy or lifecycle transition","55000"],["invalid contract","23514"],["database authorization","42501"],["lock timeout","55P03"]]){
   const error=sqlError(code);
   await fail(name+": "+label+" propagated and rolled back",command(kind),{appendError:error},[...checked,"append",...rolled],e=>e===error);
  }
  const lifecycleCommit=sqlError("40001");
  await fail(name+": failed commit withholds response",command(kind),{failCommit:lifecycleCommit},[...checked,"append","session","COMMIT",...rolled],e=>e===lifecycleCommit);
  for(const [label,change] of [
   ["specification injected",c=>c.payload.specification={}],
   ["component number injected",c=>c.payload.componentNumber="NEW"],
   ["archive state injected",c=>c.payload.archived=true],
   ["actor injected",c=>c.actor=U],
   ["missing reason",c=>delete c.payload.reason],
   ["blank reason",c=>c.payload.reason="   "],
   ["missing event sequence",c=>delete c.payload.expectedEventNo],
   ["missing revision sequence",c=>delete c.payload.expectedRevisionNo],
   ["negative event sequence",c=>c.payload.expectedEventNo=-1],
   ["noninteger revision sequence",c=>c.payload.expectedRevisionNo=1.5],
  ]){
   const invalid=command(kind);change(invalid);
   await fail(name+": "+label+" rejected before transaction",invalid,{},[],status(400));
  }
 }
 const deletion=command("archive");deletion.kind="delete";
 await fail("Permanent deletion is not a supported component command",deletion,{},[],status(400));
 console.log("PASS:",checks,"component write service offline cases. No real SQL executed.");
}
main().catch(e=>{console.error(e);process.exitCode=1});
