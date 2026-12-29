"use strict";
const fs=require("node:fs"),assert=require("node:assert/strict"),ts=require("typescript");
const base="src/lib/ai/orchestration/integrated/",route="src/app/api/ai/orchestration/integrated-execution/route.ts",
 worker="scripts/ai/aio13d-worker.ts",session="src/lib/auth/session.ts",cookies="src/lib/auth/sessionCookies.ts";
const graph={
 [base+"target.ts"]:["server-only"],
 [base+"contracts.ts"]:["server-only","./target"],
 [base+"database.ts"]:["server-only","pg","./target","./contracts"],
 [base+"service.ts"]:["server-only","../../../auth/session","./contracts","./database","./target"],
 [base+"handler.ts"]:["server-only","./contracts","./target"],
 [base+"worker.ts"]:["server-only","./target","./database","./contracts"],
 [route]:["../../../../../lib/ai/orchestration/integrated/target","../../../../../lib/ai/orchestration/integrated/handler","next/headers","../../../../../lib/auth/sessionCookies","../../../../../lib/ai/orchestration/integrated/service"],
 [worker]:["node:fs","../../src/lib/ai/orchestration/integrated/worker"],
 [session]:["node:crypto"],
 [cookies]:["server-only","next/headers"]
};
const read=p=>fs.readFileSync(p,"utf8");
let checks=0;
const check=(label,fn)=>{fn();checks++;console.log("PASS: "+label);};
function imports(p){
 const source=read(p),ast=ts.createSourceFile(p,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS),found=new Set();
 function walk(n){
  if(ts.isImportDeclaration(n)||ts.isExportDeclaration(n)&&n.moduleSpecifier){
   assert(ts.isStringLiteral(n.moduleSpecifier));found.add(n.moduleSpecifier.text);
  }
  if(ts.isCallExpression(n)){
   if(n.expression.kind===ts.SyntaxKind.ImportKeyword){assert(n.arguments.length===1&&ts.isStringLiteral(n.arguments[0]));found.add(n.arguments[0].text);}
   if(ts.isIdentifier(n.expression))assert(!["require","fetch","eval","Function","XMLHttpRequest","WebSocket"].includes(n.expression.text),"Unexpected direct execution/transport call");
  }
  assert(!ts.isImportEqualsDeclaration(n),"Unexpected import-equals declaration");ts.forEachChild(n,walk);
 }
 walk(ast);return [...found].sort();
}
const calls=p=>[...read(p).matchAll(/SELECT ai_runtime\.([a-z_]+)\(/g)].map(x=>x[1]).sort();
function main(){
 assert(process.argv.length===3&&process.argv[2]==="--approved-targeted-security-review");
 check("Exact static import graph of ten reviewed route, worker, service and session files; no provider or owner-pool dependency",()=>{
  for(const [p,expected] of Object.entries(graph))assert.deepEqual(imports(p),[...new Set(expected)].sort(),p);
 });
 check("App SQL allowlist contains only six candidate wrappers; worker SQL allowlist contains only four worker wrappers",()=>{
  assert.deepEqual(calls(base+"service.ts"),["app_decide","app_execution_status","app_meter_report","app_propose","app_reconcile_execution","app_revoke_execution"]);
  assert.deepEqual(calls(base+"worker.ts"),["worker_integrated_begin","worker_integrated_claim","worker_integrated_finish","worker_integrated_recover"]);
 });
 check("Route exports only POST, runtime and dynamic configuration; no worker or privileged SQL exports",()=>{
  const code=read(route),ast=ts.createSourceFile(route,code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS),exports=[];
  for(const n of ast.statements)if(n.modifiers?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword)){
   if(ts.isFunctionDeclaration(n))exports.push(n.name.text);
   else if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)exports.push(d.name.getText(ast));else assert.fail("Unexpected export");
  }
  assert.deepEqual(exports.sort(),["POST","dynamic","runtime"]);assert(code.includes('runtime="nodejs"')&&code.includes('dynamic="force-dynamic"'));
 });
 check("Application execution is default-disabled and rejects normal owner URL, non-loopback host and wrong role suffix",()=>{
  const s=read(base+"target.ts");for(const x of ['env.NODE_ENV!=="development"','env.OPOSSUM_AI_INTEGRATED_EXECUTION!=="1"','env.DATABASE_URL!==undefined','env.OPOSSUM_TEST_MODE!=="aio13d-integrated-fixture"','u.hostname!=="127.0.0.1"','u.port!=="5432"','value!==canonical','other!==undefined'])assert(s.includes(x));
 });
 check("Session secret is hashed and bound to explicit selection; handler is bounded and no-store",()=>{
  const s=read(base+"service.ts"),h=read(base+"handler.ts");assert(s.includes("hashSessionToken(token)")&&s.includes("selection.split")&&s.includes("b.sessionId,b.digest"));
  for(const x of ['request.headers.get("origin")!==INTEGRATED_ORIGIN','request.headers.get("host")!=="127.0.0.1:3018"','total>1024','2000','private, no-store, max-age=0'])assert(h.includes(x));
 });
 check("Worker uses finite explicit recovery/claim/fence/begin/finish sequence and never provider dispatch",()=>{
  const s=read(base+"worker.ts");assert(s.indexOf("worker_integrated_recover")<s.indexOf("worker_integrated_claim"));
  assert(s.indexOf("worker_integrated_begin")<s.indexOf("worker_integrated_finish"));assert(s.includes("const args=[t.executionId,t.leaseId,t.fence]"));
  assert(!/while\s*\(|setInterval\s*\(|setTimeout\s*\(/.test(s));assert(s.includes('mode==="interrupt_after_begin"'));
 });
 check("Candidate runtime SQL files remain outside active migration inventory",()=>{
  const names=fs.readdirSync("database/migrations"),candidates=fs.readdirSync("database/migration-candidates");
  assert(names.filter(x=>/\.sql$/i.test(x)).length===86&&!names.some(x=>/^0(?:89|90)_/.test(x)));
  for(const n of ["089_ai_runtime_privilege_boundary.sql","090_ai_durable_approval_execution_accounting.sql"])assert(candidates.includes(n));
 });
 check("Ordinary gateway and non-synthetic egress policy remain explicitly fail-closed",()=>{
  assert(read("src/lib/ai/orchestration/gateway/gateway.ts").includes('if(adapter.execution!=="offline_fixture") return stop("live_disabled","denied");'));
  assert(read("src/lib/ai/orchestration/policy/engine.ts").includes('if (destination !== "synthetic_local") return policyDenied("egress_disabled");'));
 });
 assert.equal(checks,8);
 console.log("AIO13E_SECURITY_PASS "+JSON.stringify({checks,reviewed_import_files:Object.keys(graph).length,app_wrappers:6,worker_wrappers:4,ordinary_gateway_live_enabled:false,non_synthetic_egress_allowed:false,production_activation:false,full_dataflow_analysis:false}));
}
try{main();}catch{console.log("STOP: Targeted source security review failed. Preserve report.");process.exitCode=1;}
