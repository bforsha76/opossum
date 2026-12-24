import { NextRequest, NextResponse } from "next/server";
import { resolveCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { db } from "@/lib/db";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const locations = `
  FROM public.inventory_locations l
  JOIN public.inventory_warehouses w
    ON (w.workspace_id, w.id) = (l.workspace_id, l.warehouse_id)
  WHERE l.workspace_id = $1 AND l.archived_at IS NULL AND w.archived_at IS NULL
`;

export async function GET(request: NextRequest) {
  try {
    const workspace = await resolveCurrentWorkspace();
    if (workspace.status !== "authorized") {
      const status = workspace.status === "unauthenticated" ? 401 : 403;
      return NextResponse.json({ error: "An active workspace is required." }, { status });
    }
    const { workspaceId } = workspace.access;
    const expected = request.nextUrl.searchParams.get("workspaceId");
    if (expected && expected !== workspaceId) return NextResponse.json({error:"Workspace changed. Reload before continuing."},{status:409});
    const locationId = request.nextUrl.searchParams.get("locationId");
    if (locationId !== null && !uuid.test(locationId)) {
      return NextResponse.json({ error: "Choose a valid stock location." }, { status: 400 });
    }

    const options = await db.query<{ id: string; name: string }>(
      `SELECT l.id, w.name || ' / ' || l.name AS name ${locations} ORDER BY w.name,l.name,l.id`, [workspaceId]
    );
    if (locationId && !options.rows.some(location => location.id === locationId.toLowerCase())) {
      return NextResponse.json({ error: "This location is no longer available." }, { status: 404 });
    }
    const result = await db.query(
      `WITH active_locations AS (
         SELECT l.id, w.name || ' / ' || l.name AS name ${locations}
       ), quantities AS (
         SELECT b.item_id, b.location_id, sum(b.quantity) AS quantity
         FROM public.inventory_stock_balances b
         WHERE b.workspace_id=$1 AND ($2::uuid IS NULL OR b.location_id=$2::uuid)
         GROUP BY b.item_id,b.location_id
         HAVING sum(b.quantity) > 0
       ), item_locations AS (
         SELECT item_id, location_id, quantity FROM quantities
         UNION ALL
         SELECT m.item_id, m.location_id, 0::numeric
         FROM public.inventory_item_stock_locations m
         WHERE m.workspace_id=$1 AND ($2::uuid IS NULL OR m.location_id=$2::uuid)
           AND NOT EXISTS (SELECT 1 FROM quantities q WHERE (q.item_id,q.location_id)=(m.item_id,m.location_id))
       )
       SELECT i.record_id AS "itemId", i.name, i.sku, i.reference_number AS reference,
              l.id AS "locationId", l.name AS location, u.name AS unit, q.quantity::text AS quantity
       FROM item_locations q
       JOIN active_locations l ON l.id = q.location_id
       JOIN public.inventory_items i ON i.workspace_id=$1 AND i.record_id=q.item_id
       JOIN public.opossum_records r ON (r.workspace_id,r.id) = (i.workspace_id,i.record_id)
       JOIN public.inventory_units u ON (u.workspace_id,u.id) = (i.workspace_id,i.unit_id)
       WHERE r.lifecycle_status='active'
       ORDER BY lower(i.name),i.record_id,l.name,l.id
       LIMIT 501`, [workspaceId, locationId]
    );
    return NextResponse.json({
      locations: options.rows, stock: result.rows.slice(0, 500), hasMore: result.rows.length > 500,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Live stock by location failed", error);
    return NextResponse.json({ error: "Could not load live stock by location." }, { status: 500 });
  }
}
