"use strict";
// Operator-only read-only audit. Run from the OPSM review checkout.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const migration = "077_material_identity_links.sql";
const protectedTables = [
  "workspaces", "workspace_members", "opossum_records", "opossum_relationships",
  "opossum_audit_log", "inventory_categories", "inventory_units", "inventory_items",
  "inventory_lots", "inventory_warehouses", "inventory_locations",
  "inventory_material_profiles", "inventory_material_profile_versions", "inventory_stock_balances", "inventory_stock_movements",
  "inventory_stock_transfers", "inventory_stock_reversals", "inventory_item_stock_locations",
  "estimate_material_catalog", "estimate_material_history", "estimate_records",
  "estimate_line_items", "estimate_revisions", "estimate_awards", "award_material_revisions",
  "projects", "tasks", "project_material_matches", "project_material_reservations",
  "project_material_issues", "project_material_returns", "procurement_suppliers",
  "purchase_orders", "purchase_order_lines", "purchase_order_line_jobs",
  "purchase_order_receipts", "supplier_material_prices", "customer_change_events", "customer_change_receipts",
  "market_customers", "market_contacts", "market_opportunities",
  "market_estimate_links", "maker_component_work", "maker_task_routes", "people_shifts",
  "people_project_process_time", "knowledge_records", "knowledge_job_closeouts",
  "knowledge_material_closeouts", "knowledge_production_closeouts",
];

function parseArgs(args) {
  let test = false;
  let mode = "report";
  let file;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--migration-test" && !test) test = true;
    else if (["--snapshot", "--compare"].includes(args[i]) && mode === "report") {
      mode = args[i].slice(2);
      file = args[++i];
      if (!file || file.startsWith("--")) throw Error("Snapshot path required.");
      file = path.resolve(file);
    } else throw Error("Unexpected or repeated argument: " + args[i]);
  }
  return { test, mode, file };
}

function connectTarget(value, test) {
  if (!value) throw Error("DATABASE_URL is not configured.");
  let u;
  try { u = new URL(value); } catch { throw Error("Invalid database URL."); }
  if (!["postgres:", "postgresql:"].includes(u.protocol) ||
      !["localhost", "127.0.0.1"].includes(u.hostname) ||
      u.port !== "5432" || u.search || u.hash ||
      !(test ? ["/opossum_dev", "/opossum_dev_migration_test"] : ["/opossum_dev"]).includes(u.pathname)) {
    throw Error("Unexpected local database configuration. Audit stopped.");
  }
  const database = test ? "opossum_dev_migration_test" : "opossum_dev";
  u.pathname = "/" + database;
  return { database, connectionString: u.toString() };
}

function candidateSql() {
  const sql = fs.readFileSync(path.join(__dirname, "../database/migrations", migration), "utf8");
  const before = "-- BEGIN MATERIAL IDENTITY CANDIDATES";
  const after = "-- END MATERIAL IDENTITY CANDIDATES";
  if (sql.split(before).length !== 2 || sql.split(after).length !== 2) throw Error("Candidate query markers invalid.");
  const query = sql.split(before)[1].split(after)[0].trim();
  if (!query.startsWith("WITH catalog AS (")) throw Error("Unexpected candidate query.");
  return query;
}

function hashRows(rows) {
  const sha = crypto.createHash("sha256");
  for (const row of rows) sha.update(JSON.stringify(row) + "\n");
  return { count: rows.length, sha256: sha.digest("hex") };
}

function pairRows(rows) {
  return rows.map(r => [r.workspace_id, r.catalog_id, r.candidate_inventory_id || r.inventory_item_id])
    .sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

async function fingerprints(client) {
  const result = {};
  for (const table of protectedTables) {
    // Names are a fixed internal allowlist; only row hashes leave PostgreSQL.
    const { rows } = await client.query(
      `SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS digest
       FROM public."${table}" t ORDER BY digest`);
    result[table] = hashRows(rows.map(r => r.digest));
  }
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const target = connectTarget(process.env.DATABASE_URL, options.test);
  if (options.mode === "snapshot" && fs.existsSync(options.file)) {
    throw Error("Snapshot file already exists; choose a new path.");
  }
  const baseline = options.mode === "compare" ? JSON.parse(fs.readFileSync(options.file, "utf8")) : null;
  if (baseline && (baseline.format !== 1 || baseline.database !== target.database ||
      baseline.migration !== migration || !baseline.tables || !baseline.expectedPairs)) {
    throw Error("Snapshot is not for this database and migration.");
  }
  const { Client } = require("pg");
  const client = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  let snapshot;
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: [server] } = await client.query("SELECT current_database() AS db, inet_server_port() AS port");
    if (server.db !== target.database || Number(server.port) !== 5432) throw Error("Connected database target mismatch.");
    console.log("Database:", target.database);
    const { rows: versions } = await client.query("SELECT version,description FROM public.schema_migrations ORDER BY version");
    const known = versions.find(v => v.version === "077");
    const { rows: [objects] } = await client.query(`SELECT
      to_regclass('public.material_identity_links') IS NOT NULL AS links,
      to_regclass('public.material_identity_candidates') IS NOT NULL AS candidates`);
    if (Boolean(known) !== objects.links || objects.links !== objects.candidates ||
        (known && known.description !== migration)) throw Error("Migration 077 history/schema mismatch.");
    const installed = objects.links;
    if (options.mode === "snapshot" && installed) throw Error("Take the baseline before applying 077.");
    if (options.mode === "compare" && !installed) throw Error("Apply migration 077 before comparing.");
    console.log("Migration 077:", installed ? "applied" : "not applied");
    const query = installed ? "SELECT * FROM public.material_identity_candidates" : candidateSql();
    const { rows } = await client.query(query);
    const { rows: workspaces } = await client.query("SELECT id,name FROM public.workspaces");
    const names = new Map(workspaces.map(w => [w.id,w.name]));
    const { rows: links } = installed ? await client.query(`SELECT workspace_id,catalog_id,inventory_item_id,link_source
      FROM public.material_identity_links`) : { rows: [] };
    const linkMap = new Map(links.map(l => [l.workspace_id + ":" + l.catalog_id,l]));
    const status = r => {
      const existing = linkMap.get(r.workspace_id + ":" + r.catalog_id);
      if (!existing) return r.candidate_status;
      return r.candidate_status === "eligible" && existing.inventory_item_id === r.candidate_inventory_id
        ? "linked" : "linked_review_" + r.candidate_status;
    };
    const counts = new Map();
    for (const r of rows) {
      const key = r.workspace_id + ":" + status(r);
      const item = counts.get(key) || { workspace: names.get(r.workspace_id), status: status(r), materials: 0 };
      item.materials++;
      counts.set(key,item);
    }
    console.log("\n===== MATERIAL IDENTITY SUMMARY =====");
    console.table([...counts.values()].sort((a,b) => a.workspace.localeCompare(b.workspace) || a.status.localeCompare(b.status)));
    console.log("\n===== CANDIDATES AND REVIEW QUEUE =====");
    console.table(rows.filter(r => !["catalog_only","archived_catalog","inactive_workspace"].includes(status(r)))
      .map(r => ({ workspace: names.get(r.workspace_id), sku: r.catalog_sku, material: r.catalog_name,
        catalogUnit: r.catalog_unit, live: r.inventory_reference || "", liveSku: r.inventory_sku || "",
        liveUnit: r.unit_name || "", priorAwardMatch: r.has_award_match,
        alternatives: r.other_name_candidates.join("; "), status: status(r) })));
    const { rows: inventories } = await client.query(`SELECT i.workspace_id,i.record_id,i.reference_number,
      i.sku,i.name,r.lifecycle_status FROM public.inventory_items i JOIN public.opossum_records r
      ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)`);
    const eligible = rows.filter(r => r.candidate_status === "eligible");
    const pairedLive = new Set((installed ? links : eligible).map(r =>
      r.workspace_id + ":" + (r.inventory_item_id || r.candidate_inventory_id)));
    console.log("\n===== LIVE ITEMS WITHOUT A " + (installed ? "PERMANENT LINK" : "PROPOSED LINK") + " =====");
    console.table(inventories.filter(i => !pairedLive.has(i.workspace_id + ":" + i.record_id))
      .map(i => ({ workspace: names.get(i.workspace_id), reference: i.reference_number, sku: i.sku,
        name: i.name, lifecycle: i.lifecycle_status })));
    const expectedPairs = hashRows(pairRows(eligible));
    console.log("Strict eligible pairs:", eligible.length, "| Existing links:", links.length);
    if (options.mode !== "report") {
      console.log("Fingerprinting protected business tables (read only)...");
      const tables = await fingerprints(client);
      if (options.mode === "snapshot") {
        snapshot = { format: 1, database: target.database, migration, at: new Date().toISOString(),
          expectedPairs, tables };
      } else {
        const actualPairs = hashRows(pairRows(links));
        const failures = [];
        for (const [table,value] of Object.entries(tables)) {
          if (JSON.stringify(value) !== JSON.stringify(baseline.tables[table])) failures.push(table);
        }
        if (JSON.stringify(actualPairs) !== JSON.stringify(baseline.expectedPairs))
          failures.push("material_identity_links do not match reviewed preflight");
        if (JSON.stringify(actualPairs) !== JSON.stringify(expectedPairs))
          failures.push("material_identity_links differ from current strict eligibility");
        if (links.some(l => l.link_source !== "baseline_reconciliation")) failures.push("unexpected link source");
        if (failures.length) {
          console.error("FAIL: Differences found:", failures.join(", "));
          throw Error("Baseline comparison failed. Stop and review before proceeding.");
        }
        console.log("PASS: Exact reviewed identity pairs linked and all " + protectedTables.length +
          " protected business table fingerprints unchanged.");
      }
    }
    await client.query("ROLLBACK");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
  if (snapshot) {
    fs.writeFileSync(options.file, JSON.stringify(snapshot,null,2) + "\n", { flag: "wx", mode: 0o600 });
    console.log("Baseline fingerprint file:", options.file);
  }
  console.log("PASS: Read-only audit complete. No database records changed.");
}

if (require.main === module) {
  main().catch(error => { console.error("STOP:", error.message); process.exitCode=1; });
}
module.exports = { parseArgs, connectTarget, candidateSql, pairRows, hashRows, protectedTables };
