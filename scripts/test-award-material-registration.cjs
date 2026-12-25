"use strict";
// Rollback-only integration test. No installation or development database writes.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const ts=require("typescript");
const {NextRequest}=require("next/server");
const crypto=require("node:crypto");
const root=path.resolve(__dirname,"..");
const migration=fs.readFileSync(path.join(root,"database/migrations/078_award_material_registration.sql"),"utf8");
const fixture=fs.readFileSync(path.join(root,"tests/fixtures/award-material-registration.sql"),"utf8");

function loadRoutes(client,session,transaction){
 const modules=new Map();
 const txError=class extends Error {constructor(status,message){super(message);this.status=status;}};
 const deps={
   "server-only":{},
   "next/server":require("next/server"),
   "@/lib/auth/sessionCookies":{getSessionCookie:async()=>"fixture"},
   "@/lib/auth/sessionService":{validateSession:async()=>session},
   "@/lib/localRequestOrigin":{hasLocalRequestOrigin:()=>true},
   "@/lib/market/store":{MarketError:class extends Error{},assertMarketAwardAllowed:async()=>{}},
   "@/lib/estimates/production":{productionRows:()=>[]},
   "@/lib/estimates/jobDetails":{estimateAwardProjectReference:()=>"QA-NEW"},
   "@/lib/database":{withTransaction:transaction},
   "@/lib/authorization/transactionAccess":{
      TransactionAccessError:txError,
      requireTransactionAccess:async(c,input)=>{
        const {rows:[r]}=await c.query(`SELECT role FROM public.workspace_members
          WHERE workspace_id=$1 AND user_id=$2 AND status='active'`,[input.workspaceId,input.userId]);
        if(!r||!input.allowedRoles.includes(r.role))throw new txError(403,"Permission denied");
      }
   }
 };
 function load(file){
   if(modules.has(file))return modules.get(file);
   const exports={};modules.set(file,exports);
   const source=fs.readFileSync(path.join(root,file),"utf8");
   const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
   new Function("require","exports",js)(name=>{
     if(Object.hasOwn(deps,name))return deps[name];
     if(name==="node:crypto")return crypto;
     if(name==="@/lib/estimates/awardMaterials")return load("src/lib/estimates/awardMaterials.ts");
     throw Error("Unexpected module: "+name);
   },exports);
   return exports;
 }
 return {route:load("src/app/api/estimates/awards/route.ts"),materials:load("src/lib/projects/materialRequirements.ts")};
}
async function createFixture(client){
 await client.query(fixture);
 const {rows:[f]}=await client.query("SELECT * FROM registration_qa");
 const w=f.workspace_a,u=f.owner_id,s=f.owner_session;
 const {rows:[loc]}=await client.query("SELECT id FROM public.inventory_locations WHERE workspace_id=$1 ORDER BY id LIMIT 1",[w]);
 const {rows:[wrong]}=await client.query("SELECT id FROM public.inventory_locations WHERE workspace_id=$1 ORDER BY id LIMIT 1",[f.workspace_b]);
 const core=async(module,type)=>(await client.query("INSERT INTO public.opossum_records(workspace_id,module_key,record_type,created_by) VALUES($1,$2,$3,$4) RETURNING id",[w,module,type,u])).rows[0].id;
 const p=await core("projects","project");
 await client.query("INSERT INTO public.projects(record_id,workspace_id,reference_number,name,owner_user_id,status,priority,workflow_stage,project_value) VALUES($1,$2,'PRJ-00001','P1C integration', $3,'planning','normal','planning',1)",[p,w,u]);
 const e=await core("estimate","estimate"),bad=await core("estimate","estimate"),reuse=await core("estimate","estimate");
 const c=crypto.randomUUID();
 await client.query("INSERT INTO public.estimate_material_catalog(workspace_id,id,sku,name,category,unit,unit_cost,supplier,notes,updated_by) VALUES($1,$2,'P1C-001','Test panel','Sheet Goods','sheet',42.50,'','',$3)",[w,c,u]);
 const part={category:"material",sourceInventoryItemId:c,description:"Test panel",quantity:"2",unit:"sheet",unitCost:"39.00"};
 const snap={projectId:p,lines:[part,{category:"material",group:{parts:[part,part]}}]};
 for(const [id,ref,lines] of [[e,"EST-00001",snap],[bad,"EST-00002",{...snap,lines:[{...part,sourceInventoryItemId:crypto.randomUUID()}]}],[reuse,"EST-00003",{...snap,lines:[part]}]]){
   await client.query("INSERT INTO public.estimate_records(record_id,workspace_id,reference_number,project_record_id,title,created_by) VALUES($1,$2,$3,$4,'P1C integration',$5)",[id,w,ref,p,u]);
   await client.query("INSERT INTO public.estimate_revisions(workspace_id,estimate_record_id,revision,snapshot) VALUES($1,$2,1,$3::jsonb)",[w,id,JSON.stringify(lines)]);
 }
 return {w,u,s,loc:loc.id,wrong:wrong.id,e,bad,reuse,p,c,snap,manager:f.manager_id,managerSession:f.manager_session};
}

async function verify(client,f,transaction){
 const {w,u,s,loc,wrong,e,bad,reuse,p,c,snap,manager,managerSession}=f;
 const {route,materials}=loadRoutes(client,{id:s,user:{id:u}},transaction);
 const endpoint="http://localhost:3000/api/estimates/awards";
 const preview=async id=>{
   const response=await route.GET(new NextRequest(endpoint+"?"+new URLSearchParams({workspaceId:w,estimateId:id,previewRevision:"1"})));
   const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body.plan;
 };
 const managerRoute=loadRoutes(client,{id:managerSession,user:{id:manager}},transaction).route;
 const post=async(fields,status,actorRoute=route)=>{
   const response=await actorRoute.POST(new NextRequest(endpoint,{method:"POST",headers:{"content-type":"application/json",origin:"http://localhost:3000"},body:JSON.stringify({workspaceId:w,estimateId:e,revision:"1",projectId:p,...fields})}));
   const body=await response.json();assert.equal(response.status,status,JSON.stringify(body));return body;
 };
 const plan=await preview(e);assert.deepEqual(plan.materials.map(x=>[x.line,x.action]),[["1","register"],["2.1","register"],["2.2","register"]]);
 const unresolved=await preview(bad);assert.equal(unresolved.materials[0].action,"review");
 await post({estimateId:bad,materialToken:unresolved.token},409);
 await post({materialToken:"stale",materialLocations:{[c]:loc}},409);
 await post({materialToken:plan.token,materialLocations:{[c]:wrong}},400);
 await post({materialToken:plan.token,materialLocations:{}},400);
 await post({materialToken:plan.token,materialLocations:{[c]:loc}},403,managerRoute);
 assert.equal((await client.query("SELECT count(*)::int n FROM public.estimate_awards WHERE workspace_id=$1",[w])).rows[0].n,0);
 await post({materialToken:plan.token,materialLocations:{[c]:loc}},200);
 await post({materialToken:plan.token,materialLocations:{[c]:loc}},200);
 const {rows:[result]}=await client.query(`SELECT
   (SELECT count(*)::int FROM public.inventory_item_registrations WHERE workspace_id=$1) registrations,
   (SELECT count(*)::int FROM public.material_identity_links WHERE workspace_id=$1) links,
   (SELECT count(*)::int FROM public.project_material_matches WHERE workspace_id=$1) matches,
   (SELECT count(*)::int FROM public.estimate_awards WHERE workspace_id=$1) awards,
   (SELECT count(*)::int FROM public.inventory_stock_movements WHERE workspace_id=$1) movements,
   (SELECT count(*)::int FROM public.inventory_stock_balances WHERE workspace_id=$1) balances`,[w]);
 assert.deepEqual(result,{registrations:1,links:1,matches:3,awards:1,movements:0,balances:0});
 const demand=await materials.readRequirements(client,w,p);
 assert.equal(demand.materials.size,1);
 const row=[...demand.materials.values()][0];
 assert.equal(row.status,"matched");assert.equal(row.required,6000000n);assert.equal(row.onHand,0n);
 const saved=(await client.query("SELECT snapshot FROM public.estimate_revisions WHERE workspace_id=$1 AND estimate_record_id=$2",[w,e])).rows[0].snapshot;
 assert.deepEqual(saved,snap);
 const next=await preview(reuse);
 assert.equal(next.materials[0].action,"reuse");
 await post({estimateId:reuse,materialToken:next.token,materialLocations:{}},200,managerRoute);
 const {rows:[after]}=await client.query("SELECT (SELECT count(*)::int FROM public.inventory_item_registrations WHERE workspace_id=$1) registrations,(SELECT count(*)::int FROM public.project_material_matches WHERE workspace_id=$1) matches",[w]);
 assert.deepEqual(after,{registrations:1,matches:4});
 console.log("PASS: preview, unresolved source, stale review, invalid locations, manager registration denied, grouped repeat, 6 required / 0 on hand, preserved snapshot, and manager reuse.");
}
async function run(){
 const {Client}=require("pg");
 const url=new URL(process.env.DATABASE_URL);
 assert.ok(["localhost","127.0.0.1"].includes(url.hostname)&&url.port==="5432"&&["/opossum_dev","/opossum_dev_migration_test"].includes(url.pathname)&&!url.search&&!url.hash);
 const client=new Client({host:"127.0.0.1",port:5432,database:"opossum_dev_migration_test",user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),connectionTimeoutMillis:5000});
 await client.connect();
 try{
   const target=(await client.query("SELECT current_database() db,host(inet_server_addr()) ip,inet_server_port() port")).rows[0];
   assert.deepEqual(target,{db:"opossum_dev_migration_test",ip:"127.0.0.1",port:5432});
   const history=async()=>(await client.query("SELECT version,description FROM public.schema_migrations ORDER BY version")).rows;
   const before=await history();
   const expected=fs.readdirSync(path.join(root,"database/migrations")).filter(f=>/^\d+.*\.sql$/.test(f)&&!f.startsWith("078_")).sort().map(f=>({version:f.match(/^\d+/)[0],description:f}));
   assert.deepEqual(before,expected,"Expected the 077 migration-test baseline.");
   await client.query("BEGIN");
   try{
     await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
     await client.query(migration);
     const f=await createFixture(client);
     // Routes share the outer rollback-only transaction for this rehearsal.
     await verify(client,f,work=>work(client));
   }finally{await client.query("ROLLBACK")}
   assert.deepEqual(await history(),before);
   assert.equal((await client.query("SELECT to_regproc('public.register_award_material')::text operation")).rows[0].operation,null);
   console.log("PASS: rollback verified. Migration 078 not installed.");
 }finally{await client.end()}
}
module.exports={createFixture,verify,migration,loadRoutes};
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1});
