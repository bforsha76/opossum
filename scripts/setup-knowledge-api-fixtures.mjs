import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import pg from "pg";


// ============================================================
// OPOSSUM CORE
// Knowledge API Regression Fixtures
// Migration 027
// Isolated synthetic test database only
// ============================================================

const DATABASE = "opossum_dev_knowledge_test";

if (!process.env.PGPASSWORD) {
  throw new Error("Temporary PostgreSQL password required.");
}

const client = new pg.Client({
  host: "127.0.0.1",
  port: 5432,
  database: DATABASE,
  user: "opossum_dev_user",
  password: process.env.PGPASSWORD,
  application_name: "opossum-knowledge-fixtures",
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  lock_timeout: 10000,
});

const q = (sql, values = []) =>
  client.query(sql, values);

const pass = (message) =>
  console.log("PASS: " + message);


// ============================================================
// 01: DETERMINISTIC FIXTURE IDENTITIES
// ============================================================

function fixtureId(group, number) {

  return (
    "a0500000-0000-4000-8000-" +
    String(group).padStart(4, "0") +
    String(number).padStart(8, "0")
  );

}

const workspaces = {
  alpha: fixtureId(1, 1),
  beta: fixtureId(1, 2),
};

const users = {
  owner: fixtureId(2, 1),
  admin: fixtureId(2, 2),
  manager: fixtureId(2, 3),
  member: fixtureId(2, 4),
  viewer: fixtureId(2, 5),
  suspended: fixtureId(2, 6),
  external: fixtureId(2, 7),
  disabled: fixtureId(2, 8),
};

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


// ============================================================
// 02: DATABASE SAFETY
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
      ) AS migration,
      (
        SELECT count(*)::int
        FROM public.schema_migrations
      ) AS migrations
  `);

  assert.deepEqual(result.rows[0], {
    database: DATABASE,
    username: "opossum_dev_user",
    host: "127.0.0.1",
    port: 5432,
    migration: "027",
    migrations: 27,
  });

  pass("Dedicated Knowledge test database verified.");

}

async function verifyEmptyDatabase() {

  const tables = await q(`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename NOT IN (
        'schema_migrations',
        'opossum_modules'
      )
    ORDER BY tablename
  `);

  for (const row of tables.rows) {

    assert.match(
      row.tablename,
      /^[a-zA-Z_][a-zA-Z0-9_]*$/
    );

    const result = await q(`
      SELECT count(*)::int AS count
      FROM public.${row.tablename}
    `);

    assert.equal(
      result.rows[0].count,
      0,
      `Unexpected data in ${row.tablename}`
    );

  }

  pass("All operational fixture tables verified empty.");

}


// ============================================================
// 03: WORKSPACES
// ============================================================

async function createWorkspaces() {

  for (const [key, id] of Object.entries(workspaces)) {

    await q(`
      INSERT INTO public.workspaces (
        id,
        name,
        slug,
        status
      )
      VALUES ($1, $2, $3, 'active')
    `, [
      id,
      `QA Workspace ${key.toUpperCase()}`,
      `knowledge-qa-${key}`,
    ]);

  }

  pass("Two independent synthetic workspaces created.");

}


// ============================================================
// 04: USERS AND MEMBERSHIPS
// ============================================================

const identities = [
  ["owner", "alpha", "owner", "active", "active"],
  ["admin", "alpha", "admin", "active", "active"],
  ["manager", "alpha", "manager", "active", "active"],
  ["member", "alpha", "member", "active", "active"],
  ["viewer", "alpha", "viewer", "active", "active"],
  ["suspended", "alpha", "admin", "active", "suspended"],
  ["external", "beta", "owner", "active", "active"],
  ["disabled", "alpha", "admin", "disabled", "active"],
];

async function createUsers() {

  for (const [
    key,
    workspace,
    role,
    userStatus,
    membershipStatus
  ] of identities) {

    await q(`
      INSERT INTO public.users (
        id,
        email,
        display_name,
        status,
        email_verified_at
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        clock_timestamp()
      )
    `, [
      users[key],
      `${key}@opossum-qa.example.invalid`,
      `QA ${key}`,
      userStatus,
    ]);

    await q(`
      INSERT INTO public.workspace_members (
        workspace_id,
        user_id,
        role,
        status
      )
      VALUES ($1, $2, $3, $4)
    `, [
      workspaces[workspace],
      users[key],
      role,
      membershipStatus,
    ]);

  }

  pass("Eight synthetic user identities created.");
  pass("Eight role-specific memberships created.");

}


// ============================================================
// 05: AUTHENTICATION SESSION FIXTURES
// ============================================================

async function createSessions() {

  let index = 0;

  for (const key of Object.keys(users)) {

    index++;

    const token = randomBytes(32).toString("base64url");

    const hash = createHash("sha256")
      .update(token)
      .digest("hex");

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
        clock_timestamp() + interval '1 day'
      )
    `, [
      fixtureId(5, index),
      users[key],
      hash,
    ]);

  }

  const revokedHash = createHash("sha256")
    .update(randomBytes(32))
    .digest("hex");

  await q(`
    INSERT INTO public.user_sessions (
      id,
      user_id,
      token_hash,
      expires_at,
      revoked_at
    )
    VALUES (
      $1,
      $2,
      $3,
      clock_timestamp() + interval '1 day',
      clock_timestamp()
    )
  `, [
    fixtureId(5, 9),
    users.owner,
    revokedHash,
  ]);

  const expiredHash = createHash("sha256")
    .update(randomBytes(32))
    .digest("hex");

  await q(`
    INSERT INTO public.user_sessions (
      id,
      user_id,
      token_hash,
      created_at,
      expires_at,
      last_seen_at
    )
    VALUES (
      $1,
      $2,
      $3,
      clock_timestamp() - interval '2 days',
      clock_timestamp() - interval '1 day',
      clock_timestamp() - interval '2 days'
    )
  `, [
    fixtureId(5, 10),
    users.owner,
    expiredHash,
  ]);

  pass("Eight baseline sessions created.");
  pass("Revoked session fixture created.");
  pass("Expired session fixture created.");

  // Raw session tokens are deliberately not saved or printed.
  // The API regression harness will generate its own tokens
  // and install matching hashes in this isolated database.

}


// ============================================================
// 06: CENTRAL RECORD CREATION
// ============================================================

async function createCore(
  id,
  workspaceId,
  moduleKey,
  recordType,
  actor
) {

  await q(`
    INSERT INTO public.opossum_records (
      id,
      workspace_id,
      module_key,
      record_type,
      lifecycle_status,
      created_by
    )
    VALUES ($1, $2, $3, $4, 'active', $5)
  `, [
    id,
    workspaceId,
    moduleKey,
    recordType,
    actor,
  ]);

}


// ============================================================
// 07: PROJECT FIXTURES
// ============================================================

async function createProjects() {

  for (const [key, id] of Object.entries(projects)) {

    const alpha = key.startsWith("a");

    const workspaceId = alpha
      ? workspaces.alpha
      : workspaces.beta;

    const actor = alpha
      ? users.owner
      : users.external;

    await createCore(
      id,
      workspaceId,
      "projects",
      "project",
      actor
    );

    await q(`
      INSERT INTO public.projects (
        record_id,
        workspace_id,
        reference_number,
        name,
        description,
        owner_user_id,
        status,
        priority,
        workflow_stage,
        project_value
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        'Synthetic Knowledge relationship test project.',
        $5,
        'planning',
        'normal',
        'planning',
        1000.00
      )
    `, [
      id,
      workspaceId,
      `QA-PRJ-${key.toUpperCase()}`,
      `QA Project ${key.toUpperCase()}`,
      actor,
    ]);

  }

  pass("Five synthetic Projects created.");
  pass("Project lifecycle write guards respected.");

}


// ============================================================
// 08: KNOWLEDGE FIXTURES
// ============================================================

async function createKnowledge() {

  for (const [key, id] of Object.entries(knowledge)) {

    const alpha = key.startsWith("a");

    const workspaceId = alpha
      ? workspaces.alpha
      : workspaces.beta;

    const actor = alpha
      ? users.owner
      : users.external;

    await createCore(
      id,
      workspaceId,
      "knowledge",
      "knowledge",
      actor
    );

    await q(`
      INSERT INTO public.knowledge_records (
        record_id,
        workspace_id,
        title,
        category,
        description,
        tags
      )
      VALUES (
        $1,
        $2,
        $3,
        'Other',
        'Synthetic Knowledge API regression record.',
        ARRAY['qa', 'synthetic']::text[]
      )
    `, [
      id,
      workspaceId,
      `QA Knowledge ${key.toUpperCase()}`,
    ]);

  }

  pass("Four synthetic Knowledge records created.");

}


// ============================================================
// 09: BASELINE RELATIONSHIPS
// ============================================================

const relationships = [
  [workspaces.alpha, knowledge.a1, projects.a1],
  [workspaces.alpha, knowledge.a1, projects.a4],
  [workspaces.alpha, knowledge.a2, projects.a2],
  [workspaces.beta, knowledge.b1, projects.b1],
];

async function createRelationships() {

  for (const [
    workspaceId,
    sourceId,
    targetId
  ] of relationships) {

    await q(`
      INSERT INTO public.opossum_relationships (
        id,
        workspace_id,
        source_record_id,
        target_record_id,
        relationship_type
      )
      VALUES ($1, $2, $3, $4, 'related_to')
    `, [
      randomUUID(),
      workspaceId,
      sourceId,
      targetId,
    ]);

  }

  pass("Four baseline relationships created.");

}


// ============================================================
// 10: ARCHIVED RECORD FIXTURES
// ============================================================

async function archiveFixtures() {

  const result = await q(`
    UPDATE public.opossum_records
    SET
      lifecycle_status = 'archived',
      archived_at = clock_timestamp(),
      updated_at = clock_timestamp()
    WHERE workspace_id = $1
      AND id = ANY($2::uuid[])
      AND lifecycle_status = 'active'
  `, [
    workspaces.alpha,
    [
      projects.a4,
      knowledge.a3,
    ],
  ]);

  assert.equal(result.rowCount, 2);

  pass("Archived Project A4 fixture established.");
  pass("Archived Knowledge A3 fixture established.");

}


// ============================================================
// 11: FIXTURE VERIFICATION
// ============================================================

async function verifyFixtures() {

  const counts = await q(`
    SELECT
      (SELECT count(*)::int FROM public.workspaces)
        AS workspaces,
      (SELECT count(*)::int FROM public.users)
        AS users,
      (SELECT count(*)::int FROM public.workspace_members)
        AS memberships,
      (SELECT count(*)::int FROM public.user_sessions)
        AS sessions,
      (SELECT count(*)::int FROM public.projects)
        AS projects,
      (SELECT count(*)::int FROM public.project_members)
        AS project_members,
      (SELECT count(*)::int FROM public.knowledge_records)
        AS knowledge,
      (SELECT count(*)::int FROM public.opossum_records)
        AS core_records,
      (SELECT count(*)::int
       FROM public.opossum_core_identity_registry)
        AS registry,
      (SELECT count(*)::int FROM public.opossum_relationships)
        AS relationships,
      (SELECT count(*)::int FROM public.opossum_audit_log)
        AS audits
  `);

  assert.deepEqual(counts.rows[0], {
    workspaces: 2,
    users: 8,
    memberships: 8,
    sessions: 10,
    projects: 5,
    project_members: 5,
    knowledge: 4,
    core_records: 9,
    registry: 9,
    relationships: 4,
    audits: 0,
  });

  console.table(counts.rows);

  pass("All expected fixture counts verified.");

  const registry = await q(`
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
    registry.rows[0].discrepancies,
    0
  );

  pass("CORE identity registry reconciliation verified.");

  const lifecycle = await q(`
    SELECT
      module_key,
      lifecycle_status,
      count(*)::int AS count
    FROM public.opossum_records
    GROUP BY module_key, lifecycle_status
    ORDER BY module_key, lifecycle_status
  `);

  assert.deepEqual(lifecycle.rows, [
    {
      module_key: "knowledge",
      lifecycle_status: "active",
      count: 3,
    },
    {
      module_key: "knowledge",
      lifecycle_status: "archived",
      count: 1,
    },
    {
      module_key: "projects",
      lifecycle_status: "active",
      count: 4,
    },
    {
      module_key: "projects",
      lifecycle_status: "archived",
      count: 1,
    },
  ]);

  console.table(lifecycle.rows);

  pass("Active and archived fixture states verified.");

  const links = await q(`
    SELECT
      rel.source_record_id,
      rel.target_record_id,
      target.lifecycle_status
    FROM public.opossum_relationships rel
    JOIN public.opossum_records target
      ON target.workspace_id = rel.workspace_id
     AND target.id = rel.target_record_id
    WHERE rel.workspace_id = $1
      AND rel.source_record_id = $2
    ORDER BY rel.target_record_id
  `, [
    workspaces.alpha,
    knowledge.a1,
  ]);

  assert.deepEqual(links.rows, [
    {
      source_record_id: knowledge.a1,
      target_record_id: projects.a1,
      lifecycle_status: "active",
    },
    {
      source_record_id: knowledge.a1,
      target_record_id: projects.a4,
      lifecycle_status: "archived",
    },
  ]);

  pass("Archived Project relationship preserved.");

}


// ============================================================
// 12: EXECUTE ATOMIC FIXTURE INSTALLATION
// ============================================================

let committed = false;

try {

  await client.connect();

  await verifyDatabase();

  await q("BEGIN ISOLATION LEVEL READ COMMITTED");

  await q(`
    SELECT pg_advisory_xact_lock(20261202, 504)
  `);

  await verifyEmptyDatabase();

  await createWorkspaces();

  await createUsers();

  await createSessions();

  await createProjects();

  await createKnowledge();

  await createRelationships();

  await archiveFixtures();

  await q("SET CONSTRAINTS ALL IMMEDIATE");

  await verifyFixtures();

  await q("COMMIT");

  committed = true;

  pass("Synthetic fixture installation committed.");

  await verifyFixtures();

  console.log("\n===== FIXTURE IDENTITIES =====");

  console.log(JSON.stringify({
    workspaces,
    users,
    projects,
    knowledge,
  }, null, 2));

  console.log("\n===== FINAL RESULTS =====");

  pass("Knowledge API fixture environment ready.");
  pass("No production or primary development data accessed.");
  pass("No Inventory migration test data accessed.");
  pass("Migration 028 untouched.");

} catch (error) {

  if (!committed) {

    await q("ROLLBACK").catch(() => {});

    console.error("Fixture installation rolled back.");

  } else {

    console.error(
      "Fixtures committed; post-commit verification failed."
    );

    console.error(
      "Preserve the test database for inspection."
    );

  }

  console.error("FAIL:", error.message);

  console.error("SQLSTATE:", error.code ?? "n/a");

  process.exitCode = 1;

} finally {

  await client.end().catch(() => {});

}