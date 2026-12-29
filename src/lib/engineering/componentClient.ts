/**
 * Browser-safe Engineering Component Register HTTP client.
 *
 * Server authorization and migration 080 remain authoritative.
 * No automatic command retries or database dependencies.
 */

import {
  COMPONENT_API_PATH,
  COMPONENT_LIMITS,
  type ComponentCommand,
  type ComponentDetailQuery,
  type ComponentDetailResponse,
  type ComponentListQuery,
  type ComponentListResponse,
  type ComponentRevisionQuery,
  type ComponentRevisionResponse,
  type ComponentScope,
  type ComponentWriteResponse,
} from "./componentClientTypes";

type Obj = Record<string, unknown>;

export class ComponentClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly outcomeUncertain = false,
  ) {
    super(message);
    this.name = "ComponentClientError";
  }
}

export type PreparedComponentCommand = Readonly<{
  body: string;
  componentId: string;
  requestId: string;
  kind: ComponentCommand["kind"];
  expectedEventNo: number;
  expectedRevisionNo: number;
}>;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COMPONENT_NUMBER =
  /^[A-Z0-9][A-Z0-9._/-]{0,63}$/;

const KINDS = ["part", "assembly", "detail", "other"];

const COMMANDS = ["register", "revise", "archive", "restore"];

const HTTP_ERRORS: Record<number, string> = {
  400: "Invalid component request or technical metadata.",
  401: "Authentication required.",
  403: "Component access is not authorized.",
  404: "Project or component unavailable.",
  409: "Component or project changed. Refresh before retrying.",
  413: "Component request exceeds the allowed size.",
  415: "Unsupported component request format.",
  503: "Component register is unavailable on this database.",
};

function object(value: unknown): value is Obj {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function text(value: unknown): value is string {
  return typeof value === "string";
}

function positive(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= COMPONENT_LIMITS.maximumCounter;
}

function counter(value: unknown): value is number {
  return value === 0 || positive(value);
}

function nullable(
  value: unknown,
  check: (value: unknown) => boolean,
): boolean {
  return value === null || check(value);
}

function choice(
  value: unknown,
  choices: readonly string[],
): boolean {
  return typeof value === "string" && choices.includes(value);
}

function componentNumber(value: unknown): value is string {
  return typeof value === "string" &&
    COMPONENT_NUMBER.test(value);
}

function counters(
  eventNo: unknown,
  revisionNo: unknown,
): boolean {
  return positive(eventNo) &&
    positive(revisionNo) &&
    revisionNo <= eventNo;
}

function invalidResponse(write = false): never {
  throw new ComponentClientError(
    "Unexpected component API response.",
    502,
    write,
  );
}

function invalidRequest(message: string): never {
  throw new ComponentClientError(message, 400);
}

function requireUuid(value: unknown): asserts value is string {
  if (!uuid(value)) {
    invalidRequest("Invalid component identifier.");
  }
}

function decimal(value: unknown): boolean {
  return typeof value === "string" &&
    /^(0|[1-9][0-9]{0,6})(\.[0-9]{1,6})?$/.test(value) &&
    Number(value) <= 1000000;
}

function acceptedRevision(value: unknown): boolean {
  return typeof value === "string" &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    (
      value.length < 19 ||
      value <= COMPONENT_LIMITS.maximumAcceptedRevision
    );
}

function summary(value: unknown): boolean {
  return object(value) &&
    uuid(value.componentId) &&
    componentNumber(value.componentNumber) &&
    text(value.title) &&
    choice(value.componentKind, KINDS) &&
    nullable(value.parentComponentId, uuid) &&
    typeof value.archived === "boolean" &&
    counters(value.eventNo, value.revisionNo);
}

function drawing(value: unknown): boolean {
  return object(value) &&
    uuid(value.drawingEventId) &&
    choice(value.referenceMode, ["current", "historical"]);
}

function material(value: unknown): boolean {
  return object(value) &&
    positive(value.slotNo) &&
    value.slotNo <= COMPONENT_LIMITS.materials &&
    choice(value.materialRole, [
      "body", "core", "face", "edge",
      "finish", "hardware", "other",
    ]) &&
    text(value.requirementText) &&
    choice(value.resolutionKind, [
      "unresolved", "catalog_only", "inventory_only", "linked",
    ]) &&
    choice(value.referenceMode, ["selected", "historical"]) &&
    nullable(value.catalogId, uuid) &&
    nullable(value.catalogRevision, positive) &&
    nullable(value.inventoryItemId, uuid) &&
    nullable(value.inventoryUnitId, uuid) &&
    nullable(value.profileId, uuid) &&
    nullable(value.profileVersion, positive) &&
    Object.prototype.hasOwnProperty.call(
      value,
      "technicalSnapshot",
    );
}

function source(value: unknown): boolean {
  return object(value) &&
    positive(value.sourceNo) &&
    value.sourceNo <= COMPONENT_LIMITS.sources &&
    choice(value.sourceKind, [
      "award_part",
      "award_material_line",
      "award_material_revision",
      "maker_key",
      "unresolved",
    ]) &&
    nullable(value.estimateId, uuid) &&
    nullable(value.acceptedRevision, acceptedRevision) &&
    nullable(value.partId, text) &&
    nullable(value.lineKey, text) &&
    nullable(value.operationalSeq, positive) &&
    nullable(value.makerComponentKey, text) &&
    text(value.reviewNote) &&
    Object.prototype.hasOwnProperty.call(
      value,
      "classification",
    ) &&
    (
      value.savedMakerRowObserved === null ||
      typeof value.savedMakerRowObserved === "boolean"
    );
}

function specification(value: unknown): boolean {
  return object(value) &&
    choice(value.componentKind, KINDS) &&
    text(value.title) &&
    nullable(value.category, text) &&
    nullable(value.description, text) &&
    nullable(value.technicalNotes, text) &&
    nullable(value.length, decimal) &&
    nullable(value.width, decimal) &&
    nullable(value.thicknessDepth, decimal) &&
    nullable(value.dimensionalTolerance, decimal) &&
    (
      value.dimensionUnit === null ||
      choice(value.dimensionUnit, ["mm", "in"])
    ) &&
    nullable(value.parentComponentId, uuid) &&
    Array.isArray(value.drawings) &&
    value.drawings.length <= COMPONENT_LIMITS.drawings &&
    value.drawings.every(drawing) &&
    Array.isArray(value.materials) &&
    value.materials.length <= COMPONENT_LIMITS.materials &&
    value.materials.every(material) &&
    Array.isArray(value.sources) &&
    value.sources.length <= COMPONENT_LIMITS.sources &&
    value.sources.every(source);
}

function snapshot(value: unknown): boolean {
  return object(value) &&
    uuid(value.componentId) &&
    componentNumber(value.componentNumber) &&
    positive(value.revisionNo) &&
    uuid(value.revisionId) &&
    specification(value.specification);
}

function event(value: unknown): boolean {
  return object(value) &&
    uuid(value.eventId) &&
    counters(value.eventNo, value.revisionNo) &&
    choice(value.kind, COMMANDS) &&
    uuid(value.actor) &&
    text(value.reason) &&
    text(value.recordedAt) &&
    Number.isFinite(Date.parse(value.recordedAt));
}

function scopeParams(scope: ComponentScope): URLSearchParams {
  requireUuid(scope.workspaceId);
  requireUuid(scope.projectId);

  return new URLSearchParams({
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
  });
}

async function request(
  url: string,
  init: RequestInit,
  write = false,
): Promise<{ body: unknown; status: number }> {
  let response: Response;

  try {
    response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
    });
  } catch (error) {
    if (!write && init.signal?.aborted) {
      throw error;
    }

    throw new ComponentClientError(
      write
        ? "Component submission outcome is uncertain."
        : "Unable to connect to the component register.",
      0,
      write,
    );
  }

  if (!response.ok) {
    throw new ComponentClientError(
      HTTP_ERRORS[response.status] ??
        "Unable to access engineering components.",
      response.status,
      write && response.status >= 500,
    );
  }

  try {
    const body: unknown = await response.json();
    return { body, status: response.status };
  } catch {
    return invalidResponse(write);
  }
}

export async function listComponents(
  query: ComponentListQuery,
  signal?: AbortSignal,
): Promise<ComponentListResponse> {
  const params = scopeParams(query);

  if (query.state !== undefined) {
    if (!choice(query.state, ["active", "archived", "all"])) {
      invalidRequest("Invalid component lifecycle filter.");
    }

    params.set("state", query.state);
  }

  if (query.afterNumber !== undefined) {
    if (!componentNumber(query.afterNumber)) {
      invalidRequest("Invalid component cursor.");
    }

    params.set("afterNumber", query.afterNumber);
  }

  const { body, status } = await request(
    `${COMPONENT_API_PATH}?${params}`,
    { method: "GET", signal },
  );

  if (
    status !== 200 ||
    !object(body) ||
    body.mode !== "list" ||
    typeof body.canWrite !== "boolean" ||
    !Array.isArray(body.items) ||
    body.items.length > COMPONENT_LIMITS.pageSize ||
    !body.items.every(summary) ||
    !nullable(body.nextAfterNumber, componentNumber)
  ) {
    return invalidResponse();
  }

  return body as ComponentListResponse;
}

export async function getComponent(
  query: ComponentDetailQuery,
  signal?: AbortSignal,
): Promise<ComponentDetailResponse> {
  const params = scopeParams(query);

  requireUuid(query.componentId);
  params.set("componentId", query.componentId);

  if (query.beforeEventNo !== undefined) {
    if (!positive(query.beforeEventNo)) {
      invalidRequest("Invalid component history cursor.");
    }

    params.set("beforeEventNo", String(query.beforeEventNo));
  }

  const { body, status } = await request(
    `${COMPONENT_API_PATH}?${params}`,
    { method: "GET", signal },
  );

  if (
    status !== 200 ||
    !object(body) ||
    body.mode !== "detail" ||
    typeof body.canWrite !== "boolean" ||
    !object(body.component) ||
    !snapshot(body.component) ||
    body.component.componentId !== query.componentId.toLowerCase() ||
    typeof body.component.archived !== "boolean" ||
    !counters(
      body.component.eventNo,
      body.component.revisionNo,
    ) ||
    !Array.isArray(body.events) ||
    body.events.length > COMPONENT_LIMITS.pageSize ||
    !body.events.every(event) ||
    !nullable(body.nextBeforeEventNo, positive)
  ) {
    return invalidResponse();
  }

  return body as ComponentDetailResponse;
}

export async function getComponentRevision(
  query: ComponentRevisionQuery,
  signal?: AbortSignal,
): Promise<ComponentRevisionResponse> {
  const params = scopeParams(query);

  requireUuid(query.componentId);

  if (!positive(query.revisionNo)) {
    invalidRequest("Invalid component revision number.");
  }

  params.set("componentId", query.componentId);
  params.set("revisionNo", String(query.revisionNo));

  const { body, status } = await request(
    `${COMPONENT_API_PATH}?${params}`,
    { method: "GET", signal },
  );

  if (
    status !== 200 ||
    !object(body) ||
    body.mode !== "revision" ||
    !object(body.snapshot) ||
    !snapshot(body.snapshot) ||
    body.snapshot.componentId !== query.componentId.toLowerCase() ||
    body.snapshot.revisionNo !== query.revisionNo
  ) {
    return invalidResponse();
  }

  return body as ComponentRevisionResponse;
}

/**
 * Serialize once. Retain this immutable object when an outcome
 * is uncertain. Do not generate a new request ID for replay.
 */
export function prepareComponentCommand(
  command: ComponentCommand,
): PreparedComponentCommand {
  requireUuid(command.workspaceId);
  requireUuid(command.projectId);
  requireUuid(command.componentId);
  requireUuid(command.requestId);

  if (
    !choice(command.kind, COMMANDS) ||
    !counter(command.payload.expectedEventNo) ||
    !counter(command.payload.expectedRevisionNo) ||
    command.payload.expectedRevisionNo >
      command.payload.expectedEventNo
  ) {
    invalidRequest("Invalid component command counters.");
  }

  if (
    command.kind === "register" &&
    (
      command.payload.expectedEventNo !== 0 ||
      command.payload.expectedRevisionNo !== 0
    )
  ) {
    invalidRequest("Registration requires initial counters.");
  }

  if (
    command.kind !== "register" &&
    (
      command.payload.expectedEventNo === 0 ||
      command.payload.expectedRevisionNo === 0
    )
  ) {
    invalidRequest("Existing component counters are required.");
  }

  let body: string;

  try {
    body = JSON.stringify(command);

    if (
      new TextEncoder().encode(
        JSON.stringify(command.payload),
      ).byteLength > COMPONENT_LIMITS.maximumPayloadBytes ||
      new TextEncoder().encode(body).byteLength >
        COMPONENT_LIMITS.maximumRequestBytes
    ) {
      throw new ComponentClientError(
        "Component request exceeds the allowed size.",
        413,
      );
    }
  } catch (error) {
    if (error instanceof ComponentClientError) {
      throw error;
    }

    return invalidRequest("Unable to serialize component command.");
  }

  return Object.freeze({
    body,
    componentId: command.componentId.toLowerCase(),
    requestId: command.requestId.toLowerCase(),
    kind: command.kind,
    expectedEventNo: command.payload.expectedEventNo,
    expectedRevisionNo: command.payload.expectedRevisionNo,
  });
}

/**
 * Submit exactly one prepared command.
 * No automatic retries. Replay must be explicitly initiated.
 */
export async function submitComponentCommand(
  command: PreparedComponentCommand,
  signal?: AbortSignal,
): Promise<ComponentWriteResponse> {
  const { body, status } = await request(
    COMPONENT_API_PATH,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
      },
      body: command.body,
      signal,
    },
    true,
  );

  const revisionIncrement =
    command.kind === "register" || command.kind === "revise"
      ? 1
      : 0;

  if (
    !object(body) ||
    !uuid(body.eventId) ||
    body.componentId !== command.componentId ||
    body.kind !== command.kind ||
    !counters(body.eventNo, body.revisionNo) ||
    body.eventNo !== command.expectedEventNo + 1 ||
    body.revisionNo !==
      command.expectedRevisionNo + revisionIncrement ||
    typeof body.replayed !== "boolean" ||
    status !== (body.replayed ? 200 : 201)
  ) {
    return invalidResponse(true);
  }

  return body as ComponentWriteResponse;
}
