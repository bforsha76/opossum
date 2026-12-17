import {NextRequest,NextResponse} from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
import { idPattern } from "@/lib/projects/materialRequirements";
import {parsePlan} from "@/lib/estimates/production";
import {resolveCurrentWorkspace} from "@/lib/authorization/currentWorkspace";
class CatalogError extends Error {
 constructor(message:string,readonly status=400){super(message);}
}
function field(x:unknown,max:number,optional=false){
 const v=typeof x==="string"?x.trim():"";
 if((!v&&!optional)||v.length>max||v.includes("\0"))throw new CatalogError("Check the material fields and lengths.");
 return v;
}
function uuid(x:unknown){
 if(typeof x!=="string"||!idPattern.test(x))throw new CatalogError("Invalid material ID.");
 return x.toLowerCase();
}
async function handle(req:NextRequest,write:boolean){
 try{
  if(write&&!hasLocalRequestOrigin(req,req.headers.get("origin")))throw new CatalogError("Invalid request origin.",403);
  const token=await getSessionCookie();
  const session=token?await validateSession(token):null;
  if(!session)throw new CatalogError("Please sign in.",401);
  const current=await resolveCurrentWorkspace();
  if(current.status!=="authorized")throw new CatalogError("Select an active workspace.",403);
  const w=current.access.workspaceId,user=session.user.id;
  const body=write?await req.json().catch(()=>null):Object.fromEntries(req.nextUrl.searchParams);
  if(!body||(write||body.workspaceId)&&body.workspaceId!==w)throw new CatalogError("Workspace changed. Reload before continuing.",409);
  const result=await withTransaction(async c=>{
   await requireTransactionAccess(c,{workspaceId:w,userId:user,sessionId:session.id,allowedRoles:["owner","admin","manager"] as const});
   const e=uuid(body.estimateId);
   const award=(await c.query(`SELECT a.project_id AS project,a.revision::text AS rev,p.name,p.workflow_stage AS stage,p.board_release AS released,p.status,h.snapshot
     FROM public.estimate_awards a JOIN public.projects p ON (p.workspace_id,p.record_id)=(a.workspace_id,a.project_id)
     JOIN public.estimate_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
     JOIN public.opossum_records er ON (er.workspace_id,er.id)=(a.workspace_id,a.estimate_id)
     JOIN public.opossum_records pr ON (pr.workspace_id,pr.id)=(a.workspace_id,a.project_id)
     WHERE a.workspace_id=$1 AND a.estimate_id=$2 AND er.lifecycle_status='active' AND pr.lifecycle_status='active'`+
     (write?" FOR UPDATE OF p FOR SHARE OF er,pr":""),[w,e])).rows[0];
   if(!award)throw new CatalogError("Active award unavailable.",404);
   const snap=award.snapshot;
   const plan=parsePlan(snap.production??undefined,snap.lines.length,false);
   const history=(await c.query(`SELECT seq,reason,component,sku,line,approved_at AS "approvedAt"
     FROM public.award_material_revisions WHERE workspace_id=$1 AND estimate_id=$2 ORDER BY seq`,[w,e])).rows;
   const block=award.released||!["planning","design"].includes(award.stage)||["completed","cancelled","on_hold"].includes(award.status)
    ?"Material additions are available during Plan and Engineer before purchasing."
    :(await c.query("SELECT 1 FROM public.tasks WHERE workspace_id=$1 AND project_record_id=$2 AND board_step=7 AND status='completed'",[w,award.project])).rowCount
    ?"Reopen Production documents/Programming in Engineer before revising materials.":"";
   const component=write?field(body.component,48):"";
   const qty=write?field(body.quantity,16):"0",price=write?field(body.price,16):"0";
   const reason=write?field(body.reason,500):"";
   if(write){
    if(block)throw new CatalogError(block,409);
    if(body.version!==history.length||String(body.revision)!==award.rev)throw new CatalogError("Revision changed. Reopen and review.",409);
    if(!plan.parts.some(part=>part.id===component))throw new CatalogError("Choose a component.");
    if(!/^\d{1,8}(\.\d{1,6})?$/.test(qty)||Number(qty)<=0||!/^\d{1,8}(\.\d{1,6})?$/.test(price))throw new CatalogError("Check quantity and cost.");
   }
   const costs=(await c.query(`WITH amounts AS (
    SELECT $3::numeric AS contract,$4::numeric AS base,$5::numeric AS overhead,
      coalesce(sum((line->>'extendedCost')::numeric),0) AS prior,round($6::numeric*$7::numeric,2) AS addition
      FROM public.award_material_revisions WHERE workspace_id=$1 AND estimate_id=$2
    ) SELECT contract,base,addition,base+round(prior*(1+overhead/100),2) AS current_cost,
     base+round((prior+addition)*(1+overhead/100),2) AS revised FROM amounts`,
     [w,e,snap.estimatedPrice,snap.totalCost,snap.overheadPercent??"0",qty,price])).rows[0];
   if(!write){
    const catalog=(await c.query(`SELECT id,sku,name,unit,unit_cost::text AS cost,revision FROM public.estimate_material_catalog
     WHERE workspace_id=$1 AND archived_at IS NULL ORDER BY lower(name),sku`,[w])).rows;
    return {name:award.name,revision:award.rev,parts:plan.parts,history,block,catalog,costs};
   }
   const m=(await c.query(`SELECT id,sku,name,unit,revision FROM public.estimate_material_catalog WHERE workspace_id=$1 AND id=$2 AND archived_at IS NULL FOR SHARE`,[w,uuid(body.material)])).rows[0];
   if(!m||m.revision!==body.catalogRevision)throw new CatalogError("Catalog changed. Reload the revision.",409);
   const line={category:"material",sourceInventoryItemId:m.id,sourceInventoryName:m.name,description:m.name,
     quantity:qty,unit:m.unit,unitCost:price,extendedCost:costs.addition};
   const seq=history.length+1;
   if(body.action==="preview")return {line,costs};
   if(body.action!=="approve")throw new CatalogError("Review the change first.");
   const key=[e,award.rev,component].join(":");
   const work=(await c.query("SELECT revision,completed,plan FROM public.maker_component_work WHERE workspace_id=$1 AND project_id=$2 AND component_key=$3 FOR UPDATE",[w,award.project,key])).rows[0];
   if(work?.completed)throw new CatalogError("This component has already started.",409);
   if(work&&!work.plan.steps.some((s:{name:string})=>s.name==="Pull materials")){
    const steps=[{cell:0,name:"Verify materials"},{cell:0,name:"Pull materials"},
      ...work.plan.steps.filter((s:{name:string})=>!["verify materials","pull materials"].includes(s.name.toLowerCase()))];
    if(steps.length>100)throw new CatalogError("Review the component route before adding material.");
    await c.query("UPDATE public.maker_component_work SET revision=revision+1,plan=$4::jsonb,updated_by=$5,updated_at=clock_timestamp() WHERE workspace_id=$1 AND project_id=$2 AND component_key=$3",[w,award.project,key,JSON.stringify({...work.plan,steps}),user]);
   }
   await c.query(`INSERT INTO public.award_material_revisions(workspace_id,estimate_id,seq,component,reason,sku,line,actor)
     VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,[w,e,seq,component,reason,m.sku,JSON.stringify(line),user]);
   await c.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
    VALUES($1,$2,$3,'estimate','estimate.material_revision',$4::jsonb)`,[w,user,e,JSON.stringify({seq,component,project:award.project,reason,sku:m.sku,line,costs})]);
   return {seq};
  });
  return NextResponse.json(result,{headers:{"Cache-Control":"no-store"}});
 }catch(e){
  if(e instanceof CatalogError||e instanceof TransactionAccessError)return NextResponse.json({error:e.message},{status:e.status});
  console.error("Material revision failed",e);
  return NextResponse.json({error:"Could not process the revision. Refresh and check migration 065."},{status:500});
 }
}
export function GET(req:NextRequest){return handle(req,false)}
export function POST(req:NextRequest){return handle(req,true)}

// OPOSSUM post-award materials 065
