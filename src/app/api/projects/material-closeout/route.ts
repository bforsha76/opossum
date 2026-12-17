import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
import { display, idPattern, quantity, zero } from "@/lib/projects/materialRequirements";
import { readMaterialCloseout } from "@/lib/projects/materialCloseout";

const editors = ["owner", "admin"] as const;
const readers = [...editors, "manager", "member", "viewer"] as const;

class CloseoutError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function readId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new CloseoutError("Choose a valid workspace and project.");
  return value.toLowerCase();
}

function readSubmission(body: Record<string, unknown>) {
  const requestId = readId(body.requestId);
  const version = body.version;
  if (typeof version !== "string" || !/^[0-9a-f]{64}$/.test(version)) throw new CloseoutError("Reload the material totals.");
  const scrap = new Map<string, bigint>();
  if (!Array.isArray(body.scrap) || body.scrap.length > 2000) throw new CloseoutError("Check the scrap quantities.");
  for (const row of body.scrap) {
    if (!row || typeof row !== "object") throw new CloseoutError("Check the scrap quantities.");
    const itemId = readId(row.itemId);
    if (scrap.has(itemId) || typeof row.amount !== "string" || !/^\d{1,14}(\.\d{1,6})?$/.test(row.amount)) {
      throw new CloseoutError("Enter non-negative scrap quantities with up to six decimal places.");
    }
    scrap.set(itemId, quantity(row.amount));
  }
  return { requestId, version, scrap };
}

async function handle(request: NextRequest, writing: boolean) {
  try {
    if (writing && !hasLocalRequestOrigin(request, request.headers.get("origin"))) throw new CloseoutError("Invalid request origin.", 403);
    const token = await getSessionCookie();
    const session = token ? await validateSession(token) : null;
    if (!session) throw new CloseoutError("Please sign in.", 401);
    const body = writing ? await request.json().catch(() => null) : Object.fromEntries(request.nextUrl.searchParams);
    if (!body || typeof body !== "object") throw new CloseoutError("Invalid material closeout.");
    const workspaceId = readId(body.workspaceId);
    const projectId = readId(body.projectId);
    const submission = writing ? readSubmission(body) : null;

    const result = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id,
        allowedRoles: writing ? editors : readers,
      });
      const projects = await client.query<{ reference: string; name: string }>(
        `SELECT p.reference_number AS reference,p.name
         FROM public.projects p
         JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
         WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'
         ${writing ? "FOR NO KEY UPDATE OF p FOR SHARE OF r" : ""}`, [workspaceId, projectId]
      );
      const project = projects.rows[0];
      if (!project) throw new CloseoutError("Project unavailable.", 404);

      if(writing&&(await client.query("SELECT 1 FROM public.knowledge_production_closeouts WHERE workspace_id=$1 AND project_id=$2",[workspaceId,projectId])).rowCount)
        throw new CloseoutError("Production closeout is complete. View the saved record in Knowledge.",409);
      const prior = await client.query<{ id: string; version: string; input: { scrap: [string, string][] }; snapshot: unknown; confirmedAt: string }>(
        `SELECT id,source_version AS version,input_snapshot AS input,snapshot,confirmed_at AS "confirmedAt"
         FROM public.knowledge_material_closeouts
         WHERE workspace_id=$1 AND project_id=$2
         ORDER BY confirmed_at DESC,id DESC LIMIT 1`, [workspaceId, projectId]
      );
      const latest = prior.rows[0] ?? null;
      if (!submission) return { ...await readMaterialCloseout(client, workspaceId, projectId), latest };

      const input = JSON.stringify({
        scrap: [...submission.scrap].filter(([, amount]) => amount !== zero)
          .sort(([left], [right]) => left.localeCompare(right)).map(([id, amount]) => [id, display(amount)]),
      });
      const retry = await client.query<{ matches: boolean }>(
        `SELECT (project_id=$3 AND source_version=$4 AND input_snapshot=$5::jsonb AND confirmed_by=$6) AS matches
         FROM public.knowledge_material_closeouts WHERE workspace_id=$1 AND id=$2`,
        [workspaceId, submission.requestId, projectId, submission.version, input, session.user.id]
      );
      if (retry.rowCount) {
        if (!retry.rows[0].matches) throw new CloseoutError("This request identifies a different closeout.", 409);
        return { id: submission.requestId };
      }

      const { rows, version } = await readMaterialCloseout(client, workspaceId, projectId);
      if (version !== submission.version) throw new CloseoutError("Material totals changed. Reload and review them before confirming.", 409);
      if (!rows.length) throw new CloseoutError("This project has no posted material activity to close out.", 409);
      if (rows.some(row => quantity(row.open) > zero || quantity(row.reserved) > zero)) {
        throw new CloseoutError("Resolve open PO quantities and remaining project reservations before confirming.", 409);
      }
      if ([...submission.scrap.keys()].some(id => !rows.some(row => row.itemId === id))) throw new CloseoutError("A scrap entry refers to an unavailable material.");
      const materials = rows.map(row => {
        const net = quantity(row.issued) - quantity(row.returned);
        const scrap = submission.scrap.get(row.itemId) ?? zero;
        if (net < zero || scrap > net) throw new CloseoutError(`Scrap cannot exceed net issued for ${row.name}.`);
        return { ...row, scrap: display(scrap), used: display(net - scrap) };
      });
      if (latest?.version === version && JSON.stringify(latest.input) === input) return { id: latest.id };
      const snapshot = { materials };
      await client.query(
        `INSERT INTO public.knowledge_material_closeouts
           (workspace_id,id,project_id,project_reference,project_name,source_version,snapshot,input_snapshot,confirmed_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9)`,
        [workspaceId, submission.requestId, projectId, project.reference, project.name, version,
          JSON.stringify(snapshot), input, session.user.id]
      );
      return { id: submission.requestId };
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof CloseoutError || error instanceof TransactionAccessError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Material closeout failed", error);
    return NextResponse.json({ error: "Could not load or save the material closeout." }, { status: 500 });
  }
}

export function GET(request: NextRequest) { return handle(request, false); }
export function POST(request: NextRequest) { return handle(request, true); }

// OPOSSUM production closeout 066
