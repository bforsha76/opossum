import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
const backupPath = path.join(
  os.homedir(),
  "Downloads",
  "opossum-workspace-projects-backup.json"
);

console.log("==================================");
console.log("OPOSSUM CORE - PROJECT MIGRATION");
console.log("==================================");

console.log("\nLoading browser backup...");

if (!fs.existsSync(backupPath)) {
  throw new Error(`Backup file not found: ${backupPath}`);
}

const projects = JSON.parse(
  fs.readFileSync(backupPath, "utf8")
);

if (!Array.isArray(projects)) {
  throw new Error("Expected an array of projects.");
}

const tasks = projects.flatMap(
  (project) => project.tasks ?? []
);

const completedTasks = tasks.filter(
  (task) => task.completed === true
);
// ==========================================
// MIGRATION DATA VALIDATION
// ==========================================

const expectedProjects = 4;
const expectedTasks = 16;
const expectedCompletedTasks = 3;

const allowedProjectStatuses = new Set([
  "Planning",
  "Active"
]);

const allowedTaskPriorities = new Set([
  "Normal",
  "High"
]);

const allIds = new Set();

function registerId(id, label) {
  if (typeof id !== "string" || !id.trim()) {
    throw new Error(`${label} has an invalid ID.`);
  }

  if (allIds.has(id)) {
    throw new Error(`Duplicate legacy ID detected: ${id}`);
  }

  allIds.add(id);
}

if (projects.length !== expectedProjects) {
  throw new Error("Unexpected project count.");
}

if (tasks.length !== expectedTasks) {
  throw new Error("Unexpected task count.");
}

if (completedTasks.length !== expectedCompletedTasks) {
  throw new Error("Unexpected completed task count.");
}

for (const project of projects) {
  registerId(project.id, "Project");

  if (
    typeof project.name !== "string" ||
    !project.name.trim()
  ) {
    throw new Error("Project has an invalid name.");
  }

  if (!allowedProjectStatuses.has(project.status)) {
    throw new Error(
      `Unexpected project status: ${project.status}`
    );
  }

  if (!Array.isArray(project.tasks)) {
    throw new Error(
      `Project ${project.id} has an invalid tasks array.`
    );
  }

  for (const task of project.tasks) {
    registerId(task.id, "Task");

    if (
      typeof task.title !== "string" ||
      !task.title.trim()
    ) {
      throw new Error("Task has an invalid title.");
    }

    if (!allowedTaskPriorities.has(task.priority)) {
      throw new Error(
        `Unexpected task priority: ${task.priority}`
      );
    }

    if (typeof task.completed !== "boolean") {
      throw new Error(
        `Task ${task.id} has an invalid completion value.`
      );
    }

    if (
      !Number.isInteger(task.sequence) ||
      task.sequence < 0
    ) {
      throw new Error(
        `Task ${task.id} has an invalid sequence.`
      );
    }
  }
}

console.log("\nDATA VALIDATION: PASSED");
console.log(`Unique legacy IDs: ${allIds.size}`);
// ==========================================
// PERMANENT UUID MAPPING
// ==========================================

const mappingPath = path.join(
  path.dirname(backupPath),
  "opossum-project-id-mappings.json"
);

let mappings;

if (fs.existsSync(mappingPath)) {
  mappings = JSON.parse(
    fs.readFileSync(mappingPath, "utf8")
  );

  console.log("\nExisting UUID mapping file loaded.");
} else {
  mappings = {
    sourceSystem: "browser_localstorage_v1",
    projects: {},
    tasks: {}
  };

  for (const project of projects) {
    mappings.projects[project.id] = randomUUID();

    for (const task of project.tasks) {
      mappings.tasks[task.id] = randomUUID();
    }
  }

  fs.writeFileSync(
    mappingPath,
    JSON.stringify(mappings, null, 2),
    { encoding: "utf8", flag: "wx" }
  );

  console.log("\nPermanent UUID mapping file created.");
}

console.log(
  `Project UUID mappings: ${Object.keys(mappings.projects).length}`
);

console.log(
  `Task UUID mappings: ${Object.keys(mappings.tasks).length}`
);

// ==========================================
// PERMANENT UUID MAPPING VALIDATION
// ==========================================

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

if (mappings.sourceSystem !== "browser_localstorage_v1") {
  throw new Error("Unexpected mapping source system.");
}

if (
  !mappings.projects ||
  !mappings.tasks ||
  typeof mappings.projects !== "object" ||
  typeof mappings.tasks !== "object" ||
  Array.isArray(mappings.projects) ||
  Array.isArray(mappings.tasks)
) {
  throw new Error("Invalid UUID mapping structure.");
}

const expectedProjectIds = new Set(
  projects.map((project) => project.id)
);

const expectedTaskIds = new Set(
  tasks.map((task) => task.id)
);

const mappedProjectIds = Object.keys(mappings.projects);
const mappedTaskIds = Object.keys(mappings.tasks);

if (
  mappedProjectIds.length !== expectedProjectIds.size ||
  mappedTaskIds.length !== expectedTaskIds.size
) {
  throw new Error("UUID mapping count mismatch.");
}

const permanentIds = new Set();

for (const [legacyId, uuid] of [
  ...Object.entries(mappings.projects),
  ...Object.entries(mappings.tasks)
]) {
  if (
    !expectedProjectIds.has(legacyId) &&
    !expectedTaskIds.has(legacyId)
  ) {
    throw new Error(`Unexpected legacy mapping: ${legacyId}`);
  }

  if (typeof uuid !== "string" || !uuidPattern.test(uuid)) {
    throw new Error(`Invalid permanent UUID for ${legacyId}`);
  }

  if (permanentIds.has(uuid.toLowerCase())) {
    throw new Error(`Duplicate permanent UUID: ${uuid}`);
  }

  permanentIds.add(uuid.toLowerCase());
}

for (const legacyId of expectedProjectIds) {
  if (!Object.hasOwn(mappings.projects, legacyId)) {
    throw new Error(`Missing project mapping: ${legacyId}`);
  }
}

for (const legacyId of expectedTaskIds) {
  if (!Object.hasOwn(mappings.tasks, legacyId)) {
    throw new Error(`Missing task mapping: ${legacyId}`);
  }
}

console.log("\nUUID MAPPING VALIDATION: PASSED");
console.log(`Unique permanent UUIDs: ${permanentIds.size}`);
console.log(`Projects loaded: ${projects.length}`);
console.log(`Tasks loaded: ${tasks.length}`);
console.log(`Completed tasks: ${completedTasks.length}`);

console.log("\nMODE: READ-ONLY PREPARATION");
console.log("No database connection established.");
console.log("No records imported.");