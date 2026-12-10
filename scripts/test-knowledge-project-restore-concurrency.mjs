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
// Knowledge / Project Restoration Concurrency Regression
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
  application_name: "opossum-qa-restore-control",
});

const blocker = new pg.Client({
  ...config,
  application_name: "opossum-qa-restore-blocker",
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

const projectA4 =
  "a0500000-0000-4000-8000-000300000004";

const knowledgeA1 =
  "a0500000-0000-4000-8000-000400000001";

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

function lifecyclePayload(action) {

  return {
    workspaceId: alpha,
    projectId: projectA4,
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

function updatePayload(snapshot, label) {

  return {
    workspaceId: alpha,

    knowledgeId: snapshot.id,

    expectedEditToken:
      snapshot.editToken,

    title: snapshot.title,

    category: snapshot.category,

    description:
      `QA restoration ${label} ${runId}`,

    tags: snapshot.tags,

    projectIds: [],
  };

}

function creationPayload(label) {

  return {
    workspaceId: alpha,

    title:
      `QA restoration creation ${label} ${runId}`,

    category: "Other",

    description:
      "Synthetic restoration concurrency record.",

    tags: ["qa", "concurrency"],

    projectIds: [projectA4],
  };

}

// ============================================================
// 04: DATABASE VERIFICATION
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

function assertOnlyTablesChanged(
  before,
  after,
  allowed
) {

  assert.deepEqual(
    Object.keys(after).sort(),
    Object.keys(before).sort()
  );

  for (const table of Object.keys(before)) {

    if (!allowed.includes(table)) {

      assert.deepEqual(
        after[table],
        before[table],
        `Unexpected modification: ${table}`
      );

    }

  }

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
    projectA4,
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
    projectA4,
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

  for (const row of before) {

    assert.deepEqual(
      after.find(item => item.id === row.id),
      row,
      "Historical audit entry changed."
    );

  }

  return after.filter(
    row => !originalIds.has(row.id)
  );

}

// ============================================================
// 05: DETERMINISTIC LOCK MONITORING
// ============================================================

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
          blockers: match.blocking_pids,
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

async function lockArchivedProject() {

  await b("BEGIN");

  blockerTransaction = true;

  const result = await b(`
    SELECT id

    FROM public.opossum_records

    WHERE workspace_id = $1

      AND id = $2

      AND module_key = 'projects'

      AND record_type = 'project'

      AND lifecycle_status = 'archived'

    FOR UPDATE
  `, [
    alpha,
    projectA4,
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
// 06: VERIFY ORIGINAL BASELINE
// ============================================================

async function verifyBaseline() {

  const state = await fingerprints();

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

  assert.equal(
    (await projectState()).lifecycle_status,
    "archived"
  );

  const links =
    await relationshipRows();

  assert.equal(
    links.length,
    1
  );

  assert.equal(
    links[0].source_record_id,
    knowledgeA1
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
// 07: RESTORATION WINS BEFORE KNOWLEDGE EDIT
// ============================================================

async function testRestorationFirstEdit() {

  const snapshot =
    await readKnowledge(knowledgeA1);

  assert.deepEqual(
    snapshot.projectIds,
    []
  );

  const baseline =
    await fingerprints();

  const links =
    await relationshipRows();

  const audits =
    await allAudits();

  const pid =
    await lockArchivedProject();

  const restore = launch(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    lifecyclePayload("restore")
  );

  await waitForLock(
    pid,
    ["opossum_records", "UPDATE"]
  );

  pass("Project restoration queued first");

  const editing = launch(
    "PATCH",
    "/api/knowledge",
    "admin",
    updatePayload(snapshot, "restore-first-edit")
  );

  await waitForLock(
    pid,
    ["opossum_records", "FOR SHARE"]
  );

  pass("Competing Knowledge edit confirmed blocked");

  await releaseBlocker();

  const restored =
    await resultOf(restore);

  const rejected =
    await resultOf(editing);

  assertStatus(
    restored,
    200,
    "Project restoration"
  );

  assertStatus(
    rejected,
    409,
    "Stale Knowledge edit"
  );

  assert.equal(
    rejected.data.code,
    "knowledge_edit_conflict"
  );

  pass("Restoration invalidates pre-restoration edit token");

  const current =
    await readKnowledge(knowledgeA1);

  assert.deepEqual(
    current.projectIds,
    [projectA4]
  );

  assert.equal(
    current.description,
    snapshot.description
  );

  assert.deepEqual(
    await relationshipRows(),
    links
  );

  pass("Stale empty selection cannot remove restored relationship");

  assertOnlyTablesChanged(
    baseline,
    await fingerprints(),
    [
      "opossum_records",
      "opossum_audit_log",
    ]
  );

  const added =
    auditDelta(audits, await allAudits());

  assert.equal(added.length, 1);

  assert.equal(
    added[0].action,
    "record.restored"
  );

  assert.equal(
    added[0].record_id,
    projectA4
  );

  pass("Rejected stale edit leaves no business changes or false audits");

  await changeLifecycle("archive");

  assert.equal(
    (await projectState()).lifecycle_status,
    "archived"
  );

  assert.deepEqual(
    await relationshipRows(),
    links
  );

  pass("Original archived state and relationship preserved");

}

// ============================================================
// 08: KNOWLEDGE EDIT WINS BEFORE RESTORATION
// ============================================================

async function testEditFirstRestoration() {

  const snapshot =
    await readKnowledge(knowledgeA1);

  const links =
    await relationshipRows();

  const baseline =
    await fingerprints();

  const audits =
    await allAudits();

  const body =
    updatePayload(snapshot, "edit-first");

  const pid =
    await lockArchivedProject();

  const editing = launch(
    "PATCH",
    "/api/knowledge",
    "admin",
    body
  );

  await waitForLock(
    pid,
    ["opossum_records", "FOR SHARE"]
  );

  pass("Knowledge edit queued before Project restoration");

  const restore = launch(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    lifecyclePayload("restore")
  );

  await waitForLock(
    pid,
    ["opossum_records", "UPDATE"]
  );

  pass("Competing Project restoration confirmed blocked");

  await releaseBlocker();

  const edited =
    await resultOf(editing);

  const restored =
    await resultOf(restore);

  assertStatus(
    edited,
    200,
    "Knowledge-first edit"
  );

  assertStatus(
    restored,
    200,
    "Subsequent restoration"
  );

  pass("Knowledge edit and subsequent restoration both commit");

  const current =
    await readKnowledge(knowledgeA1);

  assert.equal(
    current.description,
    body.description
  );

  assert.deepEqual(
    current.projectIds,
    [projectA4]
  );

  assert.deepEqual(
    await relationshipRows(),
    links
  );

  pass("Committed Knowledge edit preserves archived relationship");

  const added =
    auditDelta(audits, await allAudits());

  assert.equal(added.length, 1);

  assert.equal(
    added[0].action,
    "record.restored"
  );

  assertOnlyTablesChanged(
    baseline,
    await fingerprints(),
    [
      "opossum_records",
      "knowledge_records",
      "opossum_audit_log",
    ]
  );

  pass("No false relationship removal or creation audits");

  await changeLifecycle("archive");

  assert.equal(
    (await projectState()).lifecycle_status,
    "archived"
  );

  assert.deepEqual(
    (await readKnowledge(knowledgeA1)).projectIds,
    []
  );

  pass("Project returned to archived state after committed edit");

}

// ============================================================
// 09: RESTORATION WINS BEFORE KNOWLEDGE CREATION
// ============================================================

async function testRestorationFirstCreation() {

  const baseline =
    await fingerprints();

  const originalLinks =
    await relationshipRows();

  const originalAudits =
    await allAudits();

  const pid =
    await lockArchivedProject();

  const restore = launch(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    lifecyclePayload("restore")
  );

  await waitForLock(
    pid,
    ["opossum_records", "UPDATE"]
  );

  const creation = launch(
    "POST",
    "/api/knowledge",
    "admin",
    creationPayload("restore-first")
  );

  await waitForLock(
    pid,
    ["opossum_records", "FOR SHARE"]
  );

  pass("Restoration and Knowledge creation confirmed competing");

  await releaseBlocker();

  const restored =
    await resultOf(restore);

  const created =
    await resultOf(creation);

  assertStatus(
    restored,
    200,
    "Restoration before creation"
  );

  assertStatus(
    created,
    201,
    "Creation after restoration"
  );

  pass("Knowledge creation succeeds after competing restoration commits");

  const id =
    created.data.knowledge.id;

  const record =
    await readKnowledge(id);

  assert.deepEqual(
    record.projectIds,
    [projectA4]
  );

  const links =
    await relationshipRows();

  assert.equal(
    links.length,
    originalLinks.length + 1
  );

  for (const old of originalLinks) {

    assert.deepEqual(
      links.find(row => row.id === old.id),
      old
    );

  }

  const newLink = links.find(
    row => row.source_record_id === id
  );

  assert.ok(newLink);

  pass("New relationship created without disturbing historical relationship");

  const added = auditDelta(
    originalAudits,
    await allAudits()
  );

  assert.equal(
    added.length,
    2
  );

  const creationAudit = added.find(
    row =>
      row.action ===
        "knowledge.relationship.created"
  );

  assert.ok(creationAudit);

  assert.equal(
    creationAudit.actor_user_id,
    admin
  );

  assert.equal(
    creationAudit.record_id,
    id
  );

  assert.equal(
    creationAudit.new_data.id,
    newLink.id
  );

  const restoreAudit = added.find(
    row =>
      row.action === "record.restored"
  );

  assert.ok(restoreAudit);

  assert.equal(
    restoreAudit.actor_user_id,
    owner
  );

  assert.equal(
    restoreAudit.record_id,
    projectA4
  );

  assertOnlyTablesChanged(
    baseline,
    await fingerprints(),
    [
      "opossum_records",
      "opossum_core_identity_registry",
      "knowledge_records",
      "opossum_relationships",
      "opossum_audit_log",
    ]
  );

  pass("Restoration and relationship creation audits verified");

  await changeLifecycle("archive");

  assert.deepEqual(
    (await readKnowledge(id)).projectIds,
    []
  );

  assert.deepEqual(
    await relationshipRows(),
    links
  );

  pass("Subsequent archive preserves both relationship identities");

  return id;

}

// ============================================================
// 10: CREATION WINS BEFORE RESTORATION
// ============================================================

async function testCreationFirstRestoration() {

  const baseline =
    await fingerprints();

  const links =
    await relationshipRows();

  const audits =
    await allAudits();

  const pid =
    await lockArchivedProject();

  const creation = launch(
    "POST",
    "/api/knowledge",
    "admin",
    creationPayload("creation-first")
  );

  await waitForLock(
    pid,
    ["opossum_records", "FOR SHARE"]
  );

  const restore = launch(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    lifecyclePayload("restore")
  );

  await waitForLock(
    pid,
    ["opossum_records", "UPDATE"]
  );

  pass("Creation queued before competing restoration");

  await releaseBlocker();

  const rejected =
    await resultOf(creation);

  const restored =
    await resultOf(restore);

  assertStatus(
    rejected,
    409,
    "Creation while target remains archived"
  );

  assertStatus(
    restored,
    200,
    "Subsequent restoration"
  );

  pass("Creation rejected while Project archived; restoration succeeds");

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

  assert.deepEqual(
    await relationshipRows(),
    links
  );

  const added =
    auditDelta(audits, await allAudits());

  assert.equal(
    added.length,
    1
  );

  assert.equal(
    added[0].action,
    "record.restored"
  );

  pass("Rejected creation rolls back CORE, Knowledge, links and audits");

  await changeLifecycle("archive");

  assert.equal(
    (await projectState()).lifecycle_status,
    "archived"
  );

  pass("Project returned to original archived lifecycle state");

}

// ============================================================
// 11: FINAL INTEGRITY
// ============================================================

async function verifyFinal(
  original,
  originalLinks,
  originalAudits,
  newKnowledgeId
) {

  const state =
    await fingerprints();

  assert.equal(
    state.opossum_records.count,
    14
  );

  assert.equal(
    state.opossum_core_identity_registry.count,
    14
  );

  assert.equal(
    state.knowledge_records.count,
    9
  );

  assert.equal(
    state.opossum_relationships.count,
    10
  );

  assert.equal(
    state.opossum_audit_log.count,
    32
  );

  pass("Expected final record and audit counts verified");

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

  pass("Unrelated public business tables unchanged");

  const finalLinks =
    await relationshipRows();

  assert.equal(
    finalLinks.length,
    2
  );

  for (const old of originalLinks) {

    assert.deepEqual(
      finalLinks.find(row => row.id === old.id),
      old
    );

  }

  pass("Original archived relationship retains exact identity and timestamps");

  const added =
    auditDelta(
      originalAudits,
      await allAudits()
    );

  assert.equal(
    added.length,
    9
  );

  assert.equal(
    added.filter(
      row => row.action === "record.restored"
    ).length,
    4
  );

  assert.equal(
    added.filter(
      row => row.action === "record.archived"
    ).length,
    4
  );

  assert.equal(
    added.filter(
      row =>
        row.action ===
          "knowledge.relationship.created"
    ).length,
    1
  );

  pass("Exactly eight lifecycle events and one relationship audit committed");

  assert.deepEqual(
    (await readKnowledge(knowledgeA1)).projectIds,
    []
  );

  assert.deepEqual(
    (await readKnowledge(newKnowledgeId)).projectIds,
    []
  );

  assert.equal(
    (await projectState()).lifecycle_status,
    "archived"
  );

  pass("Both relationships preserved but hidden while Project archived");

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
// 12: EXECUTE REGRESSION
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

  const originalLinks =
    await relationshipRows();

  const originalAudits =
    await allAudits();

  await createSession("owner", owner);

  await createSession("admin", admin);

  await readKnowledge(knowledgeA1);

  await testRestorationFirstEdit();

  await testEditFirstRestoration();

  const newKnowledgeId =
    await testRestorationFirstCreation();

  await testCreationFirstRestoration();

  await verifyFinal(
    original,
    originalLinks,
    originalAudits,
    newKnowledgeId
  );

  assert.equal(passed, 29);

  console.log(
    "\n===== RESTORATION CONCURRENCY RESULTS ====="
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
    "RESTORATION CONCURRENCY REGRESSION FAILED"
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