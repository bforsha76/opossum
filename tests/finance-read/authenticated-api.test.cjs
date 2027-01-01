"use strict";
const test=require("node:test"),a=require("node:assert/strict");
const {authorizedOverview,AUTH_SQL,FinanceAccessError}=require("../dist/lib/finance/readContext.js");
const {handleOverview,headers}=require("../dist/lib/finance/endpoint.js");
const {FinanceReadError}=require("../dist/lib/finance/contracts.js");
const q=require("../dist/lib/finance/queries.js");
const work="10000000-0000-4000-8000-000000000001",other="10000000-0000-4000-8000-000000000002",sid="20000000-0000-4000-8000-000000000001",uid="30000000-0000-4000-8000-000000000001",hash="a".repeat(64),token="a".repeat(43);
const identity={session_id:sid,user_id:uid,role:"owner"};
const row={eligible:"1",known:"1",unknown:"0",invalid:"0",subtotal:"42.12"};
const snapshot={as_of:"2026-12-31T20:24:38.000Z",read_only:"on",isolation:"repeatable read"};
const foundation={ledger_count:"1",ledger_match:true,table_count:"8",sealed_count:"8",guard_count:"1",policy_count:"0"};
function fixture(opts={}){
 const log=[],released=[],binds=[];let connections=0;
 const deps={connect:async()=>{
   const n=++connections;log.push([n,"connect"]);
   if(opts.connectionFailure===n)throw Error("sensitive");
   return {release(destroy){released.push([n,destroy]);if(opts.releaseFailure===n)throw Error("sensitive")},
     async query(sql,args){log.push([n,sql,args]);if(opts.fail?.(n,sql))throw Error("sensitive");
       if(sql===AUTH_SQL)return {rows: (n===1?opts.first:opts.second)??[identity]};
       if(sql===q.SNAPSHOT_SQL)return {rows:[opts.snapshot??snapshot]};
       if(sql===q.FOUNDATION_SQL)return {rows:[opts.foundation??foundation]};
       if(sql===q.PROJECT_SQL||sql===q.PO_SQL)return {rows:[row]};
       return {rows:[]};
     }}
 },boundWorkspaceId:async(id)=>{binds.push(id);return opts.bind?.(binds.length)??(opts.bind?null:work)}};
 return {deps,log,released,binds,queries:()=>log.filter(x=>[q.PROJECT_SQL,q.PO_SQL].includes(x[1]))};
}
test("authorized owner: read-only transaction then fresh identity revalidation",async()=>{
 const f=fixture(),r=await authorizedOverview(f.deps,hash,work);
 a.equal(r.metrics.activeProjectValue.amount,"42.12");a.equal(r.workspaceId,work);a.deepEqual(f.binds,[sid,sid]);
 a.deepEqual(f.released,[[1,false],[2,false]]);
 a.equal(f.log.filter(x=>x[1]==="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY").length,2);
 a.equal(f.log.filter(x=>x[1]==="ROLLBACK").length,2);
 a.deepEqual(f.log.filter(x=>x[1]===AUTH_SQL).map(x=>x[2]),[[hash,work],[hash,work]]);
 a.deepEqual(f.queries().map(x=>[x[0],x[2]]),[[1,[work]],[1,[work]]]);
 a.equal(f.log.filter(x=>typeof x[1]==="string"&&x[1].startsWith("SET LOCAL")).length,8);
 a.ok(f.log.findIndex(x=>x[1]==="ROLLBACK")<f.log.findIndex(x=>x[0]===2));
});
test("admin allowed",async()=>{const f=fixture({first:[{...identity,role:"admin"}],second:[{...identity,role:"admin"}]});a.equal((await authorizedOverview(f.deps,hash,work)).workspaceId,work)});
for(const role of ["manager","member","viewer",null,"OWNER","invalid"])test("deny role "+String(role),async()=>{
 const f=fixture({first:[{...identity,role}]});await a.rejects(authorizedOverview(f.deps,hash,work),{code:"FINANCE_FORBIDDEN"});a.equal(f.queries().length,0);a.deepEqual(f.released,[[1,false]]);
});
for(const [label,opts,code] of [
 ["expired/revoked/missing session",{first:[]},"AUTH_REQUIRED"],
 ["missing bound selection",{bind:()=>null},"WORKSPACE_BIND_REQUIRED"],
 ["workspace mismatch",{bind:()=>other},"WORKSPACE_MISMATCH"],
 ["ambiguous rows",{first:[identity,identity]},"INVALID_SOURCE_RESULT"],
 ["bad session id",{first:[{...identity,session_id:"bad"}]},"INVALID_SOURCE_RESULT"]
])test(label,async()=>{const f=fixture(opts);await a.rejects(authorizedOverview(f.deps,hash,work),{code});a.equal(f.queries().length,0);a.deepEqual(f.released,[[1,false]])});
for(const [label,opts,code] of [
 ["revoked before response",{second:[]},"AUTH_REQUIRED"],
 ["membership revoked before response",{second:[{...identity,role:null}]},"FINANCE_FORBIDDEN"],
 ["role changed before response",{second:[{...identity,role:"admin"}]},"FINANCE_FORBIDDEN"],
 ["session replaced",{second:[{...identity,session_id:other}]},"AUTH_REQUIRED"],
 ["user identity changed",{second:[{...identity,user_id:other}]},"AUTH_REQUIRED"],
 ["binding changed before response",{bind:i=>i===1?work:other},"WORKSPACE_MISMATCH"]
])test(label,async()=>{const f=fixture(opts);await a.rejects(authorizedOverview(f.deps,hash,work),{code});a.equal(f.queries().length,2);a.deepEqual(f.released,[[1,false],[2,false]])});
test("invalid hash no database",async()=>{const f=fixture();await a.rejects(authorizedOverview(f.deps,"bad",work),{code:"AUTH_REQUIRED"});a.equal(f.log.length,0)});
test("invalid workspace no database",async()=>{const f=fixture();await a.rejects(authorizedOverview(f.deps,hash,"bad"),{code:"READ_CONTEXT_REQUIRED"});a.equal(f.log.length,0)});
for(const [label,opts,releases] of [
 ["connection failure",{connectionFailure:1},[]],
 ["begin failure",{fail:(n,s)=>n===1&&s.startsWith("BEGIN")},[[1,true]]],
 ["settings failure",{fail:(n,s)=>n===1&&s.startsWith("SET LOCAL")},[[1,false]]],
 ["auth query failure",{fail:(n,s)=>n===1&&s===AUTH_SQL},[[1,false]]],
 ["aggregate failure",{fail:(n,s)=>n===1&&s===q.PROJECT_SQL},[[1,false]]],
 ["first rollback failure",{fail:(n,s)=>n===1&&s==="ROLLBACK"},[[1,true]]],
 ["fresh connection failure",{connectionFailure:2},[[1,false]]],
 ["fresh rollback failure",{fail:(n,s)=>n===2&&s==="ROLLBACK"},[[1,false],[2,true]]],
 ["release failure",{releaseFailure:1},[[1,false]]]
])test(label,async()=>{const f=fixture(opts);await a.rejects(authorizedOverview(f.deps,hash,work),{code:"SOURCE_UNAVAILABLE"});a.deepEqual(f.released,releases)});
const input={params:new URLSearchParams({workspaceId:work}),origin:null,fetchSite:"same-origin",originAllowed:false};
function endpointFixture(opts={}){const calls=[];const f=fixture(opts);return {calls,deps:{getToken:async()=>{calls.push("cookie");return opts.token===undefined?token:opts.token},hashToken:t=>{calls.push("hash");a.equal(t,token);return hash},load:async(h,w)=>{calls.push("load");return authorizedOverview(f.deps,h,w)}},f}}
test("endpoint status, exact canonical response and cache headers",async()=>{const e=endpointFixture(),r=await handleOverview(input,e.deps);a.equal(r.status,200);a.equal(r.body.contractVersion,"1");a.equal(r.body.foundation.postingEnabled,false);a.deepEqual(e.calls,["cookie","hash","load"]);a.equal(headers["Cache-Control"],"private, no-store, max-age=0");a.equal(headers.Vary,"Cookie")});
for(const [name,params] of [["missing",""],["duplicate","workspaceId="+work+"&workspaceId="+other],["unknown","workspaceId="+work+"&extra=1"],["invalid UUID","workspaceId=invalid"],["injected","workspaceId="+encodeURIComponent("' OR 1=1--")]])test("reject query "+name,async()=>{const e=endpointFixture();const r=await handleOverview({...input,params:new URLSearchParams(params)},e.deps);a.equal(r.status,400);a.equal(e.calls.length,0)});
for(const [name,override] of [["foreign Origin",{origin:"https://foreign.invalid"}],["null Origin",{origin:"null"}],["cross-site fetch",{fetchSite:"cross-site"}],["same-site sibling fetch",{fetchSite:"same-site"}],["invalid fetch metadata",{fetchSite:"unknown"}]])test("reject "+name,async()=>{const e=endpointFixture();const r=await handleOverview({...input,...override},e.deps);a.equal(r.status,403);a.equal(e.calls.length,0)});
test("explicit allowed origin",async()=>{const e=endpointFixture();a.equal((await handleOverview({...input,origin:"https://example.invalid",originAllowed:true},e.deps)).status,200)});
test("missing Origin and fetch metadata are allowed",async()=>{const e=endpointFixture();a.equal((await handleOverview({...input,fetchSite:null},e.deps)).status,200)});
for(const token of [null,"", "wrong","a".repeat(44),"a".repeat(42)+"!"])test("invalid cookie "+String(token),async()=>{const e=endpointFixture({token});const r=await handleOverview(input,e.deps);a.equal(r.status,401);a.deepEqual(e.calls,["cookie"]);a.equal(e.f.log.length,0)});
for(const [code,status] of [["AUTH_REQUIRED",401],["WORKSPACE_BIND_REQUIRED",409],["WORKSPACE_MISMATCH",403],["FINANCE_FORBIDDEN",403]])test("map "+code,async()=>{const r=await handleOverview(input,{getToken:async()=>token,hashToken:()=>hash,load:async()=>{throw new FinanceAccessError(code)}});a.equal(r.status,status);a.equal(r.body.error.code,code)});
test("generic 503 and 500 errors",async()=>{for(const [err,status,code] of [[new FinanceReadError("INCONSISTENT_FOUNDATION"),503,"FINANCE_UNAVAILABLE"],[new Error("secret"),500,"INTERNAL_ERROR"]]){const r=await handleOverview(input,{getToken:async()=>token,hashToken:()=>hash,load:async()=>{throw err}});a.equal(r.status,status);a.equal(r.body.error.code,code);a.doesNotMatch(JSON.stringify(r),/secret|INCONSISTENT_FOUNDATION/)}});
test("authorization SQL checks token, active user/member/workspace and expiry; no locking reads",()=>{for(const s of ["s.token_hash=$1","wm.workspace_id=$2::uuid","s.revoked_at IS NULL","s.expires_at>clock_timestamp()","u.status='active'","wm.status='active'","w.status='active'"])a.ok(AUTH_SQL.includes(s));a.doesNotMatch(AUTH_SQL,/FOR\s+(?:SHARE|UPDATE)|\b(?:INSERT|UPDATE|DELETE)\b/i)});
