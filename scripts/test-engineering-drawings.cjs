"use strict";
// P3-B.3: test actual server modules against rollback-only migration-test fixtures.
// HTTP responses are invoked in-process;
// only framework cookie storage and the transaction boundary are adapted.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { NextRequest } = require("next/server");
const root = path.resolve(__dirname, "..");
const hash = token => crypto.createHash("sha256").update(token).digest("hex");

function loadModules(client, cookieValues = {}) {
  const loaded = new Map();
  const stubs = {
    "server-only": {},
    "next/headers": { cookies: async () => ({
      get: name => cookieValues[name] ? { value: cookieValues[name] } : undefined
    }) },
    "next/server": require("next/server"),
    "node:crypto": crypto,
    "@/lib/db": { db: client },
    "@/lib/database": { withTransaction: async work => {
      await client.query("SAVEPOINT api_transaction");
      try { const result=await work(client); await client.query("RELEASE api_transaction");return result; }
      catch(e){await client.query("ROLLBACK TO api_transaction");await client.query("RELEASE api_transaction");throw e;}
    } },
  };
  function load(file) {
    file = path.normalize(file);
    if (loaded.has(file)) return loaded.get(file);
    const exports = {};
    loaded.set(file, exports);
    const source = fs.readFileSync(file, "utf8");
    const js = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText;
    new Function("require", "exports", js)(name => {
      if (Object.hasOwn(stubs, name)) return stubs[name];
      if (name.startsWith("@/")) return load(path.join(root, "src", name.slice(2) + ".ts"));
      if (name.startsWith(".")) return load(path.resolve(path.dirname(file), name + ".ts"));
      throw Error("Unexpected import: " + name);
    }, exports);
    return exports;
  }
  return {
    drawing: load(path.join(root,"src/lib/engineering/drawingRegister.ts")),
    route: load(path.join(root,"src/app/api/engineering/drawings/route.ts")),
  };
}

async function setup(client) {
  await client.query(fs.readFileSync(path.join(root,"tests/fixtures/award-material-registration.sql"),"utf8"));
  const f = (await client.query("SELECT * FROM registration_qa")).rows[0];
  const tokenMap = {};
  for (const field of ["owner_session","admin_session","manager_session","member_session","viewer_session","expired_session","revoked_session"]) {
    const token = crypto.randomBytes(32).toString("hex");
    tokenMap[field] = token;
    await client.query("UPDATE public.user_sessions SET token_hash=$2 WHERE id=$1",[f[field],hash(token)]);
  }
  async function project(w,ref,status,stage) {
    const id = (await client.query(`
      INSERT INTO public.opossum_records(workspace_id,module_key,record_type,created_by)
      VALUES($1,'projects','project',$2) RETURNING id`,[w,f.owner_id])).rows[0].id;
    await client.query(`INSERT INTO public.projects(record_id,workspace_id,reference_number,name,owner_user_id,status,priority,workflow_stage,project_value)
      VALUES($1,$2,$3,'Readiness QA',$4,$5,'normal',$6,123456789)`,[id,w,ref,f.owner_id,status,stage]);
    return id;
  }
  const a = await project(f.workspace_a,"PRJ-P2-01","planning","planning");
  const b = await project(f.workspace_b,"PRJ-P2-01","completed","completed");
  const mismatch = await project(f.workspace_a,"PRJ-P2-02","planning","design");
  const archived = await project(f.workspace_a,"PRJ-P2-03","active","planning");
  await client.query("UPDATE public.opossum_records SET lifecycle_status='archived',archived_at=now() WHERE workspace_id=$1 AND id=$2",[f.workspace_a,archived]);
  const other=await project(f.workspace_b,"PRJ-P3-02","active","design");
  const second=await project(f.workspace_a,"PRJ-P3-03","active","design");
  // Approved change fixture, not a production change operation.
  await client.query(`INSERT INTO public.customer_change_events(workspace_id,project_id,num,seq,state,scope,materials,labor,hours,other_cost,markup,price,note,actor)
    VALUES($1,$2,1,1,'approved','PRIVATE SCOPE',5,10,1,0,0,15,'PRIVATE NOTE',$3)`,[f.workspace_a,a,f.owner_id]);
  return {f,tokenMap,a,b,mismatch,archived,other,second};
}

const protectedTables=["projects","tasks","project_milestones","estimate_revisions","estimate_awards",
 "estimate_records","award_material_revisions","material_identity_links","project_material_matches",
 "inventory_items","inventory_stock_balances","inventory_stock_movements","project_material_reservations",
 "project_material_issues","project_material_returns","purchase_orders","purchase_order_lines",
 "purchase_order_receipts","maker_component_work","customer_change_events","customer_change_receipts",
 "knowledge_production_closeouts"];
async function fingerprints(client,all=true){
 const result={};
 for(const table of [...protectedTables,...(all?["engineering_drawing_events","opossum_audit_log","workspaces","users","workspace_members","user_sessions"]:[])]){
  const {rows}=await client.query("SELECT md5(to_jsonb(x)::text) digest FROM public."+table+" x ORDER BY digest");
  result[table]=hash(JSON.stringify(rows));
 }
 return result;
}
async function verifyDatabase(client){
 const {f,tokenMap,mismatch:p,a,b,archived,other,second}=await setup(client);
 const w=f.workspace_a;
 const cookies={};
 const {route}=loadModules(client,cookies);
 const oldOrigin=process.env.APP_URL,origin="https://drawing-qa.example.invalid";
 process.env.APP_URL=origin;
 const uid=crypto.randomUUID;
 const meta={title:"Reception elevation",discipline:"Millwork",application:"CAD",units:"mm",fileRef:"qa/drawing",fileVersion:"1",sha256:"a".repeat(64)};
 const command={workspaceId:w,projectId:p,drawingId:uid(),requestId:uid(),operation:"register",
  drawingNumber:" a-101 ",expectedEventNo:0,expectedRevisionNo:0,metadata:meta,reason:"Initial technical record"};
 const login=(role,workspace=w)=>{cookies.opossum_session=tokenMap[role+"_session"];cookies.opossum_active_workspace=f[role+"_session"]+"."+workspace};
 function anonymous(){delete cookies.opossum_session;delete cookies.opossum_active_workspace}
 const endpoint="http://localhost:3000/api/engineering/drawings";
 async function response(res,status){
  const data=await res.json();assert.equal(res.status,status,JSON.stringify(data));
  assert.equal(res.headers.get("cache-control"),"private, no-store");
  assert.doesNotMatch(JSON.stringify(data),/session_check|sessionId|token_hash|PRIVATE SCOPE|PRIVATE NOTE|123456789/);
  if(status>=400)assert.deepEqual(Object.keys(data),["error"]);
  return data;
 }
 async function get(status,params={}){
  const query=new URLSearchParams({workspaceId:w,projectId:p,...params});
  return response(await route.GET(new NextRequest(endpoint+"?"+query)),status);
 }
 async function post(body,status,headers={},raw=false){
  return response(await route.POST(new NextRequest(endpoint,{method:"POST",headers:{
   origin,"content-type":"application/json",...headers},body:raw?body:JSON.stringify(body)})),status);
 }
 try{
  const before=await fingerprints(client,false);
  anonymous();await get(401);await post(command,401);
  login("owner");await post(command,403,{origin:"https://unauthorized.example.invalid"});
  await post(command,415,{"content-type":"text/plain"});
  await post("{",400,{},true);
  await post("x".repeat(17000),413,{},true);
  await post({...command,actor:f.admin_id},400);
  await post({...command,operation:"release"},400);
  await post({...command,expectedEventNo:1},400);
  await post({...command,metadata:{...meta,sha256:"bad"}},400);
  await post({...command,metadata:{...meta,units:""}},400);
  await post({...command,metadata:{...meta,price:"123"}},400);
  await post({...command,metadata:{...meta,fileRef:"abc\nxyz"}},400);
  await get(400,{after:"bad cursor"});
  await get(400,{before:"1"});
  await get(400,{drawingId:command.drawingId,after:"A"});
  await response(await route.GET(new NextRequest(endpoint+"?workspaceId="+w+"&workspaceId="+w+"&projectId="+p)),400);
  await get(404,{projectId:archived});
  await get(404,{projectId:other});
  await get(403,{workspaceId:f.workspace_b,projectId:other});
  await post({...command,workspaceId:f.workspace_b,projectId:other},403);
  await post({...command,projectId:other},404);
  await post({...command,projectId:a},409);
  login("owner",f.workspace_b);
  assert.deepEqual((await get(200,{workspaceId:f.workspace_b,projectId:other})).drawings,[]);
  assert.equal((await get(200,{workspaceId:f.workspace_b,projectId:b})).canWrite,false);
  for(const role of ["manager","member","viewer"]){
   login(role);const data=await get(200);assert.equal(data.canWrite,false);assert.deepEqual(data.drawings,[]);
   await post(command,403);
  }
  login("viewer",f.workspace_b);await get(403,{workspaceId:f.workspace_b,projectId:other});
  for(const role of ["expired","revoked"]){login(role);await get(401);await post(command,401)}
  login("owner");
  assert.equal((await get(200)).canWrite,true);
  const initial=await post(command,201);
  assert.equal(initial.event.drawingNumber,"A-101");
  assert.equal(initial.event.actorId,f.owner_id);
  assert.equal(initial.event.eventNo,1);assert.equal(initial.event.revisionNo,1);
  assert.equal(initial.replayed,false);
  const replay=await post(command,200);assert.equal(replay.replayed,true);assert.deepEqual(replay.event,initial.event);
  await post({...command,metadata:{...meta,title:"Changed"}},409);
  await post({...command,drawingId:uid(),requestId:uid(),drawingNumber:"A-101"},409);
  for(const role of ["owner","admin","manager","member","viewer"]){
   login(role);const data=await get(200);assert.equal(data.drawings.length,1);
   assert.equal(data.canWrite,["owner","admin"].includes(role));
   assert.equal(data.drawings[0].revisionId,initial.event.eventId);
   assert.deepEqual(data.drawings[0].metadata,meta);
   const detail=await get(200,{drawingId:command.drawingId});
   assert.deepEqual(detail.events,[initial.event]);
  }
  login("owner");await get(404,{drawingId:uid()});
  await post({...command,projectId:second},409);
  login("admin");await post(command,409); // Actor is part of the replay identity.
  const rev={...command,requestId:uid(),operation:"revise",expectedEventNo:1,expectedRevisionNo:1,
    metadata:{...meta,fileVersion:"2",sha256:"b".repeat(64)}};
  const revised=await post(rev,201);
  assert.equal(revised.event.actorId,f.admin_id);
  assert.equal(revised.event.revisionNo,2);
  await post({...rev,requestId:uid()},409);
  await post({...rev,requestId:uid(),expectedEventNo:2,expectedRevisionNo:2,drawingNumber:"A-102"},409);
  login("owner");assert.deepEqual((await post(command,200)).event,initial.event);
  const archive={...command,operation:"archive",requestId:uid(),expectedEventNo:2,expectedRevisionNo:2,metadata:null};
  await post({...archive,metadata:meta},400);
  const archivedEvent=await post(archive,201);
  assert.equal(archivedEvent.event.revisionNo,2);
  assert.equal((await get(200)).drawings[0].archived,true);
  await post({...rev,requestId:uid(),expectedEventNo:3,expectedRevisionNo:2},409);
  const restore={...archive,operation:"restore",requestId:uid(),expectedEventNo:3};
  const restored=await post(restore,201);
  assert.equal(restored.event.revisionNo,2);
  const detail=await get(200,{drawingId:command.drawingId});
  assert.equal(detail.drawing.archived,false);assert.equal(detail.drawing.revisionId,revised.event.eventId);
  assert.deepEqual(detail.events.map(e=>e.eventNo),[4,3,2,1]);
  assert.deepEqual(detail.events[3],initial.event);
  assert.deepEqual((await get(200,{drawingId:command.drawingId,before:"3"})).events.map(x=>x.eventNo),[2,1]);
  // Exercise list and history pagination beyond the 50-entry limit.
  for(let i=0;i<50;i++)await post({...command,requestId:uid(),drawingId:uid(),drawingNumber:"B-"+String(i).padStart(2,"0")},201);
  const first=await get(200);assert.equal(first.drawings.length,50);assert.ok(first.nextCursor);
  const last=await get(200,{after:first.nextCursor});assert.equal(last.drawings.length,1);assert.equal(last.nextCursor,null);
  assert.equal(new Set([...first.drawings,...last.drawings].map(x=>x.drawingId)).size,51);
  for(let i=4;i<52;i++)await post({...rev,requestId:uid(),expectedEventNo:i,expectedRevisionNo:i-2},201);
  const h=await get(200,{drawingId:command.drawingId});
  assert.equal(h.events.length,50);assert.equal(h.nextCursor,"3");
  const tail=await get(200,{drawingId:command.drawingId,before:h.nextCursor});
  assert.deepEqual(tail.events.map(e=>e.eventNo),[2,1]);assert.equal(tail.nextCursor,null);
  assert.deepEqual(tail.events[1],initial.event);
  const after=await fingerprints(client,false);assert.deepEqual(after,before,"Business data modified by drawing metadata operations");
  const audit=(await client.query("SELECT new_data FROM public.opossum_audit_log WHERE workspace_id=$1 AND record_id=$2 AND action='project.engineering_drawing'",[w,p])).rows;
  assert.equal(audit.length,102); // 52 history entries for A-101 plus 50 other drawings.
  assert.equal(new Set(audit.map(x=>x.new_data.eventId)).size,102);
  assert.equal(audit.filter(x=>x.new_data.requestId===command.requestId).length,1);
  assert.ok(audit.every(x=>Object.keys(x.new_data).sort().join(",")==="drawingId,eventId,eventNo,operation,requestId,revisionNo"));
  await client.query("UPDATE public.projects SET status='on_hold' WHERE workspace_id=$1 AND record_id=$2",[w,p]);
  assert.equal((await get(200)).canWrite,false);
  await post({...rev,requestId:uid(),expectedEventNo:52,expectedRevisionNo:50},409);
  await post(command,409); // Replay after lock is denied by the 079 contract.
  assert.equal((await get(200,{drawingId:command.drawingId})).drawing.eventNo,52);
  assert.equal(route.DELETE,undefined);assert.equal(route.PATCH,undefined);
  console.log("PASS: actual drawing GET/POST handlers, registration, original-event replay, immutable revision history, archive/restore, list/history pagination, origin/body validation, role and workspace boundaries, hold protection, one audit row per event; no commercial/stock/project changes from drawing operations.");
  return f;
 }finally{
  if(oldOrigin===undefined)delete process.env.APP_URL;else process.env.APP_URL=oldOrigin;
 }
}

async function run() {
  const flags=process.argv.slice(2);
  assert.ok(flags.length===1&&["--migration-test"].includes(flags[0]),"Use --migration-test");


  if(!process.env.DATABASE_URL)throw Error("DATABASE_URL missing. Use --env-file=.env.local.");
  const url=new URL(process.env.DATABASE_URL);
  assert.ok(["postgres:","postgresql:"].includes(url.protocol)&&["localhost","127.0.0.1"].includes(url.hostname)&&
    url.port==="5432"&&["/opossum_dev","/opossum_dev_migration_test"].includes(url.pathname)&&!url.search&&!url.hash,
    "Expected a local development PostgreSQL URL only.");
  const {Client}=require("pg");
  const client=new Client({host:"127.0.0.1",port:5432,database:"opossum_dev_migration_test",
    user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),connectionTimeoutMillis:5000});
  await client.connect();
  try {
    const target=(await client.query("SELECT current_database() db,host(inet_server_addr()) ip,inet_server_port() port")).rows[0];
    assert.deepEqual(target,{db:"opossum_dev_migration_test",ip:"127.0.0.1",port:5432});
    const expected=fs.readdirSync(path.join(root,"database/migrations")).filter(f=>/^\d+_.+\.sql$/.test(f)).sort().map(f=>({version:f.split("_")[0],description:f}));
    assert.equal(expected.length,77);assert.equal(expected.at(-1)?.version,"079");
    const history=async()=>(await client.query("SELECT version,description FROM public.schema_migrations ORDER BY version")).rows;
    assert.deepEqual(await history(),expected,"Expected exact installed migration history");
    const workspaceCount=async()=>(await client.query("SELECT count(*)::text n FROM public.workspaces")).rows[0].n;
    const before=await workspaceCount();
    const fingerprintBefore=await fingerprints(client);

    await client.query("BEGIN");
    let f;
    try {
      await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'; SET LOCAL idle_in_transaction_session_timeout='120s'");
      f=await verifyDatabase(client);
    } finally { await client.query("ROLLBACK"); }
    assert.equal(await workspaceCount(),before);
    assert.equal((await client.query("SELECT count(*)::int n FROM public.workspaces WHERE id=ANY($1::uuid[])",[[f.workspace_a,f.workspace_b,f.workspace_c]])).rows[0].n,0);
    assert.deepEqual(await history(),expected);
    assert.deepEqual(await fingerprints(client),fingerprintBefore);
    console.log("PASS: P3-B.3 rollback verified; migration history unchanged and no fixture workspaces remain.");
  } finally {await client.end();}
}
module.exports={verifyDatabase,fingerprints};
if(require.main===module)run().catch(e=>{console.error("STOP:",e.message);process.exitCode=1});
