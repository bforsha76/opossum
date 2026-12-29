"use client";

import { ProjectEstimateAwards } from "@/components/EstimateAward";
import DrawingRegister from "@/components/engineering/DrawingRegister";
import ComponentRegister from "@/components/engineering/ComponentRegister";
import ProjectTimeline from "@/components/projects/ProjectTimeline";
import ProjectReadinessPanel from "@/components/projects/ProjectReadinessPanel";
import ProjectMaterials from "@/components/projects/ProjectMaterials";

import Link from "next/link";
import { overall, type Card as WorkflowCard } from "@/components/projects/ChecklistBoard";
import RelatedKnowledgePanel from "./RelatedKnowledgePanel";

import { useCallback, useEffect, useRef, useState } from "react";



type MilestoneStatus = "not_started" | "in_progress" | "on_hold" | "completed";
type MilestoneTask = { id: string; title: string; status: string; reference_number: string };
type Milestone = {
  id: string; reference_number: string; name: string; description: string | null;
  status: MilestoneStatus; target_date: string | null; completed_at: string | null;
  sort_order: number; tasks: MilestoneTask[]; task_count: number; completed_task_count: number;
};
const milestoneStatuses: { value: MilestoneStatus; label: string }[] = [
  { value: "not_started", label: "Not Started" },
  { value: "in_progress", label: "In Progress" },
  { value: "on_hold", label: "On Hold" },
  { value: "completed", label: "Completed" },
];
function MilestonesPanel({
  showForm, setShowForm,
  projectId,
  workspaceId,
  canManageProjects,
  tasks,
}: {
  projectId: string;
  workspaceId: string;
  canManageProjects: boolean;
  tasks: Task[];
  showForm: boolean;
  setShowForm: (open: boolean) => void;
}) {
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [status, setStatus] = useState<MilestoneStatus>("not_started");
  const [selectedTasks, setSelectedTasks] = useState<string[]>([]);
  useEffect(() => {
    if (!showForm) return;
    function protectDraft(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, [showForm]);
  const [sortOrder, setSortOrder] = useState(1);
  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/milestones?workspaceId=${workspaceId}&projectId=${encodeURIComponent(projectId)}`, {
      credentials: "same-origin", cache: "no-store", signal,
    });
    const data: { milestones?: Milestone[]; error?: string } = await response.json();
    if (!response.ok) throw new Error(data.error || `Unable to load milestones (HTTP ${response.status}).`);
    if (!Array.isArray(data.milestones)) throw new Error("Invalid milestones response.");
    if (!signal?.aborted) setMilestones(data.milestones);
  }, [projectId, workspaceId]);
 useEffect(() => {
  const controller = new AbortController();

  const timer = window.setTimeout(() => {
    setLoading(true);
    setError(null);

    void load(controller.signal)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load milestones."
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
  }, 0);

  return () => {
    window.clearTimeout(timer);
    controller.abort();
  };
}, [load]);
  const assignedElsewhere = new Set(milestones.filter((m) => m.id !== editingId).flatMap((m) => m.tasks.map((t) => t.id)));
  function clearForm() {
    setEditingId(null); setName(""); setDescription(""); setTargetDate("");
    setStatus("not_started"); setSelectedTasks([]); setSortOrder(milestones.length + 1); setShowForm(false);
  }
  function startCreate() { if (!canManageProjects) return; clearForm(); setShowForm(true); setError(null); }
  function startEdit(m: Milestone) {
    if (!canManageProjects) return;
    setEditingId(m.id); setName(m.name); setDescription(m.description ?? "");
    setTargetDate(m.target_date?.slice(0, 10) ?? ""); setStatus(m.status);
    setSelectedTasks(m.tasks.map((t) => t.id)); setSortOrder(m.sort_order); setShowForm(true); setError(null);
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManageProjects || !name.trim() || saving) return;
    setSaving(true); setError(null);
    try {
      const response = await fetch("/api/milestones", {
        method: editingId ? "PATCH" : "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspaceId, projectId,
          ...(editingId ? { milestoneId: editingId, sortOrder } : {}),
          name: name.trim(), description: description.trim() || null,
          targetDate: targetDate || null, status, taskIds: selectedTasks,
        }),
      });
      const result: { error?: string } = await response.json();
      if (!response.ok) throw new Error(result.error || `Unable to save milestone (HTTP ${response.status}).`);
      await load();
      clearForm();
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to save milestone."); }
    finally { setSaving(false); }
  }
  async function updateStatus(m: Milestone, nextStatus: MilestoneStatus) {
    if (!canManageProjects || saving) return;
    setSaving(true); setError(null);
    try {
      const response = await fetch("/api/milestones", {
        method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: workspaceId, projectId, milestoneId: m.id, status: nextStatus }),
      });
      const result: { error?: string } = await response.json();
      if (!response.ok) throw new Error(result.error || `Unable to update status (HTTP ${response.status}).`);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to update status."); }
    finally { setSaving(false); }
  }
  return (
    <div className="mt-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-xl font-semibold">Project Milestones</h2>
          <p className="mt-1 text-sm text-[#A9BCD2]">Track major deliverables and their associated tasks.</p></div>
        {canManageProjects && !showForm && <button type="button" onClick={startCreate} className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]">+ Add Milestone</button>}
      </div>
      {error && <p role="alert" className="rounded-lg border border-[#7F4855] bg-[#2A3047] p-3 text-sm text-[#FECACA]">{error}</p>}
      {showForm && (
        <form onSubmit={(event) => void save(event)} className="space-y-4 rounded-xl border border-[#365B80] bg-[#142D48] p-5">
          <h3 className="font-semibold">{editingId ? "Edit Milestone" : "Create Milestone"}</h3>
          <label className="block text-sm">Milestone name
            <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} disabled={!canManageProjects || saving}
              className="mt-2 w-full rounded-lg border border-[#36516B] bg-[#10263E] px-3 py-2" placeholder="e.g. Fabrication Complete" />
          </label>
          <label className="block text-sm">Description (optional)
            <textarea maxLength={10000} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} disabled={!canManageProjects || saving}
              className="mt-2 w-full rounded-lg border border-[#36516B] bg-[#10263E] px-3 py-2" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">Target date
              <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} disabled={!canManageProjects || saving}
                className="mt-2 w-full rounded-lg border border-[#36516B] bg-[#10263E] px-3 py-2" />
            </label>
            <label className="block text-sm">Status
              <select value={status} onChange={(e) => setStatus(e.target.value as MilestoneStatus)} disabled={!canManageProjects || saving}
                className="mt-2 w-full rounded-lg border border-[#36516B] bg-[#10263E] px-3 py-2">
                {milestoneStatuses.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          </div>
          {editingId && <label className="block text-sm">Sequence position
            <input type="number" min={0} max={2147483647} step={1} value={sortOrder} disabled={!canManageProjects || saving}
              onChange={(e) => setSortOrder(Number(e.target.value))}
              className="mt-2 w-32 rounded-lg border border-[#36516B] bg-[#10263E] px-3 py-2" />
          </label>}
          <fieldset className="rounded-lg border border-[#294563] p-4">
            <legend className="px-2 text-sm font-semibold">Associated Tasks ({selectedTasks.length})</legend>
            <p className="mb-3 text-xs text-[#A9BCD2]">Each task can belong to only one milestone. Tasks assigned elsewhere are unavailable.</p>
            {tasks.length === 0 ? <p className="text-sm text-[#A9BCD2]">Create project tasks first to associate them with milestones.</p> : (
              <div className="max-h-48 space-y-2 overflow-y-auto">
                {tasks.map((task) => (
                  <label key={task.id} className={`flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm ${assignedElsewhere.has(task.id) ? "opacity-40" : "hover:bg-[#1B3856]"}`}>
                    <input type="checkbox" disabled={!canManageProjects || saving || assignedElsewhere.has(task.id)} checked={selectedTasks.includes(task.id)}
                      onChange={(e) => setSelectedTasks((current) => e.target.checked ? [...current, task.id] : current.filter((id) => id !== task.id))}
                      className="accent-[#60A5FA]" />
                    <span className="flex-1">{task.title}</span><span className="text-xs text-[#A9BCD2]">{task.completed ? "Completed" : "Open"}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={!canManageProjects || saving || !name.trim()} className="rounded-lg bg-[#2563EB] px-5 py-2 text-sm font-semibold disabled:opacity-50">{saving ? "Saving..." : editingId ? "Save Changes" : "Create Milestone"}</button>
            <button type="button" onClick={clearForm} disabled={!canManageProjects || saving} className="rounded-lg border border-[#36516B] px-5 py-2 text-sm hover:bg-[#1B3856]">Cancel</button>
          </div>
        </form>
      )}
      {loading ? <p className="text-sm text-[#A9BCD2]">Loading milestones...</p> : milestones.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#36516B] bg-[#142D48] p-6 text-sm text-[#A9BCD2]">No milestones yet. Create your first milestone to begin tracking major deliverables.</div>
      ) : (
        <div className="space-y-4">
          {milestones.map((m) => {
            const count = Number(m.task_count) || 0;
            const completed = Number(m.completed_task_count) || 0;
            const percent = count ? Math.round(completed / count * 100) : 0;
            return <article key={m.id} className="rounded-xl border border-[#36516B] bg-[#193653] p-5 transition-colors hover:border-[#60A5FA]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><p className="text-xs font-semibold text-[#93C5FD]">{m.reference_number} · Sequence {m.sort_order}</p>
                  <h3 className="mt-2 break-words text-lg font-semibold">{m.name}</h3>
                  {m.description && <p className="mt-2 whitespace-pre-wrap text-sm text-[#B6C7DA]">{m.description}</p>}</div>
                <button type="button" onClick={() => startEdit(m)} disabled={!canManageProjects || saving || showForm || m.description?.startsWith("Managed by Project Kanban")} className="rounded-lg border border-[#365B80] bg-[#142D48] px-3 py-2 text-sm text-[#BFDBFE] hover:bg-[#1B3856]">Edit</button>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
                <label className="flex items-center gap-2">Status
                  <select value={m.status} disabled={!canManageProjects || saving || showForm || m.description?.startsWith("Managed by Project Kanban")} onChange={(e) => void updateStatus(m, e.target.value as MilestoneStatus)}
                    className="rounded-lg border border-[#36516B] bg-[#10263E] px-3 py-2 text-[#EAF2FC]">
                    {milestoneStatuses.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <span className="text-[#B6C7DA]">Target: {m.target_date ? m.target_date.slice(0, 10) : "Not set"}</span>
                {m.completed_at && <span className="text-[#6EE7B7]">Completed: {new Date(m.completed_at).toLocaleDateString()}</span>}
              </div>
              <div className="mt-4 flex items-center justify-between text-sm"><span className="text-[#A9BCD2]">Task-based progress</span><span className="font-semibold">{completed} / {count} ({percent}%)</span></div>
              <div role="progressbar" aria-label={`${m.name} task progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
                className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#294563]">
                <div className="h-full rounded-full bg-[#60A5FA]" style={{ width: `${percent}%` }} />
              </div>
              {m.tasks.length > 0 && <div className="mt-4 border-t border-[#36516B] pt-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#A9BCD2]">Associated Tasks</p>
                <div className="space-y-1">{m.tasks.map((task) => <p key={task.id} className="text-sm text-[#D8E5F4]">{task.status === "completed" ? "✓" : "○"} {task.title}</p>)}</div>
              </div>}
            </article>;
          })}
        </div>
      )}
      <p className="text-xs text-[#A9BCD2]">Workflow milestones update from their linked tasks. Project Kanban shows weighted progress. Other milestones use manual status.</p>
    </div>
  );
}

type Priority = "Urgent" | "High" | "Normal" | "Low";
type Tab =
  | "Overview"
  | "Tasks"
  | "Milestones"
  | "Knowledge"
  | "Files"
  | "Activity"
  | "Settings";
type DatabaseProject = {
  id: string;
  reference_number: string;
  name: string;
  description: string | null;
  status: string;
  priority: string;
  workflow_stage?: string | null;
  start_date?: string | null;
  project_value: string | null;
  budget?: string | number | null;
  actual_cost?: string | number | null;
  lifecycle_status: string;
  created_at: string;
  updated_at: string;
  target_completion_date?: string | null;
};
// Monetary values are kept as decimal strings, without floating-point conversion.
function isProjectValue(value: unknown): value is string | null {
  return value === null ||
    (typeof value === "string" && /^\d{1,12}(\.\d{1,2})?$/.test(value));
}

function formatProjectValue(value: string | null | undefined): string {
  if (value === null) return "Not assigned";
  if (!isProjectValue(value)) return "Unavailable";

  const [dollars, fraction = ""] = value.split(".");
  return `$${dollars.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction.padEnd(2, "0")}`;
}

type DatabaseTask = {
  id: string;
  title: string;
  status: string;
  priority: string;
  sort_order: number | null;
  due_date: string | null;
};
type Task = {
  id: string;
  title: string;
  completed: boolean;
  priority: Priority;
  sequence: number;
  dueDate: string | null;
  status: string;
};
const priorityRank: Record<Priority, number> = { Urgent: 0, High: 1, Normal: 2, Low: 3 };
function orderProjectTasks(rows: Task[], card?: WorkflowCard): Task[] {
  const steps = new Map(card?.tasks.map(t => [t.id, t] as const));
  const last = Math.max(0, ...(card?.tasks.map(t => t.step) ?? []));
  let extra = last;
  return rows.map(row => {
    const step = steps.get(row.id);
    return step ? { ...row, sequence: step.step, completed: step.done,
      status: step.done ? "completed" : row.status === "completed" ? "not_started" : row.status }
      : { ...row, sequence: ++extra };
  }).sort((a,b) => a.sequence-b.sequence);
}

function convertTasks(rows: DatabaseTask[]): Task[] {
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    completed: row.status === "completed",
    priority: (["Urgent", "High", "Normal", "Low"].find(
      (value) => value.toLowerCase() === row.priority?.toLowerCase()
    ) ?? "Normal") as Priority,
    sequence: row.sort_order ?? 0,
    dueDate: row.due_date ?? null,
    status: row.status,
  })).sort((a, b) => a.sequence - b.sequence).map((task, index) => ({ ...task, sequence: index + 1 }));
}

export default function ProjectWorkspaceClient({
  projectId,
  workspaceId,
  canManageProjects,
}: {
  projectId: string;
  workspaceId: string;
  canManageProjects: boolean;
}) {
  const [project, setProject] = useState<DatabaseProject | null>(null);
 const [editProjectName, setEditProjectName] = useState("");
const [editProjectDescription, setEditProjectDescription] = useState("");

const [editProjectStatus, setEditProjectStatus] =
  useState("planning");

const [editProjectPriority, setEditProjectPriority] =
  useState("normal");
  const [editProjectTargetDate, setEditProjectTargetDate] =
  useState("");
  const [editProjectValue, setEditProjectValue] = useState("");

const [savingProjectSettings, setSavingProjectSettings] =
  useState(false);

const [projectSettingsError, setProjectSettingsError] =
  useState<string | null>(null);

const [projectSettingsSuccess, setProjectSettingsSuccess] =
  useState<string | null>(null);
  const [archivingProject, setArchivingProject] = useState(false);
  const [archiveProjectError, setArchiveProjectError] = useState<string | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [workflow, setWorkflow] = useState<WorkflowCard>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("Overview");
  const [sortMode, setSortMode] = useState<"sequence" | "priority">("sequence");
  const [newTask, setNewTask] = useState("");
  const [newPriority, setNewPriority] = useState<Priority>("Normal");
  const [newDueDate, setNewDueDate] = useState("");
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const taskElements = useRef<Record<string, HTMLDivElement | null>>({});

 useEffect(() => {
  const params = new URLSearchParams(window.location.search);

  const requestedTab = params.get("tab")?.toLowerCase();
  const requestedTaskId = params.get("taskId");

  const tabs: Tab[] = [
    "Overview",
    "Tasks",
    "Milestones",
    "Knowledge",
    "Files",
    "Activity",
    "Settings",
  ];

  const matchingTab = tabs.find(
    (item) => item.toLowerCase() === requestedTab
  );

  const timer = window.setTimeout(() => {
    if (requestedTaskId) {
      setTab("Tasks");
      setFocusedTaskId(requestedTaskId);
    } else {
      setFocusedTaskId(null);
      setTab(matchingTab ?? "Overview");
    }
  }, 0);

  return () => window.clearTimeout(timer);
}, [projectId]);

  useEffect(() => {
    if (loading || !focusedTaskId || tab !== "Tasks") return;
    const element = taskElements.current[focusedTaskId];
    if (!element) return;
    const section = element.closest("details");
    if (section) section.open = true;
    const frame = window.requestAnimationFrame(() => {
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      element.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, tasks, tab, focusedTaskId]);


  const reloadTasks = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(
      `/api/tasks?workspaceId=${workspaceId}&projectId=${encodeURIComponent(projectId)}`,
      { credentials: "same-origin", cache: "no-store", signal }
    );
    if (!response.ok) throw new Error(`Unable to load tasks (HTTP ${response.status}).`);
    const data: { tasks: DatabaseTask[] } = await response.json();
    if (!Array.isArray(data.tasks)) throw new Error("Invalid tasks response.");
    const responseBoard = await fetch(
      `/api/projects/checklist?workspaceId=${workspaceId}&projectId=${encodeURIComponent(projectId)}`,
      { credentials: "same-origin", cache: "no-store", signal }
    );
    if (!responseBoard.ok) throw new Error("Unable to refresh project progress. Please reload.");
    const cards: WorkflowCard[] = await responseBoard.json();
    if (!Array.isArray(cards)) throw new Error("Invalid project progress response.");
    if (!signal?.aborted) {
      const card = cards.find(c => c.id === projectId);
      setWorkflow(card);
      setTasks(orderProjectTasks(convertTasks(data.tasks), card));
    }
  }, [projectId, workspaceId]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      setProject(null);
      setWorkflow(undefined);
      setTasks([]);
      try {
        const response = await fetch(
          `/api/projects?workspaceId=${workspaceId}`,
          { credentials: "same-origin", cache: "no-store", signal: controller.signal }
        );
        if (!response.ok) throw new Error("Unable to load project information.");
        const data: { workspaceId: string; count: number; projects: DatabaseProject[] } = await response.json();
        if (
          data.workspaceId !== workspaceId ||
          !Array.isArray(data.projects) ||
          data.count !== data.projects.length
        ) {
          throw new Error("Invalid Projects workspace response.");
        }
        const selected = data.projects.find((item) => item.id === projectId);
        if (!selected || selected.lifecycle_status !== "active") throw new Error("Project unavailable.");
        if (!controller.signal.aborted) {
  setProject(selected);

  setEditProjectName(selected.name);
  setEditProjectDescription(selected.description ?? "");
  setEditProjectStatus(selected.status);
  setEditProjectPriority(selected.priority);
  setEditProjectValue(isProjectValue(selected.project_value) ? selected.project_value ?? "" : "");
 setEditProjectTargetDate(
  selected.target_completion_date?.slice(0, 10) ?? ""
);

  setProjectSettingsError(null);
  setProjectSettingsSuccess(null);
  setArchiveProjectError(null);
}
        await reloadTasks(controller.signal);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to load project.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [projectId, workspaceId, reloadTasks]);
async function saveProjectSettings(
  event: React.FormEvent<HTMLFormElement>
) {
  event.preventDefault();

  if (!canManageProjects || !project || savingProjectSettings || archivingProject) {
    return;
  }

  setProjectSettingsError(null);
  setProjectSettingsSuccess(null);

  if (!editProjectName.trim()) {
    setProjectSettingsError("Project name is required.");
    return;
  }

  const canEditProjectValue = isProjectValue(project.project_value);
  const nextProjectValue = editProjectValue.trim() || null;

  if (canEditProjectValue && !isProjectValue(nextProjectValue)) {
    setProjectSettingsError(
      "Enter a non-negative project value with up to 12 whole-number digits and two decimal places."
    );
    return;
  }

  setSavingProjectSettings(true);

  try {
    const response = await fetch("/api/projects", {
      method: "PATCH",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workspaceId: workspaceId,
        projectId: project.id,
        name: editProjectName.trim(),
        description: editProjectDescription.trim(),
        status: editProjectStatus,
        priority: editProjectPriority,
        targetCompletionDate: editProjectTargetDate || null,
        ...(canEditProjectValue ? { projectValue: nextProjectValue } : {}),
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error || `Unable to save project. HTTP ${response.status}`
      );
    }

    if (!data.project) {
      throw new Error("The server did not return the updated project.");
    }

    const updatedProject = data.project as Partial<DatabaseProject>;
    if (updatedProject.id !== project.id) {
      throw new Error("The server returned an unexpected project.");
    }

    if (canEditProjectValue && !isProjectValue(updatedProject.project_value)) {
      throw new Error("Settings were submitted, but the server did not confirm the project value. Reload the workspace before editing again.");
    }

    // Preserve fields that the PATCH response does not include.
    setProject((current) =>
      current && current.id === updatedProject.id ? { ...current, ...updatedProject } : current
    );
    if (isProjectValue(updatedProject.project_value)) {
      setEditProjectValue(updatedProject.project_value ?? "");
    }
    setProjectSettingsSuccess("Project settings saved successfully.");
  } catch (error) {
    setProjectSettingsError(
      error instanceof Error
        ? error.message
        : "Unable to save project settings."
    );
  } finally {
    setSavingProjectSettings(false);
  }
}
  // Archive only the central lifecycle record. Project data is preserved.
  async function archiveCurrentProject() {
    if (!canManageProjects || !project || project.id !== projectId || project.lifecycle_status !== "active" ||
        archivingProject || savingProjectSettings || busy) return;

    const confirmed = window.confirm(
      `Archive ${project.reference_number} - ${project.name}?\n\n` +
      "The project will be removed from the active portfolio and financial totals. " +
      "Saved project data, tasks, and milestones will be preserved. " +
      "Unsaved settings will not be saved. You can restore the project from Archived Projects."
    );
    if (!confirmed) return;

    setArchiveProjectError(null);
    setArchivingProject(true);
    try {
      const response = await fetch("/api/projects/lifecycle", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspaceId,
          projectId: project.id,
          action: "archive",
        }),
      });
      const data: { error?: string; project?: { id: string; lifecycle_status: string } } =
        await response.json();
      if (!response.ok) {
        throw new Error(data.error || `Unable to archive project (HTTP ${response.status}).`);
      }
      if (data.project?.id !== project.id || data.project.lifecycle_status !== "archived") {
        throw new Error("The archive result could not be confirmed. Return to All Projects and check its status before retrying.");
      }
      // A full navigation fetches current active projects and workspace tasks.
      window.location.replace("/projects");
    } catch (error) {
      setArchiveProjectError(error instanceof Error ? error.message : "Unable to archive project.");
      setArchivingProject(false);
    }
  }

  async function requestJson(url: string, method: "POST" | "PATCH", body: object) {
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result: { error?: string; tasks?: { id: string; sort_order: number }[] } = await response.json();
    if (!response.ok) throw new Error(result.error || `Request failed (HTTP ${response.status}).`);
    return result;
  }

  async function editTask(task: Task, changes: { completed?: boolean; priority?: Priority; dueDate?: string | null }) {
    if (!canManageProjects || busy) return;
    setBusy(true);
    setTaskError(null);
    try {
      const step = workflow?.tasks.find(t => t.id === task.id);
      if (workflow && step && changes.completed !== undefined) {
        if (step.step >= 8 || workflow.released) throw new Error("Use Project Kanban for material matching, purchasing and release.");
        const next = workflow.tasks.find(t => !t.done);
        if (step.done && workflow.tasks.some(t => t.done && t.step > step.step)
            && !window.confirm("Reopen this task and all later completed tasks? Stock reservations and orders stay in place.")) return;
        await requestJson("/api/projects/checklist", "POST", {
          workspaceId, projectId, taskId: task.id, undo: step.done,
          expectedNext: next?.id, expectedStage: workflow.stage
        });
        await reloadTasks();
        return;
      }
      await requestJson("/api/tasks", "PATCH", {
        workspaceId: workspaceId,
        taskId: task.id,
        title: task.title,
        status: (changes.completed ?? task.completed) ? "completed" : "not_started",
        priority: (changes.priority ?? task.priority).toLowerCase(),
        ...(Object.prototype.hasOwnProperty.call(changes, "dueDate") ? { dueDate: changes.dueDate } : {}),
      });
      setTasks((current) => current.map((item) => item.id === task.id ? {
        ...item,
        ...(changes.completed !== undefined ? { completed: changes.completed, status: changes.completed ? "completed" : "not_started" } : {}),
        ...(changes.priority !== undefined ? { priority: changes.priority } : {}),
        ...(Object.prototype.hasOwnProperty.call(changes, "dueDate") ? { dueDate: changes.dueDate ?? null } : {}),
      } : item));
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : "Unable to save task.");
    } finally {
      setBusy(false);
    }
  }

  async function moveTask(task: Task, direction: -1 | 1) {
    if (!canManageProjects || busy) return;
    setBusy(true);
    setTaskError(null);
    try {
      await requestJson("/api/tasks/reorder", "PATCH", {
        workspaceId: workspaceId,
        projectId,
        taskId: task.id,
        direction,
      });
      await reloadTasks();
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : "Unable to reorder task.");
    } finally {
      setBusy(false);
    }
  }

  async function addTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManageProjects || !newTask.trim() || busy) return;
    setBusy(true);
    setTaskError(null);
    try {
      await requestJson("/api/tasks", "POST", {
        workspaceId: workspaceId,
        projectId,
        title: newTask.trim(),
        description: null,
        status: "not_started",
        priority: newPriority.toLowerCase(),
        dueDate: newDueDate || null,
      });
      await reloadTasks();
      setNewTask("");
      setNewPriority("Normal");
      setNewDueDate("");
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : "Unable to create task.");
    } finally {
      setBusy(false);
    }
  }

  const completedCount = tasks.filter((task) => task.completed).length;
  const progressLabel = project?.status === "completed" || project?.workflow_stage === "completed"
    ? "100%" : overall(workflow);
  const progress = Number.parseFloat(progressLabel) || 0;
  const workflowSteps = new Map(workflow?.tasks.map(t => [t.id,t] as const));
  const nextStep = workflow?.tasks.find(t => !t.done);
  function checklistLocked(task: Task) {
    const step = workflowSteps.get(task.id);
    return !!step && (step.step >= 8 || !!workflow?.released || (!step.done && step.id !== nextStep?.id));
  }
  const visibleTasks = [...tasks].sort((a, b) => sortMode === "priority"
    ? priorityRank[a.priority] - priorityRank[b.priority] || Number(a.completed) - Number(b.completed) || a.sequence - b.sequence
    : a.sequence - b.sequence);
  const taskGroups = [
    { key: "planning", name: "Planning", first: 1, last: 1 },
    { key: "design", name: "Design/Engineering", first: 2, last: 8 },
    { key: "execution", name: "Purchasing", first: 9, last: 10 },
    { key: "review", name: "Review", first: 11, last: 11 },
    { key: "other", name: workflowSteps.size ? "Additional tasks" : "Project tasks", first: 0, last: 0 }
  ].map(group => ({
    ...group,
    milestone: workflow?.milestones.find(m => m.key === group.key),
    rows: visibleTasks.filter(t => {
      const step = workflowSteps.get(t.id)?.step ?? 0;
      return step >= group.first && step <= group.last;
    })
  })).filter(group => group.rows.length > 0);
  const today = new Date().toLocaleDateString("sv-SE");
  const overdueCount = tasks.filter((task) => !task.completed && task.dueDate && task.dueDate.slice(0, 10) < today).length;
  const outstandingCount = tasks.length - completedCount;
  const blockedTasks = tasks.filter((task) => !task.completed && task.status.toLowerCase() === "blocked");
  const overdueTasks = tasks.filter((task) => !task.completed && task.dueDate && task.dueDate.slice(0, 10) < today);
  const urgentTasks = tasks.filter((task) => !task.completed && task.priority === "Urgent");
  const highPriorityTasks = tasks.filter((task) => !task.completed && (task.priority === "High" || task.priority === "Urgent"));
  const upcomingTasks = tasks.filter((task) => {
    if (task.completed || !task.dueDate) return false;
    const deadline = task.dueDate.slice(0, 10);
    const sevenDays = new Date();
    sevenDays.setDate(sevenDays.getDate() + 7);
    return deadline >= today && deadline <= sevenDays.toLocaleDateString("sv-SE");
  }).sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  const targetDate = project?.target_completion_date?.slice(0, 10) ?? null;
  const targetOverdue = Boolean(targetDate && targetDate < today && progress < 100);
  const health = overdueTasks.length || blockedTasks.length || targetOverdue
    ? { label: "Attention required", detail: "Overdue work, blocked tasks, or a missed target needs review.", color: "border-[#36516B] border-l-4 border-l-[#F87171] bg-[#162F4A] text-[#E8F1FC]" }
    : urgentTasks.length || (targetDate && targetDate >= today && targetDate <= (() => { const d = new Date(); d.setDate(d.getDate() + 7); return d.toLocaleDateString("sv-SE"); })()) || upcomingTasks.length
      ? { label: "Monitor closely", detail: "Urgent work or approaching deadlines need attention.", color: "border-[#36516B] border-l-4 border-l-[#FBBF24] bg-[#162F4A] text-[#E8F1FC]" }
      : tasks.length === 0
        ? { label: "Not assessed", detail: "Add tasks to establish a project health baseline.", color: "border-[#36516B] border-l-4 border-l-[#94A3B8] bg-[#162F4A] text-[#E8F1FC]" }
        : { label: "On track", detail: "No current task-based warning conditions detected.", color: "border-[#36516B] border-l-4 border-l-[#34D399] bg-[#162F4A] text-[#E8F1FC]" };
  const formatDate = (value: string | null) => {
    if (!value) return "Not set";
    const [year, month, day] = value.slice(0, 10).split("-").map(Number);
    return new Date(year, month - 1, day).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  };
  const openTask = (taskId: string) => {
    setFocusedTaskId(taskId);
    setTab("Tasks");
  };


  return (
    <main className="min-h-screen bg-[#071525] px-6 py-10 text-[#EAF2FC] sm:px-10">
      <div className="mx-auto max-w-6xl">
        <Link href="/projects" className="text-sm font-medium text-[#93C5FD] hover:underline">&larr; All Projects</Link>
        {loading ? (
          <div className="mt-8 rounded-2xl bg-[#10263E] p-8">Loading project workspace...</div>
        ) : error ? (
          <div role="alert" className="mt-8 rounded-2xl border border-red-200 bg-[#10263E] p-8">
            <h1 className="text-xl font-semibold text-red-700">Unable to Open Project</h1>
            <p className="mt-3 text-sm">{error}</p>
          </div>
        ) : project ? (
          <div className="mt-8 space-y-6">
            <header className="rounded-2xl border border-[#294563] bg-[#10263E] p-6 sm:p-8">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#93C5FD]">OPSM CORE / PROJECT WORKSPACE</p>
              <p className="mt-5 text-xs font-medium text-[#93C5FD]">{project.reference_number}</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight">{project.name}</h1>
              <p className="mt-3 text-xs font-medium text-[#93C5FD]">
                {canManageProjects ? "Management access" : "Read-only access"}
              </p>
              <p className="mt-4 text-sm leading-6 text-[#A9BCD2]">{project.description || "No project description provided."}</p>
              <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                {[
                  ["Project Status", project.status.replaceAll("_", " ")],
                  ["Workflow Stage", project.workflow_stage || "planning"],
                  ["Priority", project.priority],
                  ["Record Status", project.lifecycle_status],
                  ["Project Progress", progressLabel],
                  ["Project Value (USD)", formatProjectValue(project.project_value)],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-[#1B3856] p-4">
                    <p className="text-xs text-[#A9BCD2]">{label}</p>
                    <p className="mt-2 font-semibold capitalize">{value}</p>
                  </div>
                ))}
              </div>
              <div className="mt-5 h-2 overflow-hidden rounded-full bg-[#294563]">
                <div className="h-full rounded-full bg-[#60A5FA]" style={{ width: `${progress}%` }} />
              </div>
            </header>

            <section className="rounded-2xl border border-[#294563] bg-[#10263E] p-5 sm:p-8">
              <nav aria-label="Project workspace sections" className="flex flex-wrap gap-2 border-b border-[#294563] pb-4">
                {(["Overview", "Tasks", "Milestones", "Knowledge", "Files", "Activity", "Settings"] as Tab[]).map((item) => (
                  <button key={item} type="button" disabled={archivingProject} onClick={() => setTab(item)}
                    aria-current={tab === item ? "page" : undefined}
                    className={`rounded-lg px-4 py-2 text-sm font-medium transition ${tab === item ? "bg-[#2563EB] text-white" : "bg-[#142D48] text-[#93C5FD] hover:bg-[#1B3856]"}`}>
                    {item}{item === "Milestones" && milestoneOpen && tab !== item ? " · Draft" : ""}
                  </button>
                ))}
              </nav>

              {tab === "Overview" && (
                <div className="mt-6 space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold">Project Overview</h2>
                      <p className="mt-1 text-sm text-[#A9BCD2]">Executive summary and operational details from live project tasks.</p>
                    </div>
                    <Link href={`/maker?projectId=${encodeURIComponent(project.id)}`}
                      className="rounded-lg border border-[#355979] px-4 py-2 text-sm font-semibold text-[#93C5FD] hover:bg-[#1B3856]">
                      Open in Maker
                    </Link>
                    {project.lifecycle_status === "active" && (
    <div className="flex flex-wrap items-center gap-2">
        <DrawingRegister key={workspaceId + ":" + projectId} workspaceId={workspaceId} projectId={projectId} projectName={project.name} />
        <ComponentRegister key={"component:" + workspaceId + ":" + projectId} workspaceId={workspaceId} projectId={projectId} projectName={project.name} />
    </div>
)}
                    <button type="button" onClick={() => setTab("Tasks")} className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]">Manage Tasks &rarr;</button>
                  </div>

                  <ProjectReadinessPanel key={workspaceId + ":" + projectId}
                    workspaceId={workspaceId} projectId={projectId}
                    openTask={id => { setFocusedTaskId(id); setTab("Tasks"); }} />
                  <ProjectEstimateAwards workspaceId={workspaceId} projectId={projectId} />
                  <ProjectMaterials key={workspaceId + ":" + projectId} workspaceId={workspaceId} projectId={projectId} canManage={canManageProjects} />

                  <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
                    <section className={`rounded-xl border p-5 ${health.color}`}>
                      <p className="text-xs font-semibold uppercase tracking-wider">Project Health &middot; Rule-based</p>
                      <p className={`mt-2 text-2xl font-bold ${health.label === "On track" ? "text-[#6EE7B7]" : health.label === "Monitor closely" ? "text-[#FCD34D]" : health.label === "Attention required" ? "text-[#FCA5A5]" : "text-[#CBD5E1]"}`}>{health.label}</p>
                      <p className="mt-2 text-sm leading-6">{health.detail}</p>
                      <p className="mt-3 text-xs opacity-80">Health reflects loaded tasks and available dates, not a predictive AI assessment.</p>
                    </section>
                    <section className="rounded-xl border border-[#294563] bg-[#142D48] p-5">
                      <div className="flex items-end justify-between gap-3">
                        <div><p className="text-xs font-semibold uppercase tracking-wider text-[#A9BCD2]">Project Completion</p><p className="mt-2 text-3xl font-bold">{progressLabel}</p></div>
                        <p className="text-sm text-[#A9BCD2]">{completedCount} of {tasks.length} completed</p>
                      </div>
                      <div role="progressbar" aria-label="Project completion" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="mt-4 h-3 overflow-hidden rounded-full bg-[#294563]">
                        <div className="h-full rounded-full bg-[#60A5FA] transition-all" style={{ width: `${progress}%` }} />
                      </div>
                      <p className="mt-3 text-xs text-[#A9BCD2]">Project progress uses milestone weights. Additional tasks count separately.</p>
                    </section>
                  </div>

                  <section aria-label="Task summary">
                    <h3 className="text-base font-semibold">Task Summary</h3>
                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                      {([
                        ["Total", tasks.length, "text-[#EAF2FC]"],
                        ["Completed", completedCount, "text-emerald-700"],
                        ["Outstanding", outstandingCount, "text-[#93C5FD]"],
                        ["High priority", highPriorityTasks.length, "text-amber-700"],
                        ["Blocked", blockedTasks.length, "text-red-700"],
                        ["Overdue", overdueCount, "text-red-700"],
                      ] as const).map(([label, value, color]) => (
                        <div key={label} className="rounded-xl border border-[#294563] bg-[#142D48] p-4">
                          <p className="text-xs text-[#A9BCD2]">{label}</p>
                          <p className={`mt-2 text-2xl font-semibold ${color}`}>{value}</p>
                        </div>
                      ))}
                    </div>
                  </section>

                  <div className="grid gap-5 lg:grid-cols-2">
                    <section className="rounded-xl border border-[#294563] p-5">
                      <h3 className="font-semibold">Schedule &amp; Deadlines</h3>
                      <div className="mt-4 rounded-lg bg-[#1B3856] p-3">
                        <p className="text-xs text-[#A9BCD2]">Project target completion</p>
                        <p className={`mt-1 font-semibold ${targetOverdue ? "text-red-700" : "text-[#93C5FD]"}`}>{formatDate(targetDate)}{targetOverdue ? " \u00B7 Past due" : ""}</p>
                      </div>
                      <p className="mt-4 text-sm font-medium">Due within 7 days: {upcomingTasks.length}</p>
                      {upcomingTasks.length === 0 ? (
                        <p className="mt-2 text-sm text-[#A9BCD2]">No outstanding tasks due within the next 7 days.</p>
                      ) : (
                        <div className="mt-3 space-y-2">
                          {upcomingTasks.slice(0, 5).map((task) => (
                            <button key={task.id} type="button" onClick={() => openTask(task.id)} className="flex w-full items-center justify-between gap-3 rounded-lg bg-[#142D48] px-3 py-2 text-left text-sm hover:bg-[#1B3856]">
                              <span className="min-w-0 truncate font-medium">{task.title}</span><span className="shrink-0 text-xs text-[#A9BCD2]">{formatDate(task.dueDate)}</span>
                            </button>
                          ))}
                          {upcomingTasks.length > 5 && <p className="text-xs text-[#A9BCD2]">+{upcomingTasks.length - 5} more in Tasks</p>}
                        </div>
                      )}
                    </section>

                    <section className="rounded-xl border border-[#294563] p-5">
                      <h3 className="font-semibold">Priority Alerts</h3>
                      <p className="mt-1 text-xs text-[#A9BCD2]">Select an item to open its task.</p>
                      {overdueTasks.length === 0 && blockedTasks.length === 0 && urgentTasks.length === 0 && !targetOverdue ? (
                        <p className="mt-4 rounded-lg border border-[#2F5C65] border-l-[3px] border-l-[#34D399] bg-[#17354A] p-3 text-sm text-[#B9ECDD]">✓ No overdue, blocked, or urgent task alerts.</p>
                      ) : (
                        <div className="mt-3 space-y-2">
                          {targetOverdue && <p className="rounded-lg border border-[#664B59] border-l-[3px] border-l-[#F87171] bg-[#2A3047] p-3 text-sm font-medium text-[#FECACA]">Project target completion date has passed.</p>}
                          {[
                            ...overdueTasks.map((task) => ({ task, reason: "Overdue" })),
                            ...blockedTasks.filter((task) => !overdueTasks.some((item) => item.id === task.id)).map((task) => ({ task, reason: "Blocked" })),
                            ...urgentTasks.filter((task) => !overdueTasks.some((item) => item.id === task.id) && !blockedTasks.some((item) => item.id === task.id)).map((task) => ({ task, reason: "Urgent" })),
                          ].slice(0, 6).map(({ task, reason }) => (
                            <button key={task.id} type="button" onClick={() => openTask(task.id)} className="flex w-full items-center justify-between gap-3 rounded-lg border border-[#664B59] bg-[#24334C] p-3 text-left transition hover:border-[#F87171] hover:bg-[#2D3B55]">
                              <span className="min-w-0 break-words text-sm font-medium text-[#E8F1FC]">{task.title}</span>
                              <span className="shrink-0 rounded-full bg-[#3D3449] px-2 py-1 text-xs font-semibold text-[#FCA5A5]">{reason} →</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>

                  <section className="rounded-xl border border-[#294563] bg-[#142D48] p-5">
                    <h3 className="font-semibold">Operational Snapshot</h3>
                    <p className="mt-2 text-sm leading-6 text-[#B6C7DA]">
                      {tasks.length === 0
                        ? "No task records yet. Add tasks to begin tracking progress and project health."
                        : `${completedCount} of ${tasks.length} tasks are complete. ${outstandingCount} remain outstanding. ${overdueTasks.length} are overdue, ${blockedTasks.length} are blocked, and ${urgentTasks.length} are urgent.`}
                    </p>
                    <button type="button" className="mt-3 text-sm text-[#93C5FD] underline" onClick={() => setTab("Activity")}>View project activity</button>
                  </section>
                </div>
              )}

              {tab === "Tasks" && (
                <div className="mt-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold">Tasks</h2>
                      <p className="mt-1 text-sm text-[#A9BCD2]">Project {progressLabel} · {completedCount} of {tasks.length} tasks complete</p>
                    </div>
                    <label className="flex items-center gap-2 text-sm">Sort by
                      <select value={sortMode} onChange={(event) => setSortMode(event.target.value as "sequence" | "priority")}
                        className="rounded-lg border border-[#294563] bg-[#142D48] px-3 py-2">
                        <option value="sequence">Workflow sequence</option>
                        <option value="priority">Priority within milestone</option>
                      </select>
                    </label>
                  </div>
                  {taskError && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{taskError}</p>}
                  <div className="mt-5 space-y-3">
                    {visibleTasks.length === 0 && <p className="text-sm text-[#A9BCD2]">No tasks yet. Add your first task below.</p>}
                    {taskGroups.map(group => (
                      <details key={group.key} open className="rounded-xl border border-[#36516B] bg-[#10263E] p-4">
                        <summary className="cursor-pointer text-sm font-semibold text-[#EAF2FC]">
                          {group.name} · {group.rows.filter(t => t.completed).length}/{group.rows.length}
                          {group.milestone && <span className="ml-2 text-[#80E5BF]">
                            {Number(group.milestone.percent.toFixed(1))}% complete · {group.milestone.weight}% weight
                          </span>}
                        </summary>
                        {group.key === "review" && !workflow?.released && <Link href="/projects" className="mt-3 block text-sm text-[#93C5FD] underline">Confirm handoff on Project Kanban</Link>}
                        {group.key === "execution" && <Link href="/projects" className="mt-3 block text-sm text-[#93C5FD] underline">Review materials and purchase orders on Project Kanban</Link>}
                        <div className="mt-3 space-y-3">
                        {group.rows.map((task, index) => (
                      <div
                         key={task.id}
                         ref={(element) => { taskElements.current[task.id] = element; }}
                         tabIndex={-1}
                         className={`scroll-mt-8 rounded-xl border p-4 outline-none transition-colors ${
                           focusedTaskId === task.id
                             ? "border-[#D88748] bg-[#4A352B] ring-2 ring-[#D88748]/50"
                             : "border-[#294563] bg-[#142D48]"
                         }`}
                       >
                        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
                          <span className="shrink-0 text-sm font-semibold text-[#93C5FD]">#{task.sequence}</span>
                          <label className="flex items-center gap-2 text-xs text-[#A9BCD2]">
                            <span className={task.dueDate && !task.completed && task.dueDate.slice(0, 10) < today ? "font-semibold text-red-700" : ""}>Due:</span>
                            <input type="date" value={task.dueDate?.slice(0, 10) ?? ""} disabled={!canManageProjects || busy}
                              onChange={(event) => void editTask(task, { dueDate: event.target.value || null })}
                              aria-label={`Due date for ${task.title}`}
                              className="w-[135px] rounded-md border border-[#294563] bg-[#142D48] px-2 py-1.5 text-xs" />
                          </label>
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="flex items-center gap-2 text-xs text-[#A9BCD2]">Priority
                              <select value={task.priority} disabled={!canManageProjects || busy}
                                onChange={(event) => void editTask(task, { priority: event.target.value as Priority })}
                                className="rounded-lg border border-[#294563] bg-[#142D48] px-2 py-1.5 text-sm text-[#EAF2FC]">
                                {(["Urgent", "High", "Normal", "Low"] as Priority[]).map((value) => <option key={value} value={value}>{value}</option>)}
                              </select>
                            </label>
                            {sortMode === "sequence" && !workflowSteps.size && (
                              <div className="flex gap-1">
                                <button type="button" title="Move up" aria-label={`Move ${task.title} up`} disabled={!canManageProjects || busy || index === 0}
                                  onClick={() => void moveTask(task, -1)} className="rounded-lg border border-[#294563] bg-[#10263E] px-3 py-1 disabled:opacity-30">↑</button>
                                <button type="button" title="Move down" aria-label={`Move ${task.title} down`} disabled={!canManageProjects || busy || index === visibleTasks.length - 1}
                                  onClick={() => void moveTask(task, 1)} className="rounded-lg border border-[#294563] bg-[#10263E] px-3 py-1 disabled:opacity-30">↓</button>
                              </div>
                            )}
                          </div>
                        </div>
                        <label className="mt-4 flex w-full cursor-pointer items-start gap-3 border-t border-[#294563] pt-4">
                          <input type="checkbox" checked={task.completed} disabled={!canManageProjects || busy || checklistLocked(task)}
                            onChange={() => void editTask(task, { completed: !task.completed })}
                            className="mt-1 shrink-0 accent-[#52644b]" />
                          <span className={`min-w-0 flex-1 break-words text-sm leading-6 ${task.completed ? "text-[#8296AC] line-through" : "text-[#EAF2FC]"}`}>{task.title}</span>
                        </label>
                      </div>
                        ))}
                        </div>
                      </details>
                    ))}
                  </div>
                  <form onSubmit={(event) => void addTask(event)} className="mt-7 rounded-xl border border-[#294563] p-5">
                    <h3 className="font-semibold">Add a Task</h3>
                    <label className="mt-4 block text-sm">Task description
                      <input value={newTask} required disabled={!canManageProjects || busy} onChange={(event) => setNewTask(event.target.value)}
                        placeholder="What needs to get done?" className="mt-2 w-full rounded-lg border border-[#294563] bg-[#142D48] px-3 py-2 text-[#EAF2FC]" />
                    </label>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      <label className="block text-sm">Initial priority
                        <select value={newPriority} disabled={!canManageProjects || busy} onChange={(event) => setNewPriority(event.target.value as Priority)}
                          className="mt-2 w-full rounded-lg border border-[#294563] bg-[#142D48] px-3 py-2">
                          {(["Urgent", "High", "Normal", "Low"] as Priority[]).map((value) => <option key={value}>{value}</option>)}
                        </select>
                      </label>
                      <label className="block text-sm">Due date (optional)
                        <input type="date" value={newDueDate} disabled={!canManageProjects || busy} onChange={(event) => setNewDueDate(event.target.value)}
                          className="mt-2 w-full rounded-lg border border-[#294563] bg-[#142D48] px-3 py-2" />
                      </label>
                    </div>
                    <button type="submit" disabled={!canManageProjects || busy || !newTask.trim()}
                      className="mt-4 rounded-lg bg-[#60A5FA] px-5 py-2.5 text-sm font-semibold text-[#071525] transition hover:bg-[#93C5FD] disabled:opacity-50">
                      {busy ? "Saving..." : "+ Add Task"}
                    </button>
                  </form>
                </div>
              )}

              {(tab === "Milestones" || milestoneOpen) && (
                <div hidden={tab !== "Milestones"}>
                  <MilestonesPanel projectId={projectId} workspaceId={workspaceId}
                    showForm={milestoneOpen} setShowForm={setMilestoneOpen}
                    canManageProjects={canManageProjects} tasks={tasks} />
                </div>
              )}

              {tab === "Knowledge" && (
                <RelatedKnowledgePanel
                  key={`${workspaceId}:${projectId}`}
                  workspaceId={workspaceId}
                  projectId={projectId}
                />
              )}
              {tab === "Files" && <div className="mt-6"><h2 className="text-xl font-semibold">Project Files</h2><p className="mt-2 text-sm text-[#A9BCD2]">File attachments are planned; uploads are not yet enabled.</p></div>}
              {tab === "Activity" && <ProjectTimeline key={workspaceId + ":" + projectId} workspaceId={workspaceId} projectId={projectId} />}
           {tab === "Settings" && (
  <div className="mt-6 max-w-3xl">

    <div className="mb-7">
      <h2 className="text-2xl font-semibold text-[#EAF2FC]">
        Project Settings
      </h2>

      <p className="mt-2 text-sm text-[#A9BCD2]">
        Manage your project&apos;s information and configuration.
      </p>
    </div>

    <form
      onSubmit={saveProjectSettings}
      className="rounded-2xl border border-[#294563] bg-[#142D48] p-6"
    >
      <fieldset disabled={!canManageProjects || archivingProject || savingProjectSettings} className="min-w-0 disabled:opacity-70">

      <label className="block text-sm font-medium">
        Project Name

        <input
          required
          maxLength={200}
          value={editProjectName}
          onChange={(event) =>
            setEditProjectName(event.target.value)
          }
          className="mt-2 w-full rounded-xl border border-[#365B80] bg-[#071525] px-4 py-3 text-white outline-none focus:border-[#60A5FA]"
        />
      </label>

      <label className="mt-6 block text-sm font-medium">
        Description

        <textarea
          value={editProjectDescription}
          onChange={(event) =>
            setEditProjectDescription(event.target.value)
          }
          rows={4}
          className="mt-2 w-full rounded-xl border border-[#365B80] bg-[#071525] px-4 py-3 text-white outline-none focus:border-[#60A5FA]"
        />
      </label>

      <div className="mt-6 grid gap-5 sm:grid-cols-2">

        <label className="block text-sm font-medium">
          Project Status

          <select
            value={editProjectStatus}
            onChange={(event) =>
              setEditProjectStatus(event.target.value)
            }
            className="mt-2 w-full rounded-xl border border-[#365B80] bg-[#071525] px-4 py-3 text-white"
          >
            <option value="planning">Planning</option>
            <option value="active">Active</option>
            <option value="on_hold">On Hold</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>

        <label className="block text-sm font-medium">
          Priority

          <select
            value={editProjectPriority}
            onChange={(event) =>
              setEditProjectPriority(event.target.value)
            }
            className="mt-2 w-full rounded-xl border border-[#365B80] bg-[#071525] px-4 py-3 text-white"
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </label>
       <label className="mt-6 block text-sm font-medium">
  Target Completion Date

  <input
    type="date"
    value={editProjectTargetDate}
    onChange={(event) =>
      setEditProjectTargetDate(event.target.value)
    }
    className="mt-2 w-full rounded-xl border border-[#365B80] bg-[#071525] px-4 py-3 text-white outline-none focus:border-[#60A5FA]"
  />

  <span className="mt-2 block text-xs text-[#A9BCD2]">
    Set or change the project&apos;s expected completion date.
    Leave blank to remove the deadline.
  </span>
</label>

      </div>

      <div className="mt-6 space-y-2">
        <label
          htmlFor="edit-project-value"
          className="block text-sm font-medium"
        >
          Project Value (USD)
        </label>
        <div className="relative">
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-[#94A3B8]">
            $
          </span>
          <input
            id="edit-project-value"
            type="text"
            inputMode="decimal"
            value={editProjectValue}
            onChange={(event) => setEditProjectValue(event.target.value)}
            placeholder="0.00"
            disabled={!canManageProjects || savingProjectSettings || !isProjectValue(project.project_value)}
            aria-describedby="edit-project-value-help"
            className="w-full rounded-xl border border-[#365B80] bg-[#071525] py-3 pl-9 pr-4 text-white outline-none focus:border-[#60A5FA] disabled:opacity-50"
          />
        </div>
        <p id="edit-project-value-help" className="text-xs text-[#A9BCD2]">
          {isProjectValue(project.project_value)
            ? "Estimated or contracted project revenue. Leave blank to remove the assigned value, or enter 0.00 for a zero-dollar project."
            : "Project value is unavailable. Reload the workspace before editing this field."}
        </p>
      </div>

      {projectSettingsError && (
        <p
          role="alert"
          className="mt-6 rounded-xl border border-red-500/40 bg-red-950/40 p-4 text-sm text-red-300"
        >
          {projectSettingsError}
        </p>
      )}

      {projectSettingsSuccess && (
        <p
          role="status"
          className="mt-6 rounded-xl border border-green-500/40 bg-green-950/30 p-4 text-sm text-green-300"
        >
          {projectSettingsSuccess}
        </p>
      )}

      <div className="mt-8 flex justify-end border-t border-[#294563] pt-6">

        <button
          type="submit"
          disabled={!canManageProjects || archivingProject || savingProjectSettings || !editProjectName.trim()}
          className="rounded-xl bg-[#60A5FA] px-6 py-3 text-sm font-bold text-[#071525] transition hover:bg-[#93C5FD] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {savingProjectSettings
            ? "Saving Changes..."
            : "Save Project Settings"}
        </button>

      </div>

      </fieldset>
    </form>

    <section className="mt-6 rounded-xl border border-amber-500/30 bg-[#10263E] p-5" aria-label="Project lifecycle">
      <h3 className="font-semibold text-[#EAF2FC]">Project Lifecycle</h3>
      <p className="mt-2 text-sm leading-6 text-[#A9BCD2]">
        Archiving removes this project from active workflows and portfolio financial totals.
        Saved project details, financial values, tasks, milestones, and relationships are retained.
        Restore the project from Archived Projects to resume work.
      </p>
      <p className="mt-3 text-xs text-[#A9BCD2]">
        Only workspace owners and administrators can archive or restore projects. Permanent deletion is not available.
      </p>
      {archiveProjectError && (
        <p role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-950/30 p-3 text-sm text-red-300">
          {archiveProjectError}
        </p>
      )}
      <button
        type="button"
        disabled={!canManageProjects || archivingProject || savingProjectSettings || busy || project.lifecycle_status !== "active"}
        onClick={() => void archiveCurrentProject()}
        className="mt-5 rounded-xl border border-amber-500/50 bg-amber-950/30 px-5 py-3 text-sm font-semibold text-amber-200 transition hover:bg-amber-950/60 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {archivingProject ? "Archiving Project..." : "Archive Project"}
      </button>
    </section>

  </div>
)}
            </section>

          </div>
        ) : null}
      </div>
    </main>
  );
}
// Engineering match 062
