"use strict";
// Offline HTTP-adapter tests: actual NextRequest/NextResponse, origin helper,
// component validators and error classes; session and service execution are mocked.
// No live server, database, cookie or network connection.
const assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript"),vm=require("node:vm");
const {NextRequest,NextResponse}=require("next/server");
const W="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",P="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",C="cccccccc-cccc-cccc-cccc-cccccccccccc",R="dddddddd-dddd-dddd-dddd-dddddddddddd";
const U="eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",S="ffffffff-ffff-ffff-ffff-ffffffffffff",E="11111111-1111-1111-1111-111111111111";
const origin="http://localhost:3001",endpoint=origin+"/api/engineering/components";
const scope="?workspaceId="+W+"&projectId="+P;
const secret="SENSITIVE_SQL_SESSION_DETAIL";
const token="mock-cookie-token";
const base="src/lib/engineering/";
const modules=new Map();
let plan,trace,cases=0;
const auth={
 async getSessionCookie(){trace.push("cookie");return plan.noCookie?null:token},
 async validateSession(input){trace.push("session");assert.equal(input,token);if(plan.authError)throw plan.authError;return plan.invalidSession?null:{id:S,user:{id:U}}}
};
const forbid=()=>{throw new Error("Unexpected real database access")};
const workspace={workspaceIdPattern:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,selectedWorkspaceId:forbid};
function load(file){
 if(modules.has(file))return modules.get(file).exports;
 const m={exports:{}};modules.set(file,m);
 const source=fs.readFileSync(file,"utf8");
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.equal(js.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 vm.runInThisContext("(function(exports,require,module){"+js.outputText+"\n})",{filename:file})(m.exports,k=>{
  if(k==="next/server")return {NextRequest,NextResponse};
  if(k==="server-only")return {};
  if(k==="@/lib/auth/sessionCookies"||k==="@/lib/auth/sessionService")return auth;
  if(k==="@/lib/database")return {withTransaction:forbid};
  if(k==="@/lib/authorization/workspaceSelection"||k==="./workspaceSelection")return workspace;
  if(k==="@/lib/authorization/transactionAccess")return load("src/lib/authorization/transactionAccess.ts");
  if(k==="@/lib/localRequestOrigin")return load("src/lib/localRequestOrigin.ts");
  if(k==="./componentRegister")return load(base+"componentRegister.ts");
  if(k==="@/lib/engineering/componentRegister")return {...load(base+"componentRegister.ts"),readComponentRegister:mockRead};
  if(k==="@/lib/engineering/componentCommand")return load(base+"componentCommand.ts");
  if(k==="@/lib/engineering/componentWrite")return {appendComponentCommand:mockWrite};
  throw Error("Unexpected module: "+k);
 },m);
 return m.exports;
}
const {ComponentError,readComponentQuery}=load(base+"componentRegister.ts");
const {readComponentCommand,COMPONENT_HTTP_MAX_BYTES:cap}=load(base+"componentCommand.ts");
const {TransactionAccessError}=load("src/lib/authorization/transactionAccess.ts");
const route=load("src/app/api/engineering/components/route.ts");
assert.deepEqual(Object.keys(route).sort(),["GET","POST"]);
function command(kind="register"){
 return {workspaceId:W,projectId:P,componentId:C,requestId:R,kind,payload:{
  reason:"QA review",expectedEventNo:kind==="register"?0:4,expectedRevisionNo:kind==="register"?0:2,
  ...(kind==="register"?{componentNumber:"QA-001"}:{}),
  ...(["register","revise"].includes(kind)?{specification:{componentKind:"part",title:"Timber 🪵",drawings:[],materials:[],sources:[]}}:{})
 }};
}
function event(kind,replayed=false){
 return {eventId:E,componentId:C,eventNo:kind==="register"?1:5,revisionNo:kind==="register"?1:kind==="revise"?3:2,kind,replayed};
}
async function mockRead(params,actor,session){
 trace.push("read");assert.equal(actor,U);assert.equal(session,S);assert.ok(params instanceof URLSearchParams);
 const q=readComponentQuery(params);trace.push("validRead");
 if(plan.serviceError)throw plan.serviceError;
 assert.equal(q.workspaceId,W);assert.equal(q.projectId,P);
 return plan.readResult??{mode:q.mode,canWrite:false,items:[],nextAfterNumber:null};
}
async function mockWrite(value,actor,session){
 trace.push("write");assert.equal(actor,U);assert.equal(session,S);
 const parsed=readComponentCommand(value);trace.push("validWrite");
 assert.deepEqual(value,plan.expected??command(parsed.kind));
 if(plan.serviceError)throw plan.serviceError;
 return event(parsed.kind,!!plan.replay);
}
const authTrace=["cookie","session"],rTrace=[...authTrace,"read","validRead"],wTrace=[...authTrace,"write","validWrite"];
async function check(name,method,request,status,expectedTrace,options={},expectedBody){
 plan=options;trace=[];
 const old=console.error,logs=[];
 console.error=(...args)=>logs.push(args.join(" "));
 try{
  const response=await route[method](request);
  assert.equal(response.status,status,name);
  assert.equal(response.headers.get("cache-control"),"private, no-store",name);
  assert.match(response.headers.get("content-type"),/^application\/json/i,name);
  const body=await response.json();
  assert.deepEqual(trace,expectedTrace,name);
  if(status>=400){
   assert.deepEqual(Object.keys(body),["error"],name);
   assert.equal(typeof body.error,"string",name);
   assert.ok(body.error.length>0&&!body.error.includes(secret),name);
  }else if(expectedBody!==undefined)assert.deepEqual(body,expectedBody,name);
  if(status===500)assert.deepEqual(logs,["Engineering component request failed."],name);
  else assert.deepEqual(logs,[],name);
  cases++;
 }finally{console.error=old}
}
const get=(query=scope)=>new NextRequest(endpoint+query);
function post(body=JSON.stringify(command()),headers={},query=""){
 const h=new Headers({origin,"content-type":"application/json"});
 for(const [k,v] of Object.entries(headers)){if(v===null)h.delete(k);else h.set(k,v);}
 return new NextRequest(endpoint+query,{method:"POST",headers:h,body,duplex:"half"});
}
const enc=new TextEncoder();
function stream(parts,onCancel=()=>{}){
 let i=0;
 return new ReadableStream({pull(c){if(i===parts.length)c.close();else c.enqueue(parts[i++]);},cancel:onCancel});
}
function sql(code){return Object.assign(new Error(secret),{code,detail:secret,where:secret})}
async function main(){
 const originalApp=process.env.APP_URL;
 process.env.APP_URL=origin;
 try{
  await check("missing GET session","GET",get(),401,["cookie"],{noCookie:true});
  await check("invalid GET session","GET",get(),401,authTrace,{invalidSession:true});
  await check("GET session lookup failure","GET",get(),500,authTrace,{authError:sql("42P01")});
  for(const [name,query,test] of [
   ["list",scope,{mode:"list",canWrite:true,items:[],nextAfterNumber:null}],
   ["list cursor",scope+"&state=all&afterNumber=QA-001",{mode:"list",canWrite:false,items:[],nextAfterNumber:"QA-002"}],
   ["archived list",scope+"&state=archived",{mode:"list",canWrite:false,items:[],nextAfterNumber:null}],
   ["detail",scope+"&componentId="+C,{mode:"detail",canWrite:true}],
   ["event history",scope+"&componentId="+C+"&beforeEventNo=2",{mode:"detail",canWrite:false,nextBeforeEventNo:null}],
   ["historical revision",scope+"&componentId="+C+"&revisionNo=1",{mode:"revision",canWrite:false}]
  ])await check(name,"GET",get(query),200,rTrace,{readResult:test},test);
  for(const query of ["",scope+"&actor="+U,scope+"&workspaceId="+W,scope+"&state=deleted",scope+"&afterNumber=lower",scope+"&componentId="+C+"&revisionNo=0",scope+"&componentId="+C+"&revisionNo=1&beforeEventNo=2",scope+"&componentId="+C+"&state=all",scope.replace(P,"bad")])
   await check("reject invalid query","GET",get(query),400,[...authTrace,"read"]);
  await check("bounded query","GET",get(scope+"&afterNumber="+"A".repeat(4096)),400,authTrace);
  for(const v of [null,"null","http://127.0.0.1:3001","https://localhost:3001","http://localhost:3001.evil.example",origin+"/","http://other.example"])
   await check("deny invalid origin","POST",post("{broken",{origin:v}),403,[]);
  delete process.env.APP_URL;
  await check("missing APP_URL fails closed","POST",post(),403,[]);
  process.env.APP_URL=origin;
  await check("missing POST session","POST",post("{broken"),401,["cookie"],{noCookie:true});
  await check("invalid POST session","POST",post("{broken"),401,authTrace,{invalidSession:true});
  await check("POST query rejected","POST",post(JSON.stringify(command()),{},scope),400,authTrace);
  for(const v of [null,"text/plain","application/json; charset=iso-8859-1","application/json; charset=utf-8; foo=bar","application/jsonp"])
   await check("unsupported media","POST",post(undefined,{"content-type":v}),415,authTrace);
  await check("unsupported encoding","POST",post(undefined,{"content-encoding":"gzip"}),415,authTrace);
  for(const v of ["-1","1.5","5, 9","NaN"])
   await check("invalid length","POST",post(undefined,{"content-length":v}),400,authTrace);
  await check("declared overflow","POST",post(undefined,{"content-length":String(cap+1)}),413,authTrace);
  await check("huge declared overflow","POST",post(undefined,{"content-length":"9".repeat(400)}),413,authTrace);
  await check("length mismatch","POST",post(undefined,{"content-length":"1"}),400,authTrace);
  await check("no body","POST",post(null),400,authTrace);
  for(const b of ["", "{bad", '{"broken":',new Uint8Array([0xc3,0x28]),new Uint8Array([0xe2,0x82])])
   await check("malformed JSON or UTF8","POST",post(b),400,authTrace);
  for(const b of ["null","[]","42",JSON.stringify({...command(),actor:U}),JSON.stringify({...command(),sessionId:S}),JSON.stringify({...command(),kind:"delete"}),JSON.stringify({...command(),payload:{...command().payload,price:25}})])
   await check("contract rejection","POST",post(b),400,[...authTrace,"write"]);
  for(const kind of ["register","revise","archive","restore"]){
   for(const replay of [false,true]){
    const b=JSON.stringify(command(kind));
    await check(kind+(replay?" replay":" fresh"),"POST",post(b,{"content-type":"Application/JSON; Charset=\"UTF-8\"","content-length":String(Buffer.byteLength(b))}),replay?200:201,wTrace,{replay},event(kind,replay));
   }
  }
  const body=enc.encode(JSON.stringify(command()));
  const split=body.indexOf(0xf0)+1;assert.ok(split>0);
  await check("UTF8 split across chunks","POST",post(stream([body.slice(0,split),body.slice(split)])),201,wTrace,{},event("register"));
  const padded=Buffer.concat([body,Buffer.alloc(cap-body.length,32)]);
  await check("exact streamed cap","POST",post(stream([padded.subarray(0,65536),padded.subarray(65536)])),201,wTrace,{},event("register"));
  let canceled=false;
  await check("stream overflow cancels unread body","POST",post(stream([padded,new Uint8Array([32]),new Uint8Array([32]),new Uint8Array([32])],()=>{canceled=true})),413,authTrace);
  assert.equal(canceled,true);
  await check("declared undercount cannot bypass cap","POST",post(stream([padded,new Uint8Array([32])]),{"content-length":"1"}),413,authTrace);
  const huge=command();
  huge.payload.specification.materials=Array.from({length:40},(_,i)=>({slotNo:i+1,materialRole:"core",requirementText:"🪵".repeat(500),resolutionKind:"unresolved",referenceMode:"selected"}));
  const large=JSON.stringify(huge);assert.ok(Buffer.byteLength(large)<cap);assert.ok(Buffer.byteLength(JSON.stringify(huge.payload))>65536);
  await check("compact payload limit independent from HTTP cap","POST",post(large),413,[...authTrace,"write"]);
  for(const method of ["GET","POST"]){
   const req=()=>method==="GET"?get():post(),expected=method==="GET"?rTrace:wTrace;
   for(const status of [400,401,403,404,409,413,415])
    await check("typed service error "+status,method,req(),status,expected,{serviceError:new ComponentError(secret,status)});
   for(const status of [401,403])
    await check("transaction access error "+status,method,req(),status,expected,{serviceError:new TransactionAccessError(status,secret)});
   for(const [code,status] of [["23505",409],["40001",409],["55000",409],["40P01",409],["55P03",409],["42501",403],["23514",400],["22P02",400],["22001",400],["22003",400],["42P01",503],["XX000",500],["23503",500]])
    await check("SQL mapping "+code,method,req(),status,expected,{serviceError:sql(code)});
   await check("generic internal failure",method,req(),500,expected,{serviceError:new Error(secret)});
  }
  console.log("PASS: "+cases+" engineering component API offline cases.");
 }finally{if(originalApp===undefined)delete process.env.APP_URL;else process.env.APP_URL=originalApp}
}
main().catch(error=>{console.error(error);process.exitCode=1});
