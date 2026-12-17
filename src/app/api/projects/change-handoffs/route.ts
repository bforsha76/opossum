import {idPattern} from "@/lib/projects/materialRequirements";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
class CloseoutError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function readId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new CloseoutError("Choose a valid workspace and project.");
  return value.toLowerCase();
}
async function handle(request:NextRequest,write:boolean){
 try{
  if(write&&!hasLocalRequestOrigin(request,request.headers.get("origin")))throw new CloseoutError("Invalid origin.",403);
  const token=await getSessionCookie(),session=token?await validateSession(token):null;
  if(!session)throw new CloseoutError("Sign in again.",401);
  const b=write?await request.json().catch(()=>null):Object.fromEntries(request.nextUrl.searchParams);
  const workspaceId=readId(b?.workspaceId),team=b.team;
  if(team!=="purchase"&&team!=="maker")throw new CloseoutError("Unknown department.");
  const result=await withTransaction(async client=>{
   await requireTransactionAccess(client,{workspaceId,userId:session.user.id,sessionId:session.id,allowedRoles:["owner","admin","manager"] as const});
   let finished=false;
   if(write){
    const projectId=readId(b.projectId),note=typeof b.note==="string"?b.note.trim():"";
    if(!Number.isSafeInteger(b.num)||!Number.isSafeInteger(b.seq)||note.length<3||note.length>500)throw new CloseoutError("Enter a work reference or explain why no action is needed.");
    const args=[workspaceId,projectId,b.num,b.seq];
    const locked=await client.query(`SELECT p.record_id FROM public.projects p JOIN public.opossum_records r
      ON (p.workspace_id,p.record_id)=(r.workspace_id,r.id) WHERE p.workspace_id=$1 AND p.record_id=$2
      AND r.lifecycle_status='active' FOR UPDATE OF p FOR SHARE OF r`,args.slice(0,2));
    if(!locked.rowCount)throw new CloseoutError("Project unavailable.",409);
    const saved=await client.query(`INSERT INTO public.customer_change_receipts(workspace_id,project_id,num,seq,team,actor,note)
     SELECT workspace_id,project_id,num,seq,team,$6,$7 FROM public.customer_change_queue
     WHERE (workspace_id,project_id,num,seq,team)=($1,$2,$3,$4,$5) AND own_note IS NULL
     ON CONFLICT DO NOTHING RETURNING team`,[...args,team,session.user.id,note]);
    if(saved.rowCount!==1)throw new CloseoutError("Already handled or changed. Refresh the queue.",409);
    const done=await client.query(`INSERT INTO public.customer_change_events(workspace_id,project_id,num,seq,state,scope,materials,labor,hours,other_cost,markup,price,note,actor)
     SELECT c.workspace_id,c.project_id,c.num,c.seq+1,'implemented',c.scope,c.materials,c.labor,c.hours,c.other_cost,c.markup,c.price,
     'Purchasing: '||p.note||' · Maker: '||m.note,$5
     FROM public.customer_change_current c
     JOIN public.customer_change_receipts p USING(workspace_id,project_id,num,seq)
     JOIN public.customer_change_receipts m USING(workspace_id,project_id,num,seq)
     WHERE (c.workspace_id,c.project_id,c.num,c.seq)=($1,$2,$3,$4) AND c.state='approved' AND p.team='purchase' AND m.team='maker'`,[...args,session.user.id]);
    finished=done.rowCount===1;
    await client.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
     VALUES($1,$3,$2,'projects','project.change_handoff',$4::jsonb)`,[workspaceId,projectId,session.user.id,JSON.stringify({team,num:b.num,seq:b.seq,note,finished})]);
   }
   const rows=(await client.query(`SELECT project_id AS id,name,reference_number AS ref,num,seq,scope,hours,
 (SELECT e.work_plan FROM public.customer_change_events e WHERE (e.workspace_id,e.project_id,e.num,e.seq)=(q.workspace_id,q.project_id,q.num,q.seq)) AS plan,
    CASE WHEN team='purchase' THEN materials END AS materials,board_release IS NOT NULL AS released,
    own_note AS own,other_note AS other FROM public.customer_change_queue q
    WHERE workspace_id=$1 AND team=$2 ORDER BY own_note IS NOT NULL,recorded_at,project_id,num`,[workspaceId,team])).rows;
   return {rows,finished};
  });
  return NextResponse.json(result,{headers:{"Cache-Control":"no-store"}});
 }catch(e){
  if(e instanceof CloseoutError||e instanceof TransactionAccessError)return NextResponse.json({error:e.message},{status:e.status});
  return NextResponse.json({error:"Check change handoff migration 069 and refresh."},{status:500});
 }
}
export function GET(r:NextRequest){return handle(r,false)}
export function POST(r:NextRequest){return handle(r,true)}

// OPOSSUM change handoff 069

// OPOSSUM change automation 070
