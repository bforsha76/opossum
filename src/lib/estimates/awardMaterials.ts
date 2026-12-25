import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const norm = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";
type Catalog = {
  id:string; name:string; sku:string; unit:string; price:string; revision:number;
  state:string; linked:string|null; candidate:string|null; hardwood:boolean;
  categoryCount:number; unitCount:number; duplicateName:boolean;
};
type Stock = { id:string; name:string; unitCode:string; unitName:string; active:boolean };
export type AwardMaterial = {
  line:string; name:string; unit:string; sourceId:string|null;
  action:"reuse"|"register"|"review"; itemId?:string; catalogRevision?:number;
  sku?:string; price?:string; reason?:string;
};
export type AwardMaterialPlan = {
  materials:AwardMaterial[]; locations:{id:string;name:string}[]; token:string;
};

export function resolveAwardMaterials(lines:unknown, catalog:Catalog[], stock:Stock[]):AwardMaterial[] {
  const catalogs=new Map(catalog.map(x=>[x.id,x]));
  const items=new Map(stock.map(x=>[x.id,x]));
  const output:AwardMaterial[]=[];
  if(!Array.isArray(lines))throw new Error("Saved revision has invalid material lines.");
  const resolve=(part:Record<string,unknown>,line:string) => {
    const sourceId=norm(part.sourceInventoryItemId)||null;
    const entry:AwardMaterial={line,name:String(part.description??""),unit:String(part.unit??""),sourceId,action:"review"};
    output.push(entry);
    const review=(reason:string)=>{entry.reason=reason;};
    if(!sourceId||!uuid.test(sourceId))return review("Choose a registered or catalog material in a saved revision.");
    const c=catalogs.get(sourceId),s=items.get(sourceId);
    if(c&&s&&c.linked!==s.id)return review("Material identity is ambiguous.");
    if(c){
      entry.sku=c.sku;
      if(norm(c.name)!==norm(entry.name)||norm(c.unit)!==norm(entry.unit))return review("Saved material name or unit differs from catalog.");
      if(c.linked){
        if(c.state==="eligible"&&c.linked===c.candidate){
          entry.action="reuse";entry.itemId=c.linked;return;
        }
        return review("Permanent material link requires review.");
      }
      if(c.state!=="catalog_only")return review(c.state==="eligible"?"Existing candidate needs identity review.":c.state.replaceAll("_"," "));
      if(c.hardwood||c.categoryCount!==1||c.unitCount!==1||c.duplicateName)return review("Specialized material, duplicate name, or category/unit configuration requires review.");
      entry.action="register";entry.catalogRevision=c.revision;entry.price=c.price;return;
    }
    if(!s)return review("Material source is unavailable in this workspace.");
    if(!s.active||![s.unitCode,s.unitName].map(norm).includes(norm(entry.unit)))return review("Inventory item or measurement unit is unavailable.");
    entry.action="reuse";entry.itemId=s.id;
  };
  lines.forEach((line,i)=>{
    const key=String(i+1);
    if(!line||typeof line!=="object"||typeof line.category!=="string")throw new Error("Invalid saved revision line.");
    if(line.category!=="material")return;
    if(line.group!=null){
      if(!Array.isArray(line.group.parts)||!line.group.parts.length||line.group.parts.some((p:unknown)=>!p||typeof p!=="object"||!("category" in p)||p.category!=="material"||("group" in p&&p.group!=null)))throw new Error("Invalid saved material group.");
      line.group.parts.forEach((part:Record<string,unknown>,j:number)=>resolve(part,key+"."+(j+1)));
    } else resolve(line,key);
  });
  return output;
}

export async function planAwardMaterials(client:PoolClient, workspaceId:string, lines:unknown, lockInventory=false):Promise<AwardMaterialPlan>{
  const catalog=(await client.query<Catalog>(`
    SELECT v.catalog_id id,c.name,c.sku,c.unit,c.unit_cost::text price,c.revision,
      v.candidate_status state,l.inventory_item_id linked,v.candidate_inventory_id candidate,c.hardwood IS NOT NULL hardwood,
      (SELECT count(*)::int FROM public.inventory_categories g WHERE g.workspace_id=c.workspace_id AND g.archived_at IS NULL AND lower(btrim(g.name))=lower(btrim(c.category))) AS "categoryCount",
      (SELECT count(*)::int FROM public.inventory_units u WHERE u.workspace_id=c.workspace_id AND u.archived_at IS NULL AND lower(btrim(c.unit)) IN(lower(btrim(u.code)),lower(btrim(u.name)))) AS "unitCount",
      EXISTS(SELECT FROM public.estimate_material_catalog x WHERE x.workspace_id=c.workspace_id AND x.id<>c.id AND x.archived_at IS NULL
        AND lower(btrim(regexp_replace(x.name,'[[:space:]]+',' ','g')))=lower(btrim(regexp_replace(c.name,'[[:space:]]+',' ','g')))) AS "duplicateName"
    FROM public.material_identity_candidates v JOIN public.estimate_material_catalog c ON (c.workspace_id,c.id)=(v.workspace_id,v.catalog_id)
    LEFT JOIN public.material_identity_links l ON (l.workspace_id,l.catalog_id)=(v.workspace_id,v.catalog_id)
    WHERE v.workspace_id=$1 ORDER BY c.id`,[workspaceId])).rows;
  const stock=(await client.query<Stock>(`
    SELECT i.record_id id,i.name,u.code AS "unitCode",u.name AS "unitName",
      (r.lifecycle_status='active' AND u.archived_at IS NULL AND g.archived_at IS NULL) active
    FROM public.inventory_items i JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
    JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
    JOIN public.inventory_categories g ON (g.workspace_id,g.id)=(i.workspace_id,i.category_id)
    WHERE i.workspace_id=$1 ${lockInventory?"FOR SHARE OF r":""}`,[workspaceId])).rows;
  const materials=resolveAwardMaterials(lines,catalog,stock);
  const locations=materials.some(x=>x.action==="register")?(await client.query<{id:string;name:string}>(`
    SELECT l.id,w.name || ' / ' || l.name AS name FROM public.inventory_locations l
    JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
    WHERE l.workspace_id=$1 AND l.archived_at IS NULL AND w.archived_at IS NULL ORDER BY w.name,l.name,l.id`,[workspaceId])).rows:[];
  const token=createHash("sha256").update(JSON.stringify({workspaceId,materials,locations})).digest("hex");
  return {materials,locations,token};
}

export async function linkAwardMaterials(client:PoolClient, workspaceId:string, estimateId:string,
  actor:string, session:string, plan:AwardMaterialPlan, locations:Record<string,string>){
  const ids=new Map<string,string>();
  const unique=Array.from(new Map(plan.materials.filter(x=>x.action==="register").map(x=>[x.sourceId!,x])).values()).sort((a,b)=>a.sourceId!.localeCompare(b.sourceId!));
  for(const row of unique){
    const {rows:[result]}=await client.query<{id:string}>(
      "SELECT public.register_award_material($1,$2,$3,$4,$5,$6,$7) id",
      [workspaceId,estimateId,row.sourceId,actor,session,locations[row.sourceId!],row.catalogRevision]);
    ids.set(row.sourceId!,result.id);
  }
  for(const row of plan.materials){
    const item=row.action==="reuse"?row.itemId:row.action==="register"?ids.get(row.sourceId!):null;
    if(!item)throw new Error("Award material did not resolve.");
    await client.query(`INSERT INTO public.project_material_matches(workspace_id,estimate_id,line_key,item_id,matched_by)
      VALUES($1,$2,$3,$4,$5)`,[workspaceId,estimateId,row.line,item,actor]);
  }
  return {registered:ids.size,matched:plan.materials.length};
}
