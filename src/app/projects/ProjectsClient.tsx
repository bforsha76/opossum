"use client";
import ChecklistBoard, { type Card as BoardCard, overall, laneName } from "@/components/projects/ChecklistBoard";

 function getProjectDeadline(
  targetDate: string | null | undefined,
  projectStatus: string
) {
  if (!targetDate) {
    return {
      label: "No target date",
      color: "text-[#94A3B8]",
      background: "bg-[#1E293B]",
      border: "border-[#475569]",
    };
  }

  const dateOnly = targetDate.slice(0, 10);
  const [year, month, day] = dateOnly.split("-").map(Number);
  const deadline = new Date(Date.UTC(year, month - 1, day));

  if (
    !Number.isFinite(deadline.getTime()) ||
    deadline.toISOString().slice(0, 10) !== dateOnly
  ) {
    return {
      label: "Invalid target date",
      color: "text-[#94A3B8]",
      background: "bg-[#1E293B]",
      border: "border-[#475569]",
    };
  }

  const formatted = deadline.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

  if (projectStatus === "completed") {
    return {
      label: `Completed . ${formatted}`,
      color: "text-[#6EE7B7]",
      background: "bg-[#064E3B]/30",
      border: "border-[#047857]",
    };
  }

  const now = new Date();

  const today = Date.UTC(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  );

  const remainingDays = Math.round(
    (deadline.getTime() - today) / 86_400_000
  );

  if (remainingDays < 0) {
    return {
      label: `Overdue . ${formatted}`,
      color: "text-[#FCA5A5]",
      background: "bg-[#7F1D1D]/30",
      border: "border-[#B91C1C]",
    };
  }

  if (remainingDays <= 7) {
    return {
      label: `Due soon . ${formatted}`,
      color: "text-[#FCD34D]",
      background: "bg-[#78350F]/30",
      border: "border-[#B45309]",
    };
  }

  return {
    label: `Target . ${formatted}`,
    color: "text-[#93C5FD]",
    background: "bg-[#1E3A5F]",
    border: "border-[#3B82F6]",
  };
}

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  MetricCard,
  ModuleHeader,
  ModulePage,
  StatusBadge,
} from "@/components/ui/OpossumUI";
import { getModuleDefinition } from "@/lib/config/modules";

const moduleDefinition = getModuleDefinition("projects");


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
  project_record_id: string;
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
type WorkflowStage = "planning" | "design" | "execution" | "review" | "completed";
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
 target_completion_date?: string | null;
 project_value: string | null;
};

// OPOSSUM CORE - Exact USD project value arithmetic.
function projectValueToCents(value: string | null | undefined): bigint | null {
  if (typeof value !== "string" || !/^\d{1,12}(\.\d{1,2})?$/.test(value)) {
    return null;
  }

  const [dollars, fraction = ""] = value.split(".");
  return BigInt(dollars) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}

function formatProjectCents(cents: bigint): string {
  const dollars = cents / BigInt(100);
  const fraction = (cents % BigInt(100)).toString().padStart(2, "0");
  return `$${dollars.toLocaleString("en-US")}.${fraction}`;
}

function displayProjectValue(value: string | null | undefined): string {
  if (value === null) return "Not assigned";
  const cents = projectValueToCents(value);
  return cents === null ? "Unavailable" : formatProjectCents(cents);
}

function summarizeProjectValues(projects: DatabaseProject[]) {
  const summary = {
    total: BigInt(0),
    planning: BigInt(0),
    active: BigInt(0),
    on_hold: BigInt(0),
    completed: BigInt(0),
    unassigned: 0,
    unavailable: 0,
  };

  for (const project of projects) {
    if (project.lifecycle_status !== "active" || project.status === "cancelled") {
      continue;
    }

    if (project.project_value === null) {
      summary.unassigned++;
      continue;
    }

    const cents = projectValueToCents(project.project_value);
    if (cents === null) {
      summary.unavailable++;
      continue;
    }

    // A completed workflow counts as completed value without changing project status.
    const financialStatus =
      project.workflow_stage === "completed" ? "completed" : project.status;

    summary.total += cents;
    summary[financialStatus] += cents;
  }

  return summary;
}

// OPOSSUM CORE - Archived projects are loaded separately from the active portfolio.
type ArchivedProject = DatabaseProject & { archived_at: string | null };

// The server is the authority for deletion; the dialog is a confirmation aid.
function PermanentDeleteDialog({
  project,
  confirmation,
  onConfirmationChange,
  error,
  blockers,
  busy,
  canDelete,
  onCancel,
  onConfirm,
}: {
  project: ArchivedProject;
  confirmation: string;
  onConfirmationChange: (value: string) => void;
  error: string | null;
  blockers: string[];
  busy: boolean;
  canDelete: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="permanent-delete-title"
      aria-describedby="permanent-delete-warning"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-2xl border border-red-500/50 bg-[#10263E] p-6 text-[#E8F2FF] shadow-2xl backdrop:bg-black/75 sm:p-8"
    >
      <p className="text-xs font-semibold uppercase tracking-widest text-red-300">Irreversible action</p>
      <h2 id="permanent-delete-title" className="mt-2 text-2xl font-bold text-white">
        Permanently Delete Project
      </h2>
      <p id="permanent-delete-warning" className="mt-3 text-sm leading-6 text-[#DCEBFA]">
        This project will be permanently removed from OPOSSUM and cannot be restored through the application.
        Historical audit information, including the stored project value and membership details, will remain.
        Protected dependencies prevent deletion; they are not automatically removed.
      </p>

      <div className="mt-5 space-y-2 rounded-xl border border-[#355979] bg-[#071525] p-4 text-sm">
        <p className="break-words font-semibold text-white">{project.name}</p>
        <p className="text-[#A9C3D9]">Reference: <span className="font-mono font-semibold text-white">{project.reference_number}</span></p>
        <p className="text-[#A9C3D9]">Stored value: <span className="font-semibold text-white">{displayProjectValue(project.project_value)}</span></p>
      </div>

      <label htmlFor="permanent-delete-reference" className="mt-5 block text-sm font-semibold text-[#DCEBFA]">
        Type {project.reference_number} exactly to confirm
      </label>
      <input
        id="permanent-delete-reference"
        type="text"
        value={confirmation}
        onChange={(event) => onConfirmationChange(event.target.value)}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={256}
        disabled={busy || !canDelete || error !== null}
        className="mt-2 w-full rounded-xl border border-[#355979] bg-[#071525] px-4 py-3 font-mono text-white outline-none focus:border-red-400 disabled:opacity-50"
      />
      <p className="mt-2 text-xs text-[#A9C3D9]">Confirmation is case-sensitive. Do not include extra spaces.</p>

      {error && (
        <div role="alert" className="mt-4 rounded-xl border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-200">
          <p>{error}</p>
          {blockers.length > 0 && (
            <>
              <p className="mt-2 font-semibold">Protected dependencies:</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {blockers.map((blocker) => (
                  <li key={blocker} className="break-words">{blocker.replaceAll("_", " ")}</li>
                ))}
              </ul>
              <p className="mt-2">Keep the project archived, or restore it to review its dependencies.</p>
            </>
          )}
        </div>
      )}

      <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-[#294563] pt-5">
        <button
          type="button"
          autoFocus
          onClick={onCancel}
          disabled={busy}
          className="rounded-xl border border-[#355979] bg-[#142D48] px-5 py-3 text-sm font-semibold text-[#DCEBFA] hover:bg-[#1B3856] disabled:opacity-50"
        >
          {error ? "Close" : "Cancel"}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy || !canDelete || error !== null || confirmation !== project.reference_number}
          className="rounded-xl border border-red-500/60 bg-red-700 px-5 py-3 text-sm font-bold text-white hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Deleting..." : "Permanently Delete"}
        </button>
      </div>
    </dialog>
  );
}

function ArchivedProjectsView({
  workspaceId,
  canManageProjects,
  isWorkspaceOwner,
  onBack,
}: {
  workspaceId: string;
  canManageProjects: boolean;
  isWorkspaceOwner: boolean;
  onBack: () => void;
}) {
  const [projects, setProjects] = useState<ArchivedProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [canPermanentlyDelete, setCanPermanentlyDelete] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ArchivedProject | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBlockers, setDeleteBlockers] = useState<string[]>([]);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  // A ref closes the gap before React renders disabled controls.
  const mutationInProgress = useRef(false);
  const busy = restoringId !== null || deleting;

  useEffect(() => {
    const controller = new AbortController();
    async function loadArchivedProjects() {
      try {
        const response = await fetch(
          `/api/projects/lifecycle?workspaceId=${workspaceId}`,
          { credentials: "same-origin", cache: "no-store", signal: controller.signal }
        );
        const data: {
          projects?: ArchivedProject[];
          error?: string;
          workspaceId?: string;
          count?: number;
          permissions?: { canPermanentlyDelete?: boolean };
        } = await response.json();
        if (!response.ok) throw new Error(data.error || `Unable to load archived projects (HTTP ${response.status}).`);
        if (
          data.workspaceId !== workspaceId ||
          !Array.isArray(data.projects) ||
          data.count !== data.projects.length ||
          data.projects.some((project) => project.lifecycle_status !== "archived") ||
          new Set(data.projects.map(project => project.id)).size !== data.projects.length
        ) {
          throw new Error("Invalid archived projects response.");
        }
        if (!controller.signal.aborted) {
          setProjects(data.projects);
          // Missing or invalid permission data must never expose deletion controls.
          setCanPermanentlyDelete(
            canManageProjects &&
            isWorkspaceOwner &&
            data.workspaceId === workspaceId &&
            data.permissions?.canPermanentlyDelete === true
          );
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setCanPermanentlyDelete(false);
          setLoadError(error instanceof Error ? error.message : "Unable to load archived projects.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadArchivedProjects();
    return () => controller.abort();
  }, [reloadVersion, workspaceId, canManageProjects, isWorkspaceOwner]);

  function reloadArchivedProjects() {
    setCanPermanentlyDelete(false);
    setProjects([]);
    setLoadError(null);
    setRestoreError(null);
    setLoading(true);
    setReloadVersion((current) => current + 1);
  }

  function retryLoad() {
    if (mutationInProgress.current || deleteTarget) return;
    setDeleteNotice(null);
    reloadArchivedProjects();
  }

  function openDeleteDialog(project: ArchivedProject) {
    if (!isWorkspaceOwner || !canPermanentlyDelete || mutationInProgress.current || loading || loadError || deleteTarget) return;
    setDeleteTarget(project);
    setConfirmation("");
    setDeleteError(null);
    setDeleteBlockers([]);
    setDeleteNotice(null);
    setRestoreError(null);
  }

  function closeDeleteDialog() {
    if (mutationInProgress.current) return;
    setDeleteTarget(null);
    setConfirmation("");
    setDeleteError(null);
    setDeleteBlockers([]);
  }

  async function deleteProject() {
    const project = deleteTarget;
    if (
      !project || !isWorkspaceOwner || !canPermanentlyDelete || mutationInProgress.current ||
      loading || loadError || deleteError || confirmation !== project.reference_number
    ) return;

    mutationInProgress.current = true;
    setDeleting(true);
    try {
      const response = await fetch("/api/projects/lifecycle", {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspaceId,
          projectId: project.id,
          confirmationReference: confirmation,
        }),
      });
      const data: {
        error?: string;
        code?: string;
        blockers?: unknown;
        projectId?: string;
        referenceNumber?: string;
      } = await response.json();

      if (!response.ok) {
        if (response.status === 409 && data.code === "dependencies_exist") {
          setDeleteBlockers(Array.isArray(data.blockers)
            ? [...new Set(data.blockers.filter((value): value is string => typeof value === "string"))]
            : []);
          setDeleteError(data.error || "Protected dependencies prevent permanent deletion.");
        } else {
          // A stale permission, target, or uncertain result requires a fresh list.
          setCanPermanentlyDelete(false);
          setDeleteError(`${data.error || `Unable to delete project (HTTP ${response.status}).`} Close this dialog and refresh the archived list before retrying.`);
        }
        return;
      }

      if (data.projectId !== project.id || data.referenceNumber !== project.reference_number) {
        throw new Error("The deletion result could not be confirmed.");
      }

      setDeleteTarget(null);
      setConfirmation("");
      setDeleteNotice(`${project.reference_number} was permanently deleted. Historical audit information was retained.`);
      reloadArchivedProjects();
    } catch (error) {
      setCanPermanentlyDelete(false);
      setDeleteError(`${error instanceof Error ? error.message : "Unable to confirm permanent deletion."} Close this dialog and refresh the archived list to verify the project state before retrying.`);
    } finally {
      mutationInProgress.current = false;
      setDeleting(false);
    }
  }

  async function restoreProject(project: ArchivedProject) {
    if (!canManageProjects) return;
    if (mutationInProgress.current || loading || loadError || deleteTarget) return;
    if (!window.confirm(`Restore ${project.reference_number} - ${project.name}?\n\nThe project will return to the active portfolio with its saved information and eligible financial value.`)) return;

    mutationInProgress.current = true;
    setRestoringId(project.id);
    setRestoreError(null);
    setDeleteNotice(null);
    try {
      const response = await fetch("/api/projects/lifecycle", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: workspaceId, projectId: project.id, action: "restore" }),
      });
      const data: { error?: string; project?: { id: string; lifecycle_status: string } } = await response.json();
      if (!response.ok) throw new Error(data.error || `Unable to restore project (HTTP ${response.status}).`);
      if (data.project?.id !== project.id || data.project.lifecycle_status !== "active") {
        throw new Error("The restore result could not be confirmed. Refresh the archived list before retrying.");
      }
      // Reload active projects and tasks together; never merge a lifecycle-only response.
      window.location.replace("/projects");
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : "Unable to restore project.");
      mutationInProgress.current = false;
      setRestoringId(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#071525] px-4 py-8 text-[#E8F2FF] sm:px-8">
      <div className="mx-auto max-w-[1600px]">
        <header className="flex flex-wrap items-start justify-between gap-5 border-b border-[#244A6A] pb-7">
          <div>
            <button type="button" onClick={onBack} disabled={busy || deleteTarget !== null} className="text-sm font-medium text-[#9FC9EC] hover:text-white disabled:opacity-50">Back to Projects</button>
            <p className="mt-6 text-xs font-semibold uppercase tracking-[0.23em] text-[#60A5FA]">OPOSSUM CORE / MODULE 01</p>
            <h1 className="mt-2 text-4xl font-semibold tracking-tight">Archived Projects</h1>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-[#A5BFD6]">Archived projects are retained but excluded from active workflows and portfolio financial totals. Restoring a project reinstates its original information and workflow stage.</p>
          </div>
          <button type="button" onClick={retryLoad} disabled={loading || busy || deleteTarget !== null} className="rounded-xl border border-[#355979] bg-[#142D48] px-5 py-3 text-sm font-semibold text-[#93C5FD] hover:bg-[#1B3856] disabled:opacity-50">Refresh Archived List</button>
        </header>
        <section aria-label="Archived project records" className="mt-7 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold text-white">Retained Project Records</h2>
            {!loading && !loadError && <span className="rounded-full border border-[#365B80] bg-[#142D48] px-4 py-2 text-sm font-semibold text-[#93C5FD]">{projects.length} archived</span>}
          </div>
          <p className="mb-4 text-xs text-[#A9C3D9]">Only workspace owners and administrators can view and restore archived projects. Only active workspace owners can permanently delete eligible archived projects.</p>
          {deleteNotice && <p role="status" className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-4 text-sm text-emerald-200">{deleteNotice}</p>}
          {restoreError && <p role="alert" className="mb-4 rounded-xl border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-300">{restoreError}</p>}
          {loading ? (
            <p role="status" className="py-6 text-sm text-[#A9C3D9]">Loading archived projects...</p>
          ) : loadError ? (
            <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 text-sm text-amber-200">{loadError}</p>
          ) : projects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#365B80] p-6 text-sm text-[#A9C3D9]">There are no archived projects in this workspace.</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#284663]">
              <table className="w-full min-w-[840px] text-left text-sm">
                <thead className="bg-[#142E49] text-xs uppercase tracking-wider text-[#A7C7E2]"><tr>
                  <th scope="col" className="p-4">Project</th>
                  <th scope="col" className="p-4">Business Status</th>
                  <th scope="col" className="p-4">Workflow Stage</th>
                  <th scope="col" className="p-4 text-right">Stored Value (USD)</th>
                  <th scope="col" className="p-4">Archived On</th>
                  <th scope="col" className="p-4">Actions</th>
                </tr></thead>
                <tbody>{projects.map((project) => (
                  <tr key={project.id} className="border-t border-[#284663]">
                    <td className="p-4"><span className="block text-xs text-[#8ABAF1]">{project.reference_number}</span><span className="font-semibold">{project.name}</span></td>
                    <td className="p-4 capitalize">{project.status.replaceAll("_", " ")}</td>
                    <td className="p-4 capitalize">{project.workflow_stage}</td>
                    <td className="p-4 whitespace-nowrap text-right font-semibold tabular-nums text-[#A9C3D9]">{displayProjectValue(project.project_value)}</td>
                    <td className="p-4 whitespace-nowrap">{project.archived_at ? new Date(project.archived_at).toLocaleDateString("en-US") : "Not recorded"}</td>
                    <td className="p-4">
                      <div className="flex flex-wrap items-center gap-3">
                        <button type="button" disabled={!canManageProjects || busy || deleteTarget !== null} onClick={() => void restoreProject(project)} aria-label={`Restore ${project.name}`} className="whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-4 py-2 text-xs font-semibold text-[#6EE7B7] hover:bg-emerald-950/60 disabled:opacity-50">{restoringId === project.id ? "Restoring..." : "Restore Project"}</button>
                        {canPermanentlyDelete && (
                          <button type="button" disabled={busy || deleteTarget !== null} onClick={() => openDeleteDialog(project)} aria-label={`Permanently delete ${project.name}`} className="whitespace-nowrap rounded-lg border border-red-500/40 bg-red-950/30 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-950/60 disabled:opacity-50">Permanently Delete</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      {deleteTarget && (
        <PermanentDeleteDialog
          project={deleteTarget}
          confirmation={confirmation}
          onConfirmationChange={setConfirmation}
          error={deleteError}
          blockers={deleteBlockers}
          busy={deleting}
          canDelete={canPermanentlyDelete}
          onCancel={closeDeleteDialog}
          onConfirm={() => void deleteProject()}
        />
      )}
    </main>
  );
}

export default function ProjectsClient({
  workspaceId,
  canManageProjects,
  isWorkspaceOwner,
  view = "projects",
  selectedProjectId,
}: {
  workspaceId: string;
  canManageProjects: boolean;
  isWorkspaceOwner: boolean;
  view?: "projects" | "maker";
  selectedProjectId?: string;
}) {
  const showBoard = view === "maker";
  const [workflowCards,setWorkflowCards]=useState<BoardCard[]>([]);
  const [showArchivedProjects, setShowArchivedProjects] = useState(false);
  const [portfolioSearch, setPortfolioSearch] = useState("");
  const [portfolioPriority, setPortfolioPriority] = useState("all");

  // OPOSSUM CORE - Consolidated PostgreSQL workspace data

  const [databaseProjects, setDatabaseProjects] =
    useState<DatabaseProject[]>([]);

  const [databaseTasks, setDatabaseTasks] =
    useState<DatabaseTaskForWorkspace[]>([]);

  const [databaseProjectsLoading, setDatabaseProjectsLoading] =
    useState(true);

  const [databaseProjectsError, setDatabaseProjectsError] =
    useState<string | null>(null);

  const [postgresWorkspaceLoading, setPostgresWorkspaceLoading] =
    useState(true);

  const [postgresWorkspaceError, setPostgresWorkspaceError] =
    useState<string | null>(null);

  const [movingProjectId, setMovingProjectId] =
    useState<string | null>(null);

  const [draggedProjectId, setDraggedProjectId] =
    useState<string | null>(null);

  const [workflowError, setWorkflowError] =
    useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();


    // Retrieve all active workspace projects.
    async function loadProjects() {
      try {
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
            `Unable to load projects (HTTP ${response.status}).`
          );
        }

        const data: {
          workspaceId: string;
          count: number;
          projects: DatabaseProject[];
        } = await response.json();

        if (
          data.workspaceId !== workspaceId ||
          !Array.isArray(data.projects) ||
          data.count !== data.projects.length ||
          data.projects.some(
            project => project.lifecycle_status !== "active"
          ) ||
          new Set(data.projects.map(project => project.id)).size !== data.projects.length
        ) {
          throw new Error("Invalid Projects workspace response.");
        }

        if (!controller.signal.aborted) {
          setDatabaseProjects(data.projects);
          setDatabaseProjectsError(null);
        }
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

    // Retrieve all active workspace tasks in one request.
    async function loadTasks() {
      try {
        const response = await fetch(
          `/api/tasks?workspaceId=${workspaceId}&scope=workspace`,
          {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(
            `Unable to load workspace tasks (HTTP ${response.status}).`
          );
        }

        const data: {
          workspaceId: string;
          projectId: string | null;
          count: number;
          tasks: DatabaseTaskForWorkspace[];
        } = await response.json();

        if (
          data.workspaceId !== workspaceId ||
          data.projectId !== null ||
          !Array.isArray(data.tasks) ||
          data.count !== data.tasks.length ||
          new Set(data.tasks.map(task => task.id)).size !== data.tasks.length
        ) {
          throw new Error("Invalid workspace tasks response.");
        }

        if (!controller.signal.aborted) {
          setDatabaseTasks(data.tasks);
          setPostgresWorkspaceError(null);
        }
      } catch (error) {
        if (controller.signal.aborted) return;

        setPostgresWorkspaceError(
          error instanceof Error
            ? error.message
            : "Unable to load workspace tasks."
        );
      } finally {
        if (!controller.signal.aborted) {
          setPostgresWorkspaceLoading(false);
        }
      }
    }

    // Load projects and tasks concurrently.
    void loadProjects();
    void loadTasks();

    return () => controller.abort();
  }, [workspaceId]);

const [name, setName] = useState("");
const [description, setDescription] = useState("");
const [projectValue, setProjectValue] = useState("");

const [showForm, setShowForm] = useState(false);
  const [quickTaskRequested, setQuickTaskRequested] = useState(false);

const [creatingProject, setCreatingProject] = useState(false);

const [createProjectError, setCreateProjectError] =
  useState<string | null>(null);


useEffect(() => {
  const params = new URLSearchParams(window.location.search);
  const action = params.get("action");

  const timer = window.setTimeout(() => {
    if (canManageProjects && action === "new-project") {
      setShowForm(true);
    }

    if (canManageProjects && action === "new-task") {
      setQuickTaskRequested(true);
    }
  }, 0);

  return () => window.clearTimeout(timer);
}, [canManageProjects]);



async function createProject(event: React.FormEvent<HTMLFormElement>) {
  event.preventDefault();

  if (!canManageProjects || !name.trim() || creatingProject) return;
  if (
  projectValue.trim() !== "" &&
  !/^\d{1,12}(\.\d{1,2})?$/.test(projectValue.trim())
) {
  setCreateProjectError(
    "Enter a valid project value with no more than two decimal places."
  );
  return;
}

  setCreatingProject(true);
  setCreateProjectError(null);

  try {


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
        projectValue: projectValue.trim() || null,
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
    setProjectValue("");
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



















  // Financial totals are based on all eligible workspace projects,
  // not the currently filtered board or table.
  const financialSummary = summarizeProjectValues(databaseProjects);
  const financialMetrics = [
    { label: "Total Project Value", value: formatProjectCents(financialSummary.total) },
    { label: "Active Value", value: formatProjectCents(financialSummary.active) },
    { label: "Completed Value", value: formatProjectCents(financialSummary.completed) },
    { label: "Planning Value", value: formatProjectCents(financialSummary.planning) },
    { label: "On Hold Value", value: formatProjectCents(financialSummary.on_hold) },
    { label: "Unassigned Values", value: `${financialSummary.unassigned} ${financialSummary.unassigned === 1 ? "project" : "projects"}` },
  ];

  const portfolioProjects = databaseProjects.filter((project) => {
    const search = portfolioSearch.trim().toLowerCase();
    return (!selectedProjectId || project.id === selectedProjectId) &&
      (portfolioPriority === "all" || project.priority === portfolioPriority) &&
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
    if (!canManageProjects || !project || movingProjectId || portfolioStage(project) === nextStage) return;
    setMovingProjectId(projectId);
    setWorkflowError(null);
    try {
      const response = await fetch("/api/projects", {
        method: "PATCH", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: workspaceId, projectId, workflowStage: nextStage }),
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
    // OPOSSUM CORE - Group workspace tasks by project

  const projectTaskMap = new Map<string, Task[]>();

  for (const databaseTask of databaseTasks) {
    const projectId = databaseTask.project_record_id;
    const task = convertDatabaseTask(databaseTask);

    const existingTasks = projectTaskMap.get(projectId);

    if (existingTasks) {
      existingTasks.push(task);
    } else {
      projectTaskMap.set(projectId, [task]);
    }
  }
  const activePortfolioCount = databaseProjects.filter((project) => project.status === "active").length;
  const completedPortfolioCount = databaseProjects.filter((project) => portfolioStage(project) === "completed").length;
  const todayISO = new Date().toLocaleDateString("sv-SE");
  const needsAttentionCount = databaseProjects.filter((project) => {
  if (
    project.status === "completed" ||
    project.status === "cancelled"
  ) {
    return false;
  }

  const tasks = projectTaskMap.get(project.id) ?? [];

  const hasOverdueTasks = tasks.some(
    (task) =>
      !task.completed &&
      task.dueDate &&
      task.dueDate.slice(0, 10) < todayISO
  );

  return (
    project.status === "on_hold" ||
    project.priority === "urgent" ||
    hasOverdueTasks
  );
}).length;
  const statusNames: Record<DatabaseProject["status"], string> = {
    planning: "Planning", active: "Active", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled",
  };
  const priorityColors: Record<string, string> = {
    urgent: "#FB7185", high: "#FBBF24", normal: "#93C5FD", low: "#94A3B8",
  };
  const todayForHealth = new Date();
  const todayHealthUTC = Date.UTC(
    todayForHealth.getFullYear(),
    todayForHealth.getMonth(),
    todayForHealth.getDate()
  );
  const sevenDaysFromNow = todayHealthUTC + 7 * 24 * 60 * 60 * 1000;
  const projectHealth = databaseProjects.reduce(
    (health, project) => {
      if (project.status === "completed" || project.status === "cancelled") {
        return health;
      }

      if (!project.target_completion_date) {
        health.noDeadline++;
        return health;
      }

      const dateOnly = project.target_completion_date.slice(0, 10);
      const deadline = Date.parse(`${dateOnly}T00:00:00Z`);

      if (!Number.isFinite(deadline)) {
        health.noDeadline++;
      } else if (deadline < todayHealthUTC) {
        health.overdue++;
      } else if (deadline <= sevenDaysFromNow) {
        health.dueSoon++;
      } else {
        health.onSchedule++;
      }

      return health;
    },
    { overdue: 0, dueSoon: 0, onSchedule: 0, noDeadline: 0 }
  );
  // OPOSSUM CORE - Project Attention List

const projectAttentionList = databaseProjects
  .filter((project) => {
    if (
      project.status === "completed" ||
      project.status === "cancelled" ||
      !project.target_completion_date
    ) {
      return false;
    }

    const dateOnly = project.target_completion_date.slice(0, 10);
    const deadline = Date.parse(`${dateOnly}T00:00:00Z`);

    return (
      Number.isFinite(deadline) &&
      deadline <= sevenDaysFromNow
    );
  })
  .sort((a, b) => {
    const dateA = Date.parse(
      `${a.target_completion_date!.slice(0, 10)}T00:00:00Z`
    );

    const dateB = Date.parse(
      `${b.target_completion_date!.slice(0, 10)}T00:00:00Z`
    );

    // Earlier deadlines come first.
    if (dateA !== dateB) {
      return dateA - dateB;
    }

    // Higher priority comes first when deadlines match.
    const priorityRank: Record<string, number> = {
      urgent: 0,
      high: 1,
      normal: 2,
      low: 3,
    };

    return (
      (priorityRank[a.priority?.toLowerCase()] ?? 4) -
      (priorityRank[b.priority?.toLowerCase()] ?? 4)
    );
  });
  const projectCard = (project: DatabaseProject) => {
    const tasks = projectTaskMap.get(project.id) ?? [];
    const done = tasks.filter((task) => task.completed).length;
    const progress = tasks.length ? Math.round(done / tasks.length * 100) : 0;
    const overdue = tasks.filter((task) => !task.completed && task.dueDate && task.dueDate.slice(0, 10) < todayISO).length;
    return (
      <article key={project.id} draggable={canManageProjects && movingProjectId === null} onDragStart={(event) => { if (!canManageProjects) { event.preventDefault(); return; } event.dataTransfer.setData("text/plain", project.id); event.dataTransfer.effectAllowed = "move"; setDraggedProjectId(project.id); }} onDragEnd={() => setDraggedProjectId(null)} className="group rounded-2xl border border-[#365B80] bg-[#193653] p-4 shadow-[0_8px_20px_rgba(0,0,0,0.18)] transition-[background-color,border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-[#60A5FA] hover:bg-[#1D3D5D] hover:shadow-[0_0_0_1px_rgba(96,165,250,0.18),0_0_22px_rgba(96,165,250,0.17),0_12px_24px_rgba(0,0,0,0.22)] focus-within:border-[#60A5FA] focus-within:shadow-[0_0_0_1px_rgba(96,165,250,0.16),0_0_18px_rgba(96,165,250,0.12)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-[0.13em] text-[#82B9F5]">{project.reference_number}</span>
          <span className="rounded-full border px-2 py-1 text-[10px] font-bold uppercase tracking-wide" style={{ color: priorityColors[project.priority] ?? "#93C5FD", borderColor: `${priorityColors[project.priority] ?? "#93C5FD"}55`, backgroundColor: `${priorityColors[project.priority] ?? "#93C5FD"}14` }}>{project.priority}</span>
        </div>
        <h3 className="mt-3 break-words text-base font-semibold text-[#EDF5FF]">{project.name}</h3>
        <p className="mt-2 line-clamp-2 min-h-10 text-xs leading-5 text-[#9DB6CD]">{project.description || "No description provided."}</p>
        <div className="mt-3 rounded-lg border border-[#365B80] bg-[#10263E] px-3 py-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A9C3D9]">Project Value</p>
          <p className="mt-1 break-words text-base font-semibold tabular-nums text-[#6EE7B7]">
            {displayProjectValue(project.project_value)}
          </p>
        </div>
      {(() => {
  const deadline = getProjectDeadline(
    project.target_completion_date,
    project.status
  );

  return (
    <div
      className={`mt-4 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${deadline.color} ${deadline.background} ${deadline.border}`}
    >
   <span aria-hidden="true">{"\u25F7"}</span>
<span>{deadline.label}</span>
    </div>
  );
})()}
   {/* OPOSSUM CORE - Project Task Progress */}

{postgresWorkspaceLoading ? (
  <p className="mt-4 text-xs text-[#93C5FD]">
    Loading tasks...
  </p>
) : postgresWorkspaceError ? (
  <p className="mt-4 text-xs text-amber-300">
    Task progress unavailable
  </p>
) : (
  <>
    <div className="mt-4 flex items-center justify-between text-xs text-[#AFC7DC]">
      <span>
        {done} / {tasks.length} tasks
      </span>

      <span className="font-semibold text-[#D8EBFF]">
        {progress}%
      </span>
    </div>

    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#29445F]">
      <div
        className="h-full rounded-full bg-[#60A5FA] transition-all duration-300"
        style={{ width: `${progress}%` }}
      />
    </div>
  </>
)}
<label className="mt-3 flex items-center justify-between gap-2 text-xs text-[#AFC7DC]">
  Move to stage
          <select aria-label={`Workflow stage for ${project.name}`} disabled={!canManageProjects || movingProjectId !== null} value={portfolioStage(project)} onChange={(event) => void moveProjectStage(project.id, event.target.value as WorkflowStage)} className="max-w-[155px] rounded-lg border border-[#355979] bg-[#0A1C30] px-2 py-2 text-xs text-[#D8EBFF] disabled:opacity-50">
            {stageDefinitions.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
          </select>
        </label>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#284663] pt-3">
          <span className="text-[11px] text-[#A7BFD4]">{statusNames[project.status]}{overdue > 0 ? ` . ${overdue} overdue` : ""}</span>
          <Link href={`/projects/${project.id}`} className="rounded-lg border border-[#477BAF] bg-[#1B446B] px-3 py-2 text-xs font-semibold text-[#D7ECFF] transition hover:bg-[#255987]">Open workspace →</Link>
        </div>
      </article>
    );
  };
  const workflowBoard = <ChecklistBoard workspaceId={workspaceId} edit={canManageProjects}
    maker={showBoard} selected={selectedProjectId} cards={workflowCards} setCards={setWorkflowCards} count={databaseProjects.length} />;
  const portfolio = (
    <section className="mt-8 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-xl font-semibold">{showBoard ? "Workflow board" : "Project portfolio"}</h2>
            {showBoard ? (
              selectedProjectId && <Link href="/maker" className="text-sm font-semibold text-[#93C5FD] hover:underline">Show all projects</Link>
            ) : (
              <Link href="/maker" className="text-sm font-semibold text-[#93C5FD] hover:underline">Open Maker queue</Link>
            )}
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            <input aria-label="Search projects" value={portfolioSearch} onChange={(event) => setPortfolioSearch(event.target.value)} placeholder="Search projects or reference numbers..." className="min-w-0 flex-1 rounded-xl border border-[#355979] bg-[#112B45] px-4 py-3 text-sm text-white placeholder:text-[#8BAAC5] focus:border-[#60A5FA] focus:outline-none" />
            <select aria-label="Filter by priority" value={portfolioPriority} onChange={(event) => setPortfolioPriority(event.target.value)} className="rounded-xl border border-[#355979] bg-[#112B45] px-4 py-3 text-sm text-white"><option value="all">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select>
          </div>
          {showBoard && <p className="mt-4 rounded-lg border border-[#355979] bg-[#102A43] px-4 py-3 text-xs leading-5 text-[#AFC8DE]">{canManageProjects
              ? "Drag a project card to another column, or use its stage selector. Changes are saved in PostgreSQL."
              : "You have read-only access to this workflow board."}
          </p>}
          {/* OPOSSUM - Task Data Status */}
{postgresWorkspaceLoading && (
  <div
    role="status"
    className="mt-4 rounded-lg border border-blue-500/30 bg-blue-950/30 p-4 text-sm text-blue-300"
  >
    Loading project tasks and calculating progress...
  </div>
)}

{postgresWorkspaceError && (
  <div
    role="alert"
    className="mt-4 rounded-lg border border-amber-500/40 bg-amber-950/30 p-4"
  >
    <p className="text-sm font-semibold text-amber-300">
      Project task data is unavailable
    </p>

    <p className="mt-2 text-xs text-amber-200">
      {postgresWorkspaceError}
    </p>

    <p className="mt-2 text-xs text-amber-200">
      Task progress and overdue task statistics may be incomplete.
    </p>

    <button
      type="button"
      onClick={() => window.location.reload()}
      className="mt-3 rounded-lg border border-amber-500/40 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-900/30"
    >
      Retry Loading
    </button>
  </div>
)}
          {workflowError && <p role="alert" className="mt-4 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-sm text-rose-200">{workflowError}</p>}
          {databaseProjectsError ? <p role="alert" className="mt-5 text-sm text-[#FDA4AF]">{databaseProjectsError}</p> : databaseProjectsLoading ? <p className="mt-6 text-sm text-[#B5CEE4]">Loading projects¦</p> : showBoard ? (
            <>
            {portfolioProjects.length === 0 && <p className="mt-4 text-sm text-[#A7C7E2]">No matching active projects.</p>}
            <div className="mt-6 grid gap-4 xl:grid-cols-5 md:grid-cols-2">
              {stageDefinitions.map((stage) => {
                const stageProjects = portfolioProjects.filter((project) => portfolioStage(project) === stage.key);
                return <section key={stage.key} onDragOver={(event) => { if (!canManageProjects) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDrop={(event) => { event.preventDefault(); if (!canManageProjects) return; const id = event.dataTransfer.getData("text/plain") || draggedProjectId; if (id) void moveProjectStage(id, stage.key); }} className={`min-w-0 rounded-2xl border bg-[#091C30] p-3 transition ${draggedProjectId ? "border-[#60A5FA]" : "border-[#284663]"}`}>
                  <div className="mb-4 border-b border-[#284663] px-1 pb-3"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold text-[#E5F1FF]">{stage.label}</h3><span className="rounded-full bg-[#1C3C5B] px-2 py-1 text-xs text-[#B6D5F1]">{stageProjects.length}</span></div><p className="mt-1 text-[11px] text-[#88A9C5]">{stage.caption}</p></div>
                  <div className="space-y-3">{stageProjects.length ? stageProjects.map(projectCard) : <p className="rounded-xl border border-dashed border-[#2C4B69] px-3 py-8 text-center text-xs text-[#7799B6]">No projects</p>}</div>
                </section>;
              })}
            </div>
            </>
          ) : (
            <div className="mt-6 overflow-x-auto rounded-xl border border-[#284663]"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-[#142E49] text-xs uppercase tracking-wider text-[#A7C7E2]"><tr><th className="p-4">Project</th><th className="p-4">Stage</th><th className="p-4">Status</th><th className="p-4">Priority</th><th className="p-4 text-right">Project Value (USD)</th><th className="p-4">Progress</th><th className="p-4">Workspace</th></tr></thead><tbody>{portfolioProjects.map((project) => { const card=workflowCards.find(c=>c.id===project.id); return <tr key={project.id} className="border-t border-[#284663] text-[#E8F2FF]"><td className="p-4"><span className="block text-xs text-[#8ABAF1]">{project.reference_number}</span><span className="font-semibold">{project.name}</span></td><td className="p-4 capitalize">{laneName(card?.stage??portfolioStage(project))}</td><td className="p-4">{statusNames[project.status]}</td><td className="p-4 capitalize">{project.priority}</td><td className="p-4 whitespace-nowrap text-right font-semibold tabular-nums text-[#6EE7B7]">{displayProjectValue(project.project_value)}</td><td className="p-4">{project.status==="completed" || project.workflow_stage==="completed" ? "100%" : overall(card)}</td><td className="p-4"><Link href={`/projects/${project.id}`} className="font-semibold text-[#93C5FD] hover:underline">Open project</Link><Link href={`/maker?projectId=${encodeURIComponent(project.id)}`} className="mt-1 block text-xs text-[#93C5FD] hover:underline">Open in Maker</Link></td></tr>; })}</tbody></table>{portfolioProjects.length === 0 && <p className="p-6 text-sm text-[#A7C7E2]">No matching projects.</p>}</div>
          )}
        </section>
  );

  if (showBoard) {
    return (
      <ModulePage>
        <ModuleHeader module={getModuleDefinition("maker")} />
        {workflowBoard}
      </ModulePage>
    );
  }

  if (canManageProjects && showArchivedProjects) {
    return <ArchivedProjectsView
      workspaceId={workspaceId}
      canManageProjects={canManageProjects}
      isWorkspaceOwner={isWorkspaceOwner}
      onBack={() => setShowArchivedProjects(false)}
    />;
  }
  return (
    <ModulePage>
      <ModuleHeader
        module={moduleDefinition}
        actions={
          <>
            <StatusBadge tone={canManageProjects ? "success" : "neutral"}>
              {canManageProjects ? "Management access" : "Read-only access"}
            </StatusBadge>
            <button type="button" disabled={!canManageProjects || movingProjectId !== null || creatingProject} onClick={() => { if (canManageProjects) setShowArchivedProjects(true); }} className="rounded-xl border border-[#355979] bg-[#142D48] px-5 py-3 text-sm font-semibold text-[#93C5FD] transition hover:bg-[#1B3856] disabled:opacity-50">Archived Projects</button>
<button
  type="button"
  disabled={!canManageProjects}
  onClick={() => {
    if (!canManageProjects) return;
    setCreateProjectError(null);
    setShowForm(true);
  }}
  className="rounded-xl bg-[#60A5FA] px-5 py-3 text-sm font-bold text-[#071525] transition hover:bg-[#93C5FD]"
>
  + New Project
</button>
          </>
        }
      />
      <div className="space-y-7">
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Portfolio metrics">
          {[
            { label: "Total projects", value: databaseProjects.length },
            { label: "Active projects", value: activePortfolioCount },
            {
  label: "Needs attention",
  value: postgresWorkspaceLoading
    ? "..."
    : postgresWorkspaceError
      ? "Unavailable"
      : needsAttentionCount,
},
            { label: "Completed workflows", value: completedPortfolioCount },
          ].map((metric) => <MetricCard key={metric.label} label={metric.label} value={databaseProjectsLoading
  ? "..."
  : databaseProjectsError
    ? "Unavailable"
    : metric.value} color={moduleDefinition.color} />)}
        </section>
        {/* OPOSSUM CORE - Portfolio Financial Overview */}
        <section
          className="mt-7 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5 sm:p-6"
          aria-label="Portfolio financial overview"
        >
          <div className="mb-5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#60A5FA]">
              Portfolio Financials / USD
            </p>
            <h2 className="mt-2 text-xl font-semibold text-white">Portfolio Financial Overview</h2>
            <p className="mt-2 text-sm text-[#A9C3D9]">
              Completed Value includes projects with a completed status or completed workflow.
              Other values are grouped by project status. Excludes cancelled and archived projects.
              Values are not recognized or collected revenue.
            </p>
          </div>
          {!databaseProjectsLoading && !databaseProjectsError && financialSummary.unavailable > 0 && (
            <p role="alert" className="mb-4 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-sm text-amber-300">
              Financial totals are unavailable because one or more project values could not be read.
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {financialMetrics.map((metric) => (
              <div
                key={metric.label}
                className={`min-w-0 rounded-xl border p-5 ${metric.label === "Total Project Value" ? "border-emerald-500/40 bg-emerald-950/20" : "border-[#294B6C] bg-[#10263E]"}`}
              >
                <p className="text-sm font-medium text-[#A9C3D9]">{metric.label}</p>
                <p className={`mt-3 break-words text-2xl font-semibold tabular-nums ${metric.label === "Total Project Value" ? "text-[#6EE7B7]" : "text-white"}`}>
                  {databaseProjectsLoading
                    ? "Loading..."
                    : databaseProjectsError || financialSummary.unavailable > 0
                      ? "Unavailable"
                      : metric.value}
                </p>
              </div>
            ))}
          </div>
        </section>
      {/* OPOSSUM Project Health Dashboard */}
<section
  className="mt-7 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5 sm:p-6"
  aria-label="Project health"
>
  <div className="mb-6">
    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#60A5FA]">
      Portfolio Monitoring
    </p>

    <h2 className="mt-2 text-xl font-semibold text-white">
      Project Health
    </h2>

    <p className="mt-2 text-sm text-[#A9C3D9]">
      Monitor upcoming deadlines and identify projects
      requiring attention.
    </p>
  </div>

  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">

    {/* Overdue */}
    <div className="rounded-xl border border-red-500/30 bg-red-950/20 p-5">
      <p className="text-sm font-medium text-red-300">
        Overdue Projects
      </p>

      <p className="mt-3 text-3xl font-bold text-red-200">
        {databaseProjectsLoading ? "..." : projectHealth.overdue}
      </p>

      <p className="mt-2 text-xs text-red-300/80">
        Past target completion date
      </p>
    </div>

    {/* Due Soon */}
    <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-5">
      <p className="text-sm font-medium text-amber-300">
        Due Within 7 Days
      </p>

      <p className="mt-3 text-3xl font-bold text-amber-200">
        {databaseProjectsLoading ? "..." : projectHealth.dueSoon}
      </p>

      <p className="mt-2 text-xs text-amber-300/80">
        Upcoming project deadlines
      </p>
    </div>

    {/* On Schedule */}
    <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-5">
      <p className="text-sm font-medium text-emerald-300">
        On Schedule
      </p>

      <p className="mt-3 text-3xl font-bold text-emerald-200">
        {databaseProjectsLoading ? "..." : projectHealth.onSchedule}
      </p>

      <p className="mt-2 text-xs text-emerald-300/80">
        More than 7 days remaining
      </p>
    </div>

    {/* No Deadline */}
    <div className="rounded-xl border border-slate-500/30 bg-slate-800/30 p-5">
      <p className="text-sm font-medium text-slate-300">
        No Target Date
      </p>

      <p className="mt-3 text-3xl font-bold text-slate-200">
        {databaseProjectsLoading ? "..." : projectHealth.noDeadline}
      </p>

      <p className="mt-2 text-xs text-slate-400">
        Projects awaiting a deadline
      </p>
    </div>

  </div>
</section>
 {/* OPOSSUM Project Attention List */}
<section
  className="mt-5 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5 sm:p-6"
  aria-label="Projects requiring attention"
>
  <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2 className="text-xl font-semibold text-white">
        Projects Requiring Attention
      </h2>

      <p className="mt-2 text-sm text-[#A9C3D9]">
        Overdue projects and deadlines approaching within seven days.
      </p>
    </div>

    <span className="rounded-full border border-[#365B80] bg-[#142D48] px-4 py-2 text-sm font-semibold text-[#93C5FD]">
      {databaseProjectsLoading
        ? "Loading..."
        : `${projectAttentionList.length} Projects`}
    </span>
  </div>

  {databaseProjectsLoading ? (
    <p className="py-6 text-sm text-[#A9C3D9]">
      Loading project deadlines...
    </p>
  ) : projectAttentionList.length === 0 ? (
    <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-6">
      <p className="font-semibold text-emerald-300">
        No immediate deadline concerns
      </p>

      <p className="mt-2 text-sm text-[#A9C3D9]">
        There are currently no overdue projects or projects due
        within the next seven days.
      </p>
    </div>
  ) : (
    <div className="space-y-3">
      {projectAttentionList.map((project) => {
        const deadline = getProjectDeadline(
          project.target_completion_date,
          project.status
        );

        const isOverdue =
          Date.parse(
            `${project.target_completion_date!.slice(0, 10)}T00:00:00Z`
          ) < todayHealthUTC;

        return (
          <div
            key={project.id}
            className="flex flex-col gap-4 rounded-xl border border-[#294563] bg-[#142D48] p-4 lg:flex-row lg:items-center lg:justify-between"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="break-words font-semibold text-[#EAF2FC]">
                  {project.name}
                </h3>

                <span
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                    isOverdue
                      ? "border-red-500/40 bg-red-950/30 text-red-300"
                      : "border-amber-500/40 bg-amber-950/30 text-amber-300"
                  }`}
                >
                  {isOverdue ? "Overdue" : "Due Soon"}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-[#A9C3D9]">
                <span>
                  <span className="text-[#7FA3C3]">Priority:</span>{" "}
                  {project.priority}
                </span>

                <span>
                  <span className="text-[#7FA3C3]">Deadline:</span>{" "}
                  {project.target_completion_date
                    ? new Date(
                        `${project.target_completion_date.slice(0, 10)}T00:00:00Z`
                      ).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                        timeZone: "UTC",
                      })
                    : "Not set"}
                </span>

                <span className={deadline.color}>
                  {deadline.label}
                </span>
              </div>
            </div>

            <Link
              href={`/projects/${project.id}`}
              className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1D4ED8]"
            >
              Open Workspace →
            </Link>
          </div>
        );
      })}
    </div>
  )}
</section>
{/* OPOSSUM CORE - Quick Task Project Selector */}
{canManageProjects && quickTaskRequested && (
  <section
    className="mt-6 rounded-2xl border border-[#355979] bg-[#10263E] p-6"
    aria-label="Select project for new task"
  >
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-[#60A5FA]">
          Quick Action
        </p>

        <h2 className="mt-2 text-xl font-semibold text-white">
          Create a New Task
        </h2>

        <p className="mt-2 text-sm text-[#A9C3D9]">
          Select the project you would like to add a task to.
        </p>
      </div>

      <button
        type="button"
        onClick={() => setQuickTaskRequested(false)}
        className="rounded-lg border border-[#355979] px-4 py-2 text-sm text-[#A9C3D9] hover:bg-[#1B3856]"
      >
        Cancel
      </button>
    </div>

    <div className="mt-5 space-y-3">
      {databaseProjectsLoading ? (
        <p className="text-sm text-[#A9C3D9]">
          Loading projects...
        </p>
      ) : databaseProjectsError ? (
        <p role="alert" className="text-sm text-red-300">
          {databaseProjectsError}
        </p>
      ) : databaseProjects.length === 0 ? (
        <p className="text-sm text-[#A9C3D9]">
          Create a project before adding tasks.
        </p>
      ) : (
        databaseProjects.map((project) => (
          <Link
            key={project.id}
            href={`/projects/${project.id}?tab=tasks`}
            className="flex items-center justify-between gap-4 rounded-xl border border-[#294563] bg-[#142D48] p-4 transition hover:border-[#60A5FA]"
          >
            <div>
              <p className="text-xs text-[#93C5FD]">
                {project.reference_number}
              </p>

              <p className="mt-1 font-semibold text-white">
                {project.name}
              </p>
            </div>

            <span className="text-sm font-semibold text-[#60A5FA]">
              Open Tasks {"\u2192"}
            </span>
          </Link>
        ))
      )}
    </div>
  </section>
)}
        {workflowBoard}
        {portfolio}
      </div>

      {/* OPOSSUM CORE - New Project Modal */}
      {canManageProjects && showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 py-6"
          role="presentation"
          onMouseDown={(event) => {
            if (
              event.target === event.currentTarget &&
              !creatingProject
            ) {
              setShowForm(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-project-title"
            className="w-full max-w-xl rounded-2xl border border-[#355979] bg-[#10263E] p-6 shadow-2xl sm:p-8"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-[#60A5FA]">
                  OPOSSUM CORE
                </p>

                <h2
                  id="new-project-title"
                  className="mt-2 text-2xl font-bold text-white"
                >
                  Create New Project
                </h2>

                <p className="mt-2 text-sm text-[#A9C3D9]">
                  Create a project in your current workspace.
                </p>
              </div>

              <button
                type="button"
                disabled={creatingProject}
                onClick={() => {
                  setShowForm(false);
                  setCreateProjectError(null);
                }}
                aria-label="Close new project dialog"
                className="rounded-lg border border-[#355979] px-3 py-2 text-[#A9C3D9] hover:bg-[#1B3856] disabled:opacity-50"
              >
                X
              </button>
            </div>

            <form
              onSubmit={(event) => void createProject(event)}
              className="mt-7 space-y-5"
            >
              <label className="block text-sm font-medium text-[#DCEBFA]">
                Project Name

                <input
                  required
                  autoFocus
                  maxLength={200}
                  value={name}
                  disabled={creatingProject}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Enter project name"
                  className="mt-2 w-full rounded-xl border border-[#355979] bg-[#071525] px-4 py-3 text-white outline-none focus:border-[#60A5FA] disabled:opacity-60"
                />
              </label>

              <label className="block text-sm font-medium text-[#DCEBFA]">
                Description

                <textarea
                  rows={4}
                  value={description}
                  disabled={creatingProject}
                  onChange={(event) =>
                    setDescription(event.target.value)
                  }
                  placeholder="Describe the project"
                  className="mt-2 w-full rounded-xl border border-[#355979] bg-[#071525] px-4 py-3 text-white outline-none focus:border-[#60A5FA] disabled:opacity-60"
                />
              </label>
<div className="space-y-2">
  <label
    htmlFor="project-value"
    className="block text-sm font-semibold text-[#DCEBFA]"
  >
    Project Value (USD)
  </label>

  <div className="relative">
    <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-[#94A3B8]">
      $
    </span>

    <input
      id="project-value"
      type="text"
      inputMode="decimal"
      value={projectValue}
      onChange={(event) => setProjectValue(event.target.value)}
      placeholder="0.00"
      maxLength={15}
      disabled={creatingProject}
      className="w-full rounded-xl border border-[#355979] bg-[#0F243A] py-3 pl-9 pr-4 text-[#DCEBFA] outline-none transition focus:border-[#38BDF8] disabled:opacity-50"
    />
  </div>

  <p className="text-xs text-[#94A3B8]">
    Optional. Enter the estimated or contracted project revenue.
  </p>
</div>
              {createProjectError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-300"
                >
                  {createProjectError}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-3 border-t border-[#294563] pt-5">
                <button
                  type="button"
                  disabled={creatingProject}
                  onClick={() => {
                    setShowForm(false);
                    setCreateProjectError(null);
                  }}
                  className="rounded-xl border border-[#355979] bg-[#142D48] px-5 py-3 text-sm font-semibold text-[#DCEBFA] hover:bg-[#1B3856] disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={creatingProject || !name.trim()}
                  className="rounded-xl bg-[#60A5FA] px-6 py-3 text-sm font-bold text-[#071525] transition hover:bg-[#93C5FD] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {creatingProject
                    ? "Creating Project..."
                    : "Create Project"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ModulePage>
  );
}
