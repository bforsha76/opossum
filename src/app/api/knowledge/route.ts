import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withTransaction } from "@/lib/database";

import {
  TransactionAccessError,
  requireTransactionAccess,
  assertTransactionSession,
} from "@/lib/authorization/transactionAccess";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import {
  getWorkspaceAccess,
  hasWorkspaceRole,
} from "@/lib/authorization/selectedWorkspaceAccess";
import {
  getConfiguredAppOrigin,
  hasConfiguredRequestOrigin,
} from "@/lib/localRequestOrigin";

/**
 * Canonical Knowledge edit snapshot.
 *
 * Both the record fields and Project relationship lifecycle
 * states participate in the concurrency token.
 *
 * SQL aliases k and r refer to the Knowledge record and
 * its corresponding CORE record.
 *
 * This is a concurrency mechanism, not an authorization token.
 */
const knowledgeEditTokenSql = `
  encode(
    sha256(
      convert_to(
        jsonb_build_object(
          'version', 1,
          'workspaceId', k.workspace_id,
          'recordId', k.record_id,
          'title', k.title,
          'category', k.category,
          'description', k.description,
          'tags', k.tags,
          'updatedAt', extract(epoch FROM k.updated_at),
          'lifecycleStatus', r.lifecycle_status,
          'lifecycleUpdatedAt', extract(epoch FROM r.updated_at),
          'projectRelationships',
          COALESCE(
            (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'relationshipId', rel.id,
                  'projectId', target.id,
                  'lifecycleStatus', target.lifecycle_status,
                  'lifecycleUpdatedAt',
                    extract(epoch FROM target.updated_at),
                  'relationshipUpdatedAt',
                    extract(epoch FROM rel.updated_at)
                )
                ORDER BY rel.target_record_id, rel.id
              )
              FROM public.opossum_relationships AS rel
              INNER JOIN public.opossum_records AS target
                ON target.workspace_id = rel.workspace_id
               AND target.id = rel.target_record_id
              WHERE rel.workspace_id = k.workspace_id
                AND rel.source_record_id = k.record_id
                AND rel.relationship_type = 'related_to'
                AND target.module_key = 'projects'
                AND target.record_type = 'project'
            ),
            '[]'::jsonb
          )
        )::text,
        'UTF8'
      )
    ),
    'hex'
  )
`;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
class ProjectRelationshipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectRelationshipError";
  }
}

class KnowledgeEditConflictError extends Error {

  constructor() {

    super(
      "This Knowledge record or its Project relationships have changed. Reload the record before saving."
    );

    this.name = "KnowledgeEditConflictError";

  }
}


// ============================================================
// LOCK KNOWLEDGE AND PROJECT SNAPSHOT
// ============================================================

async function assertKnowledgeEditToken(
  client: import("pg").PoolClient,
  workspaceId: string,
  knowledgeId: string,
  expectedEditToken: string,
  selectedProjectIds: string[]
): Promise<void> {

  // The caller must already hold the Knowledge CORE row lock.
  // Lock the module-owned row before reading its current state.

  const knowledge = await client.query(
    `
      SELECT k.record_id

      FROM public.knowledge_records AS k

      WHERE k.workspace_id = $1
        AND k.record_id = $2

      FOR UPDATE OF k
    `,
    [workspaceId, knowledgeId]
  );

  if (knowledge.rowCount !== 1) {
    throw new KnowledgeEditConflictError();
  }

  // Lock every existing and newly selected Project.
  // Include archived targets so restoration cannot change the
  // snapshot between verification and synchronization.

  await client.query(
    `
      SELECT target.id

      FROM public.opossum_records AS target

      WHERE target.workspace_id = $1
        AND target.module_key = 'projects'
        AND target.record_type = 'project'
        AND (
          target.id = ANY($3::uuid[])

          OR EXISTS (
            SELECT 1

            FROM public.opossum_relationships AS rel

            WHERE rel.workspace_id = target.workspace_id
              AND rel.source_record_id = $2
              AND rel.target_record_id = target.id
              AND rel.relationship_type = 'related_to'
          )
        )

      ORDER BY target.id

      FOR SHARE OF target
    `,
    [
      workspaceId,
      knowledgeId,
      selectedProjectIds,
    ]
  );

  // Calculate the snapshot after obtaining all required locks.

  const result = await client.query<{
    editToken: string;
  }>(
    `
      SELECT
        ${knowledgeEditTokenSql} AS "editToken"

      FROM public.knowledge_records AS k

      INNER JOIN public.opossum_records AS r
        ON r.workspace_id = k.workspace_id
       AND r.id = k.record_id

      WHERE k.workspace_id = $1
        AND k.record_id = $2
        AND r.module_key = 'knowledge'
        AND r.record_type = 'knowledge'
        AND r.lifecycle_status = 'active'
    `,
    [workspaceId, knowledgeId]
  );

  if (
    result.rowCount !== 1 ||
    result.rows[0].editToken !== expectedEditToken
  ) {
    throw new KnowledgeEditConflictError();
  }
}

function validateProjectIds(value: unknown): string | null {
  // Omitting projectIds preserves existing relationships.
  if (value === undefined) {
    return null;
  }

  if (!Array.isArray(value)) {
    return "Project IDs must be provided as an array.";
  }

  if (value.length > 100) {
    return "A Knowledge record cannot link to more than 100 Projects.";
  }

  if (!value.every(validUuid)) {
    return "Every Project ID must be a valid UUID.";
  }

  if (new Set(value.map((id) => id.toLowerCase())).size !== value.length) {
    return "Duplicate Project IDs are not allowed.";
  }

  return null;
}
async function validateProjectRelationships(
  client: import("pg").PoolClient,
  workspaceId: string,
  projectIds: string[]
): Promise<void> {

  if (projectIds.length === 0) return;

  const result = await client.query(
    `
      SELECT r.id

      FROM opossum_records AS r

      INNER JOIN projects AS p
        ON p.workspace_id = r.workspace_id
       AND p.record_id = r.id

      WHERE r.workspace_id = $1
        AND r.id = ANY($2::uuid[])
        AND r.module_key = 'projects'
        AND r.record_type = 'project'
        AND r.lifecycle_status = 'active'

      ORDER BY r.id

      FOR SHARE OF r
    `,
    [workspaceId, projectIds]
  );

  if (result.rows.length !== projectIds.length) {

    throw new ProjectRelationshipError(
      "One or more selected Projects are unavailable. Refresh the Project list and try again."
    );

  }
}

type RelationshipSnapshot = {
  id: string;
  workspace_id: string;
  source_record_id: string;
  target_record_id: string;
  relationship_type: string;
  created_at: string;
  updated_at: string;
};


// ============================================================
// TRANSACTIONAL RELATIONSHIP AUDIT
// ============================================================

async function writeRelationshipAudit(
  client: import("pg").PoolClient,
  workspaceId: string,
  actorUserId: string,
  knowledgeId: string,
  action:
    | "knowledge.relationship.created"
    | "knowledge.relationship.removed",
  previousData: RelationshipSnapshot | null,
  newData: RelationshipSnapshot | null
): Promise<void> {

  const result = await client.query(
    `
      INSERT INTO public.opossum_audit_log (
        workspace_id,
        actor_user_id,
        record_id,
        module_key,
        action,
        previous_data,
        new_data
      )

      VALUES (
        $1,
        $2,
        $3,
        'knowledge',
        $4,
        $5::jsonb,
        $6::jsonb
      )
    `,
    [
      workspaceId,
      actorUserId,
      knowledgeId,
      action,
      previousData === null
        ? null
        : JSON.stringify(previousData),
      newData === null
        ? null
        : JSON.stringify(newData),
    ]
  );

  if (result.rowCount !== 1) {
    throw new Error(
      "Expected exactly one relationship audit entry."
    );
  }
}


// ============================================================
// TRANSACTIONAL RELATIONSHIP SYNCHRONIZATION
// ============================================================

async function saveProjectRelationships(
  client: import("pg").PoolClient,
  workspaceId: string,
  knowledgeId: string,
  projectIds: string[],
  actorUserId: string
): Promise<void> {

  const normalizedIds = projectIds
    .map((id) => id.toLowerCase())
    .sort();

  // Lock selected and existing Project targets.
  // These locks serialize relationship changes against
  // archive, restore and permanent deletion operations.

  await client.query(
    `
      SELECT target.id

      FROM public.opossum_records AS target

      WHERE target.workspace_id = $1
        AND target.module_key = 'projects'
        AND target.record_type = 'project'
        AND (
          target.id = ANY($3::uuid[])

          OR EXISTS (
            SELECT 1
            FROM public.opossum_relationships AS rel
            WHERE rel.workspace_id = target.workspace_id
              AND rel.source_record_id = $2
              AND rel.target_record_id = target.id
              AND rel.relationship_type = 'related_to'
          )
        )

      ORDER BY target.id

      FOR SHARE OF target
    `,
    [workspaceId, knowledgeId, normalizedIds]
  );

  await validateProjectRelationships(
    client,
    workspaceId,
    normalizedIds
  );

  // Remove only deselected active Project relationships.
  // Preserve archived relationships and unrelated modules.
  //
  // RETURNING captures the exact rows actually removed.

  const removed = await client.query<RelationshipSnapshot>(
    `
      DELETE FROM public.opossum_relationships AS rel

      USING public.opossum_records AS target

      WHERE rel.workspace_id = $1
        AND rel.source_record_id = $2
        AND rel.relationship_type = 'related_to'

        AND target.workspace_id = rel.workspace_id
        AND target.id = rel.target_record_id
        AND target.module_key = 'projects'
        AND target.record_type = 'project'
        AND target.lifecycle_status = 'active'

        AND NOT (
          rel.target_record_id = ANY($3::uuid[])
        )

      RETURNING
        rel.id,
        rel.workspace_id,
        rel.source_record_id,
        rel.target_record_id,
        rel.relationship_type,
        rel.created_at::text AS created_at,
        rel.updated_at::text AS updated_at
    `,
    [workspaceId, knowledgeId, normalizedIds]
  );

  // Every actual removal receives its own audit event.

  for (const relationship of removed.rows) {

    await writeRelationshipAudit(
      client,
      workspaceId,
      actorUserId,
      knowledgeId,
      "knowledge.relationship.removed",
      relationship,
      null
    );

  }

  // Insert selected relationships.
  // Existing relationships produce no duplicate audit events.

  for (const projectId of normalizedIds) {

    const inserted = await client.query<RelationshipSnapshot>(
      `
        INSERT INTO public.opossum_relationships (
          workspace_id,
          source_record_id,
          target_record_id,
          relationship_type
        )

        VALUES ($1, $2, $3, 'related_to')

        ON CONFLICT (
          workspace_id,
          source_record_id,
          target_record_id,
          relationship_type
        )

        DO NOTHING

        RETURNING
          id,
          workspace_id,
          source_record_id,
          target_record_id,
          relationship_type,
          created_at::text AS created_at,
          updated_at::text AS updated_at
      `,
      [workspaceId, knowledgeId, projectId]
    );

    if (inserted.rowCount === 1) {

      await writeRelationshipAudit(
        client,
        workspaceId,
        actorUserId,
        knowledgeId,
        "knowledge.relationship.created",
        null,
        inserted.rows[0]
      );

    } else if (inserted.rowCount !== 0) {

      throw new Error(
        "Unexpected relationship insertion result."
      );

    }

  }
}
function validateMutationOrigin(
  request: NextRequest
): NextResponse | null {

  const configuredOrigin = getConfiguredAppOrigin();
  if (!configuredOrigin) {
    console.error(
      "Knowledge API: APP_URL is not configured correctly."
    );

    return NextResponse.json(
      { error: "Knowledge service is not configured." },
      { status: 500 }
    );

  }

  if (!hasConfiguredRequestOrigin(request.headers.get("origin"))) {

    return NextResponse.json(
      { error: "Request origin is not permitted." },
      { status: 403 }
    );

  }

  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();

  if (contentType !== "application/json") {

    return NextResponse.json(
      { error: "Content-Type must be application/json." },
      { status: 415 }
    );

  }

  return null;
}

async function authenticate() {
  const token = await getSessionCookie();

  if (!token) return null;

  return validateSession(token);
}

function validateKnowledgeFields(input: Record<string, unknown>) {
  const { title, category, description, tags } = input;

  if (
    typeof title !== "string" ||
    !title.trim() ||
    title.trim().length > 200
  ) {
    return "Knowledge title must contain 1–200 characters.";
  }

  if (
    typeof category !== "string" ||
    !category.trim() ||
    category.trim().length > 100
  ) {
    return "Knowledge category must contain 1–100 characters.";
  }

  if (
    description !== undefined &&
    description !== null &&
    typeof description !== "string"
  ) {
    return "Invalid Knowledge description.";
  }

  if (
    tags !== undefined &&
    (!Array.isArray(tags) ||
      tags.some(
        (tag) =>
          typeof tag !== "string" ||
          !tag.trim() ||
          tag.length > 100
      ))
  ) {
    return "Tags must be an array of nonempty strings.";
  }

  return null;
}

async function parseBody(request: NextRequest) {
  try {
    const body: unknown = await request.json();

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return null;
    }

    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

// GET — Retrieve active Knowledge records.
export async function GET(request: NextRequest) {
  try {
    const session = await authenticate();

    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const workspaceId =
      request.nextUrl.searchParams.get("workspaceId");

    if (!validUuid(workspaceId)) {
      return NextResponse.json(
        { error: "A valid workspace ID is required." },
        { status: 400 }
      );
    }

    const access = await getWorkspaceAccess(
      session.user.id,
      workspaceId
    );

    if (!access) {
      return NextResponse.json(
        { error: "Workspace access denied." },
        { status: 403 }
      );
    }

    const result = await db.query(
      `
      SELECT
        k.record_id AS id,
        k.title,
        k.category,
        k.description,
        k.tags,
        k.source_production_project_id AS "sourceProductionProjectId",
        CASE WHEN $2::boolean THEN c.snapshot#>>'{actual,notes}' END AS "closeoutNotes",
        k.created_at,
        k.updated_at,
        r.lifecycle_status,
        ${knowledgeEditTokenSql} AS "editToken",
        COALESCE(
          (
            SELECT json_agg(rel.target_record_id)
            FROM opossum_relationships rel
            INNER JOIN opossum_records target
              ON target.workspace_id = rel.workspace_id
             AND target.id = rel.target_record_id
            WHERE rel.workspace_id = k.workspace_id
              AND rel.source_record_id = k.record_id
              AND rel.relationship_type = 'related_to'
              AND target.module_key = 'projects'
              AND target.record_type = 'project'
              AND target.lifecycle_status = 'active'
          ),
          '[]'::json
        ) AS "projectIds"
      FROM knowledge_records k
      LEFT JOIN public.knowledge_production_closeouts c
        ON c.workspace_id=k.workspace_id AND c.project_id=k.source_production_project_id
      INNER JOIN opossum_records r
        ON r.workspace_id = k.workspace_id
       AND r.id = k.record_id
      WHERE k.workspace_id = $1
        AND r.module_key = 'knowledge'
        AND r.record_type = 'knowledge'
        AND r.lifecycle_status = 'active'
      ORDER BY k.created_at DESC
      `,
      [workspaceId, ["owner","admin"].includes(access.role)]
    );

    return NextResponse.json({
      workspaceId,
      count: result.rowCount,
      records: result.rows,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error(
      "Knowledge GET error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to retrieve Knowledge records." },
      { status: 500 }
    );
  }
}

// POST — Create a Knowledge record.
export async function POST(request: NextRequest) {
  try {

    const originError = validateMutationOrigin(request);

    if (originError) return originError;
    const session = await authenticate();

    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const input = await parseBody(request);

    if (!input) {
      return NextResponse.json(
        { error: "Invalid JSON request." },
        { status: 400 }
      );
    }

   const {
  workspaceId,
  title,
  category,
  description,
  tags,
  projectIds,
} = input;

    if (!validUuid(workspaceId)) {
      return NextResponse.json(
        { error: "A valid workspace ID is required." },
        { status: 400 }
      );
    }

    const validationError = validateKnowledgeFields(input);

    if (validationError) {
      return NextResponse.json(
        { error: validationError },
        { status: 400 }
      );
    }
const projectValidationError = validateProjectIds(projectIds);

if (projectValidationError) {
  return NextResponse.json(
    { error: projectValidationError },
    { status: 400 }
  );
}
    const access = await getWorkspaceAccess(
      session.user.id,
      workspaceId
    );

    if (!access) {
      return NextResponse.json(
        { error: "Workspace access denied." },
        { status: 403 }
      );
    }

    const canCreate = await hasWorkspaceRole(
      session.user.id,
      workspaceId,
      ["owner", "admin"]
    );

    if (!canCreate) {
      return NextResponse.json(
        { error: "Insufficient permissions." },
        { status: 403 }
      );
    }

const knowledge = await withTransaction(async (client) => {

  await requireTransactionAccess(client, {
    workspaceId,
    userId: session.userId,
    sessionId: session.id,
    allowedRoles: ["owner", "admin"],
  });


  const centralRecord = await client.query<{ id: string }>(        `
        INSERT INTO opossum_records (
          workspace_id,
          module_key,
          record_type,
          created_by
        )
        VALUES ($1, 'knowledge', 'knowledge', $2)
        RETURNING id
        `,
        [workspaceId, session.user.id]
      );

      const recordId = centralRecord.rows[0].id;

      const result = await client.query(
        `
        INSERT INTO knowledge_records (
          record_id,
          workspace_id,
          title,
          category,
          description,
          tags
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING
          record_id AS id,
          title,
          category,
          description,
          tags,
          created_at,
          updated_at
        `,
        [
          recordId,
          workspaceId,
          (title as string).trim(),
          (category as string).trim(),
          typeof description === "string"
            ? description.trim()
            : "",
          Array.isArray(tags)
            ? tags.map((tag: string) => tag.trim())
            : [],
        ]
      );

      if (projectIds !== undefined) {
        await saveProjectRelationships(
          client,
          workspaceId,
          recordId,
          projectIds as string[],
          session.userId
        );
      }

      await assertTransactionSession(
        client,
        session.id,
        session.userId
      );

      return result.rows[0];
    });
    return NextResponse.json(
      {
        message: "Knowledge record created successfully.",
        knowledge,
      },
      { status: 201 }
    );
  } catch (error) {

    if (error instanceof TransactionAccessError) {

      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );

    }

    if (error instanceof ProjectRelationshipError) {

      return NextResponse.json(
        { error: error.message },
        { status: 409 }
      );

    }

    const code =
      error &&
      typeof error === "object" &&
      "code" in error
        ? error.code
        : undefined;

    if (
      code === "40P01" ||
      code === "40001" ||
      code === "55P03"
    ) {

      return NextResponse.json(
        {
          error: "A concurrent operation changed the records. Refresh before retrying.",
        },
        { status: 409 }
      );

    }

    console.error(
      "Knowledge POST error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to create Knowledge record." },
      { status: 500 }
    );
  }
}

// PATCH — Update an active Knowledge record.
export async function PATCH(request: NextRequest) {
  try {

    const originError = validateMutationOrigin(request);

    if (originError) return originError;
    const session = await authenticate();

    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const input = await parseBody(request);

    if (!input) {
      return NextResponse.json(
        { error: "Invalid JSON request." },
        { status: 400 }
      );
    }

   const {
  workspaceId,
  knowledgeId,
  title,
  category,
  description,
  tags,
  projectIds,
} = input;

    if (!validUuid(workspaceId) || !validUuid(knowledgeId)) {
      return NextResponse.json(
        { error: "Valid workspace and Knowledge IDs are required." },
        { status: 400 }
      );
    }

    const expectedEditToken = input.expectedEditToken;

    if (
      typeof expectedEditToken !== "string" ||
      !/^[0-9a-f]{64}$/.test(expectedEditToken)
    ) {

      return NextResponse.json(
        { error: "A valid Knowledge edit token is required." },
        { status: 400 }
      );

    }

    const validationError = validateKnowledgeFields(input);

    if (validationError) {
      return NextResponse.json(
        { error: validationError },
        { status: 400 }
      );
    }
const projectValidationError = validateProjectIds(projectIds);

if (projectValidationError) {
  return NextResponse.json(
    { error: projectValidationError },
    { status: 400 }
  );
}
    const access = await getWorkspaceAccess(
      session.user.id,
      workspaceId
    );

    if (!access) {
      return NextResponse.json(
        { error: "Workspace access denied." },
        { status: 403 }
      );
    }

    const canEdit = await hasWorkspaceRole(
      session.user.id,
      workspaceId,
      ["owner", "admin"]
    );

    if (!canEdit) {
      return NextResponse.json(
        { error: "Insufficient permissions." },
        { status: 403 }
      );
    }

const result = await withTransaction(async (client) => {

  await requireTransactionAccess(client, {
    workspaceId,
    userId: session.userId,
    sessionId: session.id,
    allowedRoles: ["owner", "admin"],
  });

  // Serialize Knowledge editing against CORE lifecycle
  // operations before modifying the module-owned record.

  const lockedRecord = await client.query(
    `
      SELECT id

      FROM public.opossum_records

      WHERE workspace_id = $1
        AND id = $2
        AND module_key = 'knowledge'
        AND record_type = 'knowledge'
        AND lifecycle_status = 'active'

      FOR UPDATE
    `,
    [workspaceId, knowledgeId]
  );

  if (lockedRecord.rowCount !== 1) {

    throw new ProjectRelationshipError(
      "Knowledge record is no longer available for editing."
    );

  }


  // Every Knowledge update requires a current edit snapshot.

    await assertKnowledgeEditToken(
      client,
      workspaceId,
      knowledgeId,
      expectedEditToken,
      Array.isArray(projectIds)
        ? projectIds as string[]
        : []
    );

    const updateResult = await client.query(
      `
      UPDATE knowledge_records AS k
      SET
        title = $3,
        category = $4,
        description = $5,
        tags = $6,
        updated_at = clock_timestamp()
      FROM opossum_records AS r
      WHERE k.workspace_id = $1
        AND k.record_id = $2
        AND r.workspace_id = k.workspace_id
        AND r.id = k.record_id
        AND r.module_key = 'knowledge'
        AND r.record_type = 'knowledge'
        AND r.lifecycle_status = 'active'
      RETURNING
        k.record_id AS id,
        k.title,
        k.category,
        k.description,
        k.tags,
        k.created_at,
        k.updated_at,
        r.lifecycle_status
      `,
      [
        workspaceId,
        knowledgeId,
        (title as string).trim(),
        (category as string).trim(),
        typeof description === "string"
          ? description.trim()
          : "",
        Array.isArray(tags)
          ? tags.map((tag: string) => tag.trim())
          : [],
      ]
    );

    if (updateResult.rowCount === 0) {

      await assertTransactionSession(
        client,
        session.id,
        session.userId
      );

      return updateResult;

    }

    if (projectIds !== undefined) {
      await saveProjectRelationships(
        client,
        workspaceId,
        knowledgeId,
        projectIds as string[],
        session.userId
      );
    }

    await assertTransactionSession(
      client,
      session.id,
      session.userId
    );

    return updateResult;
  });

    if (result.rowCount === 0) {
      return NextResponse.json(
        { error: "Active Knowledge record not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      message: "Knowledge record updated successfully.",
      knowledge: result.rows[0],
    });
  } catch (error) {

    if (error instanceof KnowledgeEditConflictError) {

      return NextResponse.json(
        {
          error: error.message,
          code: "knowledge_edit_conflict",
        },
        { status: 409 }
      );

    }

    if (error instanceof TransactionAccessError) {

      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );

    }

    if (error instanceof ProjectRelationshipError) {

      return NextResponse.json(
        { error: error.message },
        { status: 409 }
      );

    }

    const code =
      error &&
      typeof error === "object" &&
      "code" in error
        ? error.code
        : undefined;

    if (
      code === "40P01" ||
      code === "40001" ||
      code === "55P03"
    ) {

      return NextResponse.json(
        {
          error: "A concurrent operation changed the records. Refresh before retrying.",
        },
        { status: 409 }
      );

    }

    console.error(
      "Knowledge PATCH error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { error: "Unable to update Knowledge record." },
      { status: 500 }
    );
  }
}
