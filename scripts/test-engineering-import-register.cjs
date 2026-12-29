"use strict";
// Offline, actual audited authorization + transaction helpers with a scripted PG client.
// No real session, database connection, provider access or network request.
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const root=path.resolve(__dirname,".."),ts=require(require.resolve("typescript",{paths:[root]}));
const cache=new Map();
const modules={
  importContract:"src/lib/engineering/importContract.ts",
  importCommand:"src/lib/engineering/importCommand.ts",
  importQuery:"src/lib/engineering/importQuery.ts",
  importAccess:"src/lib/engineering/importAccess.ts",
  importWrite:"src/lib/engineering/importWrite.ts",
  importRegister:"src/lib/engineering/importRegister.ts",
  database:"src/lib/database.ts",
  transactionAccess:"src/lib/authorization/transactionAccess.ts",
  workspaceSelection:"src/lib/authorization/workspaceSelection.ts",
};
let mock=null;
const mockDb={connect:async()=>{assert.ok(mock);mock.events.push("connect");if(mock.connectError)throw mock.connectError;return mock.client;},
  query:()=>{throw Error("Unexpected nontransactional query");}};
function load(name){
  if(cache.has(name))return cache.get(name).exports;
  const file=path.join(root,modules[name]);
  const out=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2017},reportDiagnostics:true,fileName:file});
  assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
  const mod=new Module(file,module);cache.set(name,mod);
  mod.require=spec=>{
    if(spec==="server-only")return {};
    if(spec==="node:crypto")return require(spec);
    if(spec==="next/headers")return {cookies:async()=>({get:name=>{
      assert.equal(name,"opossum_active_workspace");
      mock.events.push("cookie");return mock.cookie===null?undefined:{value:mock.cookie};
    }})};
    if(spec==="./db"||spec==="@/lib/db")return {db:mockDb};
    const target=spec.startsWith("./")?spec.slice(2):spec.split("/").at(-1);
    if(Object.hasOwn(modules,target))return load(target);
    throw Error("Unexpected import: "+spec);
  };
  mod._compile(out.outputText,file);return mod.exports;
}
const {ImportError,importErrorBody,IMPORT_LIMITATIONS,IMPORT_PROVIDER,IMPORT_SOURCE_CONTRACT,IMPORT_NORMALIZED_SCHEMA}=load("importContract");
const {readImportRegister}=load("importRegister");
const {importObservationKey}=load("importCommand");
const W="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",P="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",R="cccccccc-cccc-cccc-cccc-cccccccccccc",
 A="dddddddd-dddd-dddd-dddd-dddddddddddd",S="eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
 B="44444444-4444-4444-4444-444444444444",B2="33333333-3333-3333-3333-333333333333",
 B3="22222222-2222-2222-2222-222222222222",DOC="55555555-5555-5555-5555-555555555555",
 O="11111111-1111-1111-1111-111111111111",O2="22222222-2222-2222-2222-222222222222",O3="33333333-3333-3333-3333-333333333333",
 LINK="66666666-6666-6666-6666-666666666666",DRAW="77777777-7777-7777-7777-777777777777",
 EVENT="88888888-8888-8888-8888-888888888888",OTHER="99999999-9999-9999-9999-999999999999",
 H="a".repeat(64),TIME="2026-12-26T06:23:01.123456Z",EARLIER="2026-12-26T06:23:01.123455Z";
const doc={documentId:DOC,sourceFileSha256:H,byteLength:1234,pageCount:4};
const base={...doc,batchId:B,provider:IMPORT_PROVIDER,sourceContract:IMPORT_SOURCE_CONTRACT,normalizedSchema:IMPORT_NORMALIZED_SCHEMA,
 trustClass:"unverified-submission",sourceLimitations:{...IMPORT_LIMITATIONS},annotationCount:1,scheduleCount:1,reportedOverlapCount:0,
 capturedBy:A,capturedAt:TIME,reviewStatus:"pending",reviewEventNo:0,reviewEventId:null,reviewedAssociationId:null,lastReviewer:null,reviewedAt:null,
 associationId:null,associationNo:null,drawingEventId:null,currentRevisionMatch:false,acknowledgementStale:false,conflictingEvidence:false,eligibleForOperationalImport:false};
const anno={kind:"annotation",sourceId:"ann-1",observationKey:importObservationKey("annotation",H,"ann-1"),
 reportedEvidenceDigest:"b".repeat(64),classification:"measurement-candidate",page:1,annotationType:"measureDistance",layerReference:null,
 quantity:{kind:"length",sourceValue:2,sourceUnit:"ft",normalizedValue:609.6,normalizedUnit:"mm",precision:"display-rounded",displayDecimals:2},issues:[]};
const sched={kind:"schedule",sourceId:"sched-1",observationKey:importObservationKey("schedule",H,"sched-1"),
 reportedEvidenceDigest:"c".repeat(64),classification:"schedule-observation",includedElementCount:2,totals:[],groups:[]};
function summary(payload=anno,oid=O,receiptDisposition="new"){
 return {observationId:oid,kind:payload.kind,sourceId:payload.sourceId,observationKey:payload.observationKey,
 reportedEvidenceDigest:payload.reportedEvidenceDigest,storedPayloadDigest:"d".repeat(64),classification:payload.classification,
 page:payload.kind==="annotation"?payload.page:null,receiptDisposition};
}
const obs=summary(),obs2=summary(sched,O2,"replay");
const review={reviewEventId:EVENT,eventNo:3,batchId:B,documentId:DOC,associationId:LINK,decision:"acknowledge",reason:"Evidence only",actor:A,recordedAt:TIME};
const association={associationId:LINK,associationNo:3,documentId:DOC,drawingEventId:DRAW,reason:"Hash match",actor:A,recordedAt:TIME};
const receiptRow={commandId:B,requestId:R,recordedAt:TIME,kind:"capture",captureBatchId:B,captureDocumentId:DOC,
 associationId:null,associationDocumentId:null,associationNo:null,drawingEventId:null,reviewEventId:null,reviewBatchId:null,eventNo:null,decision:null,reviewedAssociationId:null};
const Q=(mode,extras={})=>new URLSearchParams({workspaceId:W,projectId:P,...(mode===null?{}:{mode}),...extras});
const result=(...rows)=>({rowCount:rows.length,rows});
const fail=code=>Object.assign(Error("SECRET SQL detail should never be returned"),{code});
function prepare(q,opts={}){
 const mode=q.get("mode")??"list",m={events:[],cookie:S+"."+W,role:"owner",editable:true,sessionChecks:0,mode,...opts};
 const listLimit=Number(q.get("limit")??25),batch=q.get("batchId"),ctx={...doc,batchId:B};
 const defaults={list:result(base),detail:result(base),observations:result(obs,obs2),observation:result({...obs,payload:anno,digestMatches:true}),
 reviewHistory:result(review),associationHistory:result(association),receipt:result(receiptRow)};
 m.client={async query(raw,params=[]){
  const sql=raw.replace(/\s+/g," ").trim(),log=s=>m.events.push(s);
  if(sql==="BEGIN"){log("begin");return result();}
  if(sql==="COMMIT"){log("commit");if(m.commitError)throw m.commitError;return result();}
  if(sql==="ROLLBACK"){log("rollback");return result();}
  if(sql==="SET TRANSACTION ISOLATION LEVEL READ COMMITTED"){log("isolation");return result();}
  if(sql.includes("FROM public.user_sessions")){log("session");assert.deepEqual(params,[S,A]);m.sessionChecks++;return m.missingSession===m.sessionChecks?result():result({valid:m.invalidSession!==m.sessionChecks});}
  if(sql.includes("ORDER BY wm.created_at,wm.workspace_id LIMIT 1")){log("fallback");assert.deepEqual(params,[A]);return result({workspace_id:m.fallback??W});}
  if(sql.includes("FROM public.workspace_members AS wm")){log("membership");assert.deepEqual(params,[W,A,["owner","admin","manager","member","viewer"]]);assert.match(sql,/FOR SHARE OF wm, w, u$/);return m.inactiveMember||m.role==="unknown"?result():result({id:OTHER});}
  if(sql.includes("FROM public.projects p")){log("project");assert.deepEqual(params,[W,P,A]);assert.match(sql,/r.lifecycle_status='active'/);assert.match(sql,/FOR SHARE OF p,r$/);return m.missingProject?result():result({editable:m.editable&&["owner","admin"].includes(m.role)});}
  assert.ok(sql.startsWith("SELECT "),"No write SQL permitted");assert.ok(!/SELECT \*/.test(sql));assert.ok(!sql.includes("session_check"));
  if(sql.includes("FROM public.engineering_import_batches b")&&!sql.includes("FROM public.engineering_import_commands c")){
   log("context");assert.deepEqual(params,[W,P,batch]);assert.match(sql,/JOIN public.engineering_import_documents d USING\(workspace_id,project_id,document_id\)/);
   assert.match(sql,/b.workspace_id=\$1::uuid AND b.project_id=\$2::uuid AND b.batch_id=\$3::uuid/);
   if(m.contextError)throw m.contextError;return m.contextResult??(m.noContext?result():result(ctx));
  }
  log("data:"+mode);
  if(mode==="list"||mode==="detail"){
   assert.match(sql,/FROM public.engineering_import_review_register WHERE workspace_id=\$1::uuid AND project_id=\$2::uuid/);
   assert.match(sql,/byte_length::integer/);assert.match(sql,/SS.US/);assert.match(sql,/acknowledgement_stale/);assert.match(sql,/conflicting_evidence/);
   if(mode==="list"){assert.deepEqual(params,[W,P,q.get("state")??"active",q.get("beforeCapturedAt"),q.get("beforeBatchId"),listLimit+1]);
    assert.match(sql,/\(captured_at,batch_id\)<\(\$4::timestamptz,\$5::uuid\)/);assert.match(sql,/ORDER BY captured_at DESC,batch_id DESC LIMIT \$6::integer/);assert.match(sql,/review_status='archived'/);
   }else{assert.deepEqual(params,[W,P,batch]);assert.match(sql,/AND batch_id=\$3::uuid$/);}
  }else if(mode==="observations"||mode==="observation"){
   assert.match(sql,/FROM public.engineering_import_batch_observations m JOIN public.engineering_import_observations o/);
   assert.match(sql,/\(o.workspace_id,o.project_id,o.observation_id,o.document_id,o.provider,o.source_contract,o.normalized_schema,o.kind,o.source_id\)/);
   assert.match(sql,/m.workspace_id=\$1::uuid AND m.project_id=\$2::uuid AND m.batch_id=\$3::uuid AND m.document_id=\$4::uuid/);
   if(mode==="observations"){assert.deepEqual(params,[W,P,batch,DOC,q.get("afterObservationId"),listLimit+1]);assert.match(sql,/m.observation_id>\$5::uuid/);assert.match(sql,/ORDER BY m.observation_id ASC LIMIT \$6::integer/);assert.ok(!sql.includes("o.payload"));}
   else {assert.deepEqual(params,[W,P,batch,DOC,q.get("observationId")]);assert.match(sql,/m.observation_id=\$5::uuid$/);assert.match(sql,/o.stored_payload_digest=public.engineering_import_hash\(o.payload\)/);}
  }else if(mode==="reviewHistory"){
   assert.deepEqual(params,[W,P,batch,DOC,q.has("beforeEventNo")?Number(q.get("beforeEventNo")):null,listLimit+1]);
   assert.match(sql,/\(c.workspace_id,c.project_id,c.command_id\)=\(r.workspace_id,r.project_id,r.review_event_id\)/);
   assert.match(sql,/r.workspace_id=\$1::uuid AND r.project_id=\$2::uuid AND r.batch_id=\$3::uuid AND r.document_id=\$4::uuid/);
   assert.match(sql,/ORDER BY r.event_no DESC LIMIT \$6::integer/);assert.match(sql,/r.event_no<\$5::integer/);
  }else if(mode==="associationHistory"){
   assert.deepEqual(params,[W,P,DOC,q.has("beforeAssociationNo")?Number(q.get("beforeAssociationNo")):null,listLimit+1]);
   assert.match(sql,/\(c.workspace_id,c.project_id,c.command_id\)=\(l.workspace_id,l.project_id,l.association_id\)/);
   assert.match(sql,/l.workspace_id=\$1::uuid AND l.project_id=\$2::uuid AND l.document_id=\$3::uuid/);
   assert.match(sql,/ORDER BY l.association_no DESC LIMIT \$5::integer/);assert.match(sql,/l.association_no<\$4::integer/);
  }else if(mode==="receipt"){
   assert.deepEqual(params,[W,P,R,A]);assert.match(sql,/c.request_id=\$3::uuid AND c.actor=\$4::uuid/);assert.ok(!sql.includes("c.payload"));
  }else assert.fail("Unexpected mode or SQL");
  if(m.dataError)throw m.dataError;return m.dataResult??defaults[mode];
 },release(){m.events.push("release");}};
 const rawQuery=m.client.query.bind(m.client);
 m.client.query=async(...args)=>{try{return await rawQuery(...args);}catch(e){if(e?.code==="ERR_ASSERTION")m.mockFailure=e;throw e;}};
 mock=m;return m;
}
let checks=0;
async function check(name,fn){try{await fn();if(mock?.mockFailure)throw mock.mockFailure;checks++;console.log("PASS: "+name);}catch(e){console.error("FAIL: "+name);throw e;}}
async function reject(q,status,opts={},actor=A,session=S){const m=prepare(q,opts);await assert.rejects(()=>readImportRegister(q,actor,session),e=>e instanceof ImportError&&e.status===status&&e.message===importErrorBody(status).error);return m;}
function rolled(m){assert.deepEqual(m.events.slice(-2),["rollback","release"]);assert.ok(!m.events.includes("commit"));}
function ordered(m,context=false){assert.deepEqual(m.events,["connect","begin","isolation","session","cookie","membership","session","project","session",...(context?["context"]:[]),"data:"+m.mode,"session","commit","release"]);}
async function read(q,opts={}){const m=prepare(q,opts),out=await readImportRegister(q,A,S);ordered(m,["observations","observation","reviewHistory","associationHistory"].includes(m.mode));return out;}
const list=()=>Q(null),detail=()=>Q("detail",{batchId:B}),observations=()=>Q("observations",{batchId:B}),observation=()=>Q("observation",{batchId:B,observationId:O}),reviews=()=>Q("reviewHistory",{batchId:B}),associations=()=>Q("associationHistory",{batchId:B});
(async()=>{
 await check("Default list and fixed evidence DTO",async()=>assert.deepEqual(await read(list()),{mode:"list",canWrite:true,batches:[base],nextCursor:null}));
 await check("Empty list succeeds",async()=>assert.deepEqual(await read(list(),{dataResult:result()}),{mode:"list",canWrite:true,batches:[],nextCursor:null}));
 await check("Detail exact projection",async()=>assert.deepEqual(await read(detail()),{mode:"detail",canWrite:true,batch:base}));
 await check("List tie-breaker cursor and microseconds",async()=>{const q=Q("list",{state:"all",limit:"2"}),b2={...base,batchId:B2},b3={...base,batchId:B3,capturedAt:EARLIER};const out=await read(q,{dataResult:result(base,b2,b3)});assert.deepEqual(out.batches,[base,b2]);assert.deepEqual(out.nextCursor,{beforeCapturedAt:TIME,beforeBatchId:B2});});
 await check("Next page preserves exact timestamp and exclusivity",async()=>{const q=Q("list",{limit:"1",beforeCapturedAt:TIME,beforeBatchId:B2}),b3={...base,batchId:B3,capturedAt:EARLIER};assert.deepEqual((await read(q,{dataResult:result(b3)})).batches,[b3]);});
 await check("Archived list and restored pending review",async()=>{const archived={...base,reviewStatus:"archived",reviewEventNo:4,reviewEventId:EVENT,lastReviewer:A,reviewedAt:TIME};assert.deepEqual((await read(Q("list",{state:"archived"}),{dataResult:result(archived)})).batches,[archived]);const restored={...archived,reviewStatus:"pending",reviewEventNo:5};assert.deepEqual((await read(detail(),{dataResult:result(restored)})).batch,restored);});
 await check("Current acknowledgement evidence only",async()=>{const b={...base,associationId:LINK,associationNo:1,drawingEventId:DRAW,currentRevisionMatch:true,reviewStatus:"acknowledged_evidence_only",reviewEventId:EVENT,reviewEventNo:2,reviewedAssociationId:LINK,lastReviewer:A,reviewedAt:TIME};assert.deepEqual((await read(detail(),{dataResult:result(b)})).batch,b);});
 await check("Stale acknowledgement and conflicting evidence preserved independently",async()=>{const b={...base,associationId:LINK,associationNo:2,drawingEventId:DRAW,currentRevisionMatch:true,reviewStatus:"acknowledged_evidence_only",reviewEventId:EVENT,reviewEventNo:2,reviewedAssociationId:OTHER,lastReviewer:A,reviewedAt:TIME,acknowledgementStale:true,conflictingEvidence:true};assert.deepEqual((await read(detail(),{dataResult:result(b)})).batch,b);});
 await check("Unprojected DB fields cannot leak",async()=>{const r={...base,requestId:R,payload:{raw:"secret"},session_check:S,secret:"secret"};assert.deepEqual((await read(detail(),{dataResult:result(r)})).batch,base);});
 for(const role of ["admin","manager","member","viewer"])await check("Read authorization "+role,async()=>assert.equal((await read(list(),{role})).canWrite,role==="admin"));
 await check("Noneditable project still readable",async()=>assert.equal((await read(detail(),{editable:false})).canWrite,false));
 await check("Observation summaries only",async()=>assert.deepEqual(await read(observations(),{dataResult:result({...obs,payload:anno},obs2)}),{mode:"observations",canWrite:true,batchId:B,observations:[obs,obs2],nextCursor:null}));
 await check("Observation empty batch",async()=>assert.deepEqual((await read(observations(),{dataResult:result()})).observations,[]));
 await check("Observation cursor",async()=>{const out=await read(Q("observations",{batchId:B,limit:"1"}));assert.deepEqual(out.observations,[obs]);assert.equal(out.nextCursor,O);});
 await check("Observation exclusive cursor",async()=>assert.deepEqual((await read(Q("observations",{batchId:B,limit:"1",afterObservationId:O}),{dataResult:result(obs2)})).observations,[obs2]));
 await check("Single redacted observation payload",async()=>assert.deepEqual((await read(observation())).observation,{...obs,payload:anno}));
 await check("Single schedule payload",async()=>assert.deepEqual((await read(Q("observation",{batchId:B,observationId:O2}),{dataResult:result({...obs2,payload:sched,digestMatches:true})})).observation,{...obs2,payload:sched}));
 await check("Review history exact projection",async()=>assert.deepEqual((await read(reviews())).events,[review]));
 await check("Association history exact projection",async()=>assert.deepEqual((await read(associations())).events,[association]));
 await check("No history yet",async()=>{assert.deepEqual((await read(reviews(),{dataResult:result()})).events,[]);assert.deepEqual((await read(associations(),{dataResult:result()})).events,[]);});
 await check("Review history cursor",async()=>{const old={...review,eventNo:2,reviewEventId:OTHER},out=await read(Q("reviewHistory",{batchId:B,limit:"1",beforeEventNo:"4"}),{dataResult:result(review,old)});assert.deepEqual(out.events,[review]);assert.equal(out.nextCursor,3);});
 await check("Association history cursor",async()=>{const old={...association,associationNo:2,associationId:OTHER},out=await read(Q("associationHistory",{batchId:B,limit:"1",beforeAssociationNo:"4"}),{dataResult:result(association,old)});assert.deepEqual(out.events,[association]);assert.equal(out.nextCursor,3);});
 await check("Receipt delegated once to actor-scoped service",async()=>assert.deepEqual(await read(Q("receipt",{requestId:R})),{mode:"receipt",canWrite:true,receipt:{commandId:B,requestId:R,recordedAt:TIME,kind:"capture",batchId:B,documentId:DOC,eligibleForOperationalImport:false}}));
 for(const [name,q,opts,status] of [
  ["wrong workspace",list(),{cookie:S+"."+OTHER},403],["inactive membership",list(),{inactiveMember:true},403],["unknown role",list(),{role:"unknown"},403],
  ["foreign project",list(),{missingProject:true},404],["expired initial session",list(),{invalidSession:1},401],
  ["expired after membership",list(),{invalidSession:2},401],["expired after project",list(),{invalidSession:3},401],
  ["expired after read",list(),{invalidSession:4},401],["missing batch detail",detail(),{dataResult:result()},404],
  ...[observations(),observation(),reviews(),associations()].map(q=>["missing batch context "+q.get("mode"),q,{noContext:true},404]),
  ["nonmember observation",observation(),{dataResult:result()},404],["foreign actor receipt",Q("receipt",{requestId:R}),{dataResult:result()},404],
  ["unavailable schema",list(),{dataError:fail("42P01")},503],["permission error",list(),{dataError:fail("42501")},403],
  ["query error sanitized",list(),{dataError:fail("XX000")},500],["context query failure",observations(),{contextError:fail("08006")},503],
 ])await check(name,async()=>{const m=await reject(q,status,opts);rolled(m);if(opts.noContext)assert.ok(!m.events.some(x=>x.startsWith("data:")));if(status===403&&(!opts.dataError))assert.ok(!m.events.some(x=>x.startsWith("data:")));});
 for(const [name,changes] of [
  ["promoted evidence",{eligibleForOperationalImport:true}],["unsupported provider",{provider:"bluebeam"}],["unsupported trust class",{trustClass:"verified"}],
  ["changed source limitation",{sourceLimitations:{...IMPORT_LIMITATIONS,calibrationVerified:true}}],["extra source limitation",{sourceLimitations:{...IMPORT_LIMITATIONS,secret:true}}],
  ["invalid fingerprint",{sourceFileSha256:"bad"}],["oversized byte length",{byteLength:536870913}],["invalid page count",{pageCount:0}],
  ["timestamp precision loss",{capturedAt:"2026-12-26T06:23:01.123Z"}],["bad date",{capturedAt:"2026-02-30T06:23:01.123456Z"}],
  ["mismatched association",{associationId:LINK}],["review identity missing",{reviewEventNo:1}],["forged current revision",{currentRevisionMatch:true}],
  ["forged acknowledgement stale",{acknowledgementStale:true}],["priority status invalid",{reviewStatus:"approved"}],["wrong batch id",{batchId:OTHER}],
 ])await check(name,async()=>rolled(await reject(detail(),500,{dataResult:result({...base,...changes})})));
 for(const [name,q,dataResult] of [
  ["list overfetch bound",Q("list",{limit:"1"}),result(base,{...base,batchId:B2},{...base,batchId:B3})],
  ["list cursor equality",Q("list",{beforeCapturedAt:TIME,beforeBatchId:B}),result(base)],
  ["list unordered",list(),result({...base,batchId:B2},base)],
  ["list duplicate identity",list(),result(base,{...base,capturedAt:EARLIER})],
  ["active filter mismatch",Q("list",{state:"archived"}),result(base)],
  ["rowcount inconsistent",list(),{rowCount:null,rows:[base]}],
  ["detail multiple rows",detail(),result(base,base)],
  ["observation list unordered",observations(),result(obs2,obs)],
  ["observation duplicate identity",observations(),result(obs,obs)],
  ["observation cursor equality",Q("observations",{batchId:B,afterObservationId:O}),result(obs)],
  ["observation page outside document",observations(),result({...obs,page:5})],
  ["schedule cannot have page",observations(),result({...obs2,page:1})],
  ["observation key mismatch",observations(),result({...obs,observationKey:H})],
  ["invalid receipt disposition",observations(),result({...obs,receiptDisposition:"accepted"})],
  ["invalid stored digest",observations(),result({...obs,storedPayloadDigest:"bad"})],
  ["classification mismatch",observations(),result({...obs,classification:"schedule-observation"})],
  ["observation wrong identity",observation(),result({...obs,observationId:O3,payload:anno,digestMatches:true})],
  ["stored digest integrity check fails",observation(),result({...obs,payload:anno,digestMatches:false})],
  ["raw payload extra field rejected",observation(),result({...obs,payload:{...anno,rawText:"secret"},digestMatches:true})],
  ["measurement conversion fails on read",observation(),result({...obs,payload:{...anno,quantity:{...anno.quantity,normalizedValue:2}},digestMatches:true})],
  ["payload identity mismatch",observation(),result({...obs,payload:{...anno,reportedEvidenceDigest:H},digestMatches:true})],
  ["payload page mismatch",observation(),result({...obs,payload:{...anno,page:2},digestMatches:true})],
  ["review other batch",reviews(),result({...review,batchId:OTHER})],
  ["review other document",reviews(),result({...review,documentId:OTHER})],
  ["review acknowledge missing association",reviews(),result({...review,associationId:null})],
  ["review duplicate sequence",reviews(),result(review,{...review,reviewEventId:OTHER})],
  ["review before cursor equality",Q("reviewHistory",{batchId:B,beforeEventNo:"3"}),result(review)],
  ["association foreign document",associations(),result({...association,documentId:OTHER})],
  ["association duplicates",associations(),result(association,{...association,associationNo:2})],
  ["association reason invalid",associations(),result({...association,reason:"\u0000"})],
 ])await check(name,async()=>rolled(await reject(q,500,{dataResult})));
 await check("Context batch mismatch",async()=>rolled(await reject(observations(),500,{contextResult:result({...doc,batchId:OTHER})})));
 await check("Query actor injection rejected before transaction",async()=>{const m=await reject(Q("list",{actor:OTHER}),400);assert.deepEqual(m.events,[]);});
 await check("Invalid authentication rejected before transaction",async()=>{const m=await reject(list(),401,{},"bad",S);assert.deepEqual(m.events,[]);});
 await check("Commit failure sanitized with rollback attempt",async()=>{const m=await reject(list(),503,{commitError:fail("08006")});assert.deepEqual(m.events.slice(-3),["commit","rollback","release"]);});
 console.log("PASS: "+checks+" offline engineering import read register checks.");
})().catch(e=>{console.error(e);process.exitCode=1;});
