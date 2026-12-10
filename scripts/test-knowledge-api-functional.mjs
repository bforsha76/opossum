import assert from "node:assert/strict";
import {
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";
import pg from "pg";

// ============================================================
// OPOSSUM CORE
// Knowledge API Functional Regression
// Dedicated synthetic test database only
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
  application_name: "opossum-knowledge-functional-tests",
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  lock_timeout: 10000,
});

const q = (sql, values = []) =>
  client.query(sql, values);

let passed = 0;

let databaseVerified = false;

const sessionIds = [];

const sessions = {};

function fixtureId(group, number) {
  return (
    "a0500000-0000-4000-8000-" +
    String(group).padStart(4, "0") +
    String(number).padStart(8, "0")
  );
}

const alpha = fixtureId(1, 1);

const beta = fixtureId(1, 2);

const owner = fixtureId(2, 1);

const admin = fixtureId(2, 2);

const projects = {
  a1: fixtureId(3, 1),
  a2: fixtureId(3, 2),
  a3: fixtureId(3, 3),
  a4: fixtureId(3, 4),
  b1: fixtureId(3, 5),
};

const knowledge = {
  a1: fixtureId(4, 1),
  a2: fixtureId(4, 2),
  a3: fixtureId(4, 3),
  b1: fixtureId(4, 4),
};

const runId = randomUUID();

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

  console.log(
    "PASS: Dedicated Knowledge test database verified."
  );

}

// ============================================================
// 02: TEMPORARY AUTHENTICATION
// ============================================================

async function createSession(key, userId) {

  const token = randomBytes(32).toString("base64url");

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

  sessionIds.push(id);

  sessions[key] = token;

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
          `opossum_session=${sessions[identity]}`,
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
    `${label}: expected ${expected}, received ` +
    `${result.status}. ${result.data.error ?? ""}`
  );

}

function payload(label) {

  return {
    workspaceId: alpha,
    title: `QA Functional ${label} ${runId}`,
    category: "Other",
    description: "Synthetic functional regression.",
    tags: ["qa", "functional"],
  };

}

async function readRecord(id) {

  const result = await request(
    "GET",
    `/api/knowledge?workspaceId=${alpha}`,
    "owner"
  );

  assertStatus(result, 200, "Read Knowledge");

  const record = result.data.records.find(
    row => row.id === id
  );

  assert.ok(record, "Knowledge record not found.");

  assert.match(
    record.editToken,
    /^[0-9a-f]{64}$/
  );

  return record;

}

async function createRecord(
  identity,
  label,
  projectIds
) {

  const body = {
    ...payload(label),
    ...(projectIds === undefined
      ? {}
      : { projectIds }),
  };

  return request(
    "POST",
    "/api/knowledge",
    identity,
    body
  );

}

async function updateRecord(
  record,
  changes = {},
  identity = "owner"
) {

  return request(
    "PATCH",
    "/api/knowledge",
    identity,
    {
      workspaceId: alpha,
      knowledgeId: record.id,
      expectedEditToken: record.editToken,
      title: record.title,
      category: record.category,
      description: record.description,
      tags: record.tags,
      ...changes,
    }
  );

}

// ============================================================
// 04: DATABASE VERIFICATION HELPERS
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

  const output = {};

  for (const table of tables) {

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

async function relationshipRows(id) {

  const result = await q(`
    SELECT
      id,
      workspace_id,
      source_record_id,
      target_record_id,
      relationship_type,
      created_at::text AS created_at,
      updated_at::text AS updated_at
    FROM public.opossum_relationships
    WHERE workspace_id = $1
      AND source_record_id = $2
      AND relationship_type = 'related_to'
    ORDER BY target_record_id
  `, [
    alpha,
    id,
  ]);

  return result.rows;

}

async function auditRows(id) {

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
      AND action IN (
        'knowledge.relationship.created',
        'knowledge.relationship.removed'
      )
    ORDER BY created_at, id
  `, [
    alpha,
    id,
  ]);

  return result.rows;

}

function normalizeSnapshot(row) {

  return {
    ...row,
    created_at: undefined,
    updated_at: undefined,
  };

}

function assertSnapshot(actual, expected) {

  assert.ok(actual);

  assert.deepEqual(
    normalizeSnapshot(actual),
    normalizeSnapshot(expected)
  );

  assert.equal(
    Date.parse(actual.created_at),
    Date.parse(expected.created_at)
  );

  assert.equal(
    Date.parse(actual.updated_at),
    Date.parse(expected.updated_at)
  );

  assert.ok(
    Number.isFinite(Date.parse(actual.created_at))
  );

  assert.ok(
    Number.isFinite(Date.parse(actual.updated_at))
  );

}

async function expectUnchanged(
  label,
  action,
  status,
  expectedCode
) {

  const before = await fingerprint();

  const result = await action();

  assertStatus(result, status, label);

  if (expectedCode !== undefined) {

    assert.equal(
      result.data.code,
      expectedCode
    );

  }

  assert.deepEqual(
    await fingerprint(),
    before,
    `${label}: database changed unexpectedly.`
  );

  pass(label);

}

// ============================================================
// 05: SUCCESSFUL CREATION
// ============================================================

async function testCreation() {

  const ownerResult = await createRecord(
    "owner",
    "Owner creation"
  );

  assertStatus(
    ownerResult,
    201,
    "Owner creation"
  );

  const ownerId = ownerResult.data.knowledge.id;

  const ownerRecord = await readRecord(ownerId);

  assert.deepEqual(ownerRecord.projectIds, []);

  pass("Owner creates Knowledge without relationships");

  const adminResult = await createRecord(
    "admin",
    "Administrator creation",
    [projects.a1, projects.a2]
  );

  assertStatus(
    adminResult,
    201,
    "Administrator creation"
  );

  const adminId = adminResult.data.knowledge.id;

  const record = await readRecord(adminId);

  assert.deepEqual(
    [...record.projectIds].sort(),
    [projects.a1, projects.a2].sort()
  );

  pass("Administrator creates Knowledge with multiple Projects");

  const links = await relationshipRows(adminId);

  assert.equal(links.length, 2);

  const audits = await auditRows(adminId);

  assert.equal(audits.length, 2);

  for (const link of links) {

    const audit = audits.find(
      row => row.new_data?.id === link.id
    );

    assert.ok(audit);

    assert.equal(audit.actor_user_id, admin);

    assert.equal(audit.workspace_id, alpha);

    assert.equal(audit.record_id, adminId);

    assert.equal(
      audit.action,
      "knowledge.relationship.created"
    );

    assert.equal(audit.previous_data, null);

    assertSnapshot(audit.new_data, link);

  }

  pass("Creation audit actor and relationship snapshots verified");

  return {
    ownerId,
    adminId,
  };

}

// ============================================================
// 06: INVALID CREATION AND ATOMIC ROLLBACK
// ============================================================

async function testInvalidCreation() {

  const cases = [
    {
      label: "Duplicate Project IDs rejected",
      ids: [projects.a1, projects.a1],
      status: 400,
    },
    {
      label: "Case-insensitive duplicate UUIDs rejected",
      ids: [
        projects.a1,
        projects.a1.toUpperCase(),
      ],
      status: 400,
    },
    {
      label: "Cross-workspace Project rejected",
      ids: [projects.b1],
      status: 409,
    },
    {
      label: "Nonexistent Project rejected",
      ids: [randomUUID()],
      status: 409,
    },
    {
      label: "Archived Project rejected",
      ids: [projects.a4],
      status: 409,
    },
    {
      label: "Non-Project target rejected",
      ids: [knowledge.a2],
      status: 409,
    },
    {
      label: "Mixed valid and invalid creation rolled back",
      ids: [projects.a1, projects.b1],
      status: 409,
    },
  ];

  for (const test of cases) {

    await expectUnchanged(
      test.label,
      () => createRecord(
        "owner",
        test.label,
        test.ids
      ),
      test.status
    );

  }

}

// ============================================================
// 07: RELATIONSHIP SYNCHRONIZATION
// ============================================================

async function testSynchronization(id) {

  let record = await readRecord(id);

  const oldLinks = await relationshipRows(id);

  const oldAudits = await auditRows(id);

  const removedLink = oldLinks.find(
    row => row.target_record_id === projects.a1
  );

  const retainedLink = oldLinks.find(
    row => row.target_record_id === projects.a2
  );

  const result = await updateRecord(
    record,
    {
      projectIds: [
        projects.a2,
        projects.a3,
      ],
    }
  );

  assertStatus(
    result,
    200,
    "Relationship synchronization"
  );

  record = await readRecord(id);

  assert.deepEqual(
    [...record.projectIds].sort(),
    [projects.a2, projects.a3].sort()
  );

  pass("Relationship replacement synchronizes active links");

  const newLinks = await relationshipRows(id);

  assert.deepEqual(
    newLinks.find(
      row => row.target_record_id === projects.a2
    ),
    retainedLink
  );

  pass("Retained relationship identity and timestamps preserved");

  const allAudits = await auditRows(id);

  const previousAuditIds = new Set(
    oldAudits.map(row => row.id)
  );

  const newAudits = allAudits.filter(
    row => !previousAuditIds.has(row.id)
  );

  assert.equal(newAudits.length, 2);

  const removal = newAudits.find(
    row =>
      row.action === "knowledge.relationship.removed"
  );

  assert.ok(removal);

  assert.equal(removal.actor_user_id, owner);

  assert.equal(removal.new_data, null);

  assertSnapshot(
    removal.previous_data,
    removedLink
  );

  pass("Removal audit preserves previous relationship snapshot");

  const addition = newAudits.find(
    row =>
      row.action === "knowledge.relationship.created"
  );

  assert.ok(addition);

  assert.equal(addition.actor_user_id, owner);

  assert.equal(addition.previous_data, null);

  assertSnapshot(
    addition.new_data,
    newLinks.find(
      row => row.target_record_id === projects.a3
    )
  );

  pass("Addition audit preserves new relationship snapshot");

  const auditBaseline = await auditRows(id);

  const linkBaseline = await relationshipRows(id);

  const unchanged = await updateRecord(
    record,
    {
      projectIds: [
        projects.a3,
        projects.a2,
      ],
    }
  );

  assertStatus(
    unchanged,
    200,
    "Unchanged relationship save"
  );

  assert.deepEqual(
    await auditRows(id),
    auditBaseline
  );

  assert.deepEqual(
    await relationshipRows(id),
    linkBaseline
  );

  pass("Unchanged relationship set produces no duplicate audits");

}

// ============================================================
// 08: STALE EDIT PROTECTION
// ============================================================

async function testStaleEdits(id) {

  const original = await readRecord(id);

  const updated = await updateRecord(
    original,
    {
      description:
        "Administrator updated this record.",
    },
    "admin"
  );

  assertStatus(
    updated,
    200,
    "Administrator update"
  );

  const current = await readRecord(id);

  assert.notEqual(
    current.editToken,
    original.editToken
  );

  pass("Successful update changes edit token");

  await expectUnchanged(
    "Stale edit rejected without partial mutation",
    () => updateRecord(
      original,
      {
        description: "Outdated competing edit.",
      }
    ),
    409,
    "knowledge_edit_conflict"
  );

}

// ============================================================
// 09: INVALID UPDATE ROLLBACK
// ============================================================

async function testInvalidUpdates(id) {

  for (const [label, ids] of [
    [
      "Cross-workspace update rolled back",
      [projects.b1],
    ],
    [
      "Archived Project update rolled back",
      [projects.a4],
    ],
    [
      "Nonexistent Project update rolled back",
      [randomUUID()],
    ],
    [
      "Mixed relationship update rolled back",
      [projects.a1, projects.b1],
    ],
  ]) {

    const current = await readRecord(id);

    await expectUnchanged(
      label,
      () => updateRecord(
        current,
        {
          title: "This title must not persist",
          projectIds: ids,
        }
      ),
      409
    );

  }

}

// ============================================================
// 10: ARCHIVED RELATIONSHIP PRESERVATION
// ============================================================

async function testArchivedPreservation() {

  const id = knowledge.a1;

  let record = await readRecord(id);

  const baseline = await relationshipRows(id);

  const archive = baseline.find(
    row => row.target_record_id === projects.a4
  );

  assert.ok(
    archive,
    "Expected archived baseline relationship."
  );

  const baselineAudits = await auditRows(id);

  const omitted = await updateRecord(
    record,
    {
      description:
        "Updated without submitting Project IDs.",
    }
  );

  assertStatus(
    omitted,
    200,
    "Omitted Project IDs"
  );

  assert.deepEqual(
    await relationshipRows(id),
    baseline
  );

  assert.deepEqual(
    await auditRows(id),
    baselineAudits
  );

  pass("Omitted Project IDs preserve every relationship");

  record = await readRecord(id);

  const empty = await updateRecord(
    record,
    {
      projectIds: [],
    }
  );

  assertStatus(
    empty,
    200,
    "Empty relationship array"
  );

  assert.deepEqual(
    await relationshipRows(id),
    [archive]
  );

  record = await readRecord(id);

  assert.deepEqual(record.projectIds, []);

  const afterAudits = await auditRows(id);

  assert.equal(
    afterAudits.length,
    baselineAudits.length + 1
  );

  const originalAuditIds = new Set(
    baselineAudits.map(row => row.id)
  );

  const removal = afterAudits.find(
    row => !originalAuditIds.has(row.id)
  );

  assert.equal(
    removal.action,
    "knowledge.relationship.removed"
  );

  assertSnapshot(
    removal.previous_data,
    baseline.find(
      row => row.target_record_id === projects.a1
    )
  );

  pass("Empty array removes active links but preserves archived link");

}

// ============================================================
// 11: ARCHIVED KNOWLEDGE PROTECTION
// ============================================================

async function testArchivedKnowledge() {

  await expectUnchanged(
    "Archived Knowledge update rejected",
    () => request(
      "PATCH",
      "/api/knowledge",
      "owner",
      {
        ...payload("Archived update"),
        knowledgeId: knowledge.a3,
        expectedEditToken: "0".repeat(64),
      }
    ),
    409
  );

}

// ============================================================
// 12: FINAL INTEGRITY VERIFICATION
// ============================================================

async function verifyIntegrity() {

  const result = await q(`
    SELECT count(*)::int AS discrepancies
    FROM public.opossum_records r
    FULL JOIN public.opossum_core_identity_registry i
      ON i.record_id = r.id
    WHERE r.id IS NULL
       OR i.record_id IS NULL
       OR i.workspace_id IS DISTINCT FROM r.workspace_id
       OR i.module_key IS DISTINCT FROM r.module_key
       OR i.record_type IS DISTINCT FROM r.record_type
       OR i.identity_status IS DISTINCT FROM 'occupied'
  `);

  assert.equal(
    result.rows[0].discrepancies,
    0
  );

  pass("CORE identity registry remains consistent");

  const links = await q(`
    SELECT count(*)::int AS discrepancies
    FROM public.opossum_relationships rel
    LEFT JOIN public.opossum_records source
      ON source.workspace_id = rel.workspace_id
     AND source.id = rel.source_record_id
    LEFT JOIN public.opossum_records target
      ON target.workspace_id = rel.workspace_id
     AND target.id = rel.target_record_id
    WHERE source.id IS NULL
       OR target.id IS NULL
  `);

  assert.equal(
    links.rows[0].discrepancies,
    0
  );

  pass("Relationship referential integrity remains consistent");

}

// ============================================================
// 13: CLEANUP TEMPORARY SESSIONS
// ============================================================

async function cleanupSessions() {

  if (!databaseVerified || !sessionIds.length) {
    return;
  }

  const result = await q(`
    DELETE FROM public.user_sessions
    WHERE id = ANY($1::uuid[])
  `, [
    sessionIds,
  ]);

  assert.equal(
    result.rowCount,
    sessionIds.length
  );

  console.log(
    "PASS: Temporary authentication sessions removed."
  );

}

// ============================================================
// 14: EXECUTE FUNCTIONAL REGRESSION
// ============================================================

try {

  await client.connect();

  await verifyDatabase();

  await q("SET TIME ZONE 'UTC'");

  const baseline = await fingerprint();

  assert.equal(
    baseline.knowledge_records.count,
    4,
    "Expected original Knowledge fixture baseline."
  );

  assert.equal(
    baseline.opossum_relationships.count,
    4,
    "Expected original relationship fixture baseline."
  );

  assert.equal(
    baseline.opossum_audit_log.count,
    0,
    "Expected original audit fixture baseline."
  );

  await createSession("owner", owner);

  await createSession("admin", admin);

  // Authenticate against the expected fixture workspace
  // before submitting any HTTP mutation.

  await readRecord(knowledge.a1);

  const created = await testCreation();

  await testInvalidCreation();

  await testSynchronization(created.adminId);

  await testStaleEdits(created.ownerId);

  await testInvalidUpdates(created.adminId);

  await testArchivedPreservation();

  await testArchivedKnowledge();

  await verifyIntegrity();

  assert.equal(passed, 26);

  console.log("\n===== FUNCTIONAL REGRESSION RESULTS =====");

  console.log(`TOTAL PASSED: ${passed}`);

  console.log("TOTAL FAILED: 0");

  console.log("Synthetic test records and audit history retained.");

  console.log("Fixture run ID:", runId);

  console.log("\n===== FINAL DATABASE COUNTS =====");

  console.table(await fingerprint());

} catch (error) {

  console.error("FUNCTIONAL REGRESSION FAILED");

  console.error(error.message);

  console.error(
    "Preserve the isolated database for inspection."
  );

  process.exitCode = 1;

} finally {

  try {

    await cleanupSessions();

  } catch (error) {

    console.error(
      "Session cleanup failed:",
      error.message
    );

    process.exitCode = 1;

  }

  await client.end().catch(() => {});

}