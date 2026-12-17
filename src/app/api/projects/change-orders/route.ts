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
import {quote,transition,type Change} from "@/lib/customerChanges";
import {choices,normalize,applyPlan,PlanError} from "@/lib/applyChangePlan";
const editors=["owner","admin"] as const;
async function handle(request:NextRequest,writing:boolean){
 try{
 if(writing&&!hasLocalRequestOrigin(request,request.headers.get("origin")))throw new CloseoutError("Invalid origin.",403);
 const token=await getSessionCookie(),session=token?await validateSession(token):null;
 if(!session)throw new CloseoutError("Sign in again.",401);
 const b=writing?await request.json().catch(()=>null):Object.fromEntries(request.nextUrl.searchParams);
 const workspaceId=readId(b?.workspaceId),estimateId=readId(b?.estimateId);
 const result=await withTransaction(async client=>{
 await requireTransactionAccess(client,{workspaceId,userId:session.user.id,sessionId:session.id,allowedRoles:editors});
 const project=(await client.query(`SELECT p.name,p.record_id AS id,p.project_value::text AS value,p.status
 FROM public.projects p JOIN public.estimate_awards a ON (a.workspace_id,a.project_id)=(p.workspace_id,p.record_id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 WHERE p.workspace_id=$1 AND a.estimate_id=$2 AND r.lifecycle_status='active'`+(writing?" FOR UPDATE OF p FOR SHARE OF r":""),[workspaceId,estimateId])).rows[0];
 if(!project)throw new CloseoutError("Active awarded project required.",404);
 const args=[workspaceId,project.id];
 const summary=async()=> (await client.query(`WITH a AS (
 SELECT sum((h.snapshot->>'estimatedPrice')::numeric) original FROM public.estimate_awards a JOIN public.estimate_revisions h
 ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
 WHERE a.workspace_id=$1 AND a.project_id=$2), c AS (
 SELECT coalesce(sum(price),0) delta FROM public.customer_change_current WHERE workspace_id=$1 AND project_id=$2 AND state IN ('approved','implemented'))
 SELECT original::text,delta::text,(original+delta)::text AS contract FROM a,c`,args)).rows[0];
 const history=async()=> (await client.query<Change>(`SELECT work_plan AS plan,work_result AS applied,num,seq,state,scope,materials,labor,hours,other_cost,markup,price,note,recorded_at FROM public.customer_change_events WHERE workspace_id=$1 AND project_id=$2 ORDER BY num DESC,seq DESC`,args)).rows;
 const options=await choices(client,workspaceId,project.id,estimateId);
 const before=await summary(),rows=await history();
 const locked=["completed","cancelled"].includes(project.status)||!!(await client.query("SELECT 1 FROM public.knowledge_production_closeouts WHERE workspace_id=$1 AND project_id=$2",args)).rowCount;
 if(writing){
 if(locked)throw new CloseoutError("Project closed.",409);
 const fresh=b.num===0,prev=rows.find(x=>x.num===b.num);
 const num=fresh?(rows[0]?.num??0)+1:b.num,seq=(prev?.seq??0)+1;
 if(fresh?b.action!=="draft"||b.seq!==0||b.last!==(rows[0]?.num??0):!prev||prev.seq!==b.seq||!transition(prev.state,b.action))throw new CloseoutError("Order changed or invalid action. Refresh.",409);
 const d=b.action==="draft"?b.draft:prev;
 const plan=b.action==="draft"?normalize(d?.plan,options,estimateId):prev?.plan??null;
 let applied=null;
 if(plan&&["submitted","approved"].includes(b.action)){
  normalize(plan,options,estimateId);
  if(project.status==="on_hold")throw new PlanError("Resume the project first.");
 }
 let calc;
 try{calc=quote(d)}catch(e){throw new CloseoutError(e instanceof Error?e.message:"Check costs.")}
 const note=typeof b.note==="string"?b.note.trim():"";
 if(note.length>500||(["submitted","approved","declined","implemented"].includes(b.action)&&note.length<3))throw new CloseoutError("Enter a reference or confirmation (3–500 characters).");
 if(b.action==="approved"){
 if(b.confirm!==true||!before.contract||before.contract!==b.expected||project.value==null||Number(project.value)!==Number(before.contract))throw new CloseoutError("Review the current contract and project value before approval.",409);
 const changed=await client.query(`UPDATE public.projects SET project_value=project_value+$3::numeric,updated_at=clock_timestamp()
 WHERE workspace_id=$1 AND record_id=$2 AND project_value=$4::numeric AND project_value+$3::numeric BETWEEN 0 AND 999999999999.99 RETURNING project_value::text AS value`,[...args,calc.price,before.contract]);
 if(changed.rowCount!==1)throw new CloseoutError("Check the resulting contract value.",409);
 project.value=changed.rows[0].value;
 if(plan)applied=await applyPlan(client,workspaceId,project.id,session.user.id,num,plan);
 }
 await client.query(`INSERT INTO public.customer_change_events(workspace_id,project_id,num,seq,state,scope,materials,labor,hours,other_cost,markup,price,note,actor,work_plan,work_result)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb)`,[...args,num,seq,b.action,d.scope.trim(),d.materials,d.labor,d.hours,d.other_cost,d.markup,calc.price,note,session.user.id,plan?JSON.stringify(plan):null,applied?JSON.stringify(applied):null]);
 await client.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
 VALUES($1,$3,$2,'projects','project.change_order',$4::jsonb)`,[...args,session.user.id,JSON.stringify({num,seq,applied,state:b.action,price:calc.price,projectValue:project.value})]);
 }
 return {project,options,locked,...(writing?await summary():before),history:writing?await history():rows};
 });
 return NextResponse.json(result,{headers:{"Cache-Control":"no-store"}});
 }catch(e){
 if(e instanceof PlanError)return NextResponse.json({error:e.message+" No changes saved."},{status:409});
 if(e instanceof CloseoutError||e instanceof TransactionAccessError)return NextResponse.json({error:e.message},{status:e.status});
 return NextResponse.json({error:"Could not process this change. Refresh and check migration 068."},{status:500});
 }
}
export function GET(r:NextRequest){return handle(r,false)}
export function POST(r:NextRequest){return handle(r,true)}

// OPOSSUM customer change orders 068

// OPOSSUM change automation 070
