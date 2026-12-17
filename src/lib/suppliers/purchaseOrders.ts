import "server-only";

import type { PoolClient } from "pg";

export const purchasingEditors = ["owner", "admin"] as const;
export const purchasingReaders = [...purchasingEditors, "manager", "member", "viewer"] as const;

export const awardedPurchaseProjects = `
  FROM public.projects p
  JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
  WHERE p.workspace_id=$1 AND r.lifecycle_status='active'
    AND EXISTS (
      SELECT 1 FROM public.estimate_awards a
       WHERE (a.workspace_id,a.project_id)=(p.workspace_id,p.record_id)
    )
`;

export async function loadPurchasingData(client: PoolClient, workspaceId: string) {
  const suppliers = await client.query<{ id: string; name: string; email: string | null }>(
    `SELECT id,name,contact_email AS email FROM public.procurement_suppliers WHERE workspace_id=$1 ORDER BY name,id`,
    [workspaceId]
  );
  const items = await client.query<{ id: string; name: string; unit: string }>(
    `SELECT i.record_id AS id,i.name,u.name AS unit
       FROM public.inventory_items i
       JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
       JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
      WHERE i.workspace_id=$1 AND r.lifecycle_status='active'
      ORDER BY i.name,i.record_id`, [workspaceId]
  );
  const locations = await client.query<{ id: string; name: string }>(
    `SELECT l.id, w.name || ' / ' || l.name AS name
       FROM public.inventory_locations l
       JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
      WHERE l.workspace_id=$1 AND l.archived_at IS NULL AND w.archived_at IS NULL
      ORDER BY w.name,l.name,l.id`, [workspaceId]
  );
  const projects = await client.query<{ id: string; name: string; reference: string }>(
    `SELECT p.record_id AS id,p.name,p.reference_number AS reference
     ${awardedPurchaseProjects} ORDER BY p.name,p.record_id`, [workspaceId]
  );
  const orders = await client.query(
    `SELECT o.id,o.number::text,o.status,o.project_id AS "projectId",o.expected_on::text AS "expectedOn",o.notes,s.name AS supplier,
            EXISTS(SELECT 1 FROM public.projects p WHERE p.workspace_id=o.workspace_id AND p.record_id=o.project_id AND p.workflow_stage IN ('planning','design','execution','review') AND p.board_release IS NULL) AS "requiresProjectReview",
            coalesce(lines.rows,'[]'::jsonb) AS lines
       FROM public.purchase_orders o
       JOIN public.procurement_suppliers s ON (s.workspace_id,s.id)=(o.workspace_id,o.supplier_id)
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object(
           'itemId',l.item_id,'name',l.item_name,'unit',l.unit_name,
           'ordered',l.ordered_quantity::text,'received',l.received_quantity::text,
           'remaining',(l.ordered_quantity-l.received_quantity)::text,'unitCost',l.unit_cost::text,
           'jobs',coalesce(jobs.rows,'[]'::jsonb),'receipts',coalesce(receipts.rows,'[]'::jsonb)
         ) ORDER BY l.item_name,l.item_id) AS rows
           FROM public.purchase_order_lines l
           LEFT JOIN LATERAL (
             SELECT jsonb_agg(jsonb_build_object('id',j.project_id,'reference',j.project_reference,'name',j.project_name)
                              ORDER BY j.project_reference,j.project_id) AS rows
               FROM public.purchase_order_line_jobs j
              WHERE (j.workspace_id,j.order_id,j.item_id)=(l.workspace_id,l.order_id,l.item_id)
           ) jobs ON true
           LEFT JOIN LATERAL (
             SELECT jsonb_agg(jsonb_build_object(
               'id',t.id,'quantity',t.quantity::text,'receivedAt',t.received_at,'location',w.name || ' / ' || p.name,
               'reserved',t.project_reservation_id IS NOT NULL
             ) ORDER BY t.received_at,t.id) AS rows
               FROM public.purchase_order_receipts t
               JOIN public.inventory_locations p ON (p.workspace_id,p.id)=(t.workspace_id,t.location_id)
               JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(p.workspace_id,p.warehouse_id)
              WHERE (t.workspace_id,t.order_id,t.item_id)=(l.workspace_id,l.order_id,l.item_id)
           ) receipts ON true
          WHERE (l.workspace_id,l.order_id)=(o.workspace_id,o.id)
       ) lines ON true
      WHERE o.workspace_id=$1
      ORDER BY o.number DESC`, [workspaceId]
  );

  return { suppliers: suppliers.rows, items: items.rows, locations: locations.rows, projects: projects.rows, orders: orders.rows };
}
