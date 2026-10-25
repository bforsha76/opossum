export type OpossumModule =
  | "core"
  | "projects"
  | "knowledge"
  | "estimate"
  | "inventory"
  | "maker"
  | "market";

export const OPOSSUM_RELATIONSHIP_TYPES = [
  "related_to",
  "supports_project",
  "uses_material",
  "supplied_by",
  "uses_estimate",
  "produces",
  "references",
] as const;

export type OpossumRelationshipType =
  (typeof OPOSSUM_RELATIONSHIP_TYPES)[number];

export type OpossumEntityReference = {
  module: OpossumModule;
  recordId: string;
};

export type OpossumRelationship = {
  id: string;
  source: OpossumEntityReference;
  target: OpossumEntityReference;
  relationshipType: OpossumRelationshipType;
  createdAt: string;
  updatedAt: string;
};