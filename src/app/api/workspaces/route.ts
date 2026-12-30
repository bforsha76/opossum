import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { db } from "@/lib/db";
import { withTransaction } from "@/lib/database";
import { assertTransactionSession, requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { getWorkspaceAccess, type WorkspaceRole } from "@/lib/authorization/workspaceAccess";
import { boundWorkspaceId, selectedWorkspaceId, setWorkspaceSelection, workspaceIdPattern } from "@/lib/authorization/workspaceSelection";
import { hasConfiguredRequestOrigin } from "@/lib/localRequestOrigin";

const roles = ["admin", "manager", "member", "viewer"] as const;
const json = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});
class WorkspaceError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
async function authenticated() {
  const token = await getSessionCookie();
  const session = token ? await validateSession(token) : null;
  if (!session) throw new WorkspaceError("Please sign in.", 401);
  return session;
}
function failure(error: unknown) {
  if (error instanceof WorkspaceError || error instanceof TransactionAccessError) return json({error:error.message},error.status);
  console.error("Workspace administration failed", error instanceof Error ? error.message : "Unknown error");
  return json({error:"Unable to complete workspace operation. Check server logs."},500);
}
export async function GET() {
  try {
    const session = await authenticated();
    const userId = session.user.id;
    const list = await db.query<{id:string;name:string;role:WorkspaceRole}>(`
      SELECT w.id,w.name,wm.role FROM public.workspace_members wm
      JOIN public.workspaces w ON w.id=wm.workspace_id
      JOIN public.users u ON u.id=wm.user_id
      WHERE wm.user_id=$1 AND wm.status='active' AND w.status='active' AND u.status='active'
      ORDER BY wm.created_at,w.id
    `,[userId]);
    const selected = await selectedWorkspaceId(userId,session.id);
    const current = list.rows.find(w=>w.id===selected) ?? null;
    // Only owners see the membership roster. No global user directory is exposed.
    const members = current?.role === "owner" ? (await db.query(`
      SELECT u.display_name AS "displayName", wm.role, wm.status
      FROM public.workspace_members wm JOIN public.users u ON u.id=wm.user_id
      WHERE wm.workspace_id=$1 AND EXISTS (
        SELECT 1 FROM public.workspace_members own JOIN public.workspaces w ON w.id=own.workspace_id
        JOIN public.users actor ON actor.id=own.user_id
        WHERE own.user_id=$2 AND own.workspace_id=$1 AND own.role='owner'
          AND own.status='active' AND w.status='active' AND actor.status='active'
      ) ORDER BY u.display_name,wm.id
    `,[current.id,userId])).rows : [];
    const selectionBound = current !== null && await boundWorkspaceId(session.id) === current.id;
    return json({userId,workspaces:list.rows,current,members,selectionBound});
  } catch(e) { return failure(e); }
}

export async function POST(req: NextRequest) {
  try {
    if (!hasConfiguredRequestOrigin(req.headers.get("origin"))) {
      throw new WorkspaceError("Invalid request origin.",403);
    }
    if (!req.headers.get("content-type")?.startsWith("application/json")) throw new WorkspaceError("Send JSON.",415);
    const length=Number(req.headers.get("content-length"));
    if (length>4096) throw new WorkspaceError("Request too large.",413);
    const raw=await req.text();
    if(raw.length>4096) throw new WorkspaceError("Request too large.",413);
    const body=JSON.parse(raw) as Record<string,unknown> | null;
    if(!body || typeof body!=="object" || Array.isArray(body)) throw new WorkspaceError("Invalid request.");
    const session = await authenticated();
    const userId=session.user.id;

    if(body.action==="bindCurrent") {
      // Authenticate and validate origin before binding. The client can confirm
      // only the server-selected current workspace, never substitute another.
      const id=body.workspaceId, expectedUser=body.userId;
      if(typeof id!=="string" || !workspaceIdPattern.test(id) ||
        typeof expectedUser!=="string" || !workspaceIdPattern.test(expectedUser))
        throw new WorkspaceError("Invalid workspace binding.");
      if(expectedUser.toLowerCase()!==userId.toLowerCase())
        throw new WorkspaceError("Account changed. Refresh your workspaces.",409);
      const current=await selectedWorkspaceId(userId,session.id);
      if(current!==id.toLowerCase())
        throw new WorkspaceError("Workspace changed. Refresh your workspaces.",409);
      const access=await getWorkspaceAccess(userId,id.toLowerCase());
      if(!access) throw new WorkspaceError("Workspace access denied.",403);
      if(await boundWorkspaceId(session.id)!==access.workspaceId)
        await setWorkspaceSelection(session.id,access.workspaceId);
      return json({workspaceId:access.workspaceId});
    }

    if(body.action==="select") {
      const id=body.workspaceId;
      if(typeof id!=="string" || !workspaceIdPattern.test(id)) throw new WorkspaceError("Choose a workspace.");
      const access=await getWorkspaceAccess(userId,id.toLowerCase());
      if(!access) throw new WorkspaceError("Workspace access denied.",403);
      await setWorkspaceSelection(session.id,access.workspaceId);
      return json({workspaceId:access.workspaceId});
    }

    if(body.action==="create") {
      const name=typeof body.name==="string"?body.name.trim():"";
      if(!name || name.length>150 || [...name].some(c=>c.charCodeAt(0)<32)) throw new WorkspaceError("Enter a workspace name (1–150 characters).");
      const id=await withTransaction(async client=>{
        await assertTransactionSession(client,session.id,userId);
        const verified=await client.query(`SELECT id FROM public.users
          WHERE id=$1 AND status='active' AND email_verified_at IS NOT NULL FOR SHARE`,[userId]);
        if(verified.rowCount!==1) throw new WorkspaceError("Verify your account before creating a workspace.",403);
        const id=randomUUID();
        const slug=(name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,58)||"workspace")+"-"+id;
        await client.query("INSERT INTO public.workspaces(id,name,slug) VALUES ($1,$2,$3)",[id,name,slug]);
        await client.query("INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'owner')",[id,userId]);
        await client.query("SELECT public.initialize_inventory_workspace($1::uuid,$2::uuid,$3::uuid)",[id,userId,session.id]);
        await client.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,module_key,action,new_data)
          VALUES($1,$2,'core','workspace.created',jsonb_build_object('name',$3::text))`,[id,userId,name]);
        return id;
      });
      await setWorkspaceSelection(session.id,id);
      return json({workspaceId:id},201);
    }

    if(body.action==="addMember") {
      const workspaceId=body.workspaceId;
      const role=body.role as typeof roles[number];
      const email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
      if(typeof workspaceId!=="string"||!workspaceIdPattern.test(workspaceId)||!roles.includes(role)||
        email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new WorkspaceError("Enter an account email and valid role.");
      await withTransaction(async client=>{
        // Owner only. Current workspace and active session are rechecked under locks.
        await requireTransactionAccess(client,{workspaceId,userId,sessionId:session.id,allowedRoles:["owner"]});
        const target=await client.query<{id:string}>(`SELECT id FROM public.users
          WHERE lower(email)=$1 AND status='active' AND email_verified_at IS NOT NULL
          LIMIT 2 FOR SHARE`,[email]);
        if(target.rowCount!==1) throw new WorkspaceError("The account is not eligible. Ask the person to register and verify their email first.",409);
        const memberId=target.rows[0].id;
        const inserted=await client.query(`INSERT INTO public.workspace_members(workspace_id,user_id,role)
          VALUES($1,$2,$3) ON CONFLICT(workspace_id,user_id) DO NOTHING`,[workspaceId,memberId,role]);
        if(inserted.rowCount!==1) throw new WorkspaceError("A membership already exists. No existing role or status was changed.",409);
        await client.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,module_key,action,new_data)
          VALUES($1,$2,'core','workspace.member_added',jsonb_build_object('userId',$3::uuid,'role',$4::text))`,[workspaceId,userId,memberId,role]);
      });
      return json({success:true},201);
    }
    throw new WorkspaceError("Unknown workspace action.");
  } catch(e) {
    if(e instanceof SyntaxError) return json({error:"Invalid JSON."},400);
    return failure(e);
  }
}
