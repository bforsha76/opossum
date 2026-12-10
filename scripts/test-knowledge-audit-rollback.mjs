import assert from "node:assert/strict";
import {
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";
import pg from "pg";

// ============================================================
// OPOSSUM CORE
// Knowledge Audit Failure and Atomic Rollback Regression
// Dedicated synthetic test database only
// ============================================================

const DATABASE = "opossum_dev_knowledge_test";

const BASE_URL = "http://127.0.0.1:3001";

const FUNCTION_NAME =
  "qa_knowledge_audit_fault_20261202";

const TRIGGER_NAME =
  "zz_qa_knowledge_audit_fault_20261202";

if (!process.env.PGPASSWORD) {
  throw new Error("Temporary database password required.");
}

const client = new pg.Client({
  host: "127.0.0.1",
  port: 5432,
  database: DATABASE,
  user: "opossum_dev_user",
  password: process.env.PGPASSWORD,
  application_name: "opossum-knowledge-audit-rollback",
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  lock_timeout: 10000,
});

const q = (sql, values = []) =>
  client.query(sql, values);

let passed = 0;

let databaseVerified = false;

let faultInstalled = false;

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

const projects = {
  a1: fixtureId(3, 1),
  a2: fixtureId(3, 2),
  a3: fixtureId(3, 3),
};

const knowledgeId =
  "88ba787e-cea9-4124-8ed1-72f6e38f055a";

const runId = randomUUID();

function pass(label) {

  passed++;

  console.log(
    `PASS ${String(passed).padStart(2, "0")}: ${label}`
  );

}

// ============================================================
// 01: VERIFY DEDICATED DATABASE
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

  await q("SET TIME ZONE 'UTC'");

  console.log(
    "PASS: Dedicated test database identity verified."
  );

}

// ============================================================
// 02: DATABASE FINGERPRINTS
// ============================================================

async function fingerprint() {

  const tables = await q(`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename <> 'user_sessions'
    ORDER BY tablename
  `);

  const output = {};

  for (const row of tables.rows) {

    const table = row.tablename;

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

async function faultObjectCounts() {

  const result = await q(`
    SELECT

      (
        SELECT count(*)::int

        FROM pg_proc p

        JOIN pg_namespace n
          ON n.oid = p.pronamespace

        WHERE n.nspname = 'public'
          AND p.proname = $1

      ) AS functions,

      (
        SELECT count(*)::int

        FROM pg_trigger

        WHERE tgname = $2
          AND NOT tgisinternal

      ) AS triggers
  `, [
    FUNCTION_NAME,
    TRIGGER_NAME,
  ]);

  return result.rows[0];

}

async function auditInfrastructure() {

  const result = await q(`
    SELECT
      t.tgname,
      t.tgenabled,
      pg_get_triggerdef(t.oid) AS definition,
      pg_get_functiondef(t.tgfoid) AS function_definition

    FROM pg_trigger t

    WHERE t.tgrelid =
      'public.opossum_audit_log'::regclass

      AND NOT t.tgisinternal

    ORDER BY t.tgname
  `);

  return result.rows;

}

// ============================================================
// 03: TEMPORARY SESSION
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
// 04: HTTP HELPERS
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
    `${label}: expected ${expected}, received ` +
    `${result.status}. ${result.data.error ?? ""}`
  );

}

async function readKnowledge(id) {

  const result = await request(
    "GET",
    `/api/knowledge?workspaceId=${alpha}`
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

function createPayload() {

  return {
    workspaceId: alpha,

    title: `QA Audit Rollback ${runId}`,

    category: "Other",

    description: "Synthetic audit rollback regression.",

    tags: ["qa", "audit-rollback"],

    projectIds: [
      projects.a1,
      projects.a2,
      projects.a3,
    ],
  };

}

function updatePayload(record) {

  return {
    workspaceId: alpha,

    knowledgeId: record.id,

    expectedEditToken: record.editToken,

    title: record.title,

    category: record.category,

    description:
      `QA audit rollback replacement ${runId}`,

    tags: record.tags,

    projectIds: [
      projects.a1,
      projects.a3,
    ],
  };

}

// ============================================================
// 05: VERIFY BASELINE
// ============================================================

async function verifyBaseline() {

  const baseline = await fingerprint();

  assert.equal(
    baseline.opossum_records.count,
    11
  );

  assert.equal(
    baseline.opossum_core_identity_registry.count,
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
    9
  );

  assert.deepEqual(
    await faultObjectCounts(),
    {
      functions: 0,
      triggers: 0,
    }
  );

  const record = await readKnowledge(knowledgeId);

  assert.deepEqual(
    [...record.projectIds].sort(),
    [projects.a2, projects.a3].sort()
  );

  pass("Original fixture baseline verified");

  return baseline;

}

// ============================================================
// 06: CONTROLLED FAULT INJECTION
// ============================================================

async function installFault(
  targetProject,
  requirePriorAction,
  restrictRecordId
) {

  assert.ok(databaseVerified);

  assert.match(
    targetProject,
    /^[0-9a-f-]{36}$/
  );

  assert.ok(
    [
      "knowledge.relationship.created",
      "knowledge.relationship.removed",
    ].includes(requirePriorAction)
  );

  if (restrictRecordId !== null) {

    assert.match(
      restrictRecordId,
      /^[0-9a-f-]{36}$/
    );

  }

  const restriction =
    restrictRecordId === null
      ? ""
      : `
        AND NEW.record_id =
          '${restrictRecordId}'::uuid
      `;

  const definition = `
    CREATE FUNCTION public.${FUNCTION_NAME}()

    RETURNS trigger

    LANGUAGE plpgsql

    SET search_path TO 'pg_catalog'

    AS $fault$

    BEGIN

      IF current_database() <>
         'opossum_dev_knowledge_test'
      THEN

        RAISE EXCEPTION
          'QA fault installed in incorrect database.'

          USING ERRCODE = 'P0001';

      END IF;

      IF NEW.workspace_id = '${alpha}'::uuid

         AND NEW.actor_user_id = '${owner}'::uuid

         AND NEW.module_key = 'knowledge'

         AND NEW.action =
           'knowledge.relationship.created'

         AND NEW.new_data->>'target_record_id' =
           '${targetProject}'

         ${restriction}

         AND EXISTS (

           SELECT 1

           FROM public.knowledge_records k

           WHERE k.workspace_id = NEW.workspace_id

             AND k.record_id = NEW.record_id

             AND (
               k.title =
                 'QA Audit Rollback ${runId}'

               OR k.description =
                 'QA audit rollback replacement ${runId}'
             )

         )

      THEN

        IF NOT EXISTS (

          SELECT 1

          FROM public.opossum_audit_log a

          WHERE a.workspace_id = NEW.workspace_id

            AND a.record_id = NEW.record_id

            AND a.actor_user_id = NEW.actor_user_id

            AND a.module_key = 'knowledge'

            AND a.action = '${requirePriorAction}'

            AND a.xmin::text::bigint =
              pg_current_xact_id()::text::bigint
                % 4294967296

        )

        THEN

          RAISE EXCEPTION
            'QA FAULT PRECONDITION FAILED'

            USING ERRCODE = 'P0001';

        END IF;

        RAISE WARNING
          'QA AUDIT FAULT: earlier audit verified in current transaction';

        RAISE EXCEPTION
          'QA AUDIT FAULT: intentional relationship audit failure'

          USING ERRCODE = 'P0001';

      END IF;

      RETURN NEW;

    END;

    $fault$;
  `;

  await q("BEGIN");

  try {

    await q(definition);

    await q(`
      CREATE TRIGGER ${TRIGGER_NAME}

      BEFORE INSERT

      ON public.opossum_audit_log

      FOR EACH ROW

      EXECUTE FUNCTION public.${FUNCTION_NAME}()
    `);

    await q("COMMIT");

    faultInstalled = true;

  } catch (error) {

    await q("ROLLBACK");

    throw error;

  }

  assert.deepEqual(
    await faultObjectCounts(),
    {
      functions: 1,
      triggers: 1,
    }
  );

}

async function removeFault() {

  if (!databaseVerified || !faultInstalled) {

    return;

  }

  await q("BEGIN");

  try {

    await q(`
      DROP TRIGGER ${TRIGGER_NAME}

      ON public.opossum_audit_log
    `);

    await q(`
      DROP FUNCTION public.${FUNCTION_NAME}()
    `);

    await q("COMMIT");

    faultInstalled = false;

  } catch (error) {

    await q("ROLLBACK");

    throw error;

  }

  assert.deepEqual(
    await faultObjectCounts(),
    {
      functions: 0,
      triggers: 0,
    }
  );

}

// ============================================================
// 07: CREATION ROLLBACK TEST
// ============================================================

async function testCreationRollback() {

  const baseline = await fingerprint();

  await installFault(
    projects.a2,
    "knowledge.relationship.created",
    null
  );

  try {

    const result = await request(
      "POST",
      "/api/knowledge",
      createPayload()
    );

    assertStatus(
      result,
      500,
      "Forced creation audit failure"
    );

    pass("Creation audit failure returned HTTP 500");

    assert.equal(
      result.data.error,
      "Unable to create Knowledge record."
    );

    pass("Internal database error details not exposed");

    const finalState = await fingerprint();

    assert.deepEqual(
      finalState.opossum_records,
      baseline.opossum_records
    );

    assert.deepEqual(
      finalState.opossum_core_identity_registry,
      baseline.opossum_core_identity_registry
    );

    pass("CORE record and identity registration rolled back");

    assert.deepEqual(
      finalState.knowledge_records,
      baseline.knowledge_records
    );

    pass("Partial Knowledge creation rolled back");

    assert.deepEqual(
      finalState.opossum_relationships,
      baseline.opossum_relationships
    );

    pass("Partial relationship creation rolled back");

    assert.deepEqual(
      finalState.opossum_audit_log,
      baseline.opossum_audit_log
    );

    pass("Earlier audit inserts rolled back");

    assert.deepEqual(
      finalState,
      baseline
    );

    pass("All public business table fingerprints unchanged");

  } finally {

    await removeFault();

  }

}

// ============================================================
// 08: UPDATE ROLLBACK TEST
// ============================================================

async function testUpdateRollback() {

  const original = await readKnowledge(knowledgeId);

  const baseline = await fingerprint();

  await installFault(
    projects.a1,
    "knowledge.relationship.removed",
    knowledgeId
  );

  try {

    const result = await request(
      "PATCH",
      "/api/knowledge",
      updatePayload(original)
    );

    assertStatus(
      result,
      500,
      "Forced update audit failure"
    );

    pass("Relationship replacement audit failure returned HTTP 500");

    assert.equal(
      result.data.error,
      "Unable to update Knowledge record."
    );

    pass("Update failure exposes no internal database details");

    const finalState = await fingerprint();

    assert.deepEqual(
      finalState.knowledge_records,
      baseline.knowledge_records
    );

    pass("Knowledge field updates rolled back");

    assert.deepEqual(
      finalState.opossum_relationships,
      baseline.opossum_relationships
    );

    pass("Removed relationship restored by transaction rollback");

    assert.deepEqual(
      finalState.opossum_audit_log,
      baseline.opossum_audit_log
    );

    pass("Earlier removal audit rolled back");

    assert.deepEqual(
      finalState,
      baseline
    );

    pass("All business fingerprints unchanged after failed update");

    const current = await readKnowledge(knowledgeId);

    assert.equal(
      current.editToken,
      original.editToken
    );

    assert.deepEqual(
      current,
      original
    );

    pass("Original record and edit token remain unchanged");

  } finally {

    await removeFault();

  }

  return original;

}

// ============================================================
// 09: RECOVERY AFTER FAULT REMOVAL
// ============================================================

async function testRecovery(original) {

  assert.deepEqual(
    await faultObjectCounts(),
    {
      functions: 0,
      triggers: 0,
    }
  );

  const created = await request(
    "POST",
    "/api/knowledge",
    createPayload()
  );

  assertStatus(
    created,
    201,
    "Creation retry"
  );

  const record = await readKnowledge(
    created.data.knowledge.id
  );

  assert.deepEqual(
    [...record.projectIds].sort(),
    [
      projects.a1,
      projects.a2,
      projects.a3,
    ].sort()
  );

  pass("Creation retry succeeds with all three relationships");

  const updated = await request(
    "PATCH",
    "/api/knowledge",
    updatePayload(original)
  );

  assertStatus(
    updated,
    200,
    "Update retry"
  );

  const current = await readKnowledge(knowledgeId);

  assert.notEqual(
    current.editToken,
    original.editToken
  );

  assert.deepEqual(
    [...current.projectIds].sort(),
    [projects.a1, projects.a3].sort()
  );

  pass("Original edit token successfully retries rolled-back update");

  const createAudits = await q(`
    SELECT count(*)::int AS count

    FROM public.opossum_audit_log

    WHERE workspace_id = $1

      AND record_id = $2

      AND module_key = 'knowledge'

      AND action =
        'knowledge.relationship.created'
  `, [
    alpha,
    record.id,
  ]);

  assert.equal(
    createAudits.rows[0].count,
    3
  );

  pass("Successful retry creates exactly three relationship audits");

  const finalState = await fingerprint();

  assert.equal(
    finalState.opossum_records.count,
    12
  );

  assert.equal(
    finalState.opossum_core_identity_registry.count,
    12
  );

  assert.equal(
    finalState.knowledge_records.count,
    7
  );

  assert.equal(
    finalState.opossum_relationships.count,
    8
  );

  assert.equal(
    finalState.opossum_audit_log.count,
    14
  );

  pass("Expected committed record, relationship and audit counts verified");

}

// ============================================================
// 10: EXECUTE REGRESSION
// ============================================================

try {

  await client.connect();

  await verifyDatabase();

  await createSession();

  await verifyBaseline();

  const infrastructure =
    await auditInfrastructure();

  await testCreationRollback();

  const original =
    await testUpdateRollback();

  await testRecovery(original);

  assert.deepEqual(
    await auditInfrastructure(),
    infrastructure
  );

  pass("Original audit triggers and functions unchanged");

  assert.deepEqual(
    await faultObjectCounts(),
    {
      functions: 0,
      triggers: 0,
    }
  );

  pass("Temporary fault infrastructure completely removed");

  assert.equal(passed, 21);

  console.log("\n===== AUDIT ROLLBACK RESULTS =====");

  console.log(`TOTAL PASSED: ${passed}`);

  console.log("TOTAL FAILED: 0");

  console.log("Fixture run ID:", runId);

} catch (error) {

  console.error("AUDIT ROLLBACK REGRESSION FAILED");

  console.error(error.message);

  console.error(
    "Preserve isolated database for inspection."
  );

  process.exitCode = 1;

} finally {

  try {

    await removeFault();

  } catch (error) {

    console.error(
      "FAULT CLEANUP FAILED:",
      error.message
    );

    process.exitCode = 1;

  }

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
        "PASS: Temporary authentication session removed."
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