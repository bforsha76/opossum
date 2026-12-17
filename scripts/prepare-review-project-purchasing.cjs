const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { loadEnvConfig } = require("@next/env");
const { Client } = require("pg");

const reviewDatabase = "opossum_dev_migration_test";
const migrations = [
  "042_issue_project_materials.sql",
  "043_return_project_materials.sql",
  "046_supplier_purchase_orders.sql",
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

  "048_people_shift_clock.sql",
  "049_people_project_labor.sql",
  "052_project_internal_labor_cost.sql",
  "068_customer_change_orders.sql",
  "069_customer_change_handoffs.sql",
  "070_customer_work_plan.sql",
];

async function prepare() {
  const args = process.argv.slice(2);
  assert.ok(args.length === 1 && ["--dry-run", "--apply"].includes(args[0]), "Use --dry-run or --apply.");
  const dryRun = args[0] === "--dry-run";
  const branch = execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
  assert.equal(branch, "review/allocation-start", "Run from the allocation review branch.");
  loadEnvConfig(process.cwd(), true);
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(["postgres:", "postgresql:"].includes(url.protocol));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  assert.equal(url.port || "5432", "5432");
  assert.ok(["/opossum_dev", "/" + reviewDatabase].includes(url.pathname));
  assert.equal(url.search, "", "Use a local PostgreSQL URL without connection overrides.");
  url.pathname = "/" + reviewDatabase;

  const client = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT current_database() AS name,host(inet_server_addr()) AS address,inet_server_port() AS port"
    );
    assert.equal(rows[0].name, reviewDatabase);
    assert.ok(["127.0.0.1", "::1"].includes(rows[0].address) && rows[0].port === 5432);
    await client.query("BEGIN");
    await client.query("LOCK TABLE public.schema_migrations IN SHARE ROW EXCLUSIVE MODE");
    const history = await client.query("SELECT version::text,description FROM public.schema_migrations");
    const applied = new Map(history.rows.map(({ version, description }) => [version, description]));
    for (const version of ["037", "039", "040", "041"]) {
      assert.ok(applied.has(version), "Review database needs migration " + version + ".");
    }
    for (const filename of migrations) {
      const version = filename.slice(0, 3);
      if (applied.has(version)) {
        assert.equal(applied.get(version), filename, "Unexpected migration at version " + version + ".");
        console.log("Already applied " + filename);
        continue;
      }
      await client.query(readFileSync(resolve("database", "migrations", filename), "utf8"));
      await client.query("INSERT INTO public.schema_migrations (version,description) VALUES ($1,$2)",
        [version, filename]);
      console.log("Validated " + filename);
    }
    await client.query(dryRun ? "ROLLBACK" : "COMMIT");
    console.log(dryRun ? "PASS: Dry run rolled back in " + reviewDatabase : "PASS: Purchasing schema applied in " + reviewDatabase);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

prepare().catch((error) => {
  if (error instanceof assert.AssertionError) console.error(error.message);
  else console.error("Review migration failed", error.code, error.message, error.where ?? "");
  process.exitCode = 1;
});
// Engineering match 062

// Workspace material catalog 063

// OPOSSUM supplier corrections 064

// OPOSSUM post-award materials 065

// OPOSSUM production closeout 066

// OPOSSUM reviewed time closeout v1

// OPOSSUM customer change orders 068

// OPOSSUM ordered change migrations 068-070 v2
