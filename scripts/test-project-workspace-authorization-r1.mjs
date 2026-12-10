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
  application_name: "opossum-project-workspace-authorization-r1",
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
  assert.ok(contents.includes("Database inspection exit code: 0"));
  assert.ok(contents.includes("Overall database status: PASS"));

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

  const projectA2 = fixtureId(3, 2);
  const projectA4 = fixtureId(3, 4);
  const projectB1 = fixtureId(3, 5);

  const missingProject = randomUUID();

  const protectedEndpoints = [
    "/api/projects",
    "/api/tasks",
    "/api/milestones",
  ];

  async function assertManagementControl(
    control,
    canManage
  ) {

    await expect(control).toHaveCount(1);
    await expect(control).toBeVisible();

    if (canManage) {
      await expect(control).toBeEnabled();
    } else {
      await expect(control).toBeDisabled();
    }
  }

  function observeRequests(page) {

    const requests = [];

    page.on("request", request => {

      const url = new URL(request.url());

      if (
        url.origin === baseURL &&
        protectedEndpoints.includes(url.pathname)
      ) {
        requests.push({
          path: url.pathname,
          workspaceId: url.searchParams.get("workspaceId"),
          projectId: url.searchParams.get("projectId"),
          method: request.method(),
        });
      }
    });

    return requests;
  }

  function assertRequestScope(
    requests,
    workspaceId,
    projectId
  ) {

    for (const request of requests) {

      assert.equal(
        request.workspaceId,
        workspaceId
      );

      assert.equal(request.method, "GET");

      if (
        request.path === "/api/tasks" ||
        request.path === "/api/milestones"
      ) {
        assert.equal(request.projectId, projectId);
      }
    }
  }

  async function verifyProjectWorkspace(fixture) {

    console.log(`\n===== PROJECT ROLE: ${fixture.name} =====`);

    await verifyFixture(fixture);

    const projectId =
      fixture.workspaceId === alphaWorkspace
        ? projectA2
        : projectB1;

    const project = await db.query(`
      SELECT p.name
      FROM public.projects p
      JOIN public.opossum_records r
        ON r.workspace_id = p.workspace_id
       AND r.id = p.record_id
      WHERE p.workspace_id = $1
        AND p.record_id = $2
        AND r.lifecycle_status = 'active'
    `, [fixture.workspaceId, projectId]);

    assert.equal(project.rowCount, 1);

    const projectName = project.rows[0].name;

    const context = await createContext(fixture);

    try {

      const page = await createPage(context);

      const requests = observeRequests(page);

      const [projectsResponse, tasksResponse] =
        await Promise.all([
          waitForCollection(
            page,
            "/api/projects",
            fixture.workspaceId
          ),
          waitForCollection(
            page,
            "/api/tasks",
            fixture.workspaceId
          ),
          page.goto(`/projects/${projectId}`, {
            waitUntil: "domcontentloaded",
            timeout: 60000,
          }),
        ]);

      assert.equal(projectsResponse.status(), 200);
      assert.equal(tasksResponse.status(), 200);

      const projects = await projectsResponse.json();
      const tasks = await tasksResponse.json();

      assert.equal(
        projects.workspaceId,
        fixture.workspaceId
      );

      assert.equal(
        projects.count,
        projects.projects.length
      );

      assert.equal(
        projects.projects.filter(
          item => item.id === projectId
        ).length,
        1
      );

      assert.equal(
        tasks.workspaceId,
        fixture.workspaceId
      );

      assert.equal(tasks.projectId, projectId);
      assert.equal(tasks.count, tasks.tasks.length);

      // Current certified fixture has no tasks.
      assert.equal(tasks.count, 0);

      await expect(
        page.getByRole("heading", {
          name: projectName,
          exact: true,
        })
      ).toBeVisible();

      await expect(
        page.getByText(
          fixture.canManage
            ? "Management access"
            : "Read-only access",
          { exact: true }
        )
      ).toBeVisible();

      assertRequestScope(
        requests,
        fixture.workspaceId,
        projectId
      );

      pass(`${fixture.name}: authenticated Project and Task retrieval uses the correct workspace.`);

      // ==================================================
      // SETTINGS PERMISSIONS
      // ==================================================

      await button(page, "Settings").click();

      const projectNameInput = page.getByLabel(
        "Project Name",
        { exact: true }
      );

      await expect(projectNameInput).toHaveValue(
        projectName
      );

      const settingsForm = page.locator("form").filter({
        has: projectNameInput,
      });

      await expect(settingsForm).toHaveCount(1);
      await expect(settingsForm).toBeVisible();

      await assertManagementControl(
        projectNameInput,
        fixture.canManage
      );

      await assertManagementControl(
        settingsForm.locator("textarea"),
        fixture.canManage
      );

      await assertManagementControl(
        settingsForm.locator(
          'select:has(option[value="planning"])'
        ),
        fixture.canManage
      );

      await assertManagementControl(
        button(page, "Save Project Settings"),
        fixture.canManage
      );

      await assertManagementControl(
        button(page, "Archive Project"),
        fixture.canManage
      );

      if (!fixture.canManage) {

        const form = page.locator("form").filter({
          has: projectNameInput,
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
      }

      pass(`${fixture.name}: Project settings and archive permissions enforced.`);

      // ==================================================
      // TASK PERMISSIONS
      // ==================================================

      await button(page, "Tasks").click();

      const taskInput = page.getByPlaceholder(
        "What needs to get done?"
      );

      const taskForm = page.locator("form").filter({
        has: taskInput,
      });

      await expect(taskForm).toHaveCount(1);
      await expect(taskForm).toBeVisible();

      await assertManagementControl(
        taskInput,
        fixture.canManage
      );

      await assertManagementControl(
        taskForm.locator("select"),
        fixture.canManage
      );

      await assertManagementControl(
        taskForm.locator('input[type="date"]'),
        fixture.canManage
      );

      if (fixture.canManage) {

        await taskInput.fill(
          "Synthetic authorization draft"
        );

        await expect(
          button(page, "+ Add Task")
        ).toBeEnabled();

        await taskInput.fill("");

      } else {

        await expect(
          button(page, "+ Add Task")
        ).toBeDisabled();

        const form = page.locator("form").filter({
          has: taskInput,
        });

        await expect(form).toHaveCount(1);

        await form.evaluate(element => {

          element.dispatchEvent(
            new Event("submit", {
              bubbles: true,
              cancelable: true,
            })
          );
        });
      }

      pass(`${fixture.name}: Task creation controls enforce the role policy.`);

      // ==================================================
      // MILESTONE PERMISSIONS
      // ==================================================

      const [milestoneResponse] = await Promise.all([
        waitForCollection(
          page,
          "/api/milestones",
          fixture.workspaceId
        ),
        button(page, "Milestones").click(),
      ]);

      assert.equal(
        milestoneResponse.status(),
        200
      );

      const milestones =
        await milestoneResponse.json();

      assert.equal(
        milestones.workspaceId,
        fixture.workspaceId
      );

      assert.equal(
        milestones.projectId,
        projectId
      );

      assert.equal(
        milestones.count,
        milestones.milestones.length
      );

      assert.equal(milestones.count, 0);

      await expect(
        page.getByRole("heading", {
          name: "Project Milestones",
          exact: true,
        })
      ).toBeVisible();

      if (fixture.canManage) {

        await expect(
          button(page, "+ Add Milestone")
        ).toBeEnabled();

        await button(
          page,
          "+ Add Milestone"
        ).click();

        await expect(
          page.getByRole("heading", {
            name: "Create Milestone",
            exact: true,
          })
        ).toBeVisible();

        await button(page, "Cancel").click();

      } else {

        await expect(
          button(page, "+ Add Milestone")
        ).toHaveCount(0);
      }

      assertRequestScope(
        requests,
        fixture.workspaceId,
        projectId
      );

      pass(`${fixture.name}: Milestone retrieval and creation permissions verified.`);

    } finally {

      await context.close();
    }
  }

  async function verifyUnavailableProject(
    fixture,
    projectId,
    label
  ) {

    const context = await createContext(fixture);

    try {

      const page = await createPage(context);

      const requests = observeRequests(page);

      const response = await page.goto(
        `/projects/${projectId}`,
        {
          waitUntil: "domcontentloaded",
          timeout: 60000,
        }
      );

      assert.ok(response);

      // Next.js may return HTTP 200 when a not-found
      // boundary is delivered within a streamed response.

      assert.ok(
        [200, 404].includes(response.status())
      );

      await expect(
        page.getByText(
          "This page could not be found.",
          { exact: true }
        )
      ).toBeVisible({ timeout: 30000 });

      await expect(
        page.getByText("Management access", {
          exact: true,
        })
      ).toHaveCount(0);

      await expect(
        page.getByText("Read-only access", {
          exact: true,
        })
      ).toHaveCount(0);

      await expect(
        page.getByRole("navigation", {
          name: "Project workspace sections",
        })
      ).toHaveCount(0);

      assert.deepEqual(requests, []);

      pass(`${label}: unavailable Project rejected without protected client retrieval.`);

    } finally {

      await context.close();
    }
  }

  async function verifyRestrictedProject(fixture) {

    const context = await createContext(fixture);

    try {

      const page = await createPage(context);

      const requests = observeRequests(page);

      await page.goto(`/projects/${projectA2}`, {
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
        page.getByRole("navigation", {
          name: "Project workspace sections",
        })
      ).toHaveCount(0);

      assert.deepEqual(requests, []);

      pass(`${fixture.name}: Project destination redirects to ${fixture.redirect} without protected retrieval.`);

    } finally {

      await context.close();
    }
  }

  // All active workspace roles.

  for (const fixture of activeFixtures) {

    await verifyProjectWorkspace(fixture);
  }

  // Inaccessible Project destinations.

  await verifyUnavailableProject(
    activeFixtures[0],
    projectB1,
    "Alpha owner accessing Beta Project"
  );

  await verifyUnavailableProject(
    activeFixtures[5],
    projectA2,
    "Beta owner accessing Alpha Project"
  );

  await verifyUnavailableProject(
    activeFixtures[0],
    projectA4,
    "Archived Project"
  );

  await verifyUnavailableProject(
    activeFixtures[0],
    missingProject,
    "Nonexistent Project"
  );

  await verifyUnavailableProject(
    activeFixtures[0],
    "invalid-project-id",
    "Malformed Project identity"
  );

  // Authentication restrictions.

  for (const fixture of deniedFixtures) {

    await verifyRestrictedProject(fixture);
  }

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

        assert.deepEqual(
          finalState,
          baseline
        );

        pass("All 52 public table fingerprints preserved exactly.");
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

  console.log("\n===== PROJECT WORKSPACE AUTHORIZATION SUMMARY =====");

  console.log(`Successful checks: ${checks}`);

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