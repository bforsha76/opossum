"use strict";
// Synthetic embedded PostgreSQL only. Never opens application database.
const {test}=require("node:test"),a=require("node:assert/strict");
const {PGlite}=require(process.env.FIN3B_PGLITE_PATH||"@electric-sql/pglite");
const {authorizedOverview}=require("../dist/lib/finance/readContext.js");
const w1="10000000-0000-4000-8000-000000000001",w2="10000000-0000-4000-8000-000000000002",sid="20000000-0000-4000-8000-000000000001",uid="30000000-0000-4000-8000-000000000001",hash="a".repeat(64),rec="40000000-0000-4000-8000-000000000001";
test("embedded PostgreSQL authentication, tenant scope, and fresh recheck",async t=>{
 const db=new PGlite();let bound=w1,afterFirst=null,connections=0;
 const exec=s=>db.exec(s);
 try{
  await exec(`
CREATE TABLE public.users(id uuid primary key,status varchar(20) not null);
CREATE TABLE public.user_sessions(id uuid primary key,user_id uuid not null,token_hash char(64) unique not null,expires_at timestamptz not null,revoked_at timestamptz);
CREATE TABLE public.workspaces(id uuid primary key,status varchar(20) not null);
CREATE TABLE public.workspace_members(workspace_id uuid,user_id uuid,role varchar(30),status varchar(20),primary key(workspace_id,user_id));
CREATE TABLE public.schema_migrations(version varchar(50) primary key,description text not null);
CREATE TABLE public.opossum_records(workspace_id uuid,id uuid,lifecycle_status varchar(20),PRIMARY KEY(workspace_id,id));
CREATE TABLE public.projects(workspace_id uuid,record_id uuid,project_value numeric(14,2),PRIMARY KEY(workspace_id,record_id));
CREATE TABLE public.purchase_orders(workspace_id uuid,id uuid,status text,ordered_at timestamptz,cancelled_at timestamptz,PRIMARY KEY(workspace_id,id));
CREATE TABLE public.purchase_order_lines(workspace_id uuid,order_id uuid,item_id uuid,ordered_quantity numeric(20,6),received_quantity numeric(20,6),unit_cost numeric(14,2),PRIMARY KEY(workspace_id,order_id,item_id));
CREATE ROLE finance_fixture_reader;
GRANT USAGE ON SCHEMA public TO finance_fixture_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO finance_fixture_reader;
`);
  await db.query("INSERT INTO public.users VALUES ($1,'active')",[uid]);
  await db.query("INSERT INTO public.user_sessions VALUES ($1,$2,$3,now()+interval '1 hour',NULL)",[sid,uid,hash]);
  for(const [w,v] of [[w1,"100.00"],[w2,"999.00"]]){
    await db.query("INSERT INTO public.workspaces VALUES ($1,'active')",[w]);
    await db.query("INSERT INTO public.workspace_members VALUES ($1,$2,'owner','active')",[w,uid]);
    await db.query("INSERT INTO public.opossum_records VALUES ($1,$2,'active')",[w,rec]);
    await db.query("INSERT INTO public.projects VALUES ($1,$2,$3)",[w,rec,v]);
  }
  const deps={boundWorkspaceId:async id=>{a.equal(id,sid);return bound},connect:async()=>{
    connections++;if(connections===2&&afterFirst)await afterFirst();
    await exec("SET ROLE finance_fixture_reader");
    return {query:async(s,v)=>db.query(s,v),release:()=>{}}
  }};
  // Release is synchronous in pg. In this single in-memory adapter SET ROLE is
  // reset before each test and before injected inter-transaction mutations.
  async function run(w=w1,h=hash){connections=0;try{return await authorizedOverview(deps,h,w)}finally{await exec("RESET ROLE")}}
  await t.test("live auth SQL owner sees only bound tenant",async()=>{const r=await run();a.equal(r.metrics.activeProjectValue.amount,"100.00");a.equal(connections,2)});
  await t.test("bound selection required even with other active membership",async()=>{await a.rejects(run(w2),{code:"WORKSPACE_MISMATCH"});a.equal(connections,1)});
  await t.test("other tenant when independently bound",async()=>{bound=w2;try{a.equal((await run(w2)).metrics.activeProjectValue.amount,"999.00")}finally{bound=w1}});
  await t.test("unknown hash denied",async()=>{await a.rejects(run(w1,"b".repeat(64)),{code:"AUTH_REQUIRED"})});
  for(const [label,change,revert,code] of [
    ["expired session","UPDATE public.user_sessions SET expires_at=now()-interval '1 minute'","UPDATE public.user_sessions SET expires_at=now()+interval '1 hour'","AUTH_REQUIRED"],
    ["revoked session","UPDATE public.user_sessions SET revoked_at=now()","UPDATE public.user_sessions SET revoked_at=NULL","AUTH_REQUIRED"],
    ["inactive user","UPDATE public.users SET status='inactive'","UPDATE public.users SET status='active'","AUTH_REQUIRED"],
    ["inactive workspace","UPDATE public.workspaces SET status='inactive'","UPDATE public.workspaces SET status='active'","FINANCE_FORBIDDEN"],
    ["inactive membership","UPDATE public.workspace_members SET status='inactive'","UPDATE public.workspace_members SET status='active'","FINANCE_FORBIDDEN"],
    ["manager role","UPDATE public.workspace_members SET role='manager'","UPDATE public.workspace_members SET role='owner'","FINANCE_FORBIDDEN"]
  ])await t.test(label,async()=>{await exec(change);try{await a.rejects(run(),{code})}finally{await exec(revert)}});
  await t.test("fresh check catches revocation after first transaction",async()=>{afterFirst=async()=>{await exec("RESET ROLE; UPDATE public.user_sessions SET revoked_at=now()")};try{await a.rejects(run(),{code:"AUTH_REQUIRED"});a.equal(connections,2)}finally{afterFirst=null;await exec("UPDATE public.user_sessions SET revoked_at=NULL")}});
 }finally{await db.close()}
});
