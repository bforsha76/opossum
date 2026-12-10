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

  application_name: "opossum-browser-post-save-recovery",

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

  opossum_records: 15,

  opossum_core_identity_registry: 15,

  projects: 5,

  project_members: 5,

  knowledge_records: 10,

  opossum_relationships: 10,

  opossum_audit_log: 42,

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

  console.log("\n===== POST-SAVE LIBRARY RECOVERY =====");

  const projectA2 =
    "a0500000-0000-4000-8000-000300000002";

  const projectIds = [projectA1, projectA2].sort();

  function notification(page, title) {

    return page.locator('[aria-label="Notifications"]')
      .getByText(title, { exact: true });
  }

  function fields(page) {

    return {
      title: page.locator("#knowledge-title"),
      category: page.locator("#knowledge-category"),
      description: page.locator("#knowledge-description"),
      tags: page.locator("#knowledge-tags"),
    };
  }

  async function assertEmptyForm(page) {

    const form = fields(page);

    await expect(form.title).toHaveValue("");

    await expect(form.category).toHaveValue("Procedures");

    await expect(form.description).toHaveValue("");

    await expect(form.tags).toHaveValue("");

    await expect(
      page.getByRole("heading", {
        name: "Add Knowledge Record",
        exact: true,
      })
    ).toBeVisible();

    await expect(
      page.getByText("0 / 100 Projects selected", {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      checkbox(page, "QA Project A1")
    ).not.toBeChecked();

    await expect(
      checkbox(page, "QA Project A2")
    ).not.toBeChecked();
  }

  const cases = [
    {
      name: "POST success and HTTP refresh failure",
      editing: false,
      failure: "http",
      retryButton: "Try again",
    },
    {
      name: "PATCH success and HTTP refresh failure",
      editing: true,
      failure: "http",
      retryButton: "Reload Library",
    },
    {
      name: "POST success and malformed refresh",
      editing: false,
      failure: "malformed",
      retryButton: "Reload Library",
    },
    {
      name: "PATCH success and malformed refresh",
      editing: true,
      failure: "malformed",
      retryButton: "Try again",
    },
  ];

  for (const scenario of cases) {

    console.log(`\n===== ${scenario.name} =====`);

    const { page, context, state } =
      await createScenario();

    await ready(page);

    const form = fields(page);

    const method = scenario.editing ? "PATCH" : "POST";

    const saveLabel = scenario.editing
      ? "Update Knowledge Record"
      : "Save Knowledge Record";

    const successTitle = scenario.editing
      ? "Knowledge record updated"
      : "Knowledge record created";

    const savedId = scenario.editing
      ? knowledgeId
      : randomUUID();

    if (scenario.editing) {

      await card(page).getByRole("button", {
        name: "Edit",
        exact: true,
      }).click();

      await expect(
        button(page, saveLabel)
      ).toBeEnabled();
    }

    const submitted = {
      workspaceId,
      title: `QA Simulated ${method} Post-Save Recovery`,
      category: "Research",
      description: "Synthetic successful save with failed retrieval.",
      tags: ["qa", "refresh"],
      projectIds,
    };

    await form.title.fill(submitted.title);

    await form.category.selectOption(submitted.category);

    await form.description.fill(submitted.description);

    await form.tags.fill("QA, refresh, qa");

    await checkbox(page, "QA Project A1").check();

    await checkbox(page, "QA Project A2").check();

    const timestamp = new Date().toISOString();

    const syntheticRecord = {
      id: savedId,
      title: submitted.title,
      category: submitted.category,
      description: submitted.description,
      tags: submitted.tags,
      created_at: timestamp,
      updated_at: timestamp,
      lifecycle_status: "active",
      editToken: randomBytes(32).toString("hex"),
      projectIds,
    };

    state.mutations = [];

    let retrievals = 0;

    let release;

    const refreshGate = new Promise((resolve) => {
      release = resolve;
    });

    state.saveHandler = async (route) => {

      // No actual POST or PATCH reaches the application.

      const {
        editToken,
        projectIds: returnedProjects,
        ...responseRecord
      } = syntheticRecord;

      await route.fulfill({
        status: scenario.editing ? 200 : 201,
        json: {
          message: scenario.editing
            ? "Knowledge record updated successfully."
            : "Knowledge record created successfully.",
          knowledge: responseRecord,
        },
      });
    };

    state.readHandler = async (route) => {

      retrievals++;

      if (retrievals === 1) {

        // Hold the first refresh so the acknowledged
        // successful save can be verified independently.

        await refreshGate;

        if (scenario.failure === "http") {

          await route.fulfill({
            status: 503,
            json: {
              error: "Synthetic post-save retrieval failure",
            },
          });

        } else {

          await route.fulfill({
            status: 200,
            json: {
              workspaceId,
              count: 1,
              records: [],
            },
          });
        }

        return;
      }

      // Retrieve the real baseline using GET only.
      // Overlay the simulated saved record in the browser.

      const response = await route.fetch({
        maxRedirects: 0,
      });

      assert.equal(response.status(), 200);

      const payload = await response.json();

      assert.equal(payload.workspaceId, workspaceId);

      assert.equal(payload.count, payload.records.length);

      if (scenario.editing) {

        const original = payload.records.filter(
          (record) => record.id === savedId
        );

        assert.equal(original.length, 1);

        payload.records = payload.records.map(
          (record) => record.id === savedId
            ? {
                ...record,
                ...syntheticRecord,
                created_at: record.created_at,
              }
            : record
        );

      } else {

        assert.ok(
          !payload.records.some(
            (record) => record.id === savedId
          )
        );

        payload.records.unshift(syntheticRecord);
      }

      payload.count = payload.records.length;

      await route.fulfill({
        response,
        json: payload,
      });
    };

    try {

      await button(page, saveLabel).click();

      await expect.poll(
        () => retrievals,
        { timeout: 30000 }
      ).toBe(1);

      assert.equal(state.mutations.length, 1);

      const mutation = state.mutations[0];

      assert.equal(mutation.method, method);

      const actual = { ...mutation.body };

      if (scenario.editing) {

        assert.equal(actual.knowledgeId, knowledgeId);

        assert.match(
          actual.expectedEditToken,
          /^[0-9a-f]{64}$/
        );

        delete actual.knowledgeId;
        delete actual.expectedEditToken;
      }

      assert.deepEqual(actual, submitted);

      pass(`${method}: exact save payload verified.`);

      await expect(
        notification(page, successTitle)
      ).toBeVisible();

      await assertEmptyForm(page);

      await expect(
        button(page, "Saving Knowledge Record...")
      ).toBeDisabled();

      pass(`${method}: acknowledged save clears draft and displays success while refresh is pending.`);

    } finally {

      release();
    }

    // The failed retrieval must not be presented
    // as a failed save.

    await expect(
      notification(page, "Library refresh required")
    ).toBeVisible();

    await expect(
      notification(
        page,
        "Your record was saved. Refresh the library before continuing."
      )
    ).toBeVisible();

    await expect(
      notification(
        page,
        "Knowledge record could not be saved"
      )
    ).toHaveCount(0);

    await expect(
      page.getByText(
        "The record was saved, but the library could not be refreshed.",
        { exact: true }
      )
    ).toBeVisible();

    await assertEmptyForm(page);

    pass(`${method}: refresh failure is distinguished from save failure.`);

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeDisabled();

    await expect(form.title).toBeDisabled();

    await expect(
      button(page, "Export Backup")
    ).toBeDisabled();

    // Attempt additional submission events despite
    // the disabled form and verify no request occurs.

    await form.title.evaluate((element) => {

      const container = element.closest("form");

      if (!container) {
        throw new Error("Knowledge form not found.");
      }

      for (let i = 0; i < 5; i++) {

        container.dispatchEvent(
          new Event("submit", {
            bubbles: true,
            cancelable: true,
          })
        );
      }
    });

    await page.waitForTimeout(300);

    assert.equal(state.mutations.length, 1);

    pass(`${method}: additional submission blocked while library is unavailable.`);

    // Recover using a read-only library retry.

    await button(page, scenario.retryButton).click();

    const recoveredCard = page.locator(
      `#knowledge-record-${savedId}`
    );

    await expect(recoveredCard)
      .toBeVisible({ timeout: 30000 });

    await expect(
      recoveredCard.getByRole("heading", {
        name: submitted.title,
        exact: true,
      })
    ).toBeVisible();

    await expect(
      recoveredCard.getByText(
        submitted.description,
        { exact: true }
      )
    ).toBeVisible();

    await expect(
      recoveredCard.getByText(
        "QA Project A1",
        { exact: true }
      )
    ).toBeVisible();

    await expect(
      recoveredCard.getByText(
        "QA Project A2",
        { exact: true }
      )
    ).toBeVisible();

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeEnabled();

    await expect(
      page.getByText("Knowledge Library unavailable", {
        exact: true,
      })
    ).toHaveCount(0);

    assert.ok(retrievals >= 2);

    assert.equal(state.mutations.length, 1);

    pass(`${method}: read-only retry restores library and displays simulated saved record without another mutation.`);

    // Verify the recovered record can be edited normally.

    await recoveredCard.getByRole("button", {
      name: "Edit",
      exact: true,
    }).click();

    await expect(form.title)
      .toHaveValue(submitted.title);

    await expect(form.category)
      .toHaveValue(submitted.category);

    await expect(form.description)
      .toHaveValue(submitted.description);

    await expect(form.tags)
      .toHaveValue("qa, refresh");

    await expect(
      checkbox(page, "QA Project A1")
    ).toBeChecked();

    await expect(
      checkbox(page, "QA Project A2")
    ).toBeChecked();

    await expect(
      button(page, "Update Knowledge Record")
    ).toBeEnabled();

    assert.equal(state.mutations.length, 1);

    pass(`${method}: recovered record populates all editable fields and relationships.`);

    await context.close();
  }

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

  console.log("\n===== POST-SAVE RECOVERY SUMMARY =====");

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