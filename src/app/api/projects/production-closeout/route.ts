import {createHash} from "node:crypto";
import {loadJobs} from "@/lib/maker/load";
import {readProjectLaborCost} from "@/lib/projects/laborCost";
import {laborChanged,totals,receiptRate,type IssuePrice,type Actual,type Review,type Row} from "@/lib/maker/productionCloseout";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
import { idPattern,readRequirements } from "@/lib/projects/materialRequirements";
import { readMaterialCloseout } from "@/lib/projects/materialCloseout";

const editors = ["owner", "admin"] as const;

class CloseoutError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function readId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new CloseoutError("Choose a valid workspace and project.");
  return value.toLowerCase();
}
async function handle(request: NextRequest, writing: boolean) {
  try {
    if (writing && !hasLocalRequestOrigin(request, request.headers.get("origin"))) throw new CloseoutError("Invalid request origin.", 403);
    const token = await getSessionCookie();
    const session = token ? await validateSession(token) : null;
    if (!session) throw new CloseoutError("Please sign in.", 401);
    const body = writing ? await request.json().catch(() => null) : Object.fromEntries(request.nextUrl.searchParams);
    if (!body || typeof body !== "object") throw new CloseoutError("Invalid material closeout.");
    const workspaceId = readId(body.workspaceId);
    const projectId = readId(body.projectId);

    const result = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id,
        allowedRoles: editors,
      });
      const args=[workspaceId,projectId];
      const project=(await client.query(`SELECT p.status,p.board_release,p.project_value::text AS value
        FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
        WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'`+(writing?" FOR UPDATE OF p FOR SHARE OF r":""),args)).rows[0];
      if(!project)throw new CloseoutError("Project unavailable.",404);
      const existing=(await client.query("SELECT snapshot FROM public.knowledge_production_closeouts WHERE workspace_id=$1 AND project_id=$2",args)).rows[0];
      if(existing)return {...existing.snapshot,closed:true};
      if(!project.board_release||["completed","cancelled","on_hold"].includes(project.status))throw new CloseoutError("Choose an active project released to Maker.",409);
      if(writing){
        await client.query("SELECT id FROM public.purchase_orders WHERE workspace_id=$1 AND project_id=$2 ORDER BY id FOR UPDATE",args);
        await client.query("SELECT id FROM public.project_material_reservations WHERE workspace_id=$1 AND project_id=$2 ORDER BY id FOR UPDATE",args);
      }
      const [job]=await loadJobs(client,workspaceId,[projectId]);
      if(!job)throw new CloseoutError("Refresh Maker.",409);
      const blocks:string[]=[];
      if(job.percent!==100||!job.parts.length||job.parts.some(p=>!p.revision||p.completed!==p.plan.steps.length))blocks.push("Complete every Maker operation.");
      const orders=await client.query("SELECT id FROM public.purchase_orders WHERE workspace_id=$1 AND project_id=$2 AND status IN ('draft','ordered')",args);
      if(orders.rowCount)blocks.push("Resolve draft and open purchase orders.");
      const stock=await readMaterialCloseout(client,workspaceId,projectId);
      if(stock.rows.some(m=>Number(m.open)||Number(m.reserved)))blocks.push("Resolve outstanding orders and stock reservations.");
      const latest=(await client.query(`SELECT id,source_version,snapshot FROM public.knowledge_material_closeouts
        WHERE workspace_id=$1 AND project_id=$2 ORDER BY confirmed_at DESC,id DESC LIMIT 1`,args)).rows[0];
      if(stock.rows.length&&latest?.source_version!==stock.version)blocks.push("Confirm current returns and scrap in Material closeout.");
      const hints=(await client.query<IssuePrice>(`SELECT r.item_id AS item,
        (i.quantity-coalesce(t.returned,0))::text AS net,l.unit_cost::text AS rate
        FROM public.project_material_reservations r
        JOIN public.project_material_issues i ON (i.workspace_id,i.reservation_id)=(r.workspace_id,r.id)
        LEFT JOIN LATERAL (SELECT sum(quantity) AS returned FROM public.project_material_returns
          WHERE workspace_id=i.workspace_id AND issue_id=i.id) t ON true
        LEFT JOIN public.purchase_order_receipts x ON (x.workspace_id,x.project_reservation_id,x.item_id)=(r.workspace_id,r.id,r.item_id)
        LEFT JOIN public.purchase_orders o ON (o.workspace_id,o.id,o.project_id)=(x.workspace_id,x.order_id,r.project_id)
        LEFT JOIN public.purchase_order_lines l ON (l.workspace_id,l.order_id,l.item_id)=(o.workspace_id,o.id,x.item_id)
        WHERE r.workspace_id=$1 AND r.project_id=$2`,args)).rows;
      const rows=stock.rows.map(row=>{
        const saved=latest?.source_version===stock.version?latest?.snapshot.materials.find((m:Row)=>m.itemId===row.itemId):null;
        return {...row,scrap:saved?.scrap??"",used:saved?.used??"",...receiptRate(row,hints)};
      });
      const {materials}=await readRequirements(client,workspaceId,projectId);
      for(const m of Array.from(materials.values())){
        if(m.status!=="matched"||!rows.some(r=>r.itemId===m.key&&Number(r.issued)>0))
          blocks.push("Check material match and issue history for "+m.name+".");
      }
      const costs=(await client.query(`SELECT sum((h.snapshot->>'estimatedPrice')::numeric)::text AS contract,
        sum((h.snapshot->>'totalCost')::numeric)::text AS original,
        sum((h.snapshot->>'totalCost')::numeric+round(coalesce(x.extra,0)*(1+coalesce((h.snapshot->>'overheadPercent')::numeric,0)/100),2))::text AS budget
        FROM public.estimate_awards a JOIN public.estimate_revisions h ON
        (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
        LEFT JOIN LATERAL (SELECT sum((line->>'extendedCost')::numeric) extra FROM public.award_material_revisions
        WHERE workspace_id=a.workspace_id AND estimate_id=a.estimate_id) x ON true
        WHERE a.workspace_id=$1 AND a.project_id=$2`,args)).rows[0];
            const changes=(await client.query(`SELECT num,state,scope,price::text,hours::text,note,
        (materials+labor+other_cost)::text AS cost FROM public.customer_change_current
        WHERE workspace_id=$1 AND project_id=$2 AND state NOT IN ('declined','cancelled') ORDER BY num`,args)).rows;
      if(changes.some(c=>c.state==='draft'||c.state==='submitted'))blocks.push("Resolve open customer proposals in Change orders.");
      if(changes.some(c=>c.state==='approved'))blocks.push("Complete approved change reviews in Projects (Purchasing) and Maker, then refresh closeout.");
      const award=costs.contract;
      const adjusted=(await client.query(`SELECT ($3::numeric+coalesce(sum(price),0))::text AS contract,
        ($4::numeric+coalesce(sum(materials+labor+other_cost),0))::text AS budget,
        coalesce(sum(hours),0)::text AS hours FROM public.customer_change_current
        WHERE workspace_id=$1 AND project_id=$2 AND state IN ('approved','implemented')`,[...args,award,costs.budget])).rows[0];
      costs.contract=adjusted.contract;costs.budget=adjusted.budget;
      const planned=job.parts.reduce((v,p)=>v+p.plan.hours,0)+Number(adjusted.hours);
      if(planned<0||Number(costs.budget)<0)blocks.push("Check change orders for negative planned hours or budget.");
      if(costs.contract==null||costs.budget==null)blocks.push("An awarded estimate with pricing is required.");
      if(project.value!=null&&costs.contract!=null&&Number(project.value)!==Number(costs.contract)){
        const money=(v:number)=>v.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:6});
        const value=Number(project.value),award=Number(costs.contract);
        blocks.push("Project value "+money(value)+" · Awarded revenue "+money(award)+" · Project value is "+money(Math.abs(value-award))+(value>award?" higher.":" lower.")+" Check both against the approved contract before closing.");
      }
      if(writing)await client.query("SELECT id FROM public.people_shifts WHERE workspace_id=$1 AND project_id=$2 ORDER BY id FOR SHARE",args);
      const time=await readProjectLaborCost(client,workspaceId,projectId);
      if(time.openPunches)blocks.push("Clock out all open project shifts in People ("+time.openPunches+").");
      if(time.unreviewedPunches)blocks.push("Review remaining project shifts in People ("+time.unreviewedPunches+").");
      const incomplete=await client.query(`SELECT s.id FROM public.people_shifts s
        WHERE s.workspace_id=$1 AND s.project_id=$2 AND s.reviewed_at IS NOT NULL AND s.clocked_out_at IS NOT NULL
        AND floor(extract(epoch from (s.clocked_out_at-s.clocked_in_at))) IS DISTINCT FROM
        (SELECT coalesce(sum(t.seconds),0) FROM public.people_project_process_time t WHERE t.workspace_id=s.workspace_id AND t.shift_id=s.id) LIMIT 1`,args);
      if(incomplete.rowCount)blocks.push("Reviewed shift allocations do not match clock time. Check People before closing.");
      const restore:Review["restore"]=!changes.some(c=>c.state==="approved"||c.state==="implemented")&&project.value!=null&&costs.contract!=null&&Number(project.value)!==Number(costs.contract)?
       (await client.query(`SELECT p.project_value::text AS value,a.revision::text AS revision,a.estimate_id AS estimate
       FROM public.projects p JOIN public.estimate_awards a ON (a.workspace_id,a.project_id)=(p.workspace_id,p.record_id)
       WHERE p.workspace_id=$1 AND p.record_id=$2
        AND (SELECT count(*) FROM public.estimate_awards WHERE workspace_id=$1 AND project_id=$2)=1
        AND EXISTS (SELECT 1 FROM public.opossum_audit_log l WHERE l.workspace_id=$1 AND l.record_id=$2
          AND l.action='project.created_from_estimate' AND l.new_data->>'estimateId'=a.estimate_id::text
          AND l.new_data->>'revision'=a.revision::text AND (l.new_data->>'projectValue')::numeric=$3::numeric)
        AND EXISTS (SELECT 1 FROM public.estimate_revisions h WHERE h.workspace_id=$1 AND h.estimate_record_id=a.estimate_id
          AND h.revision>a.revision AND (h.snapshot->>'estimatedPrice')::numeric=p.project_value)`,[...args,costs.contract])).rows[0]??null:null;
      const base={restore,time,name:job.name,ref:job.ref,projectId,contract:costs.contract??"0",budget:costs.budget??"0",original:costs.original??"0",
        award,changes,hours:planned,rows,blocks,materialRecord:latest?.id??null,
        components:job.parts.map(p=>({key:p.key,name:p.name,hours:p.plan.hours,operations:p.completed})),token:job.token};
      const version=createHash("sha256").update(JSON.stringify(base)).digest("hex");
      const review:Review={...base,version};
      if(!writing)return review;
      if(body.action==="restoreAward"){
        if(!restore||body.version!==version||body.confirm!==true||body.expected!==restore.value||body.contract!==costs.contract)
          throw new CloseoutError("Project or award changed. Reload before reviewing.",409);
        const update=await client.query("UPDATE public.projects SET project_value=$3::numeric,updated_at=clock_timestamp() WHERE workspace_id=$1 AND record_id=$2 AND project_value=$4::numeric RETURNING project_value::text AS value",[...args,costs.contract,restore.value]);
        if(update.rowCount!==1||Number(update.rows[0].value)!==Number(costs.contract))throw new CloseoutError("Could not verify the restored amount.",409);
        await client.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
          VALUES($1,$3,$2,'projects','project.award_value_restored',$4::jsonb)`,[...args,session.user.id,JSON.stringify({previousValue:restore.value,projectValue:costs.contract,revision:restore.revision,estimateId:restore.estimate,version})]);
        return {restored:true};
      }
      if(body.confirm!==true||body.version!==version||blocks.length)throw new CloseoutError("Project changed or incomplete. Reload and review.",409);
      const input=body.actual;
      if(!input||typeof input.notes!=="string"||input.notes.length>2000||!input.rates)throw new CloseoutError("Check the actual costs and notes.");
      const laborReason=typeof input.laborReason==="string"?input.laborReason.trim():"";
      if(laborReason.length>500||(laborChanged(time,input)&&!laborReason))throw new CloseoutError("Explain the labor adjustment in 500 characters or fewer.");
      const actual:Actual={laborReason,hours:input.hours,labor:input.labor,other:input.other,overhead:input.overhead,notes:input.notes.trim(),
       rates:Object.fromEntries(rows.filter(r=>Number(r.issued)>Number(r.returned)).map(r=>[r.itemId,input.rates[r.itemId]]))};
      let summary;
      try{summary=totals(review,actual)}catch{throw new CloseoutError("Check actual hours, costs and material reconciliation.");}
      const snapshot={...review,actual,summary};
      await client.query("INSERT INTO public.knowledge_production_closeouts(workspace_id,project_id,closed_by,snapshot) VALUES($1,$2,$3,$4::jsonb)",[...args,session.user.id,JSON.stringify(snapshot)]);
      await client.query("UPDATE public.projects SET status='completed',updated_at=clock_timestamp() WHERE workspace_id=$1 AND record_id=$2",args);
      await client.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
        VALUES($1,$3,$2,'projects','project.production_closed',$4::jsonb)`,[...args,session.user.id,JSON.stringify({version,materialRecord:base.materialRecord})]);
      return {...snapshot,closed:true};
    });
    return NextResponse.json(result,{headers:{"Cache-Control":"no-store"}});
  }catch(e){
    if(e instanceof CloseoutError||e instanceof TransactionAccessError)return NextResponse.json({error:e.message},{status:e.status});
    console.error("Production closeout",e);
    return NextResponse.json({error:"Unable to process production closeout. Reload and check migration 066."},{status:500});
  }
}
export function GET(req:NextRequest){return handle(req,false)}
export function POST(req:NextRequest){return handle(req,true)}

// OPOSSUM production closeout 066

// OPOSSUM receipt rates v1

// OPOSSUM reviewed time closeout v1

// OPOSSUM closeout value comparison v1

// OPOSSUM verified award reconciliation v1

// OPOSSUM customer change orders 068

// OPOSSUM change handoff 069
