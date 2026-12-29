"use client";

import { useEffect, useState, useRef } from "react";

import {
  useNotifications,
  LoadingState,
  ErrorState,
  InlineAlert,
} from "@/components/ui/OpossumFeedback";
import {
  ModulePage,
  ModuleHeader,
  ActionButton,
  SearchInput,
} from "@/components/ui/OpossumUI";

import {
  TextInput,
  SelectInput,
  TextArea,
} from "@/components/ui/OpossumForms";

import { getModuleDefinition } from "@/lib/config/modules";
import IndustryFoundation from "./IndustryFoundation";


type KnowledgeRecord = {
  editToken: string;
  id: string;
  title: string;
  category: string;
  description: string;
  tags: string[];
  projectIds: string[];
  sourceProductionProjectId?: string;
  closeoutNotes?: string;
  createdAt: string;
  updatedAt: string;
};
type ProjectOption = {
  id: string;
  name: string;
};
// Relationship submission must be connected before enabling
// user-controlled Project selection.

const projectRelationshipEditingEnabled = true;

const maxSelectedProjects = 100;

const projectUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseProjectOptions(
  input: unknown,
  expectedWorkspaceId: string
): ProjectOption[] {

  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new Error("Invalid Projects response.");
  }

  const data = input as Record<string, unknown>;

  if (data.workspaceId !== expectedWorkspaceId) {
    throw new Error("Projects workspace response mismatch.");
  }

  if (!Array.isArray(data.projects)) {
    throw new Error("Invalid Projects collection.");
  }

  if (
    typeof data.count !== "number" ||
    data.count !== data.projects.length
  ) {
    throw new Error("Projects response count mismatch.");
  }

  const seen = new Set<string>();

  const options: ProjectOption[] = [];

  for (const value of data.projects) {

    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value)
    ) {
      throw new Error("Invalid Project entry.");
    }

    const project =
      value as Record<string, unknown>;

    if (
      typeof project.id !== "string" ||
      !projectUuidPattern.test(project.id) ||
      typeof project.name !== "string" ||
      !project.name.trim() ||
      project.lifecycle_status !== "active"
    ) {
      throw new Error("Invalid active Project entry.");
    }

    const id = project.id.toLowerCase();

    if (seen.has(id)) {
      throw new Error("Duplicate Project identity.");
    }

    seen.add(id);

    options.push({
      id,
      name: project.name,
    });

  }

  return options.sort(
    (left, right) =>
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id)
  );

}

function parseKnowledgeRecords(
  input: unknown,
  expectedWorkspaceId: string
): KnowledgeRecord[] {

  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new Error("Invalid Knowledge response.");
  }

  const data = input as Record<string, unknown>;

  if (
    data.workspaceId !== expectedWorkspaceId ||
    !Array.isArray(data.records) ||
    data.count !== data.records.length
  ) {
    throw new Error("Invalid Knowledge workspace or record collection.");
  }

  const seen = new Set<string>();

  const records: KnowledgeRecord[] = [];

  for (const value of data.records) {

    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value)
    ) {
      throw new Error("Invalid Knowledge record.");
    }

    const record =
      value as Record<string, unknown>;

    if (
      typeof record.id !== "string" ||
      !projectUuidPattern.test(record.id) ||
      typeof record.title !== "string" ||
      typeof record.category !== "string" ||
      typeof record.description !== "string" ||
      typeof record.editToken !== "string" ||
      !/^[0-9a-f]{64}$/.test(record.editToken) ||
      typeof record.created_at !== "string" ||
      typeof record.updated_at !== "string" ||
      record.lifecycle_status !== "active" ||
      !Array.isArray(record.tags) ||
      !record.tags.every(
        (tag: unknown) => typeof tag === "string"
      ) ||
      !Array.isArray(record.projectIds) ||
      !record.projectIds.every(
        (id: unknown) =>
          typeof id === "string" &&
          projectUuidPattern.test(id)
      )
    ) {
      throw new Error("Incomplete or invalid Knowledge record.");
    }

    const id = record.id.toLowerCase();

    if (seen.has(id)) {
      throw new Error("Duplicate Knowledge record identity.");
    }

    seen.add(id);

    const projectIds =
      (record.projectIds as string[]).map(
        (projectId) => projectId.toLowerCase()
      );

    if (
      new Set(projectIds).size !== projectIds.length
    ) {
      throw new Error("Duplicate Knowledge relationship identity.");
    }

    records.push({

      id,

      title: record.title,

      category: record.category,

      description: record.description,

      tags: record.tags as string[],

      projectIds,

      sourceProductionProjectId:
        typeof record.sourceProductionProjectId === "string" && projectUuidPattern.test(record.sourceProductionProjectId)
          ? record.sourceProductionProjectId.toLowerCase() : undefined,
      closeoutNotes: typeof record.closeoutNotes === "string" ? record.closeoutNotes : undefined,

      editToken: record.editToken,

      createdAt: record.created_at,

      updatedAt: record.updated_at,

    });

  }

  return records;

}

const definition = getModuleDefinition("knowledge");


export default function KnowledgeClient({
  workspaceId,
  workspaceName,
  canManageKnowledge,
}: {
  workspaceId: string;
  workspaceName: string;
  canManageKnowledge: boolean;
}) {

  const { notify, dismiss } = useNotifications();
  const editor = useRef<HTMLDialogElement>(null);
  const [editorNotice, setEditorNotice] = useState("");

  function notifyEditor(input: Parameters<typeof notify>[0]) {
    setEditorNotice(input.message ?? input.title);
    notify(input);
  }

  function openEditor() {
    setEditorNotice("");
    const dialog = editor.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLInputElement>("#knowledge-title")?.focus();
    }
  }

  const libraryRefreshWarningId =
    useRef<string | null>(null);

  useEffect(() => {

    return () => {

      const warningId =
        libraryRefreshWarningId.current;

      if (warningId !== null) {

        dismiss(warningId);

        libraryRefreshWarningId.current = null;
      }
    };

  }, [dismiss]);

  const [loading, setLoading] = useState(true);

  const [loadError, setLoadError] =
    useState<string | null>(null);

  const [reloadVersion, setReloadVersion] = useState(0);

  const [saving, setSaving] = useState(false);

  const saveLock = useRef(false);

  const [projectsLoadError, setProjectsLoadError] =
    useState<string | null>(null);

  const [projectsLoading, setProjectsLoading] =
    useState(true);

  const [projectsReady, setProjectsReady] =
    useState(false);

  const [projectsReloadVersion, setProjectsReloadVersion] =
    useState(0);

  const projectsRequestSequence = useRef(0);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [sortOrder, setSortOrder] = useState("newest");
  const [records, setRecords] = useState<KnowledgeRecord[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Procedures");
  const [description, setDescription] = useState("");
  const [tagsInput, setTagsInput] = useState("");
const [editingId, setEditingId] = useState<string | null>(null);

const [editingToken, setEditingToken] =
  useState<string | null>(null);

const [editConflict, setEditConflict] =
  useState(false);
useEffect(() => {
  const controller = new AbortController();

  async function loadKnowledge() {
    try {

      const response = await fetch(
        `/api/knowledge?workspaceId=${workspaceId}`,
        {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        }
      );

      if (!response.ok) {
        throw new Error("Unable to load Knowledge records.");
      }

      const data = await response.json();

      const loadedRecords =
        parseKnowledgeRecords(data, workspaceId);


      if (!controller.signal.aborted) {
        setRecords(loadedRecords);
        setLoadError(null);

        const warningId =
          libraryRefreshWarningId.current;

        if (warningId !== null) {

          dismiss(warningId);

          libraryRefreshWarningId.current = null;
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {

        console.error("Knowledge loading error:", error);

        setLoadError(
          error instanceof Error
            ? error.message
            : "Unable to retrieve Knowledge records."
        );

      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }

  void loadKnowledge();

  return () => controller.abort();
}, [workspaceId, reloadVersion, dismiss]);
useEffect(() => {

  const controller = new AbortController();

  const requestId =
    ++projectsRequestSequence.current;

  function isCurrentRequest() {

    return (
      !controller.signal.aborted &&
      projectsRequestSequence.current === requestId
    );

  }

  async function loadProjects() {

    setProjectsLoading(true);

    setProjectsReady(false);

    setProjectsLoadError(null);

    try {

      const response = await fetch(
        `/api/projects?workspaceId=${encodeURIComponent(workspaceId)}`,
        {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        }
      );

      if (!response.ok) {
        throw new Error("Unable to load Projects.");
      }

      const data: unknown =
        await response.json();

      const loadedProjects =
        parseProjectOptions(data, workspaceId);

      if (!isCurrentRequest()) {
        return;
      }

      setProjects(loadedProjects);

      setProjectsLoadError(null);

      setProjectsReady(true);

    } catch (error) {

      if (!isCurrentRequest()) {
        return;
      }

      console.error(
        "Projects loading error:",
        error
      );

      setProjects([]);

      setProjectsReady(false);

      setProjectsLoadError(
        "Related Projects could not be retrieved. Refresh Projects to try again."
      );

    } finally {

      if (isCurrentRequest()) {
        setProjectsLoading(false);
      }

    }

  }

  void loadProjects();

  return () => controller.abort();

}, [workspaceId, projectsReloadVersion]);
useEffect(() => {
  const hash = window.location.hash;

  if (!hash.startsWith("#knowledge-record-")) {
    return;
  }

  const targetId = decodeURIComponent(hash.slice(1));
  const target = document.getElementById(targetId);

  if (target) {
    target.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }
}, [records, search, categoryFilter, sortOrder]);

const selectedProjectCount =
  selectedProjectIds.length;

const availableProjectIds = new Set(
  projects.map((project) => project.id)
);

const unavailableSelectedProjectIds =
  projectsReady &&
  !projectsLoading &&
  !projectsLoadError
    ? selectedProjectIds.filter(
        (id) => !availableProjectIds.has(id)
      )
    : [];

const projectSelectionIsValid =

  selectedProjectCount <= maxSelectedProjects &&

  selectedProjectIds.every(
    (id) => projectUuidPattern.test(id)
  ) &&

  new Set(
    selectedProjectIds.map(
      (id) => id.toLowerCase()
    )
  ).size === selectedProjectCount &&

  unavailableSelectedProjectIds.length === 0;

const canModifyProjectSelection =

  projectRelationshipEditingEnabled &&

  canManageKnowledge &&

  !saving &&

  !loading &&

  !loadError &&

  !editConflict &&

  projectsReady &&

  !projectsLoading &&

  !projectsLoadError;

const projectSubmissionReady =

  projectRelationshipEditingEnabled &&

  projectsReady &&

  !projectsLoading &&

  !projectsLoadError &&

  projectSelectionIsValid;

function refreshProjects() {

  if (
    saveLock.current ||
    saving ||
    projectsLoading
  ) {
    return;
  }

  // Invalidate the previous request immediately.
  projectsRequestSequence.current += 1;

  setProjectsLoading(true);

  setProjectsReady(false);

  setProjectsLoadError(null);

  setProjectsReloadVersion(
    (current) => current + 1
  );

}

function toggleProjectSelection(
  projectId: string,
  checked: boolean
) {

  if (
    !canModifyProjectSelection ||
    saveLock.current
  ) {
    return;
  }

  const normalizedId =
    projectId.toLowerCase();

  if (
    !projectUuidPattern.test(normalizedId) ||
    !availableProjectIds.has(normalizedId)
  ) {

    notifyEditor({
      title: "Project unavailable",
      message: "Refresh Projects before changing this selection.",
      tone: "warning",
    });

    return;

  }

  if (

    checked &&

    !selectedProjectIds.includes(normalizedId) &&

    selectedProjectCount >= maxSelectedProjects

  ) {

    notifyEditor({
      title: "Project selection limit reached",
      message: `A Knowledge record can link to a maximum of ${maxSelectedProjects} active Projects.`,
      tone: "warning",
    });

    return;

  }

  setSelectedProjectIds((current) => {

    if (!checked) {

      return current.filter(
        (id) => id !== normalizedId
      );

    }

    if (
      current.includes(normalizedId) ||
      current.length >= maxSelectedProjects
    ) {
      return current;
    }

    return [
      ...current,
      normalizedId,
    ];

  });

}

function clearProjectSelections() {

  if (
    !canModifyProjectSelection ||
    saveLock.current ||
    selectedProjectCount === 0
  ) {
    return;
  }

  const confirmed = window.confirm(

    "Clear all current Project selections? " +

    "Changes will not be applied to the database until the Knowledge record is saved. " +

    "Archived historical relationships will be preserved."

  );

  if (!confirmed) {
    return;
  }

  setSelectedProjectIds([]);

}

function removeUnavailableProjectSelections() {

  if (
    !canModifyProjectSelection ||
    saveLock.current ||
    unavailableSelectedProjectIds.length === 0
  ) {
    return;
  }

  const confirmed = window.confirm(

    "Remove unavailable Projects from the current selection? " +

    "This changes only the current draft. " +

    "Archived historical relationships remain protected by the database."

  );

  if (!confirmed) {
    return;
  }

  const unavailable = new Set(
    unavailableSelectedProjectIds
  );

  setSelectedProjectIds((current) =>

    current.filter(
      (id) => !unavailable.has(id)
    )

  );

}

async function saveRecord() {

  if (!canManageKnowledge || saveLock.current || loading || loadError) {
    return;
  }

  if (
    editingId &&
    (
      editConflict ||
      !editingToken ||
      !/^[0-9a-f]{64}$/.test(editingToken)
    )
  ) {

    notifyEditor({
      title: "Knowledge edit cannot be saved",
      message: "Copy any unsaved changes, cancel this edit, and reload the record.",
      tone: "warning",
    });

    return;
  }

  if (!projectSubmissionReady) {

    notifyEditor({
      title: "Project selections require attention",
      message:
        "Refresh Projects and resolve unavailable or invalid selections before saving.",
      tone: "warning",
    });

    return;

  }

  // Capture the exact selection for this save operation.
  // An empty array represents an intentional empty active
  // relationship selection, not missing Project data.

  const submittedProjectIds =
    [...selectedProjectIds].sort();

  const isEditing = Boolean(editingId);
  const trimmedTitle = title.trim();
  const trimmedDescription = description.trim();

  if (!trimmedTitle || !trimmedDescription) {
    notifyEditor({
      title: "Required information missing",
      message: "Please enter both a title and a description.",
      tone: "warning",
    });
    return;
  }

  const tags = [
    ...new Set(
      tagsInput
        .split(",")
        .map((tag) => tag.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];


  saveLock.current = true;
  setSaving(true);

  let recordSaved = false;

  try {
    const response = await fetch("/api/knowledge", {
      method: editingId ? "PATCH" : "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workspaceId,
        ...(editingId
          ? {
              knowledgeId: editingId,
              expectedEditToken: editingToken,
            }
          : {}),
        title: trimmedTitle,
        category,
        description: trimmedDescription,
        tags,
        projectIds: submittedProjectIds,
      }),
    });

    const result = await response.json();

    if (
      response.status === 409 &&
      result.code === "knowledge_edit_conflict"
    ) {

      setEditConflict(true);

      notifyEditor({
        title: "Concurrent edit detected",
        message: "This record has changed. Your unsaved changes have been preserved in the form.",
        tone: "warning",
        duration: 0,
      });

      return;
    }

    if (
      response.status === 409 &&
      result.code !== "knowledge_edit_conflict"
    ) {

      // The server rejected the mutation. Preserve the draft
      // and retrieve current Project availability.

      projectsRequestSequence.current += 1;

      setProjectsLoading(true);

      setProjectsReady(false);

      setProjectsLoadError(null);

      setProjectsReloadVersion(
        (current) => current + 1
      );

      notifyEditor({
        title: "Knowledge save requires review",
        message:
          result.error ??
          "A concurrent operation changed the available records. Review Projects before retrying.",
        tone: "warning",
        duration: 0,
      });

      return;

    }

    if (!response.ok) {
      throw new Error(
        result.error ?? "Unable to save Knowledge record."
      );
    }

    recordSaved = true;

    cancelEdit();

    notify({
      title: isEditing
        ? "Knowledge record updated"
        : "Knowledge record created",
      tone: "success",
    });

    const refreshResponse = await fetch(
      `/api/knowledge?workspaceId=${workspaceId}`,
      {
        credentials: "same-origin",
        cache: "no-store",
      }
    );

    if (!refreshResponse.ok) {
      throw new Error(
        "Record saved, but the Knowledge list could not be refreshed."
      );
    }

    const data = await refreshResponse.json();

    const updatedRecords =
      parseKnowledgeRecords(data, workspaceId);


    setRecords(updatedRecords);
    setLoadError(null);

  } catch (error) {

    console.error("Knowledge save error:", error);

    if (recordSaved) {

      setLoadError(
        "The record was saved, but the library could not be refreshed."
      );

      if (libraryRefreshWarningId.current !== null) {

        dismiss(libraryRefreshWarningId.current);
      }

      libraryRefreshWarningId.current = notify({
        title: "Library refresh required",
        message: "Your record was saved. Refresh the library before continuing.",
        tone: "warning",
        duration: 0,
      });

    } else {

      notifyEditor({
        title: "Knowledge record could not be saved",
        message:
          error instanceof Error
            ? error.message
            : "Please try again.",
        tone: "error",
      });

    }

  } finally {

    saveLock.current = false;
    setSaving(false);

  }
}


  const hasUnsavedCreationDraft =
    !editingId &&
    (
      title.length > 0 ||
      category !== "Procedures" ||
      description.length > 0 ||
      tagsInput.length > 0 ||
      selectedProjectIds.length > 0
    );

function editRecord(record: KnowledgeRecord) {

  if (!canManageKnowledge || saveLock.current || loading || loadError) return;

  if (editingId) {

    notify({
      title: "Knowledge edit already in progress",
      message: "Finish or cancel the current edit before selecting another record.",
      tone: "warning",
    });

    return;

  }
  if (!/^[0-9a-f]{64}$/.test(record.editToken ?? "")) {

    notify({
      title: "Record refresh required",
      message: "Reload the Knowledge library before editing this record.",
      tone: "warning",
    });

    return;
  }

  if (hasUnsavedCreationDraft) {
    const confirmed = window.confirm(
      "Discard the unsaved new Knowledge record and edit the selected record instead? Unsaved changes will be lost."
    );

    if (!confirmed) return;
  }

  setEditingToken(record.editToken);
  setEditConflict(false);
  setEditingId(record.id);
  setTitle(record.title);
  setCategory(record.category);
  setDescription(record.description);
  setTagsInput((record.tags ?? []).join(", "));
  setSelectedProjectIds(

    record.projectIds.map(
      (id) => id.toLowerCase()
    )

  );

  openEditor();
}

  function cancelEdit() {
    editor.current?.close();
    setEditorNotice("");
    setEditingId(null);
    setEditingToken(null);
    setEditConflict(false);
    setTitle("");
    setCategory("Procedures");
    setDescription("");
    setTagsInput("");
    setSelectedProjectIds([]);
  }

  function requestCancelEdit() {

    if (saveLock.current || saving) return;

    if (editingId || hasUnsavedCreationDraft) {
      const message = editingId
        ? "Discard the current Knowledge edit? Unsaved changes will be lost."
        : "Discard this unsaved Knowledge record?";
      if (!window.confirm(message)) return;
    }

    cancelEdit();

  }

  function discardEditAndReload() {

    if (
      !canManageKnowledge ||
      saveLock.current ||
      saving ||
      loading ||
      !editingId ||
      !editConflict
    ) {
      return;
    }

    const confirmed = window.confirm(
      "Discard the current edit and reload the latest Knowledge library? Copy any unsaved changes you want to keep before continuing."
    );

    if (!confirmed) {
      return;
    }

    cancelEdit();

    setLoading(true);

    setLoadError(null);

    setReloadVersion(
      (current) => current + 1
    );

    projectsRequestSequence.current += 1;

    setProjectsLoading(true);

    setProjectsReady(false);

    setProjectsLoadError(null);

    setProjectsReloadVersion(
      (current) => current + 1
    );

  }

  function exportKnowledge() {
  try {
    const exportData = {
      application: "Opossum CORE",
      module: "Knowledge",
      version: 1,
      exportedAt: new Date().toISOString(),
      recordCount: records.length,
      records,
    };

    const json = JSON.stringify(exportData, null, 2);

    const blob = new Blob([json], {
      type: "application/json",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `opsm-knowledge-backup-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);

    notify({
      title: "Knowledge backup prepared",
      message: `${records.length} records included in the export.`,
      tone: "success",
    });
  } catch (error) {
    console.error("Could not export knowledge records:", error);
    notify({
      title: "Backup export failed",
      message: "The backup could not be created. Please try again.",
      tone: "error",
    });
  }
}

const filteredRecords = records.filter((record) => {
  const query = search.trim().toLowerCase();

  const matchesSearch =
    record.title.toLowerCase().includes(query) ||
    record.category.toLowerCase().includes(query) ||
    record.description.toLowerCase().includes(query) ||
    (record.closeoutNotes ?? "").toLowerCase().includes(query) ||
    (record.tags ?? []).some((tag) =>
      tag.toLowerCase().includes(query)
    );

  const matchesCategory =
    categoryFilter === "All" ||
    record.category === categoryFilter;

  return matchesSearch && matchesCategory;
});
const sortedRecords = [...filteredRecords].sort((a, b) => {
  switch (sortOrder) {
    case "oldest":
      return a.createdAt.localeCompare(b.createdAt);

    case "title-asc":
      return a.title.localeCompare(b.title);

    case "title-desc":
      return b.title.localeCompare(a.title);

    case "newest":
    default:
      return b.createdAt.localeCompare(a.createdAt);
  }
});

  return (
<ModulePage>
      <ModuleHeader
        module={definition}
        actions={canManageKnowledge && (
          <button
            type="button"
            aria-haspopup="dialog"
            id="create-knowledge"
            aria-controls="knowledge-editor"
            disabled={loading || saving || Boolean(loadError)}
            onClick={openEditor}
            className="rounded-xl bg-[#B49AFF] px-5 py-3 text-sm font-bold text-[#18112C] hover:bg-[#CBB9FF] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
          >
            {editingId || hasUnsavedCreationDraft ? "Resume Knowledge Draft" : "+ Knowledge Record"}
          </button>
        )}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#284663] bg-[#10263E] px-5 py-3">

        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#91ACC5]">
            Active Workspace
          </p>

          <p className="mt-1 text-sm font-semibold text-[#B49AFF]">
            {workspaceName}
          </p>
        </div>

        <span className="rounded-full border border-[#416D91] bg-[#0B2036] px-3 py-1.5 text-xs font-medium text-[#A7C4DC]">
          {canManageKnowledge ? "Management access" : "Read-only access"}
        </span>

      </div>

      {!canManageKnowledge && (
        <InlineAlert tone="info">
          You can browse and export Knowledge records.
          Record creation and editing require owner or administrator access.
        </InlineAlert>
      )}
      <IndustryFoundation />

  <div className="rounded-2xl border border-[#284663] bg-[#10263E] p-6">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <h2 className="text-lg font-semibold text-[#E8F2FF]">
        Knowledge Library
      </h2>

      {canManageKnowledge && (
        <a href="/knowledge/production-closeouts" className="text-sm font-semibold text-[#B49AFF] underline underline-offset-2">Production closeout history</a>
      )}

<ActionButton
  type="button"
  onClick={exportKnowledge} disabled={loading || saving || Boolean(loadError)}
>
  Export Backup
</ActionButton>

<ActionButton
  type="button"
  disabled={loading || saving || Boolean(editingId)}
  onClick={() => {
    setLoading(true);
    setLoadError(null);
    setReloadVersion((current) => current + 1);
  }}
>
  Reload Library
</ActionButton>

<button
  type="button"
  disabled
  title="Database import will be available in a future update."
  className="cursor-not-allowed rounded-xl border border-[#284663] bg-[#0B2036] px-4 py-2.5 text-sm font-semibold text-[#7896B0]"
>
  Import Backup (Coming Soon)
</button>
    </div>

        <SearchInput
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search your knowledge..."
          aria-label="Search Knowledge records"
          className="mt-5"
/>
        <SelectInput className="mt-3"
  value={categoryFilter}
  onChange={(event) => setCategoryFilter(event.target.value)}
  aria-label="Filter knowledge records by category"
>
  <option value="All">All Categories</option>
  <option value="Procedures">Procedures</option>
  <option value="Materials">Materials</option>
  <option value="Suppliers">Suppliers</option>
  <option value="Design Standards">Design Standards</option>
  <option value="Equipment">Equipment</option>
  <option value="Research">Research</option>
  <option value="Production closeout">Production closeout</option>
  <option value="Other">Other</option>
</SelectInput>
<SelectInput className="mt-3"
  value={sortOrder}
  onChange={(event) => setSortOrder(event.target.value)}
  aria-label="Sort knowledge records"
>
  <option value="newest">Newest First</option>
  <option value="oldest">Oldest First</option>
  <option value="title-asc">Title: A to Z</option>
  <option value="title-desc">Title: Z to A</option>
</SelectInput>

        <p className="mt-2 text-sm leading-6 text-[#A7C4DC]">
          This workspace will organize the information OPSM needs to help
          manage your business.
        </p>

        {canManageKnowledge && (
          <dialog
            ref={editor}
            id="knowledge-editor"
            aria-labelledby="knowledge-editor-title"
            onCancel={(event) => {
              event.preventDefault();
              requestCancelEdit();
            }}
            className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-[#625184] bg-[#10263E] p-5 text-[#E8F2FF] shadow-2xl backdrop:bg-black/75 sm:p-8"
          >
            <div className="flex items-start justify-between gap-4">
              <h2 id="knowledge-editor-title" className="text-xl font-semibold">
                {editingId ? "Edit Knowledge Record" : "Add Knowledge Record"}
              </h2>
              <button
                type="button"
                onClick={requestCancelEdit}
                disabled={saving}
                aria-label="Close Knowledge editor"
                className="rounded-lg px-3 py-1 text-2xl leading-none text-[#D1E4F5] hover:bg-[#284663]"
              >
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            {editorNotice && <p role="alert" className="mt-4 text-sm text-[#FDE68A]">{editorNotice}</p>}

          {editConflict && (
            <InlineAlert tone="warning">
              This Knowledge record or its Project relationships
              have changed since editing began.

              Your unsaved changes remain in the form.
              Saving is blocked until the latest record is loaded.
              Copy any changes you want to keep before selecting
              Discard Edit and Reload. Cancelling the confirmation
              will preserve your current draft.

              <div className="mt-3">
                <ActionButton
                  type="button"
                  variant="secondary"
                  disabled={saving || loading || !canManageKnowledge}
                  onClick={discardEditAndReload}
                >
                  Discard Edit and Reload
                </ActionButton>
              </div>
            </InlineAlert>
          )}

          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveRecord();
            }}
          >
            <fieldset
              disabled={!canManageKnowledge || saving || loading || Boolean(loadError)}
              className="min-w-0 space-y-4"
            >
            <div>
              <label
                htmlFor="knowledge-title"
                className="mb-1 block text-sm font-medium text-[#D1E4F5]"
              >
                Record Title
              </label>

              <TextInput
                id="knowledge-title" required maxLength={200}
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g., Cedar Elm Material Specifications"
              />
            </div>

            <div>
              <label
                htmlFor="knowledge-category"
                className="mb-1 block text-sm font-medium text-[#D1E4F5]"
              >
                Category
              </label>

              <SelectInput
                id="knowledge-category"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
              >
                <option>Procedures</option>
                <option>Materials</option>
                <option>Suppliers</option>
                <option>Design Standards</option>
                <option>Equipment</option>
                <option>Research</option>
                <option>Production closeout</option>
                <option>Other</option>
              </SelectInput>
            </div>

            <div>
              <label
                htmlFor="knowledge-description"
                className="mb-1 block text-sm font-medium text-[#D1E4F5]"
              >
                Description
              </label>

              <TextArea
                id="knowledge-description" required
                rows={4}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Enter the information you want OPSM to reference..."
              />
            </div>
            <div>
  <label
    htmlFor="knowledge-tags"
    className="mb-1 block text-sm font-medium text-[#D1E4F5]"
  >
    Tags
  </label>

  <TextInput
    id="knowledge-tags"
    type="text"
    value={tagsInput}
    onChange={(event) => setTagsInput(event.target.value)}
    placeholder="e.g., cedar elm, hardwood, furniture"
  />
  <div className="mt-5">
  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">

    <div>

      <p className="text-sm font-semibold text-[#D1E4F5]">
        Related Projects
      </p>

      <p className="mt-1 text-xs leading-5 text-[#91ACC5]">
        Connect Knowledge records to active workspace Projects.
      </p>

    </div>

    <ActionButton
      type="button"
      variant="secondary"
      disabled={saving || projectsLoading}
      onClick={refreshProjects}
    >
      {projectsLoading
        ? "Refreshing Projects..."
        : "Refresh Projects"}
    </ActionButton>

  </div>

  {canManageKnowledge &&
    !editConflict &&
    !projectSubmissionReady && (

    <div className="mb-3">

      <InlineAlert tone="info">

        {projectsLoading
          ? "Saving will become available when Project retrieval completes."
          : !projectsReady || projectsLoadError
            ? "Refresh Projects before saving. Existing relationships cannot be safely synchronized while Project information is unavailable."
            : "Resolve invalid or unavailable Project selections before saving."}

      </InlineAlert>

    </div>

  )}

  <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#284663] bg-[#10263E] px-4 py-3">

    <div>

      <p
        aria-live="polite"
        className="text-sm font-semibold text-[#B49AFF]"
      >
        {selectedProjectCount} / {maxSelectedProjects} Projects selected
      </p>

      <p className="mt-1 text-xs text-[#91ACC5]">
        Archived Project relationships are preserved automatically.
      </p>

    </div>

    <ActionButton
      type="button"
      variant="ghost"
      disabled={
        !canModifyProjectSelection ||
        selectedProjectCount === 0
      }
      onClick={clearProjectSelections}
    >
      Clear Selections
    </ActionButton>

  </div>

  {!projectRelationshipEditingEnabled && (

    <div className="mb-3">

      <InlineAlert tone="info">
        Existing Project associations are displayed below.
        Relationship editing will become available when
        database submission is enabled.
      </InlineAlert>

    </div>

  )}

  {projectsReady &&
    !projectsLoading &&
    !projectsLoadError &&
    unavailableSelectedProjectIds.length > 0 && (

    <div className="mb-3">

      <InlineAlert
        tone="warning"
        title="Selected Projects unavailable"
      >

        {unavailableSelectedProjectIds.length} selected
        Project(s) are missing from the latest active
        Project list.

        <p className="mt-2">
          Your selections have not been removed.
          A Project may have been archived or otherwise
          become unavailable since editing began.
        </p>

        <ul className="mt-3 space-y-1 break-all font-mono text-xs">

          {unavailableSelectedProjectIds.map((id) => (

            <li key={id}>
              {id}
            </li>

          ))}

        </ul>

        <div className="mt-3">

          <ActionButton
            type="button"
            variant="secondary"
            disabled={!canModifyProjectSelection}
            onClick={removeUnavailableProjectSelections}
          >
            Remove Unavailable Selections
          </ActionButton>

        </div>

      </InlineAlert>

    </div>

  )}

  {projectsReady &&
    !projectsLoading &&
    !projectsLoadError &&
    !projectSelectionIsValid &&
    unavailableSelectedProjectIds.length === 0 && (

    <div className="mb-3">

      <InlineAlert
        tone="warning"
        title="Invalid Project selection"
      >
        Review the selected Projects before submitting
        relationship changes.
      </InlineAlert>

    </div>

  )}

  {projectsLoading ? (

    <div className="rounded-xl border border-[#284663] bg-[#10263E]">
      <LoadingState
        title="Loading Projects"
        description="Retrieving active workspace Projects..."
      />
    </div>

  ) : projectsLoadError || !projectsReady ? (

    <InlineAlert
      tone="warning"
      title="Projects unavailable"
    >

      {projectsLoadError ??
        "Project retrieval has not been completed."}

      <p className="mt-2 text-xs">
        Your current Knowledge draft and existing Project
        selections have been preserved.
      </p>

      <div className="mt-3">

        <ActionButton
          type="button"
          variant="secondary"
          disabled={saving || projectsLoading}
          onClick={refreshProjects}
        >
          Retry Project Retrieval
        </ActionButton>

      </div>

    </InlineAlert>

  ) : projects.length === 0 ? (
    <p className="rounded-xl border border-dashed border-[#284663] bg-[#0B2036] p-4 text-sm text-[#91ACC5]">
      No projects found. Create a project in the Projects module to link it
      to this knowledge record.
    </p>
  ) : (
    <div className="grid gap-2 sm:grid-cols-2">
      {projects.map((project) => (
        <label
          key={project.id}
          className={`flex items-center gap-3 rounded-xl border p-3 transition ${
            selectedProjectIds.includes(project.id)
              ? "border-[#B49AFF]/60 bg-[#342B50]"
              : "border-[#284663] bg-[#10263E]"
          } ${
            canModifyProjectSelection &&
            (
              selectedProjectIds.includes(project.id) ||
              selectedProjectCount < maxSelectedProjects
            )
              ? "cursor-pointer hover:border-[#B49AFF]/70 hover:bg-[#173B5B]"
              : "cursor-not-allowed"
          }`}
        >
          <input
            type="checkbox"
            disabled={
              !canModifyProjectSelection ||
              (
                !selectedProjectIds.includes(project.id) &&
                selectedProjectCount >= maxSelectedProjects
              )
            }
            checked={selectedProjectIds.includes(project.id)}
            onChange={(event) =>
              toggleProjectSelection(
                project.id,
                event.target.checked
              )
            }
            className="h-4 w-4 accent-[#B49AFF]"
          />

          <span className="text-sm font-medium text-[#E8F2FF]">
            {project.name}
          </span>
        </label>
      ))}
    </div>
  )}
</div>

  <p className="mt-1 text-xs text-[#91ACC5]">
    Separate tags with commas.
  </p>
</div>

            <div className="flex flex-wrap gap-3">
  <ActionButton
    type="submit"
    variant="primary"
    disabled={
      !canManageKnowledge ||
      saving ||
      loading ||
      Boolean(loadError) ||
      editConflict ||
      !projectSubmissionReady
    }
    aria-busy={saving}
>
    {saving
      ? "Saving Knowledge Record..."
      : editingId
        ? "Update Knowledge Record"
        : "Save Knowledge Record"}
</ActionButton>

  {(editingId || hasUnsavedCreationDraft) && (
    <ActionButton
      type="button"
      onClick={() => editor.current?.close()}
      disabled={saving}
    >
      Keep draft and return to library
    </ActionButton>
  )}
  <ActionButton
    type="button"
    onClick={requestCancelEdit} disabled={saving}
  >
    {editingId ? "Cancel Edit" : "Cancel"}
  </ActionButton>
</div>
                      </fieldset>
          </form>
          </dialog>
        )}

        <div className="mt-8">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-[#E8F2FF]">
              Knowledge Records
            </h3>

            <span className="text-sm text-[#A7C4DC]">
{sortedRecords.length} record
{sortedRecords.length === 1 ? "" : "s"}
            </span>
          </div>

          {loading ? (

            <LoadingState
              title="Loading Knowledge Library"
              description="Retrieving workspace records..."
            />

          ) : loadError ? (

            <ErrorState
              title="Knowledge Library unavailable"
              description={loadError}
              onRetry={() => {
                setLoading(true);
                setLoadError(null);
                setReloadVersion((current) => current + 1);
              }}
            />

          ) : filteredRecords.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#355979] p-8 text-center">
              <p className="text-sm font-medium text-[#D1E4F5]">
                {search.trim()
                  ? "No matching knowledge records found."
                  : "Your knowledge library is ready to build."}
              </p>

              <p className="mt-2 text-xs text-[#91ACC5]">
                {search.trim()
                  ? "Try a different search term."
                  : "Save your first record using the form above."}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {sortedRecords.map((record) => (
<article
  id={`knowledge-record-${record.id}`}
  key={record.id}
  className="scroll-mt-8 rounded-xl border border-[#284663] bg-[#10263E] p-5 transition hover:border-[#416D91]"
>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h4 className="text-base font-semibold text-[#E8F2FF]">
                      {record.title}
                    </h4>

                    <span className="rounded-full bg-[#342B50] px-3 py-1 text-xs font-medium text-[#D1E4F5]">
                      {record.category}
                    </span>
                  </div>
{record.projectIds.length > 0 && (
  <div className="mt-3 flex flex-wrap items-center gap-2">
    <span className="text-xs font-semibold text-[#D1E4F5]">
      Related Projects:
    </span>

    {record.projectIds.map((projectId) => {
      const project = projects.find(
        (item) => item.id === projectId
      );

      return (
        project && projectsReady ? (
          <a
            key={projectId}
            href={`/projects/${encodeURIComponent(project.id)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-[#284663] bg-[#17304B] px-3 py-1 text-xs text-[#D1E4F5] underline underline-offset-2 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {project.name}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          <span key={projectId} className="rounded-full border border-[#284663] bg-[#17304B] px-3 py-1 text-xs text-[#D1E4F5]">
            {project?.name ?? "Project unavailable"}
          </span>
        )
      );
    })}
  </div>
)}
                  <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#A7C4DC]">
                    {record.description}
                  </p>
                  {record.sourceProductionProjectId && canManageKnowledge && (
                    <div className="mt-3 space-y-2 rounded-lg border border-[#284663] p-3 text-sm">
                      <p className="font-semibold text-[#D1E4F5]">Lessons from production closeout</p>
                      <p className="whitespace-pre-wrap text-[#A7C4DC]">{record.closeoutNotes?.trim() || "No lessons recorded at closeout."}</p>
                      <a href={`/maker/production-closeout?projectId=${encodeURIComponent(record.sourceProductionProjectId)}`} className="font-semibold text-[#B49AFF] underline underline-offset-2">View original production closeout</a>
                    </div>
                  )}
                  <div className="mt-4">
  {record.tags && record.tags.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {record.tags.map((tag) => (
        <span
          key={tag}
          className="rounded-full border border-[#284663] bg-[#17304B] px-3 py-1 text-xs text-[#D1E4F5]"
        >
          #{tag}
        </span>
      ))}
    </div>
  )}

  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#91ACC5]">
    <span>
      Created:{" "}
      {record.createdAt
        ? new Date(record.createdAt).toLocaleDateString()
        : "Unknown"}
    </span>

    <span>
      Last updated:{" "}
      {record.updatedAt
        ? new Date(record.updatedAt).toLocaleDateString()
        : "Unknown"}
    </span>
  </div>
</div>
                  <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#284663] pt-4">
  <ActionButton
    type="button"
    onClick={() => editRecord(record)}
    disabled={
      !canManageKnowledge ||
      saving ||
      loading ||
      Boolean(loadError) ||
      Boolean(editingId)
    }
  >
    Edit
  </ActionButton>

 <button
  type="button"
  disabled
  title="Record archiving and deletion are not yet available."
  className="cursor-not-allowed rounded-lg border border-[#284663] bg-[#0B2036] px-4 py-2 text-sm font-medium text-[#7896B0]"
>
  Archive (Coming Soon)
</button>
</div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </ModulePage>
  );
}