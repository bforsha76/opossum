import nextEnv from "@next/env";
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const { loadEnvConfig } = nextEnv;
const { Client } = pg;

loadEnvConfig(process.cwd());

// ==========================================
// MIGRATION CONFIGURATION
// ==========================================

const EXPECTED_DATABASE = "opossum_migration_test";
// ========================================
// MIGRATION EXECUTION SAFETY
// ========================================

const IMPORT_MODE = "TEST_COMMIT";

if (
  IMPORT_MODE !== "TEST_COMMIT" ||
  EXPECTED_DATABASE !== "opossum_migration_test"
) {
  throw new Error(
    "SAFETY CHECK FAILED: Permanent imports are restricted to the isolated test database."
  );
}

const WORKSPACE_ID =
  "5f1aa8d6-b11a-48f9-a540-608f74e65a49";

const OWNER_USER_ID =
  "2257ee27-02cb-4c45-8b1c-bee66691f197";

// ==========================================
// DATABASE CONNECTION
// ==========================================

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not configured.");
}

const databaseUrl = new URL(process.env.DATABASE_URL);

databaseUrl.pathname = `/${EXPECTED_DATABASE}`;

let transactionOpen = false;

const client = new Client({
  connectionString: databaseUrl.toString(),
  connectionTimeoutMillis: 5000
});

try {
  await client.connect();

  // ========================================
  // DATABASE SAFETY VERIFICATION
  // ========================================

  const result = await client.query(`
    SELECT
      current_database() AS database_name,
      current_user AS database_user
  `);

  const databaseName = result.rows[0].database_name;

  if (databaseName !== EXPECTED_DATABASE) {
    throw new Error(
      `SAFETY CHECK FAILED: Connected to ${databaseName}`
    );
  }

  console.log("==================================");
  console.log("OPOSSUM CORE - DATABASE IMPORT");
  console.log("==================================");

  console.log("\nDatabase:", databaseName);
  console.log("User:", result.rows[0].database_user);
  console.log("Workspace:", WORKSPACE_ID);
  console.log("Project owner:", OWNER_USER_ID);

  console.log("\nSAFETY CHECK: PASSED");
  // ========================================
  // LOAD MIGRATION DATA
  // ========================================

  const downloadsPath = path.join(
    os.homedir(),
    "Downloads"
  );

  const backupPath = path.join(
    downloadsPath,
    "opossum-workspace-projects-backup.json"
  );

  const mappingPath = path.join(
    downloadsPath,
    "opossum-project-id-mappings.json"
  );

  if (!fs.existsSync(backupPath)) {
    throw new Error("Project backup file not found.");
  }

  if (!fs.existsSync(mappingPath)) {
    throw new Error("Permanent UUID mapping file not found.");
  }

  const projects = JSON.parse(
    fs.readFileSync(backupPath, "utf8")
  );

  const mappings = JSON.parse(
    fs.readFileSync(mappingPath, "utf8")
  );

  if (!Array.isArray(projects)) {
    throw new Error("Invalid project backup structure.");
  }

  if (mappings.sourceSystem !== "browser_localstorage_v1") {
    throw new Error("Invalid mapping source system.");
  }

  const tasks = projects.flatMap(
    (project) => project.tasks ?? []
  );

  console.log("\nMIGRATION DATA LOADED");
  console.log("Projects:", projects.length);
  console.log("Tasks:", tasks.length);
  console.log(
    "Project UUID mappings:",
    Object.keys(mappings.projects).length
  );
  console.log(
    "Task UUID mappings:",
    Object.keys(mappings.tasks).length
  );
    // ========================================
  // IMPORT DATA VALIDATION
  // ========================================

  const expectedProjectCount = 4;
  const expectedTaskCount = 16;
  const expectedCompletedCount = 3;

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (projects.length !== expectedProjectCount) {
    throw new Error("Unexpected project count.");
  }

  if (tasks.length !== expectedTaskCount) {
    throw new Error("Unexpected task count.");
  }

  const completedTasks = tasks.filter(
    (task) => task.completed === true
  );

  if (completedTasks.length !== expectedCompletedCount) {
    throw new Error("Unexpected completed task count.");
  }

  const projectIds = new Set();
  const taskIds = new Set();
  const permanentUuids = new Set();

  for (const project of projects) {
    if (
      typeof project.id !== "string" ||
      !project.id.trim() ||
      projectIds.has(project.id)
    ) {
      throw new Error("Invalid or duplicate project ID.");
    }

    projectIds.add(project.id);

    if (
      typeof project.name !== "string" ||
      !project.name.trim()
    ) {
      throw new Error("Invalid project name.");
    }

    if (!["Planning", "Active"].includes(project.status)) {
      throw new Error("Unexpected project status.");
    }

    if (!Array.isArray(project.tasks)) {
      throw new Error("Invalid project tasks array.");
    }

    for (const task of project.tasks) {
      if (
        typeof task.id !== "string" ||
        !task.id.trim() ||
        taskIds.has(task.id)
      ) {
        throw new Error("Invalid or duplicate task ID.");
      }

      taskIds.add(task.id);

      if (
        typeof task.title !== "string" ||
        !task.title.trim()
      ) {
        throw new Error("Invalid task title.");
      }

      if (!["Normal", "High"].includes(task.priority)) {
        throw new Error("Unexpected task priority.");
      }

      if (typeof task.completed !== "boolean") {
        throw new Error("Invalid task completion value.");
      }

      if (
        !Number.isInteger(task.sequence) ||
        task.sequence < 0
      ) {
        throw new Error("Invalid task sequence.");
      }
    }
  }

  if (
    Object.keys(mappings.projects).length !== projectIds.size ||
    Object.keys(mappings.tasks).length !== taskIds.size
  ) {
    throw new Error("UUID mapping count mismatch.");
  }

  for (const [type, ids] of [
    ["projects", projectIds],
    ["tasks", taskIds]
  ]) {
    for (const legacyId of ids) {
      if (!Object.hasOwn(mappings[type], legacyId)) {
        throw new Error(`Missing ${type} mapping.`);
      }

      const uuid = mappings[type][legacyId];

      if (
        typeof uuid !== "string" ||
        !uuidPattern.test(uuid)
      ) {
        throw new Error(`Invalid UUID in ${type} mappings.`);
      }

      const normalizedUuid = uuid.toLowerCase();

      if (permanentUuids.has(normalizedUuid)) {
        throw new Error("Duplicate permanent UUID detected.");
      }

      permanentUuids.add(normalizedUuid);
    }

    for (const legacyId of Object.keys(mappings[type])) {
      if (!ids.has(legacyId)) {
        throw new Error(`Unexpected ${type} mapping.`);
      }
    }
  }

  if (permanentUuids.size !== 20) {
    throw new Error("Unexpected permanent UUID count.");
  }

  console.log("\nIMPORT DATA VALIDATION: PASSED");
  console.log("Validated projects:", projectIds.size);
  console.log("Validated tasks:", taskIds.size);
  console.log("Validated completed tasks:", completedTasks.length);
  console.log("Validated permanent UUIDs:", permanentUuids.size);
    // ========================================
  // BEGIN CONTROLLED TRANSACTION
  // ========================================

  await client.query("BEGIN");
  transactionOpen = true;

  // Rehearsal transaction: writes are permitted,
  // but the transaction must always be rolled back.
  await client.query("SET TRANSACTION READ WRITE");

  // Prevent an abandoned transaction from remaining open.
  await client.query(
    "SET LOCAL idle_in_transaction_session_timeout = '30s'"
  );

  // Avoid waiting indefinitely for database locks.
  await client.query(
    "SET LOCAL lock_timeout = '5s'"
  );
    // ========================================
  // MIGRATION TRANSACTION LOCK
  // ========================================

  const lockResult = await client.query(`
    SELECT pg_try_advisory_xact_lock(
      hashtext('opossum_project_migration'),
      hashtext('browser_localstorage_v1')
    ) AS lock_acquired
  `);

  if (!lockResult.rows[0].lock_acquired) {
    throw new Error(
      "Another project migration is already running."
    );
  }

  console.log("Migration transaction lock: ACQUIRED");

  console.log("\nTRANSACTION STARTED");
  console.log("Transaction mode: READ WRITE / ROLLBACK ONLY");
    // ========================================
  // TRANSACTION DATABASE SAFETY CHECK
  // ========================================

  const transactionDatabase = await client.query(`
    SELECT current_database() AS database_name
  `);

  if (
    transactionDatabase.rows[0].database_name !==
    EXPECTED_DATABASE
  ) {
    throw new Error(
      "CRITICAL SAFETY ERROR: Transaction database mismatch."
    );
  }

  console.log(
    "Transaction database verified:",
    transactionDatabase.rows[0].database_name
  );
    // ========================================
  // DATABASE COLLISION DETECTION
  // ========================================

  const permanentUuidList = [...permanentUuids];

  const existingRecords = await client.query(
    `
    SELECT id
    FROM opossum_records
    WHERE id = ANY($1::uuid[])
    `,
    [permanentUuidList]
  );

  if (existingRecords.rows.length > 0) {
    throw new Error(
      `DATABASE COLLISION: ${existingRecords.rows.length} UUIDs already exist.`
    );
  }

  const existingMappings = await client.query(
    `
    SELECT legacy_id, record_type
    FROM legacy_record_mappings
    WHERE workspace_id = $1
      AND source_system = $2
      AND module_key = 'projects'
    `,
    [WORKSPACE_ID, mappings.sourceSystem]
  );

  if (existingMappings.rows.length > 0) {
    throw new Error(
      `DATABASE COLLISION: ${existingMappings.rows.length} legacy mappings already exist.`
    );
  }

  console.log("\nDATABASE COLLISION CHECK: PASSED");
  console.log("Existing permanent UUID collisions: 0");
  console.log("Existing legacy mappings: 0");
    // ========================================
  // PRE-IMPORT DATABASE BASELINE
  // ========================================

  const baseline = await client.query(`
    SELECT
      (SELECT COUNT(*)::integer FROM projects) AS projects,
      (SELECT COUNT(*)::integer FROM tasks) AS tasks,
      (SELECT COUNT(*)::integer FROM legacy_record_mappings) AS mappings
  `);

  const baselineCounts = baseline.rows[0];

  if (
    baselineCounts.projects !== 2 ||
    baselineCounts.tasks !== 2 ||
    baselineCounts.mappings !== 0
  ) {
    throw new Error(
      "SAFETY CHECK FAILED: Test database baseline has changed."
    );
  }

  console.log("\nPRE-IMPORT DATABASE BASELINE");
  console.log("Existing projects:", baselineCounts.projects);
  console.log("Existing tasks:", baselineCounts.tasks);
  console.log("Existing legacy mappings:", baselineCounts.mappings);
  console.log("Baseline verification: PASSED");
  // ========================================
  // PROJECT AND TASK MIGRATION REHEARSAL
  // ========================================

  console.log("\nSTARTING MIGRATION REHEARSAL");

  // Confirm the transaction is still active and
  // connected to the isolated test database.
  if (!transactionOpen) {
    throw new Error("Migration transaction is not active.");
  }

  const rehearsalDatabase = await client.query(
    "SELECT current_database() AS name"
  );

  if (
    rehearsalDatabase.rows[0].name !==
    "opossum_migration_test"
  ) {
    throw new Error("Rehearsal database safety check failed.");
  }

  let importedProjects = 0;
  let importedTasks = 0;
  let importedMappings = 0;

  // ========================================
  // IMPORT PROJECTS
  // ========================================

  for (const project of projects) {
    const projectUuid = mappings.projects[project.id];

    // Create central Opossum record.
    await client.query(
      `
      INSERT INTO opossum_records (
        id,
        workspace_id,
        module_key,
        record_type,
        lifecycle_status,
        created_by
      )
      VALUES ($1, $2, 'projects', 'project', 'active', $3)
      `,
      [projectUuid, WORKSPACE_ID, OWNER_USER_ID]
    );

    // Create project details.
    await client.query(
      `
      INSERT INTO projects (
        record_id,
        workspace_id,
        reference_number,
        name,
        description,
        status,
        priority,
        owner_user_id
      )
      VALUES (
        $1, $2, NULL, $3, $4, $5, 'normal', $6
      )
      `,
      [
        projectUuid,
        WORKSPACE_ID,
        project.name,
        project.description ?? null,
        project.status.toLowerCase(),
        OWNER_USER_ID
      ]
    );

    // Preserve the original browser ID.
    await client.query(
      `
      INSERT INTO legacy_record_mappings (
        workspace_id,
        source_system,
        module_key,
        record_type,
        legacy_id,
        record_id
      )
      VALUES ($1, $2, 'projects', 'project', $3, $4)
      `,
      [
        WORKSPACE_ID,
        mappings.sourceSystem,
        project.id,
        projectUuid
      ]
    );

    importedProjects++;
    importedMappings++;
  }

  console.log("Projects inserted:", importedProjects);

  // ========================================
  // IMPORT TASKS
  // ========================================

  for (const project of projects) {
    const projectUuid = mappings.projects[project.id];

    for (const task of project.tasks) {
      const taskUuid = mappings.tasks[task.id];

      const taskStatus = task.completed
        ? "completed"
        : "not_started";

      // Create central Opossum record.
      await client.query(
        `
        INSERT INTO opossum_records (
          id,
          workspace_id,
          module_key,
          record_type,
          lifecycle_status,
          created_by
        )
        VALUES ($1, $2, 'projects', 'task', 'active', $3)
        `,
        [taskUuid, WORKSPACE_ID, OWNER_USER_ID]
      );

      // Create task details and preserve parent project.
      await client.query(
        `
        INSERT INTO tasks (
          record_id,
          workspace_id,
          reference_number,
          project_record_id,
          title,
          status,
          priority,
          sort_order
        )
        VALUES (
          $1, $2, NULL, $3, $4, $5, $6, $7
        )
        `,
        [
          taskUuid,
          WORKSPACE_ID,
          projectUuid,
          task.title,
          taskStatus,
          task.priority.toLowerCase(),
          task.sequence
        ]
      );

      // Preserve original browser task ID.
      await client.query(
        `
        INSERT INTO legacy_record_mappings (
          workspace_id,
          source_system,
          module_key,
          record_type,
          legacy_id,
          record_id
        )
        VALUES ($1, $2, 'projects', 'task', $3, $4)
        `,
        [
          WORKSPACE_ID,
          mappings.sourceSystem,
          task.id,
          taskUuid
        ]
      );

      importedTasks++;
      importedMappings++;
    }
  }

  console.log("Tasks inserted:", importedTasks);
  console.log("Legacy mappings inserted:", importedMappings);

  // ========================================
  // VERIFY IMPORTED RECORDS
  // ========================================

  const verification = await client.query(
    `
    SELECT
      (SELECT COUNT(*)::integer FROM projects)
        AS projects,

      (SELECT COUNT(*)::integer FROM tasks)
        AS tasks,

      (SELECT COUNT(*)::integer
       FROM legacy_record_mappings)
        AS mappings,

      (SELECT COUNT(*)::integer
       FROM tasks
       WHERE status = 'completed'
         AND record_id = ANY($1::uuid[]))
        AS completed,

      (SELECT COUNT(*)::integer
       FROM tasks
       WHERE record_id = ANY($1::uuid[])
         AND project_record_id IS NOT NULL)
        AS linked_tasks
    `,
    [Object.values(mappings.tasks)]
  );

  const verified = verification.rows[0];

  console.log("\nMIGRATION VERIFICATION");
  console.log("Total projects:", verified.projects);
  console.log("Total tasks:", verified.tasks);
  console.log("Legacy mappings:", verified.mappings);
  console.log("Imported completed tasks:", verified.completed);
  console.log("Imported linked tasks:", verified.linked_tasks);

  if (
    importedProjects !== 4 ||
    importedTasks !== 16 ||
    importedMappings !== 20 ||
    verified.projects !== 6 ||
    verified.tasks !== 18 ||
    verified.mappings !== 20 ||
    verified.completed !== 3 ||
    verified.linked_tasks !== 16
  ) {
    throw new Error(
      "MIGRATION VERIFICATION FAILED: Record counts do not match."
    );
  }

  console.log("\nMIGRATION REHEARSAL: PASSED");
  console.log("All imported records verified.");
  console.log("Proceeding to mandatory transaction rollback.");
    // ========================================
  // ROLLBACK SAFETY TEST
  // ========================================

  // ========================================
  // COMMIT VERIFIED TEST IMPORT
  // ========================================

  if (
    IMPORT_MODE !== "TEST_COMMIT" ||
    !transactionOpen
  ) {
    throw new Error("TEST COMMIT SAFETY CHECK FAILED.");
  }

  const finalDatabaseCheck = await client.query(
    "SELECT current_database() AS database_name"
  );

  if (
    finalDatabaseCheck.rows[0].database_name !==
    "opossum_migration_test"
  ) {
    throw new Error(
      "CRITICAL: Refusing to commit outside the test database."
    );
  }

  await client.query("COMMIT");
  transactionOpen = false;

  console.log("\nTEST DATABASE COMMIT: SUCCESS");
  console.log("Imported records committed to opossum_migration_test.");
  // ========================================
  // IMPORT EXECUTION
  // ========================================

 console.log("\nMODE: PERMANENT TEST IMPORT");
console.log("Test database import completed.");
console.log("Production database was not targeted.");

} catch (error) {
  console.error("\nMIGRATION ERROR:", error.message);

  if (transactionOpen) {
    try {
      await client.query("ROLLBACK");
      transactionOpen = false;

      console.log("AUTOMATIC ROLLBACK: SUCCESS");
    } catch (rollbackError) {
      console.error(
        "ROLLBACK FAILED:",
        rollbackError.message
      );
    }
  }

  process.exitCode = 1;

} finally {
  await client.end();
}