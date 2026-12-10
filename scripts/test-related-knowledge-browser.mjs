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
  application_name: "opossum-related-knowledge-browser",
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
  const projectB1 = fixtureId(3, 5);

  function panel(page) {

    return page.locator(
      'section[aria-labelledby="related-knowledge-heading"]'
    );
  }

  function cards(page) {

    return panel(page).locator(
      "article[data-knowledge-id]"
    );
  }

  async function expectedRelated(
    workspaceId,
    projectId
  ) {

    const result = await db.query(`
      SELECT DISTINCT
        k.record_id AS id,
        k.title,
        k.category,
        k.description,
        k.tags,
        k.updated_at
      FROM public.knowledge_records k
      JOIN public.opossum_records kr
        ON kr.id = k.record_id
       AND kr.workspace_id = k.workspace_id
      JOIN public.opossum_relationships rel
        ON rel.source_record_id = k.record_id
       AND rel.workspace_id = k.workspace_id
      JOIN public.projects p
        ON p.record_id = rel.target_record_id
       AND p.workspace_id = rel.workspace_id
      JOIN public.opossum_records pr
        ON pr.id = p.record_id
       AND pr.workspace_id = p.workspace_id
      WHERE k.workspace_id = $1
        AND p.record_id = $2
        AND kr.module_key = 'knowledge'
        AND kr.record_type = 'knowledge'
        AND pr.module_key = 'projects'
        AND pr.record_type = 'project'
        AND kr.lifecycle_status = 'active'
        AND pr.lifecycle_status = 'active'
        AND rel.relationship_type = 'related_to'
      ORDER BY k.record_id
    `, [workspaceId, projectId]);

    return result.rows;
  }

  async function verifyPanel(
    page,
    expected
  ) {

    await expect(panel(page)).toBeVisible();

    await expect(panel(page)).toHaveAttribute(
      "aria-busy",
      "false"
    );

    await expect(
      panel(page).getByRole("alert")
    ).toHaveCount(0);

    await expect(cards(page)).toHaveCount(
      expected.length
    );

    const ids = await cards(page).evaluateAll(
      elements => elements.map(element =>
        element.getAttribute("data-knowledge-id")
      ).sort()
    );

    assert.deepEqual(
      ids,
      expected.map(record => record.id).sort()
    );

    const countText =
      `${expected.length} related ${expected.length === 1 ? "record" : "records"}`;

    await expect(
      panel(page).getByRole("status")
    ).toHaveText(countText);

    if (expected.length === 0) {

      await expect(
        panel(page).getByRole("heading", {
          name: "No related Knowledge records",
          exact: true,
        })
      ).toBeVisible();

    } else {

      for (const record of expected) {

        const card = panel(page).locator(
          `article[data-knowledge-id="${record.id}"]`
        );

        await expect(card).toHaveCount(1);

        await expect(
          card.getByRole("heading", {
            name: record.title,
            exact: true,
          })
        ).toBeVisible();

        const category = await card.locator(
          "div"
        ).first().locator("span").first().textContent();

        assert.equal(
          category?.trim(),
          record.category
        );

        await expect(
          card.locator("p")
        ).toHaveText(
          record.description ||
            "No description provided."
        );

        const tags = await card.locator(
          '[aria-label="Knowledge tags"] span'
        ).allTextContents();

        assert.deepEqual(tags, record.tags);

        const updated = new Date(
          record.updated_at
        ).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        });

        await expect(
          card.getByText(
            `Updated ${updated}`,
            { exact: true }
          )
        ).toBeVisible();
      }
    }

    const expectedOrder = [...expected].sort(
      (left, right) =>
        new Date(right.updated_at).getTime() -
        new Date(left.updated_at).getTime() ||
        left.id.localeCompare(right.id)
    ).map(record => record.id);

    const actualOrder = await cards(page).evaluateAll(
      elements => elements.map(element =>
        element.getAttribute("data-knowledge-id")
      )
    );

    assert.deepEqual(actualOrder, expectedOrder);

    await expect(
      panel(page).getByRole("button", {
        name: "Refresh Knowledge",
        exact: true,
      })
    ).toBeEnabled();

    await expect(
      panel(page).locator(
        "form, input, textarea, select"
      )
    ).toHaveCount(0);
  }

  async function openProject(
    page,
    fixture,
    projectId
  ) {

    const [projects, tasks] = await Promise.all([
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

    assert.equal(projects.status(), 200);
    assert.equal(tasks.status(), 200);

    const data = await projects.json();

    const project = data.projects.find(
      item => item.id === projectId
    );

    assert.ok(project);

    await expect(
      page.getByRole("heading", {
        name: project.name,
        exact: true,
      })
    ).toBeVisible();

    await expect(
      page.getByRole("navigation", {
        name: "Project workspace sections",
      })
    ).toBeVisible();

    await expect(panel(page)).toHaveCount(0);
  }

  async function openKnowledge(
    page,
    fixture
  ) {

    const [response] = await Promise.all([
      waitForCollection(
        page,
        "/api/knowledge",
        fixture.workspaceId
      ),
      button(page, "Knowledge").click(),
    ]);

    return response;
  }

  async function verifyRole(fixture) {

    console.log(
      `\n===== RELATED KNOWLEDGE ROLE: ${fixture.name} =====`
    );

    await verifyFixture(fixture);

    const projectId =
      fixture.workspaceId === alphaWorkspace
        ? projectA2
        : projectB1;

    const expected = await expectedRelated(
      fixture.workspaceId,
      projectId
    );

    assert.ok(expected.length > 0);

    const context = await createContext(fixture);

    try {

      const page = await createPage(context);

      const requests = [];

      page.on("request", request => {

        const url = new URL(request.url());

        if (
          url.origin === baseURL &&
          url.pathname === "/api/knowledge"
        ) {

          requests.push({
            method: request.method(),
            workspaceId:
              url.searchParams.get("workspaceId"),
          });
        }
      });

      await openProject(
        page,
        fixture,
        projectId
      );

      assert.deepEqual(requests, []);

      pass(`${fixture.name}: Knowledge data is not fetched before opening the Knowledge tab.`);

      const response = await openKnowledge(
        page,
        fixture
      );

      assert.equal(response.status(), 200);

      const data = await response.json();

      assert.equal(
        data.workspaceId,
        fixture.workspaceId
      );

      assert.equal(
        data.count,
        data.records.length
      );

      const related = data.records.filter(
        record => record.projectIds.includes(projectId)
      );

      assert.deepEqual(
        related.map(record => record.id).sort(),
        expected.map(record => record.id).sort()
      );

      await verifyPanel(page, expected);

      pass(`${fixture.name}: exact related record identities, fields, tags, dates and sort order verified against PostgreSQL.`);

      const [refreshed] = await Promise.all([
        waitForCollection(
          page,
          "/api/knowledge",
          fixture.workspaceId
        ),
        button(page, "Refresh Knowledge").click(),
      ]);

      assert.equal(refreshed.status(), 200);

      await verifyPanel(page, expected);

      pass(`${fixture.name}: read-only refresh preserves the correct records.`);

      await button(page, "Overview").click();

      await expect(panel(page)).toHaveCount(0);

      const reopened = await openKnowledge(
        page,
        fixture
      );

      assert.equal(reopened.status(), 200);

      await verifyPanel(page, expected);

      for (const request of requests) {

        assert.equal(request.method, "GET");

        assert.equal(
          request.workspaceId,
          fixture.workspaceId
        );
      }

      pass(`${fixture.name}: tab reopening retrieves only authorized workspace Knowledge.`);

    } finally {

      await context.close();
    }
  }

  // ==================================================
  // ALL AUTHORIZED ROLES
  // ==================================================

  for (const fixture of activeFixtures) {

    await verifyRole(fixture);
  }

  // ==================================================
  // EVERY ACTIVE PROJECT, INCLUDING EMPTY COLLECTIONS
  // ==================================================

  const owner = activeFixtures[0];

  const projects = await db.query(`
    SELECT p.record_id AS id
    FROM public.projects p
    JOIN public.opossum_records r
      ON r.id = p.record_id
     AND r.workspace_id = p.workspace_id
    WHERE p.workspace_id = $1
      AND r.lifecycle_status = 'active'
    ORDER BY p.record_id
  `, [owner.workspaceId]);

  let emptyCollections = 0;

  for (const { id: projectId } of projects.rows) {

    const expected = await expectedRelated(
      owner.workspaceId,
      projectId
    );

    const context = await createContext(owner);

    try {

      const page = await createPage(context);

      await openProject(
        page,
        owner,
        projectId
      );

      const response = await openKnowledge(
        page,
        owner
      );

      assert.equal(response.status(), 200);

      await verifyPanel(page, expected);

      if (expected.length === 0) {
        emptyCollections++;
      }

      pass(`Project ${projectId}: exact live relationship collection verified (${expected.length} records).`);

    } finally {

      await context.close();
    }
  }

  console.log(
    `Live empty Project collections: ${emptyCollections}`
  );

  // ==================================================
  // FAILURE AND REFRESH RECOVERY
  // ==================================================

  const recoveryCases = [
    {
      name: "HTTP 503",
      response: () => ({
        status: 503,
        json: { error: "Synthetic unavailable response" },
      }),
      retry: "Try again",
    },
    {
      name: "Wrong workspace",
      response: data => ({
        status: 200,
        json: {
          ...data,
          workspaceId: betaWorkspace,
        },
      }),
      retry: "Refresh Knowledge",
    },
    {
      name: "Incorrect collection count",
      response: data => ({
        status: 200,
        json: {
          ...data,
          count: data.count + 1,
        },
      }),
      retry: "Try again",
    },
    {
      name: "Missing projectIds",
      response: data => {

        const records = structuredClone(data.records);

        assert.ok(records.length > 0);

        delete records[0].projectIds;

        return {
          status: 200,
          json: { ...data, records },
        };
      },
      retry: "Refresh Knowledge",
    },
    {
      name: "Duplicate record identity",
      response: data => {

        assert.ok(data.records.length > 0);

        return {
          status: 200,
          json: {
            ...data,
            records: [
              ...data.records,
              data.records[0],
            ],
            count: data.count + 1,
          },
        };
      },
      retry: "Try again",
    },
    {
      name: "Duplicate relationship identity",
      response: data => {

        const records = structuredClone(data.records);

        const record = records.find(
          item => item.projectIds.length > 0
        );

        assert.ok(record);

        record.projectIds.push(
          record.projectIds[0]
        );

        return {
          status: 200,
          json: { ...data, records },
        };
      },
      retry: "Refresh Knowledge",
    },
    {
      name: "Invalid timestamp",
      response: data => {

        const records = structuredClone(data.records);

        assert.ok(records.length > 0);

        records[0].updated_at = "invalid-date";

        return {
          status: 200,
          json: { ...data, records },
        };
      },
      retry: "Try again",
    },
    {
      name: "Archived record in active collection",
      response: data => {

        const records = structuredClone(data.records);

        assert.ok(records.length > 0);

        records[0].lifecycle_status = "archived";

        return {
          status: 200,
          json: { ...data, records },
        };
      },
      retry: "Refresh Knowledge",
    },
    {
      name: "Invalid JSON",
      response: () => ({
        status: 200,
        contentType: "application/json",
        body: '{"invalid":',
      }),
      retry: "Try again",
    },
  ];

  for (const scenario of recoveryCases) {

    console.log(
      `\n===== RECOVERY: ${scenario.name} =====`
    );

    const expected = await expectedRelated(
      owner.workspaceId,
      projectA2
    );

    const context = await createContext(owner);

    try {

      const page = await createPage(context);

      await openProject(
        page,
        owner,
        projectA2
      );

      let intercepted = 0;

      const pattern = url => {

        const parsed = new URL(url.toString());

        return (
          parsed.origin === baseURL &&
          parsed.pathname === "/api/knowledge"
        );
      };

      const handler = async route => {

        assert.equal(
          route.request().method(),
          "GET"
        );

        const url = new URL(
          route.request().url()
        );

        assert.equal(
          url.searchParams.get("workspaceId"),
          owner.workspaceId
        );

        intercepted++;

        const response = await route.fetch({
          maxRedirects: 0,
          maxRetries: 0,
          timeout: 30000,
        });

        assert.equal(response.status(), 200);

        const data = await response.json();

        await route.fulfill(
          scenario.response(data)
        );
      };

      await page.route(
        pattern,
        handler
      );

      await button(page, "Knowledge").click();

      await expect(
        panel(page).getByRole("heading", {
          name: "Related Knowledge unavailable",
          exact: true,
        })
      ).toBeVisible();

      await expect(
        panel(page).getByRole("alert")
      ).toHaveCount(1);

      await expect(cards(page)).toHaveCount(0);

      await expect(
        panel(page).getByRole("heading", {
          name: "No related Knowledge records",
          exact: true,
        })
      ).toHaveCount(0);

      await expect(panel(page)).toHaveAttribute(
        "aria-busy",
        "false"
      );

      assert.ok(intercepted > 0);

      pass(`${scenario.name}: invalid retrieval fails closed without displaying records or a misleading empty state.`);

      await page.unroute(
        pattern,
        handler
      );

      const [response] = await Promise.all([
        waitForCollection(
          page,
          "/api/knowledge",
          owner.workspaceId
        ),
        panel(page).getByRole("button", {
          name: scenario.retry,
          exact: true,
        }).click(),
      ]);

      assert.equal(response.status(), 200);

      await verifyPanel(page, expected);

      pass(`${scenario.name}: ${scenario.retry} restores the exact live collection.`);

    } finally {

      await context.close();
    }
  }

  // ==================================================
  // SYNTHETIC EMPTY COLLECTION
  // ==================================================

  {
    const context = await createContext(owner);

    try {

      const page = await createPage(context);

      await openProject(
        page,
        owner,
        projectA2
      );

      const pattern = url => {

        const parsed = new URL(url.toString());

        return (
          parsed.origin === baseURL &&
          parsed.pathname === "/api/knowledge"
        );
      };

      await page.route(pattern, async route => {

        assert.equal(
          route.request().method(),
          "GET"
        );

        await route.fulfill({
          status: 200,
          json: {
            workspaceId: owner.workspaceId,
            count: 0,
            records: [],
          },
        });
      });

      await button(page, "Knowledge").click();

      await verifyPanel(page, []);

      pass("Valid empty collection renders a genuine empty state rather than an error.");

      await page.unroute(pattern);

      const [response] = await Promise.all([
        waitForCollection(
          page,
          "/api/knowledge",
          owner.workspaceId
        ),
        button(page, "Refresh Knowledge").click(),
      ]);

      assert.equal(response.status(), 200);

      await verifyPanel(
        page,
        await expectedRelated(
          owner.workspaceId,
          projectA2
        )
      );

      pass("Refresh replaces the synthetic empty state with the live collection.");

    } finally {

      await context.close();
    }
  }

  // ==================================================
  // RESTRICTED PROJECT DESTINATIONS
  // ==================================================

  async function verifyRestrictedDestination(
    fixture,
    projectId,
    label,
    redirect
  ) {

    const context = await createContext(fixture);

    try {

      const page = await createPage(context);

      const knowledgeRequests = [];

      page.on("request", request => {

        const url = new URL(request.url());

        if (
          url.origin === baseURL &&
          url.pathname === "/api/knowledge"
        ) {

          knowledgeRequests.push(url.href);
        }
      });

      await page.goto(
        `/projects/${projectId}?tab=knowledge`,
        {
          waitUntil: "domcontentloaded",
          timeout: 60000,
        }
      );

      if (redirect) {

        await page.waitForURL(
          url =>
            url.origin === baseURL &&
            url.pathname === redirect,
          { timeout: 30000 }
        );

      } else {

        await expect(
          page.getByText(
            "This page could not be found.",
            { exact: true }
          )
        ).toBeVisible({
          timeout: 30000,
        });
      }

      await expect(panel(page)).toHaveCount(0);

      await expect(cards(page)).toHaveCount(0);

      assert.deepEqual(knowledgeRequests, []);

      pass(`${label}: restricted Project destination never retrieves or renders related Knowledge.`);

    } finally {

      await context.close();
    }
  }

  await verifyRestrictedDestination(
    owner,
    projectB1,
    "Cross-workspace Project",
    null
  );

  await verifyRestrictedDestination(
    activeFixtures[5],
    projectA2,
    "Reverse cross-workspace Project",
    null
  );

  await verifyRestrictedDestination(
    owner,
    fixtureId(3, 4),
    "Archived Project",
    null
  );

  for (const fixture of deniedFixtures) {

    await verifyRestrictedDestination(
      fixture,
      projectA2,
      fixture.name,
      fixture.redirect
    );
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

  console.log("\n===== RELATED KNOWLEDGE BROWSER SUMMARY =====");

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