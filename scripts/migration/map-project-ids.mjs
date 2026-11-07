import fs from "node:fs";
import { randomUUID } from "node:crypto";

const backupPath = process.argv[2];

if (!backupPath) {
  console.error("Usage: node map-project-ids.mjs <backup-file>");
  process.exit(1);
}

try {
  const parsed = JSON.parse(
    fs.readFileSync(backupPath, "utf8")
  );

  const projects = Array.isArray(parsed)
    ? parsed
    : parsed?.data;

  if (!Array.isArray(projects)) {
    throw new Error("Invalid project backup format.");
  }

  const projectMap = new Map();
  const taskMap = new Map();
  const generatedIds = new Set();

  let taskCount = 0;

  function generateUniqueId() {
    let id;

    do {
      id = randomUUID();
    } while (generatedIds.has(id));

    generatedIds.add(id);
    return id;
  }

  // Map projects first.
  for (const project of projects) {
    if (
      typeof project.id !== "string" ||
      !project.id.trim() ||
      projectMap.has(project.id) ||
      !Array.isArray(project.tasks)
    ) {
      throw new Error("Invalid or duplicate project record.");
    }

    projectMap.set(project.id, generateUniqueId());
  }

  // Map tasks and preserve parent relationships.
  for (const project of projects) {
    const newProjectId = projectMap.get(project.id);

    for (const task of project.tasks) {
      if (
        typeof task.id !== "string" ||
        !task.id.trim() ||
        taskMap.has(task.id)
      ) {
        throw new Error("Invalid or duplicate task record.");
      }

      const newTaskId = generateUniqueId();

      taskMap.set(task.id, {
        newTaskId,
        newProjectId
      });

      taskCount++;
    }
  }

  const expectedCount = projects.length + taskCount;

  if (generatedIds.size !== expectedCount) {
    throw new Error("Generated UUID count mismatch.");
  }

  for (const task of taskMap.values()) {
    if (!generatedIds.has(task.newProjectId)) {
      throw new Error("Broken project-task relationship.");
    }
  }

  console.log("\nOPOSSUM CORE ID MAPPING DRY RUN");
  console.log("--------------------------------");
  console.log("Projects mapped:", projectMap.size);
  console.log("Tasks mapped:", taskMap.size);
  console.log("Unique UUIDs generated:", generatedIds.size);
  console.log("Task relationships verified:", taskCount);
  console.log("Mapping issues:", 0);
  console.log("\nRESULT: PASS");
  console.log("No files or database records were modified.");

} catch (error) {
  console.error("\nMAPPING FAILED:", error.message);
  process.exitCode = 1;
}