import assert from "node:assert/strict";

import {
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";

import pg from "pg";

import { chromium } from "playwright";

import { expect } from "@playwright/test";

const baseURL = "http://127.0.0.1:3001";

const fixtureId = (group, number) =>

  "a0500000-0000-4000-8000-" +

  String(group).padStart(4, "0") +

  String(number).padStart(8, "0");

const workspaceId = fixtureId(1, 1);

const ownerId = fixtureId(2, 1);

const adminId = fixtureId(2, 2);

const projectA1 = fixtureId(3, 1);

const projectA2 = fixtureId(3, 2);

const projectA3 = fixtureId(3, 3);

const projectA4 = fixtureId(3, 4);

const archivedLinkKnowledgeId = fixtureId(4, 1);

const runId = randomUUID();

const title = `QA Browser Knowledge ${runId}`;

const initialDescription =
  "Browser regression: initial Knowledge creation.";

const editedDescription =
  "Browser regression: active relationship replacement.";

const clearedDescription =
  "Browser regression: active relationships intentionally cleared.";

const db = new pg.Client({

  host: "127.0.0.1",

  port: 5432,

  database: "opossum_dev_knowledge_test",

  user: "opossum_dev_user",

  password: process.env.PGPASSWORD,

  application_name: "opossum-browser-relationship-regression",

  connectionTimeoutMillis: 5000,

  statement_timeout: 30000,

  lock_timeout: 15000,

});

const sessionIds = [];

const runtimeErrors = [];

const unexpectedMutations = [];

let connected = false;

let verifiedDatabase = false;

let browser;

let knowledgeId;

let baseline;

let checks = 0;

let completed = false;

function pass(message) {

  checks++;

  console.log(`PASS ${checks}: ${message}`);

}

const baselineCounts = {

  workspaces: 2,

  users: 8,

  workspace_members: 8,

  user_sessions: 10,

  opossum_records: 14,

  opossum_core_identity_registry: 14,

  projects: 5,

  project_members: 5,

  knowledge_records: 9,

  opossum_relationships: 10,

  opossum_audit_log: 36,

  project_purge_authorizations: 0,

};

const tables = Object.keys(baselineCounts);

async function snapshot(table) {

  assert.ok(tables.includes(table));

  const response = await db.query(`

    SELECT to_jsonb(t) AS row

    FROM public.${table} t

    ORDER BY to_jsonb(t)::text COLLATE "C"

  `);

  return response.rows.map((item) => item.row);

}

async function snapshotDatabase() {

  const result = {};

  for (const table of tables) {

    result[table] = await snapshot(table);

  }

  return result;

}

async function getKnowledgeRecord(id) {

  const result = await db.query(`

    SELECT to_jsonb(k) AS row

    FROM public.knowledge_records k

    WHERE k.record_id = $1

      AND k.workspace_id = $2

  `, [id, workspaceId]);

  assert.equal(result.rowCount, 1);

  return result.rows[0].row;

}

async function getRelationships(id) {

  const result = await db.query(`

    SELECT to_jsonb(rel) AS row

    FROM public.opossum_relationships rel

    WHERE rel.workspace_id = $1

      AND rel.source_record_id = $2

      AND rel.relationship_type = 'related_to'

    ORDER BY rel.target_record_id

  `, [workspaceId, id]);

  return result.rows.map((item) => item.row);

}

function assertTargets(relationships, expected) {

  assert.deepEqual(

    relationships.map(
      (item) => item.target_record_id
    ).sort(),

    [...expected].sort()

  );

}

async function createContext(userId) {

  assert.ok(verifiedDatabase);

  const id = randomUUID();

  const token = randomBytes(32).toString("base64url");

  const tokenHash = createHash("sha256")

    .update(token)

    .digest("hex");

  sessionIds.push(id);

  await db.query(`

    INSERT INTO public.user_sessions (

      id,

      user_id,

      token_hash,

      expires_at

    )

    VALUES (

      $1,

      $2,

      $3,

      clock_timestamp() + interval '2 hours'

    )

  `, [id, userId, tokenHash]);

  const context = await browser.newContext({

    baseURL,

    serviceWorkers: "block",

  });

  await context.addCookies([{

    name: "opossum_session",

    value: token,

    url: baseURL,

    httpOnly: true,

    sameSite: "Lax",

    secure: false,

  }]);

  await context.route("**/*", async (route) => {

    const request = route.request();

    const url = new URL(request.url());

    if (url.origin !== baseURL) {

      await route.abort();

      return;

    }

    const method = request.method();

    if (

      ["POST", "PATCH", "PUT", "DELETE"].includes(method) &&

      url.pathname.startsWith("/api/")

    ) {

      if (

        url.pathname !== "/api/knowledge" ||

        !["POST", "PATCH"].includes(method)

      ) {

        unexpectedMutations.push(
          `${method} ${url.pathname}`
        );

        await route.abort();

        return;

      }

    }

    await route.continue();

  });

  return context;

}

async function openKnowledge(context) {

  const page = await context.newPage();

  page.on("pageerror", (error) => {

    runtimeErrors.push(error.message);

  });

  const knowledgeResponse = page.waitForResponse(

    (response) => {

      const url = new URL(response.url());

      return (

        url.pathname === "/api/knowledge" &&

        response.request().method() === "GET" &&

        url.searchParams.get("workspaceId") === workspaceId

      );

    },

    { timeout: 60000 }

  );

  const projectsResponse = page.waitForResponse(

    (response) => {

      const url = new URL(response.url());

      return (

        url.pathname === "/api/projects" &&

        response.request().method() === "GET" &&

        url.searchParams.get("workspaceId") === workspaceId

      );

    },

    { timeout: 60000 }

  );

  const [knowledge, projects] = await Promise.all([

    knowledgeResponse,

    projectsResponse,

    page.goto("/knowledge", {

      waitUntil: "domcontentloaded",

      timeout: 60000,

    }),

  ]);

  assert.equal(knowledge.status(), 200);

  assert.equal(projects.status(), 200);

  assert.equal(

    (await knowledge.json()).workspaceId,

    workspaceId

  );

  assert.equal(

    (await projects.json()).workspaceId,

    workspaceId

  );

  await expect(

    page.getByRole("button", {

      name: "Save Knowledge Record",

      exact: true,

    })

  ).toBeEnabled({ timeout: 30000 });

  return page;

}

function checkbox(page, name) {

  return page.getByRole("checkbox", {

    name,

    exact: true,

  });

}

function card(page, id) {

  return page.locator(
    `#knowledge-record-${id}`
  );

}

function button(page, name) {

  return page.getByRole("button", {

    name,

    exact: true,

  });

}

async function assertSelectionCount(page, count) {

  await expect(

    page.getByText(

      `${count} / 100 Projects selected`,

      { exact: true }

    )

  ).toBeVisible();

}

async function submit(

  page,

  method,

  expectedIds,

  expectedStatus,

  expectedKnowledgeId

) {

  const requests = [];

  const collect = (request) => {

    const url = new URL(request.url());

    if (

      url.pathname === "/api/knowledge" &&

      request.method() === method

    ) {

      requests.push(request);

    }

  };

  page.on("request", collect);

  try {

    const responsePromise = page.waitForResponse(

      (response) =>

        new URL(response.url()).pathname === "/api/knowledge" &&

        response.request().method() === method,

      { timeout: 60000 }

    );

    const refreshPromise = page.waitForResponse(

      (response) =>

        new URL(response.url()).pathname === "/api/knowledge" &&

        response.request().method() === "GET",

      { timeout: 60000 }

    );

    const [response, refresh] = await Promise.all([

      responsePromise,

      refreshPromise,

      button(

        page,

        method === "POST"

          ? "Save Knowledge Record"

          : "Update Knowledge Record"

      ).click(),

    ]);

    assert.equal(

      response.status(),

      expectedStatus,

      `Unexpected ${method} response status`

    );

    assert.equal(refresh.status(), 200);

    const payload = response.request().postDataJSON();

    assert.equal(payload.workspaceId, workspaceId);

    assert.deepEqual(

      [...payload.projectIds].sort(),

      [...expectedIds].sort()

    );

    if (method === "PATCH") {

      assert.equal(

        payload.knowledgeId,

        expectedKnowledgeId

      );

      assert.match(

        payload.expectedEditToken,

        /^[0-9a-f]{64}$/

      );

    }

    await expect(

      button(page, "Save Knowledge Record")

    ).toBeEnabled({ timeout: 30000 });

    assert.equal(

      requests.length,

      1,

      "Expected exactly one browser mutation request."

    );

    return await response.json();

  } finally {

    page.off("request", collect);

  }

}

async function confirmAction(page, label, accept, pattern) {

  const dialogPromise = page.waitForEvent(

    "dialog",

    { timeout: 10000 }

  ).then(async (dialog) => {

    try {

      assert.equal(dialog.type(), "confirm");

      assert.match(dialog.message(), pattern);

    } finally {

      if (accept) {

        await dialog.accept();

      } else {

        await dialog.dismiss();

      }

    }

  });

  await Promise.all([

    dialogPromise,

    button(page, label).click(),

  ]);

}

try {

  assert.ok(process.env.PGPASSWORD);

  await db.connect();

  connected = true;

  const identity = await db.query(`

    SELECT

      current_database() AS database,

      current_user AS username,

      host(inet_server_addr()) AS host,

      inet_server_port() AS port,

      (

        SELECT max(version)

        FROM public.schema_migrations

      ) AS migration

  `);

  assert.deepEqual(identity.rows[0], {

    database: "opossum_dev_knowledge_test",

    username: "opossum_dev_user",

    host: "127.0.0.1",

    port: 5432,

    migration: "027",

  });

  verifiedDatabase = true;

  await db.query("SET TIME ZONE 'UTC'");

  pass("Dedicated test database verified.");

  baseline = await snapshotDatabase();

  for (const [table, count] of Object.entries(baselineCounts)) {

    assert.equal(

      baseline[table].length,

      count,

      `Unexpected baseline: ${table}`

    );

  }

  pass("Original database baseline verified.");

  const archivedBaseline = await getRelationships(

    archivedLinkKnowledgeId

  );

  assertTargets(

    archivedBaseline,

    [projectA4]

  );

  const archivedProject = await db.query(`

    SELECT lifecycle_status

    FROM public.opossum_records

    WHERE id = $1

      AND workspace_id = $2

  `, [projectA4, workspaceId]);

  assert.equal(

    archivedProject.rows[0]?.lifecycle_status,

    "archived"

  );

  pass("Archived historical relationship fixture verified.");

  console.log(`Regression run ID: ${runId}`);

  console.log(`Synthetic record title: ${title}`);

  browser = await chromium.launch({

    channel: "chrome",

    headless: true,

    timeout: 30000,

  });

  const owner = await createContext(ownerId);

  const admin = await createContext(adminId);

  const ownerPage = await openKnowledge(owner);

  pass("Owner authenticated browser ready.");

  // ========================================================
  // TRANSACTION 1: CREATE WITH TWO ACTIVE RELATIONSHIPS
  // ========================================================

  console.log("\n===== CREATE KNOWLEDGE WITH A1 AND A2 =====");

  await expect(

    checkbox(ownerPage, "QA Project A4")

  ).toHaveCount(0);

  await expect(

    checkbox(ownerPage, "QA Project B1")

  ).toHaveCount(0);

  pass("Archived and external Projects excluded from selector.");

  await ownerPage.locator("#knowledge-title").fill(title);

  await ownerPage.locator("#knowledge-category")

    .selectOption("Other");

  await ownerPage.locator("#knowledge-description")

    .fill(initialDescription);

  await ownerPage.locator("#knowledge-tags")

    .fill("qa, browser, relationship, qa");

  await checkbox(ownerPage, "QA Project A1").check();

  await checkbox(ownerPage, "QA Project A2").check();

  await assertSelectionCount(ownerPage, 2);

  pass("Two Projects selected through browser controls.");

  await submit(

    ownerPage,

    "POST",

    [projectA1, projectA2],

    201

  );

  pass("Browser submitted exactly one valid creation request.");

  const created = await db.query(`

    SELECT record_id

    FROM public.knowledge_records

    WHERE workspace_id = $1

      AND title = $2

  `, [workspaceId, title]);

  assert.equal(created.rowCount, 1);

  knowledgeId = created.rows[0].record_id;

  console.log(`Created Knowledge ID: ${knowledgeId}`);

  const createdRecord = await getKnowledgeRecord(knowledgeId);

  assert.equal(createdRecord.title, title);

  assert.equal(createdRecord.description, initialDescription);

  assert.equal(createdRecord.category, "Other");

  assert.deepEqual(

    [...createdRecord.tags].sort(),

    ["browser", "qa", "relationship"]

  );

  pass("Knowledge fields persisted and duplicate tags normalized.");

  const initialLinks = await getRelationships(knowledgeId);

  assertTargets(initialLinks, [projectA1, projectA2]);

  pass("Exactly two active relationships persisted.");

  const initialA2 = initialLinks.find(

    (item) => item.target_record_id === projectA2

  );

  assert.ok(initialA2);

  const core = await db.query(`

    SELECT lifecycle_status, workspace_id

    FROM public.opossum_records

    WHERE id = $1

  `, [knowledgeId]);

  assert.equal(core.rowCount, 1);

  assert.equal(core.rows[0].workspace_id, workspaceId);

  assert.equal(core.rows[0].lifecycle_status, "active");

  pass("Associated active CORE record verified.");

  const recordCard = card(ownerPage, knowledgeId);

  await expect(recordCard).toBeVisible();

  await expect(recordCard).toContainText("QA Project A1");

  await expect(recordCard).toContainText("QA Project A2");

  pass("Saved record card displays both Project associations.");

  // ========================================================
  // TRANSACTION 2: PERSISTENCE AFTER RELOAD
  // ========================================================

  console.log("\n===== BROWSER RELOAD PERSISTENCE =====");

  await ownerPage.reload({

    waitUntil: "domcontentloaded",

    timeout: 60000,

  });

  await expect(recordCard).toBeVisible({ timeout: 30000 });

  await expect(recordCard).toContainText("QA Project A1");

  await expect(recordCard).toContainText("QA Project A2");

  pass("Knowledge and associations persist after browser reload.");

  // ========================================================
  // TRANSACTION 3: ADMIN REPLACES A1 WITH A3
  // ========================================================

  console.log("\n===== REPLACE A1 WITH A3 =====");

  const adminPage = await openKnowledge(admin);

  await card(adminPage, knowledgeId)

    .getByRole("button", {

      name: "Edit",

      exact: true,

    }).click();

  await expect(

    adminPage.getByRole("heading", {

      name: "Edit Knowledge Record",

      exact: true,

    })

  ).toBeVisible();

  await expect(

    checkbox(adminPage, "QA Project A1")

  ).toBeChecked();

  await expect(

    checkbox(adminPage, "QA Project A2")

  ).toBeChecked();

  await expect(

    checkbox(adminPage, "QA Project A3")

  ).not.toBeChecked();

  pass("Existing relationships automatically populated during editing.");

  await checkbox(adminPage, "QA Project A1").uncheck();

  await checkbox(adminPage, "QA Project A3").check();

  await adminPage.locator("#knowledge-description")

    .fill(editedDescription);

  await assertSelectionCount(adminPage, 2);

  assert.deepEqual(

    await getRelationships(knowledgeId),

    initialLinks

  );

  pass("Unsaved selection changes do not modify the database.");

  await submit(

    adminPage,

    "PATCH",

    [projectA2, projectA3],

    200,

    knowledgeId

  );

  pass("Administrator submitted one valid edit-token PATCH.");

  const replacedLinks = await getRelationships(knowledgeId);

  assertTargets(

    replacedLinks,

    [projectA2, projectA3]

  );

  pass("A1 removed and A3 created.");

  const retainedA2 = replacedLinks.find(

    (item) => item.target_record_id === projectA2

  );

  assert.deepEqual(

    retainedA2,

    initialA2

  );

  pass("Retained A2 relationship identity and exact timestamps unchanged.");

  assert.equal(

    (await getKnowledgeRecord(knowledgeId)).description,

    editedDescription

  );

  pass("Edited Knowledge description persisted.");

  await expect(

    card(adminPage, knowledgeId)

  ).toContainText("QA Project A3");

  await expect(

    card(adminPage, knowledgeId)

  ).not.toContainText("QA Project A1");

  pass("Record card displays refreshed authoritative associations.");

  // ========================================================
  // TRANSACTION 4: INTENTIONAL EMPTY SELECTION
  // ========================================================

  console.log("\n===== CLEAR ACTIVE RELATIONSHIPS =====");

  await card(adminPage, knowledgeId)

    .getByRole("button", {

      name: "Edit",

      exact: true,

    }).click();

  await assertSelectionCount(adminPage, 2);

  await confirmAction(

    adminPage,

    "Clear Selections",

    false,

    /Clear all current Project selections/

  );

  await assertSelectionCount(adminPage, 2);

  pass("Declined clear confirmation preserves selections.");

  await confirmAction(

    adminPage,

    "Clear Selections",

    true,

    /Clear all current Project selections/

  );

  await assertSelectionCount(adminPage, 0);

  assert.deepEqual(

    await getRelationships(knowledgeId),

    replacedLinks

  );

  pass("Confirmed clear changes only the unsaved draft.");

  await adminPage.locator("#knowledge-description")

    .fill(clearedDescription);

  await submit(

    adminPage,

    "PATCH",

    [],

    200,

    knowledgeId

  );

  assertTargets(

    await getRelationships(knowledgeId),

    []

  );

  pass("Explicit empty selection removes all active relationships.");

  await expect(

    card(adminPage, knowledgeId)

  ).not.toContainText("Related Projects:");

  pass("Record card no longer displays removed associations.");

  // ========================================================
  // TRANSACTION 5: ARCHIVED RELATIONSHIP PRESERVATION
  // ========================================================

  console.log("\n===== PRESERVE ARCHIVED HISTORICAL RELATIONSHIP =====");

  const archivedDescription =

    `Browser historical relationship preservation ${runId}`;

  await card(adminPage, archivedLinkKnowledgeId)

    .getByRole("button", {

      name: "Edit",

      exact: true,

    }).click();

  await assertSelectionCount(adminPage, 0);

  pass("Archived historical Project is excluded from active selection.");

  await adminPage.locator("#knowledge-description")

    .fill(archivedDescription);

  await submit(

    adminPage,

    "PATCH",

    [],

    200,

    archivedLinkKnowledgeId

  );

  assert.deepEqual(

    await getRelationships(archivedLinkKnowledgeId),

    archivedBaseline

  );

  pass("Archived relationship preserved byte-equivalently in database snapshot.");

  assert.equal(

    (await getKnowledgeRecord(

      archivedLinkKnowledgeId

    )).description,

    archivedDescription

  );

  pass("Field update succeeds without removing archived association.");

  // ========================================================
  // TRANSACTION 6: AUDIT HISTORY AND DATABASE INTEGRITY
  // ========================================================

  console.log("\n===== AUDIT AND DATABASE INTEGRITY =====");

  const finalAudit = await snapshot("opossum_audit_log");

  const originalAuditIds = new Set(

    baseline.opossum_audit_log.map((item) => item.id)

  );

  const survivingAudit = finalAudit.filter(

    (item) => originalAuditIds.has(item.id)

  );

  assert.deepEqual(

    survivingAudit,

    baseline.opossum_audit_log

  );

  pass("All original audit records preserved.");

  const newAudit = finalAudit.filter(

    (item) => !originalAuditIds.has(item.id)

  );

  assert.equal(newAudit.length, 6);

  const creationAudits = newAudit.filter(

    (item) => item.action === "knowledge.relationship.created"

  );

  const removalAudits = newAudit.filter(

    (item) => item.action === "knowledge.relationship.removed"

  );

  assert.equal(creationAudits.length, 3);

  assert.equal(removalAudits.length, 3);

  assert.ok(

    newAudit.every(

      (item) =>

        item.workspace_id === workspaceId &&

        item.module_key === "knowledge"

    )

  );

  pass("Exactly three relationship creation and three removal audits generated.");

  console.log("\n===== NEW RELATIONSHIP AUDITS =====");

  console.log(JSON.stringify(newAudit, null, 2));

  const finalState = await snapshotDatabase();

  for (const table of [

    "workspaces",

    "users",

    "workspace_members",

    "projects",

    "project_members",

    "project_purge_authorizations",

    "opossum_relationships",

  ]) {

    assert.deepEqual(

      finalState[table],

      baseline[table],

      `Unexpected modification: ${table}`

    );

  }

  pass("Original relationships, Projects and unrelated workspace data preserved.");

  const changedKnowledgeIds = new Set([

    knowledgeId,

    archivedLinkKnowledgeId,

  ]);

  assert.deepEqual(

    finalState.knowledge_records.filter(

      (item) => !changedKnowledgeIds.has(item.record_id)

    ),

    baseline.knowledge_records.filter(

      (item) => !changedKnowledgeIds.has(item.record_id)

    )

  );

  pass("Unrelated Knowledge records remain exactly unchanged.");

  assert.deepEqual(

    finalState.opossum_records.filter(

      (item) => !changedKnowledgeIds.has(item.id)

    ),

    baseline.opossum_records.filter(

      (item) => !changedKnowledgeIds.has(item.id)

    )

  );

  pass("Unrelated CORE records remain exactly unchanged.");

  assert.equal(

    finalState.opossum_core_identity_registry.length,

    baseline.opossum_core_identity_registry.length + 1

  );

  assert.equal(

    finalState.knowledge_records.length,

    10

  );

  assert.equal(

    finalState.opossum_records.length,

    15

  );

  pass("Exactly one new Knowledge and CORE identity retained.");

  const orphans = await db.query(`

    SELECT count(*)::int AS count

    FROM public.opossum_relationships rel

    LEFT JOIN public.opossum_records source

      ON source.id = rel.source_record_id

      AND source.workspace_id = rel.workspace_id

    LEFT JOIN public.opossum_records target

      ON target.id = rel.target_record_id

      AND target.workspace_id = rel.workspace_id

    WHERE source.id IS NULL

       OR target.id IS NULL

  `);

  assert.equal(orphans.rows[0].count, 0);

  pass("No orphaned or cross-workspace relationships.");

  const duplicates = await db.query(`

    SELECT count(*)::int AS count

    FROM (

      SELECT

        workspace_id,

        source_record_id,

        target_record_id,

        relationship_type

      FROM public.opossum_relationships

      GROUP BY 1, 2, 3, 4

      HAVING count(*) > 1

    ) duplicate_relationships

  `);

  assert.equal(duplicates.rows[0].count, 0);

  pass("No duplicate relationship identities.");

  assert.deepEqual(runtimeErrors, []);

  assert.deepEqual(unexpectedMutations, []);

  pass("No unhandled browser errors or unexpected mutation routes.");

  await owner.close();

  await admin.close();

  completed = true;

} catch (error) {

  console.error("FAIL:", error.message);

  console.error(error.stack ?? "");

  process.exitCode = 1;

} finally {

  let cleanupSucceeded = true;

  if (browser) {

    try {

      await browser.close();

      pass("All browser contexts closed.");

    } catch (error) {

      cleanupSucceeded = false;

      console.error("Browser cleanup failure:", error.message);

    }

  }

  if (connected && verifiedDatabase) {

    try {

      if (sessionIds.length > 0) {

        await db.query(`

          DELETE FROM public.user_sessions

          WHERE id = ANY($1::uuid[])

        `, [sessionIds]);

      }

      if (baseline) {

        const currentSessions = await snapshot("user_sessions");

        assert.deepEqual(

          currentSessions,

          baseline.user_sessions

        );

        pass("All temporary sessions removed; original sessions preserved.");

      }

      console.log("\n===== FINAL DATABASE COUNTS =====");

      for (const table of tables) {

        const result = await db.query(`

          SELECT count(*)::int AS count

          FROM public.${table}

        `);

        const count = result.rows[0].count;

        console.log(`${table}: ${count}`);

        if (completed) {

          const expected =

            baselineCounts[table] +

            (

              [

                "opossum_records",

                "opossum_core_identity_registry",

                "knowledge_records",

              ].includes(table)

                ? 1

                : table === "opossum_audit_log"

                  ? 6

                  : 0

            );

          assert.equal(

            count,

            expected,

            `Unexpected final count: ${table}`

          );

        }

      }

      if (completed) {

        pass("All final database counts match expected transaction results.");

      }

    } catch (error) {

      cleanupSucceeded = false;

      console.error("Database integrity or cleanup failure:");

      console.error(error.message);

    }

  }

  if (connected) {

    await db.end();

  }

  if (!cleanupSucceeded) {

    process.exitCode = 1;

  }

  console.log("\n===== BROWSER TRANSACTION SUMMARY =====");

  console.log(`Run ID: ${runId}`);

  console.log(`Knowledge ID: ${knowledgeId ?? "Not established"}`);

  console.log(`Successful checks: ${checks}`);

  console.log(`All transactions completed: ${completed}`);

  console.log(`Cleanup: ${cleanupSucceeded ? "PASS" : "FAIL"}`);

  console.log(

    `Overall status: ${process.exitCode ? "REVIEW REQUIRED" : "PASS"}`

  );

  if (!completed) {

    console.log(

      "Do not rerun automatically. Previously committed transactions may remain."

    );

  }

}