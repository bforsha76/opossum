import "server-only";
import type {PoolClient} from "pg";
import {randomUUID} from "node:crypto";
import {loadJobs} from "@/lib/maker/load";
import {quantity,display,readRequirements,zero} from "@/lib/projects/materialRequirements";
import {readMaterialCloseout} from "@/lib/projects/materialCloseout";
import {materialPriceUnit} from "@/lib/suppliers/priceBook";
import {routeAfterChange,type Package,type Stock,type Options} from "@/lib/changePlan";
export class PlanError extends Error{}
export async function choices(c:PoolClient,w:string,p:string,estimate:string):Promise<Options>{
 const [job]=await loadJobs(c,w,[p],false,true);
 const parts=(job?.parts??[]).filter(x=>x.key.startsWith(estimate+":")).map(({key,name})=>({key,name}));
 const stock=(await c.query<Stock>(`SELECT i.record_id id,i.name,i.sku,i.unit_id AS "unitId",u.name AS unit
 FROM public.inventory_items i JOIN public.inventory_units u ON (i.workspace_id,i.unit_id)=(u.workspace_id,u.id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
 WHERE i.workspace_id=$1 AND r.lifecycle_status='active' AND u.archived_at IS NULL AND nullif(trim(i.sku),'') IS NOT NULL
 ORDER BY i.name,i.sku`,[w])).rows;
 return {parts,stock};
}
export function normalize(d:Package|undefined,opts:Options,estimate:string):Package|null{
 if(!d)return null;
 if(!Array.isArray(d.items)||!Array.isArray(d.steps)||d.items.length>50||d.steps.length>50)throw new PlanError("Use up to 50 items and 50 operations.");
 if(!d.items.length&&!d.steps.length)return null;
 const part=opts.parts.find(x=>x.key===d.key);
 if(!part||d.estimate!==estimate)throw new PlanError("Open the originating estimate and choose its component.");
 const ids=new Set<string>();
 const items=d.items.map(x=>{
  const live=opts.stock.find(i=>i.id===x?.id);
  if(!live||live.unitId!==x.unitId||live.sku!==x.sku||ids.has(live.id))throw new PlanError("Choose each active inventory SKU once and check its unit.");
  if(typeof x.qty!=="string"||!/^\d{1,8}(\.\d{1,6})?$/.test(x.qty)||quantity(x.qty)<=zero)throw new PlanError("Enter positive additional quantities with up to six decimals.");
  ids.add(live.id);return {...live,qty:x.qty};
 });
 const names=new Set<string>();
 const steps=d.steps.map(s=>{
  const name=typeof s?.name==="string"?s.name.trim():"";
  if(!Number.isInteger(s?.cell)||s.cell<0||s.cell>4||!name||name.length>75||/[\u0000-\u001f]/.test(name)||names.has(s.cell+name.toLowerCase()))throw new PlanError("Choose distinct named operations and stations.");
  names.add(s.cell+name.toLowerCase());return {cell:s.cell,name};
 });
 return {estimate,key:part.key,component:part.name,items,steps};
}
export async function applyPlan(c:PoolClient,w:string,p:string,user:string,num:number,plan:Package){
 const args=[w,p];
 await c.query("SELECT id FROM public.purchase_orders WHERE workspace_id=$1 AND project_id=$2 ORDER BY id FOR UPDATE",args);
 await c.query("SELECT component_key FROM public.maker_component_work WHERE workspace_id=$1 AND project_id=$2 ORDER BY component_key FOR UPDATE",args);
 const [job]=await loadJobs(c,w,[p],false,true);
 const part=job?.parts.find(x=>x.key===plan.key);
 if(!job||!part||!(part.plan.hours>0))throw new PlanError("Set component hours in Engineering before applying this change.");
 if(job.parts.some(x=>x.after.includes(part.key)&&x.completed>0))throw new PlanError("Dependent work has started. Reopen it before adding operations.");
 const component=part.key.split(":").slice(2).join(":");
 const e=plan.estimate;
 let seq=Number((await c.query("SELECT coalesce(max(seq),0) n FROM public.award_material_revisions WHERE workspace_id=$1 AND estimate_id=$2",[w,e])).rows[0].n);
 const touched=new Set<string>();
 for(const m of plan.items){
  const live=await c.query(`SELECT 1 FROM public.inventory_items i JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
   JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
   WHERE i.workspace_id=$1 AND i.record_id=$2 AND i.sku=$3 AND i.unit_id=$4 AND u.name=$5 AND r.lifecycle_status='active' AND u.archived_at IS NULL FOR SHARE OF i,r,u`,[w,m.id,m.sku,m.unitId,m.unit]);
  if(!live.rowCount)throw new PlanError("Inventory identity changed. Recheck "+m.sku+".");
  const line={category:"material",sourceInventoryItemId:m.id,sourceInventoryName:m.name,description:m.name,quantity:m.qty,unit:m.unit,unitCost:"0",extendedCost:"0.00",changeOrder:num};
  await c.query(`INSERT INTO public.award_material_revisions(workspace_id,estimate_id,seq,component,reason,sku,line,actor)
   VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,[w,e,++seq,component,"CO-"+num+" · quantity only, budget in change order",m.sku,JSON.stringify(line),user]);
  touched.add(m.id);
 }
 let steps;
 try{steps=routeAfterChange(part.plan.steps,part.completed,plan,num)}catch{throw new PlanError("Review the component operation limit.")}
 const saved=await c.query(`INSERT INTO public.maker_component_work(workspace_id,project_id,component_key,revision,plan,completed,updated_by)
 VALUES($1,$2,$3,$4,$5::jsonb,$6,$7) ON CONFLICT(workspace_id,project_id,component_key) DO UPDATE
 SET revision=excluded.revision,plan=excluded.plan,updated_at=clock_timestamp(),updated_by=excluded.updated_by
 WHERE maker_component_work.revision=excluded.revision-1 AND maker_component_work.completed=excluded.completed`,
 [w,p,part.key,part.revision+1,JSON.stringify({...part.plan,steps}),part.completed,user]);
 if(saved.rowCount!==1)throw new PlanError("Maker work changed. Refresh before approval.");
 const activity:string[]=[];
 const orders=touched.size?await purchase(c,w,p,user,touched,num,activity):[];
 return {orders,activity,component:part.name,added:steps.length-part.plan.steps.length};
}
async function purchase(c:PoolClient,w:string,p:string,user:string,touched:Set<string>,num:number,activity:string[]){
  const {materials}=await readRequirements(c,w,p);
  const {rows}=await readMaterialCloseout(c,w,p);
  const drafts=(await c.query(`SELECT l.item_id, l.ordered_quantity::text qty,l.unit_id,o.board_generated generated
    FROM public.purchase_orders o JOIN public.purchase_order_lines l ON (l.workspace_id,l.order_id)=(o.workspace_id,o.id)
    WHERE o.workspace_id=$1 AND o.project_id=$2 AND o.status='draft'`,[w,p])).rows;
  for(const id of touched)if(!materials.has(id))throw new PlanError("Check inventory matching before approval.");
  const groups=new Map<string,string>();
  for(const m of Array.from(materials.values()).sort((a,b)=>a.key.localeCompare(b.key))){
    if(!touched.has(m.key))continue;
    if(m.status!=="matched") throw new PlanError("Match "+m.name+" to a live item with the same unit first.");
    const x=rows.find(r=>r.itemId===m.key);
    const held=x?quantity(x.reserved)+quantity(x.issued)-quantity(x.returned)+quantity(x.open):zero;
    let need=m.required-held;
    const item=(await c.query("SELECT sku,unit_id FROM public.inventory_items WHERE workspace_id=$1 AND record_id=$2",[w,m.key])).rows[0];
    const pending=drafts.filter(d=>d.item_id===m.key);
    if(pending.some(d=>d.unit_id!==item.unit_id)) throw new PlanError("Replace the draft with the outdated unit.");
    const ordered=pending.reduce<bigint>((n,d)=>n+quantity(d.qty),zero);
    need-=ordered;
    const shortage=need>zero?need:zero;
    if(need>zero){
      const bins=(await c.query(`SELECT DISTINCT b.location_id id FROM public.inventory_stock_balances b
        JOIN public.inventory_locations l ON (l.workspace_id,l.id)=(b.workspace_id,b.location_id)
        JOIN public.inventory_warehouses a ON (a.workspace_id,a.id)=(l.workspace_id,l.warehouse_id)
        WHERE b.workspace_id=$1 AND b.item_id=$2 AND l.archived_at IS NULL AND a.archived_at IS NULL ORDER BY id`,[w,m.key])).rows;
      for(const bin of bins){
        if(need<=zero) break;
        const args=[w,m.key,bin.id];
        await c.query("SELECT pg_advisory_xact_lock(public.inventory_reservation_stock_lock($1,$2,$3))",args);
        const free=quantity((await c.query(`SELECT greatest(0,
          (SELECT coalesce(sum(quantity),0) FROM public.inventory_stock_balances WHERE workspace_id=$1 AND item_id=$2 AND location_id=$3)
          -(SELECT coalesce(sum(quantity-issued_quantity),0) FROM public.project_material_reservations
              WHERE workspace_id=$1 AND item_id=$2 AND location_id=$3 AND released_at IS NULL))::text available`,args)).rows[0].available);
        const take=free<need?free:need;
        if(take>zero) await c.query(`INSERT INTO public.project_material_reservations
          (workspace_id,id,project_id,item_id,location_id,quantity,reserved_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [w,randomUUID(),p,m.key,bin.id,display(take),user]);
        need-=take;
      }
    }
    activity.push(m.name+" · "+Number(display(shortage-(need>zero?need:zero)))+" "+m.unit+" newly reserved · "+Number(display(need>zero?need:zero))+" to buy");
    if(need<=zero) continue;
    const offers=(await c.query(`SELECT * FROM (SELECT DISTINCT ON (supplier_id) supplier_id,unit_price,valid_through,effective_on
      FROM public.eligible_supplier_quotes WHERE workspace_id=$1 AND material_sku=upper(trim($2)) AND unit_key=$3
      AND effective_on<=current_date ORDER BY supplier_id,effective_on DESC,recorded_at DESC,id) q
      WHERE coalesce(valid_through,effective_on+30)>=current_date AND unit_price>0 ORDER BY unit_price,supplier_id`,
      [w,item.sku,materialPriceUnit(m.unit)])).rows;
    if(!offers.length) throw new PlanError("Add a current vendor price for "+m.name+" ("+item.sku+", "+m.unit+") or prepare its draft in Vendors.");
    const {supplier_id:s,unit_price:price}=offers[0];
    let order=groups.get(s);
    if(!order){
      order=randomUUID();
      const created=await c.query(`INSERT INTO public.purchase_orders(workspace_id,id,supplier_id,created_by,project_id,board_generated,notes)
        VALUES($1,$2,$3,$4,$5,true,$6) RETURNING number`,[w,order,s,user,p,"CO-"+num+" · review shortage before ordering"]);
      activity.push("Draft PO-"+String(created.rows[0].number).padStart(5,"0"));
      groups.set(s,order);
    }
    await c.query(`INSERT INTO public.purchase_order_lines(workspace_id,order_id,item_id,item_name,unit_id,unit_name,ordered_quantity,unit_cost)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[w,order,m.key,m.name,item.unit_id,m.unit,display(need),price]);
    await c.query(`INSERT INTO public.purchase_order_line_jobs(workspace_id,order_id,item_id,project_id,project_reference,project_name)
      SELECT workspace_id,$2,$3,record_id,reference_number,name FROM public.projects WHERE workspace_id=$1 AND record_id=$4`,[w,order,m.key,p]);
  }
 return Array.from(groups.values());
}

// OPOSSUM change automation 070
