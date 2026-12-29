import assert from "node:assert/strict";
import {test} from "node:test";
import type {Pool} from "pg";
import {createAiRegistry} from "../../../src/lib/ai/orchestration/registry/registry";
import {AIO7_POLICY_VERSION} from "../../../src/lib/ai/orchestration/policy/engine";
import {SyntheticDurableMeterService,DurableMeterError} from "../../../src/lib/ai/orchestration/metering/durableService";
const id=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const W=id(1),X=id(2),U=id(3),S=id(4),P=id(5),A=id(6),R=id(7),RUN=id(8);
const DB="opossum_aio9d_db_abcdef012345",NOW="2026-12-28T12:00:00.000Z",END="2026-12-28T13:00:00.000Z";
const registry=createAiRegistry({version:1,registryVersion:"reg-v1",providers:[{providerId:"fake",configuration:"configured",capabilities:["text"],modelIds:["first"]}],
 models:[{descriptor:{providerId:"fake",modelId:"first",availability:"available",capabilities:["text"],contextTokenLimit:100000000,outputTokenLimit:100000000,
 price:{state:"verified",priceVersion:"price-v1",currency:"USD",inputMicrounitsPerMillionTokens:1000000,outputMicrounitsPerMillionTokens:1000000}},estimatedLatencyMs:null}]});
const policy={version:1,policyVersion:"routing-v1",workspaceId:W,enabled:true,allowedTasks:["advisory_question"],ranking:"priority_then_cost",currency:"USD",maxTotalCostMicrounits:1000,
 maxEstimatedLatencyMs:null,maxFallbacks:2,allowCrossProviderFallback:false,routes:[{providerId:"fake",modelId:"first",priority:0,allowedSensitivities:["public"],allowFallback:true}]};
const ctx={version:1,principal:{kind:"user",workspaceId:W,userId:U,role:"owner"},sessionId:S,selectedWorkspaceId:W,policyVersion:AIO7_POLICY_VERSION,authorityCeiling:2,
 workspaceActive:true,membershipActive:true,sessionActive:true,syntheticOnly:true,checkedAt:NOW,expiresAt:"2026-12-28T12:00:30.000Z"};
const command={version:1,runId:RUN,attemptId:A,routeRequest:{version:1,requestId:R,workspaceId:W,task:"advisory_question",mode:"advisor",sensitivity:"public",inputTokenUpperBound:100,maxOutputTokens:20,requiredCapabilities:["text"]}};
const guard={db:DB,role:"opossum_dev_user",login:"opossum_dev_user",owner:"opossum_dev_user",host:"127.0.0.1",port:5432,version:160000,rolsuper:false,rolbypassrls:false,rolcreaterole:false};
const report={currency:"USD",limit_microunits:"1000",held_microunits:"120",settled_microunits:"60",available_microunits:"820",overage_microunits:"0",blocked:false,attempt_count:"2",unresolved_count:"0",starts_at:NOW,ends_at:END};
const bad=(code:string)=>(e:unknown)=>e instanceof DurableMeterError&&e.code===code;
type Options={guard?:Record<string,unknown>;fixture?:boolean;auth?:boolean;authSecond?:boolean;report?:Record<string,unknown>;commit?:string;commitThrow?:boolean;connectThrow?:boolean;failSql?:string;sqlCode?:string;sqlMessage?:string};
function harness(opt:Options={}){
 const calls:{sql:string;values:unknown[]}[]=[],releases:unknown[]= [];let authorizations=0,connections=0;
 const pool={connect:async()=>{
  connections++;if(opt.connectThrow)throw Error("secret");
  return {query:async(sql:string,values:unknown[]=[])=>{
   calls.push({sql,values});if(opt.failSql&&sql.includes(opt.failSql))throw Object.assign(Error(opt.sqlMessage??"secret"),{code:opt.sqlCode});
   if(sql.startsWith("SELECT current_database()"))return {rows:[{...guard,...opt.guard}]};
   if(sql.includes("slug='aio9d"))return {rows:[{ok:opt.fixture??true}]};
   if(sql.startsWith("SELECT clock_timestamp()"))return {rows:[{now:NOW}]};
   if(sql.includes("public.ai_job_actor"))return {rows:[{ok:++authorizations===2?(opt.authSecond??opt.auth??true):(opt.auth??true)}]};
   if(sql.includes("public.ai_meter_report"))return {rows:[{...report,...opt.report}]};
   if(sql.includes("public.ai_meter_maintain"))return {rows:[{changed:2}]};
   if(sql==="COMMIT"){if(opt.commitThrow)throw Error("secret");return {rows:[],command:opt.commit??"COMMIT"};}
   return {rows:[]};
  },release:(e:unknown)=>releases.push(e)};
 }} as unknown as Pick<Pool,"connect">;
 const deps={pool,database:DB,workspaceId:W,periodId:P,registry,policy};
 return {deps,service:new SyntheticDurableMeterService(deps,{userId:U,sessionId:S}),calls,releases,connections:()=>connections};
}
test("production, primary and existing isolated database names refused before connect",()=>{
 const f=harness();for(const database of ["opossum_dev","opossum_dev_migration_test","opossum_aio9d_db_xyz"])assert.throws(()=>new SyntheticDurableMeterService({...f.deps,database},{userId:U,sessionId:S}),bad("denied"));assert.equal(f.connections(),0);
});
test("constructor rejects forged registry object",()=>{const f=harness();assert.throws(()=>new SyntheticDurableMeterService({...f.deps,registry:{...registry}},{userId:U,sessionId:S}),bad("invalid_input"));});
test("foreign policy workspace and cross provider fallback denied",()=>{const f=harness();for(const p of [{...policy,workspaceId:X},{...policy,allowCrossProviderFallback:true},{...policy,routes:[{...policy.routes[0],providerId:"external"}]}])assert.throws(()=>new SyntheticDurableMeterService({...f.deps,policy:p},{userId:U,sessionId:S}),bad("denied"));});
test("untrusted identity extras denied",()=>{const f=harness();assert.throws(()=>new SyntheticDurableMeterService(f.deps,{userId:U,sessionId:S,role:"owner"}),bad("invalid_input"));});
test("reservation rejects caller cost override",async()=>{const f=harness();await assert.rejects(f.service.reserve({...command,cost:0},ctx),bad("invalid_input"));assert.equal(f.connections(),0);});
test("reservation rejects foreign workspace",async()=>{const f=harness();await assert.rejects(f.service.reserve({...command,routeRequest:{...command.routeRequest,workspaceId:X}},ctx),bad("denied"));assert.equal(f.connections(),0);});
test("draft route cannot reserve",async()=>{const f=harness();await assert.rejects(f.service.reserve({...command,routeRequest:{...command.routeRequest,task:"draft_action_proposal",mode:"draft"}},ctx),bad("denied"));assert.equal(f.connections(),0);});
test("invalid attempt reference denied before connection",async()=>{const f=harness();await assert.rejects(f.service.begin({attemptId:A,revision:0},ctx),bad("invalid_input"));assert.equal(f.connections(),0);});
test("guard rejects actual wrong database and discards connection",async()=>{const f=harness({guard:{db:"opossum_dev"}});await assert.rejects(f.service.report(ctx),bad("denied"));assert.equal(f.calls.length,1);assert.ok(f.releases[0] instanceof Error);});
test("superuser, bypass, wrong host, wrong role and wrong version denied",async()=>{
 for(const g of [{rolsuper:true},{rolbypassrls:true},{rolcreaterole:true},{host:"192.0.2.1"},{owner:"postgres"},{role:"postgres"},{version:170000}]){
  const f=harness({guard:g});await assert.rejects(f.service.report(ctx),bad("denied"));assert.equal(f.calls.length,1);}
});
test("nonfixture workspace fails before actor query and rolls back",async()=>{const f=harness({fixture:false});await assert.rejects(f.service.report(ctx),bad("denied"));assert.equal(f.calls.at(-1)!.sql,"ROLLBACK");assert.ok(!f.calls.some(x=>x.sql.includes("public.ai_job_actor")));});
test("stale evidence cannot reach SQL account report",async()=>{const f=harness();await assert.rejects(f.service.report({...ctx,expiresAt:NOW}),bad("denied"));assert.ok(!f.calls.some(x=>x.sql.includes("public.ai_meter_report")));});
test("mismatched session and selected workspace refused",async()=>{for(const c of [{...ctx,sessionId:id(9)},{...ctx,selectedWorkspaceId:X},{...ctx,principal:{...ctx.principal,userId:id(10)}}]){const f=harness();await assert.rejects(f.service.report(c),bad("denied"));}});
test("actual SQL actor denial despite fresh evidence",async()=>{const f=harness({auth:false});await assert.rejects(f.service.report(ctx),bad("denied"));assert.equal(f.calls.at(-1)!.sql,"ROLLBACK");});
test("revalidation denial rolls back before commit",async()=>{const f=harness({authSecond:false});await assert.rejects(f.service.report(ctx),bad("denied"));assert.equal(f.calls.at(-1)!.sql,"ROLLBACK");assert.ok(!f.calls.some(x=>x.sql==="COMMIT"));});
test("report validates and returns immutable decimal string snapshot",async()=>{const f=harness(),r=await f.service.report(ctx);assert.equal(r.availableMicrounits,"820");assert.equal(r.syntheticOnly,true);assert.equal(r.liveDispatchAllowed,false);assert.ok(Object.isFrozen(r));assert.equal(f.calls.at(-1)!.sql,"COMMIT");assert.equal(f.releases[0],undefined);});
test("RC lock precedes authorization and all query parameters bound",async()=>{const f=harness();await f.service.report(ctx);const qs=f.calls.map(c=>c.sql);assert.ok(qs.indexOf("BEGIN ISOLATION LEVEL READ COMMITTED")<qs.indexOf("SELECT public.ai_meter_lock($1)"));assert.ok(qs.indexOf("SELECT public.ai_meter_lock($1)")<qs.findIndex(s=>s.includes("public.ai_job_actor")));assert.deepEqual(f.calls.find(c=>c.sql.includes("public.ai_meter_report"))!.values,[W,U,S,P]);});
test("unsafe decimal number, negative string, leading zero and malformed totals rejected",async()=>{for(const r of [{held_microunits:120},{held_microunits:"-1"},{held_microunits:"0120"},{available_microunits:"819"},{currency:"EUR"},{unresolved_count:"3"},{ends_at:NOW}]){const f=harness({report:r});await assert.rejects(f.service.report(ctx),bad("invalid_receipt"));assert.ok(f.releases[0] instanceof Error);}});
test("exact bigint report beyond safe integer is preserved",async()=>{const f=harness({report:{held_microunits:"0",settled_microunits:"90071992547409930",available_microunits:"0",overage_microunits:"90071992547408930",blocked:true}});assert.equal((await f.service.report(ctx)).settledMicrounits,"90071992547409930");});
test("overage without block fails closed",async()=>{const f=harness({report:{held_microunits:"0",settled_microunits:"1001",available_microunits:"0",overage_microunits:"1",blocked:false}});await assert.rejects(f.service.report(ctx),bad("invalid_receipt"));});
test("connection failure sanitized",async()=>{const f=harness({connectThrow:true});await assert.rejects(f.service.report(ctx),bad("unavailable"));});
test("commit exception classified unknown and connection discarded, no retry",async()=>{const f=harness({commitThrow:true});await assert.rejects(f.service.report(ctx),bad("commit_unknown"));assert.equal(f.connections(),1);assert.ok(f.releases[0] instanceof Error);});
test("non-COMMIT response also classified unknown",async()=>{const f=harness({commit:"ROLLBACK"});await assert.rejects(f.service.report(ctx),bad("commit_unknown"));assert.ok(f.releases[0] instanceof Error);});
test("database denial mapped without raw SQL message",async()=>{const f=harness({failSql:"public.ai_meter_report",sqlCode:"42501",sqlMessage:"private details"});await assert.rejects(f.service.report(ctx),e=>bad("denied")(e)&&!(e as Error).message.includes("private"));});
test("database budget and conflict mapping",async()=>{for(const [sqlCode,sqlMessage,code] of [["23514","AI_METER_BUDGET_DENIED","budget_exceeded"],["23514","AI_METER_PRIOR_PERIOD_HOLD","reconciliation_required"],["23505","private","conflict"],["55P03","private","conflict"]]){const f=harness({failSql:"public.ai_meter_report",sqlCode,sqlMessage});await assert.rejects(f.service.report(ctx),bad(code));}});
test("maintenance owner only and requires independent authority 2",async()=>{for(const c of [{...ctx,authorityCeiling:1},{...ctx,principal:{...ctx.principal,role:"admin"}}]){const f=harness();await assert.rejects(f.service.maintain(c),bad("denied"));assert.ok(!f.calls.some(x=>x.sql.includes("public.ai_meter_maintain")));}const f=harness();assert.equal(await f.service.maintain(ctx),2);});
