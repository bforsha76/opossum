import "server-only";
import type { PoolClient } from "pg";

export const eligibleProjects = `
  FROM public.projects p
  JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
  WHERE p.workspace_id=$1 AND r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled')
`;

export async function projectLaborProcesses(client: PoolClient, workspaceId: string) {
  const result = await client.query<{ name: string }>(
    `SELECT jsonb_object_keys(profile.minutes) AS name
       FROM (
         SELECT minutes FROM public.estimate_labor_profiles
          WHERE workspace_id=$1 OR workspace_id IS NULL
          ORDER BY version DESC LIMIT 1
       ) profile
      ORDER BY name`,
    [workspaceId]
  );
  return result.rows.map(({ name }) => name);
}

export function validProcessAllocations(value: unknown, processes: string[], totalSeconds: number) {
  if (!Array.isArray(value) || value.length > 50) return null;
  const approved = new Set(processes);
  const allocations = new Map<string, number>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || typeof entry.name !== "string" || !approved.has(entry.name) ||
        !Number.isSafeInteger(entry.seconds) || entry.seconds <= 0 || allocations.has(entry.name)) return null;
    allocations.set(entry.name, entry.seconds);
  }
  const seconds = [...allocations.values()].reduce((sum, elapsed) => sum + elapsed, 0);
  return seconds === totalSeconds ? allocations : null;
}

// OPOSSUM reviewed time closeout v1
