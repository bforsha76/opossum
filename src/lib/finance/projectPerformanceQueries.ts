// FIN.4C candidate: read-only, parameterized, bounded source scans.
// Every evidence query has a workspace and authorized project-id set.
// 2,001st row is an overflow sentinel; no partial source scan is accepted.
export const SNAPSHOT = `SELECT to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "asOf",
 current_setting('transaction_read_only') AS "readOnly",current_setting('transaction_isolation') AS isolation`;
export const PROJECT_PAGE = `SELECT p.workspace_id::text AS "workspaceId",p.record_id::text AS "projectId",p.reference_number AS reference,p.name,p.status,p.project_value::text AS "recordedValue"
 FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 WHERE p.workspace_id=$1::uuid AND r.lifecycle_status='active' AND r.module_key='projects' AND r.record_type='project'
 AND ($2::uuid IS NULL OR p.record_id>$2::uuid) ORDER BY p.record_id LIMIT $3::integer`;
export const PROJECT_DETAIL = `SELECT p.workspace_id::text AS "workspaceId",p.record_id::text AS "projectId",p.reference_number AS reference,p.name,p.status,p.project_value::text AS "recordedValue"
 FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 WHERE (p.workspace_id,p.record_id)=($1::uuid,$2::uuid) AND r.lifecycle_status='active' AND r.module_key='projects' AND r.record_type='project' LIMIT 2`;
export const AWARDS = `SELECT a.workspace_id::text AS "workspaceId",a.project_id::text AS "projectId",a.estimate_id::text AS "estimateId",a.revision::text,
 CASE WHEN count(*) OVER(PARTITION BY a.project_id)=1 AND octet_length(h.snapshot::text)<=262144 THEN jsonb_build_object('id',h.snapshot->>'id','revision',h.snapshot->>'revision',
 'estimatedPrice',h.snapshot->'estimatedPrice','directCost',h.snapshot->'directCost','overheadCost',h.snapshot->'overheadCost','totalCost',h.snapshot->'totalCost','estimatedProfit',h.snapshot->'estimatedProfit',
 'lines', CASE WHEN jsonb_typeof(h.snapshot->'lines')='array' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',l->>'id','category',l->>'category','extendedCost',l->'extendedCost') ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(h.snapshot->'lines') WITH ORDINALITY AS x(l,ord)) ELSE NULL END) ELSE NULL END AS snapshot
 FROM public.estimate_awards a LEFT JOIN public.estimate_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
 WHERE a.workspace_id=$1::uuid AND a.project_id=ANY($2::uuid[]) ORDER BY a.project_id,a.estimate_id LIMIT 2001`;
export const CHANGES = `SELECT workspace_id::text AS "workspaceId",project_id::text AS "projectId",num::text,seq::text,state,materials::text,labor::text,other_cost::text AS "otherCost",markup::text,price::text
 FROM public.customer_change_current WHERE workspace_id=$1::uuid AND project_id=ANY($2::uuid[]) ORDER BY project_id,num LIMIT 2001`;
// Item identity comes from reservation, not from a current price book.
// Historical movement unit is authoritative; return must match it. Missing/mismatched movement fails closed.
const movement = (a:string) => `CASE WHEN ${a}.id IS NULL THEN NULL ELSE jsonb_build_object('id',${a}.id::text,'workspaceId',${a}.workspace_id::text,'itemId',${a}.item_id::text,'unitId',${a}.unit_id::text,'kind',${a}.kind,'quantityChange',${a}.quantity_change::text,'reversed',EXISTS(SELECT 1 FROM public.inventory_stock_reversals v WHERE v.workspace_id=${a}.workspace_id AND ${a}.id IN(v.original_movement_id,v.reversal_movement_id,v.reversal_outgoing_movement_id,v.reversal_incoming_movement_id))) END`;
export const ISSUES = `SELECT i.workspace_id::text AS "workspaceId",r.project_id::text AS "projectId",i.id::text,i.reservation_id::text AS "reservationId",r.item_id::text AS "itemId",m.unit_id::text AS "unitId",CASE WHEN m.location_id=r.location_id AND r.issued_quantity=(SELECT coalesce(sum(ix.quantity),0) FROM public.project_material_issues ix WHERE (ix.workspace_id,ix.reservation_id)=(r.workspace_id,r.id)) THEN i.quantity::text ELSE 'INVALID' END AS quantity,i.issue_unit_cost_usd::text AS "unitCost",
 ${movement('m')} AS movement
 FROM public.project_material_reservations r JOIN public.project_material_issues i ON (i.workspace_id,i.reservation_id)=(r.workspace_id,r.id)
 LEFT JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(i.workspace_id,i.movement_id)
 WHERE r.workspace_id=$1::uuid AND r.project_id=ANY($2::uuid[]) ORDER BY r.project_id,i.id LIMIT 2001`;
export const RETURNS = `SELECT t.workspace_id::text AS "workspaceId",r.project_id::text AS "projectId",t.id::text,t.issue_id::text AS "issueId",t.quantity::text,${movement('m')} AS movement
 FROM public.project_material_reservations r JOIN public.project_material_issues i ON (i.workspace_id,i.reservation_id)=(r.workspace_id,r.id)
 JOIN public.project_material_returns t ON (t.workspace_id,t.issue_id)=(i.workspace_id,i.id)
 LEFT JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(t.workspace_id,t.movement_id)
 WHERE r.workspace_id=$1::uuid AND r.project_id=ANY($2::uuid[]) ORDER BY r.project_id,t.id LIMIT 2001`;
const ts=(field:string)=>`to_char(${field} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
export const SHIFTS = `SELECT s.workspace_id::text AS "workspaceId",s.project_id::text AS "projectId",s.id::text,${ts('s.clocked_in_at')} AS "clockIn",${ts('s.clocked_out_at')} AS "clockOut",${ts('s.reviewed_at')} AS "reviewedAt"
 FROM public.people_shifts s WHERE s.workspace_id=$1::uuid AND s.project_id=ANY($2::uuid[]) ORDER BY s.project_id,s.id LIMIT 2001`;
export const ALLOCATIONS = `SELECT s.workspace_id::text AS "workspaceId",s.project_id::text AS "projectId",t.shift_id::text AS "shiftId",t.process_name AS process,t.seconds::text
 FROM public.people_shifts s JOIN public.people_project_process_time t ON (t.workspace_id,t.shift_id)=(s.workspace_id,s.id)
 WHERE s.workspace_id=$1::uuid AND s.project_id=ANY($2::uuid[]) ORDER BY s.project_id,t.shift_id,t.process_name LIMIT 2001`;
export const RATES = `SELECT workspace_id::text AS "workspaceId",version::text,hourly_rate_usd::text AS "hourlyRate",${ts('effective_at')} AS "effectiveAt" FROM public.people_internal_labor_rates
 WHERE workspace_id=$1::uuid ORDER BY effective_at,version LIMIT 2001`;
// Associated whole-line exposure, never attribution. Use EXISTS to avoid tag fanout.
// Receipt sum must reconcile, all receipt movements must match identity/unit/quantity
// and must not have been reversed; otherwise let the contract flag invalid quantity.
export const PURCHASES = `SELECT o.workspace_id::text AS "workspaceId",p.id::text AS "projectId",o.id::text AS "orderId",l.item_id::text AS "itemId",o.status,
 (o.ordered_at IS NOT NULL) AS ordered,(o.cancelled_at IS NOT NULL) AS cancelled,l.ordered_quantity::text AS "orderedQuantity",
 CASE WHEN rec.qty=l.received_quantity AND rec.valid THEN l.received_quantity::text ELSE 'INVALID' END AS "receivedQuantity",
 l.unit_cost::text AS "unitCost",o.project_id::text AS "headerProjectId",
 ARRAY(SELECT j.project_id::text FROM public.purchase_order_line_jobs j WHERE (j.workspace_id,j.order_id,j.item_id,j.project_id)=(l.workspace_id,l.order_id,l.item_id,p.id) ORDER BY j.project_id LIMIT 2) AS "jobProjectIds"
 FROM public.purchase_orders o JOIN public.purchase_order_lines l ON (l.workspace_id,l.order_id)=(o.workspace_id,o.id)
 JOIN unnest($2::uuid[]) AS p(id) ON o.project_id=p.id OR EXISTS(SELECT 1 FROM public.purchase_order_line_jobs j WHERE (j.workspace_id,j.order_id,j.item_id,j.project_id)=(l.workspace_id,l.order_id,l.item_id,p.id))
 LEFT JOIN LATERAL (SELECT coalesce(sum(t.quantity),0) AS qty,coalesce(bool_and(t.quantity>0 AND t.quantity::text NOT IN ('NaN','Infinity','-Infinity') AND m.id IS NOT NULL AND m.item_id=l.item_id AND m.unit_id=l.unit_id AND m.location_id=t.location_id AND m.kind='received' AND m.quantity_change=t.quantity AND NOT EXISTS(SELECT 1 FROM public.inventory_stock_reversals v WHERE v.workspace_id=t.workspace_id AND m.id IN(v.original_movement_id,v.reversal_movement_id,v.reversal_outgoing_movement_id,v.reversal_incoming_movement_id))),true) AS valid
 FROM public.purchase_order_receipts t LEFT JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(t.workspace_id,t.movement_id) WHERE (t.workspace_id,t.order_id,t.item_id)=(l.workspace_id,l.order_id,l.item_id)) rec ON true
 WHERE o.workspace_id=$1::uuid AND o.status='ordered' ORDER BY p.id,o.id,l.item_id LIMIT 2001`;
