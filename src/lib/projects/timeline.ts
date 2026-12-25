import "server-only";
import type { PoolClient } from "pg";

export type TimelineEvent = { id:string; at:string; area:string; title:string; actor:string|null };

// Source rows own the facts. Audit records supply only checklist and routing
// transitions which lack independent append-only business records.
const sql = `
WITH project AS (
 SELECT p.workspace_id w,p.record_id p,wm.role,r.created_at,r.created_by
 FROM public.projects p JOIN public.opossum_records r
 ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 JOIN public.workspace_members wm ON wm.workspace_id=p.workspace_id AND wm.user_id=$3 AND wm.status='active'
 WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'
 AND r.module_key='projects' AND r.record_type='project'
), orders AS (
 SELECT o.* FROM public.purchase_orders o WHERE o.workspace_id=$1 AND o.project_id=$2
), holds AS (
 SELECT * FROM public.project_material_reservations WHERE workspace_id=$1 AND project_id=$2
), issues AS (
 SELECT i.* FROM public.project_material_issues i JOIN holds h USING(workspace_id)
 WHERE i.reservation_id=h.id
), events(key,occurred,area,title,actor) AS (
 SELECT 'project:'||p,created_at,'Projects','Project created',created_by FROM project
 UNION ALL SELECT 'award:'||estimate_id,recorded_at,'Estimates','Estimate awarded · revision '||revision,recorded_by
 FROM public.estimate_awards WHERE workspace_id=$1 AND project_id=$2
 UNION ALL SELECT 'audit:'||id,created_at,
 CASE WHEN action='project.maker_work' THEN CASE WHEN new_data->>'source'='engineering' THEN 'Engineering' ELSE 'Maker' END ELSE 'Projects' END,
 CASE WHEN action='project.checklist_reopened' THEN 'Checklist reopened'
 WHEN action='project.maker_work' THEN CASE new_data->>'operation'
 WHEN 'plan' THEN 'Routing plan updated' WHEN 'complete' THEN 'Operation completed' ELSE 'Production progress updated' END
 WHEN new_data->>'skippedRevision'='true' THEN 'No revision requested'
 ELSE CASE new_data->>'step'
 WHEN '1' THEN 'Scope handed off to Engineering' WHEN '2' THEN 'Submittal drawing prepared'
 WHEN '3' THEN 'Drawing review completed' WHEN '4' THEN 'Submitted to customer'
 WHEN '5' THEN 'Revision step completed' WHEN '6' THEN 'Approval step completed'
 WHEN '7' THEN 'Production documents step completed'
 WHEN '8' THEN 'Materials checklist step completed' WHEN '9' THEN 'Materials checklist step completed'
 WHEN '10' THEN 'Purchase review completed' WHEN '11' THEN 'Released to Maker'
 ELSE 'Checklist step completed' END END,actor_user_id
 FROM public.opossum_audit_log WHERE workspace_id=$1 AND record_id=$2 AND module_key='projects'
 AND action IN ('project.checklist_completed','project.checklist_reopened','project.maker_work')
 UNION ALL SELECT 'draft:'||id,created_at,'Purchasing','Purchase order created · PO '||number,created_by FROM orders
 UNION ALL SELECT 'order:'||id,ordered_at,'Purchasing','Order placed · PO '||number,NULL FROM orders WHERE ordered_at IS NOT NULL
 UNION ALL SELECT 'cancel:'||id,cancelled_at,'Purchasing','Order cancelled · PO '||number,NULL FROM orders WHERE cancelled_at IS NOT NULL
 UNION ALL SELECT 'receipt:'||x.id,x.received_at,'Purchasing','Material received · PO '||o.number,x.received_by
 FROM public.purchase_order_receipts x JOIN orders o ON (x.workspace_id,x.order_id)=(o.workspace_id,o.id)
 UNION ALL SELECT 'hold:'||id,reserved_at,'Materials','Stock reserved',reserved_by FROM holds
 UNION ALL SELECT 'release:'||id,released_at,'Materials','Reservation released',released_by FROM holds WHERE released_at IS NOT NULL
 UNION ALL SELECT 'issue:'||i.id,i.issued_at,'Materials','Material issued',m.actor_user_id
 FROM issues i JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(i.workspace_id,i.movement_id)
 UNION ALL SELECT 'return:'||x.id,x.returned_at,'Materials','Material returned',m.actor_user_id
 FROM public.project_material_returns x JOIN issues i ON (x.workspace_id,x.issue_id)=(i.workspace_id,i.id)
 JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(x.workspace_id,x.movement_id)
 UNION ALL SELECT 'change:'||num||':'||seq,recorded_at,'Changes','Change '||num||' · '||state,actor
 FROM public.customer_change_events WHERE workspace_id=$1 AND project_id=$2 AND EXISTS(SELECT FROM project WHERE role IN ('owner','admin'))
 UNION ALL SELECT 'handoff:'||num||':'||seq||':'||team,recorded_at,'Changes',
 'Change '||num||CASE team WHEN 'purchase' THEN ' · Purchasing acknowledged' ELSE ' · Maker acknowledged' END,actor
 FROM public.customer_change_receipts WHERE workspace_id=$1 AND project_id=$2 AND EXISTS(SELECT FROM project WHERE role IN ('owner','admin','manager'))
 UNION ALL SELECT 'close:'||project_id,closed_at,'Maker','Production closed',closed_by
 FROM public.knowledge_production_closeouts WHERE workspace_id=$1 AND project_id=$2
), visible AS (
 SELECT e.* FROM events e CROSS JOIN project
), batch AS (
 SELECT * FROM visible WHERE $4::text IS NULL OR (occurred,key)<(SELECT occurred,key FROM visible WHERE key=$4)
 ORDER BY occurred DESC,key DESC LIMIT 31
)
SELECT b.key id,b.occurred AS at,b.area,b.title,u.display_name actor
FROM batch b LEFT JOIN public.workspace_members wm ON wm.workspace_id=$1 AND wm.user_id=b.actor
LEFT JOIN public.users u ON u.id=wm.user_id
ORDER BY b.occurred DESC,b.key DESC`;

export async function readProjectTimeline(client:Pick<PoolClient,"query">,w:string,p:string,user:string,cursor:string|null) {
  const {rows}=await client.query<TimelineEvent>(sql,[w,p,user,cursor]);
  if (!rows.length) return null;
  return {projectId:p, events:rows.slice(0,30), next:rows.length>30?rows[29].id:null};
}
