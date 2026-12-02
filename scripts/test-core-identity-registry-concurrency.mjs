import pg from "pg";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const { Client } = pg;

const DATABASE = "opossum_dev_identity_concurrency_test";

if (!process.env.PGPASSWORD) {
  throw new Error("Temporary PostgreSQL password is required.");
}

const config = {
  host: "127.0.0.1",
  port: 5432,
  database: DATABASE,
  user: "opossum_dev_user",
  password: process.env.PGPASSWORD,
  application_name: "opossum-core-identity-concurrency",
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
  lock_timeout: 10000,
  idle_in_transaction_session_timeout: 30000,
};

const clients = [];
let passed = 0;

function pass(message) {
  passed++;
  console.log(`PASS ${passed}: ${message}`);
}

async function connect() {
  const client = new Client(config);
  await client.connect();
  clients.push(client);

  const result = await client.query(
    "SELECT current_database() AS database, current_user AS username"
  );

  assert.equal(result.rows[0].database, DATABASE);
  assert.equal(result.rows[0].username, "opossum_dev_user");

  return client;
}

async function expectError(operation, codes, label) {
  let error;

  try {
    await operation();
  } catch (caught) {
    error = caught;
  }

  assert.ok(error, `${label}: expected rejection`);

  assert.ok(
    codes.includes(error.code),
    `${label}: unexpected SQLSTATE ${error.code}: ${error.message}`
  );

  console.log(`  Rejection: ${error.code} | ${error.message}`);

  return error;
}

async function insertRecord(client, id, workspace, actor) {
  return client.query(
    `
      INSERT INTO public.opossum_records (
        id,
        workspace_id,
        module_key,
        record_type,
        lifecycle_status,
        created_by
      )
      VALUES ($1, $2, 'projects', 'project', 'active', $3)
    `,
    [id, workspace, actor]
  );
}

async function registryState(client, id) {
  const result = await client.query(
    `
      SELECT
        record_id,
        workspace_id,
        module_key,
        record_type,
        identity_status
      FROM public.opossum_core_identity_registry
      WHERE record_id = $1
    `,
    [id]
  );

  return result.rows;
}

async function countIdentity(client, id) {
  const result = await client.query(
    `
      SELECT
        (SELECT count(*)
         FROM public.opossum_records
         WHERE id = $1)::integer AS physical,

        (SELECT count(*)
         FROM public.opossum_core_identity_registry
         WHERE record_id = $1)::integer AS registry
    `,
    [id]
  );

  return result.rows[0];
}

async function rollback(client) {
  await client.query("ROLLBACK").catch(() => {});
}

async function main() {
  const a = await connect();
  const b = await connect();
  const observer = await connect();

  const checkpoint = await observer.query(
    "SELECT max(version) AS version FROM public.schema_migrations"
  );

  assert.equal(checkpoint.rows[0].version, "026");

  pass("Disposable database and migration checkpoint verified.");

  const fixture = await observer.query(`
    SELECT
      w.id AS workspace_id,
      u.id AS actor_id
    FROM public.workspaces w
    JOIN public.workspace_members wm
      ON wm.workspace_id = w.id
    JOIN public.users u
      ON u.id = wm.user_id
    WHERE w.status = 'active'
      AND wm.status = 'active'
    ORDER BY w.id
    LIMIT 1
  `);

  assert.equal(fixture.rowCount, 1, "Active workspace fixture missing.");

  const workspace = fixture.rows[0].workspace_id;
  const actor = fixture.rows[0].actor_id;

  console.log(`Workspace fixture: ${workspace}`);
  console.log("");

  // =====================================================
  // TEST: NORMAL CORE REGISTRATION
  // =====================================================

  const normalId = randomUUID();

  await a.query("BEGIN");

  await insertRecord(a, normalId, workspace, actor);

  const normalRegistry = await registryState(a, normalId);

  assert.equal(normalRegistry.length, 1);
  assert.equal(normalRegistry[0].identity_status, "occupied");
  assert.equal(normalRegistry[0].workspace_id, workspace);
  assert.equal(normalRegistry[0].module_key, "projects");

  await a.query("SET CONSTRAINTS ALL IMMEDIATE");
  await a.query("COMMIT");

  pass("CORE record and registry commit atomically.");

  // =====================================================
  // TEST: CONCURRENT DUPLICATE IDENTITY
  // =====================================================

  const duplicateId = randomUUID();

  await a.query("BEGIN");
  await b.query("BEGIN");

  await insertRecord(a, duplicateId, workspace, actor);

  const conflictingInsert = insertRecord(
    b, duplicateId, workspace, actor
  ).then(
    () => ({ success: true }),
    (error) => ({ error })
  );

  await new Promise((resolve) => setTimeout(resolve, 300));

  await a.query("COMMIT");

  const conflict = await conflictingInsert;

  assert.ok(conflict.error, "Concurrent duplicate unexpectedly accepted.");

  assert.equal(conflict.error.code, "23505");

  await rollback(b);

  const duplicateCounts = await countIdentity(
    observer, duplicateId
  );

  assert.equal(duplicateCounts.physical, 1);
  assert.equal(duplicateCounts.registry, 1);

  pass("Concurrent duplicate UUID rejected with no duplicate registry entry.");

  // =====================================================
  // TEST: ROLLBACK RELEASES UNCOMMITTED IDENTITY
  // =====================================================

  const rollbackId = randomUUID();

  await a.query("BEGIN");
  await b.query("BEGIN");

  await insertRecord(a, rollbackId, workspace, actor);

  const waitingInsert = insertRecord(
    b, rollbackId, workspace, actor
  ).then(
    () => ({ success: true }),
    (error) => ({ error })
  );

  await new Promise((resolve) => setTimeout(resolve, 300));

  await a.query("ROLLBACK");

  const released = await waitingInsert;

  if (released.error) throw released.error;

  assert.equal(released.success, true);

  await b.query("SET CONSTRAINTS ALL IMMEDIATE");
  await b.query("COMMIT");

  const rollbackCounts = await countIdentity(
    observer, rollbackId
  );

  assert.equal(rollbackCounts.physical, 1);
  assert.equal(rollbackCounts.registry, 1);

  pass("Rolled-back identity becomes available to waiting transaction.");

  // =====================================================
  // TEST: UNCOMMITTED REGISTRY IS INVISIBLE
  // =====================================================

  const visibilityId = randomUUID();

  await a.query("BEGIN");

  await insertRecord(a, visibilityId, workspace, actor);

  const beforeCommit = await countIdentity(
    observer, visibilityId
  );

  assert.equal(beforeCommit.physical, 0);
  assert.equal(beforeCommit.registry, 0);

  await a.query("COMMIT");

  const afterCommit = await countIdentity(
    observer, visibilityId
  );

  assert.equal(afterCommit.physical, 1);
  assert.equal(afterCommit.registry, 1);

  pass("Uncommitted physical records and registry entries remain invisible.");

  // =====================================================
  // TEST: DIRECT REGISTRY INSERT
  // =====================================================

  await expectError(
    () => observer.query(
      `
        INSERT INTO public.opossum_core_identity_registry (
          record_id,
          workspace_id,
          module_key,
          record_type,
          identity_status
        )
        VALUES ($1, $2, 'projects', 'project', 'occupied')
      `,
      [randomUUID(), workspace]
    ),
    ["55000", "42501"],
    "Direct registry insertion"
  );

  pass("Unauthorized direct registry insertion rejected.");

  // =====================================================
  // TEST: DIRECT REGISTRY UPDATE
  // =====================================================

  await expectError(
    () => observer.query(
      `
        UPDATE public.opossum_core_identity_registry
        SET record_type = 'unauthorized_change'
        WHERE record_id = $1
      `,
      [normalId]
    ),
    ["55000", "42501"],
    "Direct registry update"
  );

  pass("Unauthorized direct registry modification rejected.");

  // =====================================================
  // TEST: DIRECT REGISTRY DELETE
  // =====================================================

  await expectError(
    () => observer.query(
      `
        DELETE FROM public.opossum_core_identity_registry
        WHERE record_id = $1
      `,
      [normalId]
    ),
    ["55000", "42501"],
    "Direct registry deletion"
  );

  pass("Unauthorized direct registry deletion rejected.");

  // =====================================================
  // TEST: DIRECT REGISTRY TRUNCATION
  // =====================================================

  await observer.query("BEGIN");

  try {
    await expectError(
      () => observer.query(
        "TRUNCATE TABLE public.opossum_core_identity_registry"
      ),
      ["55000", "42501"],
      "Registry truncation"
    );
  } finally {
    await rollback(observer);
  }

  pass("Direct identity registry truncation rejected.");

  // =====================================================
  // TEST: CORE TRUNCATION PROTECTION
  // =====================================================

  await observer.query("BEGIN");

  try {
    await expectError(
      () => observer.query(
        "TRUNCATE TABLE public.opossum_records CASCADE"
      ),
      ["55000", "42501"],
      "CORE truncation"
    );
  } finally {
    await rollback(observer);
  }

  pass("CORE truncation rejected and transaction rolled back.");

  // =====================================================
  // TEST: TRANSACTION ISOLATION COMPATIBILITY
  // =====================================================

  for (const isolation of [
    "READ COMMITTED",
    "REPEATABLE READ",
    "SERIALIZABLE",
  ]) {
    const id = randomUUID();

    await a.query(`BEGIN ISOLATION LEVEL ${isolation}`);

    await insertRecord(a, id, workspace, actor);

    await a.query("SET CONSTRAINTS ALL IMMEDIATE");
    await a.query("COMMIT");

    const state = await countIdentity(observer, id);

    assert.equal(state.physical, 1);
    assert.equal(state.registry, 1);

    pass(`${isolation} CORE registration and commit supported.`);
  }

  // =====================================================
  // TEST: STALE SNAPSHOT DUPLICATE PROTECTION
  // =====================================================

  for (const isolation of [
    "REPEATABLE READ",
    "SERIALIZABLE",
  ]) {
    const id = randomUUID();

    await b.query(`BEGIN ISOLATION LEVEL ${isolation}`);

    // Establish snapshot before competing identity exists.
    const snapshot = await countIdentity(b, id);

    assert.equal(snapshot.physical, 0);
    assert.equal(snapshot.registry, 0);

    await a.query("BEGIN");
    await insertRecord(a, id, workspace, actor);
    await a.query("COMMIT");

    await expectError(
      () => insertRecord(b, id, workspace, actor),
      ["23505", "40001"],
      `${isolation} stale duplicate identity`
    );

    await rollback(b);

    const state = await countIdentity(observer, id);

    assert.equal(state.physical, 1);
    assert.equal(state.registry, 1);

    pass(`${isolation} stale snapshot cannot create duplicate identity.`);
  }

  // =====================================================
  // FINAL GLOBAL INTEGRITY
  // =====================================================

  const inconsistent = await observer.query(`
    SELECT count(*)::integer AS count
    FROM public.opossum_records r
    FULL JOIN public.opossum_core_identity_registry i
      ON i.record_id = r.id
    WHERE
      (
        r.id IS NOT NULL
        AND (
          i.record_id IS NULL
          OR i.identity_status <> 'occupied'
          OR i.workspace_id IS DISTINCT FROM r.workspace_id
          OR i.module_key IS DISTINCT FROM r.module_key
          OR i.record_type IS DISTINCT FROM r.record_type
        )
      )
      OR
      (
        r.id IS NULL
        AND i.identity_status = 'occupied'
      )
  `);

  assert.equal(inconsistent.rows[0].count, 0);

  pass("No physical CORE and occupied registry inconsistencies.");

  const finalCounts = await observer.query(`
    SELECT
      (SELECT count(*) FROM public.opossum_records) AS core_records,
      (SELECT count(*) FROM public.opossum_core_identity_registry) AS registry_records
  `);

  console.log("");
  console.log("===== FINAL DATABASE COUNTS =====");
  console.table(finalCounts.rows);

  console.log(`TOTAL PASSED: ${passed}`);
  console.log("PASS: CORE identity concurrency suite completed.");
}

try {
  await main();
} catch (error) {
  console.error("");
  console.error("CONCURRENCY TEST FAILED");
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(
    clients.map(async (client) => {
      await rollback(client);
      await client.end();
    })
  );
}