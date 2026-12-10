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
// Knowledge / Project Archive Concurrency Regression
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
  application_name: "opossum-qa-archive-control",
});

const blocker = new pg.Client({
  ...config,
  application_name: "opossum-qa-archive-blocker",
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

const alpha =
  "a0500000-0000-4000-8000-000100000001";

const owner =
  "a0500000-0000-4000-8000-000200000001";

const admin =
  "a0500000-0000-4000-8000-000200000002";

const projectA1 =
  "a0500000-0000-4000-8000-000300000001";

const projectA2 =
  "a0500000-0000-4000-8000-000300000002";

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
// 03: HTTP HELPERS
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

function launch(
  method,
  endpoint,
  identity,
  body
) {

  const promise = request(
    method,
    endpoint,
    identity,
    body
  ).then(
    result => ({ result }),
    error => ({ error })
  );

  pendingRequests.push(promise);

  return promise;

}

async function resultOf(pending) {

  const outcome = await pending;

  if (outcome.error) {

    throw outcome.error;

  }

  return outcome.result;

}

function createPayload(label) {

  return {
    workspaceId: alpha,

    title:
      `QA archive concurrency ${label} ${runId}`,

    category: "Other",

    description:
      "Synthetic Project archive concurrency record.",

    tags: ["qa", "concurrency"],

    projectIds: [projectA1],
  };

}

function lifecyclePayload(action) {

  return {
    workspaceId: alpha,
    projectId: projectA1,
    action,
  };

}

async function changeLifecycle(action) {

  const result = await request(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    lifecyclePayload(action)
  );

  assertStatus(
    result,
    200,
    `Project ${action}`
  );

}

async function readKnowledge(id) {

  const result = await request(
    "GET",
    `/api/knowledge?workspaceId=${alpha}`,
    "admin"
  );

  assertStatus(
    result,
    200,
    "Knowledge retrieval"
  );

  const record = result.data.records.find(
    row => row.id === id
  );

  assert.ok(record);

  assert.match(
    record.editToken,
    /^[0-9a-f]{64}$/
  );

  return record;

}

function updatePayload(snapshot) {

  return {
    workspaceId: alpha,

    knowledgeId: snapshot.id,

    expectedEditToken:
      snapshot.editToken,

    title: snapshot.title,

    category: snapshot.category,

    description:
      `QA archive stale edit ${runId}`,

    tags: snapshot.tags,

    projectIds: [projectA2],
  };

}

// ============================================================
// 04: DATABASE VERIFICATION HELPERS
// ============================================================

async function fingerprints() {

  const tables = await q(`
    SELECT tablename

    FROM pg_tables

    WHERE schemaname = 'public'

      AND tablename <> 'user_sessions'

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

async function projectState() {

  const result = await q(`
    SELECT

      id,

      lifecycle_status,

      archived_at::text,

      updated_at::text

    FROM public.opossum_records

    WHERE workspace_id = $1

      AND id = $2

      AND module_key = 'projects'

      AND record_type = 'project'
  `, [
    alpha,
    projectA1,
  ]);

  assert.equal(result.rowCount, 1);

  return result.rows[0];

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

      AND target_record_id = $2

    ORDER BY id
  `, [
    alpha,
    projectA1,
  ]);

  return result.rows;

}

async function allAudits() {

  const result = await q(`
    SELECT
      id,
      workspace_id,
      actor_user_id,
      record_id,
      module_key,
      action,
      previous_data,
      new_data,
      created_at::text

    FROM public.opossum_audit_log

    ORDER BY id
  `);

  return result.rows;

}

function auditDelta(before, after) {

  const originalIds = new Set(
    before.map(row => row.id)
  );

  for (const previous of before) {

    assert.deepEqual(
      after.find(row => row.id === previous.id),
      previous
    );

  }

  return after.filter(
    row => !originalIds.has(row.id)
  );

}

function assertOnlyTablesChanged(
  before,
  after,
  allowed
) {

  const excluded = new Set(allowed);

  assert.deepEqual(
    Object.keys(after).sort(),
    Object.keys(before).sort()
  );

  for (const table of Object.keys(before)) {

    if (!excluded.has(table)) {

      assert.deepEqual(
        after[table],
        before[table],
        `Unexpected modification: ${table}`
      );

    }

  }

}

// ============================================================
// 05: DETERMINISTIC LOCK MONITORING
// ============================================================

async function blockerPid() {

  const result = await b(`
    SELECT pg_backend_pid() AS pid
  `);

  return result.rows[0].pid;

}

async function waitForLock(
  blockingPid,
  fragments
) {

  const deadline =
    Date.now() + 10000;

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

        a.query,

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
    `, [
      blockingPid,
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
        "Verified database lock:",
        {
          pid: match.pid,
          blockingPids: match.blocking_pids,
          event: match.wait_event,
        }
      );

      return match;

    }

    await delay(100);

  }

  throw new Error(
    "Expected lock contention not observed: " +
    fragments.join(", ")
  );

}

async function beginBlocker() {

  await b("BEGIN");

  blockerTransaction = true;

}

async function releaseBlocker() {

  if (blockerTransaction) {

    await b("ROLLBACK");

    blockerTransaction = false;

  }

}

async function lockProject() {

  await beginBlocker();

  const result = await b(`
    SELECT id

    FROM public.opossum_records

    WHERE workspace_id = $1

      AND id = $2

      AND lifecycle_status = 'active'

    FOR UPDATE
  `, [
    alpha,
    projectA1,
  ]);

  assert.equal(result.rowCount, 1);

  return blockerPid();

}

// ============================================================
// 06: VERIFY ORIGINAL BASELINE
// ============================================================

async function verifyBaseline() {

  const state = await fingerprints();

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

  assert.equal(
    (await projectState()).lifecycle_status,
    "active"
  );

  const sessions = await q(`
    SELECT count(*)::int AS count

    FROM public.user_sessions
  `);

  assert.equal(
    sessions.rows[0].count,
    10
  );

  pass("Expected isolated database baseline verified");

  return state;

}

// ============================================================
// 07: ARCHIVE WINS BEFORE KNOWLEDGE CREATION
// ============================================================

async function testArchiveFirst() {

  const baseline =
    await fingerprints();

  const links =
    await relationshipRows();

  const audits =
    await allAudits();

  const pid =
    await lockProject();

  const archive = launch(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    lifecyclePayload("archive")
  );

  await waitForLock(
    pid,
    ["opossum_records", "UPDATE"]
  );

  pass("Project archive transaction queued first");

  const creation = launch(
    "POST",
    "/api/knowledge",
    "admin",
    createPayload("archive-first")
  );

  await waitForLock(
    pid,
    ["opossum_records", "FOR SHARE"]
  );

  pass("Knowledge creation encounters competing Project lock");

  await releaseBlocker();

  const archived =
    await resultOf(archive);

  const rejected =
    await resultOf(creation);

  assertStatus(
    archived,
    200,
    "Archive-first operation"
  );

  assertStatus(
    rejected,
    409,
    "Creation against concurrently archived Project"
  );

  pass("Archive wins and conflicting creation is rejected");

  assert.equal(
    (await projectState()).lifecycle_status,
    "archived"
  );

  assert.deepEqual(
    await relationshipRows(),
    links
  );

  pass("Existing Project relationships preserved during competing archive");

  const after =
    await fingerprints();

  assertOnlyTablesChanged(
    baseline,
    after,
    [
      "opossum_records",
      "opossum_audit_log",
    ]
  );

  assert.equal(
    after.opossum_records.count,
    baseline.opossum_records.count
  );

  const added = auditDelta(
    audits,
    await allAudits()
  );

  assert.equal(added.length, 1);

  assert.equal(
    added[0].action,
    "record.archived"
  );

  assert.equal(
    added[0].record_id,
    projectA1
  );

  pass("Rejected creation leaves no partial records, relationships or audits");

  await changeLifecycle("restore");

  assert.equal(
    (await projectState()).lifecycle_status,
    "active"
  );

  assert.deepEqual(
    await relationshipRows(),
    links
  );

  pass("Project restored with original relationship identities");

}

// ============================================================
// 08: KNOWLEDGE CREATION WINS BEFORE ARCHIVE
// ============================================================

async function testKnowledgeFirst() {

  const baseline =
    await fingerprints();

  const originalLinks =
    await relationshipRows();

  const originalAudits =
    await allAudits();

  const pid =
    await lockProject();

  const creation = launch(
    "POST",
    "/api/knowledge",
    "admin",
    createPayload("knowledge-first")
  );

  await waitForLock(
    pid,
    ["opossum_records", "FOR SHARE"]
  );

  pass("Knowledge creation queued before Project archive");

  const archive = launch(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    lifecyclePayload("archive")
  );

  await waitForLock(
    pid,
    ["opossum_records", "UPDATE"]
  );

  pass("Competing Project archive confirmed waiting");

  await releaseBlocker();

  const created =
    await resultOf(creation);

  const archived =
    await resultOf(archive);

  assertStatus(
    created,
    201,
    "Knowledge-first creation"
  );

  assertStatus(
    archived,
    200,
    "Subsequent Project archive"
  );

  pass("Knowledge creation and subsequent Project archive both commit");

  const id =
    created.data.knowledge.id;

  const links =
    await relationshipRows();

  assert.equal(
    links.length,
    originalLinks.length + 1
  );

  for (const original of originalLinks) {

    assert.deepEqual(
      links.find(row => row.id === original.id),
      original
    );

  }

  const newLink = links.find(
    row => row.source_record_id === id
  );

  assert.ok(newLink);

  pass("Newly committed relationship survives subsequent archive");

  const record =
    await readKnowledge(id);

  assert.deepEqual(
    record.projectIds,
    []
  );

  pass("Archived Project excluded from newly created Knowledge response");

  const added = auditDelta(
    originalAudits,
    await allAudits()
  );

  assert.equal(
    added.length,
    2
  );

  const relationshipAudit = added.find(
    row =>
      row.action ===
        "knowledge.relationship.created"
  );

  const archiveAudit = added.find(
    row =>
      row.action === "record.archived"
  );

  assert.ok(relationshipAudit);

  assert.ok(archiveAudit);

  assert.equal(
    relationshipAudit.actor_user_id,
    admin
  );

  assert.equal(
    relationshipAudit.record_id,
    id
  );

  assert.equal(
    relationshipAudit.new_data.id,
    newLink.id
  );

  assert.equal(
    archiveAudit.actor_user_id,
    owner
  );

  assert.equal(
    archiveAudit.record_id,
    projectA1
  );

  pass("Both committed transactions generate correct audit associations");

  const after =
    await fingerprints();

  assertOnlyTablesChanged(
    baseline,
    after,
    [
      "opossum_records",
      "opossum_core_identity_registry",
      "knowledge_records",
      "opossum_relationships",
      "opossum_audit_log",
    ]
  );

  assert.equal(
    after.knowledge_records.count,
    baseline.knowledge_records.count + 1
  );

  assert.equal(
    after.opossum_core_identity_registry.count,
    baseline.opossum_core_identity_registry.count + 1
  );

  await changeLifecycle("restore");

  const restored =
    await readKnowledge(id);

  assert.deepEqual(
    restored.projectIds,
    [projectA1]
  );

  assert.deepEqual(
    await relationshipRows(),
    links
  );

  pass("Restoration reactivates new relationship without recreating it");

  return id;

}

// ============================================================
// 09: ARCHIVE COMPETES WITH EXISTING KNOWLEDGE EDIT
// ============================================================

async function testConcurrentEdit() {

  const snapshot =
    await readKnowledge(knowledgeId);

  assert.deepEqual(
    [...snapshot.projectIds].sort(),
    [projectA1, projectA2].sort()
  );

  const baseline =
    await fingerprints();

  const originalLinks =
    await relationshipRows();

  const originalAudits =
    await allAudits();

  const pid =
    await lockProject();

  const archive = launch(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    lifecyclePayload("archive")
  );

  await waitForLock(
    pid,
    ["opossum_records", "UPDATE"]
  );

  const editing = launch(
    "PATCH",
    "/api/knowledge",
    "admin",
    updatePayload(snapshot)
  );

  await waitForLock(
    pid,
    ["opossum_records", "FOR SHARE"]
  );

  pass("Existing Knowledge edit and Project archive confirmed competing");

  await releaseBlocker();

  const archived =
    await resultOf(archive);

  const rejected =
    await resultOf(editing);

  assertStatus(
    archived,
    200,
    "Concurrent Project archive"
  );

  assertStatus(
    rejected,
    409,
    "Concurrent stale Knowledge edit"
  );

  assert.equal(
    rejected.data.code,
    "knowledge_edit_conflict"
  );

  pass("Concurrent archive invalidates stale Knowledge edit token");

  const current =
    await readKnowledge(knowledgeId);

  assert.equal(
    current.description,
    snapshot.description
  );

  assert.deepEqual(
    current.projectIds,
    [projectA2]
  );

  assert.deepEqual(
    await relationshipRows(),
    originalLinks
  );

  pass("Rejected edit preserves Knowledge fields and archived relationship");

  const after =
    await fingerprints();

  assertOnlyTablesChanged(
    baseline,
    after,
    [
      "opossum_records",
      "opossum_audit_log",
    ]
  );

  const added = auditDelta(
    originalAudits,
    await allAudits()
  );

  assert.equal(
    added.length,
    1
  );

  assert.equal(
    added[0].action,
    "record.archived"
  );

  pass("Rejected edit produces no false Knowledge relationship audit");

  await changeLifecycle("restore");

  const restored =
    await readKnowledge(knowledgeId);

  assert.deepEqual(
    [...restored.projectIds].sort(),
    [projectA1, projectA2].sort()
  );

  assert.notEqual(
    restored.editToken,
    snapshot.editToken
  );

  assert.deepEqual(
    await relationshipRows(),
    originalLinks
  );

  pass("Restoration preserves original links and invalidates historical snapshots");

}

// ============================================================
// 10: FINAL INTEGRITY VERIFICATION
// ============================================================

async function verifyFinal(
  original,
  originalAudits,
  newKnowledgeId
) {

  const state =
    await fingerprints();

  assert.equal(
    state.opossum_records.count,
    13
  );

  assert.equal(
    state.opossum_core_identity_registry.count,
    13
  );

  assert.equal(
    state.knowledge_records.count,
    8
  );

  assert.equal(
    state.opossum_relationships.count,
    9
  );

  assert.equal(
    state.opossum_audit_log.count,
    23
  );

  pass("Expected final record, relationship and audit counts verified");

  assertOnlyTablesChanged(
    original,
    state,
    [
      "opossum_records",
      "opossum_core_identity_registry",
      "knowledge_records",
      "opossum_relationships",
      "opossum_audit_log",
    ]
  );

  pass("All unrelated public business tables remain unchanged");

  const added = auditDelta(
    originalAudits,
    await allAudits()
  );

  assert.equal(added.length, 7);

  assert.equal(
    added.filter(
      row => row.action === "record.archived"
    ).length,
    3
  );

  assert.equal(
    added.filter(
      row => row.action === "record.restored"
    ).length,
    3
  );

  assert.equal(
    added.filter(
      row =>
        row.action ===
          "knowledge.relationship.created"
    ).length,
    1
  );

  pass("Exactly six lifecycle events and one relationship creation recorded");

  assert.equal(
    (await projectState()).lifecycle_status,
    "active"
  );

  const record =
    await readKnowledge(newKnowledgeId);

  assert.deepEqual(
    record.projectIds,
    [projectA1]
  );

  pass("Project restored to original status and new relationship available");

  const integrity = await q(`
    SELECT count(*)::int AS discrepancies

    FROM public.opossum_records r

    FULL JOIN public.opossum_core_identity_registry i

      ON i.record_id = r.id

    WHERE r.id IS NULL

       OR i.record_id IS NULL

       OR i.workspace_id
          IS DISTINCT FROM r.workspace_id

       OR i.module_key
          IS DISTINCT FROM r.module_key

       OR i.record_type
          IS DISTINCT FROM r.record_type

       OR i.identity_status
          IS DISTINCT FROM 'occupied'
  `);

  assert.equal(
    integrity.rows[0].discrepancies,
    0
  );

  pass("CORE identity registry integrity verified");

}

// ============================================================
// 11: EXECUTE REGRESSION
// ============================================================

try {

  await control.connect();

  await blocker.connect();

  await verifyConnection(control);

  await verifyConnection(blocker);

  databaseVerified = true;

  pass("Both PostgreSQL connections verified against isolated database");

  const original =
    await verifyBaseline();

  const originalAudits =
    await allAudits();

  await createSession("owner", owner);

  await createSession("admin", admin);

  // Confirm authenticated access to the synthetic target
  // before submitting any mutation.

  await readKnowledge(knowledgeId);

  await testArchiveFirst();

  const newKnowledgeId =
    await testKnowledgeFirst();

  await testConcurrentEdit();

  await verifyFinal(
    original,
    originalAudits,
    newKnowledgeId
  );

  assert.equal(passed, 25);

  console.log(
    "\n===== ARCHIVE CONCURRENCY RESULTS ====="
  );

  console.log(`TOTAL PASSED: ${passed}`);

  console.log("TOTAL FAILED: 0");

  console.log(
    "New synthetic Knowledge ID:",
    newKnowledgeId
  );

  console.log("Run ID:", runId);

} catch (error) {

  console.error(
    "ARCHIVE CONCURRENCY REGRESSION FAILED"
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

      const sessions = await q(`
        SELECT count(*)::int AS count

        FROM public.user_sessions
      `);

      assert.equal(
        sessions.rows[0].count,
        10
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