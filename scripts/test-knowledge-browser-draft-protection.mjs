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

  application_name: "opossum-browser-draft-protection",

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

  console.log("\n===== DRAFT PROTECTION AND CANCELLATION =====");

  {

    const { page, context, state } =
      await createScenario();

    await ready(page);

    const originalCard = card(page);

    const otherCard = page.locator(
      "#knowledge-record-a0500000-0000-4000-8000-000400000002"
    );

    const titleField = page.locator("#knowledge-title");

    const categoryField = page.locator("#knowledge-category");

    const descriptionField = page.locator("#knowledge-description");

    const tagsField = page.locator("#knowledge-tags");

    const original = await db.query(`

      SELECT to_jsonb(k) AS record

      FROM public.knowledge_records k

      WHERE record_id = $1

    `, [knowledgeId]);

    assert.equal(original.rowCount, 1);

    const originalRecord = original.rows[0].record;

    const originalRelationships = await db.query(`

      SELECT to_jsonb(rel) AS relationship

      FROM public.opossum_relationships rel

      WHERE source_record_id = $1

      ORDER BY target_record_id

    `, [knowledgeId]);

    async function assertPersistedRecordUnchanged() {

      const current = await db.query(`

        SELECT to_jsonb(k) AS record

        FROM public.knowledge_records k

        WHERE record_id = $1

      `, [knowledgeId]);

      assert.deepEqual(

        current.rows,

        original.rows

      );

      const relationships = await db.query(`

        SELECT to_jsonb(rel) AS relationship

        FROM public.opossum_relationships rel

        WHERE source_record_id = $1

        ORDER BY target_record_id

      `, [knowledgeId]);

      assert.deepEqual(

        relationships.rows,

        originalRelationships.rows

      );

    }

    async function beginEdit() {

      await originalCard.getByRole("button", {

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

        button(page, "Update Knowledge Record")

      ).toBeEnabled();

    }

    async function assertOriginalForm() {

      await expect(titleField)

        .toHaveValue(originalRecord.title);

      await expect(categoryField)

        .toHaveValue(originalRecord.category);

      await expect(descriptionField)

        .toHaveValue(originalRecord.description);

      await expect(tagsField)

        .toHaveValue(originalRecord.tags.join(", "));

    }

    await beginEdit();

    await assertOriginalForm();

    pass("Edit mode accurately populates persisted Knowledge fields.");

    await expect(

      page.getByText("0 / 100 Projects selected", {

        exact: true,

      })

    ).toBeVisible();

    pass("Original empty active Project selection populated.");

    const draft = {

      title: "QA Protected Unsaved Edit",

      category: "Procedures",

      description:
        "Unsaved draft must survive declined cancellation.",

      tags: "qa, draft, protection",

    };

    await titleField.fill(draft.title);

    await categoryField.selectOption(draft.category);

    await descriptionField.fill(draft.description);

    await tagsField.fill(draft.tags);

    await checkbox(page, "QA Project A1").check();

    await checkbox(page, "QA Project A2").check();

    async function assertDraft() {

      await expect(titleField)

        .toHaveValue(draft.title);

      await expect(categoryField)

        .toHaveValue(draft.category);

      await expect(descriptionField)

        .toHaveValue(draft.description);

      await expect(tagsField)

        .toHaveValue(draft.tags);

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

    }

    await assertDraft();

    pass("All editable draft fields and Project selections populated.");

    await assertPersistedRecordUnchanged();

    pass("Unsaved edits do not modify persisted Knowledge or relationships.");

    // ====================================================
    // PREVENT ACCIDENTAL RECORD SWITCHING
    // ====================================================

    await expect(otherCard).toBeVisible();

    await expect(

      otherCard.getByRole("button", {

        name: "Edit",

        exact: true,

      })

    ).toBeDisabled();

    await expect(

      originalCard.getByRole("button", {

        name: "Edit",

        exact: true,

      })

    ).toBeDisabled();

    pass("All record Edit controls disabled during active editing.");

    // ====================================================
    // DECLINE CANCELLATION
    // ====================================================

    await confirmAction(

      page,

      "Cancel Edit",

      false,

      /Discard the current Knowledge edit/

    );

    await assertDraft();

    await expect(

      button(page, "Update Knowledge Record")

    ).toBeEnabled();

    pass("Declined cancellation preserves every draft field and selection.");

    await assertPersistedRecordUnchanged();

    pass("Declined cancellation does not modify database records.");

    // ====================================================
    // REFRESH PROJECTS DURING EDITING
    // ====================================================

    state.projects = "normal";

    const refreshResponse = page.waitForResponse(

      (response) =>

        new URL(response.url()).pathname === "/api/projects" &&

        response.request().method() === "GET",

      { timeout: 30000 }

    );

    const [refresh] = await Promise.all([

      refreshResponse,

      button(page, "Refresh Projects").click(),

    ]);

    assert.equal(refresh.status(), 200);

    await expect(

      button(page, "Update Knowledge Record")

    ).toBeEnabled();

    await assertDraft();

    pass("Successful Project refresh preserves complete edit draft.");

    // ====================================================
    // ACCEPT CANCELLATION
    // ====================================================

    await confirmAction(

      page,

      "Cancel Edit",

      true,

      /Discard the current Knowledge edit/

    );

    await expect(

      page.getByRole("heading", {

        name: "Add Knowledge Record",

        exact: true,

      })

    ).toBeVisible();

    await expect(titleField).toHaveValue("");

    await expect(categoryField).toHaveValue("Procedures");

    await expect(descriptionField).toHaveValue("");

    await expect(tagsField).toHaveValue("");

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

    pass("Accepted cancellation resets every draft field and selection.");

    await expect(

      button(page, "Cancel Edit")

    ).toHaveCount(0);

    await expect(

      button(page, "Save Knowledge Record")

    ).toBeEnabled();

    await expect(

      otherCard.getByRole("button", {

        name: "Edit",

        exact: true,

      })

    ).toBeEnabled();

    pass("Cancellation restores creation mode and record editing controls.");

    await assertPersistedRecordUnchanged();

    pass("Accepted cancellation leaves persisted records unchanged.");

    // ====================================================
    // REOPEN ORIGINAL RECORD
    // ====================================================

    await beginEdit();

    await assertOriginalForm();

    pass("Reopening cancelled record retrieves original persisted fields.");

    await expect(

      page.getByText("0 / 100 Projects selected", {

        exact: true,

      })

    ).toBeVisible();

    pass("Cancelled Project selections do not reappear.");

    await confirmAction(

      page,

      "Cancel Edit",

      true,

      /Discard the current Knowledge edit/

    );

    // ====================================================
    // PRESERVE EXISTING PERSISTED RELATIONSHIPS
    // ====================================================

    const linkedRecordId =
      "a0500000-0000-4000-8000-000400000002";

    const linkedBaseline = await db.query(`

      SELECT to_jsonb(rel) AS relationship

      FROM public.opossum_relationships rel

      WHERE source_record_id = $1

      ORDER BY target_record_id

    `, [linkedRecordId]);

    assert.equal(linkedBaseline.rowCount, 1);

    assert.equal(

      linkedBaseline.rows[0].relationship.target_record_id,

      "a0500000-0000-4000-8000-000300000002"

    );

    await otherCard.getByRole("button", {

      name: "Edit",

      exact: true,

    }).click();

    await expect(

      checkbox(page, "QA Project A2")

    ).toBeChecked();

    pass("Persisted Project association populated in edit mode.");

    await confirmAction(

      page,

      "Clear Selections",

      true,

      /Clear all current Project selections/

    );

    await expect(

      page.getByText("0 / 100 Projects selected", {

        exact: true,

      })

    ).toBeVisible();

    pass("Confirmed clearing removes only draft selections.");

    await confirmAction(

      page,

      "Cancel Edit",

      true,

      /Discard the current Knowledge edit/

    );

    const linkedAfter = await db.query(`

      SELECT to_jsonb(rel) AS relationship

      FROM public.opossum_relationships rel

      WHERE source_record_id = $1

      ORDER BY target_record_id

    `, [linkedRecordId]);

    assert.deepEqual(

      linkedAfter.rows,

      linkedBaseline.rows

    );

    pass("Cancelled relationship removal preserves exact persisted relationship.");

    await otherCard.getByRole("button", {

      name: "Edit",

      exact: true,

    }).click();

    await expect(

      checkbox(page, "QA Project A2")

    ).toBeChecked();

    pass("Reopening linked record restores original Project selection.");

    await confirmAction(

      page,

      "Cancel Edit",

      true,

      /Discard the current Knowledge edit/

    );

    await assertPersistedRecordUnchanged();

    pass("Original browser Knowledge record remains unchanged.");

    await context.close();

  }

  // ======================================================
  // STRICT UNSAVED CREATION DRAFT REGRESSION
  // ======================================================

  console.log("\n===== STRICT CREATION DRAFT PROTECTION =====");

  {
    const { page, context } = await createScenario();

    await ready(page);

    const linkedRecordId =
      "a0500000-0000-4000-8000-000400000002";

    const linkedCard = page.locator(
      `#knowledge-record-${linkedRecordId}`
    );

    const editControl = linkedCard.getByRole("button", {
      name: "Edit",
      exact: true,
    });

    const fields = {
      title: page.locator("#knowledge-title"),
      category: page.locator("#knowledge-category"),
      description: page.locator("#knowledge-description"),
      tags: page.locator("#knowledge-tags"),
    };

    {
      const draftTitle = "Draft navigation check";
      const knowledgeUrl = page.url();
      const projectPath = "/projects/a0500000-0000-4000-8000-000300000001";
      const expectedUrl = new URL(projectPath, knowledgeUrl).href;
      const link = page.locator('[id^="knowledge-record-"]')
        .getByRole("link", { name: /^QA Project A1\b/ }).first();

      await expect(fields.title).toHaveValue("");
      await fields.title.fill(draftTitle);
      await expect(link).toHaveAttribute("href", projectPath);
      await expect(link).toHaveAttribute("target", "_blank");

      const [projectTab] = await Promise.all([
        page.waitForEvent("popup", { timeout: 15000 }),
        link.click(),
      ]);

      try {
        await expect(projectTab).toHaveURL(expectedUrl);
        await expect(
          projectTab.getByRole("heading", { name: "QA Project A1", exact: true }).first()
        ).toBeVisible();
        await expect(page).toHaveURL(knowledgeUrl);
        await expect(fields.title).toHaveValue(draftTitle);

        await projectTab.getByRole("navigation", { name: "Project workspace sections" })
          .getByRole("button", { name: "Knowledge", exact: true }).click();

        const relatedCard = projectTab.locator("article[data-knowledge-id]").last();
        await expect(relatedCard).toBeVisible();
        const recordId = await relatedCard.getAttribute("data-knowledge-id");
        const titleLink = relatedCard.locator("h3 a");
        await expect(titleLink).toBeVisible();
        const title = (await titleLink.innerText()).trim();
        const fragment = "#knowledge-record-" + recordId;
        const destination = "/knowledge" + fragment;

        await expect(titleLink).toHaveAttribute("href", destination);
        await expect(titleLink).toHaveAttribute("target", "_blank");

        const [knowledgeTab] = await Promise.all([
          projectTab.waitForEvent("popup", { timeout: 15000 }),
          titleLink.click(),
        ]);

        try {
          await expect(knowledgeTab).toHaveURL(new URL(destination, knowledgeUrl).href);
          const targetCard = knowledgeTab.locator("article" + fragment);
          await expect(targetCard.getByRole("heading", { name: title, exact: true })).toBeVisible();
          await expect(targetCard).toBeInViewport();
          await expect(projectTab).toHaveURL(expectedUrl);
          await expect(fields.title).toHaveValue(draftTitle);
          pass("Project title link opens the exact Knowledge card in view.");
        } finally {
          await knowledgeTab.close();
        }
      } finally {
        await projectTab.close();
      }

      await fields.title.fill("");
      pass("Project navigation preserves the unsaved Knowledge draft.");
    }

    const emptyDraft = {
      title: "",
      category: "Procedures",
      description: "",
      tags: "",
      projects: [],
    };

    const persisted = await db.query(`
      SELECT to_jsonb(k) AS record
      FROM public.knowledge_records k
      WHERE record_id = $1
    `, [linkedRecordId]);

    assert.equal(persisted.rowCount, 1);

    const persistedRecord = persisted.rows[0].record;

    const relationships = await db.query(`
      SELECT to_jsonb(rel) AS relationship
      FROM public.opossum_relationships rel
      WHERE source_record_id = $1
      ORDER BY target_record_id
    `, [linkedRecordId]);

    assert.equal(relationships.rowCount, 1);

    assert.equal(
      relationships.rows[0].relationship.target_record_id,
      "a0500000-0000-4000-8000-000300000002"
    );

    const persistedForm = {
      title: persistedRecord.title,
      category: persistedRecord.category,
      description: persistedRecord.description,
      tags: persistedRecord.tags.join(", "),
      projects: ["QA Project A2"],
    };

    async function assertForm(expected, editing) {
      await expect(fields.title).toHaveValue(expected.title);

      await expect(fields.category).toHaveValue(expected.category);

      await expect(fields.description)
        .toHaveValue(expected.description);

      await expect(fields.tags).toHaveValue(expected.tags);

      for (const name of ["QA Project A1", "QA Project A2"]) {
        const control = checkbox(page, name);

        if (expected.projects.includes(name)) {
          await expect(control).toBeChecked();
        } else {
          await expect(control).not.toBeChecked();
        }
      }

      await expect(
        page.getByText(
          `${expected.projects.length} / 100 Projects selected`,
          { exact: true }
        )
      ).toBeVisible();

      await expect(
        page.getByRole("heading", {
          name: editing
            ? "Edit Knowledge Record"
            : "Add Knowledge Record",
          exact: true,
        })
      ).toBeVisible();

      await expect(
        button(
          page,
          editing
            ? "Update Knowledge Record"
            : "Save Knowledge Record"
        )
      ).toBeEnabled();
    }

    async function resetCreationMode() {
      await confirmAction(
        page,
        "Cancel Edit",
        true,
        /Discard the current Knowledge edit/
      );

      await assertForm(emptyDraft, false);

      await expect(editControl).toBeEnabled();
    }

    async function populateDraft(draft) {
      await assertForm(emptyDraft, false);

      await fields.title.fill(draft.title);

      await fields.category.selectOption(draft.category);

      await fields.description.fill(draft.description);

      await fields.tags.fill(draft.tags);

      for (const name of draft.projects) {
        await checkbox(page, name).check();
      }

      await assertForm(draft, false);
    }

    async function confirmDraftSwitch(accept) {
      await expect(editControl).toBeEnabled();

      const dialogPromise = page.waitForEvent(
        "dialog",
        { timeout: 10000 }
      ).then(async (dialog) => {
        let verified = false;

        try {
          assert.equal(dialog.type(), "confirm");

          assert.match(
            dialog.message(),
            /Discard the unsaved new Knowledge record and edit the selected record instead/
          );

          assert.match(
            dialog.message(),
            /Unsaved changes will be lost/
          );

          verified = true;

        } finally {
          if (verified && accept) {
            await dialog.accept();
          } else {
            await dialog.dismiss();
          }
        }
      });

      await Promise.all([
        dialogPromise,
        editControl.click(),
      ]);
    }

    // Clean creation form must not display a confirmation.

    await assertForm(emptyDraft, false);

    let unexpectedDialogs = 0;

    const unexpectedDialog = async (dialog) => {
      unexpectedDialogs++;
      await dialog.dismiss();
    };

    page.on("dialog", unexpectedDialog);

    try {
      await editControl.click();

      await assertForm(persistedForm, true);

      assert.equal(unexpectedDialogs, 0);

      pass("Empty creation form opens existing record without confirmation.");

    } finally {
      page.off("dialog", unexpectedDialog);
    }

    await resetCreationMode();

    // Each field must independently activate draft protection.

    const cases = [
      {
        name: "Title-only draft",
        changes: { title: "QA Unsaved Title" },
      },
      {
        name: "Category-only draft",
        changes: { category: "Other" },
      },
      {
        name: "Description-only draft",
        changes: { description: "QA Unsaved Description" },
      },
      {
        name: "Tags-only draft",
        changes: { tags: "qa, unsaved, tags" },
      },
      {
        name: "Project-only draft",
        changes: { projects: ["QA Project A1"] },
      },
      {
        name: "Whitespace-only title",
        changes: { title: "   " },
      },
      {
        name: "Whitespace-only description",
        changes: { description: "   " },
      },
      {
        name: "Whitespace-only tags",
        changes: { tags: "   " },
      },
      {
        name: "Complete creation draft",
        changes: {
          title: "QA Complete Unsaved Creation",
          category: "Other",
          description: "Every creation field must survive.",
          tags: "qa, complete, draft",
          projects: ["QA Project A1", "QA Project A2"],
        },
      },
    ];

    for (const scenario of cases) {
      console.log(`\n--- ${scenario.name} ---`);

      const draft = {
        ...emptyDraft,
        ...scenario.changes,
      };

      await populateDraft(draft);

      await confirmDraftSwitch(false);

      await assertForm(draft, false);

      pass(`${scenario.name}: declining confirmation preserves complete draft.`);

      await confirmDraftSwitch(true);

      await assertForm(persistedForm, true);

      pass(`${scenario.name}: accepting confirmation loads exact persisted fields and Project selection.`);

      await resetCreationMode();

      pass(`${scenario.name}: cancellation restores clean creation form.`);
    }

    // Confirm selected record and relationships remain unchanged.

    const recordAfter = await db.query(`
      SELECT to_jsonb(k) AS record
      FROM public.knowledge_records k
      WHERE record_id = $1
    `, [linkedRecordId]);

    assert.deepEqual(recordAfter.rows, persisted.rows);

    pass("Creation draft switching preserves persisted Knowledge record.");

    const relationshipsAfter = await db.query(`
      SELECT to_jsonb(rel) AS relationship
      FROM public.opossum_relationships rel
      WHERE source_record_id = $1
      ORDER BY target_record_id
    `, [linkedRecordId]);

    assert.deepEqual(
      relationshipsAfter.rows,
      relationships.rows
    );

    pass("Creation draft switching preserves exact persisted relationships.");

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

  console.log("\n===== DRAFT PROTECTION SUMMARY =====");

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