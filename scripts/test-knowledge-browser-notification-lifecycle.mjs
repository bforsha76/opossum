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

  application_name: "opossum-browser-notification-lifecycle",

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

    if (
      url.pathname === "/api/knowledge" &&
      url.search === "" &&
      ["POST", "PATCH"].includes(method) &&
      typeof state.saveHandler === "function"
    ) {
      try {
        const body = request.postDataJSON();

        state.mutations.push({
          method,
          body,
        });

        await state.saveHandler(route, body);

      } catch (error) {
        blockedMutations++;

        console.error(
          "Synthetic interception failure:",
          error.message
        );

        await route.abort().catch(() => {});
      }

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

      if (typeof state.readHandler === "function") {

        try {

          await state.readHandler(route);

        } catch (error) {

          process.exitCode = 1;

          console.error(
            "Synthetic retrieval interception failed:",
            error.message
          );

          await route.abort().catch(() => {});
        }

        return;
      }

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
    process.argv[2],
    "utf8"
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

    const entry = JSON.parse(line);

    assert.ok(
      !Object.hasOwn(recorded, entry.table)
    );

    recorded[entry.table] = {
      count: entry.count,
      fingerprint: entry.fingerprint,
    };
  }

  assert.equal(
    Object.keys(recorded).length,
    52
  );

  assert.deepEqual(baseline, recorded);

  pass("All 52 database fingerprints match the verified committed baseline.");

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

  console.log("\n===== NOTIFICATION LIFECYCLE REGRESSION =====");

  const { page, context, state } =
    await createScenario();

  await ready(page);

  const projectA2 =
    "a0500000-0000-4000-8000-000300000002";

  const syntheticId = randomUUID();

  const title =
    `QA Notification Lifecycle ${syntheticId}`;

  const form = {
    title: page.locator("#knowledge-title"),
    category: page.locator("#knowledge-category"),
    description: page.locator("#knowledge-description"),
    tags: page.locator("#knowledge-tags"),
  };

  const notifications =
    page.locator('[aria-label="Notifications"]');

  const warning = notifications.getByText(
    "Library refresh required",
    { exact: true }
  );

  const independentError = notifications.getByText(
    "Knowledge record could not be saved",
    { exact: true }
  );

  const unavailable = page.getByText(
    "Knowledge Library unavailable",
    { exact: true }
  );

  let mode = "normal";

  let stage = null;

  let mockRecord = null;

  let simulatedMutations = 0;

  let heldRetry = null;

  state.mutations = [];

  state.saveHandler = async (route, body) => {

    assert.ok(stage);

    assert.equal(
      route.request().method(),
      stage.method
    );

    assert.deepEqual(body, stage.payload);

    assert.equal(stage.handled, false);

    stage.handled = true;

    simulatedMutations++;

    if (stage.reject) {

      await route.fulfill({
        status: 500,
        json: {
          error: "Independent synthetic save failure.",
        },
      });

      return;
    }

    const timestamp = new Date().toISOString();

    mockRecord = {
      id: syntheticId,
      title: body.title,
      category: body.category,
      description: body.description,
      tags: body.tags,
      projectIds: body.projectIds,
      lifecycle_status: "active",
      editToken: randomBytes(32).toString("hex"),
      created_at: mockRecord?.created_at ?? timestamp,
      updated_at: timestamp,
    };

    const {
      editToken,
      projectIds,
      ...responseRecord
    } = mockRecord;

    // Never forward a business mutation.

    await route.fulfill({
      status: stage.method === "POST" ? 201 : 200,
      json: {
        message: "Synthetic successful save",
        knowledge: responseRecord,
      },
    });
  };

  state.readHandler = async (route) => {

    if (heldRetry !== null) {

      const pending = heldRetry;

      pending.started = true;

      await pending.promise;
    }

    if (mode === "failure") {

      await route.fulfill({
        status: 503,
        json: {
          error: "Synthetic library retrieval failure.",
        },
      });

      return;
    }

    if (mode === "malformed") {

      await route.fulfill({
        status: 200,
        json: {
          workspaceId,
          count: 1,
          records: [],
        },
      });

      return;
    }

    const response = await route.fetch({
      maxRedirects: 0,
      maxRetries: 0,
      timeout: 30000,
    });

    assert.equal(response.status(), 200);

    const payload = await response.json();

    assert.equal(payload.workspaceId, workspaceId);

    if (mockRecord !== null) {

      payload.records = payload.records.filter(
        (record) => record.id !== syntheticId
      );

      payload.records.unshift(mockRecord);

      payload.count = payload.records.length;
    }

    await route.fulfill({
      response,
      json: payload,
    });
  };

  function cardForMock() {

    return page.locator(
      `#knowledge-record-${syntheticId}`
    );
  }

  async function configureStage(
    method,
    description,
    reject = false
  ) {

    const payload = {
      workspaceId,
      title,
      category: "Research",
      description,
      tags: ["qa", "notification"],
      projectIds: [projectA2],
    };

    if (method === "PATCH") {

      assert.ok(mockRecord);

      payload.knowledgeId = syntheticId;

      payload.expectedEditToken =
        mockRecord.editToken;
    }

    stage = {
      method,
      payload,
      reject,
      handled: false,
    };

    await form.title.fill(payload.title);

    await form.category.selectOption(
      payload.category
    );

    await form.description.fill(
      payload.description
    );

    await form.tags.fill(
      payload.tags.join(", ")
    );

    await checkbox(
      page,
      "QA Project A1"
    ).setChecked(false);

    await checkbox(
      page,
      "QA Project A2"
    ).setChecked(true);
  }

  async function submit() {

    await button(
      page,
      stage.method === "POST"
        ? "Save Knowledge Record"
        : "Update Knowledge Record"
    ).click();
  }

  async function assertWarning() {

    await expect(warning).toHaveCount(1);

    await expect(warning).toBeVisible();

    await expect(unavailable).toBeVisible();

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeDisabled();
  }

  async function recover(retryButton) {

    const previousMutations =
      simulatedMutations;

    mode = "normal";

    await button(page, retryButton).click();

    await expect(unavailable).toHaveCount(0);

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeEnabled();

    await expect(cardForMock()).toBeVisible();

    await expect(
      cardForMock().getByText(
        mockRecord.description,
        { exact: true }
      )
    ).toBeVisible();

    await expect(warning).toHaveCount(0);

    assert.equal(
      simulatedMutations,
      previousMutations
    );
  }

  async function openMock() {

    await cardForMock().getByRole("button", {
      name: "Edit",
      exact: true,
    }).click();

    await expect(form.title).toHaveValue(title);

    await expect(
      button(page, "Update Knowledge Record")
    ).toBeEnabled();
  }

  // ======================================================
  // INDEPENDENT PERSISTENT NOTIFICATION
  // ======================================================

  await configureStage(
    "POST",
    "Notification recovery test creation.",
    true
  );

  await submit();

  await expect(independentError).toHaveCount(1);

  await expect(independentError).toBeVisible();

  await expect(form.title).toHaveValue(title);

  await expect(
    button(page, "Save Knowledge Record")
  ).toBeEnabled();

  pass("Independent persistent error established without changing database records.");

  // ======================================================
  // FIRST SAVE AND FAILED RECOVERY
  // ======================================================

  await configureStage(
    "POST",
    "Notification recovery test creation."
  );

  mode = "failure";

  await submit();

  await assertWarning();

  await expect(form.title).toHaveValue("");

  pass("First successful save produces exactly one persistent refresh warning.");

  const previousMutations =
    simulatedMutations;

  let releaseRetry;

  heldRetry = {
    started: false,
    promise: new Promise((resolve) => {
      releaseRetry = resolve;
    }),
  };

  try {

    await button(page, "Try again").click();

    await expect.poll(
      () => heldRetry.started,
      { timeout: 10000 }
    ).toBe(true);

    await expect(warning).toHaveCount(1);

    await expect(warning).toBeVisible();

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeDisabled();

    pass("Persistent warning remains visible during pending recovery.");

  } finally {

    releaseRetry();

    heldRetry = null;
  }

  await assertWarning();

  assert.equal(
    simulatedMutations,
    previousMutations
  );

  pass("Failed recovery retains exactly one warning without resubmitting.");

  await recover("Try again");

  pass("Successful recovery dismisses the resolved warning automatically.");

  await expect(independentError).toHaveCount(1);

  await expect(independentError).toBeVisible();

  pass("Recovery does not clear an independent persistent error notification.");

  // ======================================================
  // SECOND SAVE IN THE SAME BROWSER SESSION
  // ======================================================

  await openMock();

  await configureStage(
    "PATCH",
    "Notification lifecycle second save."
  );

  mode = "malformed";

  await submit();

  await assertWarning();

  pass("Second save in the same browser session creates one warning without accumulation.");

  await recover("Reload Library");

  pass("Successful recovery from malformed retrieval dismisses the second warning.");

  // ======================================================
  // THIRD SAVE AND MODULE EXIT
  // ======================================================

  await openMock();

  await configureStage(
    "PATCH",
    "Notification lifecycle module exit."
  );

  mode = "failure";

  await submit();

  await assertWarning();

  pass("Third save establishes an independent unresolved refresh warning.");

  const projectsNavigation = page.locator(
    'a[href="/projects"]'
  ).first();

  await expect(
    projectsNavigation
  ).toBeVisible();

  await projectsNavigation.click();

  await expect(page).toHaveURL(
    /\/projects(?:[?#].*)?$/
  );

  await expect(warning).toHaveCount(0);

  pass("Leaving Knowledge removes its outstanding library refresh warning.");

  assert.equal(simulatedMutations, 4);

  assert.equal(state.mutations.length, 4);

  pass("Exactly four simulated mutations intercepted; no business mutations forwarded.");

  await context.close();

  assert.equal(blockedMutations, 0);

  pass("No unexpected business mutation requests escaped simulation.");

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

  console.log("\n===== NOTIFICATION LIFECYCLE SUMMARY =====");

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