/**
 * Browser-safe Engineering Component Register contracts.
 *
 * These types describe the accepted component HTTP API.
 * They do not perform authorization or replace server validation.
 * Read projections must not be submitted directly as write commands.
 */

export type ComponentKind =
  | "part"
  | "assembly"
  | "detail"
  | "other";

export type ComponentLifecycleFilter =
  | "active"
  | "archived"
  | "all";

export type ComponentCommandKind =
  | "register"
  | "revise"
  | "archive"
  | "restore";

export type ComponentDimensionUnit = "mm" | "in";

export type ComponentDecimalString = string;

export type ComponentAcceptedRevision = string;

export type ComponentScope = {
  workspaceId: string;
  projectId: string;
};

export type ComponentDrawingReference = {
  drawingEventId: string;
  referenceMode: "current" | "historical";
};

export type ComponentMaterialRole =
  | "body"
  | "core"
  | "face"
  | "edge"
  | "finish"
  | "hardware"
  | "other";

export type ComponentMaterialResolution =
  | "unresolved"
  | "catalog_only"
  | "inventory_only"
  | "linked";

export type ComponentMaterialReferenceMode =
  | "selected"
  | "historical";

export type ComponentMaterialReference = {
  slotNo: number;
  materialRole: ComponentMaterialRole;
  requirementText: string;
  resolutionKind: ComponentMaterialResolution;
  referenceMode: ComponentMaterialReferenceMode;
  catalogId?: string | null;
  catalogRevision?: number | null;
  inventoryItemId?: string | null;
  inventoryUnitId?: string | null;
  profileId?: string | null;
  profileVersion?: number | null;
};

export type ComponentSourceKind =
  | "award_part"
  | "award_material_line"
  | "award_material_revision"
  | "maker_key"
  | "unresolved";

export type ComponentSourceReference = {
  sourceNo: number;
  sourceKind: ComponentSourceKind;
  estimateId?: string | null;
  acceptedRevision?: ComponentAcceptedRevision | null;
  partId?: string | null;
  lineKey?: string | null;
  operationalSeq?: number | null;
  makerComponentKey?: string | null;
  reviewNote: string;
};

export type ComponentSpecification = {
  componentKind: ComponentKind;
  title: string;
  category?: string | null;
  description?: string | null;
  technicalNotes?: string | null;
  length?: ComponentDecimalString | null;
  width?: ComponentDecimalString | null;
  thicknessDepth?: ComponentDecimalString | null;
  dimensionUnit?: ComponentDimensionUnit | null;
  dimensionalTolerance?: ComponentDecimalString | null;
  parentComponentId?: string | null;
  drawings: ComponentDrawingReference[];
  materials: ComponentMaterialReference[];
  sources: ComponentSourceReference[];
};

export type ComponentCommandScope = ComponentScope & {
  componentId: string;
  requestId: string;
};

export type ComponentExpected = {
  expectedEventNo: number;
  expectedRevisionNo: number;
  reason: string;
};

export type ComponentCommand = ComponentCommandScope & (
  | {
      kind: "register";
      payload: ComponentExpected & {
        componentNumber: string;
        specification: ComponentSpecification;
      };
    }
  | {
      kind: "revise";
      payload: ComponentExpected & {
        specification: ComponentSpecification;
      };
    }
  | {
      kind: "archive" | "restore";
      payload: ComponentExpected;
    }
);

export type ComponentSummary = {
  componentId: string;
  componentNumber: string;
  title: string;
  componentKind: ComponentKind;
  parentComponentId: string | null;
  archived: boolean;
  eventNo: number;
  revisionNo: number;
};

/**
 * Server-derived material evidence.
 * Never include technicalSnapshot in a write command.
 */
export type ComponentMaterialReadReference =
  Required<ComponentMaterialReference> & {
    technicalSnapshot: unknown;
  };

/**
 * Server-derived source evidence.
 * Never include classification or savedMakerRowObserved
 * in a write command.
 */
export type ComponentSourceReadReference =
  Required<ComponentSourceReference> & {
    classification: unknown;
    savedMakerRowObserved: boolean | null;
  };

export type ComponentReadSpecification =
  Omit<
    Required<ComponentSpecification>,
    "materials" | "sources"
  > & {
    materials: ComponentMaterialReadReference[];
    sources: ComponentSourceReadReference[];
  };

export type ComponentSnapshot = {
  componentId: string;
  componentNumber: string;
  revisionNo: number;
  revisionId: string;
  specification: ComponentReadSpecification;
};

export type ComponentCurrent = ComponentSnapshot & {
  eventNo: number;
  archived: boolean;
};

export type ComponentEvent = {
  eventNo: number;
  eventId: string;
  revisionNo: number;
  kind: ComponentCommandKind;
  actor: string;
  reason: string;
  recordedAt: string;
};

export type ComponentListResponse = {
  mode: "list";
  canWrite: boolean;
  items: ComponentSummary[];
  nextAfterNumber: string | null;
};

export type ComponentDetailResponse = {
  mode: "detail";
  canWrite: boolean;
  component: ComponentCurrent;
  events: ComponentEvent[];
  nextBeforeEventNo: number | null;
};

export type ComponentRevisionResponse = {
  mode: "revision";
  snapshot: ComponentSnapshot;
};

export type ComponentReadResponse =
  | ComponentListResponse
  | ComponentDetailResponse
  | ComponentRevisionResponse;

export type ComponentWriteResponse = {
  eventId: string;
  componentId: string;
  eventNo: number;
  revisionNo: number;
  kind: ComponentCommandKind;
  replayed: boolean;
};

export type ComponentListQuery = ComponentScope & {
  state?: ComponentLifecycleFilter;
  afterNumber?: string;
};

export type ComponentDetailQuery = ComponentScope & {
  componentId: string;
  beforeEventNo?: number;
};

export type ComponentRevisionQuery = ComponentScope & {
  componentId: string;
  revisionNo: number;
};

export type ComponentApiErrorResponse = {
  error: string;
};

export const COMPONENT_API_PATH =
  "/api/engineering/components";

export const COMPONENT_LIMITS = {
  pageSize: 50,
  componentNumber: 64,
  title: 200,
  category: 80,
  description: 2000,
  technicalNotes: 4000,
  reason: 500,
  requirementText: 500,
  reviewNote: 500,
  drawings: 32,
  materials: 64,
  sources: 32,
  decimalPlaces: 6,
  maximumDimension: "1000000",
  maximumAcceptedRevision: "9223372036854775807",
  maximumCounter: 2147483647,
  maximumPayloadBytes: 65536,
  maximumRequestBytes: 131072,
} as const;
