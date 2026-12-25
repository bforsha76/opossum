"use strict";
// P2-D: test actual server modules against rollback-only migration-test fixtures.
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
    readiness: load(path.join(root,"src/lib/projects/timeline.ts")),
    route: load(path.join(root,"src/app/api/projects/timeline/route.ts")),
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
  // Approved change fixture, not a production change operation.
  await client.query(`INSERT INTO public.customer_change_events(workspace_id,project_id,num,seq,state,scope,materials,labor,hours,other_cost,markup,price,note,actor)
    VALUES($1,$2,1,1,'approved','PRIVATE SCOPE',5,10,1,0,0,15,'PRIVATE NOTE',$3)`,[f.workspace_a,a,f.owner_id]);
  return {f,tokenMap,a,b,mismatch,archived};
}

async function verifyDatabase(client){
 const {f,a,b,archived,tokenMap:tokenMapLocal}=await setup(client);
 const w=f.workspace_a;
 await client.query(`INSERT INTO public.opossum_audit_log(workspace_id,record_id,actor_user_id,module_key,action,new_data)
 SELECT $1,$2,$3,'projects','project.checklist_completed','{"step":1,"note":"PRIVATE NOTE"}'::jsonb FROM generate_series(1,35)`,[w,a,f.owner_id]);
 const cookies={};
 const {route}=loadModules(client,cookies);
 async function get(role,project,status,before){
   cookies.opossum_session=tokenMapLocal[role+"_session"];
   cookies.opossum_active_workspace=f[role+"_session"]+"."+w;
   const params=new URLSearchParams({workspaceId:w,projectId:project});
   if(before)params.set("before",before);
   const res=await route.GET(new NextRequest("http://localhost/api/projects/timeline?"+params));
   assert.equal(res.status,status);
   const data=await res.json();
   assert.doesNotMatch(JSON.stringify(data),/PRIVATE|123456789/);
   return data.timeline;
 }
 for(const role of ["owner","admin","manager","member","viewer"]){
   const first=await get(role,a,200);
   assert.equal(first.events.length,30);
   const second=await get(role,a,200,first.next);
   assert.equal(second.next,null);
   const events=[...first.events,...second.events];
   assert.equal(new Set(events.map(e=>e.id)).size,events.length);
   assert.equal(events.filter(e=>e.area==="Changes").length,["owner","admin"].includes(role)?1:0);
   assert.equal(events.filter(e=>e.area==="Projects").length,36);
   assert.deepEqual(await get(role,a,200),first);
 }
 await get("viewer",b,404);await get("owner",archived,404);
 await get("expired",a,401);await get("revoked",a,401);
 await get("owner",a,400,"invalid cursor");
 console.log("PASS: timeline pagination, stable ties, role filtering, payload exclusion, foreign and archived project denial, expired and revoked sessions");
 return f;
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
    console.log("PASS: P2-D rollback verified; migration history unchanged and no fixture workspaces remain.");
  } finally {await client.end();}
}
module.exports={verifyDatabase};
if(require.main===module)run().catch(e=>{console.error("STOP:",e.message);process.exitCode=1});
