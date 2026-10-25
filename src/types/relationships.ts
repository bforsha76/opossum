export type OpossumModule =
  | "core"
  | "projects"
  | "knowledge"
  | "estimate"
  | "inventory"
  | "maker"
  | "suppliers"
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
  export type OpossumRelationshipRule = {
  sourceModules: readonly OpossumModule[] | "any";
  targetModules: readonly OpossumModule[] | "any";
};

export const OPOSSUM_RELATIONSHIP_RULES: Record<
  OpossumRelationshipType,
  OpossumRelationshipRule
> = {
  related_to: {
    sourceModules: "any",
    targetModules: "any",
  },

  supports_project: {
    sourceModules: [
      "knowledge",
      "inventory",
      "maker",
      "suppliers",
      "estimate",
      "market",
    ],
    targetModules: ["projects"],
  },

  uses_material: {
    sourceModules: ["projects", "maker", "market"],
    targetModules: ["inventory"],
  },

  supplied_by: {
    sourceModules: ["inventory", "market"],
    targetModules: ["suppliers"],
  },

  uses_estimate: {
    sourceModules: ["projects"],
    targetModules: ["estimate"],
  },

  produces: {
    sourceModules: ["maker"],
    targetModules: ["inventory", "market"],
  },

  references: {
    sourceModules: "any",
    targetModules: "any",
  },
};
export function isRelationshipAllowed(
  source: OpossumEntityReference,
  target: OpossumEntityReference,
  relationshipType: OpossumRelationshipType
): boolean {
  const rule = OPOSSUM_RELATIONSHIP_RULES[relationshipType];

  const sourceAllowed =
    rule.sourceModules === "any" ||
    rule.sourceModules.includes(source.module);

  const targetAllowed =
    rule.targetModules === "any" ||
    rule.targetModules.includes(target.module);

  return sourceAllowed && targetAllowed;
}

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