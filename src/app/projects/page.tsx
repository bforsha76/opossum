"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  migrateLegacyKnowledgeProjectRelationships,
  loadRelationships,
} from "@/lib/relationshipStore";

import type { OpossumRelationship } from "@/types/relationships";
type Task = {
  id: string;
  title: string;
  completed: boolean;
};

type Project = {
  id: string;
  name: string;
  description: string;
  status: "Planning" | "Active" | "On Hold" | "Completed";
  tasks: Task[];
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
      },
      {
        id: "task-2",
        title: "Build project and task management",
        completed: false,
      },
      {
        id: "task-3",
        title: "Plan persistent business data storage",
        completed: false,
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
  const [knowledgeRecords, setKnowledgeRecords] = useState<RelatedKnowledge[]>([]);
  const [relationships, setRelationships] = useState<OpossumRelationship[]>([]);
  const [loaded, setLoaded] = useState(false);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [showForm, setShowForm] = useState(false);

  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null
  );
  const [newTask, setNewTask] = useState("");

useEffect(() => {
  // Load Projects.
  try {
    const saved = localStorage.getItem(STORAGE_KEY);

    if (saved) {
const parsedProjects = JSON.parse(saved) as Project[];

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

  function createProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!name.trim()) return;

    const project: Project = {
      id: crypto.randomUUID(),
      name: name.trim(),
      description: description.trim(),
      status: "Planning",
      tasks: [],
    };

    setProjects((current) => [project, ...current]);
    setName("");
    setDescription("");
    setShowForm(false);
    setSelectedProjectId(project.id);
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

    const task: Task = {
      id: crypto.randomUUID(),
      title: newTask.trim(),
      completed: false,
    };

    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? { ...project, tasks: [...project.tasks, task] }
          : project
      )
    );

    setNewTask("");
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

  const activeCount = projects.filter(
    (project) => project.status === "Active"
  ).length;

  const completedCount = projects.filter(
    (project) => project.status === "Completed"
  ).length;

  return (
    <main className="min-h-screen bg-[#f6f5f0] px-6 py-10 text-[#292c27] sm:px-10">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#deded4] pb-6">
          <div>
            <Link
              href="/"
              className="text-sm text-[#74796a] hover:text-[#292c27]"
            >
              ← Back to CORE
            </Link>

            <p className="mt-5 text-xs font-semibold uppercase tracking-[0.24em] text-[#798568]">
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
            className="rounded-xl bg-[#354332] px-5 py-3 text-sm font-medium text-white hover:bg-[#465744]"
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
                className="mt-2 w-full rounded-xl border border-[#deded4] px-4 py-3 outline-none focus:border-[#798568]"
              />
            </label>

            <label className="mt-4 block text-sm font-medium">
              Description
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What is this project about?"
                rows={3}
                className="mt-2 w-full rounded-xl border border-[#deded4] px-4 py-3 outline-none focus:border-[#798568]"
              />
            </label>

            <div className="mt-5 flex gap-3">
              <button
                type="submit"
                className="rounded-xl bg-[#354332] px-5 py-3 text-sm font-medium text-white"
              >
                Create Project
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
  className={`w-full cursor-pointer rounded-xl border p-4 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#798568] ${
    selectedProjectId === project.id
      ? "border-[#798568] bg-[#f5f6f0]"
      : "border-[#e8e7df] hover:border-[#c7cabb]"
  }`}
>                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="font-semibold">{project.name}</h3>
                          <p className="mt-1 text-sm text-[#73776d]">
                            {project.description || "No description provided."}
                          </p>
                        </div>

                        <span className="rounded-full bg-[#e9ede3] px-3 py-1 text-xs text-[#465744]">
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
    className="h-full rounded-full bg-[#798568]"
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
          className="rounded-full border border-[#deded3] bg-[#f6f5f0] px-3 py-1 text-xs text-[#485443] underline-offset-2 transition hover:bg-[#e9ede3] hover:underline"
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
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#798568]">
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
                  <h3 className="font-semibold">Tasks</h3>

                  {selectedProject.tasks.length === 0 ? (
                    <p className="mt-3 text-sm text-[#73776d]">
                      No tasks yet. Add the first task below.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-3">
                      {selectedProject.tasks.map((task) => (
                        <label
                          key={task.id}
                          className="flex cursor-pointer items-start gap-3 rounded-xl bg-[#f7f7f3] p-3"
                        >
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
                      className="mt-2 w-full rounded-xl border border-[#deded4] px-4 py-3 outline-none focus:border-[#798568]"
                    />
                  </label>

                  <button
                    type="submit"
                    className="mt-3 w-full rounded-xl border border-[#bfc5b5] px-4 py-3 text-sm font-medium hover:bg-[#f5f6f0]"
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