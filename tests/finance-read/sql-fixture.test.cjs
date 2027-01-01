"use strict";
// Optional embedded PostgreSQL fixture. Requires an already-present PGlite;
// never connects to a network, a real application database or customer data.
const {test}=require("node:test"),a=require("node:assert/strict");
const {PGlite}=require(process.env.FIN3B_PGLITE_PATH||"@electric-sql/pglite");
const c=require("../dist/lib/finance/contracts.js"),q=require("../dist/lib/finance/queries.js"),{readOverview}=require("../dist/lib/finance/readOverview.js");
const w1="10000000-0000-4000-8000-000000000001",w2="10000000-0000-4000-8000-000000000002",w3="10000000-0000-4000-8000-000000000003";
const id=i=>"20000000-0000-4000-8000-"+String(i).padStart(12,"0");
const tables=["finance_valuation_policies","finance_material_cost_origins","finance_material_cost_events","finance_material_issue_cost_slices","finance_material_return_cost_slices","finance_purchase_allocation_versions","finance_purchase_allocation_lines","finance_purchase_allocation_events"];
test("embedded PostgreSQL exact aggregates, tenant filtering, metadata states and transaction enforcement",async t=>{
 const db=new PGlite();
 const exec=sql=>db.exec(sql);
 try{
  await exec(`
CREATE TABLE public.schema_migrations(version varchar(50) primary key,description text not null);
CREATE TABLE public.opossum_records(workspace_id uuid,id uuid,lifecycle_status varchar(20),PRIMARY KEY(workspace_id,id));
CREATE TABLE public.projects(workspace_id uuid,record_id uuid,project_value numeric(14,2),PRIMARY KEY(workspace_id,record_id));
CREATE TABLE public.purchase_orders(workspace_id uuid,id uuid,status text,ordered_at timestamptz,cancelled_at timestamptz,PRIMARY KEY(workspace_id,id));
CREATE TABLE public.purchase_order_lines(workspace_id uuid,order_id uuid,item_id uuid,ordered_quantity numeric(20,6),received_quantity numeric(20,6),unit_cost numeric(14,2),PRIMARY KEY(workspace_id,order_id,item_id));
CREATE TABLE public.purchase_order_line_jobs(workspace_id uuid,order_id uuid,item_id uuid,job_id uuid);
CREATE ROLE finance_fixture_reader;
GRANT USAGE ON SCHEMA public TO finance_fixture_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO finance_fixture_reader;
`);
  for(const [w,i,state,value] of [[w1,1,"active","100.12"],[w1,2,"active",null],[w1,3,"active","0"],[w1,4,"active","NaN"],[w1,5,"archived","800"],[w1,6,"deleted","900"],[w2,1,"active","9999.99"],[w1,7,"active","-1"]]){
   await db.query("INSERT INTO public.opossum_records VALUES ($1,$2,$3)",[w,id(i),state]);
   await db.query("INSERT INTO public.projects VALUES ($1,$2,$3)",[w,id(i),value]);
  }
  // Identical PO IDs across workspaces; multiple job labels must never multiply money.
  for(const [w,i,s,ordered,cancelled] of [[w1,1,"ordered",true,false],[w1,2,"draft",false,false],[w1,3,"cancelled",true,true],[w1,4,"received",true,false],[w1,5,"ordered",false,false],[w1,6,"ordered",true,true],[w2,1,"ordered",true,false]]){
   await db.query("INSERT INTO public.purchase_orders VALUES ($1,$2,$3,CASE WHEN $4::boolean THEN now() END,CASE WHEN $5::boolean THEN now() END)",[w,id(i),s,ordered,cancelled]);
  }
  const lines=[
   [w1,1,11,"0.5","0","0.01"],[w1,1,12,"0.5","0","0.01"],[w1,1,13,"5.5","1.25","10.01"],
   [w1,1,14,"1","1","100"],[w1,1,15,"2","0",null],[w1,1,16,"2","0","NaN"],[w1,1,17,"NaN","0","1"],
   [w1,1,18,"1","2","1"],[w1,1,19,"1","0","0"],[w1,2,11,"1","0","100"],[w1,3,11,"1","0","200"],
   [w1,4,11,"1","0","300"],[w1,5,11,"1","0","400"],[w1,6,11,"1","0","500"],[w2,1,11,"4","1","100"]
  ];
  for(const [w,o,i,x,y,p] of lines)await db.query("INSERT INTO public.purchase_order_lines VALUES ($1,$2,$3,$4,$5,$6)",[w,id(o),id(i),x,y,p]);
  for(let i=20;i<23;i++)await db.query("INSERT INTO public.purchase_order_line_jobs VALUES ($1,$2,$3,$4)",[w1,id(1),id(11),id(i)]);
  const run=async(w)=>{await exec("SET ROLE finance_fixture_reader; BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");try{return await readOverview(db,{workspaceId:w,role:"owner"})}finally{await exec("ROLLBACK; RESET ROLE")}};
  await t.test("first tenant project and line-rounding parity",async()=>{
   const r=await run(w1);
   a.equal(r.foundation.state,"not_installed");a.equal(r.metrics.activeProjectValue.knownSubtotal,"100.12");
   a.deepEqual(r.metrics.activeProjectValue.coverage,{eligible:5,known:2,unknown:1,invalid:2});
   a.equal(r.metrics.openPurchaseCommitment.knownSubtotal,c.usd(c.poLineCents("0.5","0","0.01")*2n+c.poLineCents("5.5","1.25","10.01")));
   a.deepEqual(r.metrics.openPurchaseCommitment.coverage,{eligible:10,known:4,unknown:1,invalid:5});
  });
  await t.test("second tenant does not receive first tenant rows",async()=>{const r=await run(w2);a.equal(r.metrics.activeProjectValue.amount,"9999.99");a.equal(r.metrics.openPurchaseCommitment.amount,"300.00");a.equal(r.metrics.openPurchaseCommitment.coverage.eligible,1)});
  await t.test("empty workspace true zero",async()=>{const r=await run(w3);a.equal(r.metrics.activeProjectValue.amount,"0.00");a.equal(r.metrics.openPurchaseCommitment.amount,"0.00")});
  await t.test("read-write context rejected",async()=>{await exec("BEGIN");try{await a.rejects(readOverview(db,{workspaceId:w1,role:"owner"}),{code:"READ_CONTEXT_REQUIRED"})}finally{await exec("ROLLBACK")}});
  await t.test("metadata absent / partially installed fail closed",async()=>{await exec("INSERT INTO public.schema_migrations VALUES('095','095_finance_valuation_allocation_foundation.sql')");await a.rejects(run(w1),{code:"INCONSISTENT_FOUNDATION"})});
  await exec("CREATE FUNCTION public.finance_inactive_foundation_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'inactive'; END; $$;");
  for(const name of tables) await exec(`CREATE TABLE public.${name}(id integer); ALTER TABLE public.${name} ENABLE ROW LEVEL SECURITY; ALTER TABLE public.${name} FORCE ROW LEVEL SECURITY; CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.${name} FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();`);
  await t.test("eight sealed fixture tables detected without select permission",async()=>{const r=await run(w1);a.equal(r.foundation.state,"installed_inactive");a.equal(r.foundation.postingEnabled,false)});
  await t.test("disabled guard fails closed",async()=>{await exec("ALTER TABLE public.finance_valuation_policies DISABLE TRIGGER finance_inactive_write_guard");await a.rejects(run(w1),{code:"INCONSISTENT_FOUNDATION"});await exec("ALTER TABLE public.finance_valuation_policies ENABLE TRIGGER finance_inactive_write_guard")});
  await t.test("extra policy fails closed",async()=>{await exec("CREATE POLICY fixture_unexpected ON public.finance_valuation_policies FOR SELECT USING(true)");await a.rejects(run(w1),{code:"INCONSISTENT_FOUNDATION"})});
 }finally{await db.close()}
});
