export type OpossumModule =
  | "core"
  | "projects"
  | "knowledge"
  | "estimate"
  | "inventory"
  | "maker"
  | "market";

export type OpossumEntityReference = {
  module: OpossumModule;
  recordId: string;
};

export type OpossumRelationship = {
  id: string;

  source: OpossumEntityReference;
  target: OpossumEntityReference;

  relationshipType: string;

  createdAt: string;
  updatedAt: string;
};