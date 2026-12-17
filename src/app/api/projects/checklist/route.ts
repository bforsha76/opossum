import { loadJobs } from "@/lib/maker/load";
import { change } from "@/lib/maker/work";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { display, idPattern, quantity, readRequirements, matchCatalogItems, zero } from "@/lib/projects/materialRequirements";
import { purchasingEditors, purchasingReaders } from "@/lib/suppliers/purchaseOrders";

class PurchaseError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

type Input = Record<string, unknown>;

function object(value: unknown): Input {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PurchaseError("Invalid purchase request.");
  return value as Input;
}

async function sessionForPurchase() {
  const token = await getSessionCookie();
  const session = token ? await validateSession(token) : null;
  if (!session) throw new PurchaseError("Please sign in.", 401);
  return session;
}

function hasPurchaseOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin === request.nextUrl.origin) return true;
  if (process.env.NODE_ENV !== "development") return false;
  const { protocol, hostname, port } = request.nextUrl;
  if (hostname !== "localhost" && hostname !== "127.0.0.1") return false;
  const alternate = hostname === "localhost" ? "127.0.0.1" : "localhost";
  return origin === `${protocol}//${alternate}${port ? `:${port}` : ""}`;
}

function failure(error: unknown) {
  if (error instanceof PurchaseError || error instanceof TransactionAccessError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  const code = (error as { code?: string } | null)?.code;
  if (code === "P0041") return NextResponse.json({ error: "Stock changed while reserving the delivery. The receipt was rolled back." }, { status: 409 });
  if (code === "23505" || code === "40001" || code === "40P01") {
    return NextResponse.json({ error: "A record already exists or changed. Reload and try again." }, { status: 409 });
  }
  if (code === "22023" || code === "23514" || code === "23503") {
    return NextResponse.json({ error: "Check the current inventory item, unit, location, and quantity." }, { status: 422 });
  }
  console.error("Purchasing request failed", error);
  return NextResponse.json({ error: "Purchasing could not complete this request." }, { status: 500 });
}

import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { materialPriceUnit } from "@/lib/suppliers/priceBook";
import { readMaterialCloseout } from "@/lib/projects/materialCloseout";

function id(x:unknown) {
  if(typeof x!=="string" || !idPattern.test(x)) throw new PurchaseError("Invalid record.");
  return x.toLowerCase();
}
function fingerprint(x:unknown) { return createHash("sha256").update(JSON.stringify(x)).digest("hex"); }

async function board(c:PoolClient,w:string,onlyProject?:string) {
  const cards=(await c.query(`
    SELECT p.record_id id,p.name,p.reference_number ref,p.workflow_stage stage,p.board_release released,
      (SELECT count(*)::int FROM public.purchase_orders po
        WHERE po.workspace_id=p.workspace_id AND po.project_id=p.record_id AND po.status='ordered') awaiting,
      (SELECT count(*)::int FROM public.purchase_orders po
        WHERE po.workspace_id=p.workspace_id AND po.project_id=p.record_id AND po.status='received') received,
      (SELECT jsonb_agg(jsonb_build_object('id',t.record_id,'step',(CASE t.board_step WHEN 8 THEN 9 WHEN 9 THEN 8 ELSE t.board_step END),'title',t.title,
        'done',t.status='completed') ORDER BY (CASE t.board_step WHEN 8 THEN 9 WHEN 9 THEN 8 ELSE t.board_step END))
       FROM public.tasks t WHERE t.workspace_id=p.workspace_id AND t.project_record_id=p.record_id AND t.board_step IS NOT NULL) tasks,
      (SELECT jsonb_agg(jsonb_build_object('key',m.board_lane,'name',m.name,'weight',m.board_weight,'percent',CASE WHEN m.board_lane='review' THEN
          (SELECT coalesce(round(100.0*count(*) FILTER(WHERE z.status='completed')/nullif(count(*),0),3),0)
           FROM public.project_milestone_tasks k JOIN public.tasks z ON (z.workspace_id,z.record_id)=(k.workspace_id,k.task_record_id)
           WHERE k.workspace_id=m.workspace_id AND k.milestone_record_id=m.record_id)
          ELSE m.board_percent END)
          ORDER BY m.sort_order) FROM public.project_milestones m
       WHERE m.workspace_id=p.workspace_id AND m.project_record_id=p.record_id AND m.board_lane IS NOT NULL) milestones
    FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
    WHERE p.workspace_id=$1 AND r.lifecycle_status='active' AND p.workflow_stage<>'completed' AND p.status NOT IN ('completed','cancelled')
      AND ($2::uuid IS NULL OR p.record_id=$2)
    ORDER BY p.reference_number`,[w,onlyProject??null])).rows;
  const jobs=await loadJobs(c,w,cards.filter(p=>p.released).map(p=>p.id));
  for(const card of cards){
    const job=jobs.find(j=>j.id===card.id);
    if(job)card.milestones=[...(card.milestones??[]),{key:"maker",name:job.percent===null?"Maker (hours pending)":"Maker",weight:50,percent:job.percent??0}];
  }
  if(onlyProject) return cards.map(p=>({...p,tasks:p.tasks??[],milestones:p.milestones??[],drafts:[],token:""}));
  const orders=(await c.query(`
    SELECT o.project_id project,o.id,o.number::text num,s.name supplier,l.item_name item,l.ordered_quantity::text qty,
      l.unit_name unit,l.unit_cost::text cost,l.item_id itemid,l.unit_id unitid,o.board_generated generated
    FROM public.purchase_orders o JOIN public.purchase_order_lines l ON (l.workspace_id,l.order_id)=(o.workspace_id,o.id)
    JOIN public.procurement_suppliers s ON (s.workspace_id,s.id)=(o.workspace_id,o.supplier_id)
    WHERE o.workspace_id=$1 AND o.project_id IS NOT NULL AND o.status='draft' ORDER BY o.number,l.item_id`,[w])).rows;
  return cards.map(p=>{
    const drafts=orders.filter(o=>o.project===p.id);
    return {...p,tasks:p.tasks??[],milestones:p.milestones??[],drafts,token:fingerprint(drafts)};
  });
}

async function prepare(c:PoolClient,w:string,p:string,user:string,generate:boolean) {
  const {materials}=await readRequirements(c,w,p);
  const {rows}=await readMaterialCloseout(c,w,p);
  const drafts=(await c.query(`SELECT l.item_id, l.ordered_quantity::text qty,l.unit_id,o.board_generated generated
    FROM public.purchase_orders o JOIN public.purchase_order_lines l ON (l.workspace_id,l.order_id)=(o.workspace_id,o.id)
    WHERE o.workspace_id=$1 AND o.project_id=$2 AND o.status='draft'`,[w,p])).rows;
  if(drafts.some(d=>!materials.has(d.item_id))) throw new PurchaseError("Resolve unrelated drafts in Vendors first.");
  const groups=new Map<string,string>();
  for(const m of Array.from(materials.values()).sort((a,b)=>a.key.localeCompare(b.key))){
    if(m.status!=="matched") throw new PurchaseError("Match "+m.name+" to a live item with the same unit first.");
    const x=rows.find(r=>r.itemId===m.key);
    const held=x?quantity(x.reserved)+quantity(x.issued)-quantity(x.returned)+quantity(x.open):zero;
    let need=m.required-held;
    const item=(await c.query("SELECT sku,unit_id FROM public.inventory_items WHERE workspace_id=$1 AND record_id=$2",[w,m.key])).rows[0];
    const pending=drafts.filter(d=>d.item_id===m.key);
    if(pending.some(d=>d.unit_id!==item.unit_id)) throw new PurchaseError("Replace the draft with the outdated unit.");
    const ordered=pending.reduce<bigint>((n,d)=>n+quantity(d.qty),zero);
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
        if(take>zero && generate) await c.query(`INSERT INTO public.project_material_reservations
          (workspace_id,id,project_id,item_id,location_id,quantity,reserved_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [w,randomUUID(),p,m.key,bin.id,display(take),user]);
        if(take>zero && !generate) throw new PurchaseError("Stock changed. Recheck materials before release.");
        need-=take;
      }
    }
    if(ordered>zero && ordered>need) throw new PurchaseError("Draft quantity exceeds the shortage for "+m.name+". Cancel the excess draft in Vendors and recheck.");
    need-=ordered;
    if(need<=zero) continue;
    if(!generate) throw new PurchaseError("Requirements changed. Recheck materials.");
    const offers=(await c.query(`SELECT * FROM (SELECT DISTINCT ON (supplier_id) supplier_id,unit_price,valid_through,effective_on
      FROM public.eligible_supplier_quotes WHERE workspace_id=$1 AND material_sku=upper(trim($2)) AND unit_key=$3
      AND effective_on<=current_date ORDER BY supplier_id,effective_on DESC,recorded_at DESC,id) q
      WHERE coalesce(valid_through,effective_on+30)>=current_date AND unit_price>0 ORDER BY unit_price,supplier_id`,
      [w,item.sku,materialPriceUnit(m.unit)])).rows;
    if(!offers.length) throw new PurchaseError("Add a current vendor price for "+m.name+" ("+item.sku+", "+m.unit+") or prepare its draft in Vendors.");
    const {supplier_id:s,unit_price:price}=offers[0];
    let order=groups.get(s);
    if(!order){
      order=randomUUID();
      await c.query(`INSERT INTO public.purchase_orders(workspace_id,id,supplier_id,created_by,project_id,board_generated,notes)
        VALUES($1,$2,$3,$4,$5,true,'Projects checklist · review before release')`,[w,order,s,user,p]);
      groups.set(s,order);
    }
    await c.query(`INSERT INTO public.purchase_order_lines(workspace_id,order_id,item_id,item_name,unit_id,unit_name,ordered_quantity,unit_cost)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[w,order,m.key,m.name,item.unit_id,m.unit,display(need),price]);
    await c.query(`INSERT INTO public.purchase_order_line_jobs(workspace_id,order_id,item_id,project_id,project_reference,project_name)
      SELECT workspace_id,$2,$3,record_id,reference_number,name FROM public.projects WHERE workspace_id=$1 AND record_id=$4`,[w,order,m.key,p]);
  }
}

async function handle(request:NextRequest,write:boolean){
 try{
  if(write&&!hasPurchaseOrigin(request)) throw new PurchaseError("Invalid origin.",403);
  const session=await sessionForPurchase();
  const input:Input=write?object(await request.json().catch(()=>null)):{workspaceId:request.nextUrl.searchParams.get("workspaceId")};
  const w=id(input.workspaceId),user=session.user.id;
  const data=await withTransaction(async c=>{
    await requireTransactionAccess(c,{workspaceId:w,userId:user,sessionId:session.id,allowedRoles:write?purchasingEditors:purchasingReaders});
    if(request.nextUrl.searchParams.get("view")==="routing"){
      const project=id(write?input.projectId:request.nextUrl.searchParams.get("projectId"));
      const eligible=await c.query(`SELECT p.record_id FROM public.projects p
        JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
        WHERE p.workspace_id=$1 AND p.record_id=$2 AND p.workflow_stage='design'
        AND p.board_release IS NULL AND r.lifecycle_status='active'
        AND p.status NOT IN ('completed','cancelled','on_hold') `+(write?"FOR UPDATE OF p FOR SHARE OF r":""),[w,project]);
      if(!eligible.rowCount)throw new PurchaseError("Routing is available only in Engineer for active projects.",409);
      const [job]=await loadJobs(c,w,[project],true);
      if(!job&&!write)return {noAward:true};
      if(!job||job.parts.some(p=>p.completed))throw new PurchaseError("Refresh the project before routing.",409);
      if(!write)return job;
      const routes=input.routes;
      if(input.operation!=="plan"||input.version!==job.token||!Array.isArray(routes)||routes.length!==job.parts.length)
        throw new PurchaseError("The project changed. Reopen production routing.",409);
      for(const [i,part] of job.parts.entries()){
        const row=object(routes[i]);
        if(row.key!==part.key)throw new PurchaseError("Refresh components.",409);
        let plan:typeof part.plan;
        try{plan=change(job.parts,part,"plan",row.plan).plan;}
        catch(e){throw new PurchaseError(part.name+" — "+(e instanceof Error?e.message:"Check operations."),409);}
        if(!part.materialSources?.length&&plan.steps.some(s=>s.name==="Pull materials"))
          throw new PurchaseError("Remove Pull materials from "+part.name+". It has no material lines.",409);
        if(part.revision&&JSON.stringify(part.plan.steps.map(s=>[s.cell,s.name]))===JSON.stringify(plan.steps.map(s=>[s.cell,s.name]))&&part.plan.hours===plan.hours)continue;
        const result=await c.query(`INSERT INTO public.maker_component_work AS existing
          (workspace_id,project_id,component_key,revision,plan,completed,updated_by)
          VALUES ($1,$2,$3,$4,$5::jsonb,0,$6)
          ON CONFLICT(workspace_id,project_id,component_key) DO UPDATE SET
          plan=excluded.plan,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=clock_timestamp()
          WHERE existing.completed=0 AND existing.revision=excluded.revision-1`,
          [w,project,part.key,part.revision+1,JSON.stringify(plan),user]);
        if(!result.rowCount)throw new PurchaseError("Route changed. Reopen routing.",409);
        await c.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
          VALUES($1,$2,$3,'projects','project.maker_work',$4::jsonb)`,[w,user,project,JSON.stringify({
          component:part.key,operation:"plan",source:"engineering",revision:part.revision+1,completed:0,plan})]);
      }
      return (await loadJobs(c,w,[project],true))[0];
    }
    if(request.nextUrl.searchParams.get("view")==="maker"){
      if(!write){
        const released=await c.query<{id:string}>(
          "SELECT record_id id FROM public.projects WHERE workspace_id=$1 AND board_release IS NOT NULL",[w]);
        return loadJobs(c,w,released.rows.map(row=>row.id));
      }
      const project=id(input.projectId);
      const lock=await c.query(`SELECT p.status FROM public.projects p
        JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
        WHERE p.workspace_id=$1 AND p.record_id=$2 AND p.board_release IS NOT NULL
          AND r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled','on_hold')
        FOR UPDATE OF p FOR SHARE OF r`,[w,project]);
      if(!lock.rowCount)throw new PurchaseError("This project is unavailable or on hold.",409);
      const [job]=await loadJobs(c,w,[project]);
      const part=job?.parts.find(p=>p.key===input.component);
      if(!job||!part||input.version!==job.token)throw new PurchaseError("The production plan changed. Refresh Maker and try again.",409);
      if(input.operation==="complete" && part.plan.steps[part.completed]?.name==="Pull materials"){
        const sources=new Set(part.materialSources??[]);
        if(!sources.size)throw new PurchaseError("No awarded material lines for this component. Review its route before continuing.",409);
        await c.query("SELECT id FROM public.project_material_reservations WHERE workspace_id=$1 AND project_id=$2 ORDER BY id FOR UPDATE",[w,project]);
        const {materials}=await readRequirements(c,w,project);
        const {rows}=await readMaterialCloseout(c,w,project);
        const found=new Set<string>();
        const missing:string[]=[];
        for(const m of Array.from(materials.values())){
          const ids=m.sources.map(s=>s.estimateId+":"+s.revision+":"+String(s.line).split(".")[0]).filter(k=>sources.has(k));
          if(!ids.length)continue;
          ids.forEach(k=>found.add(k));
          if(m.status!=="matched"){missing.push(m.name+" needs an inventory match");continue;}
          const r=rows.find(x=>x.itemId===m.key);
          const net=r?quantity(r.issued)-quantity(r.returned):zero;
          if(net<m.required)missing.push(m.name+" needs "+display(m.required-net)+" "+m.unit+" more for this project");
        }
        if(found.size!==sources.size)throw new PurchaseError("Cannot verify all awarded material lines. Check Material Requirements.",409);
        if(missing.length)throw new PurchaseError("Pull materials remains open. "+missing.join(". "),409);
      }
      let updated:typeof part;
      try{updated=change(job.parts,part,input.operation,input.plan);}
      catch(e){throw new PurchaseError(e instanceof Error?e.message:"Invalid production action.",409);}
      await c.query(`INSERT INTO public.maker_component_work
        (workspace_id,project_id,component_key,revision,plan,completed,updated_by)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)
        ON CONFLICT(workspace_id,project_id,component_key) DO UPDATE
        SET revision=excluded.revision,plan=excluded.plan,completed=excluded.completed,
            updated_by=excluded.updated_by,updated_at=clock_timestamp()`,
        [w,project,part.key,part.revision+1,JSON.stringify(updated.plan),updated.completed,user]);
      await c.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
        VALUES($1,$2,$3,'projects','project.maker_work',$4::jsonb)`,[w,user,project,JSON.stringify({
          component:part.key,operation:input.operation,revision:part.revision+1,completed:updated.completed,
          step:input.operation==="plan"?null:part.plan.steps[Math.min(part.completed,updated.completed)],
          plan:input.operation==="plan"?updated.plan:undefined
        })]);
      return (await loadJobs(c,w,[project]))[0];
    }
    if(!write){
      const selected=request.nextUrl.searchParams.get("projectId");
      return board(c,w,selected===null?undefined:id(selected));
    }
    const p=id(input.projectId);
    const project=(await c.query(`SELECT p.workflow_stage stage,p.board_review reviewed,p.board_release released FROM public.projects p
      JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
      WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled')
      FOR UPDATE OF p FOR SHARE OF r`,[w,p])).rows[0];
    if(!project || project.released || !['planning','design','execution','review'].includes(project.stage)) throw new PurchaseError("Reload this project.",409);
    const tasks=(await c.query(`SELECT t.record_id id,(CASE t.board_step WHEN 8 THEN 9 WHEN 9 THEN 8 ELSE t.board_step END) step,t.status FROM public.tasks t
      JOIN public.opossum_records r ON (r.workspace_id,r.id)=(t.workspace_id,t.record_id)
      WHERE t.workspace_id=$1 AND t.project_record_id=$2 AND t.board_step IS NOT NULL AND r.lifecycle_status='active'
      ORDER BY (CASE t.board_step WHEN 8 THEN 9 WHEN 9 THEN 8 ELSE t.board_step END) FOR UPDATE OF t`,[w,p])).rows;
    const next=tasks.find(t=>t.status!=="completed");
    if(tasks.length!==11 || !next) throw new PurchaseError("Check project workflow tasks.",409);
    if(input.undo===true){
      const target=tasks.find(t=>t.id===id(input.taskId));
      if(project.released || !target || target.status!=="completed" || target.step>=11 ||
          next.id!==input.expectedNext || project.stage!==input.expectedStage){
        throw new PurchaseError("The checklist changed. Refresh before reopening tasks.",409);
      }
      const reopen=tasks.filter(t=>t.step>=target.step && t.status==="completed").reverse();
      await c.query("SELECT set_config('opossum.board_action','yes',true)");
      await c.query("UPDATE public.projects SET board_review=NULL,updated_at=now() WHERE workspace_id=$1 AND record_id=$2",[w,p]);
      let stage=project.stage;
      for(const task of reopen){
        const lane=task.step===1?"planning":task.step<=8?"design":"execution";
        if(lane!==stage){
          await c.query("UPDATE public.projects SET workflow_stage=$3,updated_at=now() WHERE workspace_id=$1 AND record_id=$2",[w,p,lane]);
          stage=lane;
        }
        await c.query(`UPDATE public.tasks SET status='not_started',completed_at=NULL,updated_at=now(),
          description=CASE WHEN board_step=5 AND description='No revisions requested' THEN 'Project workflow' ELSE description END
          WHERE workspace_id=$1 AND project_record_id=$2 AND record_id=$3`,[w,p,task.id]);
      }
      await c.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
        VALUES($1,$2,$3,'projects','project.checklist_reopened',$4::jsonb)`,
        [w,user,p,JSON.stringify({from:project.stage,to:stage,reopened:reopen.map(t=>t.id)})]);
      return board(c,w);
    }
    const reset=input.recheck===true && next.step>=10;
    const placing=input.placeOrders===true;
    if(placing&&(reset||next.step!==10||input.expectedStage!=="execution"||project.stage!=="execution"))
      throw new PurchaseError("Open the Purchase card and review its drafts first.",409);
    if(next.id!==id(input.taskId)) throw new PurchaseError("Task changed. Refresh the board.",409);
    await c.query("SELECT set_config('opossum.board_action','yes',true)");
    if(next.step===7||next.step===8){
      if(project.stage!=="design")throw new PurchaseError("Refresh Engineering.",409);
      const [routing]=await loadJobs(c,w,[p],true);
      if(routing&&routing.parts.some(part=>!part.revision||!part.plan.steps.length||!(part.plan.hours>0)))
        throw new PurchaseError("Open Production routing and approve every component before continuing.",409);
    }
    if(next.step===8){
      if(project.stage!=="design"||input.expectedStage!=="design")throw new PurchaseError("Refresh Engineering before matching.",409);
      const added=await matchCatalogItems(c,w,p,user);
      const {materials}=await readRequirements(c,w,p);
      const pending=Array.from(materials.values()).filter(m=>m.status!=="matched");
      if(pending.length){
        const list=pending.slice(0,4).map(m=>m.name+" ("+m.unit+")").join(", ");
        return {materialReview:(added?added+" new match(es) saved. ":"")+"Open materials to review "+pending.length+" remaining line(s) — "+list+(pending.length>4?" …":"")+". Then check Match materials again."};
      }
    }
    if(next.step>=9){
      if(project.stage!==(next.step===11?"review":"execution")) throw new PurchaseError("Refresh the project before continuing.",409);
      if(next.step===11 && input.expectedStage!=="review") throw new PurchaseError("Open Review to confirm the handoff.",409);
      await c.query("SELECT id FROM public.purchase_orders WHERE workspace_id=$1 AND project_id=$2 ORDER BY id FOR UPDATE",[w,p]);
      await prepare(c,w,p,user,next.step===9||reset);
      if(reset){
        await c.query("UPDATE public.projects SET board_review=NULL,workflow_stage='execution',updated_at=now() WHERE workspace_id=$1 AND record_id=$2",[w,p]);
        await c.query("UPDATE public.tasks SET status='not_started',completed_at=NULL,updated_at=now() WHERE workspace_id=$1 AND project_record_id=$2 AND board_step=10",[w,p]);
        return board(c,w);
      }
      if(next.step>=10){
        const card=(await board(c,w)).find(a=>a.id===p);
        if(!card||card.token!==input.token) throw new PurchaseError("Drafts changed. Refresh and review again.",409);
        if(card.drafts.some((d:{cost:string|null})=>d.cost===null)) throw new PurchaseError("Replace unpriced drafts in Vendors before release.");
        if(placing){
          const ids=Array.from(new Set<string>(card.drafts.map((d:{id:string})=>d.id)));
          if(!ids.length||input.reviewedCount!==ids.length)throw new PurchaseError("Draft list changed. Refresh Purchase.",409);
          const ordered=await c.query(`UPDATE public.purchase_orders
            SET status='ordered',ordered_at=now()
            WHERE workspace_id=$1 AND project_id=$2 AND status='draft' AND id=ANY($3::uuid[])
            RETURNING id`,[w,p,ids]);
          if(ordered.rowCount!==ids.length)throw new PurchaseError("Orders changed. Refresh Purchase.",409);
          await c.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
            VALUES($1,$2,$3,'projects','project.purchase_orders_placed',$4::jsonb)`,
            [w,user,p,JSON.stringify({orderIds:ids,reviewed:card.token})]);
          return board(c,w);
        }
        if(card.drafts.length)throw new PurchaseError("Review the draft orders in Purchase and mark them ordered first.",409);
        if(card.awaiting>0)throw new PurchaseError("Receive the outstanding orders in Suppliers before sending this project to Review.",409);
        if(next.step===10){
          await c.query("UPDATE public.projects SET board_review=$3 WHERE workspace_id=$1 AND record_id=$2",[w,p,card.token]);
        }else{
          if(project.reviewed!==card.token) throw new PurchaseError("Recheck materials and review the changed orders first.",409);
          // Handoff only releases production.
        }
      }
    }
    await c.query(`UPDATE public.tasks SET status='completed',completed_at=now(),updated_at=now(),
      description=CASE WHEN $3::boolean THEN 'No revisions requested' ELSE description END
      WHERE workspace_id=$1 AND record_id=$2`,[w,next.id,next.step===5&&input.skip===true]);
    if(next.step===10) await c.query("UPDATE public.projects SET workflow_stage='review',updated_at=now() WHERE workspace_id=$1 AND record_id=$2",[w,p]);
    if(next.step===11) await c.query("UPDATE public.projects SET board_release=now(),updated_at=now() WHERE workspace_id=$1 AND record_id=$2",[w,p]);
    await c.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
      VALUES($1,$2,$3,'projects','project.checklist_completed',jsonb_build_object('taskId',$4::uuid,'step',$5::int,'skippedRevision',$6::boolean))`,[w,user,p,next.id,next.step,next.step===5&&input.skip===true]);
    return board(c,w);
  });
  if(data&&typeof data==="object"&&"materialReview" in data)
    return NextResponse.json({error:data.materialReview},{status:409,headers:{"Cache-Control":"no-store"}});
  return NextResponse.json(data,{headers:{"Cache-Control":"no-store"}});
 }catch(e){return failure(e);}
}
export function GET(request:NextRequest){return handle(request,false);}
export function POST(request:NextRequest){return handle(request,true);}

// Maker inventory check v1
// Engineering match 062

// Engineering routing v1

// OPOSSUM order before Maker v1

// OPOSSUM engineering automatic matches v1

// OPOSSUM supplier corrections 064

// OPOSSUM Engineering handoff v2
