"use strict";
// P2-B: test actual server modules against rollback-only migration-test fixtures.
// Offline mode needs no database. HTTP responses are invoked in-process;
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
    "@/lib/database": { withTransaction: work => work(client) },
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
    readiness: load(path.join(root,"src/lib/projects/readiness.ts")),
    route: load(path.join(root,"src/app/api/projects/readiness/route.ts")),
  };
}

function offline() {
  const {readiness: r, route} = loadModules({});
  const base = {
    projectId:"project",reference:"PRJ-TEST",status:"active",stage:"design",
    closed:false,released:false,reviewed:false,awards:1,drafts:0,awaiting:0,
    blockedTasks:0,pendingHandoffs:0,
    tasks:r.storedChecklistOrder.map((step,i)=>({
      id:String(step),step,status:i<7?"completed":"not_started",dueDate:null,assigned:false
    }))
  };
  const model = row => r.projectReadiness(row);
  assert.equal(model(base).nextAction.task.storedStep,9);
  assert.equal(model(base).nextAction.task.displayStep,8);
  assert.equal(model(base).nextAction.target,"materials");
  const done = (row, step) => ({...row,tasks:row.tasks.map(t=>t.step===step?{...t,status:"completed"}:t)});
  const matchDone = {...done(base,9),stage:"execution"};
  assert.equal(model(matchDone).nextAction.task.storedStep,8);
  assert.equal(model(matchDone).nextAction.task.displayStep,9);
  const purchaseDone = done(matchDone,8);
  assert.equal(model({...purchaseDone,drafts:1,awaiting:1}).nextAction.label,"Review draft purchase orders");
  assert.equal(model({...purchaseDone,awaiting:1}).state,"awaiting_receipt");
  assert.equal(model(purchaseDone).nextAction.label,"Confirm materials ready for Review");
  assert.equal(model({...base,stage:"execution"}).state,"review_workflow");
  assert.equal(model(done(base,8)).state,"review_workflow");
  assert.equal(model({...base,tasks:base.tasks.slice(1)}).state,"review_workflow");
  assert.equal(model({...base,tasks:[...base.tasks.slice(1),base.tasks[1]]}).state,"review_workflow");
  assert.equal(model({...base,tasks:[]}).state,"legacy");
  assert.equal(model({...base,status:"on_hold"}).state,"on_hold");
  assert.equal(model({...base,status:"completed",tasks:[]}).state,"historical");
  assert.equal(model({...base,status:"cancelled"}).state,"historical");
  assert.equal(model({...base,stage:"completed"}).state,"completed_workflow");
  assert.equal(model({...base,closed:true,status:"completed",tasks:[]}).state,"production_closed");
  assert.equal(model({...base,released:true}).state,"review_workflow");
  assert.equal(model({...base,tasks:base.tasks.map(t=>t.step===9?{...t,status:"cancelled"}:t)}).state,"review_workflow");
  const blocked = model({...base,tasks:base.tasks.map(t=>t.step===9?{...t,status:"blocked",dueDate:"2027-01-15",assigned:true}:t)});
  assert.equal(blocked.state,"blocked_task");
  assert.equal(blocked.nextAction.task.assigned,true);
  assert.equal(blocked.nextAction.task.dueDate,"2027-01-15");
  const review = {...done(purchaseDone,10),stage:"review",reviewed:true};
  assert.equal(model(review).nextAction.task.storedStep,11);
  assert.equal(model({...review,reviewed:false}).state,"review_workflow");
  assert.equal(model({...review,drafts:1}).state,"review_workflow");
  assert.equal(model({...review,awaiting:1}).state,"review_workflow");
  const released = {...done(review,11),released:true};
  assert.equal(model(released).state,"released");
  assert.equal(model({...released,pendingHandoffs:2}).state,"changes_pending");
  assert.equal(model({...released,pendingHandoffs:null}).state,"released");
  assert.equal(model({...released,pendingHandoffs:null}).evidence.pendingChangeHandoffs,null);
  assert.equal(model({...released,released:false}).state,"review_workflow");
  const safe = JSON.stringify(model({...base,price:123456789,notes:"private value"}));
  assert.ok(!safe.includes("123456789")&&!safe.includes("private value"));
  for (const method of ["POST","PUT","PATCH","DELETE"]) assert.equal(route[method],undefined);
  console.log("PASS: P2-B offline classification, stable step IDs, advisory-only response, terminal/legacy/exception handling");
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
  // Approved change fixture, not a production change operation.
  await client.query(`INSERT INTO public.customer_change_events(workspace_id,project_id,num,seq,state,scope,materials,labor,hours,other_cost,markup,price,note,actor)
    VALUES($1,$2,1,1,'approved','PRIVATE SCOPE',5,10,1,0,0,15,'PRIVATE NOTE',$3)`,[f.workspace_a,a,f.owner_id]);
  return {f,tokenMap,a,b,mismatch,archived};
}

async function verifyDatabase(client) {
  const {f,tokenMap,a,b,mismatch,archived} = await setup(client);
  const cookies = {};
  const {route} = loadModules(client,cookies);
  const w = f.workspace_a, other = f.workspace_b;
  function login(session,workspace) {
    cookies.opossum_session=tokenMap[session];
    cookies.opossum_active_workspace=f[session]+"."+workspace;
  }
  async function get(workspace,project,status,extra="") {
    const query = new URLSearchParams({workspaceId:workspace,projectId:project});
    const response = await route.GET(new NextRequest("http://localhost:3000/api/projects/readiness?"+query+extra));
    const body = await response.json();
    assert.equal(response.status,status,JSON.stringify(body));
    assert.equal(response.headers.get("cache-control"),"private, no-store");
    const text=JSON.stringify(body);
    assert.ok(!text.includes("123456789")&&!text.includes("PRIVATE SCOPE")&&!text.includes("PRIVATE NOTE"));
    if(status!==200)assert.ok(!Object.hasOwn(body,"readiness"));
    return body;
  }
  const count = async () => (await client.query(`
    SELECT (SELECT count(*)::int FROM public.projects WHERE workspace_id=ANY($1::uuid[])) projects,
    (SELECT count(*)::int FROM public.tasks WHERE workspace_id=ANY($1::uuid[])) tasks,
    (SELECT count(*)::int FROM public.customer_change_events WHERE workspace_id=ANY($1::uuid[])) changes,
    (SELECT count(*)::int FROM public.inventory_stock_movements WHERE workspace_id=ANY($1::uuid[])) movements,
    (SELECT count(*)::int FROM public.inventory_stock_balances WHERE workspace_id=ANY($1::uuid[])) balances,
    (SELECT count(*)::int FROM public.opossum_audit_log WHERE workspace_id=ANY($1::uuid[])) events`,[[w,other]])).rows[0];
  const before=await count();
  await get(w,a,401);
  login("owner_session",w);
  await get("bad",a,400);
  await get(w,a,400,"&projectId="+a);
  await get(other,b,403); // owner is a member there, but it is not selected
  await get(w,b,404); // another workspace's ID in the selected workspace
  await get(w,archived,404);
  await get(w,crypto.randomUUID(),404);
  const response=await get(w,a,200);
  assert.equal(response.workspaceId,w);
  const model=response.readiness;
  assert.equal(model.projectId,a);
  assert.equal(model.state,"planning");
  assert.deepEqual(model.evidence.checklist,{completed:0,total:11});
  assert.equal(model.evidence.pendingChangeHandoffs,2);
  assert.deepEqual(await get(w,a,200),response);
  assert.equal((await get(w,mismatch,200)).readiness.state,"review_workflow");
  login("owner_session",other);
  const isolated=(await get(other,b,200)).readiness;
  assert.equal(isolated.reference,model.reference);
  assert.equal(isolated.state,"historical");
  assert.equal(isolated.evidence.pendingChangeHandoffs,0);
  for(const session of ["admin_session","manager_session","member_session","viewer_session"]){
    login(session,w);
    const r=(await get(w,a,200)).readiness;
    assert.equal(r.state,"planning");
    assert.equal(r.evidence.pendingChangeHandoffs,["admin_session","manager_session"].includes(session)?2:null);
    if(session==="viewer_session"){
      login(session,other);
      await get(other,b,403); // selected but no membership
    }
  }
  for(const session of ["expired_session","revoked_session"]){
    login(session,w);await get(w,a,401);
  }
  login("owner_session",w);
  cookies.opossum_session="invalid";
  await get(w,a,401);
  assert.deepEqual(await count(),before);
  console.log("PASS: P2-B database projection, all 5 reader roles, restricted change count, selected-workspace isolation, stale/missing/expired/revoked sessions, archived/unknown projects, stable repeat reads");
  return f;
}
async function run() {
  const flags=process.argv.slice(2);
  assert.ok(flags.length===1&&["--offline","--migration-test"].includes(flags[0]),"Use --offline or --migration-test");
  offline();
  if(flags[0]==="--offline")return;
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
    assert.ok(expected.some(m=>m.version==="078"));
    const history=async()=>(await client.query("SELECT version,description FROM public.schema_migrations ORDER BY version")).rows;
    assert.deepEqual(await history(),expected,"Expected exact installed migration history");
    const workspaceCount=async()=>(await client.query("SELECT count(*)::text n FROM public.workspaces")).rows[0].n;
    const before=await workspaceCount();
    await client.query("BEGIN");
    let f;
    try {
      await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'; SET LOCAL idle_in_transaction_session_timeout='120s'");
      f=await verifyDatabase(client);
    } finally { await client.query("ROLLBACK"); }
    assert.equal(await workspaceCount(),before);
    assert.equal((await client.query("SELECT count(*)::int n FROM public.workspaces WHERE id=ANY($1::uuid[])",[[f.workspace_a,f.workspace_b,f.workspace_c]])).rows[0].n,0);
    assert.deepEqual(await history(),expected);
    console.log("PASS: P2-B rollback verified; migration history unchanged and no fixture workspaces remain.");
  } finally {await client.end();}
}
module.exports={offline,verifyDatabase};
if(require.main===module)run().catch(e=>{console.error("STOP:",e.message);process.exitCode=1});
