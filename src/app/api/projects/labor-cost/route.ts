import {hasLocalRequestOrigin} from "@/lib/localRequestOrigin";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { costReaders, currentInternalRate, rateEditors, readProjectLaborCost } from "@/lib/projects/laborCost";

const noCache = { "Cache-Control": "no-store" };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

class LaborCostError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function identifier(value: unknown) {
  if (typeof value !== "string" || !uuid.test(value)) throw new LaborCostError("Choose a valid workspace and project.");
  return value.toLowerCase();
}

async function authenticate() {
  const token = await getSessionCookie();
  const session = token ? await validateSession(token) : null;
  if (!session) throw new LaborCostError("Please sign in.", 401);
  return session;
}

function failure(error: unknown) {
  if (error instanceof LaborCostError || error instanceof TransactionAccessError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: noCache });
  }
  const code = (error as { code?: string } | null)?.code;
  if (code === "40001" || code === "40P01") {
    return NextResponse.json({ error: "The rate or job changed. Refresh and try again." }, { status: 409, headers: noCache });
  }
  console.error("Project labor cost request failed", error);
  return NextResponse.json({ error: "Could not load or save labor costs." }, { status: 500, headers: noCache });
}

export async function GET(request: NextRequest) {
  try {
    const session = await authenticate();
    const params = request.nextUrl.searchParams;
    const workspaceId = identifier(params.get("workspaceId"));
    const projectId = identifier(params.get("projectId"));
    const view = await withTransaction(async (client) => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: costReaders,
      });
      const found = await client.query(
        `SELECT p.record_id FROM public.projects p
           JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
          WHERE (p.workspace_id,p.record_id)=($1,$2) AND r.lifecycle_status='active'`, [workspaceId, projectId]
      );
      if (!found.rowCount) throw new LaborCostError("Project unavailable.", 404);
      const membership = await client.query<{ role: string }>(
        "SELECT role FROM public.workspace_members WHERE workspace_id=$1 AND user_id=$2",
        [workspaceId, session.user.id]
      );
      const { role } = membership.rows[0];
      const rate = await currentInternalRate(client, workspaceId);
      const report = await readProjectLaborCost(client, workspaceId, projectId);
      return { rate, report, canEditRate: role === "owner" || role === "admin" };
    });
    return NextResponse.json(view, { headers: noCache });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: NextRequest) {
  if(!hasLocalRequestOrigin(request,request.headers.get("origin"))) return NextResponse.json({error:"Invalid origin."},{status:403});
  try {
    const session = await authenticate();
    const input: unknown = await request.json().catch(() => null);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new LaborCostError("Invalid rate request.");
    const body = input as Record<string, unknown>;
    const workspaceId = identifier(body.workspaceId);
    const { hourlyRate, version } = body;
    if (typeof hourlyRate !== "string" || !/^\d{1,10}(\.\d{1,2})?$/.test(hourlyRate) ||
        (version !== null && (typeof version !== "string" || !/^[1-9]\d{0,18}$/.test(version)))) {
      throw new LaborCostError("Enter a nonnegative hourly cost in USD with up to two decimals.");
    }
    const rate = await withTransaction(async (client) => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: rateEditors,
      });
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('people.internal-rate:' || $1::text,0))", [workspaceId]
      );
      const current = await currentInternalRate(client, workspaceId);
      if (current && Number(current.hourlyRate) === Number(hourlyRate)) return current;
      if ((current?.version ?? null) !== version) throw new LaborCostError("The internal rate changed. Refresh before saving.", 409);
      await client.query(
        `INSERT INTO public.people_internal_labor_rates (workspace_id,hourly_rate_usd,recorded_by)
         VALUES ($1,$2,$3)`, [workspaceId, hourlyRate, session.user.id]
      );
      return currentInternalRate(client, workspaceId);
    });
    return NextResponse.json({ rate }, { headers: noCache });
  } catch (error) {
    return failure(error);
  }
}

// OPOSSUM reviewed time closeout v1
