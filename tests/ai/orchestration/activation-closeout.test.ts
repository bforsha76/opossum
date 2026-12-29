import assert from "node:assert/strict";
import {test} from "node:test";
import {integratedTarget,INTEGRATED_ORIGIN} from "../../../src/lib/ai/orchestration/integrated/target";
import {IntegratedError,parseCommand,verifyProjection,verifyTicket,verifyMeter} from "../../../src/lib/ai/orchestration/integrated/contracts";
import {handleIntegrated} from "../../../src/lib/ai/orchestration/integrated/handler";
import {executeCommand} from "../../../src/lib/ai/orchestration/integrated/service";
import {workerTick} from "../../../src/lib/ai/orchestration/integrated/worker";
import {IDENTITY_SQL} from "../../../src/lib/ai/orchestration/integrated/database";
import type {Connect} from "../../../src/lib/ai/orchestration/integrated/database";
const db="opossum_aio13b_db_abcdef012345",prefix="opossum_aio13b_abcdef012345_",pwd="a".repeat(64);
const uuid=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc",sid=uuid(1),wid=uuid(2),executionId=uuid(3),period=uuid(4),lease=uuid(5);
const url=(role:string)=>"postgresql://"+role+":"+pwd+"@127.0.0.1:5432/"+db;
const app={NODE_ENV:"development",APP_URL:INTEGRATED_ORIGIN,OPOSSUM_TEST_MODE:"aio13d-integrated-fixture",OPOSSUM_AI_INTEGRATED_EXECUTION:"1",OPOSSUM_AIO13D_DISPOSABLE_DB:db,OPOSSUM_AIO13D_APP_DATABASE_URL:url(prefix+"a"),OPOSSUM_AIO13D_PERIOD:period};
const worker={...app,OPOSSUM_AIO13D_APP_DATABASE_URL:undefined,OPOSSUM_AIO13D_PERIOD:undefined,OPOSSUM_AIO13D_WORKER_DATABASE_URL:url(prefix+"w")};
const cmd={version:1,action:"propose",executionId,fixture:"success"} as const;
const token="b".repeat(43),selection=sid+"."+wid;
const err=(code:string)=>(e:unknown)=>e instanceof IntegratedError&&e.code===code;
const request=(body:string,headers:Record<string,string>={})=>new Request(INTEGRATED_ORIGIN+"/api/ai/orchestration/integrated-execution",{method:"POST",body,headers:{Origin:INTEGRATED_ORIGIN,Host:"127.0.0.1:3018","Content-Type":"application/json",...headers}});
const identity=(role:string)=>({db,host:"127.0.0.1",port:5432,role,login:role,owner:"opossum_dev_user",version:160008,rolcanlogin:true,rolinherit:false,rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolreplication:false,rolbypassrls:false,memberships:false,public_usage:false,runtime_create:false,can_temp:false});
function fake(values:unknown[],over:Record<string,unknown>={}){
 const calls:string[]=[];let closed=0;
 const connect:Connect=async t=>({query:async(sql)=>{
  calls.push(sql);if(sql===IDENTITY_SQL)return {rows:[{...identity(t.role),...over}]};
  const v=values.shift();if(v instanceof Error)throw v;return {rows:[{result:v}]};
 },end:async()=>{closed++;}});
 return {connect,calls,closed:()=>closed};
}
test("production and test modes deny even a fully populated fixture application and worker environment",()=>{for(const mode of ["production","test",undefined]){assert.equal(integratedTarget({...app,NODE_ENV:mode},"application"),null);assert.equal(integratedTarget({...worker,NODE_ENV:mode},"worker"),null);}});
test("ordinary database environment and injected extra lane credentials fail closed",()=>{assert.equal(integratedTarget({...app,DATABASE_URL:""},"application"),null);assert.equal(integratedTarget({...worker,OPOSSUM_AIO13D_APP_DATABASE_URL:app.OPOSSUM_AIO13D_APP_DATABASE_URL},"worker"),null);assert.equal(integratedTarget({...worker,OPOSSUM_AIO13D_PERIOD:period},"worker"),null);});
test("alternate cluster, suffix, credentials or URL options cannot broaden target",()=>{for(const u of [url(prefix+"a").replace(":5432",":5433"),url(prefix+"a").replace("abcdef012345_a","abcdef012346_a"),url(prefix+"a")+"?options=-c%20role=postgres",url(prefix+"a").replace(pwd,"%61".repeat(64)),url(prefix+"a").replace("127.0.0.1","[::1]")])assert.equal(integratedTarget({...app,OPOSSUM_AIO13D_APP_DATABASE_URL:u},"application"),null);});
test("production handler declines before parsing any body or invoking service",async()=>{let calls=0;const r=await handleIntegrated(request("invalid"),{enabled:()=>integratedTarget({...app,NODE_ENV:"production"},"application")!==null,execute:async()=>{calls++;return {};}});assert.equal(r.status,404);assert.deepEqual(await r.json(),{version:1,error:{code:"disabled"}});assert.equal(calls,0);});
test("wrong method and alternate Host with correct Origin fail without service call",async()=>{let calls=0;const deps={enabled:()=>true,execute:async()=>{calls++;return {};}};assert.equal((await handleIntegrated(new Request(INTEGRATED_ORIGIN,{method:"GET"}),deps)).status,405);assert.equal((await handleIntegrated(request(JSON.stringify(cmd),{Host:"localhost:3018"}),deps)).status,403);assert.equal(calls,0);});
test("content encoding, false length and oversized byte payloads are rejected",async()=>{const deps={enabled:()=>true,execute:async()=>{throw Error("unexpected");}};for(const r of [request(JSON.stringify(cmd),{"Content-Encoding":"gzip"}),request(JSON.stringify(cmd),{"Content-Length":"1"}),request(JSON.stringify({...cmd,label:"x".repeat(1100)})),request(JSON.stringify(cmd),{"Content-Type":"application/json; charset=utf-8"})])assert.equal((await handleIntegrated(r,deps)).status,400);});
test("prototype, actor, provider, approval and arbitrary ids cannot be smuggled into schema",()=>{for(const r of [JSON.parse('{"version":1,"action":"meter","__proto__":{"approved":true}}'),{...cmd,actorId:wid},{...cmd,modelId:"model"},{...cmd,approved:true},{...cmd,executionId:"00000000-0000-0000-0000-000000000000"}])assert.throws(()=>parseCommand(r),err("invalid_request"));});
test("unusable database projections and malformed worker tickets never become API success",()=>{for(const x of [null,[],{},undefined]){assert.throws(()=>verifyProjection(x,executionId),err("unavailable"));assert.throws(()=>verifyMeter(x),err("unavailable"));}assert.throws(()=>verifyTicket({executionId,leaseId:lease,fence:2147483648}),err("unavailable"));});
test("worker refuses privileged identity before recovery SQL",async()=>{const f=fake([],{rolsuper:true});await assert.rejects(workerTick(worker,"once",f.connect),err("unavailable"));assert.deepEqual(f.calls,[IDENTITY_SQL]);assert.equal(f.closed(),1);});
test("worker does not claim after failed recovery and closes connection",async()=>{const f=fake([Object.assign(Error("private database diagnostic"),{code:"08006"})]);await assert.rejects(workerTick(worker,"once",f.connect),err("unavailable"));assert.equal(f.calls.length,2);assert.equal(f.closed(),1);});
test("worker stops before finish if begin returns an invalid projection",async()=>{const f=fake([0,{executionId,leaseId:lease,fence:1},{}]);await assert.rejects(workerTick(worker,"once",f.connect),err("unavailable"));assert(f.calls.some(s=>s.includes("worker_integrated_begin")));assert(!f.calls.some(s=>s.includes("worker_integrated_finish")));assert.equal(f.closed(),1);});
test("uncertain application database failure is bounded and never automatically retried",async()=>{const f=fake([Object.assign(Error("secret connection string"),{code:"08006"})]);const r=await handleIntegrated(request(JSON.stringify(cmd)),{enabled:()=>true,execute:c=>executeCommand(app,c,token,selection,f.connect)});assert.equal(r.status,503);assert.deepEqual(await r.json(),{version:1,error:{code:"unavailable"}});assert.equal(f.calls.length,2);assert.equal(f.closed(),1);});
