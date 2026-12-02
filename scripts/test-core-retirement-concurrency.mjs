import pg from "pg";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";

const { Client } = pg;

const DATABASE = "opossum_dev_identity_concurrency_test";

if (!process.env.PGPASSWORD) {
  throw new Error("Temporary PostgreSQL password required.");
}

const config = {
  host: "127.0.0.1",
  port: 5432,
  database: DATABASE,
  user: "opossum_dev_user",
  password: process.env.PGPASSWORD,
  application_name: "opossum-retirement-concurrency",
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  lock_timeout: 10000,
  idle_in_transaction_session_timeout: 60000,
};

const clients = [];
let passed = 0;

function pass(message) {
  passed++;
  console.log(`PASS ${String(passed).padStart(2, "0")}: ${message}`);
}

async function connect() {
  const client = new Client(config);

  await client.connect();

  clients.push(client);

  const result = await client.query(`
    SELECT
      current_database() AS database,
      current_user AS username,
      (SELECT max(version)
       FROM public.schema_migrations) AS version
  `);

  assert.equal(result.rows[0].database, DATABASE);
  assert.equal(result.rows[0].username, "opossum_dev_user");
  assert.equal(result.rows[0].version, "026");

  return client;
}

async function rollback(client) {
  await client.query("ROLLBACK").catch(() => {});
}

async function insertCore(
  client,
  id,
  workspace,
  actor,
  module = "projects",
  type = "project"
) {
  return client.query(`
    INSERT INTO public.opossum_records (
      id,
      workspace_id,
      module_key,
      record_type,
      lifecycle_status,
      created_by
    )
    VALUES ($1, $2, $3, $4, 'active', $5)
  `, [id, workspace, module, type, actor]);
}

async function readRegistry(client, id) {
  const result = await client.query(`
    SELECT to_jsonb(i) AS registry
    FROM public.opossum_core_identity_registry i
    WHERE record_id = $1
  `, [id]);

  return result.rows[0]?.registry ?? null;
}

async function assertRetired(client, id) {
  const result = await client.query(`
    SELECT
      i.identity_status,
      i.retirement_operation_id,
      h.operation_kind,
      h.resulting_status,
      h.resulting_revision,
      (
        i.workspace_id = h.workspace_id
        AND i.record_id = h.record_id
        AND i.record_type = h.record_type
        AND i.retired_at = h.created_at
      ) AS history_matches,
      EXISTS (
        SELECT 1
        FROM public.opossum_records r
        WHERE r.id = i.record_id
      ) AS physical_exists,
      EXISTS (
        SELECT 1
        FROM public.inventory_items t
        WHERE t.record_id = i.record_id
      ) AS item_exists
    FROM public.opossum_core_identity_registry i
    JOIN public.inventory_lifecycle_operations h
      ON h.id = i.retirement_operation_id
    WHERE i.record_id = $1
  `, [id]);

  assert.equal(result.rowCount, 1);

  const row = result.rows[0];

  assert.equal(row.identity_status, "retired");
  assert.equal(row.operation_kind, "delete");
  assert.equal(row.resulting_status, "deleted");
  assert.equal(Number(row.resulting_revision), 2);
  assert.equal(row.history_matches, true);
  assert.equal(row.physical_exists, false);
  assert.equal(row.item_exists, false);

  return readRegistry(client, id);
}

async function expectRetirementRejection(
  operation,
  label,
  allowSerialization = false
) {
  let error;

  try {
    await operation();
  } catch (caught) {
    error = caught;
  }

  assert.ok(error, `${label}: retired identity unexpectedly accepted.`);

  const valid =
    (
      error.code === "55000" &&
      [
        "Permanently deleted CORE identity cannot be reused.",
        "Permanently deleted inventory identity cannot be reused.",
      ].includes(error.message)
    ) ||
    (
      error.code === "23505" &&
      error.constraint === "opossum_core_identity_registry_pkey"
    ) ||
    (
      allowSerialization &&
      error.code === "40001"
    );

  assert.ok(
    valid,
    `${label}: unexpected rejection ${error.code} | ${error.message}`
  );

  console.log(
    `  Rejection: ${error.code} | ${error.message}`
  );

  if (error.constraint) {
    console.log(`  Constraint: ${error.constraint}`);
  }
}

async function createFixture(client) {
  const fixture = {
    workspace: randomUUID(),
    otherWorkspace: randomUUID(),
    actor: randomUUID(),
    session: randomUUID(),
    category: randomUUID(),
    unit: randomUUID(),
    items: Array.from({ length: 6 }, () => randomUUID()),
    project: randomUUID(),
  };

  const f = fixture;

  await client.query("BEGIN");

  try {
    await client.query(`
      INSERT INTO public.users (
        id, email, display_name, status, email_verified_at
      )
      VALUES ($1, $2, $3, 'active', clock_timestamp())
    `, [
      f.actor,
      `concurrency-${f.actor}@example.invalid`,
      "CORE Retirement Concurrency Test",
    ]);

    for (const workspace of [f.workspace, f.otherWorkspace]) {
      await client.query(`
        INSERT INTO public.workspaces (
          id, name, slug, status
        )
        VALUES ($1, $2, $3, 'active')
      `, [
        workspace,
        "CORE Retirement Concurrency Workspace",
        `concurrency-${workspace}`,
      ]);

      await client.query(`
        INSERT INTO public.workspace_members (
          workspace_id, user_id, role, status
        )
        VALUES ($1, $2, 'owner', 'active')
      `, [workspace, f.actor]);
    }

    const tokenHash = createHash("sha256")
      .update(f.session)
      .digest("hex");

    await client.query(`
      INSERT INTO public.user_sessions (
        id, user_id, token_hash, expires_at
      )
      VALUES ($1, $2, $3, clock_timestamp() + interval '1 hour')
    `, [f.session, f.actor, tokenHash]);

    await client.query(`
      SELECT public.initialize_inventory_workspace($1, $2, $3)
    `, [f.workspace, f.actor, f.session]);

    await client.query(`
      INSERT INTO public.inventory_categories (
        id, workspace_id, name
      )
      VALUES ($1, $2, 'Retirement Concurrency Category')
    `, [f.category, f.workspace]);

    await client.query(`
      INSERT INTO public.inventory_units (
        id, workspace_id, code, name
      )
      VALUES ($1, $2, 'T026-CONC', 'Retirement Concurrency Unit')
    `, [f.unit, f.workspace]);

    const triggerResult = await client.query(`
      SELECT tgname
      FROM pg_trigger
      WHERE tgrelid = 'public.inventory_items'::regclass
        AND NOT tgisinternal
        AND tgname LIKE '%controlled_insert%'
        AND tgenabled = 'O'
    `);

    assert.equal(triggerResult.rowCount, 1);

    const trigger = triggerResult.rows[0].tgname;

    assert.match(trigger, /^[a-zA-Z0-9_]+$/);

    for (const id of f.items) {
      await insertCore(
        client, id, f.workspace, f.actor, "inventory", "item"
      );
    }

    // Flush pending events before altering the inventory table.
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("SET CONSTRAINTS ALL DEFERRED");

    // Test-only legacy fixture creation.
    // This is never performed in an operational database.

    await client.query(`
      ALTER TABLE public.inventory_items
      DISABLE TRIGGER "${trigger}"
    `);

    for (const [index, id] of f.items.entries()) {
      const reference =
        `INV-${String(index + 1).padStart(6, "0")}`;

      await client.query(`
        INSERT INTO public.inventory_items (
          record_id,
          workspace_id,
          category_id,
          unit_id,
          reference_number,
          name,
          sku,
          unit_cost,
          currency_code,
          reorder_level,
          supplier_name,
          notes
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          0, 'USD', 0, '', 'Disposable concurrency fixture'
        )
      `, [
        id,
        f.workspace,
        f.category,
        f.unit,
        reference,
        `Legacy Concurrency Item ${index + 1}`,
        `CONC-${index + 1}`,
      ]);
    }

    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("SET CONSTRAINTS ALL DEFERRED");

    await client.query(`
      ALTER TABLE public.inventory_items
      ENABLE TRIGGER "${trigger}"
    `);

    const restoredTrigger = await client.query(`
      SELECT tgenabled
      FROM pg_trigger
      WHERE tgrelid = 'public.inventory_items'::regclass
        AND tgname = $1
    `, [trigger]);

    assert.equal(restoredTrigger.rows[0].tgenabled, "O");

    for (const id of f.items) {
      const archived = await client.query(`
        SELECT public.archive_inventory_record(
          $1, $2, $3, $4, 'item', $5, $6, 0
        ) AS result
      `, [
        f.workspace,
        f.actor,
        f.session,
        randomUUID(),
        id,
        "Concurrency fixture archival",
      ]);

      assert.equal(
        archived.rows[0].result.resultingStatus,
        "archived"
      );
    }

    await insertCore(
      client, f.project, f.otherWorkspace, f.actor
    );

    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("COMMIT");

    return fixture;
  } catch (error) {
    await rollback(client);
    throw error;
  }
}

async function retire(client, f, item) {
  const result = await client.query(`
    SELECT public.delete_inventory_record(
      $1, $2, $3, $4, 'item', $5, $6, 1
    ) AS result
  `, [
    f.workspace,
    f.actor,
    f.session,
    randomUUID(),
    item,
    "Permanent identity concurrency test",
  ]);

  assert.equal(result.rows[0].result.resultingStatus, "deleted");

  return result.rows[0].result;
}

async function commitRetirement(client, f, item) {
  await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");

  try {
    await retire(client, f, item);
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("COMMIT");
  } catch (error) {
    await rollback(client);
    throw error;
  }
}

async function main() {
  const writer = await connect();
  const contender = await connect();
  const observer = await connect();

  const f = await createFixture(writer);

  console.log(`Fixture workspace: ${f.workspace}`);

  for (const id of f.items) {
    const state = await readRegistry(observer, id);
    assert.equal(state.identity_status, "occupied");
  }

  pass("Six archived legacy inventory identities committed.");

  // =====================================================
  // TEST 02: RETIREMENT ROLLBACK
  // =====================================================

  const rollbackItem = f.items[0];

  const original = await readRegistry(observer, rollbackItem);

  await writer.query("BEGIN");

  await retire(writer, f, rollbackItem);

  const pending = await readRegistry(writer, rollbackItem);

  assert.equal(pending.identity_status, "retired");

  const outside = await readRegistry(observer, rollbackItem);

  assert.deepEqual(outside, original);

  await writer.query("ROLLBACK");

  assert.deepEqual(
    await readRegistry(observer, rollbackItem),
    original
  );

  const rollbackHistory = await observer.query(`
    SELECT count(*)::integer AS count
    FROM public.inventory_lifecycle_operations
    WHERE record_id = $1
      AND operation_kind = 'delete'
  `, [rollbackItem]);

  assert.equal(rollbackHistory.rows[0].count, 0);

  const restored = await observer.query(`
    SELECT lifecycle_status
    FROM public.opossum_records
    WHERE id = $1
  `, [rollbackItem]);

  assert.equal(restored.rows[0].lifecycle_status, "archived");

  pass("Retirement rollback preserves identity and removes pending history.");

  // =====================================================
  // TESTS 03-05: ISOLATION LEVEL PROTECTION
  // =====================================================

  const isolations = [
    "READ COMMITTED",
    "REPEATABLE READ",
    "SERIALIZABLE",
  ];

  const retiredSnapshots = new Map();

  for (const [index, isolation] of isolations.entries()) {
    const id = f.items[index + 1];

    await contender.query(`BEGIN ISOLATION LEVEL ${isolation}`);

    const originalState = await readRegistry(contender, id);

    assert.equal(originalState.identity_status, "occupied");

    await commitRetirement(writer, f, id);

    const retired = await assertRetired(observer, id);

    retiredSnapshots.set(id, retired);

    const visibleState = await readRegistry(contender, id);

    assert.equal(
      visibleState.identity_status,
      isolation === "READ COMMITTED" ? "retired" : "occupied"
    );

    await expectRetirementRejection(
      () => insertCore(
        contender,
        id,
        f.workspace,
        f.actor
      ),
      `${isolation} identity reuse`,
      isolation !== "READ COMMITTED"
    );

    await rollback(contender);

    assert.deepEqual(
      await assertRetired(observer, id),
      retired
    );

    pass(`${isolation} prevents retired UUID reuse.`);
  }

  // =====================================================
  // TEST 06: CROSS-WORKSPACE STALE SNAPSHOT
  // =====================================================

  const crossItem = f.items[4];

  await contender.query("BEGIN ISOLATION LEVEL REPEATABLE READ");

  assert.equal(
    (await readRegistry(contender, crossItem)).identity_status,
    "occupied"
  );

  await commitRetirement(writer, f, crossItem);

  const crossRetired = await assertRetired(observer, crossItem);

  retiredSnapshots.set(crossItem, crossRetired);

  await expectRetirementRejection(
    () => insertCore(
      contender,
      crossItem,
      f.otherWorkspace,
      f.actor,
      "knowledge",
      "article"
    ),
    "Cross-workspace and cross-module stale UUID reuse",
    true
  );

  await rollback(contender);

  assert.deepEqual(
    await assertRetired(observer, crossItem),
    crossRetired
  );

  pass("Stale snapshot cannot reuse retired UUID across modules or workspaces.");

  // =====================================================
  // TEST 07: STALE IDENTITY REASSIGNMENT
  // =====================================================

  const reassignmentItem = f.items[5];

  const projectBefore = await readRegistry(observer, f.project);

  await contender.query("BEGIN ISOLATION LEVEL REPEATABLE READ");

  assert.equal(
    (await readRegistry(contender, reassignmentItem)).identity_status,
    "occupied"
  );

  await commitRetirement(writer, f, reassignmentItem);

  const reassignmentRetired = await assertRetired(
    observer, reassignmentItem
  );

  retiredSnapshots.set(reassignmentItem, reassignmentRetired);

  await expectRetirementRejection(
    () => contender.query(`
      UPDATE public.opossum_records
      SET id = $1
      WHERE id = $2
    `, [reassignmentItem, f.project]),
    "Stale UUID reassignment",
    true
  );

  await rollback(contender);

  assert.deepEqual(
    await readRegistry(observer, f.project),
    projectBefore
  );

  const projectExists = await observer.query(`
    SELECT count(*)::integer AS count
    FROM public.opossum_records
    WHERE id = $1
  `, [f.project]);

  assert.equal(projectExists.rows[0].count, 1);

  pass("Rejected stale reassignment preserves original project identity.");

  // =====================================================
  // TEST 08: RETIREMENT HISTORY
  // =====================================================

  for (const id of retiredSnapshots.keys()) {
    await assertRetired(observer, id);

    const reference = await observer.query(`
      SELECT count(*)::integer AS count
      FROM public.inventory_retired_references
      WHERE workspace_id = $1
        AND reference_number = $2
    `, [
      f.workspace,
      `INV-${String(f.items.indexOf(id) + 1).padStart(6, "0")}`,
    ]);

    assert.equal(reference.rows[0].count, 1);
  }

  pass("All five committed retirements preserve lifecycle and reference history.");

  // =====================================================
  // TEST 09: RETIREMENT IMMUTABILITY
  // =====================================================

  for (const [id, originalState] of retiredSnapshots.entries()) {
    assert.deepEqual(
      await assertRetired(observer, id),
      originalState
    );
  }

  pass("Retirement registry entries unchanged after reuse attempts.");

  // =====================================================
  // TEST 10: GLOBAL REGISTRY INTEGRITY
  // =====================================================

  const integrity = await observer.query(`
    SELECT count(*)::integer AS count
    FROM public.opossum_records r
    FULL JOIN public.opossum_core_identity_registry i
      ON i.record_id = r.id
    WHERE (
      r.id IS NOT NULL
      AND (
        i.record_id IS NULL
        OR i.identity_status <> 'occupied'
        OR i.workspace_id IS DISTINCT FROM r.workspace_id
        OR i.module_key IS DISTINCT FROM r.module_key
        OR i.record_type IS DISTINCT FROM r.record_type
      )
    )
    OR (
      r.id IS NULL
      AND i.identity_status = 'occupied'
    )
  `);

  assert.equal(integrity.rows[0].count, 0);

  const retiredIntegrity = await observer.query(`
    SELECT count(*)::integer AS count
    FROM public.opossum_core_identity_registry i
    WHERE i.identity_status = 'retired'
      AND NOT EXISTS (
        SELECT 1
        FROM public.inventory_lifecycle_operations h
        WHERE h.id = i.retirement_operation_id
          AND h.record_id = i.record_id
          AND h.workspace_id = i.workspace_id
          AND h.record_type = i.record_type
          AND h.created_at = i.retired_at
          AND h.operation_kind = 'delete'
          AND h.resulting_status = 'deleted'
      )
  `);

  assert.equal(retiredIntegrity.rows[0].count, 0);

  pass("Global occupied and retired registry integrity verified.");

  // =====================================================
  // TEST 11: AUTHORIZATION CLEANUP
  // =====================================================

  const gates = await observer.query(`
    SELECT count(*)::integer AS count
    FROM public.inventory_lifecycle_authorizations
  `);

  assert.equal(gates.rows[0].count, 0);

  pass("No residual lifecycle authorization records.");

  const counts = await observer.query(`
    SELECT
      (SELECT count(*)
       FROM public.opossum_records) AS physical_records,
      (SELECT count(*)
       FROM public.opossum_core_identity_registry
       WHERE identity_status = 'occupied') AS occupied,
      (SELECT count(*)
       FROM public.opossum_core_identity_registry
       WHERE identity_status = 'retired') AS retired
  `);

  console.log("");
  console.log("===== FINAL REGISTRY COUNTS =====");
  console.table(counts.rows);

  assert.equal(passed, 11);

  console.log(`TOTAL PASSED: ${passed}`);
  console.log("PASS: Permanent identity retirement concurrency suite completed.");
}

try {
  await main();
} catch (error) {
  console.error("");
  console.error("RETIREMENT CONCURRENCY TEST FAILED");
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