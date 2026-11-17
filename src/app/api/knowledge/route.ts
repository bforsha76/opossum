import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withTransaction } from "@/lib/database";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import {
  getWorkspaceAccess,
  hasWorkspaceRole,
} from "@/lib/authorization/workspaceAccess";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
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

  if (new Set(value).size !== value.length) {
    return "Duplicate Project IDs are not allowed.";
  }

  return null;
}
async function validateProjectRelationships(
  client: import("pg").PoolClient,
  workspaceId: string,
  projectIds: string[]
): Promise<void> {
  if (projectIds.length === 0) {
    return;
  }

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
  `,
  [workspaceId, projectIds]
);

  if (result.rows.length !== projectIds.length) {
    throw new Error(
      "One or more selected Projects are invalid, inactive, or outside this workspace."
    );
  }
}
async function saveProjectRelationships(
  client: import("pg").PoolClient,
  workspaceId: string,
  knowledgeId: string,
  projectIds: string[]
): Promise<void> {
  // Validate every selected Project before modifying relationships.
  await validateProjectRelationships(
    client,
    workspaceId,
    projectIds
  );

  // Remove only Project relationships that are no longer selected.
  await client.query(
    `
    DELETE FROM opossum_relationships AS rel
    USING opossum_records AS target
    WHERE rel.workspace_id = $1
      AND rel.source_record_id = $2
      AND rel.relationship_type = 'related_to'
      AND target.workspace_id = rel.workspace_id
      AND target.id = rel.target_record_id
      AND target.module_key = 'projects'
      AND target.record_type = 'project'
      AND NOT (rel.target_record_id = ANY($3::uuid[]))
    `,
    [workspaceId, knowledgeId, projectIds]
  );

  // Create relationships for newly selected Projects.
  for (const projectId of projectIds) {
    await client.query(
      `
      INSERT INTO opossum_relationships (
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
      `,
      [workspaceId, knowledgeId, projectId]
    );
  }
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
    return "Knowledge title must contain 1â€“200 characters.";
  }

  if (
    typeof category !== "string" ||
    !category.trim() ||
    category.trim().length > 100
  ) {
    return "Knowledge category must contain 1â€“100 characters.";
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

// GET â€” Retrieve active Knowledge records.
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
        k.created_at,
        k.updated_at,
        r.lifecycle_status,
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
      INNER JOIN opossum_records r
        ON r.workspace_id = k.workspace_id
       AND r.id = k.record_id
      WHERE k.workspace_id = $1
        AND r.module_key = 'knowledge'
        AND r.record_type = 'knowledge'
        AND r.lifecycle_status = 'active'
      ORDER BY k.created_at DESC
      `,
      [workspaceId]
    );

    return NextResponse.json({
      workspaceId,
      count: result.rowCount,
      records: result.rows,
    });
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

// POST â€” Create a Knowledge record.
export async function POST(request: NextRequest) {
  try {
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
  if (projectIds !== undefined) {
    await validateProjectRelationships(
      client,
      workspaceId,
      projectIds as string[]
    );
  }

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
          projectIds as string[]
        );
      }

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

// PATCH â€” Update an active Knowledge record.
export async function PATCH(request: NextRequest) {
  try {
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
  if (projectIds !== undefined) {
    await validateProjectRelationships(
      client,
      workspaceId,
      projectIds as string[]
    );
  }

  const updateResult = await client.query(
      `
      UPDATE knowledge_records AS k
      SET
        title = $3,
        category = $4,
        description = $5,
        tags = $6,
        updated_at = NOW()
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
      return updateResult;
    }

    if (projectIds !== undefined) {
      await saveProjectRelationships(
        client,
        workspaceId,
        knowledgeId,
        projectIds as string[]
      );
    }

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
