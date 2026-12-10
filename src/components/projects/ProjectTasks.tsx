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
   // Task editing state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);

  const [editTaskTitle, setEditTaskTitle] = useState("");
  const [editTaskDescription, setEditTaskDescription] = useState("");
  const [editTaskStatus, setEditTaskStatus] = useState("not_started");
  const [editTaskPriority, setEditTaskPriority] = useState("normal");

  const [savingTaskEdit, setSavingTaskEdit] = useState(false);
  const [taskEditError, setTaskEditError] = useState<string | null>(null); 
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
  className="rounded-xl bg-[#60A5FA] px-5 py-2 text-sm font-semibold text-[#071525] transition hover:bg-[#93C5FD] disabled:opacity-50"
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
              <div className="mt-4">
  <button
    type="button"
    disabled={savingTaskEdit || savingTask}
    onClick={() => {
      setEditingTaskId(task.id);
      setEditTaskTitle(task.title);
      setEditTaskDescription(task.description ?? "");
      setEditTaskStatus(task.status);
      setEditTaskPriority(task.priority);
      setTaskEditError(null);
    }}
    className="rounded-lg border border-[#334E68] px-4 py-2 text-sm font-medium text-[#334E68] transition hover:bg-[#DBEAFE] disabled:opacity-50"
  >
    {editingTaskId === task.id ? "Editing Task" : "Edit Task"}
  </button>
</div>
{editingTaskId === task.id && (
  <div className="mt-4 rounded-xl border border-[#CBD5E1] bg-[#EFF6FF] p-4">
    <h5 className="mb-4 font-semibold text-[#1E293B]">
      Edit Task â€” {task.reference_number}
    </h5>

    <div className="space-y-4">
      <div>
        <label
          htmlFor={`edit-task-title-${task.id}`}
          className="mb-1 block text-sm font-medium text-[#334E68]"
        >
          Task Title
        </label>

        <input
          id={`edit-task-title-${task.id}`}
          type="text"
          maxLength={200}
          value={editTaskTitle}
          onChange={(event) => setEditTaskTitle(event.target.value)}
          disabled={savingTaskEdit}
          className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#1E293B]"
        />
      </div>

      <div>
        <label
          htmlFor={`edit-task-description-${task.id}`}
          className="mb-1 block text-sm font-medium text-[#334E68]"
        >
          Description
        </label>

        <textarea
          id={`edit-task-description-${task.id}`}
          rows={3}
          value={editTaskDescription}
          onChange={(event) => setEditTaskDescription(event.target.value)}
          disabled={savingTaskEdit}
          className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#1E293B]"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`edit-task-status-${task.id}`}
            className="mb-1 block text-sm font-medium text-[#334E68]"
          >
            Status
          </label>

          <select
            id={`edit-task-status-${task.id}`}
            value={editTaskStatus}
            onChange={(event) => setEditTaskStatus(event.target.value)}
            disabled={savingTaskEdit}
            className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#1E293B]"
          >
            <option value="not_started">Not Started</option>
            <option value="in_progress">In Progress</option>
            <option value="blocked">Blocked</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        <div>
          <label
            htmlFor={`edit-task-priority-${task.id}`}
            className="mb-1 block text-sm font-medium text-[#334E68]"
          >
            Priority
          </label>

          <select
            id={`edit-task-priority-${task.id}`}
            value={editTaskPriority}
            onChange={(event) => setEditTaskPriority(event.target.value)}
            disabled={savingTaskEdit}
            className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#1E293B]"
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </div>
      </div>

      {taskEditError && (
        <p role="alert" className="text-sm text-red-700">
          {taskEditError}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
       <button
  type="button"
  disabled={savingTaskEdit || !editTaskTitle.trim()}
  onClick={async () => {
    if (savingTaskEdit || !editTaskTitle.trim()) return;

    setSavingTaskEdit(true);
    setTaskEditError(null);

    try {
      const response = await fetch("/api/tasks", {
        method: "PATCH",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          workspaceId,
          taskId: task.id,
          title: editTaskTitle.trim(),
          description: editTaskDescription.trim(),
          status: editTaskStatus,
          priority: editTaskPriority,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Unable to update task."
        );
      }

      if (!data.task?.id) {
        throw new Error("Invalid task update response.");
      }

      // Update the existing task without creating a duplicate.
      setTasks((current) =>
        current.map((existingTask) =>
          existingTask.id === data.task.id
            ? (data.task as DatabaseTask)
            : existingTask
        )
      );

      // Close the editing form after a successful save.
      setEditingTaskId(null);
      setTaskEditError(null);
    } catch (err) {
      setTaskEditError(
        err instanceof Error
          ? err.message
          : "Unable to update task."
      );
    } finally {
      setSavingTaskEdit(false);
    }
  }}
  className="rounded-lg bg-[#60A5FA] px-4 py-2 text-sm font-semibold text-[#071525] transition hover:bg-[#93C5FD] disabled:opacity-50"
>
  {savingTaskEdit ? "Saving Changes..." : "Save Changes"}
</button>

        <button
          type="button"
          disabled={savingTaskEdit}
          onClick={() => {
            setEditingTaskId(null);
            setTaskEditError(null);
          }}
          className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-medium text-[#334E68] hover:bg-[#E2E8F0] disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </div>
  </div>
)}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
