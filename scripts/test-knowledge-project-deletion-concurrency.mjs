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
// Knowledge / Project Permanent Deletion Concurrency Regression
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
  application_name: "opossum-qa-deletion-control",
});

const blocker = new pg.Client({
  ...config,
  application_name: "opossum-qa-deletion-blocker",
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

const beta =
  "a0500000-0000-4000-8000-000100000002";

const owner =
  "a0500000-0000-4000-8000-000200000001";

const admin =
  "a0500000-0000-4000-8000-000200000002";

const projectA4 =
  "a0500000-0000-4000-8000-000300000004";

const projectB1 =
  "a0500000-0000-4000-8000-000300000005";

const knowledgeA1 =
  "a0500000-0000-4000-8000-000400000001";

function pass(label) {

  passed++;

  console.log(
    `PASS ${String(passed).padStart(2, "0")}: ${label}`
  );

}

// ============================================================
// 01: DATABASE SAFETY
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
// 02: HTTP HELPERS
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

function deletionPayload(
  projectId,
  reference,
  workspaceId = alpha
) {

  return {
    workspaceId,
    projectId,
    confirmationReference: reference,
  };

}

function creationPayload(
  projectId,
  label
) {

  return {
    workspaceId: alpha,

    title:
      `QA deletion concurrency ${label} ${runId}`,

    category: "Other",

    description:
      "Synthetic permanent deletion concurrency record.",

    tags: ["qa", "concurrency"],

    projectIds: [projectId],
  };

}

// ============================================================
// 03: DATABASE VERIFICATION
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

async function allAudits() {

  const result = await q(`
    SELECT
      id,
      to_jsonb(a)::text AS snapshot

    FROM public.opossum_audit_log a

    ORDER BY id
  `);

  return result.rows;

}

function auditDelta(before, after) {

  const originalIds = new Set(
    before.map(row => row.id)
  );

  for (const original of before) {

    assert.deepEqual(
      after.find(row => row.id === original.id),
      original,
      "Historical audit record changed."
    );

  }

  return after
    .filter(row => !originalIds.has(row.id))
    .map(row => JSON.parse(row.snapshot));

}

async function projectSnapshot(id) {

  const result = await q(`
    SELECT

      to_jsonb(r) AS core_record,

      to_jsonb(p) AS project,

      COALESCE(
        (
          SELECT jsonb_agg(
            to_jsonb(pm) ORDER BY pm.id
          )

          FROM public.project_members pm

          WHERE pm.workspace_id = p.workspace_id

            AND pm.project_record_id = p.record_id
        ),
        '[]'::jsonb
      ) AS members

    FROM public.projects p

    JOIN public.opossum_records r

      ON r.id = p.record_id

      AND r.workspace_id = p.workspace_id

    WHERE p.workspace_id = $1

      AND p.record_id = $2
  `, [
    alpha,
    id,
  ]);

  assert.equal(result.rowCount, 1);

  return result.rows[0];

}

async function assertExactAuditSnapshot(
  actual,
  expected,
  path = "previous_data"
) {

  const timestampFields = new Set([
    "created_at",
    "updated_at",
    "archived_at",
    "deleted_at",
    "joined_at",
  ]);

  if (
    actual === null ||
    expected === null
  ) {

    assert.equal(actual, expected, path);

    return;

  }

  if (Array.isArray(expected)) {

    assert.ok(
      Array.isArray(actual),
      path
    );

    assert.equal(
      actual.length,
      expected.length,
      path
    );

    for (
      let index = 0;
      index < expected.length;
      index++
    ) {

      await assertExactAuditSnapshot(
        actual[index],
        expected[index],
        `${path}[${index}]`
      );

    }

    return;

  }

  if (typeof expected === "object") {

    assert.equal(
      typeof actual,
      "object",
      path
    );

    assert.ok(
      !Array.isArray(actual),
      path
    );

    assert.deepEqual(
      Object.keys(actual).sort(),
      Object.keys(expected).sort(),
      path
    );

    for (const key of Object.keys(expected)) {

      const fieldPath =
        `${path}.${key}`;

      if (
        timestampFields.has(key) &&
        expected[key] !== null
      ) {

        assert.equal(
          typeof expected[key],
          "string",
          fieldPath
        );

        assert.equal(
          typeof actual[key],
          "string",
          fieldPath
        );

        const comparison = await q(`
          SELECT

            $1::timestamptz =
              $2::timestamptz

            AS exact_match
        `, [
          actual[key],
          expected[key],
        ]);

        assert.equal(
          comparison.rows[0].exact_match,
          true,
          fieldPath
        );

      } else {

        await assertExactAuditSnapshot(
          actual[key],
          expected[key],
          fieldPath
        );

      }

    }

    return;

  }

  assert.equal(
    actual,
    expected,
    path
  );

}

async function projectAbsence(id) {

  const result = await q(`
    SELECT

      (
        SELECT count(*)::int

        FROM public.opossum_records

        WHERE id = $1
      ) AS core_records,

      (
        SELECT count(*)::int

        FROM public.opossum_core_identity_registry

        WHERE record_id = $1
      ) AS identities,

      (
        SELECT count(*)::int

        FROM public.projects

        WHERE record_id = $1
      ) AS projects,

      (
        SELECT count(*)::int

        FROM public.project_members

        WHERE project_record_id = $1
      ) AS members,

      (
        SELECT count(*)::int

        FROM public.opossum_relationships

        WHERE source_record_id = $1

           OR target_record_id = $1
      ) AS relationships,

      (
        SELECT count(*)::int

        FROM public.project_purge_authorizations

        WHERE project_record_id = $1
      ) AS purge_authorizations
  `, [
    id,
  ]);

  assert.deepEqual(result.rows[0], {
    core_records: 0,
    identities: 0,
    projects: 0,
    members: 0,
    relationships: 0,
    purge_authorizations: 0,
  });

}

async function verifyBaseline() {

  const state = await fingerprints();

  assert.equal(
    state.opossum_records.count,
    14
  );

  assert.equal(
    state.opossum_core_identity_registry.count,
    14
  );

  assert.equal(
    state.projects.count,
    5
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

  assert.equal(
    state.project_purge_authorizations.count,
    0
  );

  const sessions = await q(`
    SELECT count(*)::int AS count

    FROM public.user_sessions
  `);

  assert.equal(
    sessions.rows[0].count,
    10
  );

  const archived =
    await projectSnapshot(projectA4);

  assert.equal(
    archived.core_record.lifecycle_status,
    "archived"
  );

  assert.equal(
    archived.project.reference_number,
    "QA-PRJ-A4"
  );

  pass("Expected isolated regression baseline verified");

  return state;

}

// ============================================================
// 04: DISPOSABLE PROJECT CREATION
// ============================================================

async function createDisposableProject(label) {

  const name =
    `QA Disposable Deletion ${label} ${runId}`;

  const result = await request(
    "POST",
    "/api/projects",
    "owner",
    {
      workspaceId: alpha,
      name,
      description:
        "Disposable synthetic deletion regression fixture.",
      status: "planning",
      priority: "normal",
      projectValue: "1234.56",
    }
  );

  assertStatus(
    result,
    201,
    "Disposable Project creation"
  );

  const project = result.data.project;

  assert.ok(project.id);

  assert.ok(project.reference_number);

  const snapshot =
    await projectSnapshot(project.id);

  assert.equal(
    snapshot.project.name,
    name
  );

  assert.equal(
    snapshot.core_record.lifecycle_status,
    "active"
  );

  assert.equal(
    snapshot.members.length,
    1
  );

  assert.equal(
    snapshot.members[0].user_id,
    owner
  );

  const dependencies = await q(`
    SELECT count(*)::int AS count

    FROM public.opossum_relationships

    WHERE source_record_id = $1

       OR target_record_id = $1
  `, [
    project.id,
  ]);

  assert.equal(
    dependencies.rows[0].count,
    0
  );

  console.log(
    "Disposable Project:",
    project.id,
    project.reference_number
  );

  return project;

}

async function archiveDisposable(project) {

  const result = await request(
    "PATCH",
    "/api/projects/lifecycle",
    "owner",
    {
      workspaceId: alpha,
      projectId: project.id,
      action: "archive",
    }
  );

  assertStatus(
    result,
    200,
    "Disposable Project archive"
  );

  const snapshot =
    await projectSnapshot(project.id);

  assert.equal(
    snapshot.core_record.lifecycle_status,
    "archived"
  );

}

// ============================================================
// 05: DETERMINISTIC LOCK MONITORING
// ============================================================

async function lockArchivedProject(id) {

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
    id,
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

// ============================================================
// 06: DELETION GUARD REGRESSION
// ============================================================

async function testDeletionGuards(project) {

  const baseline =
    await fingerprints();

  const active = await request(
    "DELETE",
    "/api/projects/lifecycle",
    "owner",
    deletionPayload(
      project.id,
      project.reference_number
    )
  );

  assertStatus(
    active,
    409,
    "Active Project deletion"
  );

  assert.equal(
    active.data.code,
    "not_archived"
  );

  pass("Active Project cannot be permanently deleted");

  assert.deepEqual(
    await fingerprints(),
    baseline
  );

  await archiveDisposable(project);

  pass("Disposable Project archived through lifecycle API");

  const archivedBaseline =
    await fingerprints();

  const denied = await request(
    "DELETE",
    "/api/projects/lifecycle",
    "admin",
    deletionPayload(
      project.id,
      project.reference_number
    )
  );

  assertStatus(
    denied,
    403,
    "Administrator deletion"
  );

  pass("Administrator permanent deletion denied");

  const mismatch = await request(
    "DELETE",
    "/api/projects/lifecycle",
    "owner",
    deletionPayload(
      project.id,
      project.reference_number + "-INVALID"
    )
  );

  assertStatus(
    mismatch,
    400,
    "Reference mismatch"
  );

  assert.equal(
    mismatch.data.code,
    "confirmation_mismatch"
  );

  pass("Incorrect reference confirmation rejected");

  const crossRecord = await request(
    "DELETE",
    "/api/projects/lifecycle",
    "owner",
    deletionPayload(
      projectB1,
      "QA-PRJ-B1",
      alpha
    )
  );

  assertStatus(
    crossRecord,
    404,
    "Cross-workspace record"
  );

  const crossWorkspace = await request(
    "DELETE",
    "/api/projects/lifecycle",
    "owner",
    deletionPayload(
      projectB1,
      "QA-PRJ-B1",
      beta
    )
  );

  assertStatus(
    crossWorkspace,
    403,
    "Cross-workspace authorization"
  );

  pass("Cross-workspace deletion protected");

  assert.deepEqual(
    await fingerprints(),
    archivedBaseline
  );

  pass("Rejected deletion requests leave all business tables unchanged");

}

// ============================================================
// 07: LINKED ARCHIVED PROJECT PROTECTION
// ============================================================

async function testLinkedDeletion() {

  const baseline =
    await fingerprints();

  const result = await request(
    "DELETE",
    "/api/projects/lifecycle",
    "owner",
    deletionPayload(
      projectA4,
      "QA-PRJ-A4"
    )
  );

  assertStatus(
    result,
    409,
    "Linked archived Project deletion"
  );

  assert.equal(
    result.data.code,
    "dependencies_exist"
  );

  assert.ok(
    result.data.blockers.includes(
      "relationships"
    )
  );

  pass("Archived Project protected by existing relationships");

  assert.deepEqual(
    await fingerprints(),
    baseline
  );

  pass("Blocked linked deletion leaves exact database fingerprints unchanged");

}

// ============================================================
// 08: DELETION / CREATION CONCURRENCY
// ============================================================

async function testDeletionRace(
  project,
  deletionFirst
) {

  const label =
    deletionFirst
      ? "deletion-first"
      : "creation-first";

  const baseline =
    await fingerprints();

  const originalAudits =
    await allAudits();

  const previous =
    await projectSnapshot(project.id);

  assert.equal(
    previous.core_record.lifecycle_status,
    "archived"
  );

  const pid =
    await lockArchivedProject(project.id);

  let deletion;

  let creation;

  function launchDeletion() {

    return launch(
      "DELETE",
      "/api/projects/lifecycle",
      "owner",
      deletionPayload(
        project.id,
        project.reference_number
      )
    );

  }

  function launchCreation() {

    return launch(
      "POST",
      "/api/knowledge",
      "admin",
      creationPayload(
        project.id,
        label
      )
    );

  }

  if (deletionFirst) {

    deletion = launchDeletion();

    await waitForLock(
      pid,
      ["permanently_delete_archived_project"]
    );

    pass("Deletion-first purge transaction confirmed blocked");

    creation = launchCreation();

    await waitForLock(
      pid,
      ["opossum_records", "FOR SHARE"]
    );

    pass("Competing Knowledge creation confirmed blocked");

  } else {

    creation = launchCreation();

    await waitForLock(
      pid,
      ["opossum_records", "FOR SHARE"]
    );

    pass("Creation-first Knowledge transaction confirmed blocked");

    deletion = launchDeletion();

    await waitForLock(
      pid,
      ["permanently_delete_archived_project"]
    );

    pass("Competing permanent deletion confirmed blocked");

  }

  await releaseBlocker();

  const deleted =
    await resultOf(deletion);

  const rejected =
    await resultOf(creation);

  assertStatus(
    deleted,
    200,
    `${label} permanent deletion`
  );

  assertStatus(
    rejected,
    409,
    `${label} invalid Knowledge creation`
  );

  assert.equal(
    rejected.data.error,

    "One or more selected Projects are unavailable. Refresh the Project list and try again."
  );

  assert.equal(
    deleted.data.projectId,
    project.id
  );

  assert.equal(
    deleted.data.referenceNumber,
    project.reference_number
  );

  pass(`${label}: eligible deletion commits and invalid creation is rejected`);

  await projectAbsence(project.id);

  pass(`${label}: Project, memberships, CORE identity and temporary purge gate removed`);

  const finalState =
    await fingerprints();

  assertOnlyTablesChanged(
    baseline,
    finalState,
    [
      "opossum_records",
      "opossum_core_identity_registry",
      "projects",
      "project_members",
      "opossum_audit_log",
    ]
  );

  assert.equal(
    finalState.opossum_records.count,
    baseline.opossum_records.count - 1
  );

  assert.equal(
    finalState.opossum_core_identity_registry.count,
    baseline.opossum_core_identity_registry.count - 1
  );

  assert.equal(
    finalState.projects.count,
    baseline.projects.count - 1
  );

  assert.equal(
    finalState.project_members.count,
    baseline.project_members.count -
      previous.members.length
  );

  pass(`${label}: failed Knowledge creation produces no partial business records`);

  const added = auditDelta(
    originalAudits,
    await allAudits()
  );

  assert.equal(
    added.length,
    1
  );

  const audit = added[0];

  assert.equal(
    audit.action,
    "record.permanently_deleted"
  );

  assert.equal(
    audit.module_key,
    "projects"
  );

  assert.equal(
    audit.actor_user_id,
    owner
  );

  assert.equal(
    audit.workspace_id,
    alpha
  );

  assert.equal(
    audit.record_id,
    project.id
  );

  assert.equal(
    audit.new_data,
    null
  );

  await assertExactAuditSnapshot(
    audit.previous_data,

    {
      ...previous.core_record,

      project: previous.project,

      project_members: previous.members,
    }
  );

  pass(`${label}: exact deletion audit snapshot and historical audit retention verified`);

}

// ============================================================
// 09: LINKED DELETION / EDIT CONCURRENCY
// ============================================================

async function testLinkedEditRace(
  deletionFirst
) {

  const label =
    deletionFirst
      ? "linked-deletion-first"
      : "linked-edit-first";

  const snapshot =
    await readKnowledge(knowledgeA1);

  assert.deepEqual(
    snapshot.projectIds,
    []
  );

  const baseline =
    await fingerprints();

  const body = {
    workspaceId: alpha,

    knowledgeId: knowledgeA1,

    expectedEditToken:
      snapshot.editToken,

    title: snapshot.title,

    category: snapshot.category,

    description:
      `QA ${label} ${runId}`,

    tags: snapshot.tags,

    projectIds: [],
  };

  const pid =
    await lockArchivedProject(projectA4);

  let deletion;

  let editing;

  function launchDeletion() {

    return launch(
      "DELETE",
      "/api/projects/lifecycle",
      "owner",
      deletionPayload(
        projectA4,
        "QA-PRJ-A4"
      )
    );

  }

  function launchEdit() {

    return launch(
      "PATCH",
      "/api/knowledge",
      "admin",
      body
    );

  }

  if (deletionFirst) {

    deletion = launchDeletion();

    await waitForLock(
      pid,
      ["permanently_delete_archived_project"]
    );

    editing = launchEdit();

    await waitForLock(
      pid,
      ["opossum_records", "FOR SHARE"]
    );

  } else {

    editing = launchEdit();

    await waitForLock(
      pid,
      ["opossum_records", "FOR SHARE"]
    );

    deletion = launchDeletion();

    await waitForLock(
      pid,
      ["permanently_delete_archived_project"]
    );

  }

  pass(`${label}: both competing transactions confirmed blocked`);

  await releaseBlocker();

  const rejected =
    await resultOf(deletion);

  const edited =
    await resultOf(editing);

  assertStatus(
    rejected,
    409,
    "Linked Project deletion"
  );

  assert.equal(
    rejected.data.code,
    "dependencies_exist"
  );

  assert.ok(
    rejected.data.blockers.includes(
      "relationships"
    )
  );

  assertStatus(
    edited,
    200,
    "Knowledge edit"
  );

  pass(`${label}: protected deletion rejected and valid edit commits`);

  const current =
    await readKnowledge(knowledgeA1);

  assert.equal(
    current.description,
    body.description
  );

  assert.notEqual(
    current.editToken,
    snapshot.editToken
  );

  assert.deepEqual(
    current.projectIds,
    []
  );

  const after =
    await fingerprints();

  assertOnlyTablesChanged(
    baseline,
    after,
    ["knowledge_records"]
  );

  assert.equal(
    after.knowledge_records.count,
    baseline.knowledge_records.count
  );

  pass(`${label}: archived relationships and audit history remain unchanged`);

}

// ============================================================
// 10: FINAL INTEGRITY
// ============================================================

async function verifyFinal(
  original,
  originalAudits,
  disposableProjects
) {

  for (const project of disposableProjects) {

    await projectAbsence(project.id);

  }

  pass("All disposable Projects removed without residual dependencies");

  const finalState =
    await fingerprints();

  assert.equal(
    finalState.opossum_records.count,
    14
  );

  assert.equal(
    finalState.opossum_core_identity_registry.count,
    14
  );

  assert.equal(
    finalState.projects.count,
    5
  );

  assert.equal(
    finalState.knowledge_records.count,
    9
  );

  assert.equal(
    finalState.opossum_relationships.count,
    10
  );

  assert.equal(
    finalState.opossum_audit_log.count,
    36
  );

  assert.equal(
    finalState.project_purge_authorizations.count,
    0
  );

  pass("Expected final counts and empty purge authorization table verified");

  assertOnlyTablesChanged(
    original,
    finalState,
    [
      "knowledge_records",
      "opossum_audit_log",
      "workspace_reference_sequences",
    ]
  );

  pass("Original CORE records, Projects, members, relationships and unrelated tables preserved");

  const added = auditDelta(
    originalAudits,
    await allAudits()
  );

  assert.equal(
    added.length,
    4
  );

  assert.equal(
    added.filter(
      row => row.action === "record.archived"
    ).length,
    2
  );

  assert.equal(
    added.filter(
      row =>
        row.action === "record.permanently_deleted"
    ).length,
    2
  );

  const disposableIds = new Set(
    disposableProjects.map(project => project.id)
  );

  assert.ok(
    added.every(
      row =>
        disposableIds.has(row.record_id) &&
        row.actor_user_id === owner &&
        row.workspace_id === alpha
    )
  );

  pass("Exactly two archive and two permanent deletion audit events retained");

  const registryIntegrity = await q(`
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
    registryIntegrity.rows[0].discrepancies,
    0
  );

  pass("CORE identity registry integrity verified");

  const relationshipIntegrity = await q(`
    SELECT count(*)::int AS orphans

    FROM public.opossum_relationships rel

    LEFT JOIN public.opossum_records source

      ON source.id = rel.source_record_id

      AND source.workspace_id = rel.workspace_id

    LEFT JOIN public.opossum_records target

      ON target.id = rel.target_record_id

      AND target.workspace_id = rel.workspace_id

    WHERE source.id IS NULL

       OR target.id IS NULL
  `);

  assert.equal(
    relationshipIntegrity.rows[0].orphans,
    0
  );

  pass("No orphaned CORE relationships exist");

}

// ============================================================
// 11: EXECUTION
// ============================================================

try {

  await control.connect();

  await blocker.connect();

  await verifyConnection(control);

  await verifyConnection(blocker);

  databaseVerified = true;

  pass("Both connections verified against dedicated test database");

  const original =
    await verifyBaseline();

  const originalAudits =
    await allAudits();

  await createSession("owner", owner);

  await createSession("admin", admin);

  await readKnowledge(knowledgeA1);

  pass("Authenticated synthetic Knowledge target verified");

  const first =
    await createDisposableProject(
      "deletion-first"
    );

  const second =
    await createDisposableProject(
      "creation-first"
    );

  assert.notEqual(
    first.id,
    second.id
  );

  pass("Two independent disposable Projects created through API");

  await testDeletionGuards(first);

  await archiveDisposable(second);

  pass("Second disposable Project archived");

  await testLinkedDeletion();

  await testDeletionRace(
    first,
    true
  );

  await testDeletionRace(
    second,
    false
  );

  await testLinkedEditRace(true);

  await testLinkedEditRace(false);

  await verifyFinal(
    original,
    originalAudits,
    [first, second]
  );

  console.log(
    "\n===== PERMANENT DELETION CONCURRENCY RESULTS ====="
  );

  console.log(`TOTAL PASSED: ${passed}`);

  console.log("TOTAL FAILED: 0");

  console.log("Run ID:", runId);

} catch (error) {

  console.error(
    "PERMANENT DELETION CONCURRENCY REGRESSION FAILED"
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