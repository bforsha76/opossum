"use client";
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
};
function isTaskPriority(value: unknown): value is TaskPriority {
  return (
    value === "Urgent" ||
    value === "High" ||
    value === "Normal" ||
    value === "Low"
  );
}

type Project = {
  id: string;
  name: string;
  description: string;
  status: "Planning" | "Active" | "On Hold" | "Completed";
  tasks: Task[];
};
type DatabaseProject = {
  id: string;
  reference_number: string;
  name: string;
  description: string | null;
  status: "planning" | "active" | "on_hold" | "completed" | "cancelled";
  priority: string;
  lifecycle_status: string;
  owner_user_id: string;
  created_at: string;
  updated_at: string;
};
type RelatedKnowledge = {
  id: string;
  title: string;
  projectIds: string[];
};

const STORAGE_KEY = "opossum-projects-v1";

const initialProjects: Project[] = [
  {
    id: "demo-1",
    name: "Opossum CORE",
    description: "Build the foundation of the Opossum business ecosystem.",
    status: "Active",
   tasks: [
  {
    id: "task-1",
    title: "Create the Projects workspace",
    completed: true,
    priority: "Normal",
    sequence: 1,
  },
  {
    id: "task-2",
    title: "Build project and task management",
    completed: false,
    priority: "High",
    sequence: 2,
  },
  {
    id: "task-3",
    title: "Plan persistent business data storage",
    completed: false,
    priority: "Normal",
    sequence: 3,
  },
],
  },
  {
    id: "demo-2",
    name: "Fibonatree Business Development",
    description: "Organize the planning and development of Fibonatree.",
    status: "Planning",
    tasks: [],
  },
];

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [databaseProjects, setDatabaseProjects] = useState<DatabaseProject[]>([]);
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
useEffect(() => {
  const controller = new AbortController();

  async function loadDatabaseProjects() {
    setDatabaseProjectsLoading(true);
    setDatabaseProjectsError(null);

    try {
      const workspaceId = "5f1aa8d6-b11a-48f9-a540-608f74e65a49";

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
  const [loaded, setLoaded] = useState(false);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [showForm, setShowForm] = useState(false);
const [creatingProject, setCreatingProject] = useState(false);
const [createProjectError, setCreateProjectError] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null
  );
  const [newTask, setNewTask] = useState("");
  const [newTaskPriority, setNewTaskPriority] =
  useState<TaskPriority>("Normal");

const [taskSortMode, setTaskSortMode] =
  useState<"sequence" | "priority">("sequence");

useEffect(() => {
  // Load Projects.
  try {
    const saved = localStorage.getItem(STORAGE_KEY);

    if (saved) {
const parsedProjects = (JSON.parse(saved) as Project[]).map((project) => ({
  ...project,
  tasks: (Array.isArray(project.tasks) ? project.tasks : []).map(
    (task, index) => ({
      ...task,
      priority: isTaskPriority(task.priority) ? task.priority : "Normal",
      sequence:
        Number.isInteger(task.sequence) && task.sequence > 0
          ? task.sequence
          : index + 1,
    })
  ),
}));

Promise.resolve().then(() => {
  setProjects(parsedProjects);
});
} else {
  Promise.resolve().then(() => {
    setProjects(initialProjects);
  });
}
} catch (error) {
  console.error("Could not load Opossum projects:", error);

  Promise.resolve().then(() => {
    setProjects(initialProjects);
  });
}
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

 Promise.resolve().then(() => {
  setLoaded(true);
});
}, []);
  useEffect(() => {
    if (loaded) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
    }
  }, [projects, loaded]);

async function createProject(event: React.FormEvent<HTMLFormElement>) {
  event.preventDefault();

  if (!name.trim() || creatingProject) return;

  setCreatingProject(true);
  setCreateProjectError(null);

  try {
    const workspaceId = "5f1aa8d6-b11a-48f9-a540-608f74e65a49";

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

  function changeStatus(projectId: string, status: Project["status"]) {
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId ? { ...project, status } : project
      )
    );
  }

function addTask(event: React.FormEvent<HTMLFormElement>) {
  event.preventDefault();

  if (!newTask.trim() || !selectedProjectId) return;

  const taskProject = projects.find(
    (project) => project.id === selectedProjectId
  );

  const existingTasks = taskProject?.tasks ?? [];

  const nextSequence =
    existingTasks.reduce(
      (highest, existingTask, index) =>
        Math.max(
          highest,
          Number.isInteger(existingTask.sequence) &&
            existingTask.sequence > 0
            ? existingTask.sequence
            : index + 1
        ),
      0
    ) + 1;

 const newTaskItem: Task = {
  id: crypto.randomUUID(),
  title: newTask.trim(),
  completed: false,
  priority: newTaskPriority,
  sequence: nextSequence,
};

  setProjects((current) =>
    current.map((project) =>
      project.id === selectedProjectId
        ? {
            ...project,
            tasks: [...project.tasks, newTaskItem],
          }
        : project
    )
  );

  setNewTask("");
  setNewTaskPriority("Normal");
}
function changeTaskPriority(
  projectId: string,
  taskId: string,
  priority: TaskPriority
) {
  setProjects((current) =>
    current.map((project) =>
      project.id === projectId
        ? {
            ...project,
            tasks: project.tasks.map((task) =>
              task.id === taskId
                ? { ...task, priority }
                : task
            ),
          }
        : project
    )
  );
}

function moveTask(
  projectId: string,
  taskId: string,
  direction: -1 | 1
) {
  setProjects((current) =>
    current.map((project) => {
      if (project.id !== projectId) {
        return project;
      }

      const orderedTasks = [...project.tasks].sort(
        (a, b) => a.sequence - b.sequence
      );

      const currentIndex = orderedTasks.findIndex(
        (task) => task.id === taskId
      );

      const targetIndex = currentIndex + direction;

      if (
        currentIndex < 0 ||
        targetIndex < 0 ||
        targetIndex >= orderedTasks.length
      ) {
        return project;
      }

      [orderedTasks[currentIndex], orderedTasks[targetIndex]] = [
        orderedTasks[targetIndex],
        orderedTasks[currentIndex],
      ];

      return {
        ...project,
        tasks: orderedTasks.map((task, index) => ({
          ...task,
          sequence: index + 1,
        })),
      };
    })
  );
}
  function toggleTask(projectId: string, taskId: string) {
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              tasks: project.tasks.map((task) =>
                task.id === taskId
                  ? { ...task, completed: !task.completed }
                  : task
              ),
            }
          : project
      )
    );
  }

  const selectedProject = projects.find(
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

  const activeCount = projects.filter(
    (project) => project.status === "Active"
  ).length;

  const completedCount = projects.filter(
    (project) => project.status === "Completed"
  ).length;

  return (
    <main className="min-h-screen bg-[#E2E8F0] px-6 py-10 text-[#292c27] sm:px-10">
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
            { label: "Total projects", value: projects.length },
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
        throw new Error(
          data.error || "Unable to update project."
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
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <section className="rounded-2xl border border-[#e3e2d9] bg-white p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Project workspace</h2>
              <span className="text-xs text-[#73776d]">
                {projects.length} projects
              </span>
            </div>

            {!loaded ? (
              <p className="py-8 text-sm text-[#73776d]">
                Loading projects…
              </p>
            ) : projects.length === 0 ? (
              <p className="py-8 text-sm text-[#73776d]">
                No projects yet. Select New Project to get started.
              </p>
            ) : (
              <div className="space-y-3">
                {projects.map((project) => {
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

          <section className="rounded-2xl border border-[#e3e2d9] bg-white p-5 sm:p-6">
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
          className="rounded-xl bg-[#f7f7f3] p-3"
        >
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={task.completed}
                onChange={() =>
                  toggleTask(selectedProject.id, task.id)
                }
                className="mt-1 accent-[#52644b]"
              />

              <span
                className={`text-sm ${
                  task.completed
                    ? "text-[#898b82] line-through"
                    : "text-[#292c27]"
                }`}
              >
                {task.title}
              </span>
            </label>

            <label className="flex items-center gap-2 text-xs font-medium text-[#73776d]">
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
              <div className="flex items-center gap-2">
                <span className="text-xs text-[#73776d]">
                  #{task.sequence}
                </span>

                <button
                  type="button"
                  aria-label={`Move ${task.title} up`}
                  title="Move up"
                  disabled={index === 0}
                  onClick={() =>
                    moveTask(selectedProject.id, task.id, -1)
                  }
                  className="rounded-lg border border-[#deded4] px-2 py-1 text-sm hover:bg-white disabled:cursor-not-allowed disabled:opacity-30"
                >
                  ↑
                </button>

                <button
                  type="button"
                  aria-label={`Move ${task.title} down`}
                  title="Move down"
                  disabled={index === visibleTasks.length - 1}
                  onClick={() =>
                    moveTask(selectedProject.id, task.id, 1)
                  }
                  className="rounded-lg border border-[#deded4] px-2 py-1 text-sm hover:bg-white disabled:cursor-not-allowed disabled:opacity-30"
                >
                  ↓
                </button>
              </div>
            )}
          </div>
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

        <footer className="mt-8 border-t border-[#deded4] pt-5 text-xs text-[#898b82]">
          OPOSSUM CORE · PROJECTS MODULE · LOCAL PROTOTYPE
        </footer>
      </div>
    </main>
  );
}
