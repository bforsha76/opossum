import assert from "node:assert/strict";
import {
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";
import pg from "pg";

// ============================================================
// OPOSSUM CORE
// Knowledge and Project Lifecycle Integration Regression
// Migration 027 - Isolated test database only
// ============================================================

const DATABASE = "opossum_dev_knowledge_test";
const BASE_URL = "http://127.0.0.1:3001";

if (!process.env.PGPASSWORD) {
  throw new Error("Temporary PostgreSQL password required.");
}

const client = new pg.Client({
  host: "127.0.0.1",
  port: 5432,
  database: DATABASE,
  user: "opossum_dev_user",
  password: process.env.PGPASSWORD,
  application_name: "opossum-knowledge-lifecycle-tests",
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  lock_timeout: 10000,
});

const q = (sql, values = []) =>
  client.query(sql, values);

let passed = 0;
let databaseVerified = false;
let sessionId;
let token;

function fixtureId(group, number) {
  return (
    "a0500000-0000-4000-8000-" +
    String(group).padStart(4, "0") +
    String(number).padStart(8, "0")
  );
}

const alpha = fixtureId(1, 1);
const owner = fixtureId(2, 1);

const projectA2 = fixtureId(3, 2);
const projectA4 = fixtureId(3, 4);

const knowledgeA1 = fixtureId(4, 1);
const knowledgeA2 = fixtureId(4, 2);

const functionalKnowledge =
  "88ba787e-cea9-4124-8ed1-72f6e38f055a";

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

  console.log("PASS: Dedicated test database verified.");

}

// ============================================================
// 02: TEMPORARY AUTHENTICATED SESSION
// ============================================================

async function createSession() {

  token = randomBytes(32).toString("base64url");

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
    owner,
    hash,
  ]);

  sessionId = id;

}

// ============================================================
// 03: HTTP REQUEST HELPERS
// ============================================================

async function request(method, endpoint, body) {

  const response = await fetch(
    `${BASE_URL}${endpoint}`,
    {
      method,
      headers: {
        Accept: "application/json",
        Origin: BASE_URL,
        Cookie: `opossum_session=${token}`,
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

async function readKnowledge(id) {

  const result = await request(
    "GET",
    `/api/knowledge?workspaceId=${alpha}`
  );

  assertStatus(result, 200, "Knowledge retrieval");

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

async function changeLifecycle(projectId, action) {

  const result = await request(
    "PATCH",
    "/api/projects/lifecycle",
    {
      workspaceId: alpha,
      projectId,
      action,
    }
  );

  assertStatus(result, 200, action);

  return result.data.project;

}

async function saveKnowledge(record) {

  return request(
    "PATCH",
    "/api/knowledge",
    {
      workspaceId: alpha,
      knowledgeId: record.id,
      expectedEditToken: record.editToken,
      title: record.title,
      category: record.category,
      description: record.description,
      tags: record.tags,
      projectIds: record.projectIds,
    }
  );

}

// ============================================================
// 04: DATABASE VERIFICATION HELPERS
// ============================================================

async function fingerprints(tables) {

  const output = {};

  for (const table of tables) {

    assert.match(
      table,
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
      FROM public.${table} t
    `);

    output[table] = result.rows[0];

  }

  return output;

}

const businessTables = [
  "opossum_records",
  "opossum_core_identity_registry",
  "knowledge_records",
  "projects",
  "project_members",
  "opossum_relationships",
  "opossum_audit_log",
];

const preservedTables = [
  "opossum_core_identity_registry",
  "knowledge_records",
  "projects",
  "project_members",
  "opossum_relationships",
];

async function projectState(id) {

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
    id,
  ]);

  assert.equal(result.rowCount, 1);

  return result.rows[0];

}

async function relationshipRows(projectId) {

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
    projectId,
  ]);

  return result.rows;

}

async function knowledgeAuditRows() {

  const result = await q(`
    SELECT to_jsonb(a)::text AS snapshot
    FROM public.opossum_audit_log a
    WHERE module_key = 'knowledge'
    ORDER BY id
  `);

  return result.rows;

}

async function projectAuditRows() {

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
    WHERE module_key = 'projects'
    ORDER BY created_at, id
  `);

  return result.rows;

}

async function expectConflict(record, label) {

  const before = await fingerprints(businessTables);

  const response = await saveKnowledge(record);

  assertStatus(response, 409, label);

  assert.equal(
    response.data.code,
    "knowledge_edit_conflict"
  );

  assert.deepEqual(
    await fingerprints(businessTables),
    before
  );

  pass(label);

}

// ============================================================
// 05: VERIFY ORIGINAL FIXTURE STATE
// ============================================================

async function verifyBaseline() {

  const baseline = await fingerprints(businessTables);

  assert.equal(
    baseline.opossum_records.count,
    11
  );

  assert.equal(
    baseline.knowledge_records.count,
    6
  );

  assert.equal(
    baseline.opossum_relationships.count,
    5
  );

  assert.equal(
    baseline.opossum_audit_log.count,
    5
  );

  assert.equal(
    (await projectState(projectA2)).lifecycle_status,
    "active"
  );

  assert.equal(
    (await projectState(projectA4)).lifecycle_status,
    "archived"
  );

  assert.equal(
    (await relationshipRows(projectA2)).length,
    2
  );

  assert.equal(
    (await relationshipRows(projectA4)).length,
    1
  );

  const record = await readKnowledge(knowledgeA1);

  assert.deepEqual(record.projectIds, []);

  const linked = await readKnowledge(knowledgeA2);

  assert.ok(linked.projectIds.includes(projectA2));

  const functional = await readKnowledge(
    functionalKnowledge
  );

  assert.ok(
    functional.projectIds.includes(projectA2)
  );

  pass("Original lifecycle fixture baseline verified");

}

// ============================================================
// 06: ARCHIVE AN ACTIVE LINKED PROJECT
// ============================================================

async function testArchiveAndRestore() {

  const originalLinks =
    await relationshipRows(projectA2);

  const originalA2 =
    await readKnowledge(knowledgeA2);

  const originalFunctional =
    await readKnowledge(functionalKnowledge);

  const originalState =
    await projectState(projectA2);

  await changeLifecycle(projectA2, "archive");

  const archivedState =
    await projectState(projectA2);

  assert.equal(
    archivedState.lifecycle_status,
    "archived"
  );

  assert.ok(archivedState.archived_at);

  assert.notEqual(
    archivedState.updated_at,
    originalState.updated_at
  );

  pass("Linked Project successfully archived through API");

  assert.deepEqual(
    await relationshipRows(projectA2),
    originalLinks
  );

  pass("Both Knowledge relationships preserved during archive");

  const archivedA2 =
    await readKnowledge(knowledgeA2);

  const archivedFunctional =
    await readKnowledge(functionalKnowledge);

  assert.ok(
    !archivedA2.projectIds.includes(projectA2)
  );

  assert.ok(
    !archivedFunctional.projectIds.includes(projectA2)
  );

  pass("Archived Project excluded from both Knowledge API results");

  assert.notEqual(
    archivedA2.editToken,
    originalA2.editToken
  );

  assert.notEqual(
    archivedFunctional.editToken,
    originalFunctional.editToken
  );

  pass("Project archive invalidates both Knowledge edit tokens");

  await expectConflict(
    originalA2,
    "Pre-archive edit token rejected without mutation"
  );

  await changeLifecycle(projectA2, "restore");

  const restoredState =
    await projectState(projectA2);

  assert.equal(
    restoredState.lifecycle_status,
    "active"
  );

  assert.equal(
    restoredState.archived_at,
    null
  );

  pass("Archived linked Project successfully restored");

  assert.deepEqual(
    await relationshipRows(projectA2),
    originalLinks
  );

  pass("Relationship identities and exact timestamps survive restoration");

  const restoredA2 =
    await readKnowledge(knowledgeA2);

  const restoredFunctional =
    await readKnowledge(functionalKnowledge);

  assert.ok(
    restoredA2.projectIds.includes(projectA2)
  );

  assert.ok(
    restoredFunctional.projectIds.includes(projectA2)
  );

  pass("Restored Project automatically returns to both Knowledge records");

  assert.notEqual(
    restoredA2.editToken,
    archivedA2.editToken
  );

  assert.notEqual(
    restoredFunctional.editToken,
    archivedFunctional.editToken
  );

  assert.notEqual(
    restoredA2.editToken,
    originalA2.editToken
  );

  pass("Restoration invalidates older edit snapshots");

  await expectConflict(
    archivedA2,
    "Pre-restoration edit cannot silently remove restored relationship"
  );

  await expectConflict(
    originalA2,
    "Original edit token remains invalid after archive and restore"
  );

}

// ============================================================
// 07: PERMANENT DELETION PROTECTION
// ============================================================

async function testPermanentDeletionProtection() {

  const before = await fingerprints(businessTables);

  const result = await request(
    "DELETE",
    "/api/projects/lifecycle",
    {
      workspaceId: alpha,
      projectId: projectA4,
      confirmationReference: "QA-PRJ-A4",
    }
  );

  assertStatus(
    result,
    409,
    "Permanent deletion of linked Project"
  );

  assert.deepEqual(
    await fingerprints(businessTables),
    before
  );

  console.log(
    "Deletion rejection:",
    result.data.error
  );

  pass("Permanent deletion of archived linked Project rejected atomically");

}

// ============================================================
// 08: RESTORE AN INITIALLY ARCHIVED PROJECT
// ============================================================

async function testInitiallyArchivedProject() {

  const originalLinks =
    await relationshipRows(projectA4);

  const archived =
    await readKnowledge(knowledgeA1);

  assert.deepEqual(archived.projectIds, []);

  await changeLifecycle(projectA4, "restore");

  const restored =
    await readKnowledge(knowledgeA1);

  assert.deepEqual(
    restored.projectIds,
    [projectA4]
  );

  pass("Initially archived relationship becomes visible after restoration");

  await expectConflict(
    archived,
    "Stale empty Project selection cannot remove restored relationship"
  );

  assert.deepEqual(
    await relationshipRows(projectA4),
    originalLinks
  );

  pass("Restored relationship remains physically unchanged");

  await changeLifecycle(projectA4, "archive");

  const archivedAgain =
    await readKnowledge(knowledgeA1);

  assert.deepEqual(
    archivedAgain.projectIds,
    []
  );

  assert.notEqual(
    archivedAgain.editToken,
    restored.editToken
  );

  assert.deepEqual(
    await relationshipRows(projectA4),
    originalLinks
  );

  pass("Initially archived Project returned to original lifecycle state");

}

// ============================================================
// 09: FINAL AUDIT VERIFICATION
// ============================================================

async function verifyFinalState(
  baseline,
  knowledgeAudits,
  originalProjectAudits
) {

  assert.deepEqual(
    await fingerprints(preservedTables),
    baseline
  );

  pass("All Knowledge, Project and relationship data fingerprints preserved");

  assert.deepEqual(
    await knowledgeAuditRows(),
    knowledgeAudits
  );

  pass("Project lifecycle changes produce no false Knowledge relationship audits");

  const finalAudits = await projectAuditRows();

  const previousIds = new Set(
    originalProjectAudits.map(row => row.id)
  );

  const added = finalAudits.filter(
    row => !previousIds.has(row.id)
  );

  assert.equal(added.length, 4);

  for (const audit of added) {

    assert.equal(
      audit.actor_user_id,
      owner
    );

    assert.equal(
      audit.workspace_id,
      alpha
    );

    assert.equal(
      audit.module_key,
      "projects"
    );

  }

  assert.equal(
    added.filter(
      row => row.record_id === projectA2
    ).length,
    2
  );

  assert.equal(
    added.filter(
      row => row.record_id === projectA4
    ).length,
    2
  );

  console.table(
    added.map(row => ({
      action: row.action,
      record_id: row.record_id,
      actor: row.actor_user_id,
    }))
  );

  pass("Four Project lifecycle audit entries and actors verified");

  assert.equal(
    (await projectState(projectA2)).lifecycle_status,
    "active"
  );

  assert.equal(
    (await projectState(projectA4)).lifecycle_status,
    "archived"
  );

  pass("Both Projects retain original lifecycle statuses");

}

// ============================================================
// 10: EXECUTE LIFECYCLE REGRESSION
// ============================================================

try {

  await client.connect();

  await verifyDatabase();

  await q("SET TIME ZONE 'UTC'");

  await createSession();

  await verifyBaseline();

  const baseline =
    await fingerprints(preservedTables);

  const knowledgeAudits =
    await knowledgeAuditRows();

  const originalProjectAudits =
    await projectAuditRows();

  await testArchiveAndRestore();

  await testPermanentDeletionProtection();

  await testInitiallyArchivedProject();

  await verifyFinalState(
    baseline,
    knowledgeAudits,
    originalProjectAudits
  );

  assert.equal(passed, 21);

  console.log("\n===== LIFECYCLE REGRESSION RESULTS =====");

  console.log(`TOTAL PASSED: ${passed}`);

  console.log("TOTAL FAILED: 0");

  console.log(
    "Project lifecycle audit history retained."
  );

  console.table(
    await fingerprints(businessTables)
  );

} catch (error) {

  console.error("LIFECYCLE REGRESSION FAILED");

  console.error(error.message);

  console.error(
    "Preserve test database. Inspect before retrying."
  );

  process.exitCode = 1;

} finally {

  if (databaseVerified && sessionId) {

    try {

      const result = await q(`
        DELETE FROM public.user_sessions
        WHERE id = $1
      `, [
        sessionId,
      ]);

      assert.equal(result.rowCount, 1);

      console.log(
        "PASS: Temporary session removed."
      );

    } catch (error) {

      console.error(
        "Session cleanup failed:",
        error.message
      );

      process.exitCode = 1;

    }

  }

  await client.end().catch(() => {});

}