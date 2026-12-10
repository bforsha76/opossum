import assert from "node:assert/strict";

import {
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";

import {
  setTimeout as delay,
} from "node:timers/promises";

import pg from "pg";

// ============================================================
// OPOSSUM CORE
// Deterministic Authorization Concurrency Regression
// Dedicated synthetic test database only
// ============================================================

const DATABASE = "opossum_dev_knowledge_test";

const BASE_URL = "http://127.0.0.1:3001";

if (!process.env.PGPASSWORD) {
  throw new Error("Temporary database password required.");
}

const config = {
  host: "127.0.0.1",
  port: 5432,
  database: DATABASE,
  user: "opossum_dev_user",
  password: process.env.PGPASSWORD,
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  lock_timeout: 20000,
};

const control = new pg.Client({
  ...config,
  application_name: "opossum-qa-auth-control",
});

const blocker = new pg.Client({
  ...config,
  application_name: "opossum-qa-auth-blocker",
});

const changer = new pg.Client({
  ...config,
  application_name: "opossum-qa-auth-changer",
});

const q = (sql, values = []) =>
  control.query(sql, values);

const b = (sql, values = []) =>
  blocker.query(sql, values);

const c = (sql, values = []) =>
  changer.query(sql, values);

let passed = 0;

let databaseVerified = false;

let blockerTransaction = false;

let baselineAuthorization;

const pendingRequests = [];

const pendingChanges = [];

const temporarySessions = [];

const runId = randomUUID();

const alpha =
  "a0500000-0000-4000-8000-000100000001";

const admin =
  "a0500000-0000-4000-8000-000200000002";

const membershipId =
  "a2bdcd5f-de56-478a-b90a-61811b8fdace";

const knowledgeId =
  "88ba787e-cea9-4124-8ed1-72f6e38f055a";

const projectA1 =
  "a0500000-0000-4000-8000-000300000001";

const projectA2 =
  "a0500000-0000-4000-8000-000300000002";

function pass(label) {

  passed++;

  console.log(
    `PASS ${String(passed).padStart(2, "0")}: ${label}`
  );

}

// ============================================================
// 01: VERIFY DATABASE CONNECTIONS
// ============================================================

async function verifyConnection(client) {

  const result = await client.query(`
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

  await client.query("SET TIME ZONE 'UTC'");

}

// ============================================================
// 02: TEMPORARY SESSION MANAGEMENT
// ============================================================

async function createSession(seconds = 7200) {

  const token =
    randomBytes(32).toString("base64url");

  const hash =
    createHash("sha256")
      .update(token)
      .digest("hex");

  const id = randomUUID();

  await q(`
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
      clock_timestamp()
        + ($4::integer * interval '1 second')
    )
  `, [
    id,
    admin,
    hash,
    seconds,
  ]);

  temporarySessions.push(id);

  return {
    id,
    token,
  };

}

// ============================================================
// 03: HTTP REQUEST HELPERS
// ============================================================

async function request(
  method,
  endpoint,
  session,
  body
) {

  const response = await fetch(
    `${BASE_URL}${endpoint}`,
    {
      method,

      headers: {
        Accept: "application/json",

        Origin: BASE_URL,

        Cookie:
          `opossum_session=${session.token}`,

        ...(body === undefined
          ? {}
          : {
              "Content-Type":
                "application/json",
            }),
      },

      body:
        body === undefined
          ? undefined
          : JSON.stringify(body),

      redirect: "error",

      cache: "no-store",

      signal: AbortSignal.timeout(45000),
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

    `${label}: expected HTTP ${expected}, ` +
    `received ${result.status}. ` +
    `${result.data.error ?? ""}`
  );

}

async function readKnowledge(session) {

  const result = await request(
    "GET",
    `/api/knowledge?workspaceId=${alpha}`,
    session
  );

  assertStatus(
    result,
    200,
    "Knowledge retrieval"
  );

  const record = result.data.records.find(
    row => row.id === knowledgeId
  );

  assert.ok(record);

  assert.match(
    record.editToken,
    /^[0-9a-f]{64}$/
  );

  return record;

}

function payload(snapshot, label) {

  return {
    workspaceId: alpha,

    knowledgeId,

    expectedEditToken:
      snapshot.editToken,

    title: snapshot.title,

    category: snapshot.category,

    description:
      `QA authorization ${label} ${runId}`,

    tags: snapshot.tags,

    projectIds: snapshot.projectIds,
  };

}

function launchUpdate(
  session,
  snapshot,
  label
) {

  const pending = request(
    "PATCH",
    "/api/knowledge",
    session,
    payload(snapshot, label)
  ).then(
    result => ({ result }),
    error => ({ error })
  );

  pendingRequests.push(pending);

  return pending;

}

async function resultOf(pending) {

  const outcome = await pending;

  if (outcome.error) {
    throw outcome.error;
  }

  return outcome.result;

}

// ============================================================
// 04: DATABASE FINGERPRINTS
// ============================================================

async function fingerprint() {

  const tables = await q(`
    SELECT tablename

    FROM pg_tables

    WHERE schemaname = 'public'

      AND tablename NOT IN (
        'user_sessions',
        'workspace_members',
        'users',
        'workspaces'
      )

    ORDER BY tablename
  `);

  const output = {};

  for (const { tablename } of tables.rows) {

    assert.match(
      tablename,
      /^[a-zA-Z_][a-zA-Z0-9_]*$/
    );

    const result = await q(`
      SELECT
        count(*)::int AS count,

        encode(
          sha256(
            convert_to(
              coalesce(
                string_agg(
                  to_jsonb(t)::text,
                  chr(10)

                  ORDER BY
                    to_jsonb(t)::text COLLATE "C"
                ),
                ''
              ),
              'UTF8'
            )
          ),
          'hex'
        ) AS fingerprint

      FROM public.${tablename} t
    `);

    output[tablename] = result.rows[0];

  }

  return output;

}

async function authorizationState() {

  const result = await q(`
    SELECT

      m.role,

      m.status AS membership_status,

      m.updated_at::text
        AS membership_updated_at,

      u.status AS user_status,

      u.updated_at::text
        AS user_updated_at,

      w.status AS workspace_status,

      w.updated_at::text
        AS workspace_updated_at

    FROM public.workspace_members m

    JOIN public.users u
      ON u.id = m.user_id

    JOIN public.workspaces w
      ON w.id = m.workspace_id

    WHERE m.id = $1

      AND m.workspace_id = $2

      AND m.user_id = $3
  `, [
    membershipId,
    alpha,
    admin,
  ]);

  assert.equal(result.rowCount, 1);

  return result.rows[0];

}

async function restoreAuthorization() {

  if (
    !databaseVerified ||
    !baselineAuthorization
  ) {
    return;
  }

  await q("BEGIN");

  try {

    await q(`
      UPDATE public.workspace_members

      SET
        role = $2,
        status = $3,
        updated_at = $4::timestamptz

      WHERE id = $1

        AND (
          role IS DISTINCT FROM $2
          OR status IS DISTINCT FROM $3
          OR updated_at IS DISTINCT FROM
            $4::timestamptz
        )
    `, [
      membershipId,
      baselineAuthorization.role,
      baselineAuthorization.membership_status,
      baselineAuthorization.membership_updated_at,
    ]);

    await q(`
      UPDATE public.users

      SET
        status = $2,
        updated_at = $3::timestamptz

      WHERE id = $1

        AND (
          status IS DISTINCT FROM $2
          OR updated_at IS DISTINCT FROM
            $3::timestamptz
        )
    `, [
      admin,
      baselineAuthorization.user_status,
      baselineAuthorization.user_updated_at,
    ]);

    await q(`
      UPDATE public.workspaces

      SET
        status = $2,
        updated_at = $3::timestamptz

      WHERE id = $1

        AND (
          status IS DISTINCT FROM $2
          OR updated_at IS DISTINCT FROM
            $3::timestamptz
        )
    `, [
      alpha,
      baselineAuthorization.workspace_status,
      baselineAuthorization.workspace_updated_at,
    ]);

    await q("COMMIT");

  } catch (error) {

    await q("ROLLBACK");

    throw error;

  }

}

// ============================================================
// 05: DETERMINISTIC LOCK MONITORING
// ============================================================

async function backendPid(client) {

  const result = await client.query(`
    SELECT pg_backend_pid() AS pid
  `);

  return result.rows[0].pid;

}

async function waitForLock(
  blockerPid,
  fragments,
  specificPid = null
) {

  const deadline = Date.now() + 10000;

  while (Date.now() < deadline) {

    const result = await q(`
      SELECT
        pid,
        state,
        wait_event_type,
        wait_event,
        query,
        pg_blocking_pids(pid)
          AS blocking_pids

      FROM pg_stat_activity

      WHERE datname = current_database()

        AND $1::integer =
          ANY(pg_blocking_pids(pid))

        AND wait_event_type = 'Lock'

        AND (
          $2::integer IS NULL
          OR pid = $2::integer
        )
    `, [
      blockerPid,
      specificPid,
    ]);

    const match = result.rows.find(
      row => fragments.every(
        fragment =>
          row.query.toLowerCase().includes(
            fragment.toLowerCase()
          )
      )
    );

    if (match) {

      console.log(
        "Verified lock wait:",
        {
          pid: match.pid,
          blockers: match.blocking_pids,
          event: match.wait_event,
        }
      );

      return match;

    }

    await delay(100);

  }

  throw new Error(
    "Expected database lock contention not observed: " +
    fragments.join(", ")
  );

}

async function beginBlocker() {

  await b("BEGIN");

  blockerTransaction = true;

}

async function finishBlocker(commit = false) {

  if (!blockerTransaction) {
    return;
  }

  await b(
    commit ? "COMMIT" : "ROLLBACK"
  );

  blockerTransaction = false;

}

async function lockKnowledge() {

  await beginBlocker();

  const result = await b(`
    SELECT id

    FROM public.opossum_records

    WHERE id = $1

      AND workspace_id = $2

      AND lifecycle_status = 'active'

    FOR UPDATE
  `, [
    knowledgeId,
    alpha,
  ]);

  assert.equal(result.rowCount, 1);

  return backendPid(blocker);

}

// ============================================================
// 06: VERIFY ORIGINAL BASELINE
// ============================================================

async function verifyBaseline() {

  baselineAuthorization =
    await authorizationState();

  assert.equal(
    baselineAuthorization.role,
    "admin"
  );

  assert.equal(
    baselineAuthorization.membership_status,
    "active"
  );

  assert.equal(
    baselineAuthorization.user_status,
    "active"
  );

  assert.equal(
    baselineAuthorization.workspace_status,
    "active"
  );

  const state = await fingerprint();

  assert.equal(
    state.opossum_records.count,
    12
  );

  assert.equal(
    state.opossum_core_identity_registry.count,
    12
  );

  assert.equal(
    state.knowledge_records.count,
    7
  );

  assert.equal(
    state.opossum_relationships.count,
    8
  );

  assert.equal(
    state.opossum_audit_log.count,
    16
  );

  const sessions = await q(`
    SELECT count(*)::int AS count
    FROM public.user_sessions
  `);

  assert.equal(
    sessions.rows[0].count,
    10
  );

  pass("Expected authorization and business baseline verified");

}

// ============================================================
// 07: AUTHORIZATION CHANGE WINS
// ============================================================

async function testAuthorizationFirst(test) {

  const session = await createSession();

  const snapshot =
    await readKnowledge(session);

  const before = await fingerprint();

  try {

    await beginBlocker();

    const changed = await b(
      test.sql,
      test.values(session)
    );

    assert.equal(
      changed.rowCount,
      1
    );

    const pid =
      await backendPid(blocker);

    const pending = launchUpdate(
      session,
      snapshot,
      test.label
    );

    await waitForLock(
      pid,
      test.fragments
    );

    pass(
      `${test.label}: request waits on authorization lock`
    );

    await finishBlocker(true);

    const result =
      await resultOf(pending);

    assertStatus(
      result,
      test.expectedStatus,
      test.label
    );

    pass(
      `${test.label}: outdated authorization rejected`
    );

    assert.deepEqual(
      await fingerprint(),
      before
    );

    pass(
      `${test.label}: business data unchanged`
    );

  } finally {

    await finishBlocker(false);

    await restoreAuthorization();

  }

}

async function testAuthorizationChanges() {

  const cases = [

    {
      label: "Administrator demotion",

      sql: `
        UPDATE public.workspace_members

        SET role = 'viewer'

        WHERE id = $1
      `,

      values: () => [
        membershipId,
      ],

      fragments: [
        "workspace_members",
        "FOR SHARE",
      ],

      expectedStatus: 403,
    },

    {
      label: "Membership suspension",

      sql: `
        UPDATE public.workspace_members

        SET status = 'suspended'

        WHERE id = $1
      `,

      values: () => [
        membershipId,
      ],

      fragments: [
        "workspace_members",
        "FOR SHARE",
      ],

      expectedStatus: 403,
    },

    {
      label: "Session revocation",

      sql: `
        UPDATE public.user_sessions

        SET revoked_at = clock_timestamp()

        WHERE id = $1
      `,

      values: session => [
        session.id,
      ],

      fragments: [
        "user_sessions",
        "FOR SHARE",
      ],

      expectedStatus: 401,
    },

    {
      label: "User account disabled",

      sql: `
        UPDATE public.users

        SET status = 'disabled'

        WHERE id = $1
      `,

      values: () => [
        admin,
      ],

      fragments: [
        "workspace_members",
        "FOR SHARE",
      ],

      expectedStatus: 403,
    },

    {
      label: "Workspace suspension",

      sql: `
        UPDATE public.workspaces

        SET status = 'suspended'

        WHERE id = $1
      `,

      values: () => [
        alpha,
      ],

      fragments: [
        "workspace_members",
        "FOR SHARE",
      ],

      expectedStatus: 403,
    },

  ];

  for (const test of cases) {

    await testAuthorizationFirst(test);

  }

}

// ============================================================
// 08: AUTHORIZED BUSINESS OPERATION WINS
// ============================================================

async function testBusinessFirst() {

  const session =
    await createSession();

  const snapshot =
    await readKnowledge(session);

  assert.deepEqual(
    [...snapshot.projectIds].sort(),

    [projectA1, projectA2].sort()
  );

  const before =
    await fingerprint();

  const blockerPid =
    await lockKnowledge();

  const pending = launchUpdate(
    session,
    snapshot,
    "business-first"
  );

  const waitingRequest =
    await waitForLock(
      blockerPid,
      [
        "opossum_records",
        "FOR UPDATE",
      ]
    );

  pass("Authorized business operation acquired authorization before waiting on CORE");

  const changerPid =
    await backendPid(changer);

  const pendingChange = c(`
    UPDATE public.workspace_members

    SET role = 'viewer'

    WHERE id = $1
  `, [
    membershipId,
  ]).then(
    result => ({ result }),
    error => ({ error })
  );

  pendingChanges.push(
    pendingChange
  );

  await waitForLock(
    waitingRequest.pid,
    [
      "UPDATE",
      "workspace_members",
    ],
    changerPid
  );

  pass("Competing permission change waits on authorized business transaction");

  await finishBlocker(false);

  const result =
    await resultOf(pending);

  assertStatus(
    result,
    200,
    "Authorized operation wins"
  );

  pass("Previously authorized transaction commits successfully");

  const permissionChange =
    await pendingChange;

  if (permissionChange.error) {

    throw permissionChange.error;

  }

  assert.equal(
    permissionChange.result.rowCount,
    1
  );

  assert.equal(
    (await authorizationState()).role,
    "viewer"
  );

  pass("Permission change completes after authorized transaction releases locks");

  const after =
    await fingerprint();

  assert.notDeepEqual(
    after.knowledge_records,
    before.knowledge_records
  );

  const expected =
    { ...before };

  expected.knowledge_records =
    after.knowledge_records;

  assert.deepEqual(
    after,
    expected
  );

  pass("Winning operation changes only Knowledge fields");

  const committed =
    await readKnowledge(session);

  assert.equal(
    committed.description,

    `QA authorization business-first ${runId}`
  );

  assert.notEqual(
    committed.editToken,
    snapshot.editToken
  );

  pass("Committed business edit remains visible after demotion");

  const rejected =
    await request(
      "PATCH",
      "/api/knowledge",
      session,
      payload(
        committed,
        "post-demotion"
      )
    );

  assertStatus(
    rejected,
    403,
    "Post-demotion mutation"
  );

  assert.deepEqual(
    await fingerprint(),
    after
  );

  pass("Subsequent mutation denied under new permissions");

  await restoreAuthorization();

  assert.deepEqual(
    await authorizationState(),
    baselineAuthorization
  );

  pass("Original administrator authorization restored");

}

// ============================================================
// 09: NATURAL SESSION EXPIRATION
// ============================================================

async function testSessionExpiration() {

  // Expiration must occur after transactional
  // authorization has succeeded.

  const session =
    await createSession(20);

  const snapshot =
    await readKnowledge(session);

  const before =
    await fingerprint();

  const blockerPid =
    await lockKnowledge();

  const pending = launchUpdate(
    session,
    snapshot,
    "session-expiration"
  );

  await waitForLock(
    blockerPid,
    [
      "opossum_records",
      "FOR UPDATE",
    ]
  );

  pass("Short-lived session authorized before business row lock wait");

  const deadline =
    Date.now() + 25000;

  let expired = false;

  while (Date.now() < deadline) {

    const result = await q(`
      SELECT
        expires_at <= clock_timestamp()
          AS expired

      FROM public.user_sessions

      WHERE id = $1
    `, [
      session.id,
    ]);

    assert.equal(
      result.rowCount,
      1
    );

    if (result.rows[0].expired) {

      expired = true;

      break;

    }

    await delay(200);

  }

  assert.equal(
    expired,
    true
  );

  pass("Database clock confirms session expired during transaction");

  await finishBlocker(false);

  const result =
    await resultOf(pending);

  assertStatus(
    result,
    401,
    "Expired in-flight session"
  );

  assert.equal(
    result.data.error,

    "Your session is no longer valid. Please sign in again."
  );

  pass("Final transactional session validation rejects expired session");

  assert.deepEqual(
    await fingerprint(),
    before
  );

  pass("In-flight session expiration causes complete business rollback");

}

// ============================================================
// 10: FINAL INTEGRITY
// ============================================================

async function verifyFinalState(
  originalBusiness
) {

  assert.deepEqual(
    await authorizationState(),
    baselineAuthorization
  );

  pass("All synthetic authorization states restored");

  const finalBusiness =
    await fingerprint();

  assert.equal(
    finalBusiness.knowledge_records.count,
    originalBusiness.knowledge_records.count
  );

  assert.notDeepEqual(
    finalBusiness.knowledge_records,
    originalBusiness.knowledge_records
  );

  const expected =
    { ...originalBusiness };

  expected.knowledge_records =
    finalBusiness.knowledge_records;

  assert.deepEqual(
    finalBusiness,
    expected
  );

  pass("All business tables except intentionally edited Knowledge remain unchanged");

  const session =
    await createSession();

  const finalRecord =
    await readKnowledge(session);

  assert.equal(
    finalRecord.description,

    `QA authorization business-first ${runId}`
  );

  assert.deepEqual(
    [...finalRecord.projectIds].sort(),

    [projectA1, projectA2].sort()
  );

  pass("Restored administrator retrieves final committed record");

  assert.equal(
    finalBusiness.opossum_audit_log.count,
    16
  );

  assert.equal(
    finalBusiness.opossum_relationships.count,
    8
  );

  pass("Relationship and audit counts remain unchanged");

}

// ============================================================
// 11: EXECUTE REGRESSION
// ============================================================

try {

  await control.connect();

  await blocker.connect();

  await changer.connect();

  await verifyConnection(control);

  await verifyConnection(blocker);

  await verifyConnection(changer);

  databaseVerified = true;

  pass("All three PostgreSQL connections verified against isolated database");

  await verifyBaseline();

  const originalBusiness =
    await fingerprint();

  await testAuthorizationChanges();

  await testBusinessFirst();

  await testSessionExpiration();

  await verifyFinalState(
    originalBusiness
  );

  assert.equal(
    passed,
    33
  );

  console.log(
    "\n===== AUTHORIZATION CONCURRENCY RESULTS ====="
  );

  console.log(`TOTAL PASSED: ${passed}`);

  console.log("TOTAL FAILED: 0");

  console.log("Run ID:", runId);

} catch (error) {

  console.error(
    "AUTHORIZATION CONCURRENCY REGRESSION FAILED"
  );

  console.error(
    error.message
  );

  console.error(
    "Preserve isolated database for inspection."
  );

  process.exitCode = 1;

} finally {

  try {

    await finishBlocker(false);

  } catch (error) {

    console.error(
      "Blocker cleanup failed:",
      error.message
    );

    process.exitCode = 1;

    await blocker.end().catch(() => {});

  }

  await Promise.allSettled(
    pendingRequests
  );

  await Promise.allSettled(
    pendingChanges
  );

  if (databaseVerified) {

    try {

      await restoreAuthorization();

      if (temporarySessions.length) {

        const removed = await q(`
          DELETE FROM public.user_sessions

          WHERE id = ANY($1::uuid[])
        `, [
          temporarySessions,
        ]);

        assert.equal(
          removed.rowCount,
          temporarySessions.length
        );

      }

      const finalSessions = await q(`
        SELECT count(*)::int AS count
        FROM public.user_sessions
      `);

      assert.equal(
        finalSessions.rows[0].count,
        10
      );

      console.log(
        "PASS: Temporary sessions removed."
      );

      console.log(
        "PASS: Original authorization state restored."
      );

    } catch (error) {

      console.error(
        "Authorization cleanup failed:",
        error.message
      );

      process.exitCode = 1;

    }

  }

  await changer.end().catch(() => {});

  await blocker.end().catch(() => {});

  await control.end().catch(() => {});

}