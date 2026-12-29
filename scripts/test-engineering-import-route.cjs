"use strict";
// Offline tests with genuine NextRequest/NextResponse + audited cookie, origin
// and session helpers. DB and read/write services are scripted, never contacted.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const root=path.resolve(__dirname,".."),ts=require(require.resolve("typescript",{paths:[root]}));
const next=require(require.resolve("next/server",{paths:[root]}));
const {NextRequest,NextResponse}=next;
const modules={
 route:"src/app/api/engineering/imports/route.ts",sessionCookies:"src/lib/auth/sessionCookies.ts",
 sessionService:"src/lib/auth/sessionService.ts",localRequestOrigin:"src/lib/localRequestOrigin.ts",
 transactionAccess:"src/lib/authorization/transactionAccess.ts",workspaceSelection:"src/lib/authorization/workspaceSelection.ts",
 importContract:"src/lib/engineering/importContract.ts",importCommand:"src/lib/engineering/importCommand.ts",importQuery:"src/lib/engineering/importQuery.ts",
};
const cache=new Map();
const W="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",P="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",R="cccccccc-cccc-cccc-cccc-cccccccccccc",
 U="dddddddd-dddd-dddd-dddd-dddddddddddd",SID="eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
 DOC="11111111-1111-1111-1111-111111111111",B="22222222-2222-2222-2222-222222222222",
 DRAW="33333333-3333-3333-3333-333333333333",OTHER="44444444-4444-4444-4444-444444444444",
 TOKEN="offline-session-token-only",HASH="offline-hash-stub",ORIGIN="http://127.0.0.1:3018",URL=ORIGIN+"/api/engineering/imports";
let m;
const mockDb={async query(sql,params){
 m.events.push("validate-session");
 try{
  assert.match(sql,/WHERE s.token_hash = \$1/);assert.match(sql,/s.revoked_at IS NULL/);
  assert.match(sql,/s.expires_at > NOW\(\)/);assert.match(sql,/u.status = 'active'/);assert.deepEqual(params,[HASH]);
 }catch(e){m.mockFailure=e;throw e;}
 if(m.authError)throw m.authError;
 return m.authResult??{rowCount:1,rows:[{session_id:SID,user_id:U,id:U,email:"offline@example.invalid",display_name:"Offline",status:"active",expires_at:new Date("2099-01-01")}]};
}};
function load(name){
 if(cache.has(name))return cache.get(name).exports;
 const file=path.join(root,modules[name]),out=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2017},reportDiagnostics:true,fileName:file});
 assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 const mod=new Module(file,module);cache.set(name,mod);
 mod.require=spec=>{
  if(spec==="server-only")return {};
  if(spec==="node:crypto")return require(spec);
  if(spec==="next/server")return next;
  if(spec==="next/headers")return {cookies:async()=>({get:name=>{m.events.push("cookie");try{assert.equal(name,"opossum_session");}catch(e){m.mockFailure=e;throw e;}return m.cookie===null?undefined:{value:m.cookie};}})};
  if(spec==="@/lib/db"||spec==="./db")return {db:mockDb};
  if(spec==="./session")return {hashSessionToken:token=>{try{assert.equal(token,TOKEN);}catch(e){m.mockFailure=e;throw e;}return HASH;}};
  if(spec==="@/lib/engineering/importWrite")return {appendImportCommand:async(value,userId,sessionId)=>{
   m.events.push("write");
   try{assert.deepEqual([userId,sessionId],[U,SID]);m.command=load("importCommand").readImportCommand(value);assert.deepEqual(value,m.command);}catch(e){if(e.code==="ERR_ASSERTION")m.mockFailure=e;throw e;}
   if(m.serviceError)throw m.serviceError;
   return m.writeResult??{receipt:{commandId:B,requestId:m.command.requestId,recordedAt:"2026-12-26T06:26:00.123456Z",eligibleForOperationalImport:false,kind:"capture",batchId:B,documentId:DOC},replayed:m.replayed??false};
  }};
  if(spec==="@/lib/engineering/importRegister")return {readImportRegister:async(params,userId,sessionId)=>{
   m.events.push("read");
   try{assert.deepEqual([userId,sessionId],[U,SID]);m.query=load("importQuery").readImportQuery(params);}catch(e){if(e.code==="ERR_ASSERTION")m.mockFailure=e;throw e;}
   if(m.serviceError)throw m.serviceError;
   return m.readResult??{mode:"list",canWrite:true,batches:[],nextCursor:null};
  }};
  const target=spec.startsWith("./")?spec.slice(2):spec.split("/").at(-1);
  if(Object.hasOwn(modules,target))return load(target);
  throw Error("Unexpected dependency: "+spec);
 };
 mod._compile(out.outputText,file);return mod.exports;
}
const {ImportError,importErrorBody,IMPORT_LIMITS,IMPORT_PROVIDER,IMPORT_SOURCE_CONTRACT,IMPORT_NORMALIZED_SCHEMA,IMPORT_LIMITATIONS}=load("importContract");
const {TransactionAccessError}=load("transactionAccess");
const route=load("route");
const authEvents=["cookie","validate-session"];
const capture=()=>({workspaceId:W,projectId:P,requestId:R,kind:"capture",payload:{provider:IMPORT_PROVIDER,sourceContract:IMPORT_SOURCE_CONTRACT,
 normalizedSchema:IMPORT_NORMALIZED_SCHEMA,sourceFileSha256:"a".repeat(64),byteLength:123,pageCount:1,sourceLimitations:{...IMPORT_LIMITATIONS},
 reportedOverlapCount:0,observations:[]}});
const associate=()=>({workspaceId:W,projectId:P,requestId:R,kind:"associate",payload:{documentId:DOC,drawingEventId:DRAW,expectedAssociationNo:0,reason:"Café — drawing match"}});
const params=(extras={})=>new URLSearchParams({workspaceId:W,projectId:P,...extras});
const error=code=>Object.assign(new Error("SECRET SQL payload and credential"),{code,detail:"sensitive"});
function prep(opts={}){
 m={events:[],cookie:TOKEN,...opts};
 if(opts.flag===null)delete process.env.OPOSSUM_ENGINEERING_IMPORTS_ENABLED;
 else process.env.OPOSSUM_ENGINEERING_IMPORTS_ENABLED=opts.flag??"true";
 if(opts.appUrl===null)delete process.env.APP_URL;else process.env.APP_URL=opts.appUrl??ORIGIN;
 return m;
}
function get(query=params(),headers={}){return new NextRequest(URL+(query?"?"+query:""),{method:"GET",headers});}
function post(body=JSON.stringify(capture()),headers={},query=""){
 const h=new Headers({origin:ORIGIN,"content-type":"application/json"});
 for(const [k,v] of Object.entries(headers)){if(v===null)h.delete(k);else h.set(k,v);}
 const init={method:"POST",headers:h};
 if(body!==null){init.body=body;if(body instanceof ReadableStream)init.duplex="half";}
 return new NextRequest(URL+(query?"?"+query:""),init);
}
async function verify(res,status,expected){
 assert.ok(res instanceof NextResponse);assert.equal(res.status,status);
 assert.equal(res.headers.get("cache-control"),"private, no-store");
 assert.equal(res.headers.get("x-content-type-options"),"nosniff");
 assert.equal(res.headers.get("access-control-allow-origin"),null);
 assert.equal(res.headers.get("access-control-allow-credentials"),null);
 assert.equal(res.headers.get("set-cookie"),null);
 if(expected!==undefined)assert.deepEqual(await res.json(),expected);
}
async function denied(req,status,opts={},events=authEvents){
 const mm=prep(opts),res=await route[req.method](req);
 await verify(res,status,importErrorBody(status));assert.deepEqual(mm.events,events);return mm;
}
let count=0;
async function check(name,fn){try{await fn();if(m?.mockFailure)throw m.mockFailure;count++;console.log("PASS: "+name);}catch(e){console.error("FAIL: "+name);throw e;}}
function stream(chunks,onCancel=()=>{}){
 let i=0;return new ReadableStream({pull(controller){if(i===chunks.length)controller.close();else controller.enqueue(chunks[i++]);},cancel:onCancel});
}
(async()=>{
 await check("Node runtime, dynamic route",()=>{assert.equal(route.runtime,"nodejs");assert.equal(route.dynamic,"force-dynamic");});
 await check("Authenticated GET",async()=>{const mm=prep();await verify(await route.GET(get()),200,{mode:"list",canWrite:true,batches:[],nextCursor:null});assert.deepEqual(mm.events,[...authEvents,"read"]);assert.equal(mm.query.mode,"list");});
 for(const [mode,extra] of [["detail",{batchId:B}],["observations",{batchId:B}],["observation",{batchId:B,observationId:OTHER}],["reviewHistory",{batchId:B}],["associationHistory",{batchId:B}],["receipt",{requestId:R}]])
 await check("GET dispatch "+mode,async()=>{const mm=prep({readResult:{mode,canWrite:false}});await verify(await route.GET(get(params({mode,...extra}))),200,{mode,canWrite:false});assert.equal(mm.query.mode,mode);assert.deepEqual(mm.events,[...authEvents,"read"]);});
 await check("Fresh POST 201 with exact server-authenticated identity",async()=>{const mm=prep(),req=post();const out=await route.POST(req);await verify(out,201,{receipt:{commandId:B,requestId:R,recordedAt:"2026-12-26T06:26:00.123456Z",eligibleForOperationalImport:false,kind:"capture",batchId:B,documentId:DOC},replayed:false});assert.deepEqual(mm.command,capture());assert.deepEqual(mm.events,[...authEvents,"write"]);});
 await check("Replay POST 200, one invocation",async()=>{const mm=prep({replayed:true});const out=await route.POST(post());await verify(out,200);assert.equal((await out.json()).replayed,true);assert.deepEqual(mm.events,[...authEvents,"write"]);});
 await check("Unicode UTF-8 split across chunks",async()=>{const cmd=associate(),bytes=Buffer.from(JSON.stringify(cmd)),cut=bytes.indexOf(Buffer.from("é"))+1,mm=prep();const req=post(stream([bytes.subarray(0,cut),bytes.subarray(cut)]),{"content-length":String(bytes.length)});await verify(await route.POST(req),201);assert.deepEqual(mm.command,cmd);assert.equal(req.body.locked,false);});
 for(const contentType of ["application/json; charset=utf-8","Application/JSON; Charset=\"UTF-8\"","application/json; charset = utf-8"])
 await check("Accepted media "+contentType,async()=>{prep();await verify(await route.POST(post(undefined,{"content-type":contentType,"content-encoding":"identity"})),201);});
 for(const [label,origin] of [["missing",null],["wrong","https://evil.invalid"],["localhost alias","http://localhost:3018"],["null origin","null"],["multiple origins",ORIGIN+", https://evil.invalid"],["trailing slash",ORIGIN+"/"],["wrong port","http://127.0.0.1:3001"]])
 await check("Origin denial "+label,async()=>{await denied(post(undefined,{origin}),403,{},[]);});
 for(const [name,value] of [["APP_URL missing",null],["APP_URL invalid","not-a-url"],["APP_URL non-http","file:///drawing"]])
 await check(name,async()=>{await denied(post(),403,{appUrl:value},[]);});
 await check("Forwarded host cannot bypass configured origin",async()=>{await denied(post(undefined,{origin:"https://evil.invalid","x-forwarded-host":"evil.invalid","x-forwarded-proto":"https"}),403,{},[]);});
 await check("Configured path origin accepted",async()=>{prep({appUrl:ORIGIN+"/some/path"});await verify(await route.POST(post()),201);});
 for(const method of ["GET","POST"]){
  const req=()=>method==="GET"?get():post();
  await check(method+" missing cookie before feature gate",async()=>await denied(req(),401,{cookie:null,flag:null},["cookie"]));
  await check(method+" invalid session",async()=>await denied(req(),401,{authResult:{rowCount:0,rows:[]}}));
  for(const [name,change] of [["mismatched actor",{user_id:OTHER}],["malformed session ID",{session_id:"bad"}],["inactive session user",{status:"inactive"}]])
  await check(method+" "+name,async()=>await denied(req(),401,{authResult:{rowCount:1,rows:[{session_id:SID,user_id:U,id:U,status:"active",...change}]}}));
  for(const flag of [null,"false","TRUE","1",""])
  await check(method+" disabled flag "+String(flag),async()=>await denied(req(),503,{flag}));
  await check(method+" authentication unavailable",async()=>await denied(req(),503,{authError:error("ECONNREFUSED")}));
  await check(method+" unexpected authentication error",async()=>await denied(req(),500,{authError:Error("SECRET")}));
 }
 await check("Bearer header cannot substitute for session cookie",async()=>await denied(get(params(),{authorization:"Bearer pretend"}),401,{cookie:null},["cookie"]));
 await check("POST origin takes precedence over auth and body",async()=>await denied(post("not-json",{origin:"https://evil.invalid"}),403,{cookie:null},[]));
 await check("POST auth takes precedence over format",async()=>await denied(post("not-json",{"content-type":"text/plain"}),401,{cookie:null},["cookie"]));
 await check("Feature gate takes precedence over body parsing",async()=>await denied(post("not-json"),503,{flag:null}));
 await check("POST query rejected",async()=>await denied(post(undefined,{},"requestId="+R),400));
 await check("GET raw query exceeds cap",async()=>await denied(get("x="+ "a".repeat(IMPORT_LIMITS.queryBytes)),413));
 for(const [name,q] of [["unknown param",params({actor:U})],["missing project",new URLSearchParams({workspaceId:W})],["duplicate",params().toString()+"&workspaceId="+W],["invalid mode",params({mode:"approve"})],["bad cursor",params({beforeBatchId:B})]])
 await check("GET service query validation "+name,async()=>await denied(get(q),400,{},[...authEvents,"read"]));
 for(const type of [null,"text/plain","application/json; charset=latin1","application/json; charset=utf-8; charset=utf-8","application/json; foo=bar","application/json, application/json","application/json;"])
 await check("Reject media "+String(type),async()=>await denied(post(undefined,{"content-type":type}),415));
 for(const encoding of ["gzip","br","identity, identity",""])
 await check("Reject encoding "+encoding,async()=>await denied(post(undefined,{"content-encoding":encoding}),415));
 for(const length of ["-1","1.1","1e3","1, 1","", "abc"])
 await check("Reject content length "+length,async()=>await denied(post(undefined,{"content-length":length}),400));
 await check("Declared length above limit",async()=>await denied(post(undefined,{"content-length":String(IMPORT_LIMITS.bodyBytes+1)}),413));
 await check("Declared huge number",async()=>await denied(post(undefined,{"content-length":"9".repeat(100)}),413));
 await check("Declared mismatch short",async()=>await denied(post(undefined,{"content-length":"1"}),400));
 await check("Declared mismatch long",async()=>await denied(post(undefined,{"content-length":"100000"}),400));
 await check("Actual stream cap and cancellation",async()=>{let cancelled=false;const req=post(new ReadableStream({start(c){c.enqueue(new Uint8Array(IMPORT_LIMITS.bodyBytes+1));},cancel(){cancelled=true;}}));await denied(req,413);assert.equal(cancelled,true);assert.equal(req.body.locked,false);});
 await check("Chunked stream cap independent of declared length",async()=>{let cancelled=false;const req=post(new ReadableStream({start(c){c.enqueue(new Uint8Array(IMPORT_LIMITS.bodyBytes));c.enqueue(new Uint8Array([32]));},cancel(){cancelled=true;}}),{"content-length":"1"});await denied(req,413);assert.equal(cancelled,true);});
 await check("Exactly capped UTF-8 body reaches validation",async()=>{const raw=JSON.stringify(capture()),mm=prep(),body=raw+" ".repeat(IMPORT_LIMITS.bodyBytes-Buffer.byteLength(raw));await verify(await route.POST(post(body)),201);assert.deepEqual(mm.command,capture());});
 await check("Missing body",async()=>await denied(post(null),400));
 await check("Empty body",async()=>await denied(post(""),400));
 await check("Malformed JSON",async()=>await denied(post("{"),400));
 await check("Duplicate JSON field",async()=>await denied(post(JSON.stringify(capture()).replace('"kind":"capture"','"kind":"capture","kind":"capture"')),400));
 await check("Escaped duplicate field",async()=>await denied(post('{"kind":1,"ki\\u006ed":2}'),400));
 await check("Excess nesting",async()=>await denied(post("[".repeat(34)+"]".repeat(34)),413));
 await check("Invalid UTF-8",async()=>await denied(post(new Uint8Array([0xc3,0x28])),400));
 await check("Incomplete UTF-8 trailing sequence",async()=>await denied(post(new Uint8Array([0xc3])),400));
 await check("UTF-8 BOM rejected",async()=>await denied(post(Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(JSON.stringify(capture()))])),400));
 await check("Stream error sanitized",async()=>await denied(post(new ReadableStream({pull(c){c.error(Error("SECRET"));}})),400));
 await check("Body actor rejected before service",async()=>await denied(post(JSON.stringify({...capture(),actor:OTHER})),400));
 await check("Client session field rejected before service",async()=>await denied(post(JSON.stringify({...capture(),sessionId:SID})),400));
 await check("Evidence promotion claim rejected",async()=>{const c=capture();c.payload.sourceLimitations.eligibleForOperationalImport=true;await denied(post(JSON.stringify(c)),400);});
 for(const status of [400,401,403,404,409,413,415,500,503]){
  await check("GET fixed service error "+status,async()=>await denied(get(),status,{serviceError:new ImportError(status)},[...authEvents,"read"]));
  await check("POST fixed service error "+status,async()=>await denied(post(),status,{serviceError:new ImportError(status)},[...authEvents,"write"]));
 }
 await check("TransactionAccessError message sanitized",async()=>await denied(post(),403,{serviceError:new TransactionAccessError(403,"SECRET")},[...authEvents,"write"]));
 await check("Unexpected service failure sanitized, no retry",async()=>await denied(post(),500,{serviceError:Error("SECRET")},[...authEvents,"write"]));
 for(const method of ["HEAD","OPTIONS","PUT","PATCH","DELETE"])await check("Unsupported "+method+" no service or CORS",async()=>{
  const mm=prep(),res=await route[method]();await verify(res,405,method==="HEAD"?undefined:{error:"Method not allowed."});assert.equal(res.headers.get("allow"),"GET, POST");
  if(method==="HEAD")assert.equal(await res.text(),"");assert.deepEqual(mm.events,[]);
 });
 console.log("PASS: "+count+" offline authenticated engineering import API route checks.");
})().catch(e=>{console.error(e);process.exitCode=1;});
