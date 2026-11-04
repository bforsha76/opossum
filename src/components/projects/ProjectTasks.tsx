"use client";

import { useEffect, useState } from "react";

type ProjectTasksProps = {
  workspaceId: string;
  projectId: string;
};

type DatabaseTask = {
  id: string;
  reference_number: string;
  project_record_id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  lifecycle_status: string;
};

export default function ProjectTasks({
  workspaceId,
  projectId,
}: ProjectTasksProps) {
  const [tasks, setTasks] = useState<DatabaseTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
const [showTaskForm, setShowTaskForm] = useState(false);
const [newTaskTitle, setNewTaskTitle] = useState("");
const [newTaskDescription, setNewTaskDescription] = useState("");
const [savingTask, setSavingTask] = useState(false);
const [taskCreationError, setTaskCreationError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();

    async function loadTasks() {
      setLoading(true);
      setError(null);
      setTasks([]);

      try {
        const params = new URLSearchParams({
          workspaceId,
          projectId,
        });

        const response = await fetch(
          `/api/tasks?${params.toString()}`,
          {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.error || "Unable to retrieve project tasks."
          );
        }

        if (!Array.isArray(data.tasks)) {
          throw new Error("Invalid tasks response.");
        }

        if (controller.signal.aborted) return;

        setTasks(data.tasks);
      } catch (err) {
        if (controller.signal.aborted) return;

        setError(
          err instanceof Error
            ? err.message
            : "Unable to retrieve project tasks."
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadTasks();

    return () => controller.abort();
  }, [workspaceId, projectId]);

  return (
    <div className="mt-6 border-t border-[#CBD5E1] pt-5">
     <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
  <div>
    <h3 className="text-lg font-semibold text-[#1E293B]">
      Project Tasks
    </h3>

    <p className="mt-1 text-sm text-[#64748B]">
      Manage tasks associated with this project.
    </p>
  </div>

  <button
    type="button"
    disabled={savingTask}
    onClick={() => {
      setShowTaskForm((current) => !current);
      setTaskCreationError(null);
    }}
    className="rounded-xl bg-[#334E68] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#243B53] disabled:opacity-50"
  >
    {showTaskForm ? "Cancel" : "+ New Task"}
  </button>
</div>
{showTaskForm && (
  <div className="mb-5 rounded-xl border border-[#CBD5E1] bg-white p-5">
    <h4 className="mb-4 font-semibold text-[#1E293B]">
      Create New Task
    </h4>

    <div className="space-y-4">
      <div>
        <label
          htmlFor="new-task-title"
          className="mb-1 block text-sm font-medium text-[#334E68]"
        >
          Task Title
        </label>

        <input
          id="new-task-title"
          type="text"
          maxLength={200}
          value={newTaskTitle}
          onChange={(event) => setNewTaskTitle(event.target.value)}
          placeholder="Enter task title"
          className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#1E293B]"
        />
      </div>

      <div>
        <label
          htmlFor="new-task-description"
          className="mb-1 block text-sm font-medium text-[#334E68]"
        >
          Description
        </label>

        <textarea
          id="new-task-description"
          rows={3}
          value={newTaskDescription}
          onChange={(event) => setNewTaskDescription(event.target.value)}
          placeholder="Describe the task"
          className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#1E293B]"
        />
      </div>

      {taskCreationError && (
        <p role="alert" className="text-sm text-red-700">
          {taskCreationError}
        </p>
      )}

    <button
  type="button"
  disabled={savingTask || !newTaskTitle.trim()}
  onClick={async () => {
    if (savingTask || !newTaskTitle.trim()) return;

    setSavingTask(true);
    setTaskCreationError(null);

    try {
      const response = await fetch("/api/tasks", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          workspaceId,
          projectId,
          title: newTaskTitle.trim(),
          description: newTaskDescription.trim(),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Unable to create task."
        );
      }

      if (!data.task?.id) {
        throw new Error("Invalid task creation response.");
      }

      setTasks((current) => [...current, data.task as DatabaseTask]);

      setNewTaskTitle("");
      setNewTaskDescription("");
      setShowTaskForm(false);
    } catch (err) {
      setTaskCreationError(
        err instanceof Error
          ? err.message
          : "Unable to create task."
      );
    } finally {
      setSavingTask(false);
    }
  }}
  className="rounded-xl bg-[#334E68] px-5 py-2 text-sm font-medium text-white hover:bg-[#243B53] disabled:opacity-50"
>
  {savingTask ? "Creating Task..." : "Create Task"}
</button>
    </div>
  </div>
)}
      <div className="rounded-xl border border-[#CBD5E1] bg-[#EFF6FF] p-4">
        {loading ? (
          <p className="text-sm text-[#64748B]">
            Loading project tasks...
          </p>
        ) : error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : tasks.length === 0 ? (
          <p className="text-sm text-[#64748B]">
            No tasks have been created for this project.
          </p>
        ) : (
          <div className="space-y-3">
            {tasks.map((task) => (
              <div
                key={task.id}
                className="rounded-lg border border-[#CBD5E1] bg-white p-4"
              >
                <p className="text-xs font-semibold text-[#527496]">
                  {task.reference_number}
                </p>

                <h4 className="mt-1 font-semibold text-[#1E293B]">
                  {task.title}
                </h4>

                {task.description && (
                  <p className="mt-2 text-sm text-[#64748B]">
                    {task.description}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  <span className="rounded-full bg-[#DBEAFE] px-3 py-1 text-[#334E68]">
                    Status: {task.status.replaceAll("_", " ")}
                  </span>

                  <span className="rounded-full bg-[#E2E8F0] px-3 py-1 text-[#334E68]">
                    Priority: {task.priority}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}