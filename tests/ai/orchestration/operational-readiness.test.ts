import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {operationalReadinessTarget} from "../../../src/lib/ai/orchestration/operational/target";
import {readOperationalReadiness,AI_TABLES,TARGET_SQL,BINDING_SQL,HISTORY_SQL,SCHEMA_SQL,RUNTIME_SQL} from "../../../src/lib/ai/orchestration/operational/readiness";
import type {ReadinessDependencies} from "../../../src/lib/ai/orchestration/operational/readiness";
import {handleOperationalReadiness} from "../../../src/lib/ai/orchestration/operational/handler";
import {OPERATIONAL_READINESS,isOperationalReadiness} from "../../../src/lib/ai/orchestration/operational/contracts";
import {AiContextError} from "../../../src/lib/ai/orchestration/context/contracts";

const id=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const sid=id(1),uid=id(2),wid=id(3),token="a".repeat(43),selection=sid+"."+wid;
const digest=createHash("sha256").update(token).digest("hex");
const env={NODE_ENV:"development",DATABASE_URL:"postgresql://opossum_dev_user:fixture@127.0.0.1:5432/opossum_dev"};
const target={db:"opossum_dev",address:"127.0.0.1",port:5432,role:"opossum_dev_user",login:"opossum_dev_user",owner:"opossum_dev_user",version:160009,read_only:"on",rolsuper:false,rolcreaterole:false,rolbypassrls:false,rolreplication:false};
const binding={session_id:sid,user_id:uid,workspace_id:wid,role:"owner"};
const history=["088_ai_durable_metering_foundation.sql","087_ai_durable_job_foundation.sql","086_ai_orchestration_persistence.sql"].map(description=>({version:description.slice(0,3),description}));
const tables=AI_TABLES.map(relname=>({relname,relrowsecurity:true,relforcerowsecurity:true,owner:"opossum_dev_user",unsafe_acl:false}));
type Options={target?:unknown[];bindings?:unknown[][];history?:unknown[];tables?:unknown[];runtime?:unknown[];rollbackFailure?:boolean;finalGuard?:boolean};
function fixture(opt:Options={},over:Partial<ReadinessDependencies>={}){
  const calls:string[]=[];let b=0,guards=0,released:boolean|undefined;
  const rows=(sql:string,args?:unknown[])=>{
    calls.push(sql);
    if(sql===TARGET_SQL)return opt.target??[target];
    if(sql===BINDING_SQL){assert.deepEqual(args,[digest,sid,wid]);return opt.bindings?.[b++]??[binding];}
    if(sql===HISTORY_SQL)return opt.history??history;
    if(sql===SCHEMA_SQL)return opt.tables??tables;
    if(sql===RUNTIME_SQL)return opt.runtime??[{runtime_present:false}];
    if(sql.includes("current_setting('transaction_read_only')"))return [{read_only:++guards===2&&opt.finalGuard===false?"off":"on"}];
    if(sql==="ROLLBACK"&&opt.rollbackFailure)throw Error("private rollback failure");
    assert.match(sql,/^(BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY|SET LOCAL |ROLLBACK)/);
    return [];
  };
  const client={query:async(sql:string,args?:unknown[])=>({rows:rows(sql,args)}),release:(discard:boolean)=>{released=discard;}};
  const deps={pool:{connect:async()=>client},getCookie:async()=>token,getSelection:async()=>selection,...over} as unknown as ReadinessDependencies;
  return {deps,calls,released:()=>released};
}
const denied=(code:string)=>(e:unknown)=>e instanceof AiContextError&&e.code===code;
test("only primary local target admitted",()=>{assert.equal(operationalReadinessTarget(env),true);assert.equal(operationalReadinessTarget({...env,NODE_ENV:"production"}),true);});
for(const [name,value] of Object.entries({
  isolated:{DATABASE_URL:env.DATABASE_URL+"_migration_test"},
  remote:{DATABASE_URL:env.DATABASE_URL.replace("127.0.0.1","example.com")},
  wrongRole:{DATABASE_URL:env.DATABASE_URL.replace("opossum_dev_user","postgres")},
  options:{DATABASE_URL:env.DATABASE_URL+"?sslmode=disable"},
  fixture:{OPOSSUM_TEST_MODE:"fixture"},
  preview:{OPOSSUM_AI_COMMAND_CENTER_PREVIEW:"1"},
  activation:{OPOSSUM_AI_ACTIVATION_READINESS:"1"},
  integrated:{OPOSSUM_AI_INTEGRATED_EXECUTION:"1"},
  missingUrl:{DATABASE_URL:undefined}
}))test("reject "+name,()=>assert.equal(operationalReadinessTarget({...env,...value}),false));
test("authorized owner receives read-only fixed receipt",async()=>{
  const f=fixture();assert.equal(await readOperationalReadiness(f.deps),OPERATIONAL_READINESS);
  assert.equal(f.calls[0],"BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");
  assert.equal(f.calls.filter(s=>s===BINDING_SQL).length,2);assert.equal(f.calls.at(-1),"ROLLBACK");assert.equal(f.released(),false);
});
test("authorized admin",async()=>assert.equal(await readOperationalReadiness(fixture({bindings:[[ {...binding,role:"admin"}],[{...binding,role:"admin"}]]}).deps),OPERATIONAL_READINESS));
test("missing session denied before DB access",async()=>{const f=fixture({}, {getCookie:async()=>null});await assert.rejects(readOperationalReadiness(f.deps),denied("unauthenticated"));assert.equal(f.calls.length,0);});
test("missing explicit selection denied before DB access",async()=>{const f=fixture({}, {getSelection:async()=>null});await assert.rejects(readOperationalReadiness(f.deps),denied("denied"));assert.equal(f.calls.length,0);});
for(const [name,opt,code] of [
  ["wrong DB",{target:[{...target,db:"other"}]},"unavailable"],
  ["owner bypass RLS",{target:[{...target,rolbypassrls:true}]},"unavailable"],
  ["workspace changed",{bindings:[[ {...binding,workspace_id:id(4)}]]},"denied"],
  ["member",{bindings:[[ {...binding,role:"member"}]]},"denied"],
  ["revoked or expired",{bindings:[[]]},"denied"],
  ["revoked during read",{bindings:[[binding],[]]},"denied"],
  ["role changed",{bindings:[[binding],[{...binding,role:"admin"}]]},"denied"],
  ["missing migration",{history:history.slice(1)},"unavailable"],
  ["altered migration",{history:[{version:"089",description:"candidate.sql"},...history.slice(1)]},"unavailable"],
  ["missing table",{tables:tables.slice(1)},"unavailable"],
  ["unsafe grant",{tables:tables.map((r,i)=>i? r:{...r,unsafe_acl:true})},"unavailable"],
  ["disabled RLS",{tables:tables.map((r,i)=>i? r:{...r,relforcerowsecurity:false})},"unavailable"],
  ["unexpected runtime schema",{runtime:[{runtime_present:true}]},"unavailable"],
  ["rollback failure",{rollbackFailure:true},"unavailable"],
  ["read-only guard lost",{finalGuard:false},"unavailable"],
] as const)test(name,async()=>{const f=fixture(opt as Options);await assert.rejects(readOperationalReadiness(f.deps),denied(code));assert.equal(f.calls.at(-1),"ROLLBACK");});
const origin="http://127.0.0.1:3001";
const req=(init:RequestInit={method:"POST",headers:{origin}},query="")=>new Request(origin+"/api/ai/orchestration/operational-readiness"+query,init);
const deps={enabled:()=>true,originAllowed:(s:string|null)=>s===origin,check:async()=>OPERATIONAL_READINESS};
test("HTTP canonical response and no cache",async()=>{
  const res=await handleOperationalReadiness(req(),deps);
  assert.equal(res.status,200);assert.match(res.headers.get("cache-control")??"",/no-store/);
  assert.deepEqual(await res.json(),OPERATIONAL_READINESS);
});
for(const [name,request,code] of [
  ["get",req({method:"GET",headers:{origin}}),405],
  ["foreign origin",req({method:"POST",headers:{origin:"https://example.com"}}),403],
  ["query",req(undefined,"?workspace=other"),400],
  ["body",req({method:"POST",headers:{origin},body:"payload"}),400],
] as const)test("HTTP rejects "+name,async()=>{let invoked=false;const res=await handleOperationalReadiness(request,{...deps,check:async()=>{invoked=true;return OPERATIONAL_READINESS;}});assert.equal(res.status,code);assert.equal(invoked,false);});
test("disabled route never touches dependencies",async()=>assert.equal((await handleOperationalReadiness(req(),{...deps,enabled:()=>false,check:async()=>{throw Error("unreachable");}})).status,404));
test("errors are redacted",async()=>{const res=await handleOperationalReadiness(req(),{...deps,check:async()=>{throw Error("secret");}});assert.equal(res.status,503);assert.equal((await res.text()).includes("secret"),false);});
test("client rejects forged execution enablement or added fields",()=>{
  assert.equal(isOperationalReadiness(OPERATIONAL_READINESS),true);
  assert.equal(isOperationalReadiness({...OPERATIONAL_READINESS,providerDispatch:"enabled"}),false);
  assert.equal(isOperationalReadiness({...OPERATIONAL_READINESS,secret:"x"}),false);
  assert.equal(isOperationalReadiness(null),false);
});
