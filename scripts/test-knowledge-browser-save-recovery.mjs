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

  application_name: "opossum-browser-save-recovery",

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

  console.log("\n===== KNOWLEDGE SAVE RECOVERY REGRESSION =====");

  const projectA2 =
    "a0500000-0000-4000-8000-000300000002";

  const draft = {
    title: "  QA Save Recovery Draft  ",
    category: "Research",
    description: "  Preserve this unsaved Knowledge draft.  ",
    tags: "QA, recovery, qa",
  };

  const expectedPayload = {
    workspaceId,
    title: draft.title.trim(),
    category: draft.category,
    description: draft.description.trim(),
    tags: ["qa", "recovery"],
    projectIds: [projectA1, projectA2].sort(),
  };

  function formFields(page) {
    return {
      title: page.locator("#knowledge-title"),
      category: page.locator("#knowledge-category"),
      description: page.locator("#knowledge-description"),
      tags: page.locator("#knowledge-tags"),
    };
  }

  function saveButton(page, editing) {
    return button(
      page,
      editing
        ? "Update Knowledge Record"
        : "Save Knowledge Record"
    );
  }

  function notification(page, title) {
    return page.locator('[aria-label="Notifications"]')
      .getByText(title, { exact: true });
  }

  async function assertNoSuccess(page) {
    await expect(
      notification(page, "Knowledge record created")
    ).toHaveCount(0);

    await expect(
      notification(page, "Knowledge record updated")
    ).toHaveCount(0);
  }

  async function assertDraftText(page) {
    const fields = formFields(page);

    await expect(fields.title).toHaveValue(draft.title);

    await expect(fields.category).toHaveValue(draft.category);

    await expect(fields.description)
      .toHaveValue(draft.description);

    await expect(fields.tags).toHaveValue(draft.tags);
  }

  async function assertDraft(page, editing) {
    await assertDraftText(page);

    await expect(
      checkbox(page, "QA Project A1")
    ).toBeChecked();

    await expect(
      checkbox(page, "QA Project A2")
    ).toBeChecked();

    await expect(
      page.getByText("2 / 100 Projects selected", {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      page.getByRole("heading", {
        name: editing
          ? "Edit Knowledge Record"
          : "Add Knowledge Record",
        exact: true,
      })
    ).toBeVisible();
  }

  async function populateDraft(page, editing) {

    await ready(page);

    if (editing) {

      await card(page).getByRole("button", {
        name: "Edit",
        exact: true,
      }).click();

      await expect(
        saveButton(page, true)
      ).toBeEnabled();
    }

    const fields = formFields(page);

    await fields.title.fill(draft.title);

    await fields.category.selectOption(draft.category);

    await fields.description.fill(draft.description);

    await fields.tags.fill(draft.tags);

    await checkbox(page, "QA Project A1").check();

    await checkbox(page, "QA Project A2").check();

    await assertDraft(page, editing);
  }

  function assertPayload(mutation, editing) {

    assert.equal(
      mutation.method,
      editing ? "PATCH" : "POST"
    );

    const body = { ...mutation.body };

    if (editing) {

      assert.equal(body.knowledgeId, knowledgeId);

      assert.match(
        body.expectedEditToken,
        /^[0-9a-f]{64}$/
      );

      delete body.knowledgeId;
      delete body.expectedEditToken;
    }

    assert.deepEqual(body, expectedPayload);
  }

  async function assertPendingControls(page, editing) {

    const pending = button(
      page,
      "Saving Knowledge Record..."
    );

    await expect(pending).toBeDisabled();

    await expect(pending)
      .toHaveAttribute("aria-busy", "true");

    for (const field of Object.values(formFields(page))) {
      await expect(field).toBeDisabled();
    }

    await expect(
      checkbox(page, "QA Project A1")
    ).toBeDisabled();

    await expect(
      checkbox(page, "QA Project A2")
    ).toBeDisabled();

    await expect(
      button(page, "Refresh Projects")
    ).toBeDisabled();

    await expect(
      button(page, "Clear Selections")
    ).toBeDisabled();

    await expect(
      button(page, "Reload Library")
    ).toBeDisabled();

    await expect(
      button(page, "Export Backup")
    ).toBeDisabled();

    await expect(
      card(page).getByRole("button", {
        name: "Edit",
        exact: true,
      })
    ).toBeDisabled();

    if (editing) {

      await expect(
        button(page, "Cancel Edit")
      ).toBeDisabled();
    }

    await assertDraft(page, editing);

    await assertNoSuccess(page);
  }

  // ========================================================
  // SERVER FAILURE AND DUPLICATE SUBMISSION PROTECTION
  // ========================================================

  for (const editing of [false, true]) {

    const label = editing ? "PATCH" : "POST";

    console.log(`\n===== ${label} PENDING REQUEST AND FAILURE =====`);

    const { page, context, state } =
      await createScenario();

    await populateDraft(page, editing);

    state.mutations = [];

    let release;

    const gate = new Promise((resolve) => {
      release = resolve;
    });

    state.saveHandler = async (route) => {

      await gate;

      await route.fulfill({
        status: 500,
        json: {
          error: "Synthetic server save failure",
        },
      });
    };

    try {

      await saveButton(page, editing).click();

      await expect.poll(
        () => state.mutations.length,
        { timeout: 10000 }
      ).toBe(1);

      assertPayload(state.mutations[0], editing);

      pass(`${label}: exact normalized submission payload verified.`);

      await assertPendingControls(page, editing);

      pass(`${label}: pending submission restricts mutation controls.`);

      // Deliberately dispatch additional submit events while
      // the original request remains unresolved.

      await page.locator("#knowledge-title").evaluate(
        (element) => {

          const form = element.closest("form");

          if (!form) {
            throw new Error("Knowledge form not found.");
          }

          for (let i = 0; i < 5; i++) {

            form.dispatchEvent(
              new Event("submit", {
                bubbles: true,
                cancelable: true,
              })
            );
          }
        }
      );

      // Bounded observation of attempted concurrent requests.

      await page.waitForTimeout(300);

      assert.equal(state.mutations.length, 1);

      pass(`${label}: repeated submit events did not create overlapping requests.`);

    } finally {
      release();
    }

    await expect(
      notification(
        page,
        "Knowledge record could not be saved"
      )
    ).toBeVisible();

    await expect(
      notification(page, "Synthetic server save failure")
    ).toBeVisible();

    await assertDraft(page, editing);

    await expect(
      saveButton(page, editing)
    ).toBeEnabled();

    await assertNoSuccess(page);

    assert.equal(state.mutations.length, 1);

    pass(`${label}: server rejection preserves draft and restores submission controls.`);

    // Confirm an intentional retry is possible and uses
    // the same payload, rather than silently changing it.

    state.saveHandler = async (route) => {

      await route.fulfill({
        status: 400,
        json: {
          error: "Synthetic retry validation rejection",
        },
      });
    };

    await saveButton(page, editing).click();

    await expect(
      notification(
        page,
        "Synthetic retry validation rejection"
      )
    ).toBeVisible();

    await expect(
      saveButton(page, editing)
    ).toBeEnabled();

    assert.equal(state.mutations.length, 2);

    assert.deepEqual(
      state.mutations[1],
      state.mutations[0]
    );

    await assertDraft(page, editing);

    await assertNoSuccess(page);

    pass(`${label}: intentional retry preserves exact payload and draft.`);

    await context.close();
  }

  // ========================================================
  // NETWORK INTERRUPTION, VALIDATION, AND INVALID JSON
  // ========================================================

  const failureCases = [
    {
      name: "Network interruption",
      editing: false,
      handler: (route) => route.abort("failed"),
    },
    {
      name: "Validation rejection",
      editing: false,
      message: "Synthetic field validation rejection",
      handler: (route) => route.fulfill({
        status: 400,
        json: {
          error: "Synthetic field validation rejection",
        },
      }),
    },
    {
      name: "Malformed JSON response",
      editing: true,
      handler: (route) => route.fulfill({
        status: 500,
        contentType: "text/html",
        body: "<html>Simulated upstream failure</html>",
      }),
    },
  ];

  for (const scenario of failureCases) {

    console.log(`\n===== ${scenario.name} =====`);

    const { page, context, state } =
      await createScenario();

    await populateDraft(page, scenario.editing);

    state.mutations = [];

    state.saveHandler = scenario.handler;

    await saveButton(page, scenario.editing).click();

    await expect(
      notification(
        page,
        "Knowledge record could not be saved"
      )
    ).toBeVisible();

    if (scenario.message) {

      await expect(
        notification(page, scenario.message)
      ).toBeVisible();
    }

    await expect(
      saveButton(page, scenario.editing)
    ).toBeEnabled();

    assert.equal(state.mutations.length, 1);

    assertPayload(
      state.mutations[0],
      scenario.editing
    );

    await assertDraft(page, scenario.editing);

    await assertNoSuccess(page);

    pass(`${scenario.name}: all draft fields and selections preserved.`);

    pass(`${scenario.name}: submission controls recovered without false success.`);

    await context.close();
  }

  // ========================================================
  // PROJECT RELATIONSHIP CONFLICT
  // ========================================================

  console.log("\n===== PROJECT RELATIONSHIP CONFLICT =====");

  {
    const { page, context, state } =
      await createScenario();

    await populateDraft(page, false);

    state.mutations = [];

    state.saveHandler = async (route) => {

      state.projects = "missing-a1";

      await route.fulfill({
        status: 409,
        json: {
          error: "One or more selected Projects are unavailable. Refresh the Project list and try again.",
        },
      });
    };

    await saveButton(page, false).click();

    await expect(
      notification(page, "Knowledge save requires review")
    ).toBeVisible();

    await expect(
      page.getByText("Selected Projects unavailable", {
        exact: true,
      })
    ).toBeVisible({ timeout: 30000 });

    await assertDraftText(page);

    await expect(
      page.getByText("2 / 100 Projects selected", {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      checkbox(page, "QA Project A1")
    ).toHaveCount(0);

    await expect(
      checkbox(page, "QA Project A2")
    ).toBeChecked();

    await expect(
      page.getByText(projectA1, { exact: true })
    ).toBeVisible();

    await expect(
      saveButton(page, false)
    ).toBeDisabled();

    assert.equal(state.mutations.length, 1);

    assertPayload(state.mutations[0], false);

    await assertNoSuccess(page);

    pass("Project conflict refresh preserves fields and unavailable selection.");

    pass("Saving remains blocked while selected Project is unavailable.");

    state.projects = "normal";

    await button(page, "Refresh Projects").click();

    await expect(
      saveButton(page, false)
    ).toBeEnabled({ timeout: 30000 });

    await assertDraft(page, false);

    assert.equal(state.mutations.length, 1);

    pass("Restored Project availability recovers submission without losing draft.");

    await context.close();
  }

  // ========================================================
  // STALE EDIT TOKEN CONFLICT
  // ========================================================

  console.log("\n===== STALE EDIT TOKEN CONFLICT =====");

  {
    const { page, context, state } =
      await createScenario();

    await populateDraft(page, true);

    state.mutations = [];

    state.saveHandler = async (route) => {

      await route.fulfill({
        status: 409,
        json: {
          code: "knowledge_edit_conflict",
          error: "Synthetic concurrent edit conflict",
        },
      });
    };

    await saveButton(page, true).click();

    await expect(
      notification(page, "Concurrent edit detected")
    ).toBeVisible();

    await expect(
      page.getByText(
        /Saving is blocked until the latest record is loaded/
      )
    ).toBeVisible();

    await assertDraft(page, true);

    await expect(
      saveButton(page, true)
    ).toBeDisabled();

    assert.equal(state.mutations.length, 1);

    assertPayload(state.mutations[0], true);

    await assertNoSuccess(page);

    pass("Stale edit token preserves draft and blocks resubmission.");

    await confirmAction(
      page,
      "Discard Edit and Reload",
      false,
      /Discard the current edit and reload/
    );

    await assertDraft(page, true);

    await expect(
      saveButton(page, true)
    ).toBeDisabled();

    pass("Declined conflict recovery preserves complete draft.");

    await confirmAction(
      page,
      "Discard Edit and Reload",
      true,
      /Discard the current edit and reload/
    );

    await ready(page);

    const fields = formFields(page);

    await expect(fields.title).toHaveValue("");

    await expect(fields.category).toHaveValue("Procedures");

    await expect(fields.description).toHaveValue("");

    await expect(fields.tags).toHaveValue("");

    await expect(
      page.getByText("0 / 100 Projects selected", {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      button(page, "Discard Edit and Reload")
    ).toHaveCount(0);

    assert.equal(state.mutations.length, 1);

    pass("Accepted conflict recovery reloads library and resets creation form.");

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

  console.log("\n===== SAVE RECOVERY SUMMARY =====");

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