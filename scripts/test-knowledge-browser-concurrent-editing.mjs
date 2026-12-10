import assert from "node:assert/strict";
import fs from "node:fs";

import {
  randomUUID,
  randomBytes,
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

const alphaWorkspace = fixtureId(1, 1);
const betaWorkspace = fixtureId(1, 2);

const db = new pg.Client({
  host: "127.0.0.1",
  port: 5432,
  database: "opossum_dev_knowledge_test",
  user: "opossum_dev_user",
  password: process.env.PGPASSWORD,
  application_name: "opossum-browser-concurrent-editing",
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  lock_timeout: 15000,
});

const activeFixtures = [
  {
    name: "owner",
    userId: fixtureId(2, 1),
    workspaceId: alphaWorkspace,
    role: "owner",
    canManage: true,
  },
  {
    name: "administrator",
    userId: fixtureId(2, 2),
    workspaceId: alphaWorkspace,
    role: "admin",
    canManage: true,
  },
  {
    name: "manager",
    userId: fixtureId(2, 3),
    workspaceId: alphaWorkspace,
    role: "manager",
    canManage: false,
  },
  {
    name: "member",
    userId: fixtureId(2, 4),
    workspaceId: alphaWorkspace,
    role: "member",
    canManage: false,
  },
  {
    name: "viewer",
    userId: fixtureId(2, 5),
    workspaceId: alphaWorkspace,
    role: "viewer",
    canManage: false,
  },
  {
    name: "external workspace owner",
    userId: fixtureId(2, 7),
    workspaceId: betaWorkspace,
    role: "owner",
    canManage: true,
  },
];

const deniedFixtures = [
  {
    name: "suspended membership",
    userId: fixtureId(2, 6),
    mode: "normal",
    status: 403,
    redirect: "/no-workspace",
  },
  {
    name: "disabled user",
    userId: fixtureId(2, 8),
    mode: "normal",
    status: 401,
    redirect: "/login",
  },
  {
    name: "anonymous visitor",
    userId: null,
    mode: "anonymous",
    status: 401,
    redirect: "/login",
  },
  {
    name: "expired session",
    userId: fixtureId(2, 1),
    mode: "expired",
    status: 401,
    redirect: "/login",
  },
  {
    name: "revoked session",
    userId: fixtureId(2, 1),
    mode: "revoked",
    status: 401,
    redirect: "/login",
  },
];

let browser;
let connected = false;
let verifiedDatabase = false;
let completed = false;
let baseline;

const targetRecordId =
  "b1ec4a55-ca50-4476-a15d-46fd43c7056c";

const projectA1 = fixtureId(3, 1);
const projectA2 = fixtureId(3, 2);

const expectedTitle =
  "QA Live Persistence c746b667-4b0b-45c2-8987-9f74264f4115";

const originalDescription =
  "Live recovery update: Project A1 removed.";

const winningDescription =
  "QA concurrent editing: owner update accepted.";

const staleDescription =
  "QA concurrent editing: administrator stale draft.";

let originalRecord;
let originalOtherKnowledge;
let winningRecord;
let forwardedMutations = 0;

async function readTargetRecord() {

  const result = await db.query(`
    SELECT to_jsonb(k) AS row
    FROM public.knowledge_records k
    WHERE record_id = $1
  `, [targetRecordId]);

  assert.equal(result.rowCount, 1);

  return result.rows[0].row;
}

async function fingerprintOtherKnowledge() {

  const result = await db.query(`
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
    FROM public.knowledge_records t
    WHERE record_id IS DISTINCT FROM $1::uuid
  `, [targetRecordId]);

  return result.rows[0];
}

async function businessFingerprints() {

  const result = await fingerprints();

  // Temporary authentication sessions may change
  // during browser activity.

  delete result.user_sessions;

  return result;
}
let checks = 0;
let diagnosticRequests = 0;

const sessionIds = [];
const blockedMutations = [];
const runtimeErrors = [];

function pass(message) {
  checks++;
  console.log(`PASS ${checks}: ${message}`);
}

function button(page, name) {
  return page.getByRole("button", {
    name,
    exact: true,
  });
}

function loadBaseline() {

  assert.ok(process.argv[2]);

  const contents = fs.readFileSync(
    process.argv[2],
    "utf8"
  );

  assert.ok(contents.includes("Overall status: PASS"));
  assert.ok(contents.includes("Process exit code: 0"));
  assert.ok(contents.includes("Original records preserved: true"));

  const result = {};

  for (const line of contents.split(/\r?\n/)) {

    if (!line.startsWith('{"table":')) continue;

    const entry = JSON.parse(line);

    assert.match(
      entry.table,
      /^[a-z_][a-z0-9_]*$/
    );

    assert.ok(!Object.hasOwn(result, entry.table));

    result[entry.table] = {
      count: entry.count,
      fingerprint: entry.fingerprint,
    };
  }

  assert.equal(Object.keys(result).length, 52);

  return result;
}

async function fingerprints() {

  const tables = await db.query(`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename
  `);

  assert.equal(tables.rowCount, 52);

  const result = {};

  for (const { tablename } of tables.rows) {

    assert.match(
      tablename,
      /^[a-z_][a-z0-9_]*$/
    );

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

async function createSession(userId, mode) {

  assert.ok(verifiedDatabase);

  assert.ok(
    ["normal", "expired", "revoked"].includes(mode)
  );

  const id = randomUUID();

  const token = randomBytes(32)
    .toString("base64url");

  const hash = createHash("sha256")
    .update(token)
    .digest("hex");

  sessionIds.push(id);

  await db.query(`
    INSERT INTO public.user_sessions (
      id,
      user_id,
      token_hash,
      created_at,
      expires_at,
      revoked_at
    )
    VALUES (
      $1,
      $2,
      $3,
      CASE
        WHEN $4::text = 'expired'
          THEN statement_timestamp() - interval '2 hours'
        ELSE statement_timestamp() - interval '1 second'
      END,
      CASE
        WHEN $4::text = 'expired'
          THEN clock_timestamp() - interval '1 minute'
        ELSE clock_timestamp() + interval '2 hours'
      END,
      CASE
        WHEN $4::text = 'revoked'
          THEN clock_timestamp()
        ELSE NULL
      END
    )
  `, [id, userId, hash, mode]);

  return token;
}

async function createContext(fixture) {

  const context = await browser.newContext({
    baseURL,
    serviceWorkers: "block",
    acceptDownloads: true,
  });

  try {

    if (fixture.userId !== null) {

      const token = await createSession(
        fixture.userId,
        fixture.mode ?? "normal"
      );

      await context.addCookies([{
        name: "opossum_session",
        value: token,
        url: baseURL,
        httpOnly: true,
        secure: false,
        sameSite: "Lax",
      }]);
    }

    await context.route("**/*", async (route) => {

      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();

      if (url.origin !== baseURL) {

        await route.abort();
        return;
      }

      // Allow only the known Next.js diagnostic POST.

      if (
        method === "POST" &&
        url.pathname === "/__nextjs_original-stack-frames" &&
        request.resourceType() === "fetch"
      ) {

        diagnosticRequests++;

        await route.continue();
        return;
      }

      if (
        fixture.gate &&
        method === "PATCH" &&
        url.pathname === "/api/knowledge" &&
        url.search === ""
      ) {

        const gate = fixture.gate;

        try {

          assert.ok(gate.payload);

          assert.equal(gate.forwarded, false);

          assert.deepEqual(
            request.postDataJSON(),
            gate.payload
          );

          assert.equal(
            forwardedMutations,
            gate.expectedSequence - 1
          );

          // Set the guard before forwarding.

          gate.forwarded = true;
          forwardedMutations++;

          console.log(
            `LIVE PATCH ${forwardedMutations}: ${fixture.name}`
          );

          const response = await route.fetch({
            maxRedirects: 0,
            maxRetries: 0,
            timeout: 45000,
          });

          gate.status = response.status();

          console.log(
            `LIVE RESPONSE: ${gate.status}`
          );

          gate.response = await response.json();

          await route.fulfill({ response });

        } catch (error) {

          gate.error = error.message;

          process.exitCode = 1;

          console.error(
            "Mutation forwarding failure:",
            error.message
          );

          await route.abort().catch(() => {});
        }

        return;
      }

      if (
        !["GET", "HEAD", "OPTIONS"].includes(method)
      ) {

        blockedMutations.push({
          fixture: fixture.name,
          method,
          pathname: url.pathname,
        });

        await route.abort();
        return;
      }

      await route.continue();
    });

    return context;

  } catch (error) {

    await context.close();
    throw error;
  }
}

async function createPage(context) {

  const page = await context.newPage();

  page.on("pageerror", (error) => {
    runtimeErrors.push(error.message);
  });

  return page;
}

async function verifyFixture(fixture) {

  const result = await db.query(`
    SELECT
      wm.role,
      wm.status AS membership_status,
      u.status AS user_status,
      w.status AS workspace_status
    FROM public.workspace_members wm
    JOIN public.users u
      ON u.id = wm.user_id
    JOIN public.workspaces w
      ON w.id = wm.workspace_id
    WHERE wm.user_id = $1
      AND wm.workspace_id = $2
  `, [
    fixture.userId,
    fixture.workspaceId,
  ]);

  assert.equal(result.rowCount, 1);

  assert.deepEqual(result.rows[0], {
    role: fixture.role,
    membership_status: "active",
    user_status: "active",
    workspace_status: "active",
  });
}

async function expectedWorkspaceRecords(workspaceId) {

  const knowledge = await db.query(`
    SELECT k.record_id AS id
    FROM public.knowledge_records k
    JOIN public.opossum_records r
      ON r.id = k.record_id
     AND r.workspace_id = k.workspace_id
    WHERE k.workspace_id = $1
      AND r.lifecycle_status = 'active'
      AND r.module_key = 'knowledge'
      AND r.record_type = 'knowledge'
    ORDER BY k.record_id
  `, [workspaceId]);

  const projects = await db.query(`
    SELECT p.record_id AS id
    FROM public.projects p
    JOIN public.opossum_records r
      ON r.id = p.record_id
     AND r.workspace_id = p.workspace_id
    WHERE p.workspace_id = $1
      AND r.lifecycle_status = 'active'
    ORDER BY p.record_id
  `, [workspaceId]);

  return {
    knowledge: knowledge.rows.map(row => row.id),
    projects: projects.rows.map(row => row.id),
  };
}

function waitForCollection(page, path, workspaceId) {

  return page.waitForResponse(
    (response) => {

      const url = new URL(response.url());

      return (
        url.origin === baseURL &&
        url.pathname === path &&
        url.searchParams.get("workspaceId") === workspaceId &&
        response.request().method() === "GET"
      );
    },
    { timeout: 60000 }
  );
}

async function verifyDeniedGet(
  context,
  endpoint,
  workspaceId,
  expectedStatus
) {

  const response = await context.request.get(
    `${endpoint}?workspaceId=${workspaceId}`,
    {
      maxRedirects: 0,
      timeout: 30000,
    }
  );

  assert.equal(
    response.status(),
    expectedStatus
  );

  const body = await response.json();

  assert.equal(typeof body.error, "string");

  assert.ok(!Object.hasOwn(body, "records"));
  assert.ok(!Object.hasOwn(body, "projects"));
}

async function verifyExport(
  page,
  knowledgeData
) {

  const downloadPromise =
    page.waitForEvent("download", {
      timeout: 30000,
    });

  const [download] = await Promise.all([
    downloadPromise,
    button(page, "Export Backup").click(),
  ]);

  assert.match(
    download.suggestedFilename(),
    /^opossum-knowledge-backup-\d{4}-\d{2}-\d{2}\.json$/
  );

  const path = await download.path();

  assert.ok(path);

  const exported = JSON.parse(
    fs.readFileSync(path, "utf8")
  );

  assert.equal(
    exported.application,
    "Opossum CORE"
  );

  assert.equal(exported.module, "Knowledge");

  assert.equal(
    exported.recordCount,
    knowledgeData.records.length
  );

  const expected = knowledgeData.records.map(
    (record) => ({
      id: record.id,
      title: record.title,
      category: record.category,
      description: record.description,
      tags: record.tags,
      projectIds: record.projectIds,
      editToken: record.editToken,
      createdAt: record.created_at,
      updatedAt: record.updated_at,
    })
  ).sort((a, b) => a.id.localeCompare(b.id));

  const actual = [...exported.records].sort(
    (a, b) => a.id.localeCompare(b.id)
  );

  assert.deepEqual(actual, expected);

  await download.delete();
}

async function verifyActiveFixture(fixture) {

  console.log(`\n===== ROLE: ${fixture.name} =====`);

  await verifyFixture(fixture);

  const expectedRecords =
    await expectedWorkspaceRecords(
      fixture.workspaceId
    );

  assert.ok(expectedRecords.knowledge.length > 0);
  assert.ok(expectedRecords.projects.length > 0);

  const context = await createContext(fixture);

  try {

    const page = await createPage(context);

    const [knowledgeResponse, projectsResponse] =
      await Promise.all([
        waitForCollection(
          page,
          "/api/knowledge",
          fixture.workspaceId
        ),
        waitForCollection(
          page,
          "/api/projects",
          fixture.workspaceId
        ),
        page.goto("/knowledge", {
          waitUntil: "domcontentloaded",
          timeout: 60000,
        }),
      ]);

    assert.equal(knowledgeResponse.status(), 200);
    assert.equal(projectsResponse.status(), 200);

    const knowledgeData =
      await knowledgeResponse.json();

    const projectsData =
      await projectsResponse.json();

    assert.equal(
      knowledgeData.workspaceId,
      fixture.workspaceId
    );

    assert.equal(
      projectsData.workspaceId,
      fixture.workspaceId
    );

    assert.equal(
      knowledgeData.count,
      knowledgeData.records.length
    );

    assert.equal(
      projectsData.count,
      projectsData.projects.length
    );

    assert.deepEqual(
      knowledgeData.records
        .map(record => record.id)
        .sort(),
      expectedRecords.knowledge
    );

    assert.deepEqual(
      projectsData.projects
        .map(project => project.id)
        .sort(),
      expectedRecords.projects
    );

    for (const record of knowledgeData.records) {

      assert.equal(record.lifecycle_status, "active");

      assert.match(
        record.editToken,
        /^[0-9a-f]{64}$/
      );

      for (const projectId of record.projectIds) {

        assert.ok(
          expectedRecords.projects.includes(projectId)
        );
      }
    }

    pass(`${fixture.name}: exact workspace-scoped records and relationships verified.`);

    await expect(page).toHaveURL(
      `${baseURL}/knowledge`
    );

    await expect(
      page.getByText(
        fixture.canManage
          ? "Management access"
          : "Read-only access",
        { exact: true }
      )
    ).toBeVisible();

    const cards = page.locator(
      'article[id^="knowledge-record-"]'
    );

    await expect(cards).toHaveCount(
      expectedRecords.knowledge.length
    );

    for (const recordId of expectedRecords.knowledge) {

      await expect(
        page.locator(
          `#knowledge-record-${recordId}`
        )
      ).toBeVisible();
    }

    await expect(
      page.locator(
        'input[type="checkbox"]'
      )
    ).toHaveCount(
      expectedRecords.projects.length
    );

    pass(`${fixture.name}: correct access indicator and record collection displayed.`);

    const controls = [
      page.locator("#knowledge-title"),
      page.locator("#knowledge-category"),
      page.locator("#knowledge-description"),
      page.locator("#knowledge-tags"),
      button(page, "Save Knowledge Record"),
    ];

    for (const control of controls) {

      if (fixture.canManage) {

        await expect(control).toBeEnabled();

      } else {

        await expect(control).toBeDisabled();
      }
    }

    for (const checkbox of await page.locator(
      'input[type="checkbox"]'
    ).all()) {

      if (fixture.canManage) {

        await expect(checkbox).toBeEnabled();

      } else {

        await expect(checkbox).toBeDisabled();
      }
    }

    const edits = page.getByRole("button", {
      name: "Edit",
      exact: true,
    });

    await expect(edits).toHaveCount(
      expectedRecords.knowledge.length
    );

    for (const edit of await edits.all()) {

      if (fixture.canManage) {

        await expect(edit).toBeEnabled();

      } else {

        await expect(edit).toBeDisabled();
      }
    }

    for (const archive of await page.getByRole(
      "button",
      {
        name: "Archive (Coming Soon)",
        exact: true,
      }
    ).all()) {

      await expect(archive).toBeDisabled();
    }

    pass(`${fixture.name}: form, save, edit and relationship controls enforce role restrictions.`);

    if (fixture.canManage) {

      const record = knowledgeData.records[0];

      const card = page.locator(
        `#knowledge-record-${record.id}`
      );

      await card.getByRole("button", {
        name: "Edit",
        exact: true,
      }).click();

      await expect(
        page.locator("#knowledge-title")
      ).toHaveValue(record.title);

      await expect(
        page.locator("#knowledge-description")
      ).toHaveValue(record.description);

      await expect(
        button(page, "Update Knowledge Record")
      ).toBeEnabled();

      const confirmation = page.waitForEvent(
        "dialog",
        { timeout: 10000 }
      ).then(async dialog => {

        try {

          assert.match(
            dialog.message(),
            /Discard the current Knowledge edit/
          );

        } finally {

          await dialog.accept();
        }
      });

      await Promise.all([
        confirmation,
        button(page, "Cancel Edit").click(),
      ]);

      await expect(
        page.locator("#knowledge-title")
      ).toHaveValue("");

      pass(`${fixture.name}: authorized edit and cancellation work without saving.`);

    } else {

      // Exercise the application-level submit guard
      // without relying on native disabled controls.

      const previousBlocked =
        blockedMutations.length;

      const form = page.locator(
        "form"
      ).filter({
        has: page.locator("#knowledge-title"),
      });

      await expect(form).toHaveCount(1);

      await form.evaluate(element => {

        for (let i = 0; i < 5; i++) {

          element.dispatchEvent(
            new Event("submit", {
              bubbles: true,
              cancelable: true,
            })
          );
        }
      });

      await edits.first().dispatchEvent("click");

      await page.waitForTimeout(300);

      assert.equal(
        blockedMutations.length,
        previousBlocked
      );

      await expect(
        page.getByRole("heading", {
          name: "Add Knowledge Record",
          exact: true,
        })
      ).toBeVisible();

      await expect(
        page.locator("#knowledge-title")
      ).toHaveValue("");

      await expect(
        button(page, "Update Knowledge Record")
      ).toHaveCount(0);

      pass(`${fixture.name}: synthetic submit and edit events cannot bypass read-only interface restrictions.`);
    }

    await expect(
      button(page, "Export Backup")
    ).toBeEnabled();

    await verifyExport(page, knowledgeData);

    pass(`${fixture.name}: exported records exactly match the authorized workspace collection.`);

    const otherWorkspace =
      fixture.workspaceId === alphaWorkspace
        ? betaWorkspace
        : alphaWorkspace;

    await verifyDeniedGet(
      context,
      "/api/knowledge",
      otherWorkspace,
      403
    );

    await verifyDeniedGet(
      context,
      "/api/projects",
      otherWorkspace,
      403
    );

    pass(`${fixture.name}: cross-workspace API retrieval denied without exposing records.`);

  } finally {

    await context.close();
  }
}

async function verifyDeniedFixture(fixture) {

  console.log(`\n===== RESTRICTED ACCESS: ${fixture.name} =====`);

  const context = await createContext(fixture);

  try {

    await verifyDeniedGet(
      context,
      "/api/knowledge",
      alphaWorkspace,
      fixture.status
    );

    await verifyDeniedGet(
      context,
      "/api/projects",
      alphaWorkspace,
      fixture.status
    );

    pass(`${fixture.name}: protected API retrieval denied with expected HTTP ${fixture.status}.`);

    const page = await createPage(context);

    const protectedResponses = [];

    page.on("response", response => {

      const url = new URL(response.url());

      if (
        url.origin === baseURL &&
        ["/api/knowledge", "/api/projects"].includes(
          url.pathname
        ) &&
        response.status() === 200
      ) {

        protectedResponses.push(url.pathname);
      }
    });

    await page.goto("/knowledge", {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });

    await page.waitForURL(
      url =>
        url.origin === baseURL &&
        url.pathname === fixture.redirect,
      { timeout: 30000 }
    );

    await expect(
      page.locator("#knowledge-title")
    ).toHaveCount(0);

    await expect(
      page.locator(
        'article[id^="knowledge-record-"]'
      )
    ).toHaveCount(0);

    assert.deepEqual(protectedResponses, []);

    pass(`${fixture.name}: protected page redirects to ${fixture.redirect} without displaying Knowledge records.`);

  } finally {

    await context.close();
  }
}

try {

  assert.ok(process.env.PGPASSWORD);

  const recordedBaseline = loadBaseline();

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

  pass("Dedicated database identity and migration verified.");

  baseline = await fingerprints();

  assert.deepEqual(
    baseline,
    recordedBaseline
  );

  pass("All 52 public table fingerprints match the verified committed baseline.");

  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    timeout: 30000,
  });

  console.log("\n===== CONCURRENT BROWSER EDITING =====");

  originalRecord = await readTargetRecord();

  originalOtherKnowledge =
    await fingerprintOtherKnowledge();

  assert.equal(originalRecord.title, expectedTitle);
  assert.equal(originalRecord.category, "Other");

  assert.equal(
    originalRecord.description,
    originalDescription
  );

  assert.deepEqual(
    originalRecord.tags,
    ["qa", "live-persistence"]
  );

  assert.equal(originalOtherKnowledge.count, 10);

  pass("Existing synthetic target and unrelated Knowledge records verified.");

  const owner = {
    ...activeFixtures[0],
    gate: {
      expectedSequence: 1,
      forwarded: false,
      payload: null,
    },
  };

  const admin = {
    ...activeFixtures[1],
    gate: {
      expectedSequence: 2,
      forwarded: false,
      payload: null,
    },
  };

  await verifyFixture(owner);
  await verifyFixture(admin);

  const ownerContext = await createContext(owner);
  const adminContext = await createContext(admin);

  const ownerPage = await createPage(ownerContext);
  const adminPage = await createPage(adminContext);

  function targetCard(page) {

    return page.locator(
      `#knowledge-record-${targetRecordId}`
    );
  }

  function checkbox(page, project) {

    return page.getByRole("checkbox", {
      name: project,
      exact: true,
    });
  }

  function description(page) {

    return page.locator("#knowledge-description");
  }

  async function loadRecord(page) {

    const [knowledgeResponse, projectsResponse] =
      await Promise.all([
        waitForCollection(
          page,
          "/api/knowledge",
          alphaWorkspace
        ),
        waitForCollection(
          page,
          "/api/projects",
          alphaWorkspace
        ),
        page.goto("/knowledge", {
          waitUntil: "domcontentloaded",
          timeout: 60000,
        }),
      ]);

    assert.equal(knowledgeResponse.status(), 200);
    assert.equal(projectsResponse.status(), 200);

    const data = await knowledgeResponse.json();

    assert.equal(data.workspaceId, alphaWorkspace);

    assert.equal(data.count, data.records.length);

    const matches = data.records.filter(
      record => record.id === targetRecordId
    );

    assert.equal(matches.length, 1);

    const record = matches[0];

    assert.equal(record.title, expectedTitle);

    assert.equal(
      record.description,
      originalDescription
    );

    assert.deepEqual(
      record.projectIds,
      [projectA2]
    );

    assert.match(
      record.editToken,
      /^[0-9a-f]{64}$/
    );

    await expect(targetCard(page)).toBeVisible();

    await expect(
      button(page, "Save Knowledge Record")
    ).toBeEnabled();

    return record;
  }

  async function openRecord(page) {

    await targetCard(page).getByRole("button", {
      name: "Edit",
      exact: true,
    }).click();

    await expect(
      page.locator("#knowledge-title")
    ).toHaveValue(expectedTitle);

    await expect(
      button(page, "Update Knowledge Record")
    ).toBeEnabled();
  }

  async function confirmReload(page, accept) {

    const dialogPromise = page.waitForEvent(
      "dialog",
      { timeout: 10000 }
    ).then(async dialog => {

      try {

        assert.match(
          dialog.message(),
          /Discard the current edit and reload/
        );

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
      button(
        page,
        "Discard Edit and Reload"
      ).click(),
    ]);
  }

  const [ownerRecord, adminRecord] =
    await Promise.all([
      loadRecord(ownerPage),
      loadRecord(adminPage),
    ]);

  assert.equal(
    ownerRecord.editToken,
    adminRecord.editToken
  );

  const originalToken = ownerRecord.editToken;

  pass("Independent owner and administrator sessions retrieve the same original concurrency token.");

  await openRecord(ownerPage);
  await openRecord(adminPage);

  await expect(
    description(ownerPage)
  ).toHaveValue(originalDescription);

  await expect(
    description(adminPage)
  ).toHaveValue(originalDescription);

  await expect(
    checkbox(ownerPage, "QA Project A2")
  ).toBeChecked();

  await expect(
    checkbox(adminPage, "QA Project A2")
  ).toBeChecked();

  pass("Both employees independently open the same persisted record.");

  const commonPayload = {
    workspaceId: alphaWorkspace,
    knowledgeId: targetRecordId,
    expectedEditToken: originalToken,
    title: expectedTitle,
    category: "Other",
    tags: ["qa", "live-persistence"],
  };

  owner.gate.payload = {
    ...commonPayload,
    description: winningDescription,
    projectIds: [projectA2],
  };

  admin.gate.payload = {
    ...commonPayload,
    description: staleDescription,
    projectIds: [projectA1, projectA2].sort(),
  };

  await description(ownerPage).fill(
    winningDescription
  );

  await description(adminPage).fill(
    staleDescription
  );

  await checkbox(
    adminPage,
    "QA Project A1"
  ).setChecked(true);

  pass("Independent drafts contain different fields and relationship selections.");

  // ======================================================
  // OWNER WINS THE CONCURRENT EDIT
  // ======================================================

  await button(
    ownerPage,
    "Update Knowledge Record"
  ).click();

  await expect(
    ownerPage.locator(
      '[aria-label="Notifications"]'
    ).getByText(
      "Knowledge record updated",
      { exact: true }
    )
  ).toBeVisible({ timeout: 60000 });

  assert.equal(owner.gate.forwarded, true);
  assert.equal(owner.gate.status, 200);
  assert.equal(owner.gate.error, undefined);

  assert.equal(
    owner.gate.response.knowledge.id,
    targetRecordId
  );

  pass("Owner's actual PATCH transaction succeeds with HTTP 200.");

  await expect(
    targetCard(ownerPage).getByText(
      winningDescription,
      { exact: true }
    )
  ).toBeVisible();

  await expect(
    button(ownerPage, "Save Knowledge Record")
  ).toBeEnabled();

  winningRecord = await readTargetRecord();

  assert.equal(
    winningRecord.description,
    winningDescription
  );

  const beforeFields = { ...originalRecord };
  const afterFields = { ...winningRecord };

  delete beforeFields.description;
  delete afterFields.description;

  delete beforeFields.updated_at;
  delete afterFields.updated_at;

  assert.deepEqual(
    afterFields,
    beforeFields
  );

  const timestamp = await db.query(`
    SELECT
      $1::timestamptz > $2::timestamptz AS advanced
  `, [
    winningRecord.updated_at,
    originalRecord.updated_at,
  ]);

  assert.equal(
    timestamp.rows[0].advanced,
    true
  );

  pass("Owner update changes only the intended description and update timestamp.");

  const ownerLatest = await ownerContext.request.get(
    `/api/knowledge?workspaceId=${alphaWorkspace}`,
    {
      maxRedirects: 0,
      timeout: 30000,
    }
  );

  assert.equal(ownerLatest.status(), 200);

  const ownerLatestData = await ownerLatest.json();

  const latestRecord = ownerLatestData.records.find(
    record => record.id === targetRecordId
  );

  assert.ok(latestRecord);

  assert.equal(
    latestRecord.description,
    winningDescription
  );

  assert.match(
    latestRecord.editToken,
    /^[0-9a-f]{64}$/
  );

  assert.notEqual(
    latestRecord.editToken,
    originalToken
  );

  assert.deepEqual(
    latestRecord.projectIds,
    [projectA2]
  );

  pass("Successful transaction advances the concurrency token and preserves Project A2.");

  const afterWinner =
    await businessFingerprints();

  // ======================================================
  // ADMINISTRATOR SUBMITS A STALE EDIT
  // ======================================================

  await expect(
    description(adminPage)
  ).toHaveValue(staleDescription);

  await expect(
    checkbox(adminPage, "QA Project A1")
  ).toBeChecked();

  await expect(
    checkbox(adminPage, "QA Project A2")
  ).toBeChecked();

  await button(
    adminPage,
    "Update Knowledge Record"
  ).click();

  await expect(
    adminPage.locator(
      '[aria-label="Notifications"]'
    ).getByText(
      "Concurrent edit detected",
      { exact: true }
    )
  ).toBeVisible({ timeout: 60000 });

  assert.equal(admin.gate.forwarded, true);
  assert.equal(admin.gate.status, 409);
  assert.equal(admin.gate.error, undefined);

  assert.equal(
    admin.gate.response.code,
    "knowledge_edit_conflict"
  );

  pass("Administrator's stale PATCH is rejected with the exact concurrency conflict code.");

  await expect(
    description(adminPage)
  ).toHaveValue(staleDescription);

  await expect(
    checkbox(adminPage, "QA Project A1")
  ).toBeChecked();

  await expect(
    checkbox(adminPage, "QA Project A2")
  ).toBeChecked();

  await expect(
    button(adminPage, "Update Knowledge Record")
  ).toBeDisabled();

  await expect(
    button(adminPage, "Discard Edit and Reload")
  ).toBeEnabled();

  pass("Rejected concurrent edit preserves the administrator's unsaved draft and selections.");

  assert.deepEqual(
    await businessFingerprints(),
    afterWinner
  );

  assert.deepEqual(
    await readTargetRecord(),
    winningRecord
  );

  pass("Rejected update makes no changes to any business table or the winning record.");

  const adminForm = adminPage.locator("form").filter({
    has: adminPage.locator("#knowledge-title"),
  });

  await expect(adminForm).toHaveCount(1);

  await adminForm.evaluate(element => {

    for (let i = 0; i < 5; i++) {

      element.dispatchEvent(
        new Event("submit", {
          bubbles: true,
          cancelable: true,
        })
      );
    }
  });

  await adminPage.waitForTimeout(300);

  assert.equal(forwardedMutations, 2);
  assert.deepEqual(blockedMutations, []);
  assert.equal(admin.gate.error, undefined);

  pass("Synthetic resubmission attempts cannot bypass the conflict guard.");

  // ======================================================
  // DECLINE RELOAD
  // ======================================================

  await confirmReload(adminPage, false);

  await expect(
    description(adminPage)
  ).toHaveValue(staleDescription);

  await expect(
    checkbox(adminPage, "QA Project A1")
  ).toBeChecked();

  await expect(
    checkbox(adminPage, "QA Project A2")
  ).toBeChecked();

  await expect(
    button(adminPage, "Update Knowledge Record")
  ).toBeDisabled();

  pass("Declining reload preserves the stale draft without another mutation.");

  // ======================================================
  // ACCEPT RELOAD
  // ======================================================

  const [recoveryResponse] = await Promise.all([
    waitForCollection(
      adminPage,
      "/api/knowledge",
      alphaWorkspace
    ),
    confirmReload(adminPage, true),
  ]);

  assert.equal(
    recoveryResponse.status(),
    200
  );

  const recoveryData =
    await recoveryResponse.json();

  const recovered = recoveryData.records.find(
    record => record.id === targetRecordId
  );

  assert.ok(recovered);

  assert.equal(
    recovered.editToken,
    latestRecord.editToken
  );

  assert.equal(
    recovered.description,
    winningDescription
  );

  assert.deepEqual(
    recovered.projectIds,
    [projectA2]
  );

  await expect(
    adminPage.locator("#knowledge-title")
  ).toHaveValue("");

  await expect(
    button(adminPage, "Save Knowledge Record")
  ).toBeEnabled();

  await expect(
    button(adminPage, "Discard Edit and Reload")
  ).toHaveCount(0);

  pass("Accepting reload discards the outdated draft and retrieves the winning record and token.");

  await openRecord(adminPage);

  await expect(
    description(adminPage)
  ).toHaveValue(winningDescription);

  await expect(
    checkbox(adminPage, "QA Project A1")
  ).not.toBeChecked();

  await expect(
    checkbox(adminPage, "QA Project A2")
  ).toBeChecked();

  pass("Administrator can reopen the latest record with correct fields and relationships.");

  assert.deepEqual(
    await businessFingerprints(),
    afterWinner
  );

  assert.equal(forwardedMutations, 2);

  pass("Conflict recovery requires no additional business mutation.");

  console.log(
    "Retained synthetic Knowledge ID:",
    targetRecordId
  );

  await ownerContext.close();
  await adminContext.close();

  assert.deepEqual(blockedMutations, []);

  pass("No unauthorized browser mutation requests attempted.");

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

      console.error(
        "Browser cleanup failure:",
        error.message
      );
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

        assert.equal(
          remaining.rows[0].count,
          0
        );

        pass("All temporary authentication sessions removed.");
      }

      if (baseline) {

        const finalState = await fingerprints();

        console.log("\n===== FINAL DATABASE FINGERPRINTS =====");

        for (const [table, details] of Object.entries(finalState)) {

          console.log(JSON.stringify({
            table,
            ...details,
          }));
        }

        if (completed && !process.exitCode) {

          assert.deepEqual(
            Object.keys(finalState).sort(),
            Object.keys(baseline).sort()
          );

          for (const [table, previous] of Object.entries(baseline)) {

            assert.equal(
              finalState[table].count,
              previous.count,
              `Unexpected row count: ${table}`
            );

            if (table !== "knowledge_records") {

              assert.deepEqual(
                finalState[table],
                previous,
                `Unexpected modification: ${table}`
              );
            }
          }

          pass("All 52 table counts and 51 unaffected table fingerprints preserved.");

          assert.deepEqual(
            await fingerprintOtherKnowledge(),
            originalOtherKnowledge
          );

          pass("All unrelated Knowledge records preserved exactly.");

          assert.deepEqual(
            await readTargetRecord(),
            winningRecord
          );

          pass("Only the authorized winning Knowledge update remains committed.");

        } else {

          console.log(
            "REVIEW REQUIRED: Inspect committed state before repeating."
          );
        }
      }

    } catch (error) {

      process.exitCode = 1;

      console.error(
        "Database cleanup or integrity failure:",
        error.message
      );
    }
  }

  if (connected) {

    await db.end();
  }

  console.log("\n===== CONCURRENT EDITING SUMMARY =====");

  console.log(`Successful checks: ${checks}`);
  console.log(`Forwarded mutations: ${forwardedMutations}`);

  console.log(
    `Temporary sessions generated: ${sessionIds.length}`
  );

  console.log(
    `Blocked mutation requests: ${blockedMutations.length}`
  );

  console.log(
    `Next.js diagnostic requests: ${diagnosticRequests}`
  );

  console.log(
    `Unexpected runtime errors: ${runtimeErrors.length}`
  );

  console.log(
    `All scenarios completed: ${completed}`
  );

  console.log(
    `Overall status: ${
      completed && !process.exitCode
        ? "PASS"
        : "REVIEW REQUIRED"
    }`
  );
}