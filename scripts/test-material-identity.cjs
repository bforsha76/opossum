"use strict";
// Isolated fixture rehearsal: only pg_temp objects, explicitly rolled back.
// No production business tables or real identities are used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { connectTarget, candidateSql } = require("./audit-material-identity.cjs");

async function testFixtures(client, execute) {
  await execute(`
    CREATE TEMP TABLE workspaces (id uuid PRIMARY KEY,status text NOT NULL);
    CREATE TEMP TABLE estimate_material_catalog (
      workspace_id uuid NOT NULL,id uuid NOT NULL,sku text NOT NULL,name text NOT NULL,
      category text NOT NULL,unit text NOT NULL,archived_at timestamptz,hardwood jsonb,
      PRIMARY KEY(workspace_id,id), UNIQUE(workspace_id,sku));
    CREATE TEMP TABLE inventory_items (
      workspace_id uuid NOT NULL,record_id uuid PRIMARY KEY,sku text NOT NULL,name text NOT NULL,
      reference_number text,category_id uuid NOT NULL,unit_id uuid NOT NULL,material_profile_id uuid,
      UNIQUE(workspace_id,record_id));
    CREATE UNIQUE INDEX ON inventory_items(workspace_id,lower(btrim(sku))) WHERE btrim(sku)<>'';
    CREATE TEMP TABLE opossum_records (
      workspace_id uuid,id uuid,lifecycle_status text,PRIMARY KEY(workspace_id,id));
    CREATE TEMP TABLE inventory_units (
      workspace_id uuid,id uuid,code text,name text,archived_at timestamptz,PRIMARY KEY(workspace_id,id));
    CREATE TEMP TABLE inventory_categories (
      workspace_id uuid,id uuid,name text,archived_at timestamptz,PRIMARY KEY(workspace_id,id));
    CREATE TEMP TABLE estimate_awards (workspace_id uuid,estimate_id uuid);
    CREATE TEMP TABLE estimate_revisions (workspace_id uuid,estimate_record_id uuid,revision integer,snapshot jsonb);
    CREATE TEMP TABLE award_material_revisions (workspace_id uuid,estimate_id uuid);
    CREATE TEMP TABLE award_work_revisions (workspace_id uuid,estimate_record_id uuid,revision integer,snapshot jsonb);
    CREATE TEMP TABLE project_material_matches (workspace_id uuid,estimate_id uuid,line_key text,item_id uuid);
  `);
  const w1 = randomUUID(), w2 = randomUUID(), w3 = randomUUID();
  const configurations = new Map();
  for (const w of [w1,w2,w3]) {
    await client.query("INSERT INTO pg_temp.workspaces VALUES($1,$2)", [w,w === w3 ? "closed" : "active"]);
    const units = [randomUUID(), randomUUID(), randomUUID()];
    const categories = [randomUUID(),randomUUID(),randomUUID()];
    await client.query(`INSERT INTO pg_temp.inventory_units VALUES
      ($1,$2,'SHEET','Sheet',NULL),($1,$3,'EA','Each',NULL),($1,$4,'OLD','Old',now())`, [w,...units]);
    await client.query(`INSERT INTO pg_temp.inventory_categories VALUES
      ($1,$2,'Sheet Goods',NULL),($1,$3,'Hardware',NULL),($1,$4,'Old',now())`, [w,...categories]);
    configurations.set(w,{units,categories});
  }
  const cases = [];
  async function add(label, expected, options = {}) {
    const w = options.workspace || w1;
    const c = options.catalogId || randomUUID();
    const i = options.liveId || randomUUID();
    const sku = options.sku || label.toUpperCase();
    const name = options.name || "Material " + label;
    const unit = options.unit || "sheet";
    const category = options.category || "Sheet Goods";
    const {units,categories} = configurations.get(w);
    await client.query(`INSERT INTO pg_temp.estimate_material_catalog VALUES
      ($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN now() ELSE NULL END,$8::jsonb)`,
      [w,c,sku,name,category,unit,Boolean(options.archiveCatalog),options.hardwood ? "{}" : null]);
    if (!options.noLive) {
      await client.query(`INSERT INTO pg_temp.inventory_items VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [w,i,options.liveSku ?? sku,options.liveName ?? name,"INV-" + cases.length,
          categories[options.liveCategory ?? 0],units[options.liveUnit ?? 0],options.profile ? randomUUID() : null]);
      await client.query("INSERT INTO pg_temp.opossum_records VALUES($1,$2,$3)",
        [w,i, options.archiveLive ? "archived" : "active"]);
    }
    const entry = { label,expected,w,c,i:options.noLive ? null : i };
    cases.push(entry);
    return entry;
  }
  async function historical(source, item, group) {
    const e = randomUUID();
    const part = { category:"material", description:"Historic quote", unit:"sheet", sourceInventoryItemId:source.c };
    const line = group ? { category:"material",group:{parts:[part]} } : part;
    await client.query("INSERT INTO pg_temp.award_work_revisions VALUES($1,$2,1,$3::jsonb)",
      [source.w,e,JSON.stringify({lines:[line]})]);
    await client.query("INSERT INTO pg_temp.project_material_matches VALUES($1,$2,$3,$4)",
      [source.w,e,group ? "1.1" : "1",item.i]);
  }
  const good = await add("good","eligible",{sku:"SHARED",name:"Walnut  Plywood",
    liveSku:" shared ",liveName:"walnut plywood",unit:"SHEET"});
  const good2 = await add("good2","eligible",{workspace:w2,sku:"SHARED",catalogId:good.c});
  await historical(good,good,true);
  await add("only","catalog_only",{noLive:true});
  await add("same-name-different-sku","review_different_sku",{liveSku:"OTHER"});
  await add("same-name-different-unit","review_different_sku_unit",{liveSku:"OTHER-UNIT",liveUnit:1});
  await add("category","review_category",{liveCategory:1});
  await add("unit","review_unit",{liveUnit:1});
  await add("name","review_name",{liveName:"Different description"});
  await add("archived-catalog","archived_catalog",{archiveCatalog:true});
  await add("archived-live","review_inactive_inventory",{archiveLive:true});
  await add("archived-unit","review_inactive_configuration",{liveUnit:2});
  await add("profile","review_specification",{profile:true});
  await add("hardwood","review_specification",{hardwood:true});
  await add("closed","inactive_workspace",{workspace:w3});
  const historic = await add("historical","review_historical_match",{liveSku:"LEGACY"});
  await historical(historic,historic,true);
  const reverse = await add("reverse","review_historical_match");
  const alternative = await add("alternative","review_historical_match",{noLive:true});
  await historical(alternative,reverse,false);
  const collision = randomUUID();
  await add("collision","review_id_collision",{catalogId:collision,liveId:collision,liveSku:"DIFFERENT"});
  const sameId = randomUUID();
  const sharedId = await add("same-id","eligible",{catalogId:sameId,liveId:sameId});
  const otherId = randomUUID();
  await add("cross-id-catalog","review_id_collision",{catalogId:otherId,noLive:true});
  await add("cross-id-live","review_id_collision",{liveId:otherId});
  const checkSql = candidateSql().replaceAll("public.","pg_temp.");
  const {rows:preflight} = await client.query(checkSql);
  assert.equal(preflight.length,cases.length);
  for (const test of cases) {
    const got = preflight.find(r => r.workspace_id===test.w && r.catalog_id===test.c);
    assert.equal(got?.candidate_status,test.expected,test.label);
  }
  assert.equal(preflight.find(r=>r.workspace_id===w1&&r.catalog_id===good.c).has_award_match,true);
  const sources = ["workspaces","estimate_material_catalog","inventory_items","opossum_records",
    "inventory_units","inventory_categories","award_work_revisions","project_material_matches"];
  async function snapshot() {
    const s={};
    for (const table of sources) s[table]=(await client.query(
      `SELECT to_jsonb(t)::text AS row FROM pg_temp."${table}" t ORDER BY row`)).rows;
    return s;
  }
  const before=await snapshot();
  // Only execute the exact migration against the temporary fixture schema.
  const sql=fs.readFileSync(path.join(__dirname,"../database/migrations/077_material_identity_links.sql"),"utf8")
    .replaceAll("public.","pg_temp.");
  await execute(sql);
  const {rows:links}=await client.query("SELECT * FROM pg_temp.material_identity_links ORDER BY workspace_id,catalog_id");
  assert.equal(links.length,3);
  for (const test of [good,good2,sharedId]) {
    assert(links.some(l=>l.workspace_id===test.w&&l.catalog_id===test.c&&l.inventory_item_id===test.i),test.label);
  }
  assert.deepEqual(await snapshot(),before,"No source records may change");
  assert.deepEqual((await client.query("SELECT * FROM pg_temp.material_identity_candidates ORDER BY workspace_id,catalog_id")).rows,
    [...preflight].sort((a,b)=>a.workspace_id.localeCompare(b.workspace_id)||a.catalog_id.localeCompare(b.catalog_id)));
  async function rejects(sql,params,code) {
    await execute("SAVEPOINT guard_check");
    try {
      await assert.rejects(()=>client.query(sql,params),e=>[].concat(code).includes(e.code));
    } finally {
      await execute("ROLLBACK TO SAVEPOINT guard_check");
      await execute("RELEASE SAVEPOINT guard_check");
    }
  }
  await rejects("UPDATE pg_temp.material_identity_links SET inventory_item_id=inventory_item_id",[],"55000");
  await rejects("DELETE FROM pg_temp.material_identity_links",[],"55000");
  await rejects("TRUNCATE pg_temp.material_identity_links",[],"55000");
  await rejects("INSERT INTO pg_temp.material_identity_links(workspace_id,catalog_id,inventory_item_id) VALUES($1,$2,$3)",
    [good.w,good.c,good.i],"55000");
  // Test the independent key and FK protections on the disposable TEMP table.
  await execute("ALTER TABLE pg_temp.material_identity_links DISABLE TRIGGER material_identity_links_immutable");
  await rejects("INSERT INTO pg_temp.material_identity_links(workspace_id,catalog_id,inventory_item_id) VALUES($1,$2,$3)",
    [good.w,good.c,sharedId.i],"23505");
  await rejects("INSERT INTO pg_temp.material_identity_links(workspace_id,catalog_id,inventory_item_id) VALUES($1,$2,$3)",
    [alternative.w,alternative.c,good.i],"23505");
  await rejects("INSERT INTO pg_temp.material_identity_links(workspace_id,catalog_id,inventory_item_id) VALUES($1,$2,$3)",
    [alternative.w,alternative.c,good2.i],"23503");
  await execute("ALTER TABLE pg_temp.material_identity_links ENABLE TRIGGER material_identity_links_immutable");
  await rejects("DELETE FROM pg_temp.inventory_items WHERE record_id=$1",[good.i],["23503","23001"]);
  await rejects("DELETE FROM pg_temp.estimate_material_catalog WHERE workspace_id=$1 AND id=$2",[good.w,good.c],["23503","23001"]);
  assert.deepEqual(await snapshot(),before);
  console.log("PASS: " + cases.length + " fixture cases, grouped award evidence, workspace scope, unique pairs, lifecycle and immutable links; original rows unchanged.");
}

async function main() {
  if (process.argv.length!==2) throw Error("No arguments. This rehearsal always uses opossum_dev_migration_test.");
  const target=connectTarget(process.env.DATABASE_URL,true);
  const {Client}=require("pg");
  const client=new Client({connectionString:target.connectionString,connectionTimeoutMillis:5000});
  await client.connect();
  try {
    const {rows:[server]}=await client.query("SELECT current_database() AS db,inet_server_port() AS port");
    if(server.db!==target.database||Number(server.port)!==5432) throw Error("Unexpected rehearsal database.");
    await client.query("BEGIN");
    await testFixtures(client,sql=>client.query(sql));
  } finally {
    await client.query("ROLLBACK").catch(()=>{});
    await client.end();
  }
  console.log("PASS: Rehearsal rolled back. No real records written.");
}
if(require.main===module)main().catch(e=>{console.error("STOP:",e.message);process.exitCode=1;});
module.exports={testFixtures};
