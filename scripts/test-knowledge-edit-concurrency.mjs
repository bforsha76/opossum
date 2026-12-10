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
// Deterministic Knowledge Editing Concurrency Regression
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
  lock_timeout: 15000,
};

const control = new pg.Client({
  ...config,
  application_name: "opossum-qa-concurrency-control",
});

const blocker = new pg.Client({
  ...config,
  application_name: "opossum-qa-concurrency-blocker",
});

const q = (sql, values = []) =>
  control.query(sql, values);

const b = (sql, values = []) =>
  blocker.query(sql, values);

let passed = 0;

let databaseVerified = false;

let blockerTransaction = false;

const pendingRequests = [];

const temporarySessions = [];

const tokens = {};

const runId = randomUUID();

function fixtureId(group, number) {
  return (
    "a0500000-0000-4000-8000-" +
    String(group).padStart(4, "0") +
    String(number).padStart(8, "0")
  );
}

const alpha = fixtureId(1, 1);

const owner = fixtureId(2, 1);

const admin = fixtureId(2, 2);

const projects = {
  a1: fixtureId(3, 1),
  a2: fixtureId(3, 2),
  a3: fixtureId(3, 3),
};

const knowledgeId =
  "88ba787e-cea9-4124-8ed1-72f6e38f055a";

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
// 02: TEMPORARY AUTHENTICATION
// ============================================================

async function createSession(key, userId) {

  const token = randomBytes(32)
    .toString("base64url");

  const hash = createHash("sha256")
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
      clock_timestamp() + interval '2 hours'
    )
  `, [
    id,
    userId,
    hash,
  ]);

  temporarySessions.push(id);

  tokens[key] = token;

}

// ============================================================
// 03: HTTP REQUEST HELPERS
// ============================================================

async function request(
  method,
  endpoint,
  identity,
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
          `opossum_session=${tokens[identity]}`,

        ...(body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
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
    `${label}: expected HTTP ${expected}, received ` +
    `${result.status}. ${result.data.error ?? ""}`
  );

}

async function readKnowledge(identity) {

  const result = await request(
    "GET",
    `/api/knowledge?workspaceId=${alpha}`,
    identity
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

function updatePayload(
  snapshot,
  identity,
  projectIds
) {

  return {
    workspaceId: alpha,

    knowledgeId,

    expectedEditToken:
      snapshot.editToken,

    title: snapshot.title,

    category: snapshot.category,

    description:
      `QA concurrency ${identity} ${runId}`,

    tags: snapshot.tags,

    projectIds,
  };

}

function launchUpdate(identity, payload) {

  const promise = request(
    "PATCH",
    "/api/knowledge",
    identity,
    payload
  ).then(
    result => ({
      identity,
      result,
    }),
    error => ({
      identity,
      error,
    })
  );

  pendingRequests.push(promise);

  return promise;

}

// ============================================================
// 04: DATABASE STATE VERIFICATION
// ============================================================

async function verifyBaseline() {

  const result = await q(`
    SELECT
      (SELECT count(*)::int
        FROM public.opossum_records)
          AS core_records,

      (SELECT count(*)::int
        FROM public.opossum_core_identity_registry)
          AS identities,

      (SELECT count(*)::int
        FROM public.knowledge_records)
          AS knowledge_records,

      (SELECT count(*)::int
        FROM public.opossum_relationships)
          AS relationships,

      (SELECT count(*)::int
        FROM public.opossum_audit_log)
          AS audit_entries,

      (SELECT count(*)::int
        FROM public.user_sessions)
          AS sessions
  `);

  assert.deepEqual(result.rows[0], {
    core_records: 12,
    identities: 12,
    knowledge_records: 7,
    relationships: 8,
    audit_entries: 14,
    sessions: 10,
  });

  pass("Expected post-rollback fixture baseline verified");

}

async function fingerprints() {

  const tables = await q(`
    SELECT tablename

    FROM pg_tables

    WHERE schemaname = 'public'

      AND tablename NOT IN (
        'user_sessions',
        'knowledge_records',
        'opossum_relationships',
        'opossum_audit_log'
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
                  ORDER BY to_jsonb(t)::text COLLATE "C"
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

async function unrelatedRecords() {

  const result = {};

  const knowledge = await q(`
    SELECT to_jsonb(k)::text AS snapshot

    FROM public.knowledge_records k

    WHERE k.record_id <> $1

    ORDER BY k.record_id
  `, [
    knowledgeId,
  ]);

  result.knowledge = knowledge.rows;

  const relationships = await q(`
    SELECT to_jsonb(r)::text AS snapshot

    FROM public.opossum_relationships r

    WHERE r.source_record_id <> $1

    ORDER BY r.id
  `, [
    knowledgeId,
  ]);

  result.relationships = relationships.rows;

  const audits = await q(`
    SELECT to_jsonb(a)::text AS snapshot

    FROM public.opossum_audit_log a

    WHERE a.record_id IS DISTINCT FROM $1::uuid

    ORDER BY a.id
  `, [
    knowledgeId,
  ]);

  result.audits = audits.rows;

  return result;

}

async function relationshipRows() {

  const result = await q(`
    SELECT
      id,
      workspace_id,
      source_record_id,
      target_record_id,
      relationship_type,
      created_at::text,
      updated_at::text

    FROM public.opossum_relationships

    WHERE workspace_id = $1

      AND source_record_id = $2

    ORDER BY target_record_id
  `, [
    alpha,
    knowledgeId,
  ]);

  return result.rows;

}

async function auditRows() {

  const result = await q(`
    SELECT
      id,
      workspace_id,
      actor_user_id,
      record_id,
      module_key,
      action,
      previous_data,
      new_data

    FROM public.opossum_audit_log

    WHERE workspace_id = $1

      AND record_id = $2

      AND module_key = 'knowledge'

    ORDER BY id
  `, [
    alpha,
    knowledgeId,
  ]);

  return result.rows;

}

function newAudits(before, after) {

  const previousIds = new Set(
    before.map(row => row.id)
  );

  for (const previous of before) {

    assert.deepEqual(
      after.find(row => row.id === previous.id),
      previous,
      "Existing audit history was modified."
    );

  }

  return after.filter(
    row => !previousIds.has(row.id)
  );

}

// ============================================================
// 05: DETERMINISTIC DATABASE CONTENTION
// ============================================================

async function waitForBlockedUpdates(
  blockerPid,
  expectedCount
) {

  const deadline = Date.now() + 10000;

  while (Date.now() < deadline) {

    const result = await q(`
      WITH RECURSIVE blocked(pid) AS (

        SELECT $1::integer

        UNION

        SELECT a.pid

        FROM pg_stat_activity a

        JOIN blocked parent
          ON parent.pid =
            ANY(pg_blocking_pids(a.pid))

        WHERE a.datname = current_database()

      )

      SELECT
        a.pid,
        a.state,
        a.wait_event_type,
        a.wait_event,
        pg_blocking_pids(a.pid)
          AS blocking_pids

      FROM pg_stat_activity a

      JOIN blocked
        ON blocked.pid = a.pid

      WHERE a.pid <> $1

        AND a.datname = current_database()

        AND a.wait_event_type = 'Lock'

        AND a.query ILIKE '%opossum_records%'

        AND a.query ILIKE '%FOR UPDATE%'

      ORDER BY a.pid
    `, [
      blockerPid,
    ]);

    if (result.rowCount >= expectedCount) {

      console.table(result.rows);

      return result.rows;

    }

    await delay(100);

  }

  throw new Error(
    `Expected ${expectedCount} blocked Knowledge ` +
    "update transactions were not observed."
  );

}

async function acquireBlocker() {

  await b("BEGIN");

  blockerTransaction = true;

  const result = await b(`
    SELECT id

    FROM public.opossum_records

    WHERE workspace_id = $1

      AND id = $2

      AND module_key = 'knowledge'

      AND record_type = 'knowledge'

      AND lifecycle_status = 'active'

    FOR UPDATE
  `, [
    alpha,
    knowledgeId,
  ]);

  assert.equal(result.rowCount, 1);

  const pid = await b(`
    SELECT pg_backend_pid() AS pid
  `);

  return pid.rows[0].pid;

}

async function releaseBlocker() {

  if (blockerTransaction) {

    await b("ROLLBACK");

    blockerTransaction = false;

  }

}

// ============================================================
// 06: CONCURRENT EDIT REGRESSION
// ============================================================

async function testConcurrentEditing() {

  const ownerSnapshot =
    await readKnowledge("owner");

  const adminSnapshot =
    await readKnowledge("admin");

  assert.deepEqual(
    ownerSnapshot,
    adminSnapshot
  );

  pass("Both users retrieve identical Knowledge snapshots");

  assert.deepEqual(
    [...ownerSnapshot.projectIds].sort(),

    [
      projects.a1,
      projects.a3,
    ].sort()
  );

  pass("Expected original relationship set verified");

  const baselineLinks =
    await relationshipRows();

  const baselineAudits =
    await auditRows();

  const ownerPayload = updatePayload(
    ownerSnapshot,
    "owner",
    [
      projects.a1,
      projects.a2,
    ]
  );

  const adminPayload = updatePayload(
    adminSnapshot,
    "admin",
    [
      projects.a2,
      projects.a3,
    ]
  );

  const blockerPid =
    await acquireBlocker();

  pass("Controlled Knowledge CORE row lock acquired");

  const ownerRequest = launchUpdate(
    "owner",
    ownerPayload
  );

  await waitForBlockedUpdates(
    blockerPid,
    1
  );

  pass("Owner update confirmed waiting on database lock");

  const adminRequest = launchUpdate(
    "admin",
    adminPayload
  );

  await waitForBlockedUpdates(
    blockerPid,
    2
  );

  pass("Both competing updates confirmed concurrently blocked");

  await releaseBlocker();

  const results = await Promise.all([
    ownerRequest,
    adminRequest,
  ]);

  for (const outcome of results) {

    if (outcome.error) {

      throw outcome.error;

    }

  }

  assert.deepEqual(
    results.map(
      row => row.result.status
    ).sort((a, b) => a - b),

    [200, 409]
  );

  pass("Exactly one concurrent update commits");

  const winner = results.find(
    row => row.result.status === 200
  );

  const loser = results.find(
    row => row.result.status === 409
  );

  assert.equal(
    loser.result.data.code,
    "knowledge_edit_conflict"
  );

  pass("Competing outdated update receives stale-edit conflict");

  const winningPayload =
    winner.identity === "owner"
      ? ownerPayload
      : adminPayload;

  const winningActor =
    winner.identity === "owner"
      ? owner
      : admin;

  const current =
    await readKnowledge("owner");

  assert.equal(
    current.description,
    winningPayload.description
  );

  assert.notEqual(
    current.editToken,
    ownerSnapshot.editToken
  );

  pass("Winning user's fields and new edit token preserved");

  assert.deepEqual(
    [...current.projectIds].sort(),

    [...winningPayload.projectIds].sort()
  );

  pass("Only the winning relationship selection persists");

  const finalLinks =
    await relationshipRows();

  assert.equal(
    finalLinks.length,
    2
  );

  const retained = baselineLinks.find(
    row =>
      winningPayload.projectIds.includes(
        row.target_record_id
      )
  );

  assert.ok(retained);

  assert.deepEqual(
    finalLinks.find(
      row => row.id === retained.id
    ),
    retained
  );

  pass("Retained relationship identity and timestamps preserved");

  const finalAudits =
    await auditRows();

  const added = newAudits(
    baselineAudits,
    finalAudits
  );

  assert.equal(
    added.length,
    2
  );

  for (const audit of added) {

    assert.equal(
      audit.actor_user_id,
      winningActor
    );

  }

  assert.deepEqual(
    added.map(row => row.action).sort(),

    [
      "knowledge.relationship.created",
      "knowledge.relationship.removed",
    ].sort()
  );

  pass("Only winning transaction generates relationship audits");

  console.log(
    "Winning identity:",
    winner.identity
  );

  console.log(
    "Conflicting identity:",
    loser.identity
  );

  return {
    loser,
    current,
    finalAudits,
  };

}

// ============================================================
// 07: REFRESH AND RETRY
// ============================================================

async function testRetry(outcome) {

  const refreshed = await readKnowledge(
    outcome.loser.identity
  );

  assert.equal(
    refreshed.editToken,
    outcome.current.editToken
  );

  pass("Conflicting user retrieves current edit snapshot");

  // Retry a field edit without altering the relationship set.

  const payload = updatePayload(
    refreshed,
    `${outcome.loser.identity}-retry`,
    refreshed.projectIds
  );

  const result = await request(
    "PATCH",
    "/api/knowledge",
    outcome.loser.identity,
    payload
  );

  assertStatus(
    result,
    200,
    "Refreshed edit retry"
  );

  pass("Refreshed edit succeeds without stale-token conflict");

  const current =
    await readKnowledge("owner");

  assert.equal(
    current.description,
    payload.description
  );

  assert.notEqual(
    current.editToken,
    refreshed.editToken
  );

  assert.deepEqual(
    [...current.projectIds].sort(),

    [...refreshed.projectIds].sort()
  );

  pass("Successful retry preserves current relationships");

  assert.deepEqual(
    await auditRows(),
    outcome.finalAudits
  );

  pass("Field-only retry creates no duplicate relationship audit");

}

// ============================================================
// 08: EXECUTE REGRESSION
// ============================================================

try {

  await control.connect();

  await blocker.connect();

  await verifyConnection(control);

  await verifyConnection(blocker);

  databaseVerified = true;

  pass("Both PostgreSQL connections verified against isolated database");

  await verifyBaseline();

  const originalFingerprints =
    await fingerprints();

  const unrelatedBaseline =
    await unrelatedRecords();

  await createSession("owner", owner);

  await createSession("admin", admin);

  const outcome =
    await testConcurrentEditing();

  await testRetry(outcome);

  assert.deepEqual(
    await fingerprints(),

    originalFingerprints
  );

  pass("All non-target business table fingerprints unchanged");

  assert.deepEqual(
    await unrelatedRecords(),

    unrelatedBaseline
  );

  pass("Unrelated Knowledge records, relationships and audits unchanged");

  const finalCounts = await q(`
    SELECT
      (SELECT count(*)::int
        FROM public.knowledge_records)
          AS knowledge_records,

      (SELECT count(*)::int
        FROM public.opossum_relationships)
          AS relationships,

      (SELECT count(*)::int
        FROM public.opossum_audit_log)
          AS audit_entries
  `);

  assert.deepEqual(finalCounts.rows[0], {
    knowledge_records: 7,
    relationships: 8,
    audit_entries: 16,
  });

  pass("Final committed record and audit counts verified");

  assert.equal(passed, 20);

  console.log("\n===== CONCURRENCY REGRESSION RESULTS =====");

  console.log(`TOTAL PASSED: ${passed}`);

  console.log("TOTAL FAILED: 0");

  console.log("Run ID:", runId);

} catch (error) {

  console.error(
    "CONCURRENCY REGRESSION FAILED"
  );

  console.error(error.message);

  console.error(
    "Preserve isolated database for inspection."
  );

  process.exitCode = 1;

} finally {

  try {

    await releaseBlocker();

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

  if (
    databaseVerified &&
    temporarySessions.length
  ) {

    try {

      const result = await q(`
        DELETE FROM public.user_sessions

        WHERE id = ANY($1::uuid[])
      `, [
        temporarySessions,
      ]);

      assert.equal(
        result.rowCount,
        temporarySessions.length
      );

      console.log(
        "PASS: Temporary authentication sessions removed."
      );

    } catch (error) {

      console.error(
        "Session cleanup failed:",
        error.message
      );

      process.exitCode = 1;

    }

  }

  await blocker.end().catch(() => {});

  await control.end().catch(() => {});

}