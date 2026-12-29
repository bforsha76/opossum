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
const {appendImportCommand,readImportReceipt}=load("importWrite");
const {importObservationKey}=load("importCommand");
const W="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",P="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
 R="cccccccc-cccc-cccc-cccc-cccccccccccc",A="dddddddd-dddd-dddd-dddd-dddddddddddd",
 S="eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",CMD="11111111-1111-1111-1111-111111111111",
 DOC="22222222-2222-2222-2222-222222222222",DRAW="33333333-3333-3333-3333-333333333333",
 BATCH="44444444-4444-4444-4444-444444444444",LINK="55555555-5555-5555-5555-555555555555",
 OTHER="66666666-6666-6666-6666-666666666666",H="a".repeat(64),TIME="2026-12-26T06:22:01.123456Z";
const base={workspaceId:W,projectId:P,requestId:R};
function capture(){return structuredClone({...base,kind:"capture",payload:{provider:IMPORT_PROVIDER,
  sourceContract:IMPORT_SOURCE_CONTRACT,normalizedSchema:IMPORT_NORMALIZED_SCHEMA,sourceFileSha256:H,
  byteLength:1234,pageCount:4,sourceLimitations:IMPORT_LIMITATIONS,reportedOverlapCount:0,observations:[
    {kind:"annotation",sourceId:"ann-1",observationKey:importObservationKey("annotation",H,"ann-1"),
     reportedEvidenceDigest:"b".repeat(64),classification:"unresolved-physical-count",page:1,annotationType:"count",
     layerReference:null,quantity:null,issues:["COUNT_CONTRACT_UNVERIFIED"]}
  ]}});}
function associate(){return {...base,kind:"associate",payload:{documentId:DOC,drawingEventId:DRAW,expectedAssociationNo:2,reason:"Match drawing fingerprint"}};}
function review(decision="start"){return {...base,kind:"review",payload:{batchId:BATCH,expectedEventNo:3,decision,reason:"Evidence only",expectedAssociationId:decision==="acknowledge"?LINK:null}};}
const query=()=>new URLSearchParams({mode:"receipt",workspaceId:W,projectId:P,requestId:R});
function row(command){
  const result={commandId:CMD,requestId:R,recordedAt:TIME,kind:command.kind,
    captureBatchId:null,captureDocumentId:null,associationId:null,associationDocumentId:null,associationNo:null,drawingEventId:null,
    reviewEventId:null,reviewBatchId:null,eventNo:null,decision:null,reviewedAssociationId:null};
  if(command.kind==="capture")Object.assign(result,{captureBatchId:CMD,captureDocumentId:DOC});
  if(command.kind==="associate")Object.assign(result,{associationId:CMD,associationDocumentId:DOC,associationNo:command.payload.expectedAssociationNo+1,drawingEventId:DRAW});
  if(command.kind==="review")Object.assign(result,{reviewEventId:CMD,reviewBatchId:BATCH,eventNo:command.payload.expectedEventNo+1,decision:command.payload.decision,reviewedAssociationId:command.payload.expectedAssociationId});
  return result;
}
function expected(command){
  const base={commandId:CMD,requestId:R,recordedAt:TIME,eligibleForOperationalImport:false,kind:command.kind};
  if(command.kind==="capture")return {...base,batchId:CMD,documentId:DOC};
  if(command.kind==="associate")return {...base,documentId:DOC,associationId:CMD,associationNo:command.payload.expectedAssociationNo+1,drawingEventId:DRAW};
  return {...base,batchId:BATCH,reviewEventId:CMD,eventNo:command.payload.expectedEventNo+1,decision:command.payload.decision,associationId:command.payload.expectedAssociationId};
}
const result=(...rows)=>({rows,rowCount:rows.length});
const fail=code=>Object.assign(new Error("SECRET SQL DETAIL TO NEVER EXPOSE"),{code,detail:"raw payload",constraint:"private_constraint"});
function prepare(command,opts={}){
  const m={events:[],cookie:S+"."+W,role:"owner",editable:true,sessionChecks:0,receipt:row(command),...opts};
  m.client={
    async query(raw,params=[]){
      const sql=raw.replace(/\s+/g," ").trim(), log=k=>m.events.push(k);
      if(sql==="BEGIN"){log("begin");return result();}
      if(sql==="COMMIT"){log("commit");if(m.commitError)throw m.commitError;return result();}
      if(sql==="ROLLBACK"){log("rollback");return result();}
      if(sql==="SET TRANSACTION ISOLATION LEVEL READ COMMITTED"){log("isolation");return result();}
      if(sql.includes("FROM public.user_sessions")){
        log("session");assert.deepEqual(params,[S,A]);assert.match(sql,/FOR SHARE$/);
        m.sessionChecks++;
        if(m.missingSession===m.sessionChecks)return result();
        return result({valid:m.invalidSession!==m.sessionChecks});
      }
      if(sql.includes("ORDER BY wm.created_at,wm.workspace_id LIMIT 1")){
        log("fallback-workspace");assert.deepEqual(params,[A]);return m.fallback===null?result():result({workspace_id:m.fallback??W});
      }
      if(sql.includes("FROM public.workspace_members AS wm")){
        log("membership");assert.deepEqual(params,[W,A,m.read?["owner","admin","manager","member","viewer"]:["owner","admin"]]);
        assert.match(sql,/wm.status = 'active'/);assert.match(sql,/w.status = 'active'/);assert.match(sql,/u.status = 'active'/);assert.match(sql,/FOR SHARE OF wm, w, u$/);
        return m.inactiveMember||!params[2].includes(m.role)?result():result({id:OTHER});
      }
      if(sql.includes("FROM public.projects p")){
        log("project");assert.deepEqual(params,[W,P,A]);
        for(const part of ["r.lifecycle_status='active'","r.module_key='projects'","r.record_type='project'","p.workflow_stage='design'","p.board_release IS NULL","public.knowledge_production_closeouts","p.status IN ('active','planning')"])assert.ok(sql.includes(part),part);
        assert.ok(sql.endsWith(m.read?"FOR SHARE OF p,r":"FOR UPDATE OF p FOR SHARE OF r"));
        if(m.projectError)throw m.projectError;
        if(m.projectResult)return m.projectResult;
        return m.missingProject?result():result({editable:m.editable&&["owner","admin"].includes(m.role)});
      }
      if(sql.startsWith("INSERT INTO public.engineering_import_commands")){
        log("insert");assert.ok(!m.read);
        assert.match(sql,/\(workspace_id,project_id,request_id,kind,actor,session_check,payload\)/);
        assert.match(sql,/VALUES \(\$1::uuid,\$2::uuid,\$3::uuid,\$4::text,\$5::uuid,\$6::uuid,\$7::jsonb\)/);
        assert.ok(!sql.includes("ON CONFLICT"));assert.ok(!sql.includes(command.payload.reason??"not-present"));
        assert.deepEqual(params,[W,P,R,command.kind,A,S,JSON.stringify(command.payload)]);
        if(m.insertError)throw m.insertError;
        return m.insertResult??(m.replay?result():result({commandId:CMD}));
      }
      if(sql.includes("FROM public.engineering_import_commands c")){
        log("receipt");
        assert.match(sql,/c.workspace_id=\$1::uuid AND c.project_id=\$2::uuid AND c.request_id=\$3::uuid AND c.actor=\$4::uuid/);
        assert.match(sql,/\(b.workspace_id,b.project_id,b.batch_id\)=\(c.workspace_id,c.project_id,c.command_id\)/);
        assert.match(sql,/\(l.workspace_id,l.project_id,l.association_id\)=\(c.workspace_id,c.project_id,c.command_id\)/);
        assert.match(sql,/\(r.workspace_id,r.project_id,r.review_event_id\)=\(c.workspace_id,c.project_id,c.command_id\)/);
        assert.match(sql,/AT TIME ZONE 'UTC'/);assert.ok(sql.includes("SS.US"));
        assert.ok(!/SELECT\s+\*/.test(sql));assert.ok(!sql.includes("engineering_import_review_register"));
        if(!m.read){
          assert.match(sql,/c.kind=\$5::text AND c.payload=\$6::jsonb/);
          assert.match(sql,/c.request_digest=public.engineering_import_hash\(\$6::jsonb\)/);
          assert.deepEqual(params,[W,P,R,A,command.kind,JSON.stringify(command.payload)]);
        }else{
          assert.deepEqual(params,[W,P,R,A]);assert.ok(!sql.includes("c.payload"));
        }
        if(m.receiptError)throw m.receiptError;
        return m.receiptResult??(m.noReceipt?result():result(m.receipt));
      }
      throw Error("Unexpected SQL in offline stub: "+sql);
    },
    release(){m.events.push("release");}
  };
  // Service sanitizes unexpected errors. Record mock assertion failures outside
  // that boundary so a test expecting status 500 cannot accidentally pass.
  const rawQuery=m.client.query.bind(m.client);
  m.client.query=async (...args)=>{
    try{return await rawQuery(...args);}
    catch(e){if(e?.code==="ERR_ASSERTION" || String(e?.message).startsWith("Unexpected SQL"))m.mockFailure=e;throw e;}
  };
  mock=m;return m;
}
let checks=0;
async function check(name,fn){try{await fn();if(mock?.mockFailure)throw mock.mockFailure;checks++;console.log("PASS: "+name);}catch(e){console.error("FAIL: "+name);throw e;}}
async function rejects(fn,status){await assert.rejects(fn,e=>e instanceof ImportError&&e.status===status&&e.message===importErrorBody(status).error&&!e.message.includes("SECRET"));}
const normal=["connect","begin","isolation","session","cookie","membership","session","project","session","insert","receipt","session","commit","release"];
const readEvents=normal.filter(x=>x!=="insert");
function rolled(m){assert.equal(m.events.at(-2),"rollback");assert.equal(m.events.at(-1),"release");assert.ok(!m.events.includes("commit"));}
function count(m,name,n){assert.equal(m.events.filter(x=>x===name).length,n);}
async function writes(){
  for(const c of [capture(),associate(),...["start","acknowledge","reject","archive","restore"].map(review)]){
    for(const replay of [false,true]){
      await check(c.kind+(c.kind==="review"?" "+c.payload.decision:"")+(replay?" exact replay":" new command"),async()=>{
        const m=prepare(c,{replay});assert.deepEqual(await appendImportCommand(c,A,S),{receipt:expected(c),replayed:replay});
        assert.deepEqual(m.events,normal);count(m,"insert",1);
      });
    }
  }
  await check("Uppercase authenticated identities are normalized",async()=>{
    const c=capture(),m=prepare(c);assert.deepEqual(await appendImportCommand(c,A.toUpperCase(),S.toUpperCase()),{receipt:expected(c),replayed:false});assert.deepEqual(m.events,normal);
  });
  await check("Admin writes permitted",async()=>{const c=capture(),m=prepare(c,{role:"admin"});await appendImportCommand(c,A,S);assert.deepEqual(m.events,normal);});
  for(const [name,actor,session] of [["malformed user","x",S],["malformed session",A,"x"],["missing session",A,undefined],["trailing newline actor",A+"\n",S]])
    await check(name,async()=>{const c=capture(),m=prepare(c);await rejects(()=>appendImportCommand(c,actor,session),401);assert.deepEqual(m.events,[]);});
  await check("Client actor or credential rejected before DB",async()=>{const c=capture(),m=prepare(c);c.actor=OTHER;await rejects(()=>appendImportCommand(c,A,S),400);assert.deepEqual(m.events,[]);});
  for(const [name,opts,status] of [
    ["revoked/expired initial session",{invalidSession:1},401],["missing initial session",{missingSession:1},401],
    ["workspace mismatch",{cookie:S+"."+OTHER},403],["stale preference falls back to other workspace",{cookie:OTHER+"."+W,fallback:OTHER},403],
    ["no selected workspace",{cookie:null,fallback:null},403],["inactive member or user or workspace",{inactiveMember:true},403],
    ["manager denied",{role:"manager"},403],["member denied",{role:"member"},403],["viewer denied",{role:"viewer"},403],
    ["expired after membership lock",{invalidSession:2},401],["project missing or foreign or archived",{missingProject:true},404],
    ["project not writable (release/lifecycle/closeout)",{editable:false},409],
    ["unexpected project row shape",{projectResult:result({editable:"true"})},500],
    ["expired after project lock",{invalidSession:3},401],
  ])await check(name,async()=>{const c=capture(),m=prepare(c,opts);await rejects(()=>appendImportCommand(c,A,S),status);rolled(m);count(m,"insert",0);count(m,"receipt",0);});
  await check("Fallback selected workspace valid",async()=>{const c=capture(),m=prepare(c,{cookie:null});await appendImportCommand(c,A,S);count(m,"fallback-workspace",1);count(m,"commit",1);});
  await check("Expired after mutation rolls back trigger effects",async()=>{const c=capture(),m=prepare(c,{invalidSession:4});await rejects(()=>appendImportCommand(c,A,S),401);rolled(m);count(m,"insert",1);count(m,"receipt",1);});
  await check("Replay also requires current write authorization",async()=>{const c=capture(),m=prepare(c,{replay:true,editable:false});await rejects(()=>appendImportCommand(c,A,S),409);rolled(m);count(m,"insert",0);});
  await check("Replay expires after receipt lookup",async()=>{const c=capture(),m=prepare(c,{replay:true,invalidSession:4});await rejects(()=>appendImportCommand(c,A,S),401);rolled(m);count(m,"insert",1);});
  for(const [code,status] of [["40001",409],["40P01",409],["23505",409],["23514",409],["55000",409],["42501",403],["42P01",503],["42703",503],["42883",503],["55P03",503],["57014",503],["08006",503],["ECONNRESET",503],["23503",500],["XX000",500]])
    await check("Safe SQLSTATE "+code+" with rollback and no retry",async()=>{const c=capture(),m=prepare(c,{insertError:fail(code)});await rejects(()=>appendImportCommand(c,A,S),status);rolled(m);count(m,"insert",1);count(m,"receipt",0);});
  await check("Unexpected error sanitized",async()=>{const c=capture(),m=prepare(c,{insertError:Error("SECRET")});await rejects(()=>appendImportCommand(c,A,S),500);rolled(m);});
  await check("Unavailable DB connection sanitized",async()=>{const c=capture(),m=prepare(c,{connectError:fail("ECONNREFUSED")});await rejects(()=>appendImportCommand(c,A,S),503);assert.deepEqual(m.events,["connect"]);});
  await check("Commit failure does not report success or reinsert",async()=>{const c=capture(),m=prepare(c,{commitError:fail("08006")});await rejects(()=>appendImportCommand(c,A,S),503);assert.deepEqual(m.events.slice(-3),["commit","rollback","release"]);count(m,"insert",1);});
  await check("Replay scoped equality lookup missing means conflict",async()=>{const c=capture(),m=prepare(c,{replay:true,noReceipt:true});await rejects(()=>appendImportCommand(c,A,S),409);rolled(m);count(m,"insert",1);});
  await check("New command missing receipt fails closed",async()=>{const c=capture(),m=prepare(c,{noReceipt:true});await rejects(()=>appendImportCommand(c,A,S),500);rolled(m);});
  await check("Receipt query failure rolls back fresh insert",async()=>{const c=capture(),m=prepare(c,{receiptError:fail("XX000")});await rejects(()=>appendImportCommand(c,A,S),500);rolled(m);});
  for(const [name,insertResult] of [["multiple inserts",result({commandId:CMD},{commandId:OTHER})],["zero rows inconsistent count",{rowCount:1,rows:[]}],["nullable rowCount",{rowCount:null,rows:[]}],["bad command id",result({commandId:"invalid"})]])
    await check(name,async()=>{const c=capture(),m=prepare(c,{insertResult});await rejects(()=>appendImportCommand(c,A,S),500);rolled(m);count(m,"receipt",0);});
  await check("Multiple receipt rows fail closed",async()=>{const c=capture(),m=prepare(c,{receiptResult:result(row(c),row(c))});await rejects(()=>appendImportCommand(c,A,S),500);rolled(m);});
  for(const [name,command,changes] of [
    ["mismatched fresh command identity",capture(),{commandId:OTHER,captureBatchId:OTHER}],
    ["missing trigger child",capture(),{captureBatchId:null,captureDocumentId:null}],
    ["wrong receipt request",capture(),{requestId:OTHER}],
    ["wrong subtype",capture(),{associationId:OTHER}],["invalid timestamp",capture(),{recordedAt:"2026-02-30T06:22:01.123456Z"}],
    ["lost timestamp precision",capture(),{recordedAt:"2026-12-26T06:22:01.123Z"}],
    ["invalid document identity",capture(),{captureDocumentId:"bad"}],
    ["wrong association sequence",associate(),{associationNo:4}],
    ["foreign document in association",associate(),{associationDocumentId:OTHER}],
    ["wrong drawing event",associate(),{drawingEventId:OTHER}],
    ["wrong review sequence",review(),{eventNo:5}],
    ["wrong review batch",review(),{reviewBatchId:OTHER}],
    ["wrong review decision",review(),{decision:"reject"}],
    ["unwanted association for non-acknowledge",review(),{reviewedAssociationId:LINK}],
    ["missing association for acknowledge",review("acknowledge"),{reviewedAssociationId:null}],
    ["wrong acknowledge association",review("acknowledge"),{reviewedAssociationId:OTHER}],
  ])await check(name,async()=>{const m=prepare(command,{receipt:{...row(command),...changes}});await rejects(()=>appendImportCommand(command,A,S),500);rolled(m);});
  await check("Receipt ignores unprojected sensitive fields",async()=>{const c=capture(),m=prepare(c,{receipt:{...row(c),actor:A,session_check:S,payload:c.payload,secret:"secret"}});assert.deepEqual(await appendImportCommand(c,A,S),{receipt:expected(c),replayed:false});count(m,"commit",1);});
  await check("Payload is detached before awaiting DB",async()=>{const c=associate(),m=prepare(structuredClone(c)),pending=appendImportCommand(c,A,S);c.payload.reason="changed";assert.deepEqual(await pending,{receipt:expected(associate()),replayed:false});assert.deepEqual(m.events,normal);});
}
async function reads(){
  for(const c of [capture(),associate(),review("acknowledge")])await check("Read immutable actor-scoped "+c.kind+" receipt",async()=>{const m=prepare(c,{read:true});assert.deepEqual(await readImportReceipt(query(),A,S),{mode:"receipt",canWrite:true,receipt:expected(c)});assert.deepEqual(m.events,readEvents);});
  for(const role of ["manager","member","viewer"])await check(role+" reads own receipt without write access",async()=>{const c=capture(),m=prepare(c,{read:true,role});assert.deepEqual(await readImportReceipt(query(),A,S),{mode:"receipt",canWrite:false,receipt:expected(c)});assert.deepEqual(m.events,readEvents);});
  await check("Released project receipt is read-only",async()=>{const c=capture(),m=prepare(c,{read:true,editable:false});assert.equal((await readImportReceipt(query(),A,S)).canWrite,false);assert.deepEqual(m.events,readEvents);});
  for(const name of ["unknown request","other actor's request","foreign project receipt"])await check(name+" is opaque not found",async()=>{const c=capture(),m=prepare(c,{read:true,noReceipt:true});await rejects(()=>readImportReceipt(query(),A,S),404);rolled(m);count(m,"insert",0);});
  await check("Receipt query rejects injected actor",async()=>{const c=capture(),m=prepare(c,{read:true}),q=query();q.set("actor",OTHER);await rejects(()=>readImportReceipt(q,A,S),400);assert.deepEqual(m.events,[]);});
  await check("Receipt query rejects other modes",async()=>{const c=capture(),m=prepare(c,{read:true});await rejects(()=>readImportReceipt(new URLSearchParams({workspaceId:W,projectId:P}),A,S),400);assert.deepEqual(m.events,[]);});
  await check("Receipt read expired after query",async()=>{const c=capture(),m=prepare(c,{read:true,invalidSession:4});await rejects(()=>readImportReceipt(query(),A,S),401);rolled(m);});
  await check("Receipt read unauthorized workspace",async()=>{const c=capture(),m=prepare(c,{read:true,cookie:S+"."+OTHER});await rejects(()=>readImportReceipt(query(),A,S),403);rolled(m);count(m,"receipt",0);});
  await check("Receipt read inconsistent child fails closed",async()=>{const c=capture(),m=prepare(c,{read:true,receipt:{...row(c),captureBatchId:null}});await rejects(()=>readImportReceipt(query(),A,S),500);rolled(m);});
}
(async()=>{await writes();await reads();console.log("PASS: "+checks+" offline engineering import transactional write checks.");})().catch(e=>{console.error(e);process.exitCode=1;});
