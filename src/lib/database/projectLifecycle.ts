import "server-only";
import { withTransaction } from "../database";

// OPOSSUM CORE - Project-specific permanent deletion service.
// The authenticated actor must come from the server-side session, never
// from a request body. Migration 014 checks and locks owner authorization.

export interface PermanentlyDeleteProjectInput {
  workspaceId: string;
  projectId: string;
  actorUserId: string;
  sessionId: string;
  confirmationReference: string;
}

const PROJECT_DELETION_BLOCKERS = [
  "tasks",
  "milestones",
  "relationships",
  "legacy_mappings",
  "knowledge_records",
  "notifications",
] as const;

export type ProjectDeletionBlocker =
  (typeof PROJECT_DELETION_BLOCKERS)[number];

export type ProjectDeletionResult =
  | {
      status: "deleted";
      projectId: string;
      referenceNumber: string;
    }
  | {
      status: "dependencies_exist";
      blockers: ProjectDeletionBlocker[];
    }
  | {
      status:
        | "unauthenticated"
        | "forbidden"
        | "not_found"
        | "not_archived"
        | "confirmation_mismatch";
    };

function isDeletionBlocker(value: unknown): value is ProjectDeletionBlocker {
  return (
    typeof value === "string" &&
    PROJECT_DELETION_BLOCKERS.some((blocker) => blocker === value)
  );
}

function parseDeletionResult(
  value: unknown,
  input: PermanentlyDeleteProjectInput,
): ProjectDeletionResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid project deletion result.");
  }

  const result = value as Record<string, unknown>;

  switch (result.status) {
    case "deleted": {
      if (
        typeof result.project_id !== "string" ||
        result.project_id.toLowerCase() !== input.projectId.toLowerCase() ||
        typeof result.reference_number !== "string" ||
        result.reference_number !== input.confirmationReference
      ) {
        throw new Error("Project deletion result does not match the request.");
      }

      return {
        status: "deleted",
        projectId: result.project_id,
        referenceNumber: result.reference_number,
      };
    }

    case "dependencies_exist": {
      if (
        !Array.isArray(result.blockers) ||
        result.blockers.length === 0 ||
        !result.blockers.every(isDeletionBlocker)
      ) {
        throw new Error("Invalid project deletion dependency result.");
      }

      return {
        status: "dependencies_exist",
        blockers: result.blockers,
      };
    }

    case "forbidden":
    case "not_found":
    case "not_archived":
    case "confirmation_mismatch":
      return { status: result.status };

    default:
      throw new Error("Unrecognized project deletion result.");
  }
}

class InvalidDeletionSessionError extends Error {
  constructor() {
    super("The deletion session is no longer valid.");
  }
}

/**
 * Permanently deletes an eligible archived project using migration 014.
 * Both sessionId and actorUserId must come from the server-validated session.
 * Hold a shared session row lock until commit to serialize against revocation.
 * Recheck expiration after the purge; an expired session rolls back the purge.
 */
export async function permanentlyDeleteProject(
  input: PermanentlyDeleteProjectInput,
): Promise<ProjectDeletionResult> {
  try {
    return await withTransaction(async (client) => {
      const session = await client.query<{ valid: boolean }>(
        `SELECT (revoked_at IS NULL AND expires_at > clock_timestamp()) AS valid
         FROM user_sessions
         WHERE id = $1::uuid AND user_id = $2::uuid
         FOR SHARE`,
        [input.sessionId, input.actorUserId],
      );

      if (session.rows.length !== 1 || session.rows[0].valid !== true) {
        throw new InvalidDeletionSessionError();
      }

      const result = await client.query<{ result: unknown }>(
        `SELECT public.permanently_delete_archived_project(
           $1::uuid,
           $2::uuid,
           $3::uuid,
           $4::text
         ) AS result`,
        [
          input.workspaceId,
          input.projectId,
          input.actorUserId,
          input.confirmationReference,
        ],
      );

      if (result.rows.length !== 1) {
        throw new Error("Expected exactly one project deletion result.");
      }

      const deletion = parseDeletionResult(result.rows[0].result, input);

      // The purge might have waited for project or authorization locks.
      // Use wall-clock time rather than the transaction's fixed NOW().
      const finalSession = await client.query<{ valid: boolean }>(
        `SELECT (revoked_at IS NULL AND expires_at > clock_timestamp()) AS valid
         FROM user_sessions
         WHERE id = $1::uuid AND user_id = $2::uuid`,
        [input.sessionId, input.actorUserId],
      );

      if (finalSession.rows.length !== 1 || finalSession.rows[0].valid !== true) {
        throw new InvalidDeletionSessionError();
      }

      return deletion;
    });
  } catch (error) {
    if (error instanceof InvalidDeletionSessionError) {
      return { status: "unauthenticated" };
    }
    throw error;
  }
}
