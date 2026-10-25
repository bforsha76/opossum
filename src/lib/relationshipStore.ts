import {
  OPOSSUM_RELATIONSHIP_TYPES,
  isRelationshipAllowed,
} from "@/types/relationships";

import type {
  OpossumEntityReference,
  OpossumModule,
  OpossumRelationship,
  OpossumRelationshipType,
} from "@/types/relationships";

const STORAGE_KEY = "opossum-relationships-v1";

const VALID_MODULES: OpossumModule[] = [
  "core",
  "projects",
  "knowledge",
  "estimate",
  "inventory",
  "maker",
  "suppliers",
  "market",
];

function isOpossumModule(value: unknown): value is OpossumModule {
  return (
    typeof value === "string" &&
    VALID_MODULES.includes(value as OpossumModule)
  );
}

function isOpossumRelationshipType(
  value: unknown
): value is OpossumRelationshipType {
  return (
    typeof value === "string" &&
    (OPOSSUM_RELATIONSHIP_TYPES as readonly string[]).includes(value)
  );
}

function isEntityReference(
  value: unknown
): value is OpossumEntityReference {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    isOpossumModule(candidate.module) &&
    typeof candidate.recordId === "string" &&
    candidate.recordId.length > 0
  );
}

function isOpossumRelationship(
  value: unknown
): value is OpossumRelationship {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    isEntityReference(candidate.source) &&
    isEntityReference(candidate.target) &&
    isOpossumRelationshipType(candidate.relationshipType) &&
    typeof candidate.createdAt === "string" &&
    typeof candidate.updatedAt === "string"
  );
}

/**
 * Read and validate all saved relationships.
 */
export function loadRelationships(): OpossumRelationship[] {
  if (typeof window === "undefined") {
    return [];
  }

  const saved = window.localStorage.getItem(STORAGE_KEY);

  if (saved === null) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(saved);
  } catch {
    throw new Error(
      "Opossum relationship storage contains invalid JSON."
    );
  }

  if (
    !Array.isArray(parsed) ||
    !parsed.every(isOpossumRelationship)
  ) {
    throw new Error(
      "Opossum relationship storage contains invalid data."
    );
  }

  return parsed;
}

/**
 * Save a validated collection of relationships.
 */
export function saveRelationships(
  relationships: OpossumRelationship[]
): void {
  if (typeof window === "undefined") {
    throw new Error(
      "Relationships can only be saved in the browser."
    );
  }
const invalidRelationship = relationships.find(
  (relationship) =>
    !isRelationshipAllowed(
      relationship.source,
      relationship.target,
      relationship.relationshipType
    )
);

if (invalidRelationship) {
  throw new Error(
    `Cannot save relationship "${invalidRelationship.relationshipType}" ` +
      `from "${invalidRelationship.source.module}" ` +
      `to "${invalidRelationship.target.module}": ` +
      "the module direction is not allowed."
  );
}
  if (!relationships.every(isOpossumRelationship)) {
    throw new Error(
      "Cannot save invalid Opossum relationships."
    );
  }

  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(relationships)
  );
}

/**
 * Find relationships connected to a particular record,
 * whether it appears as the source or the target.
 */
export function getRelationshipsForRecord(
  reference: OpossumEntityReference
): OpossumRelationship[] {
  return loadRelationships().filter(
    (relationship) =>
      (relationship.source.module === reference.module &&
        relationship.source.recordId === reference.recordId) ||
      (relationship.target.module === reference.module &&
        relationship.target.recordId === reference.recordId)
  );
}

/**
 * Create a relationship, avoiding an exact duplicate.
 */
export function addRelationship(
  source: OpossumEntityReference,
  target: OpossumEntityReference,
  relationshipType: OpossumRelationshipType
): OpossumRelationship {
  if (!isEntityReference(source) || !isEntityReference(target)) {
    throw new Error("The source or target reference is invalid.");
  }
  if (!isRelationshipAllowed(source, target, relationshipType)) {
  throw new Error(
    `Relationship "${relationshipType}" is not allowed from "${source.module}" to "${target.module}".`
  );
}

  if (!isOpossumRelationshipType(relationshipType)) {
    throw new Error(
      "Unsupported relationship type. Choose a type from the Opossum catalog."
    );
  }

  if (
    source.module === target.module &&
    source.recordId === target.recordId
  ) {
    throw new Error("A record cannot be related to itself.");
  }

  const relationships = loadRelationships();

  const existing = relationships.find(
    (relationship) =>
      relationship.source.module === source.module &&
      relationship.source.recordId === source.recordId &&
      relationship.target.module === target.module &&
      relationship.target.recordId === target.recordId &&
      relationship.relationshipType === relationshipType
  );

  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();

  const relationship: OpossumRelationship = {
    id: crypto.randomUUID(),
    source,
    target,
    relationshipType,
    createdAt: now,
    updatedAt: now,
  };

  saveRelationships([...relationships, relationship]);

  return relationship;
}

/**
 * Remove one relationship by its unique ID.
 */
export function deleteRelationship(id: string): void {
  const relationships = loadRelationships();

  saveRelationships(
    relationships.filter((relationship) => relationship.id !== id)
  );
}

/**
 * Copy existing Knowledge-to-Projects links into the shared
 * relationship store without deleting or changing legacy records.
 *
 * Safe to run more than once: existing relationships are preserved
 * and exact duplicates are not added.
 */
export function migrateLegacyKnowledgeProjectRelationships(): number {
  if (typeof window === "undefined") {
    return 0;
  }

  const savedKnowledge = window.localStorage.getItem(
    "opossum-knowledge-v1"
  );

  if (savedKnowledge === null) {
    return 0;
  }

  let parsedKnowledge: unknown;

  try {
    parsedKnowledge = JSON.parse(savedKnowledge);
  } catch {
    throw new Error(
      "Cannot migrate Knowledge links because the saved Knowledge data is invalid JSON. Existing data was left unchanged."
    );
  }

  if (!Array.isArray(parsedKnowledge)) {
    throw new Error(
      "Cannot migrate Knowledge links because the saved data is not a record list. Existing data was left unchanged."
    );
  }

  const relationships = loadRelationships();

  const relationshipKey = (
    sourceModule: string,
    sourceId: string,
    targetModule: string,
    targetId: string,
    relationshipType: string
  ) =>
    JSON.stringify([
      sourceModule,
      sourceId,
      targetModule,
      targetId,
      relationshipType,
    ]);

  const existingKeys = new Set(
    relationships.map((relationship) =>
      relationshipKey(
        relationship.source.module,
        relationship.source.recordId,
        relationship.target.module,
        relationship.target.recordId,
        relationship.relationshipType
      )
    )
  );

  let addedCount = 0;

  for (const item of parsedKnowledge) {
    if (typeof item !== "object" || item === null) {
      continue;
    }

    const record = item as Record<string, unknown>;

    if (
      typeof record.id !== "string" ||
      record.id.trim().length === 0 ||
      !Array.isArray(record.projectIds)
    ) {
      continue;
    }

    for (const projectId of record.projectIds) {
      if (
        typeof projectId !== "string" ||
        projectId.trim().length === 0
      ) {
        continue;
      }

      const key = relationshipKey(
        "knowledge",
        record.id,
        "projects",
        projectId,
        "related_to"
      );

      if (existingKeys.has(key)) {
        continue;
      }

      const now = new Date().toISOString();

      const relationship: OpossumRelationship = {
        id: crypto.randomUUID(),
        source: {
          module: "knowledge",
          recordId: record.id,
        },
        target: {
          module: "projects",
          recordId: projectId,
        },
        relationshipType: "related_to",
        createdAt: now,
        updatedAt: now,
      };

      relationships.push(relationship);
      existingKeys.add(key);
      addedCount += 1;
    }
  }

  if (addedCount > 0) {
    saveRelationships(relationships);
  }

  return addedCount;
}

/**
 * Synchronize a Knowledge record's project links with the
 * shared relationship store.
 *
 * Existing links are preserved when they remain selected.
 * Removed links are deleted, and newly selected links are added.
 * Relationships belonging to other records are untouched.
 */
export function syncKnowledgeProjectRelationships(
  knowledgeRecordId: string,
  projectIds: string[]
): void {
  if (!knowledgeRecordId.trim()) {
    throw new Error("A Knowledge record ID is required.");
  }

  const selectedProjectIds = [
    ...new Set(
      projectIds.filter(
        (projectId) =>
          typeof projectId === "string" &&
          projectId.trim().length > 0
      )
    ),
  ];

  const relationships = loadRelationships();

  const isManagedRelationship = (
    relationship: OpossumRelationship
  ) =>
    relationship.source.module === "knowledge" &&
    relationship.source.recordId === knowledgeRecordId &&
    relationship.target.module === "projects" &&
    relationship.relationshipType === "related_to";

  const existingManaged = relationships.filter(
    isManagedRelationship
  );

  const selectedIds = new Set(selectedProjectIds);

  const retainedRelationships = existingManaged.filter(
    (relationship) =>
      selectedIds.has(relationship.target.recordId)
  );

  const retainedProjectIds = new Set(
    retainedRelationships.map(
      (relationship) => relationship.target.recordId
    )
  );

  const now = new Date().toISOString();

  const newRelationships: OpossumRelationship[] =
    selectedProjectIds
      .filter((projectId) => !retainedProjectIds.has(projectId))
      .map((projectId) => ({
        id: crypto.randomUUID(),
        source: {
          module: "knowledge",
          recordId: knowledgeRecordId,
        },
        target: {
          module: "projects",
          recordId: projectId,
        },
        relationshipType: "related_to",
        createdAt: now,
        updatedAt: now,
      }));

  const unrelatedRelationships = relationships.filter(
    (relationship) => !isManagedRelationship(relationship)
  );

  saveRelationships([
    ...unrelatedRelationships,
    ...retainedRelationships,
    ...newRelationships,
  ]);
}