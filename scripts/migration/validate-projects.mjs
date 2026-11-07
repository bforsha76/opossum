import fs from "node:fs";

const backupPath = process.argv[2];

if (!backupPath) {
  console.error("Usage: node validate-projects.mjs <backup-file>");
  process.exit(1);
}

try {
  const raw = fs.readFileSync(backupPath, "utf8");
  const parsed = JSON.parse(raw);

  const projects = Array.isArray(parsed)
    ? parsed
    : parsed?.data;

  if (!Array.isArray(projects)) {
    throw new Error("Backup does not contain a projects array.");
  }

  const projectIds = new Set();
  const taskIds = new Set();
  const issues = [];

  let taskCount = 0;
  let completedCount = 0;

  projects.forEach((project, projectIndex) => {
    const location = `Project ${projectIndex + 1}`;

    if (
      typeof project.id !== "string" ||
      !project.id.trim()
    ) {
      issues.push(`${location}: Invalid project ID`);
    } else if (projectIds.has(project.id)) {
      issues.push(`${location}: Duplicate project ID`);
    } else {
      projectIds.add(project.id);
    }

    if (
      typeof project.name !== "string" ||
      !project.name.trim()
    ) {
      issues.push(`${location}: Missing project name`);
    }

    if (!["Planning", "Active"].includes(project.status)) {
      issues.push(`${location}: Unexpected project status`);
    }

    if (!Array.isArray(project.tasks)) {
      issues.push(`${location}: Invalid tasks array`);
      return;
    }

    project.tasks.forEach((task, taskIndex) => {
      taskCount++;

      const taskLocation =
        `${location}, Task ${taskIndex + 1}`;

      if (
        typeof task.id !== "string" ||
        !task.id.trim()
      ) {
        issues.push(`${taskLocation}: Invalid task ID`);
      } else if (taskIds.has(task.id)) {
        issues.push(`${taskLocation}: Duplicate task ID`);
      } else {
        taskIds.add(task.id);
      }

      if (
        typeof task.title !== "string" ||
        !task.title.trim()
      ) {
        issues.push(`${taskLocation}: Missing title`);
      }

      if (typeof task.completed !== "boolean") {
        issues.push(`${taskLocation}: Invalid completion state`);
      } else if (task.completed) {
        completedCount++;
      }

      if (!["Normal", "High"].includes(task.priority)) {
        issues.push(`${taskLocation}: Unexpected priority`);
      }

      if (
        !Number.isInteger(task.sequence) ||
        task.sequence < 0
      ) {
        issues.push(`${taskLocation}: Invalid sequence`);
      }
    });
  });

  console.log("\nOPOSSUM CORE MIGRATION VALIDATION");
  console.log("--------------------------------");
  console.log("Projects:", projects.length);
  console.log("Tasks:", taskCount);
  console.log("Completed Tasks:", completedCount);
  console.log("Validation Issues:", issues.length);

  if (issues.length > 0) {
    console.log("\nISSUES:");
    issues.forEach(issue => console.log("-", issue));
    process.exitCode = 1;
  } else {
    console.log("\nRESULT: PASS");
    console.log("Backup is structurally valid.");
    console.log("No database changes were made.");
  }
} catch (error) {
  console.error("\nVALIDATION FAILED:", error.message);
  process.exitCode = 1;
}