// Read-only CORE aggregation. All joins are workspace-qualified; archived
// records and terminal projects are excluded from actionable work.
export type DashboardRole = "owner" | "admin" | "manager" | "member" | "viewer";
export type ActionRow = {
  id: string; module: string; title: string; detail: string; priority: "urgent" | "high" | "normal";
  date: string | null; project: string | null; assignee: string | null; href: string;
};
export type CalendarRow = { id: string; date: string; title: string; module: string; kind: string; href: string };
export type PortfolioMilestone = { id: string; name: string; due: string; status: string };
export type PortfolioRow = {
  id: string; reference: string; name: string; status: string; stage: string | null;
  due: string | null; value: string | null; tasks: number; completed: number;
  // Optional for compatibility with existing clients/fixtures during deployment.
  start?: string | null; milestones?: PortfolioMilestone[]; milestoneCount?: number;
};
export type Operations = {
  metrics: {
    activeProjects: number; overdueProjects: number; openTasks: number; overdueTasks: number;
    openEstimates: number; awardedEstimates: number; inventoryItems: number; lowStock: number;
    outstandingOrders: number; overdueOrders: number; approvalChanges: number | null; clockedIn: number | null;
    marketCustomers:number; openOpportunities:number; pipelineValue:number; dueFollowups:number;
  };
  actions: ActionRow[]; actionCount: number;
  portfolio: PortfolioRow[]; portfolioCount: number;
  events: CalendarRow[]; eventCount: number;
};
export function isoDay(value: string): boolean {
  return /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value + "T00:00:00Z").toISOString().slice(0,10) === value;
}
export function rangeIsValid(today: string, start: string, end: string): boolean {
  return [today,start,end].every(isoDay) && start <= end &&
    (Date.parse(end)-Date.parse(start))/86400000 <= 62;
}
export function scheduleHealth(p: PortfolioRow, today: string, soon: string) {
  if (p.status === "on_hold") return "On hold";
  if (!p.due) return "No due date";
  if (p.due < today) return "Overdue";
  if (p.due <= soon) return "Due soon";
  return "On schedule";
}

// $1 workspace, $2 local civil date, $3/$4 calendar range (inclusive),
// $5 change-order read permission, $6 team time review permission.
export const operationsSql = `
WITH projects_open AS (
 SELECT p.* FROM public.projects p JOIN public.opossum_records r
 ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 WHERE p.workspace_id=$1 AND r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled')
), task_rows AS (
 SELECT t.*,p.name project_name,u.display_name assignee
 FROM public.tasks t LEFT JOIN projects_open p ON (p.workspace_id,p.record_id)=(t.workspace_id,t.project_record_id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(t.workspace_id,t.record_id)
 LEFT JOIN public.workspace_members wm ON (wm.workspace_id,wm.user_id)=(t.workspace_id,t.assigned_user_id) AND wm.status='active'
 LEFT JOIN public.users u ON u.id=wm.user_id AND u.status='active'
 WHERE t.workspace_id=$1 AND r.lifecycle_status='active' AND t.status<>'cancelled'
 AND (t.project_record_id IS NULL OR p.record_id IS NOT NULL)
), open_tasks AS (
 SELECT * FROM task_rows WHERE status IN ('not_started','in_progress','blocked')
), milestones AS (
 SELECT m.*,p.name project_name FROM public.project_milestones m JOIN projects_open p
 ON (p.workspace_id,p.record_id)=(m.workspace_id,m.project_record_id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(m.workspace_id,m.record_id)
 WHERE m.workspace_id=$1 AND r.lifecycle_status='active' AND m.status<>'completed'
), stock AS (
 SELECT i.record_id,i.name,i.reorder_level,coalesce(b.on_hand,0) on_hand
 FROM public.inventory_items i JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
 LEFT JOIN (SELECT item_id,sum(quantity) on_hand FROM public.inventory_stock_balances WHERE workspace_id=$1 GROUP BY item_id) b
 ON b.item_id=i.record_id
 WHERE i.workspace_id=$1 AND r.lifecycle_status='active'
), low_stock AS (
 SELECT * FROM stock WHERE reorder_level>0 AND on_hand<reorder_level
), estimates AS (
 SELECT e.record_id, (a.estimate_id IS NOT NULL) awarded
 FROM public.estimate_records e JOIN public.opossum_records r ON (r.workspace_id,r.id)=(e.workspace_id,e.record_id)
 LEFT JOIN public.estimate_awards a ON (a.workspace_id,a.estimate_id)=(e.workspace_id,e.record_id)
 WHERE e.workspace_id=$1 AND r.lifecycle_status='active'
), orders AS (
 SELECT o.*,s.name supplier_name FROM public.purchase_orders o JOIN public.procurement_suppliers s
 ON (s.workspace_id,s.id)=(o.workspace_id,o.supplier_id)
 WHERE o.workspace_id=$1 AND o.status='ordered'
), changes AS (
 SELECT c.*,p.name project_name FROM public.customer_change_current c JOIN projects_open p
 ON (p.workspace_id,p.record_id)=(c.workspace_id,c.project_id)
 WHERE c.workspace_id=$1 AND $5::boolean AND c.state='submitted'
), market_customers_active AS (
 SELECT c.* FROM public.market_customers c JOIN public.opossum_records r ON (r.workspace_id,r.id)=(c.workspace_id,c.record_id)
 WHERE c.workspace_id=$1 AND r.lifecycle_status='active'
), market_opportunities_active AS (
 SELECT o.*,c.name customer_name,(a.estimate_id IS NOT NULL) awarded
 FROM public.market_opportunities o JOIN market_customers_active c ON (c.workspace_id,c.record_id)=(o.workspace_id,o.customer_id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(o.workspace_id,o.record_id)
 LEFT JOIN public.market_estimate_links l ON (l.workspace_id,l.opportunity_id)=(o.workspace_id,o.record_id)
 LEFT JOIN public.estimate_awards a ON (a.workspace_id,a.estimate_id)=(l.workspace_id,l.estimate_id)
 WHERE o.workspace_id=$1 AND r.lifecycle_status='active'
), market_open AS (
 SELECT * FROM market_opportunities_active WHERE NOT awarded AND stage<>'lost'
), market_followups AS (
 SELECT a.*,c.name customer_name,u.display_name assignee
 FROM public.market_activities a JOIN market_customers_active c ON (c.workspace_id,c.record_id)=(a.workspace_id,a.customer_id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(a.workspace_id,a.record_id)
 LEFT JOIN public.users u ON u.id=a.assigned_user_id
 LEFT JOIN market_opportunities_active o ON (o.workspace_id,o.record_id)=(a.workspace_id,a.opportunity_id)
 WHERE a.workspace_id=$1 AND r.lifecycle_status='active' AND a.kind='follow_up' AND a.completed_at IS NULL
 AND (a.opportunity_id IS NULL OR o.record_id IS NOT NULL)
), task_counts AS (
 SELECT project_record_id,count(*)::int tasks,count(*) FILTER(WHERE status='completed')::int completed
 FROM task_rows GROUP BY project_record_id
), gantt_dated_milestones AS (
 SELECT m.project_record_id,m.record_id::text id,m.name,m.target_date::text due,m.status,
 row_number() OVER (PARTITION BY m.project_record_id ORDER BY m.target_date,m.record_id) milestone_rank
 FROM milestones m WHERE m.target_date IS NOT NULL
), gantt_milestone_summary AS (
 SELECT project_record_id,count(*)::int "milestoneCount",
 coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'due',due,'status',status) ORDER BY due,id)
 FILTER (WHERE milestone_rank<=25),'[]'::jsonb) milestones
 FROM gantt_dated_milestones GROUP BY project_record_id
), portfolio AS (
 SELECT p.record_id::text id,p.reference_number reference,p.name,p.status,p.workflow_stage stage,
 p.start_date::text "start",p.target_completion_date::text due,p.project_value::text value,
 coalesce(t.tasks,0) tasks,coalesce(t.completed,0) completed,
 coalesce(g.milestones,'[]'::jsonb) milestones,coalesce(g."milestoneCount",0) "milestoneCount"
 FROM projects_open p LEFT JOIN task_counts t ON t.project_record_id=p.record_id
 LEFT JOIN gantt_milestone_summary g ON g.project_record_id=p.record_id
), actions AS (
 SELECT 'project:'||record_id id,'Projects' module,name title,'Project deadline overdue' detail,
 'urgent' priority,target_completion_date date,name project,NULL::text assignee,'/projects/'||record_id href
 FROM projects_open WHERE target_completion_date<$2::date
 UNION ALL
 SELECT 'task:'||record_id,'Projects',title,CASE WHEN status='blocked' THEN 'Task blocked' WHEN due_date<$2::date THEN 'Task overdue' ELSE 'Task due soon' END,
 CASE WHEN priority='urgent' THEN 'urgent' WHEN status='blocked' OR due_date<$2::date OR priority='high' THEN 'high' ELSE 'normal' END,
 due_date,project_name,assignee,coalesce('/projects/'||project_record_id,'/projects') FROM open_tasks
 WHERE status='blocked' OR due_date<=$2::date+7 OR priority IN ('high','urgent')
 UNION ALL
 SELECT 'milestone:'||record_id,'Projects',name,CASE WHEN target_date<$2::date THEN 'Milestone overdue' ELSE 'Milestone due soon' END,
 CASE WHEN target_date<$2::date THEN 'high' ELSE 'normal' END,target_date,project_name,NULL,'/projects/'||project_record_id
 FROM milestones WHERE target_date<=$2::date+7
 UNION ALL
 SELECT 'po:'||id,'Supply Chain','PO '||number||' · '||supplier_name,
 CASE WHEN expected_on<$2::date THEN 'Delivery overdue' WHEN expected_on IS NULL THEN 'Delivery date not set' ELSE 'Delivery due soon' END,
 CASE WHEN expected_on<$2::date THEN 'high' ELSE 'normal' END,expected_on,NULL,NULL,'/suppliers'
 FROM orders WHERE expected_on IS NULL OR expected_on<=$2::date+7
 UNION ALL
 SELECT 'stock:'||record_id,'Supply Chain',name,'On hand '||on_hand||' · reorder level '||reorder_level,
 'normal',NULL,NULL,NULL,'/inventory' FROM low_stock
 UNION ALL
 SELECT 'change:'||project_id||':'||num,'Projects','Change order '||num||' · '||project_name,
 'Submitted change awaiting decision','high',NULL,project_name,NULL,'/estimate' FROM changes
 UNION ALL
 SELECT 'market-followup:'||record_id,'Market',title||' · '||customer_name,
 CASE WHEN event_date<$2::date THEN 'Customer follow-up overdue' ELSE 'Customer follow-up due soon' END,
 CASE WHEN event_date<$2::date THEN 'high' ELSE 'normal' END,event_date,NULL,assignee,'/market?tab=followups&customer='||customer_id
 FROM market_followups WHERE event_date<=$2::date+7
 UNION ALL
 SELECT 'market-decision:'||record_id,'Market',title||' · '||customer_name,
 CASE WHEN expected_close<$2::date THEN 'Expected decision overdue' ELSE 'Expected decision due soon' END,
 CASE WHEN expected_close<$2::date THEN 'high' ELSE 'normal' END,expected_close,NULL,NULL,'/market?opportunity='||record_id
 FROM market_open WHERE expected_close<=$2::date+7
), events AS (
 SELECT 'start:'||record_id id,start_date date,name title,'Projects' module,'Project start' kind,'/projects/'||record_id href FROM projects_open
 UNION ALL
 SELECT 'finish:'||record_id,target_completion_date,name,'Projects','Project deadline','/projects/'||record_id FROM projects_open
 UNION ALL
 SELECT 'task:'||record_id,due_date,title,'Projects','Task deadline',coalesce('/projects/'||project_record_id,'/projects') FROM open_tasks
 UNION ALL
 SELECT 'milestone:'||record_id,target_date,name,'Projects','Milestone','/projects/'||project_record_id FROM milestones
 UNION ALL
 SELECT 'po:'||id,expected_on,'PO '||number||' · '||supplier_name,'Supply Chain','Expected delivery','/suppliers' FROM orders
 UNION ALL
 SELECT 'market-followup:'||record_id,event_date,title||' · '||customer_name,'Market','Customer follow-up','/market?tab=followups&customer='||customer_id FROM market_followups
 UNION ALL
 SELECT 'market-decision:'||record_id,expected_close,title||' · '||customer_name,'Market','Expected sales decision','/market?opportunity='||record_id FROM market_open
), calendar_range AS (
 SELECT * FROM events WHERE date BETWEEN $3::date AND $4::date
)
SELECT
 jsonb_build_object(
 'activeProjects',(SELECT count(*) FROM projects_open WHERE status='active'),
 'overdueProjects',(SELECT count(*) FROM projects_open WHERE target_completion_date<$2::date),
 'openTasks',(SELECT count(*) FROM open_tasks),
 'overdueTasks',(SELECT count(*) FROM open_tasks WHERE due_date<$2::date),
 'openEstimates',(SELECT count(*) FROM estimates WHERE NOT awarded),
 'awardedEstimates',(SELECT count(*) FROM estimates WHERE awarded),
 'inventoryItems',(SELECT count(*) FROM stock),'lowStock',(SELECT count(*) FROM low_stock),
 'outstandingOrders',(SELECT count(*) FROM orders),
 'overdueOrders',(SELECT count(*) FROM orders WHERE expected_on<$2::date),
 'marketCustomers',(SELECT count(*) FROM market_customers_active),
 'openOpportunities',(SELECT count(*) FROM market_open),
 'pipelineValue',(SELECT coalesce(sum(amount),0) FROM market_open),
 'dueFollowups',(SELECT count(*) FROM market_followups WHERE event_date<=$2::date),
 'approvalChanges',CASE WHEN $5::boolean THEN (SELECT count(*) FROM changes) ELSE NULL END,
 'clockedIn',CASE WHEN $6::boolean THEN (SELECT count(*) FROM public.people_shifts s
 JOIN public.workspace_members wm ON (wm.workspace_id,wm.user_id)=(s.workspace_id,s.worker_id)
 JOIN public.users u ON u.id=wm.user_id
 WHERE s.workspace_id=$1 AND s.clocked_out_at IS NULL AND wm.status='active' AND u.status='active') ELSE NULL END
 ) metrics,
 coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY CASE a.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 ELSE 3 END,a.date NULLS LAST,a.id)
 FROM (SELECT * FROM actions ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 ELSE 3 END,date NULLS LAST,id LIMIT 200) a),'[]'::jsonb) actions,
 (SELECT count(*)::int FROM actions) "actionCount",
 coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.due NULLS LAST,p.id)
 FROM (SELECT * FROM portfolio ORDER BY due NULLS LAST,id LIMIT 200) p),'[]'::jsonb) portfolio,
 (SELECT count(*)::int FROM portfolio) "portfolioCount",
 coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.date,e.id)
 FROM (SELECT * FROM calendar_range ORDER BY date,id LIMIT 500) e),'[]'::jsonb) events,
 (SELECT count(*)::int FROM calendar_range) "eventCount"
`;
