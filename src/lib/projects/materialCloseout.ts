import "server-only";

import { createHash } from "node:crypto";
import type { PoolClient } from "pg";

export type MaterialCloseoutRow = {
  itemId: string;
  name: string;
  unit: string;
  ordered: string;
  received: string;
  open: string;
  reserved: string;
  issued: string;
  returned: string;
};

export async function readMaterialCloseout(client: PoolClient, workspaceId: string, projectId: string) {
  const result = await client.query<MaterialCloseoutRow>(
    `WITH purchasing AS (
       SELECT l.item_id,
              sum(l.ordered_quantity) FILTER (WHERE o.ordered_at IS NOT NULL) AS ordered,
              sum(l.received_quantity) AS received,
              sum(l.ordered_quantity-l.received_quantity) FILTER (WHERE o.status='ordered') AS open
       FROM public.purchase_orders o
       JOIN public.purchase_order_lines l ON (l.workspace_id,l.order_id)=(o.workspace_id,o.id)
       WHERE o.workspace_id=$1 AND o.project_id=$2 AND o.ordered_at IS NOT NULL
       GROUP BY l.item_id
     ), reservations AS (
       SELECT item_id,
              sum(quantity-issued_quantity) FILTER (WHERE released_at IS NULL) AS reserved,
              sum(issued_quantity) AS issued
       FROM public.project_material_reservations
       WHERE workspace_id=$1 AND project_id=$2
       GROUP BY item_id
     ), stock_returns AS (
       SELECT r.item_id,sum(t.quantity) AS returned
       FROM public.project_material_returns t
       JOIN public.project_material_issues i ON (i.workspace_id,i.id)=(t.workspace_id,t.issue_id)
       JOIN public.project_material_reservations r ON (r.workspace_id,r.id)=(i.workspace_id,i.reservation_id)
       WHERE t.workspace_id=$1 AND r.project_id=$2
       GROUP BY r.item_id
     ), items AS (
       SELECT item_id FROM purchasing
       UNION
       SELECT item_id FROM reservations WHERE reserved > 0 OR issued > 0
     )
     SELECT i.record_id AS "itemId",i.name,u.name AS unit,
            coalesce(p.ordered,0)::text AS ordered,coalesce(p.received,0)::text AS received,
            coalesce(p.open,0)::text AS open,coalesce(r.reserved,0)::text AS reserved,
            coalesce(r.issued,0)::text AS issued,coalesce(t.returned,0)::text AS returned
     FROM items
     JOIN public.inventory_items i ON i.workspace_id=$1 AND i.record_id=items.item_id
     JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
     LEFT JOIN purchasing p ON p.item_id=i.record_id
     LEFT JOIN reservations r ON r.item_id=i.record_id
     LEFT JOIN stock_returns t ON t.item_id=i.record_id
     ORDER BY i.record_id`, [workspaceId, projectId]
  );
  return {
    rows: result.rows,
    version: createHash("sha256").update(JSON.stringify(result.rows)).digest("hex"),
  };
}
