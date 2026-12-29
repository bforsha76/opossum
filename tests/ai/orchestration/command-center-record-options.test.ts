import assert from "node:assert/strict";
import {test} from "node:test";
import {POST} from "../../../src/app/api/ai/orchestration/record-options/route";
import {handleRecordOptions,retrieveRecordOptions,KNOWLEDGE_OPTIONS_SQL,PROJECT_OPTIONS_SQL} from "../../../src/lib/ai/orchestration/commandCenter/recordOptions";
import {parseRecordOptionsPage,parseRecordOptionsRequest} from "../../../src/lib/ai/orchestration/commandCenter/recordOptionsContract";
import type {RecordOptionsRequest} from "../../../src/lib/ai/orchestration/commandCenter/recordOptionsContract";
import type {CommandCenterDependencies} from "../../../src/lib/ai/orchestration/commandCenter/service";
import {AI_CONTEXT_AUTH_SQL} from "../../../src/lib/ai/orchestration/context/postgres";
import type {AiContextPool} from "../../../src/lib/ai/orchestration/context/postgres";
const id=(n:number)=>n.toString(16).padStart(8,"0")+"-1234-4234-8234-123456789abc";
const W=id(1),X=id(2),U=id(3),S=id(4),origin="http://127.0.0.1:3018",url=origin+"/api/ai/orchestration/record-options";
const input:RecordOptionsRequest={version:1,workspaceId:W,kind:"knowledge",after:null};
const row=(n:number)=>({workspace_id:W,record_id:id(n),title:"Synthetic "+n,title_truncated:false});
const req=(body:unknown=input,headers:Record<string,string>={})=>new Request(url,{method:"POST",body:JSON.stringify(body),headers:{origin,"content-type":"application/json",...headers}});
type Opt={role?:string;finalRole?:string;selected?:string;finalSelected?:string;revoked?:boolean;token?:null;session?:null;rows?:unknown[];broken?:boolean;rollback?:boolean};
function fixture(o:Opt={}){
 let auth=0,selection=0,connects=0,sessions=0,release:boolean|undefined;
 const calls:{sql:string;params:unknown[]}[]=[];
 const client={async query(sql:string,params:unknown[]=[]){calls.push({sql,params});
  if(sql.includes("transaction_read_only"))return {rows:[{read_only:"on"}]};
  if(sql===AI_CONTEXT_AUTH_SQL)return {rows:++auth>1&&o.revoked?[]:[{workspace_id:W,user_id:U,session_id:S,role:auth>1?o.finalRole??o.role??"owner":o.role??"owner"}]};
  if(sql===KNOWLEDGE_OPTIONS_SQL||sql===PROJECT_OPTIONS_SQL){if(o.broken)throw Error("PRIVATE DB MESSAGE");return {rows:o.rows??[row(8),row(9)]};}
  if(sql==="ROLLBACK"&&o.rollback)throw Error("PRIVATE ROLLBACK MESSAGE");return {rows:[]};
 },release(discard:boolean){release=discard;}};
 const deps:CommandCenterDependencies={pool:{connect:async()=>{connects++;return client;}} as unknown as AiContextPool,
  getSessionCookie:async()=>o.token===null?null:"synthetic",validateSession:async()=>{sessions++;return o.session===null?null:{id:S,userId:U,user:{id:U}};},
  selectedWorkspace:async(u,s,c)=>{assert.equal(u,U);assert.equal(s,S);assert.equal(c,client);return ++selection>1?o.finalSelected??o.selected??W:o.selected??W;},searchIndustry:()=>[]};
 const call=(r=req(),enabled=true)=>handleRecordOptions(r,{enabled:()=>enabled,originAllowed:x=>x===origin,retrieve:cmd=>retrieveRecordOptions(cmd,deps)});
 return {call,calls,connects:()=>connects,sessions:()=>sessions,released:()=>release};
}
async function failure(r:Response,status:number,code:string){
 assert.equal(r.status,status);assert.equal(r.headers.get("cache-control"),"private, no-store, max-age=0");const body=await r.json();assert.deepEqual(body,{version:1,error:{code}});
}
test("Actual options route disabled without preview configuration",async()=>failure(await POST(req()),404,"disabled"));
test("Disabled, bad origin and method do not invoke database",async()=>{const f=fixture();await failure(await f.call(req(),false),404,"disabled");await failure(await f.call(req(input,{origin:"https://example.invalid"})),403,"origin_denied");await failure(await f.call(new Request(url,{headers:{origin}})),405,"method_not_allowed");assert.equal(f.sessions(),0);assert.equal(f.connects(),0);});
test("Request contract forbids identity, search, malformed cursor and extra keys",()=>{for(const patch of [{userId:U},{role:"owner"},{query:"x"},{after:"not-an-id"},{kind:"inventory"}])assert.throws(()=>parseRecordOptionsRequest({...input,...patch}));});
test("Oversized, malformed and incorrect media type denied before authentication",async()=>{const f=fixture();await failure(await f.call(req({...input,extra:"x".repeat(1025)})),400,"invalid_request");await failure(await f.call(req(input,{"content-type":"text/plain"})),415,"unsupported_media_type");await failure(await f.call(req({...input,after:"bad"})),400,"invalid_request");assert.equal(f.connects(),0);});
test("Missing cookie and session are rejected",async()=>{for(const o of [{token:null},{session:null}] as const){const f=fixture(o);await failure(await f.call(),401,"unauthenticated");assert.equal(f.connects(),0);}});
test("Selected workspace and owner/admin role required",async()=>{for(const o of [{selected:X},{role:"manager"},{role:"member"},{role:"viewer"}]){const f=fixture(o);await failure(await f.call(),403,"denied");assert(!f.calls.some(x=>x.sql===KNOWLEDGE_OPTIONS_SQL));}});
test("Active owner/admin reads only record ID and title with read-only rollback",async()=>{for(const role of ["owner","admin"]){const f=fixture({role}),r=await f.call();assert.equal(r.status,200);const a=await r.json();assert.deepEqual(a.records,[{id:id(8),title:"Synthetic 8",titleTruncated:false},{id:id(9),title:"Synthetic 9",titleTruncated:false}]);assert.equal(a.nextCursor,null);assert.deepEqual(f.calls.find(x=>x.sql===KNOWLEDGE_OPTIONS_SQL)?.params,[W,null,51]);assert.equal(f.calls.at(-1)?.sql,"ROLLBACK");assert.equal(f.released(),false);}});
test("Project picker uses separately authorized active CORE project headers",async()=>{const f=fixture();const r=await f.call(req({...input,kind:"projects",after:id(7)}));assert.equal(r.status,200);assert.deepEqual(f.calls.find(x=>x.sql===PROJECT_OPTIONS_SQL)?.params,[W,id(7),51]);for(const sql of [KNOWLEDGE_OPTIONS_SQL,PROJECT_OPTIONS_SQL]){assert(sql.includes("r.lifecycle_status='active'"));assert(sql.includes("r.module_key="));assert(sql.includes("r.record_type="));assert(!/description|project_value|budget|actual_cost/.test(sql));}});
test("50-record page with lookahead gives exact cursor",async()=>{const f=fixture({rows:Array.from({length:51},(_,i)=>row(i+10))});const r=await f.call();assert.equal(r.status,200);const a=await r.json();assert.equal(a.records.length,50);assert.equal(a.nextCursor,id(59));assert.equal(a.records.some((x:{id:string})=>x.id===id(60)),false);});
test("Out of order, duplicated, foreign or malformed metadata fail closed",async()=>{for(const [rows,status] of [[[row(9),row(8)],503],[[row(8),row(8)],503],[[{...row(8),workspace_id:X}],403],[[{...row(8),title:"x".repeat(257)}],503]] as const){await failure(await fixture({rows:[...rows]}).call(),status,status===403?"denied":"unavailable");}});
test("Role, selected workspace or session invalidated before release discards all results",async()=>{for(const o of [{finalRole:"admin"},{finalSelected:X},{revoked:true}])await failure(await fixture(o).call(),403,"denied");});
test("Failure and rollback are sanitized",async()=>{for(const o of [{broken:true},{rollback:true}])await failure(await fixture(o).call(),503,"unavailable");});
test("Picker response parser rejects forged tenant, wrong kind, cursor and extra metadata",()=>{const good={version:1,workspaceId:W,kind:"knowledge",records:[{id:id(8),title:"Safe",titleTruncated:false}],nextCursor:null};assert.equal(parseRecordOptionsPage(good,input).records.length,1);for(const patch of [{workspaceId:X},{kind:"projects"},{nextCursor:id(8)},{records:[{...good.records[0],description:"Private"}]}])assert.throws(()=>parseRecordOptionsPage({...good,...patch},input));});

import {fixture as evaluationFixture,W as EW,K as EK,K2 as EK2,P as EP} from "../../../src/lib/ai/orchestration/evaluation/fixtures";
import {buildContextInput,parseContextPreview} from "../../../src/lib/ai/orchestration/commandCenter/previewClient";
test("Actual AIO.4 retrieval result round-trips through the browser evidence validator",async()=>{
 const result=await evaluationFixture().context({includeIndustry:true});
 const input=buildContextInput(EW,"material planning",[EK,EK2],[EP],true,5,true);
 const decoded=parseContextPreview(JSON.parse(JSON.stringify({version:1,mode:"isolated_read_only_preview",liveProviderEnabled:false,executionAllowed:false,persistenceEnabled:false,context:result})),input);
 assert.equal(decoded.requestId,result.requestId);assert.equal(decoded.evidence.length,result.evidence.length);assert(decoded.evidence.some(e=>e.source.scope==="shared"));
});
