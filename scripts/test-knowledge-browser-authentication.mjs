import assert from "node:assert/strict";

import {
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";

import pg from "pg";

import { chromium } from "playwright";

const baseURL = "http://127.0.0.1:3001";

const fixtureId = (group, number) =>

  "a0500000-0000-4000-8000-" +

  String(group).padStart(4, "0") +

  String(number).padStart(8, "0");

const alphaWorkspace = fixtureId(1, 1);

const betaWorkspace = fixtureId(1, 2);

const fixtures = [

  {
    name: "owner",
    userId: fixtureId(2, 1),
    workspaceId: alphaWorkspace,
    role: "owner",
    canManage: true,
  },

  {
    name: "admin",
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
    name: "external-owner",
    userId: fixtureId(2, 7),
    workspaceId: betaWorkspace,
    role: "owner",
    canManage: true,
  },

];

const db = new pg.Client({

  host: "127.0.0.1",

  port: 5432,

  database: "opossum_dev_knowledge_test",

  user: "opossum_dev_user",

  password: process.env.PGPASSWORD,

  application_name: "opossum-knowledge-browser-authentication",

  connectionTimeoutMillis: 5000,

  statement_timeout: 30000,

  lock_timeout: 15000,

});

const sessionIds = [];

const businessTables = [

  "workspaces",

  "users",

  "workspace_members",

  "user_sessions",

  "opossum_records",

  "opossum_core_identity_registry",

  "projects",

  "project_members",

  "knowledge_records",

  "opossum_relationships",

  "opossum_audit_log",

  "project_purge_authorizations",

];

let browser;

let connected = false;

let verifiedDatabase = false;

let baseline;

let checks = 0;

function pass(message) {

  checks++;

  console.log(`PASS ${checks}: ${message}`);

}

async function fingerprintTables() {

  const result = {};

  for (const table of businessTables) {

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

      FROM public.${table} t

    `);

    result[table] = response.rows[0];

  }

  return result;

}

async function createTemporarySession(userId) {

  assert.ok(verifiedDatabase);

  const id = randomUUID();

  const token = randomBytes(32).toString("base64url");

  const tokenHash = createHash("sha256")

    .update(token)

    .digest("hex");

  sessionIds.push(id);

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

  `, [id, userId, tokenHash]);

  return token;

}

async function createAuthenticatedContext(userId) {

  const token = await createTemporarySession(userId);

  const context = await browser.newContext({

    baseURL,

    serviceWorkers: "block",

  });

  try {

    assert.equal(

      (await context.cookies()).length,

      0

    );

    await context.addCookies([{

      name: "opossum_session",

      value: token,

      url: baseURL,

      httpOnly: true,

      sameSite: "Lax",

      secure: false,

    }]);

    // Prevent browser traffic to other application origins.

    await context.route("**/*", async (route) => {

      const url = new URL(route.request().url());

      if (url.origin === baseURL) {

        await route.continue();

      } else {

        await route.abort();

      }

    });

    return context;

  } catch (error) {

    await context.close();

    throw error;

  }

}

async function validateFixture(fixture) {

  const response = await db.query(`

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

  assert.equal(response.rowCount, 1);

  assert.equal(

    response.rows[0].role,

    fixture.role

  );

  assert.equal(

    response.rows[0].membership_status,

    "active"

  );

  assert.equal(

    response.rows[0].user_status,

    "active"

  );

  assert.equal(

    response.rows[0].workspace_status,

    "active"

  );

}

try {

  assert.ok(

    process.env.PGPASSWORD,

    "Database password is required."

  );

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

  pass("Dedicated test database and migration verified.");

  baseline = await fingerprintTables();

  const expectedCounts = {

    workspaces: 2,

    users: 8,

    workspace_members: 8,

    user_sessions: 10,

    opossum_records: 14,

    opossum_core_identity_registry: 14,

    projects: 5,

    project_members: 5,

    knowledge_records: 9,

    opossum_relationships: 10,

    opossum_audit_log: 36,

    project_purge_authorizations: 0,

  };

  for (const [table, count] of Object.entries(expectedCounts)) {

    assert.equal(

      baseline[table].count,

      count,

      `Unexpected baseline count: ${table}`

    );

  }

  pass("Expected database baseline verified.");

  console.log("\n===== ORIGINAL DATABASE FINGERPRINTS =====");

  console.log(JSON.stringify(baseline, null, 2));

  for (const fixture of fixtures) {

    await validateFixture(fixture);

  }

  pass("All six active synthetic role fixtures verified.");

  browser = await chromium.launch({

    channel: "chrome",

    headless: true,

    timeout: 30000,

  });

  pass("Chrome launched successfully.");

  for (const fixture of fixtures) {

    console.log(`\n===== ROLE: ${fixture.name} =====`);

    const context = await createAuthenticatedContext(

      fixture.userId

    );

    const runtimeErrors = [];

    try {

      const page = await context.newPage();

      page.on("pageerror", (error) => {

        runtimeErrors.push(error.message);

      });

      // Register response observers before navigation.

      const knowledgePromise = page.waitForResponse(

        (response) => {

          const url = new URL(response.url());

          return (

            url.pathname === "/api/knowledge" &&

            url.searchParams.get("workspaceId") ===

              fixture.workspaceId &&

            response.request().method() === "GET"

          );

        },

        { timeout: 60000 }

      );

      const projectsPromise = page.waitForResponse(

        (response) => {

          const url = new URL(response.url());

          return (

            url.pathname === "/api/projects" &&

            url.searchParams.get("workspaceId") ===

              fixture.workspaceId &&

            response.request().method() === "GET"

          );

        },

        { timeout: 60000 }

      );

      const [knowledgeResponse, projectsResponse] =

        await Promise.all([

          knowledgePromise,

          projectsPromise,

          page.goto("/knowledge", {

            waitUntil: "domcontentloaded",

            timeout: 60000,

          }),

        ]);

      assert.equal(

        knowledgeResponse.status(),

        200

      );

      assert.equal(

        projectsResponse.status(),

        200

      );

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

      assert.ok(

        Array.isArray(knowledgeData.records)

      );

      assert.ok(

        Array.isArray(projectsData.projects)

      );

      pass(`${fixture.name}: workspace-scoped API access verified.`);

      await page.waitForURL(

        (url) =>

          url.origin === baseURL &&

          url.pathname === "/knowledge",

        { timeout: 30000 }

      );

      const addHeading = page.getByText(

        "Add Knowledge Record",

        { exact: true }

      );

      await addHeading.waitFor({

        state: "visible",

        timeout: 30000,

      });

      pass(`${fixture.name}: authenticated Knowledge page rendered.`);

      const checkbox = page.locator(

        'input[type="checkbox"]'

      ).first();

      await checkbox.waitFor({

        state: "visible",

        timeout: 30000,

      });

      const enabled = await checkbox.isEnabled();

      assert.equal(

        enabled,

        fixture.canManage,

        `Incorrect relationship permission for ${fixture.name}`

      );

      pass(`${fixture.name}: relationship selection permissions verified.`);

      // Cross-workspace requests must always be denied.

      const otherWorkspace =

        fixture.workspaceId === alphaWorkspace

          ? betaWorkspace

          : alphaWorkspace;

      const crossKnowledge =

        await context.request.get(

          `/api/knowledge?workspaceId=${otherWorkspace}`,

          { maxRedirects: 0 }

        );

      assert.equal(

        crossKnowledge.status(),

        403

      );

      const crossProjects =

        await context.request.get(

          `/api/projects?workspaceId=${otherWorkspace}`,

          { maxRedirects: 0 }

        );

      assert.equal(

        crossProjects.status(),

        403

      );

      pass(`${fixture.name}: cross-workspace access rejected.`);

      assert.deepEqual(runtimeErrors, []);

      pass(`${fixture.name}: no unhandled browser errors.`);

    } finally {

      await context.close();

    }

  }

  console.log("\n===== DENIED ACCESS FIXTURES =====");

  for (const fixture of [

    {

      name: "suspended-membership",

      userId: fixtureId(2, 6),

      expectedStatus: 403,

    },

    {

      name: "disabled-user",

      userId: fixtureId(2, 8),

      expectedStatus: 401,

    },

  ]) {

    const context = await createAuthenticatedContext(

      fixture.userId

    );

    try {

      const response = await context.request.get(

        `/api/knowledge?workspaceId=${alphaWorkspace}`,

        { maxRedirects: 0 }

      );

      assert.equal(

        response.status(),

        fixture.expectedStatus

      );

      pass(`${fixture.name}: protected Knowledge API access denied.`);

      const projectsResponse =

        await context.request.get(

          `/api/projects?workspaceId=${alphaWorkspace}`,

          { maxRedirects: 0 }

        );

      assert.equal(

        projectsResponse.status(),

        fixture.expectedStatus

      );

      pass(`${fixture.name}: protected Projects API access denied.`);

    } finally {

      await context.close();

    }

  }

} catch (error) {

  console.error("FAIL:", error.message);

  console.error(error.stack ?? "");

  process.exitCode = 1;

} finally {

  let cleanupSucceeded = true;

  if (browser) {

    try {

      await browser.close();

      pass("All browser contexts closed.");

    } catch (error) {

      cleanupSucceeded = false;

      console.error("BROWSER CLEANUP FAILURE:", error.message);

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

        const finalState = await fingerprintTables();

        console.log("\n===== FINAL DATABASE FINGERPRINTS =====");

        console.log(JSON.stringify(finalState, null, 2));

        assert.deepEqual(

          finalState,

          baseline,

          "Database fingerprint mismatch."

        );

        pass("All original database fingerprints preserved.");

      }

    } catch (error) {

      cleanupSucceeded = false;

      console.error("DATABASE CLEANUP OR INTEGRITY FAILURE:");

      console.error(error.message);

    }

  }

  if (connected) {

    try {

      await db.end();

    } catch (error) {

      cleanupSucceeded = false;

      console.error("DATABASE CLOSE FAILURE:", error.message);

    }

  }

  if (!cleanupSucceeded) {

    process.exitCode = 1;

  }

  console.log("\n===== AUTHENTICATED BROWSER SUMMARY =====");

  console.log(`Successful checks: ${checks}`);

  console.log(`Temporary session IDs generated: ${sessionIds.length}`);

  console.log(`Cleanup status: ${cleanupSucceeded ? "PASS" : "FAIL"}`);

  console.log(

    `Overall status: ${process.exitCode ? "REVIEW REQUIRED" : "PASS"}`

  );

}