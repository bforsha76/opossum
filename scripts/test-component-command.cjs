"use strict";
// P3-C.3d.1. Offline contract tests by default; optional read-only SQL normalization parity.
const fs=require("node:fs"),assert=require("node:assert/strict"),ts=require("typescript"),crypto=require("node:crypto"),path=require("node:path");
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
const root="src/lib/engineering/";
const modules=new Map();
function load(name){
 if(modules.has(name))return modules.get(name);
 const source=fs.readFileSync(root+name+".ts","utf8");
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.equal(js.diagnostics.filter(v=>v.category===ts.DiagnosticCategory.Error).length,0);
 const out={};modules.set(name,out);
 require("node:vm").runInThisContext("(function(exports,require){"+js.outputText+"\n})")(out,k=>{
  if(k==="./componentRegister")return load("componentRegister");
  if(["server-only","@/lib/database","@/lib/authorization/transactionAccess","@/lib/authorization/workspaceSelection"].includes(k))return {};
  throw Error("Unexpected dependency: "+k);
 });
 return out;
}
const api=load("componentCommand"),{ComponentError}=load("componentRegister");
const W="AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA",P="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",C="cccccccc-cccc-cccc-cccc-cccccccccccc",R="dddddddd-dddd-dddd-dddd-dddddddddddd",E="eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
const A="ffffffff-ffff-ffff-ffff-ffffffffffff",U="11111111-1111-1111-1111-111111111111",V="22222222-2222-2222-2222-222222222222";
const material={slotNo:1,materialRole:"core",requirementText:"Plywood",resolutionKind:"linked",referenceMode:"selected",catalogId:E,catalogRevision:1,inventoryItemId:A,inventoryUnitId:U,profileId:V,profileVersion:2};
const part={sourceNo:1,sourceKind:"award_part",estimateId:E,acceptedRevision:"9223372036854775807",partId:"P-1",reviewNote:"Verified"};
const mk=(kind="register")=>({workspaceId:W,projectId:P,componentId:C,requestId:R,kind,payload:{
 expectedEventNo:kind==="register"?0:4,expectedRevisionNo:kind==="register"?0:2,reason:" QA\nreview ",
 ...(kind==="register"?{componentNumber:" qa-01 "}:{}),
 ...(["register","revise"].includes(kind)?{specification:{componentKind:"assembly",title:" Cabinet ",drawings:[],materials:[],sources:[]}}:{})}});
const cases=[];
function good(name,change=()=>{},kind="register",parity=true){
 const c=mk(kind);change(c,c.payload,c.payload.specification);
 cases.push({name,c,good:true,parity});
}
function bad(name,change,kind="register",parity=true,status=400){
 const c=mk(kind);change(c,c.payload,c.payload.specification);
 cases.push({name,c,good:false,parity,status});
}
good("empty technical reference sets");
good("complete technical specification",(_,p,s)=>{
 Object.assign(s,{category:" casework ",description:"Notes\nLine two",technicalNotes:"Tolerance\tcheck",length:"1000000.000000",width:"12.500000",thicknessDepth:"0.125000",dimensionUnit:"in",dimensionalTolerance:"0.000001",parentComponentId:A,
  drawings:[{drawingEventId:E.toUpperCase(),referenceMode:"historical"},{drawingEventId:U,referenceMode:"current"}],
  materials:[{...material,slotNo:4,referenceMode:"historical"},{slotNo:1,materialRole:"face",requirementText:" TBD ",resolutionKind:"unresolved",referenceMode:"selected"},
  {slotNo:2,materialRole:"body",requirementText:"Board",resolutionKind:"catalog_only",referenceMode:"selected",catalogId:E,catalogRevision:3},
  {slotNo:3,materialRole:"hardware",requirementText:"Fasteners",resolutionKind:"inventory_only",referenceMode:"selected",inventoryItemId:A,inventoryUnitId:U}],
  sources:[{...part,sourceNo:5,sourceKind:"maker_key",makerComponentKey:E+":"+part.acceptedRevision+":"+part.partId},{...part,sourceNo:4,sourceKind:"award_material_revision",operationalSeq:1},
   {...part,sourceNo:3,sourceKind:"award_material_line",lineKey:"1.10"},{...part,sourceNo:2},
   {sourceNo:1,sourceKind:"unresolved",reviewNote:"Unresolved"}]});
});
good("legacy Maker job candidate",(_,p,s)=>s.sources=[{sourceNo:1,sourceKind:"maker_key",makerComponentKey:"job",reviewNote:"Review"}]);
good("partial dimensions, zero tolerance",(_,p,s)=>Object.assign(s,{width:"1.0",dimensionUnit:"mm",dimensionalTolerance:"0.000000"}));
good("Unicode character length",(_,p,s)=>s.title="🪵".repeat(200));
good("null optional fields",(_,p,s)=>Object.assign(s,{category:null,description:null,parentComponentId:null,length:null,dimensionUnit:null}));
good("duplicate unresolved sources allowed",(_,p,s)=>s.sources=[{sourceNo:1,sourceKind:"unresolved",reviewNote:"A"},{sourceNo:2,sourceKind:"unresolved",reviewNote:"A"}]);
good("full technical replacement",()=>{},"revise");
good("archive reason and expected counters only",()=>{},"archive");
good("restore reason and expected counters only",()=>{},"restore");
good("counter range boundary (state check deferred)",(_,p)=>{p.expectedEventNo=2147483647;p.expectedRevisionNo=2147483647},"revise");
bad("unapproved actor",(b)=>b.actor=C,"register",false);
bad("unapproved session",(b)=>b.sessionId=C,"register",false);
bad("generated event fields",(b)=>b.eventNo=1,"register",false);
bad("workspace not UUID",(b)=>b.workspaceId="x","register",false);
bad("unknown operation",b=>b.kind="delete","register",false);
bad("missing request",b=>delete b.requestId,"register",false);
bad("payload array",b=>b.payload=[]);
bad("unknown payload field",(_,p)=>p.price=1);
bad("negative counter",(_,p)=>p.expectedEventNo=-1);
bad("counter above maximum",(_,p)=>p.expectedRevisionNo=2147483648);
bad("fractional counter",(_,p)=>p.expectedRevisionNo=0.5);
bad("string counter",(_,p)=>p.expectedRevisionNo="0");
bad("empty reason",(_,p)=>p.reason=" \n ");
bad("overlong reason",(_,p)=>p.reason="x".repeat(501));
bad("invalid component number",(_,p)=>p.componentNumber="../x");
bad("missing component number",(_,p)=>delete p.componentNumber);
bad("revise cannot change number",(_,p)=>p.componentNumber="X","revise");
bad("archive cannot change specification",(_,p)=>p.specification={},"archive");
bad("restore cannot change specification",(_,p)=>p.specification={},"restore");
bad("missing specification",(_,p)=>delete p.specification);
bad("unknown technical field",(_,p,s)=>s.unitCost="10");
bad("unknown component kind",(_,p,s)=>s.componentKind="Part");
bad("null title",(_,p,s)=>s.title=null);
bad("multiline title denied",(_,p,s)=>s.title="x\ny");
bad("title limit",(_,p,s)=>s.title="🪵".repeat(201));
bad("invalid NUL",(_,p,s)=>s.title="x\u0000y","register",false);
bad("invalid surrogate",(_,p,s)=>s.title="\ud800","register",false);
bad("missing arrays",(_,p,s)=>delete s.sources);
bad("null array",(_,p,s)=>s.materials=null);
bad("missing dimension unit",(_,p,s)=>s.length="1");
bad("unit without dimensions",(_,p,s)=>s.dimensionUnit="mm");
bad("noncanonical unit",(_,p,s)=>Object.assign(s,{length:"1",dimensionUnit:"MM"}));
bad("float dimension",(_,p,s)=>Object.assign(s,{length:1.2,dimensionUnit:"mm"}));
bad("leading zero dimension",(_,p,s)=>Object.assign(s,{length:"01",dimensionUnit:"mm"}));
bad("exponent dimension",(_,p,s)=>Object.assign(s,{length:"1e2",dimensionUnit:"mm"}));
bad("zero dimension",(_,p,s)=>Object.assign(s,{length:"0.000000",dimensionUnit:"mm"}));
bad("dimension over limit",(_,p,s)=>Object.assign(s,{length:"1000000.000001",dimensionUnit:"mm"}));
bad("dimension scale over limit",(_,p,s)=>Object.assign(s,{length:"1.0000001",dimensionUnit:"mm"}));
bad("tolerance must be below smallest dimension",(_,p,s)=>Object.assign(s,{length:"1",width:"0.1",dimensionUnit:"mm",dimensionalTolerance:"0.1"}));
bad("tolerance without dimensions",(_,p,s)=>s.dimensionalTolerance="0");
bad("invalid parent",(_,p,s)=>s.parentComponentId="bad");
bad("drawing duplicates case insensitive",(_,p,s)=>s.drawings=[{drawingEventId:E,referenceMode:"current"},{drawingEventId:E.toUpperCase(),referenceMode:"historical"}]);
bad("wrong drawing mode",(_,p,s)=>s.drawings=[{drawingEventId:E,referenceMode:"selected"}]);
bad("extra drawing key",(_,p,s)=>s.drawings=[{drawingEventId:E,referenceMode:"current",metadata:{}}]);
bad("drawing count limit",(_,p,s)=>s.drawings=Array.from({length:33},()=>({drawingEventId:E,referenceMode:"current"})));
bad("material count limit",(_,p,s)=>s.materials=Array.from({length:65},()=>material));
bad("material slot range",(_,p,s)=>s.materials=[{...material,slotNo:65}]);
bad("duplicate material slot",(_,p,s)=>s.materials=[material,{...material,materialRole:"face"}]);
bad("material prices forbidden",(_,p,s)=>s.materials=[{...material,cost:1}]);
bad("catalog revision required",(_,p,s)=>s.materials=[{...material,catalogRevision:null}]);
bad("unit required",(_,p,s)=>s.materials=[{...material,inventoryUnitId:null}]);
bad("profile version required",(_,p,s)=>s.materials=[{...material,profileVersion:null}]);
bad("profile requires inventory",(_,p,s)=>s.materials=[{...material,resolutionKind:"catalog_only",inventoryItemId:null,inventoryUnitId:null}]);
bad("resolution tuple mismatch",(_,p,s)=>s.materials=[{...material,resolutionKind:"inventory_only"}]);
bad("unresolved cannot be historical",(_,p,s)=>s.materials=[{slotNo:1,materialRole:"body",requirementText:"TBD",resolutionKind:"unresolved",referenceMode:"historical"}]);
bad("source count limit",(_,p,s)=>s.sources=Array.from({length:33},()=>part));
bad("duplicate source slot",(_,p,s)=>s.sources=[part,{...part,partId:"P-2"}]);
bad("duplicate source identity",(_,p,s)=>s.sources=[part,{...part,sourceNo:2,estimateId:E.toUpperCase(),reviewNote:"Different"}]);
bad("accepted revision overflow",(_,p,s)=>s.sources=[{...part,acceptedRevision:"9223372036854775808"}]);
bad("accepted revision must be string",(_,p,s)=>s.sources=[{...part,acceptedRevision:1}]);
bad("accepted revision leading zero",(_,p,s)=>s.sources=[{...part,acceptedRevision:"01"}]);
bad("source missing part",(_,p,s)=>s.sources=[{...part,partId:null}]);
bad("source invalid grouped line",(_,p,s)=>s.sources=[{...part,sourceKind:"award_material_line",lineKey:"1.01"}]);
bad("source operational sequence required",(_,p,s)=>s.sources=[{...part,sourceKind:"award_material_revision"}]);
bad("unresolved cannot identify award",(_,p,s)=>s.sources=[{...part,sourceKind:"unresolved"}]);
bad("Maker identity must match source",(_,p,s)=>s.sources=[{...part,sourceKind:"maker_key",makerComponentKey:"job"}]);
bad("legacy Maker key exact",(_,p,s)=>s.sources=[{sourceNo:1,sourceKind:"maker_key",makerComponentKey:"Job",reviewNote:"Check"}]);
bad("commercial source field forbidden",(_,p,s)=>s.sources=[{...part,total:10}]);
bad("compact payload byte ceiling",(_,p,s)=>s.materials=Array.from({length:64},(_,i)=>({slotNo:i+1,materialRole:"core",requirementText:"🪵".repeat(500),resolutionKind:"unresolved",referenceMode:"selected"})),"register",true,413);

// Compact JSON can fit locally while the SQL normalized JSONB (including null
// optional fields and JSONB formatting) exceeds the independent database limit.
good("database normalized-size boundary",(_,p,s)=>{
 s.technicalNotes="n".repeat(1600);
 s.description="d".repeat(2000);
 s.materials=Array.from({length:64},(_,i)=>({slotNo:i+1,materialRole:"core",requirementText:"m".repeat(500),resolutionKind:"unresolved",referenceMode:"selected"}));
 s.sources=Array.from({length:32},(_,i)=>({sourceNo:i+1,sourceKind:"unresolved",reviewNote:"s".repeat(500)}));
});
const expanded=cases.at(-1);
expanded.dbGood=false;
assert.ok(Buffer.byteLength(JSON.stringify(expanded.c.payload),"utf8")<65536);

async function offline(){
 for(const entry of cases){
  const original=JSON.stringify(entry.c);
  if(entry.good){
   const result=api.readComponentCommand(entry.c);
   assert.equal(result.workspaceId,W.toLowerCase(),entry.name);
   assert.equal(result.kind,entry.c.kind,entry.name);
   assert.deepEqual(result.payload,entry.c.payload,entry.name);
   assert.notEqual(result.payload,entry.c.payload,entry.name);
  }else{
   assert.throws(()=>api.readComponentCommand(entry.c),e=>e instanceof ComponentError&&e.status===entry.status,entry.name);
  }
  assert.equal(JSON.stringify(entry.c),original,entry.name);
 }
 // Additional non-JSON JavaScript input protection, outside SQL parity.
 for(const value of [null,[],undefined,3,Infinity,Object.create(mk())]){
  assert.throws(()=>api.readComponentCommand(value),{status:400});
 }
 const detached=mk();const parsed=api.readComponentCommand(detached);detached.payload.specification.title="Changed";
 assert.equal(parsed.payload.specification.title," Cabinet ");
 const evil=mk();Object.defineProperty(evil.payload,"reason",{get(){throw Error("Getter executed")},enumerable:true});
 assert.throws(()=>api.readComponentCommand(evil),{status:400});
 console.log("PASS:",cases.length,"command contract cases; detached payload and invalid JavaScript inputs");
}
const proofHash="5daab22b702cbc8d0643824b575a2c641ed7230e203fd8626bff92dd44cddfea";
async function parity(){
 const proofPath=path.join(require("node:os").homedir(),"Opossum-Audits","P3-C.2e.5-regression-closeout-2026-12-25T23-08-08-937Z.json");
 const bytes=fs.readFileSync(proofPath);assert.equal(sha(bytes),proofHash);
 const proof=JSON.parse(bytes),target="opossum_dev_component_080_concurrency",role="opossum_dev_user";
 assert.equal(proof.result,"PASS");assert.equal(proof.target,target);
 assert.equal(sha(fs.readFileSync("database/migrations/080_engineering_components.sql")),"a1c7fd62a7735138f97cea0f439dddd817a16c7b9b70af6fa4b1ce9a0b31991a");
 const url=new URL(require("dotenv").parse(fs.readFileSync(".env.local")).DATABASE_URL);
 assert.ok(["postgres:","postgresql:"].includes(url.protocol)&&["127.0.0.1","localhost"].includes(url.hostname)&&(!url.port||url.port==="5432")&&url.username===role);
 const c=new(require("pg").Client)({host:"127.0.0.1",port:5432,user:role,password:decodeURIComponent(url.password),database:target,connectionTimeoutMillis:6000,options:"-c default_transaction_read_only=on -c statement_timeout=15000"});
 const rows=async(q,a=[])=>(await c.query(q,a)).rows;
 let checked=0;
 await c.connect();
 try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const [identity]=await rows(`SELECT current_database() db,current_user usr,session_user login,host(inet_server_addr()) ip,inet_server_port() port,current_setting('transaction_read_only') ro,
   shobj_description(oid,'pg_database') marker FROM pg_database WHERE datname=current_database()`);
  assert.deepEqual(identity,{db:target,usr:role,login:role,ip:"127.0.0.1",port:5432,ro:"on",marker:"OPOSSUM P3-C.2e.3 dedicated disposable concurrency database for migration 080"});
  assert.deepEqual(await rows("SELECT version::text version,description FROM public.schema_migrations ORDER BY version"),proof.final_clone.history);
  const seqSql="SELECT schemaname,sequencename,sequenceowner,data_type::text,start_value,min_value,max_value,increment_by,cycle,cache_size,last_value FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename";
  const seq=await rows(seqSql);assert.deepEqual(seq,proof.final_clone.sequences);
  for(const entry of cases.filter(x=>x.parity)){
   await c.query("SAVEPOINT validation_case");
   let result,error;
   try{result=(await rows("SELECT public.engineering_component_normalize($1,$2::jsonb) AS normalized",[entry.c.kind,JSON.stringify(entry.c.payload)]))[0].normalized}
   catch(e){error=e}
   finally{await c.query("ROLLBACK TO SAVEPOINT validation_case");await c.query("RELEASE SAVEPOINT validation_case")}
   if(entry.dbGood??entry.good){
    assert.ifError(error);assert.ok(result,entry.name);
    if(entry.c.kind==="register")assert.equal(result.componentNumber,"QA-01");
    assert.equal(result.expectedEventNo,entry.c.payload.expectedEventNo);
    if(entry.name==="complete technical specification"){
     assert.equal(result.specification.title,"Cabinet");assert.equal(result.specification.width,"12.5");
     assert.deepEqual(result.specification.materials.map(x=>x.slotNo),[1,2,3,4]);
     assert.deepEqual(result.specification.drawings.map(x=>x.drawingEventId),[U,E]);
     assert.deepEqual(result.specification.sources.map(x=>x.sourceNo),[1,2,3,4,5]);
     assert.equal(result.specification.sources[1].acceptedRevision,"9223372036854775807");
    }
   }else{assert.equal(error?.code,"23514","Unexpected SQL normalization outcome: "+entry.name)}
   checked++;
  }
  assert.deepEqual(await rows(seqSql),seq);
 }finally{try{await c.query("ROLLBACK")}finally{await c.end()}}
 console.log("PASS:",checked,"PostgreSQL normalization cases in read-only transaction; migration history and sequences verified");
 const file=path.join(require("node:os").homedir(),"Opossum-Audits","P3-C.3d.1-command-validation-"+new Date().toISOString().replace(/[:.]/g,"-")+".json");
 fs.writeFileSync(file,JSON.stringify({result:"PASS",phase:"P3-C.3d.1",target,proofHash,contractSha256:sha(fs.readFileSync(root+"componentCommand.ts")),testSha256:sha(fs.readFileSync(__filename)),offlineCases:cases.length,sqlCases:checked,caseNames:cases.map(x=>({name:x.name,localValid:x.good,sql:x.parity,sqlValid:x.parity?(x.dbGood??x.good):null}))},null,2),{flag:"wx"});
 console.log("Report:",file);
}
async function main(){
 const args=process.argv.slice(2);
 assert.ok(args.length===0||args.length===1&&args[0]==="--db-parity");
 await offline();if(args.length)await parity();
}
main().catch(e=>{console.error("STOP:",e.code||e.name,String(e.message).split("\n")[0]);process.exitCode=1});
