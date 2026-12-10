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

  application_name: "opossum-browser-live-persistence",

  connectionTimeoutMillis: 5000,

  statement_timeout: 30000,

  lock_timeout: 15000,

});

let browser;

let connected = false;

let verifiedDatabase = false;

let baseline;
let liveRecordId = null;

const liveRunId = randomUUID();

const changedTables = {
  knowledge_records: "record_id",
  opossum_records: "id",
  opossum_core_identity_registry: "record_id",
  opossum_relationships: "source_record_id",
  opossum_audit_log: "record_id",
};

const expectedDeltas = {
  knowledge_records: 1,
  opossum_records: 1,
  opossum_core_identity_registry: 1,
  opossum_relationships: 1,
  opossum_audit_log: 3,
};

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

async function fingerprints(excludedId = null) {

  if (excludedId !== null) {

    assert.match(
      excludedId,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
  }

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
      ${
        excludedId && changedTables[tablename]
          ? `WHERE t."${changedTables[tablename]}"
               IS DISTINCT FROM '${excludedId}'::uuid`
          : ""
      }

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

  assert.ok(process.argv[2]);

  const baselineReport = fs.readFileSync(
    process.argv[2],
    "utf8"
  );

  assert.ok(
    baselineReport.includes("Overall status: PASS")
  );

  assert.ok(
    baselineReport.includes("Process exit code: 0")
  );

  const recordedBaseline = {};

  for (const line of baselineReport.split(/\r?\n/)) {

    if (!line.startsWith('{"table":')) continue;

    const row = JSON.parse(line);

    assert.ok(
      !Object.hasOwn(recordedBaseline, row.table)
    );

    recordedBaseline[row.table] = {
      count: row.count,
      fingerprint: row.fingerprint,
    };
  }

  assert.equal(
    Object.keys(recordedBaseline).length,
    52
  );

  assert.deepEqual(baseline, recordedBaseline);

  pass("All 52 database fingerprints match the recovery checkpoint.");

  console.log(`Live regression run ID: ${liveRunId}`);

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

  console.log("\n===== LIVE PERSISTENCE AND RECOVERY =====");

  const projectA2 =
    "a0500000-0000-4000-8000-000300000002";

  const { page, context, state } =
    await createScenario();

  await ready(page);

  const form = {
    title: page.locator("#knowledge-title"),
    category: page.locator("#knowledge-category"),
    description: page.locator("#knowledge-description"),
    tags: page.locator("#knowledge-tags"),
  };

  const creation = {
    workspaceId,
    title: `QA Live Persistence ${liveRunId}`,
    category: "Research",
    description: "Live transaction and recovery creation.",
    tags: ["qa", "live-persistence"],
    projectIds: [projectA1, projectA2].sort(),
  };

  const update = {
    ...creation,
    category: "Other",
    description: "Live recovery update: Project A1 removed.",
    projectIds: [projectA2],
  };

  state.mutations = [];

  let forwardedMutations = 0;
  let stage = null;
  let recoveredToken = null;

  function notification(title) {

    return page.locator('[aria-label="Notifications"]')
      .getByText(title, { exact: true });
  }

  function liveCard() {

    assert.ok(liveRecordId);

    return page.locator(
      `#knowledge-record-${liveRecordId}`
    );
  }

  async function populate(payload) {

    await form.title.fill(payload.title);

    await form.category.selectOption(payload.category);

    await form.description.fill(payload.description);

    await form.tags.fill(payload.tags.join(", "));

    for (const [name, id] of [
      ["QA Project A1", projectA1],
      ["QA Project A2", projectA2],
    ]) {

      await checkbox(page, name).setChecked(
        payload.projectIds.includes(id)
      );
    }
  }

  async function snapshot() {

    assert.ok(liveRecordId);

    const record = await db.query(`
      SELECT to_jsonb(k) AS row
      FROM public.knowledge_records k
      WHERE record_id = $1
    `, [liveRecordId]);

    const core = await db.query(`
      SELECT to_jsonb(r) AS row
      FROM public.opossum_records r
      WHERE id = $1
    `, [liveRecordId]);

    const registry = await db.query(`
      SELECT to_jsonb(r) AS row
      FROM public.opossum_core_identity_registry r
      WHERE record_id = $1
    `, [liveRecordId]);

    const relationships = await db.query(`
      SELECT to_jsonb(r) AS row
      FROM public.opossum_relationships r
      WHERE source_record_id = $1
      ORDER BY target_record_id
    `, [liveRecordId]);

    const audit = await db.query(`
      SELECT to_jsonb(a) AS row
      FROM public.opossum_audit_log a
      WHERE record_id = $1
      ORDER BY id
    `, [liveRecordId]);

    assert.equal(record.rowCount, 1);
    assert.equal(core.rowCount, 1);
    assert.equal(registry.rowCount, 1);

    return {
      record: record.rows[0].row,
      core: core.rows[0].row,
      registry: registry.rows[0].row,
      relationships: relationships.rows.map(
        (entry) => entry.row
      ),
      audit: audit.rows.map(
        (entry) => entry.row
      ),
    };
  }

  function assertPersisted(snapshot, payload) {

    assert.equal(
      snapshot.record.record_id,
      liveRecordId
    );

    assert.equal(
      snapshot.record.workspace_id,
      workspaceId
    );

    for (const field of [
      "title",
      "category",
      "description",
      "tags",
    ]) {

      assert.deepEqual(
        snapshot.record[field],
        payload[field]
      );
    }

    assert.equal(snapshot.core.id, liveRecordId);

    assert.equal(
      snapshot.core.workspace_id,
      workspaceId
    );

    assert.equal(snapshot.core.module_key, "knowledge");
    assert.equal(snapshot.core.record_type, "knowledge");
    assert.equal(snapshot.core.lifecycle_status, "active");
    assert.equal(snapshot.core.created_by, ownerId);
    assert.equal(snapshot.core.archived_at, null);
    assert.equal(snapshot.core.deleted_at, null);

    assert.equal(
      snapshot.registry.record_id,
      liveRecordId
    );

    assert.equal(
      snapshot.registry.workspace_id,
      workspaceId
    );

    assert.equal(
      snapshot.registry.module_key,
      "knowledge"
    );

    assert.equal(
      snapshot.registry.record_type,
      "knowledge"
    );

    assert.equal(
      snapshot.registry.identity_status,
      "occupied"
    );

    assert.equal(snapshot.registry.retired_at, null);

    assert.deepEqual(
      snapshot.relationships.map(
        (relationship) => relationship.target_record_id
      ).sort(),
      [...payload.projectIds].sort()
    );

    for (const relationship of snapshot.relationships) {

      assert.equal(
        relationship.workspace_id,
        workspaceId
      );

      assert.equal(
        relationship.source_record_id,
        liveRecordId
      );

      assert.equal(
        relationship.relationship_type,
        "related_to"
      );
    }
  }

  async function assertRelationshipSnapshot(
    actual,
    expected
  ) {

    assert.ok(actual);
    assert.ok(expected);

    const left = { ...actual };
    const right = { ...expected };

    for (const field of ["created_at", "updated_at"]) {

      assert.equal(typeof left[field], "string");
      assert.equal(typeof right[field], "string");

      const result = await db.query(`
        SELECT
          $1::timestamptz = $2::timestamptz AS equal
      `, [left[field], right[field]]);

      assert.equal(result.rows[0].equal, true);

      delete left[field];
      delete right[field];
    }

    assert.deepEqual(left, right);
  }

  function assertAuditIdentity(entry) {

    assert.equal(entry.record_id, liveRecordId);
    assert.equal(entry.workspace_id, workspaceId);
    assert.equal(entry.actor_user_id, ownerId);
    assert.equal(entry.module_key, "knowledge");
  }

  // Permit only two explicitly authorized mutations.
  // All other mutation requests remain blocked.

  state.saveHandler = async (route, body) => {

    assert.ok(stage);

    assert.equal(stage.forwarded, false);

    assert.equal(
      route.request().method(),
      stage.method
    );

    assert.equal(
      forwardedMutations,
      stage.method === "POST" ? 0 : 1
    );

    assert.equal(
      new URL(route.request().url()).origin,
      baseURL
    );

    assert.deepEqual(body, stage.payload);

    // Set the guard before forwarding the request.
    // No automatic retries or redirects are permitted.

    stage.forwarded = true;
    forwardedMutations++;

    console.log(
      `LIVE REQUEST ${forwardedMutations}: ${stage.method}`
    );

    const response = await route.fetch({
      maxRedirects: 0,
      maxRetries: 0,
      timeout: 45000,
    });

    console.log(
      `LIVE RESPONSE: ${response.status()}`
    );

    assert.equal(
      response.status(),
      stage.method === "POST" ? 201 : 200
    );

    const result = await response.json();

    assert.ok(result.knowledge);

    assert.match(
      result.knowledge.id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );

    if (stage.method === "POST") {

      liveRecordId = result.knowledge.id;

      console.log(
        `PERSISTED KNOWLEDGE ID: ${liveRecordId}`
      );

    } else {

      assert.equal(
        result.knowledge.id,
        liveRecordId
      );
    }

    for (const field of [
      "title",
      "category",
      "description",
      "tags",
    ]) {

      assert.deepEqual(
        result.knowledge[field],
        stage.payload[field]
      );
    }

    stage.committed = true;

    // Deliver the real application response to the browser.

    await route.fulfill({ response });
  };

  state.readHandler = async (route) => {

    if (
      stage &&
      stage.committed &&
      !stage.refreshFailed
    ) {

      stage.refreshFailed = true;

      if (stage.method === "POST") {

        await route.fulfill({
          status: 503,
          json: {
            error: "Synthetic post-commit retrieval failure",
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

    // Recovery retrieves actual persisted database records.

    await route.continue();
  };

  async function executeSave(method, payload) {

    const editing = method === "PATCH";

    stage = {
      method,
      payload: editing
        ? {
            ...payload,
            knowledgeId: liveRecordId,
            expectedEditToken: recoveredToken,
          }
        : payload,
      forwarded: false,
      committed: false,
      refreshFailed: false,
    };

    await populate(payload);

    await button(
      page,
      editing
        ? "Update Knowledge Record"
        : "Save Knowledge Record"
    ).click();

    await expect(
      notification(
        editing
          ? "Knowledge record updated"
          : "Knowledge record created"
      )
    ).toBeVisible({ timeout: 60000 });

    await expect(
      notification("Library refresh required")
    ).toBeVisible({ timeout: 30000 });

    assert.equal(stage.forwarded, true);
    assert.equal(stage.committed, true);
    assert.equal(stage.refreshFailed, true);

    await expect(
      notification("Knowledge record could not be saved")
    ).toHaveCount(0);

    pass(`${method}: actual successful save distinguished from refresh failure.`);

    await expect(form.title).toHaveValue("");
    await expect(form.category).toHaveValue("Procedures");
    await expect(form.description).toHaveValue("");
    await expect(form.tags).toHaveValue("");

    await expect(
      page.getByText("0 / 100 Projects selected", {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeDisabled();

    await expect(form.title).toBeDisabled();

    pass(`${method}: acknowledged save clears draft and blocks further submission.`);

    const current = await snapshot();

    assertPersisted(current, payload);

    pass(`${method}: committed database fields, CORE identity, registry and relationships verified.`);

    // Recover the library through an actual GET request.

    const responsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/knowledge" &&
        response.request().method() === "GET",
      { timeout: 30000 }
    );

    const [response] = await Promise.all([
      responsePromise,
      button(
        page,
        editing ? "Reload Library" : "Try again"
      ).click(),
    ]);

    assert.equal(response.status(), 200);

    const data = await response.json();

    assert.equal(data.workspaceId, workspaceId);
    assert.equal(data.count, data.records.length);

    const matching = data.records.filter(
      (record) => record.id === liveRecordId
    );

    assert.equal(matching.length, 1);

    const record = matching[0];

    for (const field of [
      "title",
      "category",
      "description",
      "tags",
    ]) {

      assert.deepEqual(
        record[field],
        payload[field]
      );
    }

    assert.deepEqual(
      [...record.projectIds].sort(),
      [...payload.projectIds].sort()
    );

    assert.match(
      record.editToken,
      /^[0-9a-f]{64}$/
    );

    recoveredToken = record.editToken;

    await expect(liveCard()).toBeVisible();

    await expect(
      liveCard().getByText(
        payload.description,
        { exact: true }
      )
    ).toBeVisible();

    await expect(
      liveCard().getByText("QA Project A2", {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      liveCard().getByText("QA Project A1", {
        exact: true,
      })
    ).toHaveCount(editing ? 0 : 1);

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeEnabled();

    assert.equal(
      forwardedMutations,
      editing ? 2 : 1
    );

    assert.equal(
      state.mutations.length,
      forwardedMutations
    );

    assert.deepEqual(
      await snapshot(),
      current
    );

    pass(`${method}: actual persisted record recovered through read-only retrieval without another mutation.`);

    return current;
  }

  // ======================================================
  // LIVE CREATION
  // ======================================================

  const created = await executeSave("POST", creation);

  assert.equal(created.relationships.length, 2);
  assert.equal(created.audit.length, 2);

  for (const relationship of created.relationships) {

    const entries = created.audit.filter(
      (entry) =>
        entry.action === "knowledge.relationship.created" &&
        entry.new_data?.id === relationship.id
    );

    assert.equal(entries.length, 1);

    assertAuditIdentity(entries[0]);

    assert.equal(entries[0].previous_data, null);

    await assertRelationshipSnapshot(
      entries[0].new_data,
      relationship
    );
  }

  pass("Both relationship creation audits match exact persisted relationships.");

  const originalToken = recoveredToken;

  // ======================================================
  // LIVE UPDATE
  // ======================================================

  await liveCard().getByRole("button", {
    name: "Edit",
    exact: true,
  }).click();

  await expect(form.title)
    .toHaveValue(creation.title);

  await expect(form.category)
    .toHaveValue(creation.category);

  await expect(form.description)
    .toHaveValue(creation.description);

  await expect(form.tags)
    .toHaveValue(creation.tags.join(", "));

  await expect(
    checkbox(page, "QA Project A1")
  ).toBeChecked();

  await expect(
    checkbox(page, "QA Project A2")
  ).toBeChecked();

  pass("Persisted creation reopens with exact fields and both relationships.");

  const updated = await executeSave("PATCH", update);

  assert.notEqual(recoveredToken, originalToken);

  pass("Actual update produces a new concurrency token.");

  assert.deepEqual(
    updated.registry,
    created.registry
  );

  assert.equal(
    updated.record.created_at,
    created.record.created_at
  );

  assert.equal(
    updated.core.created_at,
    created.core.created_at
  );

  pass("Update preserves original record identity and creation timestamps.");

  const retained = created.relationships.find(
    (relationship) =>
      relationship.target_record_id === projectA2
  );

  const removed = created.relationships.find(
    (relationship) =>
      relationship.target_record_id === projectA1
  );

  assert.ok(retained);
  assert.ok(removed);

  assert.equal(updated.relationships.length, 1);

  assert.deepEqual(
    updated.relationships[0],
    retained
  );

  pass("Retained Project relationship preserves its exact identity and timestamps.");

  assert.equal(updated.audit.length, 3);

  for (const original of created.audit) {

    assert.deepEqual(
      updated.audit.find(
        (entry) => entry.id === original.id
      ),
      original
    );
  }

  pass("Original relationship creation audit history remains unchanged.");

  const removals = updated.audit.filter(
    (entry) =>
      entry.action === "knowledge.relationship.removed"
  );

  assert.equal(removals.length, 1);

  assertAuditIdentity(removals[0]);

  assert.equal(removals[0].new_data, null);

  await assertRelationshipSnapshot(
    removals[0].previous_data,
    removed
  );

  pass("Relationship removal audit matches the exact original relationship.");

  assert.equal(forwardedMutations, 2);

  assert.equal(state.mutations.length, 2);

  pass("Exactly one POST and one PATCH reached the application.");

  // Reopen the final recovered record.

  await liveCard().getByRole("button", {
    name: "Edit",
    exact: true,
  }).click();

  await expect(form.title)
    .toHaveValue(update.title);

  await expect(form.category)
    .toHaveValue(update.category);

  await expect(form.description)
    .toHaveValue(update.description);

  await expect(form.tags)
    .toHaveValue(update.tags.join(", "));

  await expect(
    checkbox(page, "QA Project A1")
  ).not.toBeChecked();

  await expect(
    checkbox(page, "QA Project A2")
  ).toBeChecked();

  pass("Recovered update reopens with exact final fields and selection.");

  console.log(
    "Retained synthetic Knowledge record:",
    liveRecordId
  );

  await context.close();

  assert.equal(blockedMutations, 0);

  pass("No unauthorized mutation requests attempted.");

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

        if (completed && !process.exitCode) {

          assert.ok(liveRecordId);

          const originalRecords =
            await fingerprints(liveRecordId);

          assert.deepEqual(
            originalRecords,
            baseline
          );

          pass("All original records in all 52 public tables preserved exactly.");

          assert.deepEqual(
            Object.keys(finalState).sort(),
            Object.keys(baseline).sort()
          );

          for (const [table, previous] of Object.entries(baseline)) {

            const delta = expectedDeltas[table] ?? 0;

            assert.equal(
              finalState[table].count,
              previous.count + delta,
              `Unexpected final count: ${table}`
            );

            if (delta === 0) {

              assert.deepEqual(
                finalState[table],
                previous
              );
            }
          }

          pass("Final database counts match all authorized mutation deltas.");

        } else {

          console.log(
            "REVIEW REQUIRED: Live regression incomplete."
          );

          console.log(
            "Do not rerun until committed database state is inspected."
          );
        }

        console.log("\n===== FINAL DATABASE FINGERPRINTS =====");

        for (const [table, details] of Object.entries(finalState)) {

          console.log(JSON.stringify({
            table,
            ...details,
          }));
        }

        console.log("Final database integrity inspection completed.");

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

  console.log("\n===== LIVE PERSISTENCE SUMMARY =====");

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