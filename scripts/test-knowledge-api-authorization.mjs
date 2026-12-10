import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import pg from "pg";

// ============================================================
// OPOSSUM CORE
// Knowledge API Authentication and Authorization Regression
// Isolated synthetic test database only
// ============================================================

const DATABASE = "opossum_dev_knowledge_test";
const BASE_URL = "http://127.0.0.1:3001";

if (!process.env.PGPASSWORD) {
  throw new Error("Temporary database password required.");
}

const client = new pg.Client({
  host: "127.0.0.1",
  port: 5432,
  database: DATABASE,
  user: "opossum_dev_user",
  password: process.env.PGPASSWORD,
  application_name: "opossum-knowledge-authorization-tests",
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  lock_timeout: 10000,
});

const q = (sql, values = []) =>
  client.query(sql, values);

let passed = 0;
let databaseVerified = false;

const sessions = {};
const createdSessionIds = [];

function fixtureId(group, number) {
  return (
    "a0500000-0000-4000-8000-" +
    String(group).padStart(4, "0") +
    String(number).padStart(8, "0")
  );
}

const alpha = fixtureId(1, 1);
const beta = fixtureId(1, 2);

const users = {
  owner: fixtureId(2, 1),
  admin: fixtureId(2, 2),
  manager: fixtureId(2, 3),
  member: fixtureId(2, 4),
  viewer: fixtureId(2, 5),
  suspended: fixtureId(2, 6),
  external: fixtureId(2, 7),
  disabled: fixtureId(2, 8),
};

const knowledge = {
  a1: fixtureId(4, 1),
  a2: fixtureId(4, 2),
  a3: fixtureId(4, 3),
  b1: fixtureId(4, 4),
};

function pass(label) {
  passed++;
  console.log(
    `PASS ${String(passed).padStart(2, "0")}: ${label}`
  );
}

// ============================================================
// 01: DATABASE SAFETY
// ============================================================

async function verifyDatabase() {

  const result = await q(`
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

  assert.deepEqual(result.rows[0], {
    database: DATABASE,
    username: "opossum_dev_user",
    host: "127.0.0.1",
    port: 5432,
    migration: "027",
  });

  databaseVerified = true;

  console.log("PASS: Dedicated test database identity verified.");

}

// ============================================================
// 02: TEMPORARY AUTHENTICATED SESSIONS
// ============================================================

async function provisionSession(
  key,
  userId,
  state = "active"
) {

  const token = randomBytes(32).toString("base64url");

  const tokenHash = createHash("sha256")
    .update(token)
    .digest("hex");

  const id = randomUUID();

  await q(`
    INSERT INTO public.user_sessions (
      id,
      user_id,
      token_hash,
      created_at,
      expires_at,
      last_seen_at,
      revoked_at
    )
    VALUES (
      $1,
      $2,
      $3,

      CASE WHEN $4 = 'expired'
        THEN clock_timestamp() - interval '2 days'
        ELSE clock_timestamp()
      END,

      CASE WHEN $4 = 'expired'
        THEN clock_timestamp() - interval '1 day'
        ELSE clock_timestamp() + interval '2 hours'
      END,

      clock_timestamp(),

      CASE WHEN $4 = 'revoked'
        THEN clock_timestamp()
        ELSE NULL
      END
    )
  `, [
    id,
    userId,
    tokenHash,
    state,
  ]);

  createdSessionIds.push(id);

  sessions[key] = token;

}

async function provisionSessions() {

  for (const [key, id] of Object.entries(users)) {
    await provisionSession(key, id);
  }

  await provisionSession(
    "revoked",
    users.owner,
    "revoked"
  );

  await provisionSession(
    "expired",
    users.owner,
    "expired"
  );

  console.log("PASS: Ten temporary test sessions provisioned.");

}

// ============================================================
// 03: HTTP REQUEST HELPER
// ============================================================

async function request(
  method,
  endpoint,
  identity,
  body,
  options = {}
) {

  const headers = {
    Accept: "application/json",
    Origin: options.origin ?? BASE_URL,
  };

  if (identity) {

    assert.ok(
      sessions[identity],
      "Unknown synthetic identity."
    );

    headers.Cookie =
      `opossum_session=${sessions[identity]}`;

  }

  if (body !== undefined) {
    headers["Content-Type"] =
      options.contentType ?? "application/json";
  }

  const response = await fetch(
    `${BASE_URL}${endpoint}`,
    {
      method,
      headers,
      body:
        body === undefined
          ? undefined
          : JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(60000),
    }
  );

  const text = await response.text();

  let data;

  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      `Expected JSON response. HTTP ${response.status}`
    );
  }

  return {
    status: response.status,
    data,
  };

}

function assertStatus(result, expected, label) {

  assert.equal(
    result.status,
    expected,
    `${label}: expected HTTP ${expected}, received ` +
    `${result.status}. ${result.data.error ?? ""}`
  );

}

// ============================================================
// 04: DATABASE BUSINESS STATE FINGERPRINT
// ============================================================

async function fingerprint() {

  const tables = [
    "opossum_records",
    "opossum_core_identity_registry",
    "knowledge_records",
    "projects",
    "opossum_relationships",
    "opossum_audit_log",
  ];

  const result = {};

  for (const table of tables) {

    const rows = await q(`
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

    result[table] = rows.rows[0];

  }

  return result;

}

// ============================================================
// 05: AUTHENTICATED READ ACCESS
// ============================================================

async function testReadAccess() {

  for (const role of [
    "owner",
    "admin",
    "manager",
    "member",
    "viewer",
  ]) {

    const result = await request(
      "GET",
      `/api/knowledge?workspaceId=${alpha}`,
      role
    );

    assertStatus(result, 200, role);

    assert.equal(result.data.workspaceId, alpha);

    assert.deepEqual(
      result.data.records.map(record => record.id).sort(),
      [knowledge.a1, knowledge.a2].sort()
    );

    for (const record of result.data.records) {
      assert.match(record.editToken, /^[0-9a-f]{64}$/);
    }

    pass(`${role}: authorized Knowledge read`);

  }

  const ownerRead = await request(
    "GET",
    `/api/knowledge?workspaceId=${alpha}`,
    "owner"
  );

  assertStatus(ownerRead, 200, "Owner snapshot");

  const record = ownerRead.data.records.find(
    item => item.id === knowledge.a1
  );

  assert.deepEqual(
    record.projectIds,
    [fixtureId(3, 1)]
  );

  pass("Archived Knowledge and Project links excluded from active results");

  const external = await request(
    "GET",
    `/api/knowledge?workspaceId=${beta}`,
    "external"
  );

  assertStatus(external, 200, "Beta owner");

  assert.deepEqual(
    external.data.records.map(item => item.id),
    [knowledge.b1]
  );

  pass("External owner can access own workspace only");

}

// ============================================================
// 06: REJECT UNAUTHORIZED READS
// ============================================================

async function testDeniedReads() {

  const cases = [
    ["suspended", 403],
    ["disabled", 401],
    ["external", 403],
    ["revoked", 401],
    ["expired", 401],
    [null, 401],
  ];

  for (const [identity, expected] of cases) {

    const result = await request(
      "GET",
      `/api/knowledge?workspaceId=${alpha}`,
      identity
    );

    assertStatus(
      result,
      expected,
      identity ?? "unauthenticated"
    );

    assert.equal(
      Object.hasOwn(result.data, "records"),
      false
    );

    pass(
      `${identity ?? "unauthenticated"}: read denied`
    );

  }

  const crossWorkspace = await request(
    "GET",
    `/api/knowledge?workspaceId=${beta}`,
    "owner"
  );

  assertStatus(
    crossWorkspace,
    403,
    "Alpha owner accessing Beta"
  );

  pass("Reverse cross-workspace read denied");

}

// ============================================================
// 07: REJECT UNAUTHORIZED CREATES
// ============================================================

function createPayload(workspaceId = alpha) {

  return {
    workspaceId,
    title: "QA authorization regression",
    category: "Other",
    description: "Synthetic authorization test.",
    tags: ["qa"],
  };

}

async function testDeniedCreates() {

  const cases = [
    ["manager", 403],
    ["member", 403],
    ["viewer", 403],
    ["suspended", 403],
    ["disabled", 401],
    ["external", 403],
    ["revoked", 401],
    ["expired", 401],
    [null, 401],
  ];

  for (const [identity, expected] of cases) {

    const result = await request(
      "POST",
      "/api/knowledge",
      identity,
      createPayload()
    );

    assertStatus(
      result,
      expected,
      identity ?? "unauthenticated"
    );

    pass(
      `${identity ?? "unauthenticated"}: create denied`
    );

  }

  const crossWorkspace = await request(
    "POST",
    "/api/knowledge",
    "owner",
    createPayload(beta)
  );

  assertStatus(
    crossWorkspace,
    403,
    "Alpha owner creating in Beta"
  );

  pass("Reverse cross-workspace create denied");

}

// ============================================================
// 08: REJECT UNAUTHORIZED UPDATES
// ============================================================

async function testDeniedUpdates() {

  const read = await request(
    "GET",
    `/api/knowledge?workspaceId=${alpha}`,
    "owner"
  );

  assertStatus(read, 200, "Owner record retrieval");

  const record = read.data.records.find(
    item => item.id === knowledge.a1
  );

  const payload = {
    ...createPayload(),
    knowledgeId: record.id,
    expectedEditToken: record.editToken,
  };

  const cases = [
    ["manager", 403],
    ["member", 403],
    ["viewer", 403],
    ["suspended", 403],
    ["disabled", 401],
    ["external", 403],
    ["revoked", 401],
    ["expired", 401],
    [null, 401],
  ];

  for (const [identity, expected] of cases) {

    const result = await request(
      "PATCH",
      "/api/knowledge",
      identity,
      payload
    );

    assertStatus(
      result,
      expected,
      identity ?? "unauthenticated"
    );

    pass(
      `${identity ?? "unauthenticated"}: update denied`
    );

  }

  const crossWorkspace = await request(
    "PATCH",
    "/api/knowledge",
    "owner",
    {
      ...payload,
      workspaceId: beta,
      knowledgeId: knowledge.b1,
    }
  );

  assertStatus(
    crossWorkspace,
    403,
    "Cross-workspace update"
  );

  pass("Reverse cross-workspace update denied");

}

// ============================================================
// 09: REQUEST ORIGIN AND CONTENT-TYPE SECURITY
// ============================================================

async function testRequestSecurity() {

  const payload = createPayload();

  const origin = await request(
    "POST",
    "/api/knowledge",
    "owner",
    payload,
    {
      origin: "https://example.invalid",
    }
  );

  assertStatus(origin, 403, "Invalid origin");

  pass("Unauthorized request origin rejected");

  const content = await request(
    "POST",
    "/api/knowledge",
    "owner",
    payload,
    {
      contentType: "text/plain",
    }
  );

  assertStatus(content, 415, "Invalid content type");

  pass("Unsupported content type rejected");

  const missing = await request(
    "PATCH",
    "/api/knowledge",
    "owner",
    {
      ...payload,
      knowledgeId: knowledge.a1,
    }
  );

  assertStatus(missing, 400, "Missing edit token");

  pass("Missing edit token rejected");

  const malformed = await request(
    "PATCH",
    "/api/knowledge",
    "owner",
    {
      ...payload,
      knowledgeId: knowledge.a1,
      expectedEditToken: "invalid-token",
    }
  );

  assertStatus(malformed, 400, "Malformed edit token");

  pass("Malformed edit token rejected");

}

// ============================================================
// 10: TEMPORARY SESSION CLEANUP
// ============================================================

async function cleanupSessions() {

  if (
    !databaseVerified ||
    createdSessionIds.length === 0
  ) {
    return;
  }

  const result = await q(`
    DELETE FROM public.user_sessions
    WHERE id = ANY($1::uuid[])
  `, [
    createdSessionIds,
  ]);

  assert.equal(
    result.rowCount,
    createdSessionIds.length
  );

  console.log(
    "PASS: All temporary regression sessions removed."
  );

}

// ============================================================
// 11: EXECUTE REGRESSION
// ============================================================

try {

  await client.connect();

  await verifyDatabase();

  await q("SET TIME ZONE 'UTC'");

  const baseline = await fingerprint();

  await provisionSessions();

  await testReadAccess();

  await testDeniedReads();

  await testDeniedCreates();

  await testDeniedUpdates();

  await testRequestSecurity();

  const finalState = await fingerprint();

  assert.deepEqual(
    finalState,
    baseline,
    "Business data changed during rejection tests."
  );

  pass("Business records and audit fingerprints unchanged");

  assert.equal(passed, 39);

  console.log("\n===== AUTHORIZATION RESULTS =====");
  console.log(`TOTAL PASSED: ${passed}`);
  console.log("TOTAL FAILED: 0");

} catch (error) {

  console.error("AUTHORIZATION REGRESSION FAILED");
  console.error(error.message);

  process.exitCode = 1;

} finally {

  try {
    await cleanupSessions();
  } catch (error) {
    console.error("Session cleanup failed:", error.message);
    process.exitCode = 1;
  }

  await client.end().catch(() => {});

}
