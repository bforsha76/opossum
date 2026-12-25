import {materialSelectionQuery} from "@/lib/inventory/materialSelectionQuery";
import {NextRequest,NextResponse} from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
import { idPattern } from "@/lib/projects/materialRequirements";
import { purchasingEditors, purchasingReaders } from "@/lib/suppliers/purchaseOrders";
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
function clean(value:unknown){
 const x=value as Record<string,unknown>;
 if(!x||x.estimatedMaterial!==true||Number(x.quantity??0)!==0||Number(x.reorderLevel??0)!==0||x.location)
   throw new CatalogError("Only estimate materials without stock can be shared.");
 const cost=x.unitCost;
 if(typeof cost!=="number"||!Number.isFinite(cost)||cost<0||cost>999999999.999999||Number(cost.toFixed(6))!==cost)
   throw new CatalogError("Use a nonnegative cost with at most six decimal places.");
 const h=x.hardwood as Record<string,unknown>|undefined;
 const hardwood=h?{species:field(h.species,100),customSpecies:field(h.customSpecies,150,true),thickness:field(h.thickness,16),grade:field(h.grade,50),cut:field(h.cut,50)}:null;
 const id=uuid(x.id);
 const sku=field(x.sku,80,true).toUpperCase()||"MAT-"+id.split("-").join("").toUpperCase();
 return {id,sku:field(sku,80),name:field(x.name,200),category:field(x.category,80),unit:field(x.unit,40),
  cost,supplier:field(x.supplier,300,true),notes:field(x.notes,10000,true),hardwood};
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
   await requireTransactionAccess(c,{workspaceId:w,userId:user,sessionId:session.id,allowedRoles:write?purchasingEditors:purchasingReaders});
   if(write){
    const action=body.action;
    if(!["create","edit","import","archive","restore"].includes(action))throw new CatalogError("Invalid catalog change.");
    const batch:unknown[]=body.items;
    if(!Array.isArray(batch)||!batch.length||batch.length>(action==="import"?250:1))throw new CatalogError("Select up to 250 materials per import.");
    for(const raw of batch){
     const item=raw as Record<string,unknown>;
     const id=uuid(item?.id);
     const rev=item.revision;
     if(action==="archive"||action==="restore"){
      const changed=await c.query(`UPDATE public.estimate_material_catalog SET archived_at=CASE WHEN $4 THEN clock_timestamp() ELSE NULL END,
        updated_by=$5,updated_at=clock_timestamp(),revision=revision+1 WHERE workspace_id=$1 AND id=$2 AND revision=$3
        AND (archived_at IS NULL)=$4`,[w,id,rev,action==="archive",user]);
      if(!changed.rowCount)throw new CatalogError("Material changed. Refresh and retry.",409);
     }else{
      const x=clean(raw);
      const args=[w,id,x.sku,x.name,x.category,x.unit,x.cost,x.supplier,x.notes,x.hardwood,user];
      if(action==="edit"){
       const changed=await c.query(`UPDATE public.estimate_material_catalog SET name=$4,category=$5,unit_cost=$7,supplier=$8,notes=$9,
         hardwood=$10,updated_by=$11,updated_at=clock_timestamp(),revision=revision+1
         WHERE workspace_id=$1 AND id=$2 AND sku=$3 AND unit=$6 AND archived_at IS NULL AND revision=$12`,[...args,rev]);
       if(!changed.rowCount)throw new CatalogError("Refresh and reopen this item. Use a new material for a different SKU or unit.",409);
      }else{
       const created=await c.query(`INSERT INTO public.estimate_material_catalog(workspace_id,id,sku,name,category,unit,unit_cost,supplier,notes,hardwood,updated_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,args);
       if(!created.rowCount)throw new CatalogError("Duplicate SKU or ID for "+x.sku+". Nothing in this batch was saved. Refresh and review existing materials.",409);
      }
     }
     await c.query(`INSERT INTO public.estimate_material_history(workspace_id,material_id,revision,action,actor,snapshot)
       SELECT workspace_id,id,revision,$3,$4,to_jsonb(m) FROM public.estimate_material_catalog m WHERE workspace_id=$1 AND id=$2`,[w,id,action,user]);
    }
   }
   const rows=await c.query(`SELECT id,sku,name,category,unit,unit_cost::float8 AS "unitCost",supplier,notes,hardwood,revision,
     created_at AS "createdAt",updated_at AS "updatedAt",archived_at IS NOT NULL AS archived
     FROM public.estimate_material_catalog WHERE workspace_id=$1 ORDER BY lower(name),sku`,[w]);
   const choices=(await c.query(materialSelectionQuery,[w])).rows;
   return {workspaceId:w,choices,manage:["owner","admin"].includes(current.access.role),items:rows.rows};
  });
  return NextResponse.json(result,{headers:{"Cache-Control":"no-store"}});
 }catch(e){
  if(e instanceof CatalogError||e instanceof TransactionAccessError)return NextResponse.json({error:e.message},{status:e.status});
  console.error("Shared materials",e);
  return NextResponse.json({error:"Could not access the shared catalog. Verify migrations 063 and 077."},{status:500});
 }
}
export function GET(req:NextRequest){return handle(req,false)}
export function POST(req:NextRequest){return handle(req,true)}

// Workspace material catalog 063
