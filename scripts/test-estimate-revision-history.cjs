const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const ts = require("typescript");
const next = require("next/server");

require("@next/env").loadEnvConfig(process.cwd(), true);

function loadRoute(client, userId, filename = "src/app/api/estimates/route.ts") {
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const dependencies = new Map([
    ["next/server", next],
    ["@/lib/auth/sessionCookies", { getSessionCookie: async () => "fixture" }],
    ["@/lib/auth/sessionService", { validateSession: async () => ({ id: userId, user: { id: userId } }) }],
    ["@/lib/authorization/workspaceAccess", {
      getWorkspaceAccess: async () => ({ role: "manager" }), hasWorkspaceRole: async () => true
    }],
    ["@/lib/authorization/transactionAccess", {
      requireTransactionAccess: async () => {}, TransactionAccessError: class extends Error {}
    }],
    ["@/lib/db", { db: client }],
    ["@/lib/database", { withTransaction: async work => work(client) }]
  ]);
  const route = {};
  new Function("require", "exports", compiled)(name => {
    assert.ok(dependencies.has(name), "Unexpected dependency: " + name);
    return dependencies.get(name);
  }, route);
  return route;
}

async function run() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.port, "5432");
  assert.equal(url.pathname, "/opossum_dev");
  url.pathname = "/opossum_dev_migration_test";
  const client = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const target = await client.query("SELECT current_database() AS db, host(inet_server_addr()) AS host, inet_server_port() AS port, current_user AS role");
    assert.equal(target.rows[0].db, "opossum_dev_migration_test");
    assert.ok(["127.0.0.1", "::1"].includes(target.rows[0].host));
    assert.equal(target.rows[0].port, 5432);
    assert.equal(target.rows[0].role, "opossum_dev_user");
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '60s'");
    await client.query("SELECT pg_advisory_xact_lock(20261029, 1)");
    const baseline = await client.query("SELECT max(version) AS version FROM public.schema_migrations");
    assert.equal(baseline.rows[0].version, "027", "Expected migration 027 baseline");
    for (const name of ["028_inventory_configuration_management.sql", "029_estimates.sql", "030_estimate_revision_history.sql", "031_estimate_shop_labor.sql", "032_workspace_labor_rates.sql", "033_standalone_estimates.sql", "034_custom_labor_processes.sql", "035_estimate_groups.sql"]) {
      await client.query(fs.readFileSync(path.join("database/migrations", name), "utf8"));
    }

    const workspaceId = randomUUID();
    const actor = randomUUID();
    await client.query("INSERT INTO public.workspaces (id,name,slug) VALUES ($1,'Estimate QA',$2)", [workspaceId, "qa-" + workspaceId]);
    await client.query("INSERT INTO public.users (id,email,display_name) VALUES ($1,$2,'QA owner')", [actor, actor + "@example.invalid"]);
    await client.query("INSERT INTO public.workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'owner')", [workspaceId, actor]);
    const project = await client.query("INSERT INTO public.opossum_records (workspace_id,module_key,record_type,created_by) VALUES ($1,'projects','project',$2) RETURNING id", [workspaceId, actor]);
    const projectId = project.rows[0].id;
    await client.query("INSERT INTO public.projects (record_id,workspace_id,reference_number,name,owner_user_id,project_value) VALUES ($1,$2,$3,'QA millwork',$4,1000)", [projectId, workspaceId, "QA-" + projectId.slice(0, 20), actor]);

    const route = loadRoute(client, actor);
    const origin = "http://localhost:3000";
    const endpoint = origin + "/api/estimates";
    async function save(method, quantity, unitCost, extra = {}) {
      const body = { workspaceId, projectId, title: "QA labor", status: "draft",
        overheadPercent: "10", markupPercent: "20", ...extra,
        lines: [{ category: "labor", description: "Shop labor", unit: "hr", quantity, unitCost,
          shopProcess: "Sanding", workQuantity: method === "POST" ? "36" : "48", workUnit: "sq ft" }] };
      const response = await route[method](new next.NextRequest(endpoint, {
        method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body)
      }));
      const json = await response.json();
      assert.equal(response.status, method === "POST" ? 201 : 200, JSON.stringify(json));
      return json.estimate;
    }
    if (process.argv.includes("--award")) {
      const filename = "database/migrations/037_estimate_awards.sql";
      await client.query(fs.readFileSync(filename, "utf8"));
      const original = await save("POST", "10", "25.00", { projectId: null });
      const later = await save("PATCH", "6", "50.00", { estimateId: original.id, expectedRevision: original.revision });
      async function revisionPrice(revision) {
        const query = new URLSearchParams({ workspaceId, estimateId: original.id, revision });
        const response = await route.GET(new next.NextRequest(endpoint + "?" + query));
        assert.equal(response.status, 200);
        return Number((await response.json()).estimate.estimatedPrice);
      }
      const acceptedPrice = await revisionPrice(original.revision);
      assert.ok(Number.isFinite(acceptedPrice));
      assert.notEqual(acceptedPrice, await revisionPrice(later.revision));
      const awards = loadRoute(client, actor, "src/app/api/estimates/awards/route.ts");
      const awardEndpoint = endpoint + "/awards";
      const data = { workspaceId, projectId, estimateId: original.id, revision: original.revision };
      async function postAward(fields, status) {
        const response = await awards.POST(new next.NextRequest(awardEndpoint, {
          method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(fields)
        }));
        const json = await response.json();
        assert.equal(response.status, status, JSON.stringify(json));
      }
      await postAward({ ...data, projectId: randomUUID() }, 404);
      await postAward({ ...data, revision: "999" }, 404);
      await client.query("UPDATE public.projects SET project_value = NULL WHERE record_id=$1", [projectId]);
      async function projectValue(id) {
        const result = await client.query("SELECT project_value::text FROM public.projects WHERE record_id=$1", [id]);
        return result.rows[0].project_value;
      }
      await postAward(data, 200);
      assert.equal(await projectValue(projectId), null);
      await client.query(fs.readFileSync("database/migrations/038_estimate_award_project_value.sql", "utf8"));
      assert.equal(Number(await projectValue(projectId)), acceptedPrice);
      await postAward(data, 200);
      await postAward({ ...data, revision: later.revision }, 409);
      const query = new URLSearchParams({ workspaceId, projectId });
      const response = await awards.GET(new next.NextRequest(awardEndpoint + "?" + query));
      const result = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result));
      assert.equal(result.awards.length, 1);
      assert.equal(result.awards[0].revision, original.revision);
      assert.equal(Number(result.awards[0].price), acceptedPrice);
      const events = await client.query(
        "SELECT count(*)::int AS total FROM public.opossum_audit_log WHERE workspace_id=$1 AND record_id=$2 AND action='estimate.awarded'",
        [workspaceId, original.id]
      );
      assert.equal(events.rows[0].total, 1);
      const extraEstimate = await save("POST", "4", "50.00", { projectId: null });
      await postAward({ ...data, estimateId: extraEstimate.id, revision: extraEstimate.revision }, 200);
      assert.equal(Number(await projectValue(projectId)), acceptedPrice);

      const secondProject = await client.query(
        "INSERT INTO public.opossum_records (workspace_id,module_key,record_type,created_by) VALUES ($1,'projects','project',$2) RETURNING id",
        [workspaceId, actor]
      );
      const blankProjectId = secondProject.rows[0].id;
      await client.query(
        "INSERT INTO public.projects (record_id,workspace_id,reference_number,name,owner_user_id) VALUES ($1,$2,$3,'Blank project value',$4)",
        [blankProjectId, workspaceId, "QA-" + blankProjectId.slice(0, 20), actor]
      );
      const newEstimate = await save("POST", "10", "25.00", { projectId: null });
      await postAward({ ...data, projectId: blankProjectId, estimateId: newEstimate.id, revision: newEstimate.revision }, 200);
      assert.equal(Number(await projectValue(blankProjectId)), acceptedPrice);
      console.log("PASS: Existing and new first awards fill blank Project Value from the accepted revision.");

      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      console.log("PASS: Exact revision awarded, displayed on project, and protected against duplicate or conflicting submissions.");
      return;
    }
    if (process.argv.includes("--actual-labor")) {
      await client.query(fs.readFileSync("database/migrations/036_estimate_actual_labor.sql","utf8"));
      const estimate = await save("POST","10","25.00");
      const standalone = await save("POST","10","25.00",{projectId:null});
      const time = loadRoute(client,actor,"src/app/api/estimates/time/route.ts");
      await require("./check-estimate-actual-labor.cjs")({time, next, origin, workspaceId, estimate, standalone, client});
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      return;
    }
    if (process.argv.includes("--estimate-groups")) {
      await require("./check-estimate-groups.cjs")({ route, next, origin, workspaceId });
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      return;
    }
    if (process.argv.includes("--pre-award")) {
      const countProjects = async () => (await client.query(
        "SELECT count(*) FROM public.projects WHERE workspace_id = $1", [workspaceId]
      )).rows[0].count;
      const before = await countProjects();
      const standalone = await save("POST", "10", "25.00", { projectId: null });
      const estimateId = standalone.id;
      const list = await route.GET(new next.NextRequest(endpoint + "?" + new URLSearchParams({ workspaceId })));
      assert.equal(list.status, 200);
      assert.ok((await list.json()).estimates.some(row => row.id === estimateId && row.projectId === null));
      await save("PATCH", "5", "50.00", { estimateId, expectedRevision: "1", projectId: undefined });
      assert.equal(await countProjects(), before);
      const links = async () => (await client.query(
        "SELECT target_record_id FROM public.opossum_relationships WHERE workspace_id=$1 AND source_record_id=$2 AND relationship_type='estimated_for'",
        [workspaceId, estimateId]
      )).rows.map(row => row.target_record_id);
      assert.deepEqual(await links(), []);
      await save("PATCH", "5", "50.00", { estimateId, expectedRevision: "2", projectId });
      await save("PATCH", "5", "50.00", { estimateId, expectedRevision: "3", projectId: undefined });
      assert.deepEqual(await links(), [projectId]);
      for (const [revision, expected] of [["1", null], ["2", null], ["3", projectId], ["4", projectId]]) {
        const params = new URLSearchParams({ workspaceId, estimateId, revision });
        const response = await route.GET(new next.NextRequest(endpoint + "?" + params));
        assert.equal(response.status, 200);
        assert.equal((await response.json()).estimate.projectId, expected);
      }
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      console.log("PASS: Pre-award estimate created, listed and revised without a project. Later linking preserved the original revisions.");
      return;
    }
    if (process.argv.includes("--labor-settings")) {
      await require("./check-estimate-labor-settings.cjs")({ route, next, origin, workspaceId, projectId });
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      return;
    }
    const created = await save("POST", "10", "25.00");
    await save("PATCH", "5", "50.00", { estimateId: created.id, expectedRevision: created.revision });
    for (const [revision, quantity, cost] of [["1", 10, "25.00"], ["2", 5, "50.00"]]) {
      const params = new URLSearchParams({ workspaceId, estimateId: created.id, revision });
      const response = await route.GET(new next.NextRequest(endpoint + "?" + params));
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      const quote = body.estimate;
      assert.equal(quote.revision, revision);
      assert.equal(quote.projectId, projectId);
      assert.equal(quote.lines.length, 1);
      assert.equal(Number(quote.lines[0].quantity), quantity);
      assert.equal(quote.lines[0].unitCost, cost);
      assert.equal(quote.lines[0].shopProcess, "Sanding");
      assert.equal(Number(quote.lines[0].workQuantity), revision === "1" ? 36 : 48);
      assert.equal(quote.lines[0].workUnit, "sq ft");
      assert.equal(quote.estimatedPrice, "330.00");
      console.log("PASS: Reopened revision", revision, "with", quantity, "hours at", cost, "and price 330.00.");
    }

    async function checkReference(id, expected) {
      const result = await client.query(
        "SELECT reference_number FROM public.estimate_records WHERE workspace_id=$1 AND record_id=$2",
        [workspaceId, id]
      );
      assert.equal(result.rows[0]?.reference_number, expected);
      console.log("PASS: Saved estimate reference", expected);
    }

    await checkReference(created.id, "EST-00001");
    // This sequence was created by migration 029 inside this test transaction.
    await client.query("ALTER SEQUENCE public.opossum_estimate_reference_seq RESTART WITH 99999");
    const lastFiveDigits = await save("POST", "1", "25.00");
    const firstSixDigits = await save("POST", "1", "25.00");
    await checkReference(lastFiveDigits.id, "EST-99999");
    await checkReference(firstSixDigits.id, "EST-100000");
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
  } finally {
    try { await client.query("ROLLBACK"); } finally { await client.end(); }
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
