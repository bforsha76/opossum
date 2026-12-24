import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { operationsSql, rangeIsValid, type Operations, type DashboardRole } from "@/lib/dashboard/operations";

const roles = ["owner","admin","manager","member","viewer"] as const;
const reply = (body: object, status = 200) => NextResponse.json(body, {status,headers:{"Cache-Control":"no-store"}});
export async function GET(request: NextRequest) {
  try {
    const token = await getSessionCookie();
    const session = token ? await validateSession(token) : null;
    if (!session) return reply({error:"Sign in to view CORE."},401);
    const q=request.nextUrl.searchParams;
    const workspaceId=q.get("workspaceId")??"", today=q.get("today")??"", start=q.get("start")??"", end=q.get("end")??"";
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(workspaceId)||!rangeIsValid(today,start,end))
      return reply({error:"Invalid workspace or calendar range."},400);
    const data=await withTransaction(async client=>{
      await requireTransactionAccess(client,{workspaceId,userId:session.user.id,sessionId:session.id,allowedRoles:roles});
      const membership=await client.query<{role:DashboardRole}>(
        "SELECT role FROM public.workspace_members WHERE workspace_id=$1 AND user_id=$2 AND status='active'",[workspaceId,session.user.id]);
      const role=membership.rows[0]?.role;
      if (!role) throw new TransactionAccessError(403,"Workspace access denied.");
      const result=await client.query<Operations>(operationsSql,[workspaceId,today,start,end,["owner","admin"].includes(role),["owner","admin","manager"].includes(role)]);
      return result.rows[0];
    });
    return reply({workspaceId:workspaceId.toLowerCase(),...data});
  } catch(error) {
    if(error instanceof TransactionAccessError)return reply({error:error.message},error.status);
    console.error("OPSM CORE operations query failed:",error instanceof Error?error.message:"Unknown error");
    return reply({error:"Business overview unavailable. Check server configuration and migrations."},500);
  }
}
