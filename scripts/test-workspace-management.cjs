// Integration rehearsal: uses only a local migration-test database, rolls back every write.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const ts=require("typescript");
const {Pool}=require("pg");
const next=require("next/server");
const origin="http://localhost:3002";
process.env.APP_URL=origin;
async function run(){
  const url=new URL(process.env.DATABASE_URL||"");
  if(!["postgres:","postgresql:"].includes(url.protocol)||!["localhost","127.0.0.1"].includes(url.hostname)||
    (url.port||"5432")!=="5432"||decodeURIComponent(url.username)!=="opossum_dev_user"||url.search||url.hash||!["/opossum_dev","/opossum_dev_migration_test"].includes(url.pathname))
    throw Error("Safety check: expected a local development PostgreSQL URL on port 5432.");
  url.pathname="/opossum_dev_migration_test";
  const pool=new Pool({connectionString:url.toString(),max:1});
  const client=await pool.connect();
  let begun=false;
  try{
    const {rows:[db]}=await client.query("SELECT current_database() AS name,inet_server_addr()::text AS host,inet_server_port() AS port,current_user AS role,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid");
    assert.equal(db.name,"opossum_dev_migration_test");
    assert.ok(["127.0.0.1","::1"].includes(db.host.split("/")[0]));
    assert.equal(Number(db.port),5432);
    assert.equal(db.role,"opossum_dev_user");assert.equal(db.oid,"17147");
    const history=(await client.query("SELECT count(*)::int n,max(version) tip FROM public.schema_migrations")).rows[0];
    assert.deepEqual(history,{n:86,tip:"088"});
    await client.query("BEGIN");begun=true;
    const cache=new Map();
    let jar=new Map();
    function load(file){
      file=path.resolve(file);if(cache.has(file))return cache.get(file);
      const exports={};cache.set(file,exports);
      const js=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
      const importer=name=>{
        if(name==="server-only")return {};
        if(name==="next/server")return next;
        if(name==="next/navigation")return {redirect(url){throw Error("Unexpected redirect "+url);}};
        if(name==="next/headers")return {cookies:async()=>({
          get:k=>jar.has(k)?{name:k,value:jar.get(k)}:undefined,
          set:(k,v)=>jar.set(k,v)
        })};
        if(name==="@/lib/db")return {db:client};
        if(name==="@/lib/database")return {withTransaction:async work=>{
          await client.query("SAVEPOINT workspace_test");
          try {const out=await work(client);await client.query("RELEASE SAVEPOINT workspace_test");return out;}
          catch(e){await client.query("ROLLBACK TO SAVEPOINT workspace_test");await client.query("RELEASE SAVEPOINT workspace_test");throw e;}
        }};
        if(name.startsWith("@/"))return load(path.join("src",name.slice(2)+".ts"));
        if(name.startsWith("."))return load(path.resolve(path.dirname(file),name+".ts"));
        if(name.startsWith("node:"))return require(name);
        throw Error("Unexpected import "+name);
      };
      new Function("require","exports",js)(importer,exports);
      return exports;
    }
    const {createSession}=load("src/lib/auth/sessionService.ts");
    const routes=load("src/app/api/workspaces/route.ts");
    const access=load("src/lib/authorization/selectedWorkspaceAccess.ts");
    const tx=load("src/lib/authorization/transactionAccess.ts");
    const {resolveCurrentWorkspace}=load("src/lib/authorization/currentWorkspace.ts");
    const {workspaceStorageKey}=load("src/lib/workspaceStorage.ts");
    const prefix=randomUUID();
    async function account(label,verified=true){
      const id=randomUUID(),email=label+"-"+prefix+"@example.invalid";
      await client.query("INSERT INTO public.users(id,email,display_name,email_verified_at) VALUES ($1,$2,$3,CASE WHEN $4 THEN now() ELSE NULL END)",[id,email,label,verified]);
      const session=await createSession(id);
      return {id,email,session,jar:new Map([["opossum_session",session.token]])};
    }
    const owner=await account("owner"),member=await account("member"),outsider=await account("outsider"),unverified=await account("unverified",false);
    async function call(person,method,body,expected,requestOrigin=origin){
      jar=person?.jar??new Map();
      const req=new next.NextRequest(origin+"/api/workspaces",method==="POST"?{
        method,headers:{"Content-Type":"application/json","Origin":requestOrigin},body:JSON.stringify(body)
      }:{method});
      const response=await routes[method](req);
      const data=await response.json();
      assert.equal(response.status,expected,JSON.stringify(data));
      return data;
    }
    const create=name=>({action:"create",name});
    await call(null,"GET",null,401);
    await call(owner,"POST",create("Wrong origin"),403,"https://example.invalid");
    await call(unverified,"POST",create("Unverified"),403);
    const a=(await call(owner,"POST",create("Pilot A "+prefix),201)).workspaceId;
    const b=(await call(owner,"POST",create("Pilot B "+prefix),201)).workspaceId;
    const database=(await client.query(`SELECT count(*)::int AS initialized FROM public.inventory_workspace_initializations WHERE workspace_id=ANY($1::uuid[])`,[[a,b]])).rows[0];
    assert.equal(database.initialized,2);
    assert.equal((await client.query("SELECT count(*)::int AS total FROM public.projects WHERE workspace_id=ANY($1::uuid[])",[[a,b]])).rows[0].total,0);
    assert.equal((await call(owner,"GET",null,200)).current.id,b);
    assert.equal((await call(owner,"GET",null,200)).selectionBound,true);
    await call(owner,"POST",{action:"bindCurrent",userId:owner.id,workspaceId:a},409);
    assert.equal(owner.jar.get("opossum_active_workspace"),owner.session.sessionId+"."+b);
    assert.equal((await call(owner,"GET",null,200)).workspaces.length,2);
    assert.equal(await access.getWorkspaceAccess(owner.id,a),null);
    assert.equal((await access.getWorkspaceAccess(owner.id,b)).workspaceId,b);
    await assert.rejects(()=>tx.requireTransactionAccess(client,{workspaceId:a,userId:owner.id,sessionId:owner.session.sessionId,allowedRoles:["owner"]}),e=>e.status===403);
    await call(outsider,"POST",{action:"select",workspaceId:b},403);
    assert.equal((await call(outsider,"GET",null,200)).workspaces.length,0);
    const add={action:"addMember",workspaceId:b,email:member.email,role:"manager"};
    await call(owner,"POST",{...add,workspaceId:a},403);
    await call(owner,"POST",{...add,role:"owner"},400);
    await call(owner,"POST",add,201);
    await call(owner,"POST",add,409);
    await call(member,"POST",{...add,email:outsider.email},403);
    await call(member,"POST",{action:"select",workspaceId:a},403);
    const m=await call(member,"GET",null,200);
    assert.equal(m.current.id,b);assert.equal(m.current.role,"manager");assert.deepEqual(m.members,[]);
    assert.equal(m.selectionBound,false);
    assert.equal(member.jar.has("opossum_active_workspace"),false);
    const bind={action:"bindCurrent",userId:member.id,workspaceId:b};
    await call(null,"POST",bind,401);
    await call(member,"POST",bind,403,"https://example.invalid");
    await call(member,"POST",{...bind,userId:owner.id},409);
    await call(member,"POST",{...bind,workspaceId:a},409);
    await call(member,"POST",{...bind,workspaceId:"invalid"},400);
    assert.equal(member.jar.has("opossum_active_workspace"),false);
    await call(member,"POST",bind,200);
    assert.equal(member.jar.get("opossum_active_workspace"),member.session.sessionId+"."+b);
    assert.equal((await call(member,"GET",null,200)).selectionBound,true);
    await call(member,"POST",bind,200);
    assert.equal(member.jar.get("opossum_active_workspace"),member.session.sessionId+"."+b);
    await tx.requireTransactionAccess(client,{workspaceId:b,userId:member.id,sessionId:member.session.sessionId,allowedRoles:["manager"]});
    await call(owner,"POST",{action:"select",workspaceId:a},200);
    assert.equal((await resolveCurrentWorkspace()).access.workspaceId,a);
    await call(owner,"POST",{action:"select",workspaceId:b},200);
    // A preference belonging to another session cannot be inherited.
    const old=owner.jar.get("opossum_active_workspace");
    member.jar.set("opossum_active_workspace",old);
    const stale=await call(member,"GET",null,200);
    assert.equal(stale.current.id,b);assert.equal(stale.selectionBound,false);
    assert.equal(member.jar.get("opossum_active_workspace"),old);
    await call(member,"POST",bind,200);
    assert.equal(member.jar.get("opossum_active_workspace"),member.session.sessionId+"."+b);
    assert.notEqual(workspaceStorageKey("bench",a,owner.id),workspaceStorageKey("bench",b,owner.id));
    assert.notEqual(workspaceStorageKey("bench",b,owner.id),workspaceStorageKey("bench",b,member.id));
    // Tampering with the preference cannot grant an unauthorized workspace.
    outsider.jar.set("opossum_active_workspace",outsider.session.sessionId+"."+b);
    const rejected=await call(outsider,"GET",null,200);
    assert.equal(rejected.current,null);assert.equal(rejected.selectionBound,false);
    await call(outsider,"POST",{action:"bindCurrent",userId:outsider.id,workspaceId:b},403);
    assert.equal(await access.getWorkspaceAccess(outsider.id,b),null);
    await assert.rejects(()=>tx.requireTransactionAccess(client,{workspaceId:b,userId:outsider.id,sessionId:outsider.session.sessionId,allowedRoles:["owner"]}),e=>e.status===403);
    await call(owner,"GET",null,200);
    const audit=(await client.query("SELECT count(*)::int AS n FROM public.opossum_audit_log WHERE workspace_id=ANY($1::uuid[]) AND action IN ('workspace.created','workspace.member_added')",[[a,b]])).rows[0];
    assert.equal(audit.n,3);
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1",[member.session.sessionId]);
    await call(member,"POST",bind,401);
    console.log("PASS: creation, initialization, switching, authorization, stale workspace transaction rejection, member addition, audit and browser storage scope.");
    console.log("AIO15B_WORKSPACE_BINDING_DATABASE_REGRESSION_PASS");
  } finally {
    if(begun){await client.query("ROLLBACK");console.log("Rehearsal rolled back; no test data retained.");}
    client.release();await pool.end();
  }
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
