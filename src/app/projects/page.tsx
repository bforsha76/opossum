"use client";
const DEVELOPMENT_WORKSPACE_ID =
  "5f1aa8d6-b11a-48f9-a540-608f74e65a49";
  import { useSearchParams } from "next/navigation";
import ProjectTasks from "@/components/projects/ProjectTasks";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  migrateLegacyKnowledgeProjectRelationships,
  loadRelationships,
} from "@/lib/relationshipStore";

import type { OpossumRelationship } from "@/types/relationships";
type TaskPriority = "Urgent" | "High" | "Normal" | "Low";

type Task = {
  id: string;
  title: string;
  completed: boolean;
  priority: TaskPriority;
  sequence: number;
  dueDate: string | null;
};
type DatabaseTaskForWorkspace = {
  id: string;
  title: string;
  status: string;
  priority: string;
  sort_order: number | null;
  due_date: string | null;
};
function convertDatabaseTask(
  task: DatabaseTaskForWorkspace
): Task {
  const priorityMap: Record<string, TaskPriority> = {
    low: "Low",
    normal: "Normal",
    high: "High",
    urgent: "Urgent",
  };

  return {
    id: task.id,
    title: task.title,
    completed: task.status === "completed",
    priority: priorityMap[task.priority] ?? "Normal",
    sequence: task.sort_order ?? 0,
    dueDate: task.due_date ?? null,
  };
}

type Project = {
  id: string;
  name: string;
  description: string;
  status: "Planning" | "Active" | "On Hold" | "Completed" | "Cancelled";
  priority?: "low" | "normal" | "high" | "urgent";
  tasks: Task[];
};type WorkflowStage = "planning" | "design" | "execution" | "review" | "completed";
type DatabaseProject = {
  id: string;
  reference_number: string;
  name: string;
  description: string | null;
  status: "planning" | "active" | "on_hold" | "completed" | "cancelled";
  priority: string;
  workflow_stage: WorkflowStage;
  lifecycle_status: string;
  owner_user_id: string;
  created_at: string;
  updated_at: string;
};
function convertDatabaseProject(
  project: DatabaseProject,
  tasks: Task[]
): Project {
  const statusMap: Record<
    DatabaseProject["status"],
    Project["status"]
  > = {
    planning: "Planning",
    active: "Active",
    on_hold: "On Hold",
    completed: "Completed",
    cancelled: "Cancelled",
  };

 return {
  id: project.id,
  name: project.name,
  description: project.description ?? "",
  status: statusMap[project.status],
  priority: project.priority as Project["priority"],
  tasks,
};
}
type RelatedKnowledge = {
  id: string;
  title: string;
  projectIds: string[];
};

export default function ProjectsPage() {
  const [portfolioView, setPortfolioView] = useState<"board" | "table">("board");
  const [portfolioSearch, setPortfolioSearch] = useState("");
  const [portfolioPriority, setPortfolioPriority] = useState("all");
  const [postgresWorkspaceProjects, setPostgresWorkspaceProjects] =
  useState<Project[]>([]);

const [postgresWorkspaceLoading, setPostgresWorkspaceLoading] =
  useState(false);

const [postgresWorkspaceError, setPostgresWorkspaceError] =
  useState<string | null>(null);
 useEffect(() => {
  const controller = new AbortController();

  async function loadPostgresWorkspace() {
    setPostgresWorkspaceLoading(true);
    setPostgresWorkspaceError(null);

    try {
      const workspaceId = DEVELOPMENT_WORKSPACE_ID;
        "5f1aa8d6-b11a-48f9-a540-608f74e65a49";

      const projectResponse = await fetch(
        `/api/projects?workspaceId=${workspaceId}`,
        {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        }
      );

      if (!projectResponse.ok) {
        throw new Error("Unable to load PostgreSQL projects.");
      }

      const projectData: {
        projects: DatabaseProject[];
      } = await projectResponse.json();

      const convertedProjects = await Promise.all(
        projectData.projects.map(async (project) => {
          const taskResponse = await fetch(
            `/api/tasks?workspaceId=${workspaceId}&projectId=${project.id}`,
            {
              credentials: "same-origin",
              cache: "no-store",
              signal: controller.signal,
            }
          );

          if (!taskResponse.ok) {
            throw new Error(
              `Unable to load tasks for ${project.name}.`
            );
          }

          const taskData: {
            tasks: DatabaseTaskForWorkspace[];
          } = await taskResponse.json();

          const tasks = taskData.tasks
       .map(convertDatabaseTask)
.sort((a, b) => a.sequence - b.sequence)
.map((task, index) => ({
  ...task,
  sequence: index + 1,
}));

          return convertDatabaseProject(project, tasks);
        })
      );


        setPostgresWorkspaceProjects(convertedProjects);
        console.table(
  convertedProjects.map((project) => ({
    Project: project.name,
    Status: project.status,
    Tasks: project.tasks.length,
    Completed: project.tasks.filter((task) => task.completed).length,
    Progress:
      project.tasks.length === 0
        ? "0%"
        : `${Math.round(
            (project.tasks.filter((task) => task.completed).length /
              project.tasks.length) *
              100
          )}%`,
  }))
);

    } catch (error) {
      if (controller.signal.aborted) return;

      setPostgresWorkspaceError(
        error instanceof Error
          ? error.message
          : "Unable to load PostgreSQL workspace."
      );
    } finally {
      if (!controller.signal.aborted) {
        setPostgresWorkspaceLoading(false);
      }
    }
  }

  void loadPostgresWorkspace();

  return () => controller.abort();
}, []);
  const [databaseProjects, setDatabaseProjects] = useState<DatabaseProject[]>([]);
  const [movingProjectId, setMovingProjectId] = useState<string | null>(null);
  const [draggedProjectId, setDraggedProjectId] = useState<string | null>(null);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
const [databaseProjectsLoading, setDatabaseProjectsLoading] = useState(false);
const [databaseProjectsError, setDatabaseProjectsError] = useState<string | null>(null);
const [selectedDatabaseProjectId, setSelectedDatabaseProjectId] =
  useState<string | null>(null);
 const [editingDatabaseProject, setEditingDatabaseProject] =
  useState(false);

const [editProjectName, setEditProjectName] = useState("");
const [editProjectDescription, setEditProjectDescription] = useState("");

const [editProjectStatus, setEditProjectStatus] =
  useState<DatabaseProject["status"]>("planning");

const [editProjectPriority, setEditProjectPriority] =
  useState("normal");

const [savingDatabaseProject, setSavingDatabaseProject] =
  useState(false);

const [editDatabaseProjectError, setEditDatabaseProjectError] =
  useState<string | null>(null);
const selectedDatabaseProject =
  databaseProjects.find(
    (project) => project.id === selectedDatabaseProjectId
  ) ?? null;
 const workspaceProjects = databaseProjects.map((project) => ({
  ...project,
  displayStatus:
    project.status === "on_hold"
      ? "On Hold"
      : project.status.charAt(0).toUpperCase() +
        project.status.slice(1),
}));
useEffect(() => {
  const controller = new AbortController();

  async function loadDatabaseProjects() {
    setDatabaseProjectsLoading(true);
    setDatabaseProjectsError(null);

    try {
    const workspaceId = DEVELOPMENT_WORKSPACE_ID;

      const response = await fetch(
        `/api/projects?workspaceId=${workspaceId}`,
        {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        }
      );

      if (!response.ok) {
        throw new Error(
          `Unable to load database projects (HTTP ${response.status}).`
        );
      }

      const data: {
        projects: DatabaseProject[];
      } = await response.json();

      if (!Array.isArray(data.projects)) {
        throw new Error("Invalid projects response.");
      }

      setDatabaseProjects(data.projects);
    } catch (error) {
      if (controller.signal.aborted) return;

      setDatabaseProjectsError(
        error instanceof Error
          ? error.message
          : "Unable to load database projects."
      );
    } finally {
      if (!controller.signal.aborted) {
        setDatabaseProjectsLoading(false);
      }
    }
  }

  void loadDatabaseProjects();

  return () => controller.abort();
}, []);
const [knowledgeRecords, setKnowledgeRecords] = useState<RelatedKnowledge[]>([]);

const [relationships, setRelationships] = useState<OpossumRelationship[]>([]);
const [name, setName] = useState("");
const [description, setDescription] = useState("");

const [showForm, setShowForm] = useState(false);
  const [quickTaskRequested, setQuickTaskRequested] = useState(false);

const [creatingProject, setCreatingProject] = useState(false);

const [createProjectError, setCreateProjectError] =
  useState<string | null>(null);

const [selectedProjectId, setSelectedProjectId] =
  useState<string | null>(null);

const [newTask, setNewTask] = useState("");

const [newTaskPriority, setNewTaskPriority] =
  useState<TaskPriority>("Normal");
const [newTaskDueDate, setNewTaskDueDate] = useState("");
useEffect(() => {
  const params = new URLSearchParams(window.location.search);

  if (params.get("action") === "new-project") {
    setShowForm(true);
  }
  if (params.get("action") === "new-task") {
    setQuickTaskRequested(true);
    window.setTimeout(() => {
      document.getElementById("project-workspace")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
  }
}, []);
const [taskSortMode, setTaskSortMode] =
  useState<"sequence" | "priority">("sequence");

useEffect(() => {
// Migrate existing Knowledge-to-Projects links.
try {
  const addedCount =
    migrateLegacyKnowledgeProjectRelationships();

  if (addedCount > 0) {
    console.info(
      `Opossum migrated ${addedCount} Knowledge-to-Projects relationships.`
    );
  }
} catch (error) {
  console.error(
    "Could not migrate Knowledge-to-Projects relationships:",
    error
  );
}
// Load the shared relationship store.
Promise.resolve().then(() => {
  try {
    setRelationships(loadRelationships());
  } catch (error) {
    console.error(
      "Could not load shared Opossum relationships:",
      error
    );

    setRelationships([]);
  }
});
  // Load Knowledge records.
  try {
    const savedKnowledge = localStorage.getItem("opossum-knowledge-v1");

   if (!savedKnowledge) {
  Promise.resolve().then(() => {
    setKnowledgeRecords([]);
  });
} else {
      const parsedKnowledge: unknown = JSON.parse(savedKnowledge);

      if (Array.isArray(parsedKnowledge)) {
        const validRecords = parsedKnowledge
          .filter(
            (
              record: unknown
            ): record is {
              id: string;
              title: string;
              projectIds?: unknown;
            } =>
              typeof record === "object" &&
              record !== null &&
              "id" in record &&
              typeof record.id === "string" &&
              "title" in record &&
              typeof record.title === "string"
          )
          .map((record) => ({
            id: record.id,
            title: record.title,
            projectIds: Array.isArray(record.projectIds)
              ? record.projectIds.filter(
                  (projectId: unknown): projectId is string =>
                    typeof projectId === "string"
                )
              : [],
          }));

          Promise.resolve().then(() => {
          setKnowledgeRecords(validRecords);
        });
      } else {
        Promise.resolve().then(() => {
          setKnowledgeRecords([]);
        });
      }
    }
  } catch (error) {
    console.error("Could not load Opossum Knowledge records:", error);

    Promise.resolve().then(() => {
      setKnowledgeRecords([]);
    });
  }

}, []);

async function createProject(event: React.FormEvent<HTMLFormElement>) {
  event.preventDefault();

  if (!name.trim() || creatingProject) return;

  setCreatingProject(true);
  setCreateProjectError(null);

  try {
    const workspaceId = DEVELOPMENT_WORKSPACE_ID;

    const response = await fetch("/api/projects", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workspaceId,
        name: name.trim(),
        description: description.trim(),
      }),
    });

    const data: {
      message?: string;
      error?: string;
      project?: DatabaseProject;
    } = await response.json();

    if (!response.ok || !data.project) {
      throw new Error(data.error || "Unable to create project.");
    }

    // Add the new database project to the database-only list.
    setDatabaseProjects((current) => [
      data.project!,
      ...current.filter((project) => project.id !== data.project!.id),
    ]);

    setName("");
    setDescription("");
    setShowForm(false);

    // Do not add this project to the browser-storage array.
    // Database projects will eventually have their own detail editor.
  } catch (error) {
    setCreateProjectError(
      error instanceof Error
        ? error.message
        : "Unable to create project."
    );
  } finally {
    setCreatingProject(false);
  }
}

 async function changeStatus(
  projectId: string,
  status: Project["status"]
) {
  const project = postgresWorkspaceProjects.find(
    (item) => item.id === projectId
  );

  if (!project) {
    alert("Project not found.");
    return;
  }

  if (!project.priority) {
    alert("Project priority is missing. Status was not changed.");
    return;
  }

  const statusMap: Record<Project["status"], string> = {
    Planning: "planning",
    Active: "active",
    "On Hold": "on_hold",
    Completed: "completed",
    Cancelled: "cancelled",
  };

  try {
    const response = await fetch("/api/projects", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workspaceId: DEVELOPMENT_WORKSPACE_ID,
        projectId,
        name: project.name,
        description: project.description,
        status: statusMap[status],
        priority: project.priority,
      }),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.error || "Unable to update project status."
      );
    }

    setPostgresWorkspaceProjects((current) =>
      current.map((item) =>
        item.id === projectId
          ? { ...item, status }
          : item
      )
    );
  } catch (error) {
    console.error("Unable to update project status:", error);

    alert(
      error instanceof Error
        ? error.message
        : "Unable to update project status."
    );
  }
}

async function addTask(event: React.FormEvent<HTMLFormElement>) {
  event.preventDefault();

  if (!newTask.trim() || !selectedProjectId) return;

  const project = postgresWorkspaceProjects.find(
    (item) => item.id === selectedProjectId
  );

  if (!project) {
    alert("Selected project not found.");
    return;
  }

 const workspaceId = DEVELOPMENT_WORKSPACE_ID;

  const title = newTask.trim();

  try {
    const response = await fetch("/api/tasks", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
body: JSON.stringify({
  workspaceId,
  projectId: selectedProjectId,
  title,
  description: null,
  status: "not_started",
  priority: newTaskPriority.toLowerCase(),
  dueDate: newTaskDueDate || null,
}),    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error ?? `Unable to create task. HTTP ${response.status}`
      );
    }

    // Retrieve the saved tasks to preserve database IDs and ordering.
    const tasksResponse = await fetch(
      `/api/tasks?workspaceId=${workspaceId}&projectId=${selectedProjectId}`,
      {
        credentials: "same-origin",
        cache: "no-store",
      }
    );

    if (!tasksResponse.ok) {
      throw new Error(
        "Task was created, but the updated task list could not be loaded."
      );
    }

    const tasksData: {
      tasks: DatabaseTaskForWorkspace[];
    } = await tasksResponse.json();

    const updatedTasks = tasksData.tasks
   .map(convertDatabaseTask)
.sort((a, b) => a.sequence - b.sequence)
.map((task, index) => ({
  ...task,
  sequence: index + 1,
}));

    setPostgresWorkspaceProjects((current) =>
      current.map((item) =>
        item.id === selectedProjectId
          ? {
              ...item,
              tasks: updatedTasks,
            }
          : item
      )
    );

    setNewTask("");
    setNewTaskPriority("Normal");
    setNewTaskDueDate("");

    console.log("Task created successfully in PostgreSQL.");
  } catch (error) {
    console.error("Task creation failed:", error);

    alert(
      error instanceof Error
        ? error.message
        : "Unable to create task."
    );
  }
}
async function changeTaskDueDate(
  projectId: string,
  taskId: string,
  dueDate: string
) {
  const project = postgresWorkspaceProjects.find(
    (item) => item.id === projectId
  );

  const task = project?.tasks.find(
    (item) => item.id === taskId
  );

  if (!task) {
    alert("Task not found.");
    return;
  }

  try {
    const response = await fetch("/api/tasks", {
      method: "PATCH",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workspaceId: DEVELOPMENT_WORKSPACE_ID,
        taskId,
        title: task.title,
        status: task.completed ? "completed" : "not_started",
        priority: task.priority.toLowerCase(),
        dueDate: dueDate || null,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error || "Unable to update task due date."
      );
    }

    setPostgresWorkspaceProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              tasks: project.tasks.map((existingTask) =>
                existingTask.id === taskId
                  ? {
                      ...existingTask,
                      dueDate: dueDate || null,
                    }
                  : existingTask
              ),
            }
          : project
      )
    );

    console.log("Task due date updated in PostgreSQL.");
  } catch (error) {
    console.error("Unable to update task due date:", error);

    alert(
      error instanceof Error
        ? error.message
        : "Unable to update task due date."
    );
  }
}
async function changeTaskPriority(
  projectId: string,
  taskId: string,
  priority: TaskPriority
) {
  const workspaceId = DEVELOPMENT_WORKSPACE_ID;

  const project = postgresWorkspaceProjects.find(
    (item) => item.id === projectId
  );

  const task = project?.tasks.find(
    (item) => item.id === taskId
  );

  if (!task) {
    console.error("Task not found.");
    return;
  }

  try {
    const response = await fetch("/api/tasks", {
      method: "PATCH",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workspaceId,
        taskId,
        title: task.title,
        status: task.completed ? "completed" : "not_started",
        priority: priority.toLowerCase(),
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();

      throw new Error(
        `Unable to update task priority. HTTP ${response.status}: ${errorText}`
      );
    }

    setPostgresWorkspaceProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              tasks: project.tasks.map((existingTask) =>
                existingTask.id === taskId
                  ? { ...existingTask, priority }
                  : existingTask
              ),
            }
          : project
      )
    );

    console.log("Task priority updated in PostgreSQL.");
  } catch (error) {
    console.error("Task priority update failed:", error);

    alert(
      error instanceof Error
        ? error.message
        : "Unable to update task priority."
    );
  }
}

async function moveTask(
  projectId: string,
  taskId: string,
  direction: -1 | 1
) {
  try {
    const response = await fetch("/api/tasks/reorder", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workspaceId: "5f1aa8d6-b11a-48f9-a540-608f74e65a49",
        projectId,
        taskId,
        direction,
      }),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Unable to reorder task.");
    }

    // Update the PostgreSQL-backed workspace state.
    setPostgresWorkspaceProjects((current) =>
      current.map((project) => {
        if (project.id !== projectId) {
          return project;
        }

        const orderById = new Map<string, number>(
          result.tasks.map(
            (task: { id: string; sort_order: number }) => [
              task.id,
              task.sort_order,
            ]
          )
        );

        return {
          ...project,
          tasks: project.tasks
            .map((task) => ({
              ...task,
              sequence: orderById.get(task.id) ?? task.sequence,
            }))
            .sort((a, b) => a.sequence - b.sequence),
        };
      })
    );
  } catch (error) {
    console.error("Unable to reorder task:", error);
    alert(
      error instanceof Error
        ? error.message
        : "Unable to reorder task."
    );
  }
}
async function toggleTask(projectId: string, taskId: string) {
  const project = postgresWorkspaceProjects.find(
    (item) => item.id === projectId
  );

  if (!project) {
    console.error("Project not found.");
    return;
  }

  const task = project.tasks.find(
    (item) => item.id === taskId
  );

  if (!task) {
    console.error("Task not found.");
    return;
  }

 const workspaceId = DEVELOPMENT_WORKSPACE_ID;

  const newCompleted = !task.completed;

  try {
    const response = await fetch("/api/tasks", {
      method: "PATCH",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
     body: JSON.stringify({
  workspaceId,
  taskId,
  title: task.title,
  status: newCompleted ? "completed" : "not_started",
  priority: task.priority.toLowerCase(),
}),
    });

    if (!response.ok) {
      throw new Error(
        `Unable to update task. HTTP ${response.status}`
      );
    }

    setPostgresWorkspaceProjects((current) =>
      current.map((item) =>
        item.id === projectId
          ? {
              ...item,
              tasks: item.tasks.map((existingTask) =>
                existingTask.id === taskId
                  ? {
                      ...existingTask,
                      completed: newCompleted,
                    }
                  : existingTask
              ),
            }
          : item
      )
    );

    console.log("Task completion saved to PostgreSQL.");
  } catch (error) {
    console.error("Task update failed:", error);
    alert("Unable to save task completion. Please try again.");
  }
}
const displayedProjects = postgresWorkspaceProjects;

const selectedProject = displayedProjects.find(
  (project) => project.id === selectedProjectId
);
  const taskPriorityRank: Record<TaskPriority, number> = {
  Urgent: 0,
  High: 1,
  Normal: 2,
  Low: 3,
};

const visibleTasks = selectedProject
  ? [...selectedProject.tasks].sort((a, b) => {
      if (taskSortMode === "priority") {
        return (
          taskPriorityRank[a.priority] -
            taskPriorityRank[b.priority] ||
          Number(a.completed) - Number(b.completed) ||
          a.sequence - b.sequence
        );
      }

      return a.sequence - b.sequence;
    })
  : [];

const activeCount = displayedProjects.filter(
  (project) => project.status === "Active"
).length;

const completedCount = displayedProjects.filter(
  (project) => project.status === "Completed"
).length;
  const portfolioProjects = databaseProjects.filter((project) => {
    const search = portfolioSearch.trim().toLowerCase();
    return (portfolioPriority === "all" || project.priority === portfolioPriority) &&
      (!search || `${project.name} ${project.reference_number} ${project.description ?? ""}`.toLowerCase().includes(search));
  });
  const stageDefinitions: { key: WorkflowStage; label: string; caption: string }[] = [
    { key: "planning", label: "Planning", caption: "Scoping and preparation" },
    { key: "design", label: "Design", caption: "Concepts and approvals" },
    { key: "execution", label: "Execution", caption: "Active project delivery" },
    { key: "review", label: "Review", caption: "Validation and handoff" },
    { key: "completed", label: "Completed", caption: "Workflow finished" },
  ];
  function portfolioStage(project: DatabaseProject): WorkflowStage {
    return stageDefinitions.some((stage) => stage.key === project.workflow_stage)
      ? project.workflow_stage : "planning";
  }
  async function moveProjectStage(projectId: string, nextStage: WorkflowStage) {
    const project = databaseProjects.find((item) => item.id === projectId);
    if (!project || movingProjectId || portfolioStage(project) === nextStage) return;
    setMovingProjectId(projectId);
    setWorkflowError(null);
    try {
      const response = await fetch("/api/projects", {
        method: "PATCH", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: DEVELOPMENT_WORKSPACE_ID, projectId, workflowStage: nextStage }),
      });
      const data = await response.json();
      if (!response.ok || !data.project) throw new Error(data.error || "Unable to move project.");
      setDatabaseProjects((current) => current.map((item) => item.id === projectId ? { ...item, workflow_stage: data.project.workflow_stage } : item));
    } catch (error) {
      setWorkflowError(error instanceof Error ? error.message : "Unable to move project.");
    } finally {
      setMovingProjectId(null);
      setDraggedProjectId(null);
    }
  }
  const projectTaskMap = new Map(postgresWorkspaceProjects.map((project) => [project.id, project.tasks]));
  const attentionCount = databaseProjects.filter((project) => project.status === "on_hold" || project.priority === "urgent").length;
  const activePortfolioCount = databaseProjects.filter((project) => project.status === "active").length;
  const completedPortfolioCount = databaseProjects.filter((project) => portfolioStage(project) === "completed").length;
  const todayISO = new Date().toLocaleDateString("sv-SE");
  const overduePortfolioCount = databaseProjects.filter((project) =>
    (projectTaskMap.get(project.id) ?? []).some((task) => !task.completed && task.dueDate && task.dueDate.slice(0, 10) < todayISO)
  ).length;
  const statusNames: Record<DatabaseProject["status"], string> = {
    planning: "Planning", active: "Active", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled",
  };
  const priorityColors: Record<string, string> = {
    urgent: "#FB7185", high: "#FBBF24", normal: "#93C5FD", low: "#94A3B8",
  };
  const projectCard = (project: DatabaseProject) => {
    const tasks = projectTaskMap.get(project.id) ?? [];
    const done = tasks.filter((task) => task.completed).length;
    const progress = tasks.length ? Math.round(done / tasks.length * 100) : 0;
    const overdue = tasks.filter((task) => !task.completed && task.dueDate && task.dueDate.slice(0, 10) < todayISO).length;
    return (
      <article key={project.id} draggable={movingProjectId === null} onDragStart={(event) => { event.dataTransfer.setData("text/plain", project.id); event.dataTransfer.effectAllowed = "move"; setDraggedProjectId(project.id); }} onDragEnd={() => setDraggedProjectId(null)} className="group rounded-2xl border border-[#365B80] bg-[#193653] p-4 shadow-[0_8px_20px_rgba(0,0,0,0.18)] transition-[background-color,border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-[#60A5FA] hover:bg-[#1D3D5D] hover:shadow-[0_0_0_1px_rgba(96,165,250,0.18),0_0_22px_rgba(96,165,250,0.17),0_12px_24px_rgba(0,0,0,0.22)] focus-within:border-[#60A5FA] focus-within:shadow-[0_0_0_1px_rgba(96,165,250,0.16),0_0_18px_rgba(96,165,250,0.12)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-[0.13em] text-[#82B9F5]">{project.reference_number}</span>
          <span className="rounded-full border px-2 py-1 text-[10px] font-bold uppercase tracking-wide" style={{ color: priorityColors[project.priority] ?? "#93C5FD", borderColor: `${priorityColors[project.priority] ?? "#93C5FD"}55`, backgroundColor: `${priorityColors[project.priority] ?? "#93C5FD"}14` }}>{project.priority}</span>
        </div>
        <h3 className="mt-3 break-words text-base font-semibold text-[#EDF5FF]">{project.name}</h3>
        <p className="mt-2 line-clamp-2 min-h-10 text-xs leading-5 text-[#9DB6CD]">{project.description || "No description provided."}</p>
        <div className="mt-4 flex items-center justify-between text-xs text-[#AFC7DC]"><span>{done} / {tasks.length} tasks</span><span className="font-semibold text-[#D8EBFF]">{progress}%</span></div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#29445F]"><div className="h-full rounded-full bg-[#60A5FA]" style={{ width: `${progress}%` }} /></div>
        <label className="mt-3 flex items-center justify-between gap-2 text-xs text-[#AFC7DC]">Move to stage
          <select aria-label={`Workflow stage for ${project.name}`} disabled={movingProjectId !== null} value={portfolioStage(project)} onChange={(event) => void moveProjectStage(project.id, event.target.value as WorkflowStage)} className="max-w-[155px] rounded-lg border border-[#355979] bg-[#0A1C30] px-2 py-2 text-xs text-[#D8EBFF] disabled:opacity-50">
            {stageDefinitions.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
          </select>
        </label>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#284663] pt-3">
          <span className="text-[11px] text-[#A7BFD4]">{statusNames[project.status]}{overdue > 0 ? ` · ${overdue} overdue` : ""}</span>
          <Link href={`/projects/${project.id}`} className="rounded-lg border border-[#477BAF] bg-[#1B446B] px-3 py-2 text-xs font-semibold text-[#D7ECFF] transition hover:bg-[#255987]">Open workspace →</Link>
        </div>
      </article>
    );
  };
  return (
    <main className="min-h-screen bg-[#071525] px-4 py-8 text-[#E8F2FF] sm:px-8">
      <div className="mx-auto max-w-[1600px]">
        <header className="flex flex-wrap items-center justify-between gap-5 border-b border-[#244A6A] pb-7">
          <div>
            <Link href="/" className="text-sm font-medium text-[#9FC9EC] hover:text-white">← Back to CORE</Link>
            <p className="mt-6 text-xs font-semibold uppercase tracking-[0.23em] text-[#60A5FA]">◈ OPOSSUM CORE / MODULE 01</p>
            <h1 className="mt-2 text-4xl font-semibold tracking-tight">Projects</h1>
            <p className="mt-3 text-sm text-[#A5BFD6]">Your portfolio, workflows, and project operations in one place.</p>
            <div className="mt-4 h-1 w-28 rounded-full bg-gradient-to-r from-[#60A5FA] to-transparent" />
          </div>
          <button type="button" onClick={() => { setShowForm(true); document.getElementById("legacy-project-tools")?.scrollIntoView({ behavior: "smooth" }); }} className="rounded-xl bg-[#60A5FA] px-5 py-3 text-sm font-bold text-[#071525] transition hover:bg-[#93C5FD]">+ New Project</button>
        </header>
        <section className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Portfolio metrics">
          {[
            { label: "Total projects", value: databaseProjects.length },
            { label: "Active projects", value: activePortfolioCount },
            { label: "Needs attention", value: attentionCount + overduePortfolioCount },
            { label: "Completed workflows", value: completedPortfolioCount },
          ].map((metric) => <div key={metric.label} className="rounded-2xl border border-[#294B6C] bg-[#10263E] p-5 shadow-[inset_0_3px_0_rgba(96,165,250,0.45)]"><p className="text-sm text-[#A9C3D9]">{metric.label}</p><p className="mt-3 text-3xl font-semibold text-white">{databaseProjectsLoading ? "…" : metric.value}</p></div>)}
        </section>
        <section className="mt-8 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#60A5FA]">Project portfolio</p><h2 className="mt-1 text-xl font-semibold">Workflow board</h2></div>
            <div className="inline-flex rounded-xl border border-[#355979] bg-[#0A1C30] p-1" role="group" aria-label="Portfolio view">
              <button type="button" onClick={() => setPortfolioView("board")} aria-pressed={portfolioView === "board"} className={`rounded-lg px-4 py-2 text-xs font-semibold ${portfolioView === "board" ? "bg-[#60A5FA] text-[#071525]" : "text-[#AAC6DF]"}`}>Board</button>
              <button type="button" onClick={() => setPortfolioView("table")} aria-pressed={portfolioView === "table"} className={`rounded-lg px-4 py-2 text-xs font-semibold ${portfolioView === "table" ? "bg-[#60A5FA] text-[#071525]" : "text-[#AAC6DF]"}`}>Table</button>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            <input aria-label="Search projects" value={portfolioSearch} onChange={(event) => setPortfolioSearch(event.target.value)} placeholder="Search projects or reference numbers…" className="min-w-0 flex-1 rounded-xl border border-[#355979] bg-[#112B45] px-4 py-3 text-sm text-white placeholder:text-[#8BAAC5] focus:border-[#60A5FA] focus:outline-none" />
            <select aria-label="Filter by priority" value={portfolioPriority} onChange={(event) => setPortfolioPriority(event.target.value)} className="rounded-xl border border-[#355979] bg-[#112B45] px-4 py-3 text-sm text-white"><option value="all">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select>
          </div>
          <p className="mt-4 rounded-lg border border-[#355979] bg-[#102A43] px-4 py-3 text-xs leading-5 text-[#AFC8DE]">Drag a project card to another column, or use its stage selector. Changes are saved in PostgreSQL. Workflow stage is independent of project status; milestone-driven suggestions will be added later.</p>
          {workflowError && <p role="alert" className="mt-4 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-sm text-rose-200">{workflowError}</p>}
          {databaseProjectsError ? <p role="alert" className="mt-5 text-sm text-[#FDA4AF]">{databaseProjectsError}</p> : databaseProjectsLoading ? <p className="mt-6 text-sm text-[#B5CEE4]">Loading projects…</p> : portfolioView === "board" ? (
            <div className="mt-6 grid gap-4 xl:grid-cols-5 md:grid-cols-2">
              {stageDefinitions.map((stage) => {
                const stageProjects = portfolioProjects.filter((project) => portfolioStage(project) === stage.key);
                return <section key={stage.key} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData("text/plain") || draggedProjectId; if (id) void moveProjectStage(id, stage.key); }} className={`min-w-0 rounded-2xl border bg-[#091C30] p-3 transition ${draggedProjectId ? "border-[#60A5FA]" : "border-[#284663]"}`}>
                  <div className="mb-4 border-b border-[#284663] px-1 pb-3"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold text-[#E5F1FF]">{stage.label}</h3><span className="rounded-full bg-[#1C3C5B] px-2 py-1 text-xs text-[#B6D5F1]">{stageProjects.length}</span></div><p className="mt-1 text-[11px] text-[#88A9C5]">{stage.caption}</p></div>
                  <div className="space-y-3">{stageProjects.length ? stageProjects.map(projectCard) : <p className="rounded-xl border border-dashed border-[#2C4B69] px-3 py-8 text-center text-xs text-[#7799B6]">No projects</p>}</div>
                </section>;
              })}
            </div>
          ) : (
            <div className="mt-6 overflow-x-auto rounded-xl border border-[#284663]"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-[#142E49] text-xs uppercase tracking-wider text-[#A7C7E2]"><tr><th className="p-4">Project</th><th className="p-4">Stage</th><th className="p-4">Status</th><th className="p-4">Priority</th><th className="p-4">Progress</th><th className="p-4">Workspace</th></tr></thead><tbody>{portfolioProjects.map((project) => { const tasks = projectTaskMap.get(project.id) ?? []; const done = tasks.filter((task) => task.completed).length; return <tr key={project.id} className="border-t border-[#284663] text-[#E8F2FF]"><td className="p-4"><span className="block text-xs text-[#8ABAF1]">{project.reference_number}</span><span className="font-semibold">{project.name}</span></td><td className="p-4 capitalize">{portfolioStage(project)}</td><td className="p-4">{statusNames[project.status]}</td><td className="p-4 capitalize">{project.priority}</td><td className="p-4">{tasks.length ? Math.round(done / tasks.length * 100) : 0}%</td><td className="p-4"><Link href={`/projects/${project.id}`} className="font-semibold text-[#93C5FD] hover:underline">Open →</Link></td></tr>; })}</tbody></table>{portfolioProjects.length === 0 && <p className="p-6 text-sm text-[#A7C7E2]">No matching projects.</p>}</div>
          )}
        </section>
        <details id="legacy-project-tools" className="mt-8 rounded-2xl border border-[#355979] bg-[#10263E] p-4 sm:p-6" open={showForm || quickTaskRequested}>
          <summary className="cursor-pointer text-base font-semibold text-[#D8ECFF]">Project management tools · Create, edit, and manage tasks</summary>
          <div className="mt-5 rounded-2xl bg-[#E2E8F0] p-5 text-[#292c27] sm:p-7">

      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#deded4] pb-6">
          <div>
            <Link
              href="/"
              className="text-sm text-[#74796a] hover:text-[#292c27]"
            >
              ← Back to CORE
            </Link>

            <p className="mt-5 text-xs font-semibold uppercase tracking-[0.24em] text-[#527496]">
              OPOSSUM CORE / MODULE 01
            </p>

            <h1 className="mt-2 text-4xl font-semibold tracking-tight">
              Projects
            </h1>

            <p className="mt-2 text-sm text-[#73776d]">
              Turn business objectives into organized, trackable work.
            </p>
          </div>

          <button
            onClick={() => setShowForm(!showForm)}
            className="rounded-xl bg-[#D88748] px-5 py-3 text-sm font-semibold text-[#263445] transition hover:bg-[#C47435]"
          >
            + New Project
          </button>
        </header>

        <section className="grid grid-cols-1 gap-4 py-7 sm:grid-cols-3">
          {[
            { label: "Total projects", value: displayedProjects.length },
            { label: "Active projects", value: activeCount },
            { label: "Completed projects", value: completedCount },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-2xl border border-[#e3e2d9] bg-white p-5"
            >
              <p className="text-sm text-[#73776d]">{item.label}</p>
              <p className="mt-3 text-3xl font-semibold">{item.value}</p>
            </div>
          ))}
        </section>

        {showForm && (
          <form
            onSubmit={createProject}
            className="mb-7 rounded-2xl border border-[#deded4] bg-white p-6"
          >
            <h2 className="text-lg font-semibold">Create a project</h2>

            <label className="mt-5 block text-sm font-medium">
              Project name
              <input
                autoFocus
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Enter a project name"
                className="mt-2 w-full rounded-xl border border-[#deded4] px-4 py-3 outline-none focus:border-[#527496]"
              />
            </label>

            <label className="mt-4 block text-sm font-medium">
              Description
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What is this project about?"
                rows={3}
                className="mt-2 w-full rounded-xl border border-[#deded4] px-4 py-3 outline-none focus:border-[#527496]"
              />
            </label>
{createProjectError && (
  <p
    role="alert"
    className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
  >
    {createProjectError}
  </p>
)}
            <div className="mt-5 flex gap-3">
             <button
  type="submit"
className="rounded-xl bg-[#D88748] px-5 py-3 text-sm font-semibold text-[#263445] transition hover:bg-[#C47435] disabled:cursor-not-allowed disabled:opacity-50"

>
  {creatingProject ? "Creating Project..." : "Create Project"}
</button>

              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-xl border border-[#deded4] px-5 py-3 text-sm"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {/* Selected PostgreSQL project details */}
{selectedDatabaseProject && (
  <section className="mb-6 rounded-2xl border border-[#e3e2d9] bg-white p-5 sm:p-6">
    <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-[#527496]">
          {selectedDatabaseProject.reference_number}
        </p>

        <h2 className="mt-2 text-xl font-semibold">
          {selectedDatabaseProject.name}
        </h2>

        <p className="mt-2 text-sm text-[#73776d]">
          {selectedDatabaseProject.description || "No description provided."}
        </p>
      </div>

     <div className="flex items-center gap-3">
  <button
    type="button"
   onClick={() => {
  setEditProjectName(selectedDatabaseProject.name);

  setEditProjectDescription(
    selectedDatabaseProject.description ?? ""
  );

  setEditProjectStatus(selectedDatabaseProject.status);

  setEditProjectPriority(selectedDatabaseProject.priority);

  setEditDatabaseProjectError(null);

  setEditingDatabaseProject(true);
}}
    className="rounded-xl bg-[#334E68] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#243B53]"
  >
    Edit Project
  </button>

  <button
    type="button"
    onClick={() => {
  if (savingDatabaseProject) return;

  setEditingDatabaseProject(false);
  setSelectedDatabaseProjectId(null);
}}
    className="rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm text-[#334E68] transition hover:bg-[#EFF6FF]"
  >
    Close Details
  </button>
</div>
    </div>
{editingDatabaseProject && (
  <div className="mb-6 rounded-xl border border-[#CBD5E1] bg-[#EFF6FF] p-5">
    <h3 className="mb-4 text-lg font-semibold text-[#1E293B]">
      Edit Project
    </h3>

    <div className="grid gap-4">
      <div>
        <label
          htmlFor="edit-project-name"
          className="mb-1 block text-sm font-medium text-[#334E68]"
        >
          Project Name
        </label>

        <input
          id="edit-project-name"
          type="text"
          maxLength={200}
          value={editProjectName}
          onChange={(event) => setEditProjectName(event.target.value)}
          className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-[#1E293B]"
        />
      </div>

      <div>
        <label
          htmlFor="edit-project-description"
          className="mb-1 block text-sm font-medium text-[#334E68]"
        >
          Description
        </label>

        <textarea
          id="edit-project-description"
          rows={3}
          value={editProjectDescription}
          onChange={(event) =>
            setEditProjectDescription(event.target.value)
          }
          className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-[#1E293B]"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="edit-project-status"
            className="mb-1 block text-sm font-medium text-[#334E68]"
          >
            Status
          </label>

          <select
            id="edit-project-status"
            value={editProjectStatus}
            onChange={(event) =>
              setEditProjectStatus(
                event.target.value as DatabaseProject["status"]
              )
            }
            className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-[#1E293B]"
          >
            <option value="planning">Planning</option>
            <option value="active">Active</option>
            <option value="on_hold">On Hold</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="edit-project-priority"
            className="mb-1 block text-sm font-medium text-[#334E68]"
          >
            Priority
          </label>

          <select
            id="edit-project-priority"
            value={editProjectPriority}
            onChange={(event) =>
              setEditProjectPriority(event.target.value)
            }
            className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-[#1E293B]"
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </div>
      </div>

      {editDatabaseProjectError && (
        <p className="text-sm text-red-700">
          {editDatabaseProjectError}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
       <button
  type="button"
  disabled={savingDatabaseProject}
  onClick={async () => {
    if (!selectedDatabaseProject || savingDatabaseProject) {
      return;
    }

    const projectId = selectedDatabaseProject.id;

    if (!editProjectName.trim()) {
      setEditDatabaseProjectError("Project name is required.");
      return;
    }

    setSavingDatabaseProject(true);
    setEditDatabaseProjectError(null);

    try {
      const response = await fetch("/api/projects", {
        method: "PATCH",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          workspaceId: "5f1aa8d6-b11a-48f9-a540-608f74e65a49",
          projectId,
          name: editProjectName.trim(),
          description: editProjectDescription.trim(),
          status: editProjectStatus,
          priority: editProjectPriority,
        }),
      });

      const data = await response.json();

   if (!response.ok) {
  const errorText = await response.text();

  console.error("Tasks API response:", {
    status: response.status,
    body: errorText,
  });

  throw new Error(
    `Unable to update task. HTTP ${response.status}: ${errorText}`
  );
}

      const updatedProject = data.project as DatabaseProject;

      setDatabaseProjects((current) =>
        current.map((project) =>
          project.id === updatedProject.id
            ? updatedProject
            : project
        )
      );

      setEditingDatabaseProject(false);
      setEditDatabaseProjectError(null);
    } catch (error) {
      setEditDatabaseProjectError(
        error instanceof Error
          ? error.message
          : "Unable to update project."
      );
    } finally {
      setSavingDatabaseProject(false);
    }
  }}
  className="rounded-xl bg-[#334E68] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#243B53] disabled:cursor-not-allowed disabled:opacity-50"
>
  {savingDatabaseProject ? "Saving..." : "Save Changes"}
</button>

        <button
          type="button"
          onClick={() => {
            setEditingDatabaseProject(false);
            setEditDatabaseProjectError(null);
          }}
          className="rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-medium text-[#334E68] hover:bg-[#F8FAFC]"
        >
          Cancel
          disabled={savingDatabaseProject}
        </button>
      </div>
    </div>
  </div>
)}
    <div className="grid gap-4 sm:grid-cols-3">
      <div className="rounded-xl bg-[#EFF6FF] p-4">
        <p className="text-xs text-[#73776d]">Project Status</p>
        <p className="mt-2 font-medium capitalize">
          {selectedDatabaseProject.status.replaceAll("_", " ")}
        </p>
      </div>

      <div className="rounded-xl bg-[#EFF6FF] p-4">
        <p className="text-xs text-[#73776d]">Priority</p>
        <p className="mt-2 font-medium capitalize">
          {selectedDatabaseProject.priority}
        </p>
      </div>

      <div className="rounded-xl bg-[#EFF6FF] p-4">
        <p className="text-xs text-[#73776d]">Record Lifecycle</p>
        <p className="mt-2 font-medium capitalize">
          {selectedDatabaseProject.lifecycle_status}
        </p>
      </div>
    </div>

   <ProjectTasks
  workspaceId="5f1aa8d6-b11a-48f9-a540-608f74e65a49"
  projectId={selectedDatabaseProject.id}
/>
  </section>
)}
{/* PostgreSQL-backed projects */}
<section className="mb-6 rounded-2xl border border-[#e3e2d9] bg-white p-5 sm:p-6">
  <div className="mb-4 flex items-center justify-between">
    <div>
      <h2 className="text-lg font-semibold">
        Database Projects
      </h2>
      <p className="mt-1 text-sm text-[#73776d]">
        Projects stored securely in PostgreSQL
      </p>
    </div>

    <span className="rounded-full bg-[#DBEAFE] px-3 py-1 text-xs text-[#465744]">
      {databaseProjects.length} projects
    </span>
  </div>

  {databaseProjectsLoading ? (
    <p className="text-sm text-[#73776d]">
      Loading database projects...
    </p>
  ) : databaseProjectsError ? (
    <p role="alert" className="text-sm text-red-700">
      {databaseProjectsError}
    </p>
  ) : databaseProjects.length === 0 ? (
    <p className="text-sm text-[#73776d]">
      No database projects found.
    </p>
  ) : (
    <div className="space-y-3">
      {databaseProjects.map((project) => (
  <div
    key={project.id}
    role="button"
    tabIndex={0}
    aria-pressed={selectedDatabaseProjectId === project.id}
 onClick={() => {
  if (savingDatabaseProject) return;

  if (selectedDatabaseProjectId !== project.id) {
    setEditingDatabaseProject(false);
    setEditDatabaseProjectError(null);
  }

  setSelectedDatabaseProjectId(project.id);
}}
   onKeyDown={(event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
   if (savingDatabaseProject) return;

    if (selectedDatabaseProjectId !== project.id) {
      setEditingDatabaseProject(false);
      setEditDatabaseProjectError(null);
    }

    setSelectedDatabaseProjectId(project.id);
  }
}}
      className={`cursor-pointer rounded-xl border p-4 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#527496] ${
    selectedDatabaseProjectId === project.id
  ? "border-[#36A6A0] bg-[#E4F5F3]"
  : "border-[#B8C9D9] bg-white hover:border-[#547FA3]"
    }`}
  >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#527496]">
                {project.reference_number}
              </p>

<h3 className="mt-1 font-semibold">
  {project.name}
</h3>

<Link
  href={`/projects/${project.id}`}
  onClick={(event) => event.stopPropagation()}
  className="mt-3 inline-flex items-center rounded-lg bg-[#334E68] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#243B53]"
>
  Open Workspace →
</Link>
              <p className="mt-1 text-sm text-[#73776d]">
                {project.description || "No description provided."}
              </p>
            </div>

            <span className="rounded-full bg-[#DBEAFE] px-3 py-1 text-xs capitalize text-[#465744]">
              {project.status.replaceAll("_", " ")}
            </span>
          </div>
        </div>
      ))}
    </div>
  )}
</section>
        {quickTaskRequested && (
          <div role="status" className="mb-5 rounded-xl border border-[#36A6A0] bg-[#E4F5F3] p-4 text-sm text-[#203A5E]">
            <p className="font-semibold">Create a new task</p>
            <p className="mt-1">Select a project in the Project workspace below, then use its Add a task form. Tasks must belong to a project.</p>
            <button type="button" onClick={() => setQuickTaskRequested(false)} className="mt-2 underline underline-offset-2">Dismiss</button>
          </div>
        )}
        <div id="project-workspace" className="grid scroll-mt-6 grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)]">
          <section className="rounded-2xl border border-[#e3e2d9] bg-white p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Project workspace</h2>
              <span className="text-xs text-[#73776d]">
{displayedProjects.length} projects
</span>
</div>

{postgresWorkspaceLoading ? (
  <p className="py-8 text-sm text-[#73776d]">
    Loading projects…
  </p>
) : postgresWorkspaceError ? (
  <p className="py-8 text-sm text-red-600">
    {postgresWorkspaceError}
  </p>
) : displayedProjects.length === 0 ? (
  <p className="py-8 text-sm text-[#73776d]">
    No projects yet. Select New Project to get started.
  </p>
) : (
              <div className="space-y-3">
                {displayedProjects.map((project) => {
                  const completed = project.tasks.filter(
                    (task) => task.completed
                  ).length;

                  const progress =
                    project.tasks.length === 0
                      ? 0
                      : Math.round(
                          (completed / project.tasks.length) * 100
                        );
const relatedKnowledge = knowledgeRecords.filter((record) =>
  relationships.some(
    (relationship) =>
      relationship.relationshipType === "related_to" &&
      relationship.source.module === "knowledge" &&
      relationship.source.recordId === record.id &&
      relationship.target.module === "projects" &&
      relationship.target.recordId === project.id
  )
);
                  return (
<div
  role="button"
  tabIndex={0}
  key={project.id}
  onClick={() => setSelectedProjectId(project.id)}
  onKeyDown={(event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setSelectedProjectId(project.id);
    }
  }}
className={`w-full cursor-pointer rounded-xl border p-4 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#36A6A0] ${
  selectedProjectId === project.id
    ? "border-[#36A6A0] bg-[#E4F5F3]"
    : "border-[#B8C9D9] bg-white hover:border-[#547FA3]"
}`}
>                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="font-semibold">{project.name}</h3>
                          <p className="mt-1 text-sm text-[#73776d]">
                            {project.description || "No description provided."}
                          </p>
                        </div>

                        <span className="rounded-full bg-[#DBEAFE] px-3 py-1 text-xs text-[#465744]">
                          {project.status}
                        </span>
                      </div>

                      <div className="mt-4 flex items-center justify-between text-xs text-[#73776d]">
                        <span>
                          {completed} of {project.tasks.length} tasks complete
                        </span>
                        <span>{progress}%</span>
                      </div>

<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#e9e9e1]">
  <div
    className="h-full rounded-full bg-[#527496]"
    style={{ width: `${progress}%` }}
  />
</div>

{relatedKnowledge.length > 0 && (
  <div className="mt-4 border-t border-[#e8e7df] pt-3">
    <p className="mb-2 text-xs font-semibold text-[#465744]">
      Related Knowledge
    </p>

    <div className="flex flex-wrap gap-2">
      {relatedKnowledge.map((record) => (
        <Link
          key={record.id}
          href={`/knowledge#knowledge-record-${record.id}`}
          onClick={(event) => event.stopPropagation()}
          className="rounded-full border border-[#deded3] bg-[#f6f5f0] px-3 py-1 text-xs text-[#485443] underline-offset-2 transition hover:bg-[#DBEAFE] hover:underline"
        >
          {record.title}
</Link>
 ))}
    </div>
  </div>
)}</div>                  );
                })}
              </div>
            )}
          </section>

          <section className="min-w-0 rounded-2xl border border-[#e3e2d9] bg-white p-5 sm:p-6">
            {!selectedProject ? (
              <div className="py-10 text-center">
                <p className="text-lg font-semibold">Project details</p>
                <p className="mt-2 text-sm text-[#73776d]">
                  Select a project to manage its tasks.
                </p>
              </div>
          ) : (
  <>
    <button
      type="button"
      onClick={() => setSelectedProjectId(null)}
      className="mb-5 rounded-xl border border-[#36A6A0] bg-[#E4F5F3] px-4 py-2 text-sm font-semibold text-[#203A5E] transition hover:bg-[#CDEAE7]"
    >
      ← Back to Projects
    </button>

    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#527496]">
      Selected project
    </p>

    <h2 className="mt-2 text-xl font-semibold">
      {selectedProject.name}
    </h2>
                <label className="mt-5 block text-sm font-medium">
                  Project status
                  <select
                    value={selectedProject.status}
                    onChange={(event) =>
                      changeStatus(
                        selectedProject.id,
                        event.target.value as Project["status"]
                      )
                    }
                    className="mt-2 w-full rounded-xl border border-[#deded4] bg-white px-4 py-3"
                  >
                    <option value="Planning">Planning</option>
                    <option value="Active">Active</option>
                    <option value="On Hold">On Hold</option>
                    <option value="Completed">Completed</option>
                  </select>
                </label>

               <div className="mt-7">
  <div className="flex flex-wrap items-center justify-between gap-3">
    <h3 className="font-semibold">Tasks</h3>

    <label className="flex items-center gap-2 text-xs font-medium text-[#73776d]">
      Sort by
      <select
        value={taskSortMode}
        onChange={(event) =>
          setTaskSortMode(
            event.target.value as "sequence" | "priority"
          )
        }
        className="rounded-lg border border-[#deded4] bg-white px-3 py-2 text-sm text-[#292c27] outline-none focus:border-[#527496]"
      >
        <option value="sequence">Sequence</option>
        <option value="priority">Priority</option>
      </select>
    </label>
  </div>

  {selectedProject.tasks.length === 0 ? (
    <p className="mt-3 text-sm text-[#73776d]">
      No tasks yet. Add the first task below.
    </p>
  ) : (
    <div className="mt-3 space-y-3">
      {visibleTasks.map((task, index) => (
        <div
          key={task.id}
          className="min-w-0 rounded-xl border border-[#e8e7df] bg-[#f7f7f3] p-3 sm:p-4"
        >
          {/* Controls occupy their own header, never the task title's width. */}
          <div className="grid min-w-0 grid-cols-1 gap-3 border-b border-[#e5e5dc] pb-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
            <span className="text-xs font-semibold text-[#527496]">
              #{task.sequence}
            </span>

            <label className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-medium text-[#68736b] sm:justify-center">
              <span
                className={
                  task.dueDate &&
                  !task.completed &&
                  task.dueDate.slice(0, 10) <
                    new Date().toLocaleDateString("en-CA")
                    ? "font-semibold text-red-700"
                    : "text-[#68736b]"
                }
              >
                Due:
              </span>
              <input
                type="date"
                value={task.dueDate?.slice(0, 10) ?? ""}
                onChange={(event) =>
                  void changeTaskDueDate(
                    selectedProject.id,
                    task.id,
                    event.target.value
                  )
                }
                aria-label={`Due date for ${task.title}`}
                className="w-[135px] max-w-full rounded-md border border-[#deded4] bg-white px-2 py-1 text-xs outline-none focus:border-[#527496]"
              />
            </label>

            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <label className="flex items-center gap-2 whitespace-nowrap text-xs font-medium text-[#73776d]">
                Priority
                <select
                  value={task.priority}
                  onChange={(event) =>
                    changeTaskPriority(
                      selectedProject.id,
                      task.id,
                      event.target.value as TaskPriority
                    )
                  }
                  className="rounded-lg border border-[#deded4] bg-white px-2 py-1.5 text-sm text-[#292c27] outline-none focus:border-[#527496]"
                >
                  <option value="Urgent">Urgent</option>
                  <option value="High">High</option>
                  <option value="Normal">Normal</option>
                  <option value="Low">Low</option>
                </select>
              </label>

              {taskSortMode === "sequence" && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${task.title} up`}
                    title="Move up"
                    disabled={index === 0}
                    onClick={() => moveTask(selectedProject.id, task.id, -1)}
                    className="rounded-lg border border-[#deded4] bg-white px-2 py-1 text-sm hover:bg-[#eff1eb] disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${task.title} down`}
                    title="Move down"
                    disabled={index === visibleTasks.length - 1}
                    onClick={() => moveTask(selectedProject.id, task.id, 1)}
                    className="rounded-lg border border-[#deded4] bg-white px-2 py-1 text-sm hover:bg-[#eff1eb] disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    ↓
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Task text gets the entire card width below the controls. */}
          <label className="mt-3 flex min-w-0 cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={task.completed}
              onChange={() => toggleTask(selectedProject.id, task.id)}
              className="mt-1 shrink-0 accent-[#52644b]"
            />
            <span
              className={`min-w-0 flex-1 break-words text-sm leading-relaxed ${
                task.completed
                  ? "text-[#898b82] line-through"
                  : "text-[#292c27]"
              }`}
            >
              {task.title}
            </span>
          </label>
        </div>
      ))}
    </div>
  )}
</div>

<form onSubmit={addTask} className="mt-5">
  <label className="block text-sm font-medium">
    Add a task
    <input
      value={newTask}
      onChange={(event) => setNewTask(event.target.value)}
      placeholder="What needs to get done?"
      className="mt-2 w-full rounded-xl border border-[#deded4] px-4 py-3 outline-none focus:border-[#527496]"
    />
  </label>

  <label className="mt-3 block text-sm font-medium">
    Initial priority
    <select
      value={newTaskPriority}
      onChange={(event) =>
        setNewTaskPriority(event.target.value as TaskPriority)
      }
      className="mt-2 w-full rounded-xl border border-[#deded4] bg-white px-4 py-3 outline-none focus:border-[#527496]"
    >
      <option value="Urgent">Urgent</option>
      <option value="High">High</option>
      <option value="Normal">Normal</option>
      <option value="Low">Low</option>
    </select>
  </label>
<label className="mt-3 block text-sm font-medium">
  Due date (optional)
  <input
    type="date"
    value={newTaskDueDate}
    onChange={(event) => setNewTaskDueDate(event.target.value)}
    className="mt-2 w-full rounded-xl border border-[#deded4] bg-white px-4 py-3 outline-none focus:border-[#527496]"
  />
</label>
  <button
    type="submit"
    className="mt-3 w-full rounded-xl bg-[#D88748] px-4 py-3 text-sm font-semibold text-[#263445] transition hover:bg-[#C47435]"
  >
    + Add Task
  </button>
</form>
              </>
            )}
          </section>
        </div>

        <footer className="mt-8 border-t border-[#deded4] pt-5 text-xs text-[#898b82]">OPOSSUM CORE · PROJECTS MODULE · LOCAL PROTOTYPE</footer>
          </div>
        </div>
        </details>
      </div>
    </main>
  );
}
