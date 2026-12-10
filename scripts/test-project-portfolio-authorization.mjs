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
  application_name: "opossum-project-portfolio-authorization",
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

  const endpoints = [
    "/api/projects",
    "/api/tasks",
    "/api/projects/lifecycle",
  ];

  function observe(page) {

    const requests = [];

    page.on("request", request => {

      const url = new URL(request.url());

      if (
        url.origin === baseURL &&
        endpoints.includes(url.pathname)
      ) {

        requests.push({
          path: url.pathname,
          workspaceId: url.searchParams.get("workspaceId"),
          scope: url.searchParams.get("scope"),
          projectId: url.searchParams.get("projectId"),
          method: request.method(),
        });
      }
    });

    return requests;
  }

  function assertScope(requests, workspaceId) {

    for (const request of requests) {

      assert.equal(request.workspaceId, workspaceId);
      assert.equal(request.method, "GET");

      if (request.path === "/api/tasks") {
        assert.equal(request.scope, "workspace");
        assert.equal(request.projectId, null);
      }
    }
  }

  async function expectedProjects(workspaceId, lifecycle) {

    const result = await db.query(`
      SELECT
        p.record_id AS id,
        p.name,
        p.reference_number,
        p.status,
        p.workflow_stage,
        p.project_value::text AS project_value
      FROM public.projects p
      JOIN public.opossum_records r
        ON r.id = p.record_id
       AND r.workspace_id = p.workspace_id
      WHERE p.workspace_id = $1
        AND r.lifecycle_status = $2
      ORDER BY p.record_id
    `, [workspaceId, lifecycle]);

    return result.rows;
  }

  async function checkControl(control, allowed) {

    await expect(control).toHaveCount(1);
    await expect(control).toBeVisible();

    if (allowed) {
      await expect(control).toBeEnabled();
    } else {
      await expect(control).toBeDisabled();
    }
  }

  function formatCents(cents) {

    return `$${(cents / 100n).toLocaleString("en-US")}.${(cents % 100n).toString().padStart(2, "0")}`;
  }

  function calculateFinancials(projects) {

    const totals = {
      total: 0n,
      planning: 0n,
      active: 0n,
      on_hold: 0n,
      completed: 0n,
      unassigned: 0,
    };

    for (const project of projects) {

      if (project.status === "cancelled") continue;

      if (project.project_value === null) {
        totals.unassigned++;
        continue;
      }

      assert.match(
        project.project_value,
        /^\d{1,12}(\.\d{1,2})?$/
      );

      const [dollars, fraction = ""] =
        project.project_value.split(".");

      const cents =
        BigInt(dollars) * 100n +
        BigInt(fraction.padEnd(2, "0"));

      const status =
        project.workflow_stage === "completed"
          ? "completed"
          : project.status;

      totals.total += cents;
      totals[status] += cents;
    }

    return {
      "Total Project Value": formatCents(totals.total),
      "Active Value": formatCents(totals.active),
      "Completed Value": formatCents(totals.completed),
      "Planning Value": formatCents(totals.planning),
      "On Hold Value": formatCents(totals.on_hold),
      "Unassigned Values":
        `${totals.unassigned} ${totals.unassigned === 1 ? "project" : "projects"}`,
    };
  }

  async function deniedGet(context, path, status) {

    const response = await context.request.get(path, {
      maxRedirects: 0,
      timeout: 30000,
    });

    assert.equal(response.status(), status);

    const body = await response.json();

    assert.equal(typeof body.error, "string");

    for (const key of ["projects", "tasks", "records"]) {
      assert.ok(!Object.hasOwn(body, key));
    }
  }

  async function loadPortfolio(page, fixture, path = "/projects") {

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
        page.goto(path, {
          waitUntil: "domcontentloaded",
          timeout: 60000,
        }),
      ]);

    assert.equal(projectsResponse.status(), 200);
    assert.equal(tasksResponse.status(), 200);

    const projects = await projectsResponse.json();
    const tasks = await tasksResponse.json();

    assert.equal(projects.workspaceId, fixture.workspaceId);
    assert.equal(tasks.workspaceId, fixture.workspaceId);

    assert.equal(projects.count, projects.projects.length);
    assert.equal(tasks.count, tasks.tasks.length);

    assert.equal(tasks.projectId, null);

    // The certified isolated fixture has no tasks.
    assert.equal(tasks.count, 0);

    assert.equal(
      new URL(tasksResponse.url()).searchParams.get("scope"),
      "workspace"
    );

    await expect(
      page.getByRole("heading", {
        name: "Projects",
        exact: true,
      })
    ).toBeVisible();

    return projects.projects;
  }

  async function verifyPortfolio(fixture) {

    console.log(`\n===== PORTFOLIO ROLE: ${fixture.name} =====`);

    await verifyFixture(fixture);

    const active = await expectedProjects(
      fixture.workspaceId,
      "active"
    );

    const archived = await expectedProjects(
      fixture.workspaceId,
      "archived"
    );

    assert.ok(active.length > 0);

    const ids = active.map(project => project.id).sort();

    const context = await createContext(fixture);

    try {

      const page = await createPage(context);
      const requests = observe(page);

      const projects = await loadPortfolio(page, fixture);

      assert.deepEqual(
        projects.map(project => project.id).sort(),
        ids
      );

      assert.ok(projects.every(
        project => project.lifecycle_status === "active"
      ));

      await expect(
        page.getByText(
          fixture.canManage
            ? "Management access"
            : "Read-only access",
          { exact: true }
        )
      ).toBeVisible();

      assertScope(requests, fixture.workspaceId);

      pass(`${fixture.name}: authenticated workspace-scoped portfolio and Task retrieval verified.`);

      // ================================================
      // BOARD AND FINANCIAL INTEGRITY
      // ================================================

      const cards = page.locator(
        'article:has(select[aria-label^="Workflow stage for "])'
      );

      await expect(cards).toHaveCount(active.length);

      const boardIds = await cards.evaluateAll(elements =>
        elements.map(element => {
          const link = element.querySelector('a[href^="/projects/"]');
          return link?.getAttribute("href")?.split("/").pop();
        }).sort()
      );

      assert.deepEqual(boardIds, ids);

      const financials = calculateFinancials(active);

      const finance = page.locator(
        'section[aria-label="Portfolio financial overview"]'
      );

      for (const [label, value] of Object.entries(financials)) {

        const metric = finance.getByText(label, {
          exact: true,
        }).locator("..");

        await expect(metric).toHaveCount(1);

        await expect(
          metric.getByText(value, { exact: true })
        ).toBeVisible();
      }

      pass(`${fixture.name}: exact Project board and all six financial metrics verified against PostgreSQL.`);

      // ================================================
      // MANAGEMENT PERMISSIONS
      // ================================================

      await checkControl(
        button(page, "+ New Project"),
        fixture.canManage
      );

      await checkControl(
        button(page, "Archived Projects"),
        fixture.canManage
      );

      for (const project of active) {

        const card = cards.filter({
          has: page.getByRole("heading", {
            name: project.name,
            exact: true,
          }),
        });

        await expect(card).toHaveCount(1);

        await expect(card).toHaveAttribute(
          "draggable",
          fixture.canManage ? "true" : "false"
        );

        const stage = card.getByRole("combobox", {
          name: `Workflow stage for ${project.name}`,
          exact: true,
        });

        await checkControl(stage, fixture.canManage);

        await expect(stage).toHaveValue(
          project.workflow_stage
        );
      }

      if (fixture.canManage) {

        await button(page, "+ New Project").click();

        const dialog = page.getByRole("dialog", {
          name: "Create New Project",
          exact: true,
        });

        await expect(dialog).toBeVisible();

        await dialog.getByPlaceholder(
          "Enter project name"
        ).fill("Synthetic portfolio permission draft");

        await expect(
          dialog.getByRole("button", {
            name: "Create Project",
            exact: true,
          })
        ).toBeEnabled();

        await dialog.getByRole("button", {
          name: "Cancel",
          exact: true,
        }).click();

        await expect(dialog).toHaveCount(0);

      } else {

        await button(page, "+ New Project").dispatchEvent("click");

        await button(page, "Archived Projects").dispatchEvent("click");

        await expect(
          page.getByRole("dialog")
        ).toHaveCount(0);

        const project = active[0];

        const destination =
          project.workflow_stage === "planning"
            ? "Design"
            : "Planning";

        const column = page.getByRole("heading", {
          name: destination,
          exact: true,
        }).locator("xpath=ancestor::section[1]");

        await expect(column).toHaveCount(1);

        await column.evaluate((element, projectId) => {

          const transfer = new DataTransfer();

          transfer.setData("text/plain", projectId);

          element.dispatchEvent(
            new DragEvent("drop", {
              bubbles: true,
              cancelable: true,
              dataTransfer: transfer,
            })
          );

        }, project.id);

        await page.waitForTimeout(300);

        assert.deepEqual(blockedMutations, []);

        await expect(cards).toHaveCount(active.length);
      }

      pass(`${fixture.name}: creation and workflow management controls enforce the role policy.`);

      // ================================================
      // SEARCH AND TABLE VIEW
      // ================================================

      const search = page.getByRole("textbox", {
        name: "Search projects",
        exact: true,
      });

      await search.fill(active[0].reference_number);

      await expect(cards).toHaveCount(1);

      await expect(
        cards.first().getByRole("heading", {
          name: active[0].name,
          exact: true,
        })
      ).toBeVisible();

      await search.fill("");

      await expect(cards).toHaveCount(active.length);

      await button(page, "Table").click();

      const table = page.locator("table").filter({
        has: page.getByRole("columnheader", {
          name: "Workspace",
          exact: true,
        }),
      });

      await expect(table).toHaveCount(1);

      await expect(
        table.locator("tbody tr")
      ).toHaveCount(active.length);

      const tableIds = await table.locator(
        'tbody a[href^="/projects/"]'
      ).evaluateAll(links =>
        links.map(link =>
          link.getAttribute("href")?.split("/").pop()
        ).sort()
      );

      assert.deepEqual(tableIds, ids);

      await button(page, "Board").click();

      await expect(cards).toHaveCount(active.length);

      pass(`${fixture.name}: search, table view and Project destination links preserve workspace scope.`);

      // ================================================
      // ARCHIVED PORTFOLIO
      // ================================================

      if (fixture.canManage) {

        const [response] = await Promise.all([
          waitForCollection(
            page,
            "/api/projects/lifecycle",
            fixture.workspaceId
          ),
          button(page, "Archived Projects").click(),
        ]);

        assert.equal(response.status(), 200);

        const data = await response.json();

        assert.equal(data.workspaceId, fixture.workspaceId);
        assert.equal(data.count, archived.length);

        assert.deepEqual(
          data.projects.map(project => project.id).sort(),
          archived.map(project => project.id).sort()
        );

        assert.ok(data.projects.every(
          project => project.lifecycle_status === "archived"
        ));

        assert.equal(
          data.permissions.canPermanentlyDelete,
          fixture.role === "owner"
        );

        await expect(
          page.getByRole("heading", {
            name: "Archived Projects",
            exact: true,
          })
        ).toBeVisible();

        const archiveSection = page.locator(
          'section[aria-label="Archived project records"]'
        );

        if (archived.length === 0) {

          await expect(
            archiveSection.getByText(
              "There are no archived projects in this workspace.",
              { exact: true }
            )
          ).toBeVisible();

        } else {

          await expect(
            archiveSection.locator("tbody tr")
          ).toHaveCount(archived.length);
        }

        for (const project of archived) {

          const restore = page.getByRole("button", {
            name: `Restore ${project.name}`,
            exact: true,
          });

          await checkControl(restore, true);

          const deletion = page.getByRole("button", {
            name: `Permanently delete ${project.name}`,
            exact: true,
          });

          if (fixture.role === "owner") {

            await checkControl(deletion, true);

            await deletion.click();

            const dialog = page.getByRole("dialog", {
              name: "Permanently Delete Project",
              exact: true,
            });

            await expect(dialog).toBeVisible();

            const confirm = dialog.getByRole("button", {
              name: "Permanently Delete",
              exact: true,
            });

            await expect(confirm).toBeDisabled();

            const reference = dialog.locator(
              "#permanent-delete-reference"
            );

            await reference.fill("INCORRECT-REFERENCE");

            await expect(confirm).toBeDisabled();

            await reference.fill(project.reference_number);

            await expect(confirm).toBeEnabled();

            // Never submit a deletion.
            await dialog.getByRole("button", {
              name: "Cancel",
              exact: true,
            }).click();

            await expect(dialog).toHaveCount(0);

          } else {

            await expect(deletion).toHaveCount(0);
          }
        }

        await button(page, "Back to Projects").click();

        await expect(cards).toHaveCount(active.length);

      } else {

        await deniedGet(
          context,
          `/api/projects/lifecycle?workspaceId=${fixture.workspaceId}`,
          403
        );

        assert.ok(!requests.some(
          request => request.path === "/api/projects/lifecycle"
        ));
      }

      pass(`${fixture.name}: archived Project retrieval, restoration controls and owner-only deletion confirmation verified.`);

      // ================================================
      // QUICK ACTION AUTHORIZATION
      // ================================================

      await loadPortfolio(
        page,
        fixture,
        "/projects?action=new-project"
      );

      const newProject = page.getByRole("dialog", {
        name: "Create New Project",
        exact: true,
      });

      if (fixture.canManage) {

        await expect(newProject).toBeVisible();

        await newProject.getByRole("button", {
          name: "Cancel",
          exact: true,
        }).click();

      } else {

        await expect(cards).toHaveCount(active.length);
        await expect(newProject).toHaveCount(0);
      }

      await loadPortfolio(
        page,
        fixture,
        "/projects?action=new-task"
      );

      const quickTask = page.locator(
        'section[aria-label="Select project for new task"]'
      );

      if (fixture.canManage) {

        await expect(quickTask).toBeVisible();

        await expect(
          quickTask.locator('a[href*="?tab=tasks"]')
        ).toHaveCount(active.length);

        const quickIds = await quickTask.locator(
          'a[href*="?tab=tasks"]'
        ).evaluateAll(links =>
          links.map(link =>
            link.getAttribute("href")
              ?.split("?")[0]
              .split("/")
              .pop()
          ).sort()
        );

        assert.deepEqual(quickIds, ids);

        await quickTask.getByRole("button", {
          name: "Cancel",
          exact: true,
        }).click();

      } else {

        await expect(cards).toHaveCount(active.length);
        await expect(quickTask).toHaveCount(0);
      }

      pass(`${fixture.name}: URL-triggered quick actions obey management permissions.`);

      // ================================================
      // CROSS-WORKSPACE API PROTECTION
      // ================================================

      const otherWorkspace =
        fixture.workspaceId === alphaWorkspace
          ? betaWorkspace
          : alphaWorkspace;

      await deniedGet(
        context,
        `/api/projects?workspaceId=${otherWorkspace}`,
        403
      );

      await deniedGet(
        context,
        `/api/tasks?workspaceId=${otherWorkspace}&scope=workspace`,
        403
      );

      await deniedGet(
        context,
        `/api/projects/lifecycle?workspaceId=${otherWorkspace}`,
        403
      );

      assertScope(requests, fixture.workspaceId);

      pass(`${fixture.name}: cross-workspace Project, Task and lifecycle API retrieval denied.`);

    } finally {

      await context.close();
    }
  }

  async function verifyRestrictedPortfolio(fixture) {

    console.log(`\n===== RESTRICTED PORTFOLIO: ${fixture.name} =====`);

    const context = await createContext(fixture);

    try {

      const page = await createPage(context);
      const requests = observe(page);

      await page.goto("/projects?action=new-project", {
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
        page.getByRole("heading", {
          name: "Projects",
          exact: true,
        })
      ).toHaveCount(0);

      await expect(
        page.locator(
          'section[aria-label="Portfolio financial overview"]'
        )
      ).toHaveCount(0);

      await expect(
        page.getByRole("dialog", {
          name: "Create New Project",
          exact: true,
        })
      ).toHaveCount(0);

      assert.deepEqual(requests, []);

      await deniedGet(
        context,
        `/api/projects?workspaceId=${alphaWorkspace}`,
        fixture.status
      );

      await deniedGet(
        context,
        `/api/tasks?workspaceId=${alphaWorkspace}&scope=workspace`,
        fixture.status
      );

      await deniedGet(
        context,
        `/api/projects/lifecycle?workspaceId=${alphaWorkspace}`,
        fixture.status
      );

      pass(`${fixture.name}: protected portfolio and APIs deny access without displaying business records.`);

    } finally {

      await context.close();
    }
  }

  for (const fixture of activeFixtures) {

    await verifyPortfolio(fixture);
  }

  for (const fixture of deniedFixtures) {

    await verifyRestrictedPortfolio(fixture);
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

  console.log("\n===== PROJECT PORTFOLIO AUTHORIZATION SUMMARY =====");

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