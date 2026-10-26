"use client";

import { useEffect, useState } from "react";
import OpossumWorkspace from "@/components/OpossumWorkspace";
import {
  getRelationshipsForRecord,
  loadRelationships,
  syncKnowledgeProjectRelationships,
} from "@/lib/relationshipStore";

import type { OpossumRelationship } from "@/types/relationships";
type KnowledgeRecord = {
  id: string;
  title: string;
  category: string;
  description: string;
  tags: string[];
  projectIds: string[];
  createdAt: string;
  updatedAt: string;
};
type ProjectOption = {
  id: string;
  name: string;
};
const STORAGE_KEY = "opossum-knowledge-v1";

export default function KnowledgePage() {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [sortOrder, setSortOrder] = useState("newest");
  const [records, setRecords] = useState<KnowledgeRecord[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [relationships, setRelationships] = useState<OpossumRelationship[]>([]);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Procedures");
  const [description, setDescription] = useState("");
  const [tagsInput, setTagsInput] = useState("");
const [editingId, setEditingId] = useState<string | null>(null);
const [recordToDelete, setRecordToDelete] = useState<string | null>(null);
  useEffect(() => {
    try {
      const savedRecords = localStorage.getItem(STORAGE_KEY);

      if (savedRecords) {
  const parsedRecords = JSON.parse(savedRecords) as Partial<KnowledgeRecord>[];

  const upgradedRecords: KnowledgeRecord[] = parsedRecords.map((record) => ({
    id: record.id ?? crypto.randomUUID(),
    title: record.title ?? "",
    category: record.category ?? "Other",
    description: record.description ?? "",
    tags: record.tags ?? [],
    projectIds: record.projectIds ?? [],
    createdAt: record.createdAt ?? new Date().toISOString(),
    updatedAt: record.updatedAt ?? record.createdAt ?? new Date().toISOString(),
  }));

Promise.resolve().then(() => {
  setRecords(upgradedRecords);
});

localStorage.setItem(STORAGE_KEY, JSON.stringify(upgradedRecords));}
    } catch (error) {
      console.error("Could not load knowledge records:", error);
    }
  }, []);
useEffect(() => {
  let cancelled = false;

  Promise.resolve().then(() => {
    if (cancelled) {
      return;
    }

    try {
      const savedProjects = localStorage.getItem(
        "opossum-projects-v1"
      );

      if (!savedProjects) {
        setProjects([]);
        return;
      }

      const parsedProjects: unknown = JSON.parse(savedProjects);

      if (!Array.isArray(parsedProjects)) {
        setProjects([]);
        return;
      }

      const validProjects = parsedProjects
        .filter(
          (
            project: unknown
          ): project is { id: string; name: string } =>
            typeof project === "object" &&
            project !== null &&
            "id" in project &&
            typeof project.id === "string" &&
            "name" in project &&
            typeof project.name === "string"
        )
        .map((project) => ({
          id: project.id,
          name: project.name,
        }));

      setProjects(validProjects);
    } catch (error) {
      console.error("Could not load Opossum projects:", error);
      setProjects([]);
    }
  });

  return () => {
    cancelled = true;
  };
}, []);useEffect(() => {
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
useEffect(() => {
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
}, []);
function saveRecord() {
  const trimmedTitle = title.trim();
  const trimmedDescription = description.trim();

  if (!trimmedTitle || !trimmedDescription) {
    alert("Please enter both a title and a description.");
    return;
  }

  const tags = [
    ...new Set(
      tagsInput
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean)
        .map((tag) => tag.toLowerCase())
    ),
  ];

const now = new Date().toISOString();
const recordId = editingId ?? crypto.randomUUID(); 

  const updatedRecords: KnowledgeRecord[] = editingId
    ? records.map((record) =>
        record.id === editingId
          ? {
              ...record,
              title: trimmedTitle,
              category,
              description: trimmedDescription,
              tags,
              projectIds: selectedProjectIds,
              updatedAt: now,
            }
          : record
      )
    : [
        {
  id: recordId,
          title: trimmedTitle,
          category,
          description: trimmedDescription,
          tags,
          projectIds: selectedProjectIds,
          createdAt: now,
          updatedAt: now,
        },
        ...records,
      ];

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedRecords));
    try {
  syncKnowledgeProjectRelationships(recordId, selectedProjectIds);
} catch (relationshipError) {
  console.error(
    "The record was saved, but its project relationships could not be synchronized:",
    relationshipError
  );

  alert(
    "Your knowledge record was saved, but its project links could not be updated. Please edit the record and save again."
  );
}
    setRecords(updatedRecords);
    setEditingId(null);
    setTitle("");
    setCategory("Procedures");
    setDescription("");
    setTagsInput("");
        setSelectedProjectIds([]);
  } catch (error) {
    console.error("Could not save knowledge record:", error);
    alert("The record could not be saved. Please try again.");
  }
}


 function editRecord(record: KnowledgeRecord) {
  setEditingId(record.id);
  setTitle(record.title);
  setCategory(record.category);
  setDescription(record.description);
  setTagsInput((record.tags ?? []).join(", "));
let projectIds: string[] = [];

try {
  projectIds = getRelationshipsForRecord({
    module: "knowledge",
    recordId: record.id,
  })
    .filter(
      (relationship) =>
        relationship.relationshipType === "related_to" &&
        relationship.source.module === "knowledge" &&
        relationship.source.recordId === record.id &&
        relationship.target.module === "projects"
    )
    .map((relationship) => relationship.target.recordId);
} catch (error) {
  console.error(
    "Could not load shared project relationships:",
    error
  );
}

// Fall back to the legacy field for records not yet migrated.
if (projectIds.length === 0) {
  const legacyProjectIds = Array.isArray(record.projectIds)
    ? record.projectIds.filter(
        (projectId) => typeof projectId === "string"
      )
    : [];

  projectIds = legacyProjectIds;

  // Migrate any legacy links encountered during editing.
  if (legacyProjectIds.length > 0) {
    try {
      syncKnowledgeProjectRelationships(
        record.id,
        legacyProjectIds
      );
    } catch (error) {
      console.error(
        "Could not migrate legacy project relationships:",
        error
      );
    }
  }
}

setSelectedProjectIds(projectIds);
  setRecordToDelete(null);
}

  function cancelEdit() {
    setEditingId(null);
    setTitle("");
    setCategory("Procedures");
    setDescription("");
    setTagsInput("");
    setSelectedProjectIds([]);
  }

  function deleteRecord(id: string) {
    const updatedRecords = records.filter((record) => record.id !== id);

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedRecords));
      setRecords(updatedRecords);

      if (editingId === id) {
        cancelEdit();
      }

      setRecordToDelete(null);
    } catch (error) {
      console.error("Could not delete knowledge record:", error);
      alert("The record could not be deleted. Please try again.");
    }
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
    link.download = `opossum-knowledge-backup-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  } catch (error) {
    console.error("Could not export knowledge records:", error);
    alert("The backup could not be created. Please try again.");
  }
}

function importKnowledge(event: React.ChangeEvent<HTMLInputElement>) {
  const file = event.target.files?.[0];

  if (!file) {
    return;
  }

  const reader = new FileReader();

  reader.onload = () => {
    try {
      const backup = JSON.parse(String(reader.result));

      if (
        backup.application !== "Opossum CORE" ||
        backup.module !== "Knowledge" ||
        !Array.isArray(backup.records)
      ) {
        alert("This file is not a valid Opossum Knowledge backup.");
        return;
      }

      const importedRecords = (backup.records as KnowledgeRecord[]).map(
  (record) => ({
    ...record,
    projectIds: Array.isArray(record.projectIds)
      ? record.projectIds.filter(
          (projectId) => typeof projectId === "string"
        )
      : [],
  })
);

      const validRecords = importedRecords.every(
        (record) =>
          record &&
          typeof record.id === "string" &&
          typeof record.title === "string" &&
          typeof record.category === "string" &&
          typeof record.description === "string" &&
          Array.isArray(record.tags) &&
          record.tags.every((tag: unknown) => typeof tag === "string") &&
          typeof record.createdAt === "string" &&
          typeof record.updatedAt === "string"
      );

      if (!validRecords) {
        alert("The backup contains invalid records. Nothing was imported.");
        return;
      }

const importMode = window.prompt(
  `This backup contains ${importedRecords.length} records.\n\n` +
    "Choose an import option:\n\n" +
    "R = Replace your current Knowledge Library\n" +
    "M = Merge with your current Knowledge Library\n" +
    "C = Cancel without making changes",
  "M"
);

if (!importMode || !["R", "M"].includes(importMode.trim().toUpperCase())) {
  return;
}

const selectedMode = importMode.trim().toUpperCase();

const confirmed = window.confirm(
  selectedMode === "R"
    ? "Replace your current Knowledge Library? A recovery backup will be downloaded first."
    : "Merge these records with your current Knowledge Library? Existing records with matching IDs will be kept."
);

if (!confirmed) {
  return;
}

      localStorage.setItem(STORAGE_KEY, JSON.stringify(importedRecords));
// Prepare the records to save.
let recordsToSave: KnowledgeRecord[];

if (selectedMode === "R") {
  // Protect the current library before replacing it.
  const recoveryData = {
    application: "Opossum CORE",
    module: "Knowledge",
    version: 1,
    exportedAt: new Date().toISOString(),
    recordCount: records.length,
    records,
  };

  const recoveryBlob = new Blob(
    [JSON.stringify(recoveryData, null, 2)],
    { type: "application/json" }
  );

  const recoveryUrl = URL.createObjectURL(recoveryBlob);
  const recoveryLink = document.createElement("a");

  recoveryLink.href = recoveryUrl;
  recoveryLink.download = `opossum-knowledge-recovery-${new Date()
    .toISOString()
    .replace(/[:.]/g, "-")}.json`;

  document.body.appendChild(recoveryLink);
  recoveryLink.click();
  recoveryLink.remove();

  window.setTimeout(() => URL.revokeObjectURL(recoveryUrl), 1000);

  recordsToSave = importedRecords;
} else {
  // Merge: preserve existing records and add only new IDs.
  const existingIds = new Set(records.map((record) => record.id));

  const newRecords = importedRecords.filter(
    (record) => !existingIds.has(record.id)
  );

  recordsToSave = [...records, ...newRecords];
}

// Save and update the library.
localStorage.setItem(STORAGE_KEY, JSON.stringify(recordsToSave));
setRecords(recordsToSave);
cancelEdit();
setRecordToDelete(null);

const addedCount = recordsToSave.length - records.length;

alert(
  selectedMode === "R"
    ? `${recordsToSave.length} knowledge records restored successfully.`
    : `Merge complete. ${addedCount} new records added; existing records preserved.`
);

      alert(`${importedRecords.length} knowledge records restored successfully.`);
    } catch (error) {
      console.error("Could not import knowledge backup:", error);
      alert("The backup file could not be read. Nothing was imported.");
    } finally {
      event.target.value = "";
    }
  };

  reader.onerror = () => {
    alert("The backup file could not be read.");
    event.target.value = "";
  };

  reader.readAsText(file);
}
const filteredRecords = records.filter((record) => {
  const query = search.trim().toLowerCase();

  const matchesSearch =
    record.title.toLowerCase().includes(query) ||
    record.category.toLowerCase().includes(query) ||
    record.description.toLowerCase().includes(query) ||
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
<OpossumWorkspace
  title="Knowledge"
  description="A central reference library for business procedures, product specifications, suppliers, design standards, and research."
  code="02"
  status="In development"
>
  <div className="rounded-2xl border border-[#deded3] bg-white/70 p-6">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <h2 className="text-lg font-semibold text-[#292c27]">
        Knowledge Library
      </h2>

<button
  type="button"
  onClick={exportKnowledge}
  className="rounded-xl border border-[#deded3] bg-white px-4 py-2.5 text-sm font-semibold text-[#485443] transition hover:bg-[#f6f5f0]"
>
  Export Backup
</button>

<label className="cursor-pointer rounded-xl border border-[#deded3] bg-white px-4 py-2.5 text-sm font-semibold text-[#485443] transition hover:bg-[#f6f5f0]">
  Import Backup
  <input
    type="file"
    accept=".json,application/json"
    onChange={importKnowledge}
    className="hidden"
  />
</label>
    </div>

        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search your knowledge..."
          className="mt-5 w-full rounded-xl border border-[#a5a899] bg-white px-4 py-3 text-base text-gray-900 placeholder:text-gray-500 shadow-sm outline-none focus:border-[#647251] focus:ring-2 focus:ring-[#dfe4d5]"
        />
        <select
  value={categoryFilter}
  onChange={(event) => setCategoryFilter(event.target.value)}
  className="mt-3 w-full rounded-xl border border-[#a5a899] bg-white px-4 py-3 text-gray-900 outline-none focus:border-[#647251] focus:ring-2 focus:ring-[#dfe4d5]"
  aria-label="Filter knowledge records by category"
>
  <option value="All">All Categories</option>
  <option value="Procedures">Procedures</option>
  <option value="Materials">Materials</option>
  <option value="Suppliers">Suppliers</option>
  <option value="Design Standards">Design Standards</option>
  <option value="Equipment">Equipment</option>
  <option value="Research">Research</option>
  <option value="Other">Other</option>
</select>
<select
  value={sortOrder}
  onChange={(event) => setSortOrder(event.target.value)}
  className="mt-3 w-full rounded-xl border border-[#a5a899] bg-white px-4 py-3 text-gray-900 outline-none focus:border-[#647251] focus:ring-2 focus:ring-[#dfe4d5]"
  aria-label="Sort knowledge records"
>
  <option value="newest">Newest First</option>
  <option value="oldest">Oldest First</option>
  <option value="title-asc">Title: A to Z</option>
  <option value="title-desc">Title: Z to A</option>
</select>

        <p className="mt-2 text-sm leading-6 text-[#696d62]">
          This workspace will organize the information Opossum needs to help
          manage your business.
        </p>

        <div className="mt-6 rounded-2xl border border-[#deded3] bg-[#fafaf7] p-5">
          <h3 className="text-base font-semibold text-[#292c27]">
            Add Knowledge Record
          </h3>

          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveRecord();
            }}
          >
            <div>
              <label
                htmlFor="knowledge-title"
                className="mb-1 block text-sm font-medium text-[#485443]"
              >
                Record Title
              </label>

              <input
                id="knowledge-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g., Cedar Elm Material Specifications"
                className="w-full rounded-xl border border-[#a5a899] bg-white px-4 py-3 text-gray-900 placeholder:text-gray-500 outline-none focus:border-[#647251] focus:ring-2 focus:ring-[#dfe4d5]"
              />
            </div>

            <div>
              <label
                htmlFor="knowledge-category"
                className="mb-1 block text-sm font-medium text-[#485443]"
              >
                Category
              </label>

              <select
                id="knowledge-category"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                className="w-full rounded-xl border border-[#a5a899] bg-white px-4 py-3 text-gray-900 outline-none focus:border-[#647251] focus:ring-2 focus:ring-[#dfe4d5]"
              >
                <option>Procedures</option>
                <option>Materials</option>
                <option>Suppliers</option>
                <option>Design Standards</option>
                <option>Equipment</option>
                <option>Research</option>
                <option>Other</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="knowledge-description"
                className="mb-1 block text-sm font-medium text-[#485443]"
              >
                Description
              </label>

              <textarea
                id="knowledge-description"
                rows={4}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Enter the information you want Opossum to reference..."
                className="w-full rounded-xl border border-[#a5a899] bg-white px-4 py-3 text-gray-900 placeholder:text-gray-500 outline-none focus:border-[#647251] focus:ring-2 focus:ring-[#dfe4d5]"
              />
            </div>
            <div>
  <label
    htmlFor="knowledge-tags"
    className="mb-1 block text-sm font-medium text-[#485443]"
  >
    Tags
  </label>

  <input
    id="knowledge-tags"
    type="text"
    value={tagsInput}
    onChange={(event) => setTagsInput(event.target.value)}
    placeholder="e.g., cedar elm, hardwood, furniture"
    className="w-full rounded-xl border border-[#a5a899] bg-white px-4 py-3 text-gray-900 placeholder:text-gray-500 outline-none focus:border-[#647251] focus:ring-2 focus:ring-[#dfe4d5]"
  />
  <div className="mt-5">
  <p className="mb-2 block text-sm font-medium text-[#485443]">
    Related Projects
  </p>

  {projects.length === 0 ? (
    <p className="rounded-xl border border-dashed border-[#deded3] bg-white/60 p-4 text-sm text-gray-600">
      No projects found. Create a project in the Projects module to link it
      to this knowledge record.
    </p>
  ) : (
    <div className="grid gap-2 sm:grid-cols-2">
      {projects.map((project) => (
        <label
          key={project.id}
          className="flex cursor-pointer items-center gap-3 rounded-xl border border-[#deded3] bg-white p-3 transition hover:bg-[#f6f5f0]"
        >
          <input
            type="checkbox"
            checked={selectedProjectIds.includes(project.id)}
            onChange={(event) => {
              setSelectedProjectIds((current) =>
                event.target.checked
                  ? [...new Set([...current, project.id])]
                  : current.filter((id) => id !== project.id)
              );
            }}
            className="h-4 w-4 accent-[#647251]"
          />

          <span className="text-sm font-medium text-[#292c27]">
            {project.name}
          </span>
        </label>
      ))}
    </div>
  )}
</div>

  <p className="mt-1 text-xs text-[#777c70]">
    Separate tags with commas.
  </p>
</div>

            <div className="flex flex-wrap gap-3">
  <button
    type="submit"
    className="rounded-xl bg-[#647251] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#485443]"
  >
    {editingId ? "Update Knowledge Record" : "Save Knowledge Record"}
  </button>

  {editingId && (
    <button
      type="button"
      onClick={cancelEdit}
      className="rounded-xl border border-[#deded3] bg-white px-5 py-3 text-sm font-semibold text-[#485443] transition hover:bg-[#f6f5f0]"
    >
      Cancel Edit
    </button>
  )}
</div>
          </form>
        </div>

        <div className="mt-8">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-[#292c27]">
              Knowledge Records
            </h3>

            <span className="text-sm text-[#696d62]">
{sortedRecords.length} record
{sortedRecords.length === 1 ? "" : "s"}
            </span>
          </div>

          {filteredRecords.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#c9cbbd] p-8 text-center">
              <p className="text-sm font-medium text-[#485443]">
                {search.trim()
                  ? "No matching knowledge records found."
                  : "Your knowledge library is ready to build."}
              </p>

              <p className="mt-2 text-xs text-[#777c70]">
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
  className="rounded-xl border border-[#deded3] bg-white p-5"
>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h4 className="text-base font-semibold text-[#292c27]">
                      {record.title}
                    </h4>

                    <span className="rounded-full bg-[#dfe4d5] px-3 py-1 text-xs font-medium text-[#485443]">
                      {record.category}
                    </span>
                  </div>
      {relationships.some(
  (relationship) =>
    relationship.relationshipType === "related_to" &&
    relationship.source.module === "knowledge" &&
    relationship.source.recordId === record.id &&
    relationship.target.module === "projects"
) && (
  <div className="mt-3 flex flex-wrap items-center gap-2">
    <span className="text-xs font-semibold text-[#485443]">
      Related Projects:
    </span>

    {relationships
      .filter(
        (relationship) =>
          relationship.relationshipType === "related_to" &&
          relationship.source.module === "knowledge" &&
          relationship.source.recordId === record.id &&
          relationship.target.module === "projects"
      )
      .map((relationship) => {
        const project = projects.find(
          (item) => item.id === relationship.target.recordId
        );

        return project ? (
          <span
            key={relationship.id}
            className="rounded-full border border-[#deded3] bg-[#f6f5f0] px-3 py-1 text-xs text-[#485443]"
          >
            {project.name}
          </span>
        ) : null;
      })}
  </div>
)}

                  <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#696d62]">
                    {record.description}
                  </p>
                  <div className="mt-4">
  {record.tags && record.tags.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {record.tags.map((tag) => (
        <span
          key={tag}
          className="rounded-full border border-[#deded3] bg-[#f6f5f0] px-3 py-1 text-xs text-[#485443]"
        >
          #{tag}
        </span>
      ))}
    </div>
  )}

  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#858779]">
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
                  <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#deded3] pt-4">
  <button
    type="button"
    onClick={() => editRecord(record)}
    className="rounded-lg border border-[#deded3] bg-white px-4 py-2 text-sm font-medium text-[#485443] transition hover:bg-[#f6f5f0]"
  >
    Edit
  </button>

  {recordToDelete === record.id ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-red-700">
        Delete this record?
      </span>

      <button
        type="button"
        onClick={() => deleteRecord(record.id)}
        className="rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-800"
      >
        Yes, Delete
      </button>

      <button
        type="button"
        onClick={() => setRecordToDelete(null)}
        className="rounded-lg border border-[#deded3] bg-white px-4 py-2 text-sm font-medium text-[#485443] transition hover:bg-[#f6f5f0]"
      >
        Cancel
      </button>
    </div>
  ) : (
    <button
      type="button"
      onClick={() => setRecordToDelete(record.id)}
      className="rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50"
    >
      Delete
    </button>
  )}
</div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </OpossumWorkspace>
  );
}