import fs from "node:fs";
import assert from "node:assert/strict";

import {
  randomUUID,
  randomBytes,
  createHash,
} from "node:crypto";

import pg from "pg";

import { chromium } from "playwright";

import { expect } from "@playwright/test";

const baseURL = "http://127.0.0.1:3001";

const workspaceId =
  "a0500000-0000-4000-8000-000100000001";

const ownerId =
  "a0500000-0000-4000-8000-000200000001";

const knowledgeId =
  "b9b6451f-1dd0-4cba-90f9-e4110c997a4d";

const projectA1 =
  "a0500000-0000-4000-8000-000300000001";

const db = new pg.Client({

  host: "127.0.0.1",

  port: 5432,

  database: "opossum_dev_knowledge_test",

  user: "opossum_dev_user",

  password: process.env.PGPASSWORD,

  application_name: "opossum-browser-live-recovery",

  connectionTimeoutMillis: 5000,

  statement_timeout: 30000,

  lock_timeout: 15000,

});

let browser;

let connected = false;

let verifiedDatabase = false;

let baseline;

let checks = 0;

let completed = false;

let blockedMutations = 0;

let frameworkDiagnosticRequests = 0;

const sessionIds = [];

const runtimeErrors = [];

const expectedCounts = {

  workspaces: 2,

  users: 8,

  workspace_members: 8,

  user_sessions: 10,

  opossum_records: 16,

  opossum_core_identity_registry: 16,

  projects: 5,

  project_members: 5,

  knowledge_records: 11,

  opossum_relationships: 11,

  opossum_audit_log: 45,

  project_purge_authorizations: 0,

};

function pass(message) {

  checks++;

  console.log(`PASS ${checks}: ${message}`);

}

async function fingerprints() {

  const tables = await db.query(`

    SELECT tablename

    FROM pg_tables

    WHERE schemaname = 'public'

    ORDER BY tablename

  `);

  const result = {};

  for (const { tablename } of tables.rows) {

    assert.match(tablename, /^[a-z_][a-z0-9_]*$/);

    const response = await db.query(`

      SELECT

        count(*)::int AS count,

        encode(

          sha256(

            convert_to(

              coalesce(

                string_agg(

                  to_jsonb(t)::text,

                  chr(10)

                  ORDER BY to_jsonb(t)::text COLLATE "C"

                ),

                ''

              ),

              'UTF8'

            )

          ),

          'hex'

        ) AS fingerprint

      FROM public."${tablename}" t

    `);

    result[tablename] = response.rows[0];

  }

  return result;

}

function button(page, name) {

  return page.getByRole("button", {

    name,

    exact: true,

  });

}

function checkbox(page, name) {

  return page.getByRole("checkbox", {

    name,

    exact: true,

  });

}

function card(page) {

  return page.locator(

    `#knowledge-record-${knowledgeId}`

  );

}

async function createContext() {

  assert.ok(verifiedDatabase);

  const sessionId = randomUUID();

  const token = randomBytes(32).toString("base64url");

  const tokenHash = createHash("sha256")

    .update(token)

    .digest("hex");

  sessionIds.push(sessionId);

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

  `, [sessionId, ownerId, tokenHash]);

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

  return context;

}

async function createScenario(

  initialProjectsMode = "normal",

  initialKnowledgeMode = "normal"

) {

  const context = await createContext();

  const state = {

    projects: initialProjectsMode,

    knowledge: initialKnowledgeMode,

  };

  await context.route("**/*", async (route) => {

    const request = route.request();

    const url = new URL(request.url());

    if (url.origin !== baseURL) {

      await route.abort();

      return;

    }

    const method = request.method();

    // This entire suite prohibits business mutations.

    // Permit only the verified Next.js development diagnostic endpoint.
// All other non-read-only requests remain prohibited.

    if (

      url.origin === baseURL &&

      method === "POST" &&

      url.pathname === "/__nextjs_original-stack-frames" &&

      request.resourceType() === "fetch"

    ) {

      frameworkDiagnosticRequests++;

      await route.continue();

      return;

    }

    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {

      blockedMutations++;

      console.log(JSON.stringify({
        diagnostic: "BLOCKED_REQUEST",
        method: request.method(),
        pathname: url.pathname,
        resourceType: request.resourceType(),
      }));

      await route.abort();

      return;

    }

    if (

      method === "GET" &&

      url.pathname === "/api/projects"

    ) {

      if (state.projects === "failure") {

        await route.fulfill({

          status: 503,

          contentType: "application/json",

          body: JSON.stringify({

            error: "Synthetic Projects retrieval failure",

          }),

        });

        return;

      }

      if (state.projects === "malformed") {

        await route.fulfill({

          status: 200,

          contentType: "application/json",

          body: JSON.stringify({

            workspaceId,

            count: 1,

            projects: [],

          }),

        });

        return;

      }

      if (state.projects === "wrong-workspace") {

        await route.fulfill({

          status: 200,

          contentType: "application/json",

          body: JSON.stringify({

            workspaceId:
              "a0500000-0000-4000-8000-000100000002",

            count: 0,

            projects: [],

          }),

        });

        return;

      }

      if (state.projects === "duplicate") {

        const project = {

          id: projectA1,

          name: "QA Project A1",

          lifecycle_status: "active",

        };

        await route.fulfill({

          status: 200,

          contentType: "application/json",

          body: JSON.stringify({

            workspaceId,

            count: 2,

            projects: [project, project],

          }),

        });

        return;

      }

      if (state.projects === "missing-a1") {

        const response = await route.fetch();

        const payload = await response.json();

        payload.projects = payload.projects.filter(

          (project) => project.id !== projectA1

        );

        payload.count = payload.projects.length;

        await route.fulfill({

          response,

          json: payload,

        });

        return;

      }

    }

    if (

      method === "GET" &&

      url.pathname === "/api/knowledge"

    ) {

      if (state.knowledge === "failure") {

        await route.fulfill({

          status: 503,

          contentType: "application/json",

          body: JSON.stringify({

            error: "Synthetic Knowledge retrieval failure",

          }),

        });

        return;

      }

      if (state.knowledge === "malformed") {

        const response = await route.fetch();

        const payload = await response.json();

        assert.ok(payload.records.length > 0);

        delete payload.records[0].projectIds;

        await route.fulfill({

          response,

          json: payload,

        });

        return;

      }

    }

    await route.continue();

  });

  const page = await context.newPage();

  page.on("pageerror", (error) => {

    runtimeErrors.push(error.message);

  });

  await page.goto("/knowledge", {

    waitUntil: "domcontentloaded",

    timeout: 60000,

  });

  return {

    context,

    page,

    state,

  };

}

async function ready(page) {

  await expect(

    button(page, "Save Knowledge Record")

  ).toBeEnabled({ timeout: 30000 });

  await expect(card(page)).toBeVisible();

}

async function projectsUnavailable(page) {

  await expect(

    page.getByText("Projects unavailable", {

      exact: true,

    })

  ).toBeVisible({ timeout: 30000 });

  await expect(

    button(page, "Save Knowledge Record")

  ).toBeDisabled();

}

async function knowledgeUnavailable(page) {

  await expect(

    page.getByText("Knowledge Library unavailable", {

      exact: true,

    })

  ).toBeVisible({ timeout: 30000 });

  await expect(

    button(page, "Save Knowledge Record")

  ).toBeDisabled();

}

async function confirmAction(page, name, accept, pattern) {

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

    button(page, name).click(),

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

  baseline = await fingerprints();

  const inspection = fs.readFileSync(
    process.argv[2], "utf8"
  );

  assert.ok(
    inspection.includes("Overall status: PASS")
  );

  assert.ok(
    inspection.includes("Process exit code: 0")
  );

  assert.ok(
    inspection.includes("Original records preserved: true")
  );

  const recorded = {};

  for (const line of inspection.split(/\r?\n/)) {

    if (!line.startsWith('{"table":')) continue;

    const row = JSON.parse(line);

    assert.match(
      row.table,
      /^[a-z_][a-z0-9_]*$/
    );

    assert.ok(
      !Object.hasOwn(recorded, row.table)
    );

    recorded[row.table] = {
      count: row.count,
      fingerprint: row.fingerprint,
    };
  }

  assert.equal(Object.keys(recorded).length, 52);

  assert.deepEqual(baseline, recorded);

  pass("All 52 fingerprints match the verified committed database state.");

  for (const [table, count] of Object.entries(expectedCounts)) {

    assert.equal(baseline[table].count, count);

  }

  pass("Expected database baseline verified.");

  console.log(

    `Public tables fingerprinted: ${Object.keys(baseline).length}`

  );

  browser = await chromium.launch({

    channel: "chrome",

    headless: true,

    timeout: 30000,

  });

  // ========================================================
  // 01: INITIAL PROJECT RETRIEVAL FAILURE
  // ========================================================

  console.log("\n===== PERSISTED KNOWLEDGE BROWSER RECOVERY =====");

  const persistedId =
    "b1ec4a55-ca50-4476-a15d-46fd43c7056c";

  const projectA2 =
    "a0500000-0000-4000-8000-000300000002";

  const expectedRecord = {
    title: "QA Live Persistence c746b667-4b0b-45c2-8987-9f74264f4115",
    category: "Other",
    description: "Live recovery update: Project A1 removed.",
    tags: ["qa", "live-persistence"],
    projectIds: [projectA2],
  };

  const cases = [
    {
      name: "HTTP retrieval failure",
      mode: "failure",
      retry: "Try again",
    },
    {
      name: "Malformed retrieval response",
      mode: "malformed",
      retry: "Reload Library",
    },
  ];

  for (const scenario of cases) {

    console.log(`\n===== ${scenario.name} =====`);

    const { page, context, state } =
      await createScenario(
        "normal",
        scenario.mode
      );

    await knowledgeUnavailable(page);

    await expect(
      page.locator("#knowledge-title")
    ).toBeDisabled();

    await expect(
      button(page, "Export Backup")
    ).toBeDisabled();

    pass(`${scenario.name}: unavailable library blocks submission and export.`);

    state.knowledge = "normal";

    const responsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).origin === baseURL &&
        new URL(response.url()).pathname === "/api/knowledge" &&
        response.request().method() === "GET",
      { timeout: 30000 }
    );

    const [response] = await Promise.all([
      responsePromise,
      button(page, scenario.retry).click(),
    ]);

    assert.equal(response.status(), 200);

    const data = await response.json();

    assert.equal(data.workspaceId, workspaceId);
    assert.equal(data.count, data.records.length);

    const matches = data.records.filter(
      (record) => record.id === persistedId
    );

    assert.equal(matches.length, 1);

    const record = matches[0];

    for (const field of [
      "title",
      "category",
      "description",
      "tags",
      "projectIds",
    ]) {

      assert.deepEqual(
        record[field],
        expectedRecord[field]
      );
    }

    assert.equal(record.lifecycle_status, "active");

    assert.match(
      record.editToken,
      /^[0-9a-f]{64}$/
    );

    pass(`${scenario.name}: actual API retrieves exact committed fields, relationship and valid edit token.`);

    const persistedCard = page.locator(
      `#knowledge-record-${persistedId}`
    );

    await expect(persistedCard).toBeVisible();

    await expect(
      persistedCard.getByRole("heading", {
        name: expectedRecord.title,
        exact: true,
      })
    ).toBeVisible();

    await expect(
      persistedCard.getByText(
        expectedRecord.description,
        { exact: true }
      )
    ).toBeVisible();

    await expect(
      persistedCard.getByText("QA Project A2", {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      persistedCard.getByText("QA Project A1", {
        exact: true,
      })
    ).toHaveCount(0);

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeEnabled();

    await expect(
      button(page, "Export Backup")
    ).toBeEnabled();

    await expect(
      page.getByText("Knowledge Library unavailable", {
        exact: true,
      })
    ).toHaveCount(0);

    pass(`${scenario.name}: actual persisted card and library controls recovered.`);

    await persistedCard.getByRole("button", {
      name: "Edit",
      exact: true,
    }).click();

    await expect(
      page.getByRole("heading", {
        name: "Edit Knowledge Record",
        exact: true,
      })
    ).toBeVisible();

    await expect(
      page.locator("#knowledge-title")
    ).toHaveValue(expectedRecord.title);

    await expect(
      page.locator("#knowledge-category")
    ).toHaveValue(expectedRecord.category);

    await expect(
      page.locator("#knowledge-description")
    ).toHaveValue(expectedRecord.description);

    await expect(
      page.locator("#knowledge-tags")
    ).toHaveValue(
      expectedRecord.tags.join(", ")
    );

    await expect(
      checkbox(page, "QA Project A1")
    ).not.toBeChecked();

    await expect(
      checkbox(page, "QA Project A2")
    ).toBeChecked();

    await expect(
      page.getByText("1 / 100 Projects selected", {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      button(page, "Update Knowledge Record")
    ).toBeEnabled();

    pass(`${scenario.name}: recovered record reopens with exact final fields and Project selection.`);

    await confirmAction(
      page,
      "Cancel Edit",
      true,
      /Discard the current Knowledge edit/
    );

    await ready(page);

    await expect(
      page.locator("#knowledge-title")
    ).toHaveValue("");

    await expect(
      page.locator("#knowledge-category")
    ).toHaveValue("Procedures");

    await expect(
      page.locator("#knowledge-description")
    ).toHaveValue("");

    await expect(
      page.locator("#knowledge-tags")
    ).toHaveValue("");

    await expect(
      page.getByText("0 / 100 Projects selected", {
        exact: true,
      })
    ).toBeVisible();

    pass(`${scenario.name}: cancellation returns to clean creation form without saving.`);

    await context.close();
  }

  assert.equal(blockedMutations, 0);

  pass("No business mutation requests attempted.");

  assert.deepEqual(runtimeErrors, []);

  pass("No unhandled browser runtime errors.");

  completed = true;

} catch (error) {

  console.error("FAIL:", error.message);

  console.error(error.stack ?? "");

  process.exitCode = 1;

} finally {

  if (browser) {

    try {

      await browser.close();

      pass("All browser contexts closed.");

    } catch (error) {

      process.exitCode = 1;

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

        const remaining = await db.query(`

          SELECT count(*)::int AS count

          FROM public.user_sessions

          WHERE id = ANY($1::uuid[])

        `, [sessionIds]);

        assert.equal(remaining.rows[0].count, 0);

        pass("All temporary authentication sessions removed.");

      }

      if (baseline) {

        const finalState = await fingerprints();

        assert.deepEqual(finalState, baseline);

        pass("All original public table fingerprints preserved.");

      }

    } catch (error) {

      process.exitCode = 1;

      console.error("Database cleanup or integrity failure:");

      console.error(error.message);

    }

  }

  if (connected) {

    await db.end();

  }

  console.log("\n===== LIVE RECORD RECOVERY SUMMARY =====");

  console.log(`Successful checks: ${checks}`);

  console.log(`Temporary sessions generated: ${sessionIds.length}`);

  console.log(`Blocked mutation requests: ${blockedMutations}`);

  console.log(`Next.js diagnostic requests: ${frameworkDiagnosticRequests}`);

  console.log(`Unexpected runtime errors: ${runtimeErrors.length}`);

  console.log(`All scenarios completed: ${completed}`);

  console.log(

    `Overall status: ${

      completed && !process.exitCode

        ? "PASS"

        : "REVIEW REQUIRED"

    }`

  );

}