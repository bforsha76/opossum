import pg from "pg";

const client = new pg.Client({
connectionString: process.env.DATABASE_URL,
});

try {
await client.connect();

console.log("\n=== MIGRATION 002 TABLES ===");

const tables = await client.query(`     SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name IN (
        'projects',
        'project_members',
        'tasks',
        'task_dependencies'
      )
    ORDER BY table_name;
  `);

console.table(tables.rows);

console.log("\n=== MIGRATION 002 FUNCTIONS ===");

const functions = await client.query(`     SELECT routine_name
    FROM information_schema.routines
    WHERE routine_schema = 'public'
      AND routine_name IN (
        'next_opossum_reference',
        'add_project_owner_as_member',
        'validate_active_workspace_member',
        'prevent_suspending_assigned_member',
        'prevent_task_dependency_cycles'
      )
    ORDER BY routine_name;
  `);

console.table(functions.rows);

console.log("\n=== MIGRATION 002 TRIGGERS ===");

const triggers = await client.query(`     SELECT
      event_object_table AS table_name,
      trigger_name
    FROM information_schema.triggers
    WHERE trigger_schema = 'public'
      AND trigger_name IN (
        'projects_reference_trigger',
        'projects_owner_membership_trigger',
        'projects_active_owner_trigger',
        'tasks_reference_trigger',
        'tasks_active_assignee_trigger',
        'workspace_member_assignment_status_trigger',
        'task_dependencies_cycle_trigger'
      )
    ORDER BY event_object_table, trigger_name;
  `);

console.table(triggers.rows);
  console.log("\n=== MIGRATION 002 CONSTRAINTS ===");

  const constraints = await client.query(`
    SELECT
      tc.table_name,
      tc.constraint_type,
      tc.constraint_name
    FROM information_schema.table_constraints tc
    WHERE tc.table_schema = 'public'
      AND tc.table_name IN (
        'projects',
        'project_members',
        'tasks',
        'task_dependencies'
      )
    ORDER BY
      tc.table_name,
      tc.constraint_type,
      tc.constraint_name;
  `);

  console.table(constraints.rows);

} catch (error) {
console.error("Verification failed:", error.message);
process.exitCode = 1;
} finally {
await client.end();
}
