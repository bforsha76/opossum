import fs from "node:fs";
import {createHash} from "node:crypto";
import {parseEnv} from "node:util";
import {Client} from "pg";
import type {ClientConfig} from "pg";
import {EXPECTED_COUNTS,CloseoutError,reconcileLiveCloseout} from "../../src/lib/ai/orchestration/evaluation/liveCloseout";
import type {CloseoutDataset,CloseoutResult} from "../../src/lib/ai/orchestration/evaluation/liveCloseout";
const TARGET="opossum_dev_migration_test",RETAINED="opossum_aio12e_db_19ba5180937a",OID="156967",ROLE="opossum_dev_user";
const TABLES=Object.keys(EXPECTED_COUNTS).sort();
const pass=(s:string)=>console.log("PASS: "+s);
let stage="configuration";
const verify=(ok:unknown,code:string)=>{if(!ok)throw new CloseoutError(code);};
function configuration():ClientConfig{
 const st=fs.lstatSync(".env.local");verify(st.isFile()&&!st.isSymbolicLink(),"invalid_environment_file");
 let u:URL;try{u=new URL(parseEnv(fs.readFileSync(".env.local","utf8")).DATABASE_URL??"");}catch{throw new CloseoutError("invalid_local_database_url");}
 verify(["postgres:","postgresql:"].includes(u.protocol)&&["127.0.0.1","localhost"].includes(u.hostname)&&(u.port||"5432")==="5432"&&u.pathname==="/opossum_dev"&&!u.search&&!u.hash&&decodeURIComponent(u.username)===ROLE&&!!u.password,"unexpected_local_database_url");
 // Read-only default AND explicit read-only transaction; never pass the primary DB name.
 return {host:"127.0.0.1",port:5432,user:ROLE,password:decodeURIComponent(u.password),ssl:false,connectionTimeoutMillis:5000,
  application_name:"opossum_aio12f_readonly",options:"-c default_transaction_read_only=on",statement_timeout:15000,lock_timeout:5000};
}
async function open(base:ClientConfig,db:string){
 verify(db===TARGET||db===RETAINED,"forbidden_database");const c=new Client({...base,database:db});await c.connect();
 try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL search_path=pg_catalog,public; SET LOCAL row_security=on; SET LOCAL timezone='UTC'; SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='5s'");
  const row=(await c.query(`SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port,
   current_setting('server_version_num')::int version,current_setting('transaction_read_only') ro,current_setting('default_transaction_read_only') default_ro,
   pg_get_userbyid(d.datdba) owner,d.oid::text oid,r.rolsuper,r.rolcreaterole,r.rolbypassrls,
   EXISTS(SELECT 1 FROM aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE a.grantee<>d.datdba) unsafe_db_acl
   FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()`)).rows[0];
  verify(row&&row.db===db&&row.role===ROLE&&row.login===ROLE&&row.host==="127.0.0.1"&&row.port===5432&&row.version>=160000&&row.version<170000&&
   row.ro==="on"&&row.default_ro==="on"&&row.owner===ROLE&&!row.rolsuper&&!row.rolcreaterole&&!row.rolbypassrls,"readonly_database_identity");
  if(db===RETAINED)verify(row.oid===OID&&row.unsafe_db_acl===false,"retained_database_oid_or_acl");
  return c;
 }catch(e){await c.query("ROLLBACK").catch(()=>{});await c.end().catch(()=>{});throw e;}
}
async function inventory(c:Client){
 const rows=(await c.query("SELECT version,description FROM public.schema_migrations ORDER BY version")).rows;
 const expected=MIGRATIONS.map(n=>({version:n.slice(0,3),description:n}));
 verify(JSON.stringify(rows)===JSON.stringify(expected),"migration_history_drift");
 verify(Number((await c.query("SELECT count(*)::int n FROM public.schema_migration_reconciliations")).rows[0].n)===0,"migration_reconciliation_rows");
 const counts:Record<string,number>={};
 for(const t of TABLES)counts[t]=(await c.query("SELECT count(*)::int n FROM public."+t)).rows[0].n;
 return counts;
}
async function securityCatalog(c:Client){
 const tables=(await c.query(`SELECT relname,relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) owner,
   EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>c.relowner) unsafe_acl
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relkind='r' AND relname=ANY($1::text[]) ORDER BY 1`,[TABLES])).rows;
 verify(tables.length===10&&tables.every(t=>t.relrowsecurity===true&&t.relforcerowsecurity===true&&t.owner===ROLE&&t.unsafe_acl===false),"job_meter_table_acl");
 const functions=(await c.query(`SELECT proname,pg_get_function_identity_arguments(p.oid) args,prosecdef,pg_get_userbyid(proowner) owner,
   EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee<>p.proowner) unsafe_acl,
   pg_get_functiondef(p.oid) definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND proname~'^ai_(job|meter)_' ORDER BY 1,2`)).rows;
 verify(functions.length>10&&functions.every(f=>f.prosecdef===false&&f.owner===ROLE&&f.unsafe_acl===false),"job_meter_routine_acl");
 const policies=(await c.query(`SELECT tablename,policyname,permissive,roles::text roles,cmd,qual,with_check
   FROM pg_policies WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY 1,2`,[TABLES])).rows;
 verify(policies.length===10&&policies.every(p=>p.policyname==="owner_rehearsal"&&p.cmd==="ALL"&&p.qual===p.with_check&&typeof p.qual==="string"&&p.qual.includes("pg_get_userbyid")),"owner_policy_drift");
 const triggers=(await c.query(`SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true) definition
   FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND NOT t.tgisinternal ORDER BY 1,2`,[TABLES])).rows;
 verify(triggers.length>=10&&triggers.every(t=>t.tgenabled==="O"),"trigger_drift");
 const constraints=(await c.query(`SELECT c.relname,k.conname,k.contype,k.convalidated,pg_get_constraintdef(k.oid,true) definition
   FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY 1,2`,[TABLES])).rows;
 verify(constraints.length>=10&&constraints.every(k=>k.convalidated===true),"constraint_drift");
 const digest=createHash("sha256").update(JSON.stringify({tables,functions,policies,triggers,constraints})).digest("hex");
 return {digest,tables:tables.length,functions:functions.length,policies:policies.length,triggers:triggers.length,constraints:constraints.length};
}
export async function collectLedger(c:Pick<Client,"query">,counts:Record<string,number>):Promise<CloseoutDataset>{
 const attempts=(await c.query(`SELECT a.workspace_id,a.attempt_id,a.request_id,r.run_id,a.period_id,a.provider_id,a.model_id,a.registry_version,a.price_version,a.currency,
  r.creator_id,r.initiating_session_id,r.policy_version,r.request_fingerprint,r.input_max,r.output_max,r.request_limit::text request_limit,r.max_fallbacks,a.attempt_no,
  p.limit_microunits::text period_limit,p.starts_at,p.ends_at,rate.input_rate::text input_rate,rate.output_rate::text output_rate,
  a.reserved_at,a.expires_at,a.reserved_microunits::text reserved_microunits,a.held_microunits::text held_microunits,a.settled_microunits::text settled_microunits,
  a.status,a.revision::text revision,a.usage_state,a.input_tokens,a.output_tokens,a.disposition,a.outcome,a.failure,a.overrun,a.reviewer_id,a.last_receipt_id,a.last_receipt_payload,
  w.slug workspace_slug,w.status workspace_status,u.email creator_email,u.status creator_status,m.role membership_role,m.status membership_status,
  s.user_id session_user_id,s.revoked_at session_revoked_at,s.expires_at session_expires_at
  FROM public.ai_meter_attempts a JOIN public.ai_meter_requests r ON (r.workspace_id,r.request_id,r.period_id,r.currency)=(a.workspace_id,a.request_id,a.period_id,a.currency)
  JOIN public.ai_meter_periods p ON (p.workspace_id,p.period_id,p.currency)=(a.workspace_id,a.period_id,a.currency)
  JOIN public.ai_meter_rates rate ON (rate.workspace_id,rate.registry_version,rate.provider_id,rate.model_id,rate.price_version,rate.currency)=
   (a.workspace_id,a.registry_version,a.provider_id,a.model_id,a.price_version,a.currency)
  JOIN public.workspaces w ON w.id=a.workspace_id JOIN public.users u ON u.id=r.creator_id
  JOIN public.workspace_members m ON m.workspace_id=a.workspace_id AND m.user_id=r.creator_id
  JOIN public.user_sessions s ON s.id=r.initiating_session_id
  ORDER BY a.provider_id`)).rows;
 const events=(await c.query(`SELECT workspace_id,attempt_id,revision::text revision,occurred_at,prior_status,status,
  held_microunits::text held_microunits,settled_microunits::text settled_microunits,overrun,usage_state,input_tokens,output_tokens,
  disposition,outcome,failure,reviewer_id,receipt_id,receipt_payload FROM public.ai_meter_events ORDER BY workspace_id,attempt_id,revision`)).rows;
 return {attempts,events,counts};
}
async function main(){
 verify(process.argv.length===3&&process.argv[2]==="--approved-aio12f-readonly-closeout","explicit_readonly_approval_required");
 const base=configuration();let isolated:Client|undefined,retained:Client|undefined,result:CloseoutResult|undefined,security:Awaited<ReturnType<typeof securityCatalog>>|undefined;
 try{
  stage="existing isolated database read-only preflight";isolated=await open(base,TARGET);
  const isolatedCounts=await inventory(isolated);verify(Object.values(isolatedCounts).every(v=>v===0),"existing_isolated_nonempty");
  const isolatedSecurity=await securityCatalog(isolated);pass("Existing isolated DB 088: empty job/meter tables, read-only transaction, owner-only RLS/ACLs.");
  stage="retained database identity and read-only ledger reconciliation";retained=await open(base,RETAINED);
  const candidates=(await retained.query("SELECT datname,oid::text oid FROM pg_database WHERE datname~'^opossum_aio12e_db_[0-9a-f]{12}$' ORDER BY datname")).rows;
  verify(candidates.length===1&&candidates[0].datname===RETAINED&&candidates[0].oid===OID,"unexpected_retained_database");
  const counts=await inventory(retained);security=await securityCatalog(retained);
  verify(JSON.stringify(security)===JSON.stringify(isolatedSecurity),"job_meter_catalog_drift_between_databases");
  pass("Retained database OID/owner/ACL and matching job/meter function, policy, constraint and trigger definitions verified.");
  result=reconcileLiveCloseout(await collectLedger(retained,counts));
  pass("Exactly two settled provider attempts, six immutable correlated events, no job rows, no outstanding holds or overrun.");
  console.log("AIO12F_RECONCILIATION "+JSON.stringify(result));
  stage="read-only completion";
  verify((await retained.query("SHOW transaction_read_only")).rows[0].transaction_read_only==="on"&&
   (await isolated.query("SHOW transaction_read_only")).rows[0].transaction_read_only==="on","readonly_transaction_lost");
 }finally{
  // Explicit rollback only; even successful reads have no COMMIT, write, drop, or reconciliation mutation.
  try{if(retained){await retained.query("ROLLBACK");await retained.end();}}
  finally{try{if(isolated){await isolated.query("ROLLBACK");await isolated.end();}}finally{base.password="";}}
 }
 verify(result&&security,"incomplete_reconciliation");
 console.log("AIO12F_DATABASE_PASS "+JSON.stringify({retained_database:RETAINED,retained_oid:OID,isolated_history:"088",retained_history:"088",
  read_only:true,primary_connected:false,retained_database_preserved:true,provider_calls:0,unresolved_attempts:0,held_microunits:"0",settled_microunits:"25",
  attempt_count:2,event_count:6,security_catalog:security,external_invoice_verified:false,production_activation:false}));
}
const MIGRATIONS=[
  "001_initial_core.sql",
  "002_projects_tasks.sql",
  "003_notifications.sql",
  "004_authentication.sql",
  "005_email_verification.sql",
  "006_login_rate_limiting.sql",
  "007_registration_rate_limiting.sql",
  "008_legacy_record_mapping.sql",
  "009_knowledge_records.sql",
  "010_project_milestones.sql",
  "011_project_workflow_stages.sql",
  "012_project_financial_value.sql",
  "013_project_lifecycle_write_guards.sql",
  "014_project_permanent_deletion.sql",
  "015_inventory_foundation.sql",
  "016_inventory_stock_posting.sql",
  "017_inventory_transfers_and_reversals.sql",
  "018_inventory_workspace_initialization.sql",
  "019_inventory_request_registry.sql",
  "020_inventory_item_registration.sql",
  "021_inventory_formula_precision.sql",
  "022_inventory_material_profile_management.sql",
  "023_inventory_lifecycle_management.sql",
  "024_inventory_reference_integrity.sql",
  "025_inventory_permanent_identity_integrity.sql",
  "026_core_permanent_identity_registry.sql",
  "027_core_truncation_protection.sql",
  "028_inventory_configuration_management.sql",
  "029_estimates.sql",
  "030_estimate_revision_history.sql",
  "031_estimate_shop_labor.sql",
  "032_workspace_labor_rates.sql",
  "033_standalone_estimates.sql",
  "034_custom_labor_processes.sql",
  "035_estimate_groups.sql",
  "036_estimate_actual_labor.sql",
  "037_estimate_awards.sql",
  "038_estimate_award_project_value.sql",
  "039_project_material_matches.sql",
  "040_inventory_item_stock_locations.sql",
  "041_project_material_reservations.sql",
  "042_issue_project_materials.sql",
  "043_return_project_materials.sql",
  "044_project_preproduction.sql",
  "045_release_projects_to_maker.sql",
  "046_supplier_purchase_orders.sql",
  "047_project_material_issue_cost.sql",
  "048_people_shift_clock.sql",
  "049_people_project_labor.sql",
  "050_people_live_process.sql",
  "051_maker_task_assignments.sql",
  "052_project_internal_labor_cost.sql",
  "053_knowledge_job_closeouts.sql",
  "054_project_po_receiving.sql",
  "055_maker_material_return_locations.sql",
  "056_knowledge_material_closeouts.sql",
  "057_supplier_price_history.sql",
  "058_project_checklists.sql",
  "059_maker_component_work.sql",
  "060_review_handoff.sql",
  "061_purchase_materials_stage.sql",
  "062_engineering_match.sql",
  "063_shared_material_catalog.sql",
  "064_supplier_quote_corrections.sql",
  "065_award_material_revisions.sql",
  "066_production_closeout.sql",
  "068_customer_change_orders.sql",
  "069_customer_change_handoffs.sql",
  "070_customer_work_plan.sql",
  "071_password_recovery.sql",
  "072_estimate_labor_knowledge_basis.sql",
  "073_migration_history_reconciliations.sql",
  "074_market_crm.sql",
  "075_closeout_knowledge_records.sql",
  "077_material_identity_links.sql",
  "078_award_material_registration.sql",
  "079_engineering_drawings.sql",
  "080_engineering_components.sql",
  "081_engineering_imports.sql",
  "082_vendor_connections.sql",
  "083_vendor_credential_references.sql",
  "084_vendor_observation_replay.sql",
  "085_vendor_catalog_projection.sql",
  "086_ai_orchestration_persistence.sql",
  "087_ai_durable_job_foundation.sql",
  "088_ai_durable_metering_foundation.sql"
];
main().catch(e=>{console.error("STOP: "+stage+"; "+(e instanceof CloseoutError?e.code:"database_verification_failed"));process.exitCode=1;});
