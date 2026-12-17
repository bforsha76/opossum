import {hasLocalRequestOrigin} from "@/lib/localRequestOrigin";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { eligibleProjects, projectLaborProcesses, validProcessAllocations } from "@/lib/people/projectTime";

const reviewers = ["owner", "admin", "manager"] as const;
const workers = [...reviewers, "member"] as const;
const readers = [...workers, "viewer"] as const;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

class ShiftError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function id(value: unknown) {
  if (typeof value !== "string" || !uuid.test(value)) throw new ShiftError("Choose a valid workspace and shift.");
  return value.toLowerCase();
}

function reviewDay(date: string | null, zone: string | null) {
  if (!date || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date || !zone || zone.length > 100) {
    throw new ShiftError("Choose a valid date and time zone.");
  }
  try {
    return { date, zone: new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone };
  } catch {
    throw new ShiftError("Enter a valid time zone, such as America/Chicago.");
  }
}

async function authenticate() {
  const token = await getSessionCookie();
  const session = token && await validateSession(token);
  if (!session) throw new ShiftError("Please sign in.", 401);
  return session;
}

function failure(error: unknown) {
  if (error instanceof ShiftError || error instanceof TransactionAccessError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505" || code === "40001" || code === "40P01") {
    return NextResponse.json({ error: "The shift changed. Refresh and try again." }, { status: 409 });
  }
  if (code === "22023") return NextResponse.json({ error: "The time zone is unavailable." }, { status: 400 });
  console.error("People shift request failed", error);
  return NextResponse.json({ error: "Could not load or save the shift." }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    const session = await authenticate();
    const params = request.nextUrl.searchParams;
    const workspaceId = id(params.get("workspaceId"));
    const { date, zone } = reviewDay(params.get("date"), params.get("zone"));
    const view = await withTransaction(async (client) => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: readers,
      });
      const membership = await client.query<{ role: (typeof readers)[number] }>(
        "SELECT role FROM public.workspace_members WHERE workspace_id=$1 AND user_id=$2",
        [workspaceId, session.user.id]
      );
      const role = membership.rows[0].role;
      const canReview = role === "owner" || role === "admin" || role === "manager";
      const active = await client.query(
        `SELECT id,clocked_in_at AS "clockIn",project_id AS "projectId",
                project_reference AS "projectReference",project_name AS "projectName" FROM public.people_shifts
          WHERE workspace_id=$1 AND worker_id=$2 AND clocked_out_at IS NULL`,
        [workspaceId, session.user.id]
      );
      const daily = await client.query(
        `WITH bounds AS (
           SELECT ($4::date::timestamp AT TIME ZONE $5::text) AS day_start,
                  (($4::date+1)::timestamp AT TIME ZONE $5::text) AS day_end,
                  statement_timestamp() AS now
         )
         SELECT s.id,s.worker_name AS "workerName",s.clocked_in_at AS "clockIn",
                s.project_id AS "projectId",s.project_reference AS "projectReference",s.project_name AS "projectName",
                s.clocked_out_at AS "clockOut",s.reviewed_at AS "reviewedAt",
                floor(extract(epoch FROM (s.clocked_out_at-s.clocked_in_at)))::integer AS "totalSeconds",
                coalesce(processes.entries,'[]'::jsonb) AS allocations,
                floor(extract(epoch FROM (least(coalesce(s.clocked_out_at,b.now),b.day_end)
                  - greatest(s.clocked_in_at,b.day_start))))::integer AS seconds
           FROM public.people_shifts s CROSS JOIN bounds b
           LEFT JOIN LATERAL (
             SELECT jsonb_agg(jsonb_build_object('name',a.process_name,'seconds',a.seconds) ORDER BY a.process_name) AS entries
               FROM public.people_project_process_time a WHERE (a.workspace_id,a.shift_id)=(s.workspace_id,s.id)
           ) processes ON true
          WHERE s.workspace_id=$1 AND ($3::boolean OR s.worker_id=$2)
            AND s.clocked_in_at<b.day_end AND coalesce(s.clocked_out_at,b.now)>b.day_start
          ORDER BY s.clocked_in_at DESC,s.id`,
        [workspaceId, session.user.id, canReview, date, zone]
      );
      const canPunch = role !== "viewer";
      const projects = canPunch ? (await client.query(
        `SELECT p.record_id AS id,p.reference_number AS reference,p.name ${eligibleProjects}
          ORDER BY p.reference_number,p.record_id`, [workspaceId]
      )).rows : [];
      const processes = canReview ? await projectLaborProcesses(client, workspaceId) : [];
      return { active: active.rows[0] ?? null, canReview, canPunch, shifts: daily.rows, projects, processes };
    });
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  if(!hasLocalRequestOrigin(request,request.headers.get("origin"))) return NextResponse.json({error:"Invalid origin."},{status:403});
  try {
    const session = await authenticate();
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ShiftError("Invalid shift request.");
    const input = body as Record<string, unknown>;
    const workspaceId = id(input.workspaceId);
    const action = input.action;
    if (action !== "clock_in" && action !== "switch_project" && action !== "clock_out" && action !== "review") {
      throw new ShiftError("Choose a shift action.");
    }
    const shiftId = id(input.shiftId);
    const requestId = action === "clock_out" || action === "switch_project" ? id(input.requestId) : null;
    const projectId = action === "clock_in" || action === "switch_project" ? id(input.projectId) : null;

    await withTransaction(async (client) => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id,
        allowedRoles: action === "review" ? reviewers : workers,
      });
      if (action === "clock_in" || action === "switch_project") {
        const nextId = action === "clock_in" ? shiftId : requestId;
        // Serialize a worker's project changes, including a retry arriving before commit.
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended('people.shift:' || $1::text || ':' || $2::text,0))`,
          [workspaceId, session.user.id]
        );
        const replay = await client.query<{ matches: boolean }>(
          `SELECT (n.worker_id=$3 AND n.project_id=$4 AND ($5::uuid IS NULL OR EXISTS (
             SELECT 1 FROM public.people_shifts p WHERE (p.workspace_id,p.id,p.worker_id,p.clock_out_request_id)=($1,$5,$3,$2)
           ))) AS matches FROM public.people_shifts n WHERE (n.workspace_id,n.id)=($1,$2)`,
          [workspaceId, nextId, session.user.id, projectId, action === "switch_project" ? shiftId : null]
        );
        if (replay.rowCount) {
          if (replay.rows[0].matches) return;
          throw new ShiftError("This punch request already refers to a different project.", 409);
        }
        const projectResult = await client.query<{ reference: string; name: string }>(
          `SELECT p.reference_number AS reference,p.name ${eligibleProjects}
            AND p.record_id=$2 FOR SHARE OF p,r`, [workspaceId, projectId]
        );
        const project = projectResult.rows[0];
        if (!project) throw new ShiftError("Choose an active project in this workspace.", 404);

        if (action === "switch_project") {
          const closed = await client.query<{ clockOut: string }>(
            `UPDATE public.people_shifts SET clocked_out_at=greatest(clock_timestamp(),clocked_in_at),
                clock_out_request_id=$4
              WHERE (workspace_id,id,worker_id)=($1,$2,$3) AND clocked_out_at IS NULL
                AND project_id IS DISTINCT FROM $5::uuid RETURNING clocked_out_at::text AS "clockOut"`,
            [workspaceId, shiftId, session.user.id, requestId, projectId]
          );
          if (!closed.rowCount) throw new ShiftError("Choose a different project and refresh if your punch changed.", 409);
          await client.query(
            `INSERT INTO public.people_shifts
               (workspace_id,id,worker_id,worker_name,project_id,project_reference,project_name,clocked_in_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [workspaceId, nextId, session.user.id, session.user.displayName.trim() || session.user.email,
              projectId, project.reference, project.name, closed.rows[0].clockOut]
          );
          return;
        }

        const inserted = await client.query(
          `INSERT INTO public.people_shifts (workspace_id,id,worker_id,worker_name,project_id,project_reference,project_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
          [workspaceId, nextId, session.user.id, session.user.displayName.trim() || session.user.email,
            projectId, project.reference, project.name]
        );
        if (!inserted.rowCount) throw new ShiftError("You already have an open project punch. Refresh the clock.", 409);
        return;
      }
      if (action === "clock_out") {
        const result = await client.query(
          `UPDATE public.people_shifts
              SET clocked_out_at=greatest(clock_timestamp(),clocked_in_at), clock_out_request_id=$4
            WHERE workspace_id=$1 AND id=$2 AND worker_id=$3 AND clocked_out_at IS NULL
            RETURNING id`,
          [workspaceId, shiftId, session.user.id, requestId]
        );
        if (result.rowCount) return;
        const replay = await client.query(
          `SELECT id FROM public.people_shifts
            WHERE workspace_id=$1 AND id=$2 AND worker_id=$3 AND clock_out_request_id=$4`,
          [workspaceId, shiftId, session.user.id, requestId]
        );
        if (replay.rowCount) return;
        throw new ShiftError("This shift is unavailable or already closed. Refresh the clock.", 409);
      }
      const target = await client.query<{ projectId: string | null; reviewedAt: Date | null; seconds: number }>(
        `SELECT project_id AS "projectId",reviewed_at AS "reviewedAt",
                floor(extract(epoch FROM (clocked_out_at-clocked_in_at)))::integer AS seconds
           FROM public.people_shifts WHERE (workspace_id,id)=($1,$2) AND clocked_out_at IS NOT NULL FOR UPDATE`,
        [workspaceId, shiftId]
      );
      const shift = target.rows[0];
      if (!shift) throw new ShiftError("A closed punch is required before review.", 409);
      if (shift.reviewedAt) {
        if (shift.projectId === null) return;
        const prior = await client.query<{ name: string; seconds: number }>(
          `SELECT process_name AS name,seconds::integer AS seconds FROM public.people_project_process_time
            WHERE (workspace_id,shift_id)=($1,$2)`, [workspaceId, shiftId]
        );
        const submitted = validProcessAllocations(input.allocations, prior.rows.map(({ name }) => name), shift.seconds);
        if (submitted && prior.rows.length === submitted.size && prior.rows.every((row) => submitted.get(row.name) === row.seconds)) return;
        throw new ShiftError("Another review already saved a different process split. Reload this day.", 409);
      }
      if (shift.projectId !== null) {
        const processes = await projectLaborProcesses(client, workspaceId);
        const allocation = validProcessAllocations(input.allocations, processes, shift.seconds);
        if (!allocation) throw new ShiftError("Assign all recorded time using distinct shop processes.", 400);
        for (const [name, seconds] of allocation) {
          await client.query(
            `INSERT INTO public.people_project_process_time (workspace_id,shift_id,process_name,seconds)
             VALUES ($1,$2,$3,$4)`,
            [workspaceId, shiftId, name, seconds]
          );
        }
      }
      await client.query(
        `UPDATE public.people_shifts
            SET reviewed_at=greatest(clock_timestamp(),clocked_out_at), reviewed_by=$3
          WHERE workspace_id=$1 AND id=$2`, [workspaceId, shiftId, session.user.id]
      );
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}

// OPOSSUM reviewed time closeout v1
