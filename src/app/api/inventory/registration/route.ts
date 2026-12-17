import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { describeHardwoodMaterial, hardwoodLocations, hardwoodStockLocation } from "../../../inventory/register/hardwood";

const editors = ["owner", "admin"] as const;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
class RegistrationError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const isId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);

function hasRegistrationOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  if (origin === request.nextUrl.origin) return true;
  if (process.env.NODE_ENV !== "development") return false;

  // The review server can see localhost when the browser uses 127.0.0.1.
  const { protocol, hostname, port } = request.nextUrl;
  if (hostname !== "localhost" && hostname !== "127.0.0.1") return false;
  const alternateHost = hostname === "localhost" ? "127.0.0.1" : "localhost";
  return origin === `${protocol}//${alternateHost}${port ? `:${port}` : ""}`;
}

async function handle(request: NextRequest, write: boolean) {
  try {
    const token = await getSessionCookie();
    const session = token && await validateSession(token);
    if (!session) return NextResponse.json({ error: "Please sign in." }, { status: 401 });

    if (write && !hasRegistrationOrigin(request)) {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }
    const data = write ? await request.json().catch(() => null) : Object.fromEntries(request.nextUrl.searchParams);
    const { workspaceId, requestId, categoryId, unitId, name, sku, unitCost, openingQuantity, stockLocationId } = data ?? {};
    if (!isId(workspaceId)) return NextResponse.json({ error: "Choose a workspace." }, { status: 400 });

    const openingStock = typeof openingQuantity === "string" && /[1-9]/.test(openingQuantity);
    const setupAction = data?.action === "initialize" || data?.action === "prepareHardwoodLocations";
    const isHardwood = data?.hardwood !== undefined;
    if (write && !setupAction && (
      !isId(requestId) || !isId(categoryId) || !isId(unitId) || !isId(stockLocationId) ||
      typeof name !== "string" || (!isHardwood && !name.trim()) || name.trim().length > 200 ||
      typeof sku !== "string" || sku.trim().length > 80 ||
      typeof unitCost !== "string" || !/^\d{1,10}(\.\d{1,2})?$/.test(unitCost) ||
      typeof openingQuantity !== "string" || !/^\d{1,14}(\.\d{1,6})?$/.test(openingQuantity) ||
      (openingStock && data.countConfirmed !== true)
    )) {
      return NextResponse.json({ error: "Check the item details and stock location. Confirm any opening count." }, { status: 400 });
    }

    const result = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: editors,
      });
      if (write && data.action === "initialize") {
        await client.query("SELECT public.initialize_inventory_workspace($1::uuid,$2::uuid,$3::uuid)",
          [workspaceId, session.user.id, session.id]);
        return { initialized: true };
      }
      if (write && data.action === "prepareHardwoodLocations") {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [
          "inventory-hardwood-locations", workspaceId.toLowerCase(),
        ]);
        const existing = await client.query<{ code: string }>(
          `SELECT upper(l.code) AS code FROM public.inventory_locations l
           JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
           WHERE l.workspace_id=$1 AND upper(l.code)=ANY($2::text[])
             AND l.archived_at IS NULL AND w.archived_at IS NULL`,
          [workspaceId, hardwoodLocations.map(location => location.code)]
        );
        const codes = new Set(existing.rows.map(row => row.code));
        const missing = hardwoodLocations.filter(location => !codes.has(location.code));
        if (!missing.length) return { locationsReady: true };

        const warehouses = await client.query<{ id: string }>(
          `SELECT id FROM public.inventory_warehouses
           WHERE workspace_id=$1 AND archived_at IS NULL
           ORDER BY (upper(code)='MAIN' OR lower(name)='main warehouse') DESC, name, id
           LIMIT 1 FOR SHARE`, [workspaceId]
        );
        const warehouseId = warehouses.rows[0]?.id;
        if (!warehouseId) throw new RegistrationError(400, "Initialize an active warehouse before setting up Locations A–D.");
        for (const { code, name } of missing) {
          await client.query(
            "SELECT public.create_inventory_configuration($1::uuid,$2::uuid,$3::uuid,$4::uuid,'location',$5::jsonb)",
            [workspaceId, session.user.id, session.id, randomUUID(), JSON.stringify({ warehouseId, code, name })]
          );
        }
        return { locationsReady: true };
      }
      if (write) {
        const location = await client.query<{ name: string; code: string }>(
          `SELECT w.name || ' / ' || l.name AS name, l.code FROM public.inventory_locations l
           JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
           WHERE l.workspace_id=$1 AND l.id=$2 AND l.archived_at IS NULL AND w.archived_at IS NULL
           FOR SHARE OF l,w`, [workspaceId, stockLocationId]
        );
        if (!location.rowCount) throw new RegistrationError(400, "Choose an active stock location.");
        const hardwood = isHardwood ? describeHardwoodMaterial(data.hardwood, name) : null;
        if (isHardwood && (!hardwood || !hardwoodStockLocation(location.rows[0].code))) {
          throw new RegistrationError(400, "Choose hardwood thickness, species, cut, grade and a Location A–D.");
        }
        const itemName = hardwood?.name ?? name.trim();
        const itemSku = hardwood?.sku || sku.trim() || `MAT-${requestId.replace(/-/g, "").toUpperCase()}`;
        const payload = {
          name: itemName, sku: itemSku, categoryId, unitId,
          registrationMode: openingStock ? "manual" : "deferred",
          currencyCode: "USD", unitCost, openingQuantity,
          ...(openingStock ? { openingLocationId: stockLocationId } : {}),
        };
        const result = await client.query(
          "SELECT public.register_inventory_item($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb || jsonb_build_object('unitCost',$6::numeric,'openingQuantity',$7::numeric)) AS item",
          [workspaceId, session.user.id, session.id, requestId, JSON.stringify(payload), unitCost, openingQuantity]
        );
        const { item } = result.rows[0];
        const assigned = await client.query(
          `INSERT INTO public.inventory_item_stock_locations (workspace_id, item_id, location_id, assigned_by)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (workspace_id, item_id) DO NOTHING
           RETURNING location_id`, [workspaceId, item.itemId, stockLocationId, session.user.id]
        );
        if (!assigned.rowCount) {
          const prior = await client.query<{ location_id: string }>(
            "SELECT location_id FROM public.inventory_item_stock_locations WHERE workspace_id=$1 AND item_id=$2",
            [workspaceId, item.itemId]
          );
          if (prior.rows[0]?.location_id !== stockLocationId.toLowerCase()) {
            throw new RegistrationError(409, "This item was already registered with a different stock location.");
          }
        }
        return { item: { ...item, name: itemName, sku: itemSku, stockLocation: location.rows[0].name } };
      }

      const categories = await client.query(
        "SELECT id,name FROM public.inventory_categories WHERE workspace_id=$1 AND archived_at IS NULL ORDER BY name", [workspaceId]
      );
      const units = await client.query(
        "SELECT id,name,code FROM public.inventory_units WHERE workspace_id=$1 AND archived_at IS NULL ORDER BY name", [workspaceId]
      );
      const locations = await client.query(
        `SELECT l.id, l.code, w.name || ' / ' || l.name AS name
         FROM public.inventory_locations l
         JOIN public.inventory_warehouses w ON (w.workspace_id,w.id) = (l.workspace_id,l.warehouse_id)
         WHERE l.workspace_id=$1 AND l.archived_at IS NULL AND w.archived_at IS NULL
         ORDER BY w.name,l.name`, [workspaceId]
      );
      return { categories: categories.rows, units: units.rows, locations: locations.rows };
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof RegistrationError || error instanceof TransactionAccessError) return NextResponse.json({ error: error.message }, { status: error.status });
    const code = (error as { code?: string } | null)?.code;
    if (code === "42501") return NextResponse.json({ error: "Your role cannot perform this inventory operation." }, { status: 403 });
    if (code === "23505") return NextResponse.json({ error: "An inventory record with these identifiers already exists." }, { status: 409 });
    if (code?.startsWith("22") || code === "23503" || code === "23514" || code === "55000") {
      console.error("Inventory registration rejected", error);
      const message = error instanceof Error ? error.message : "";
      const explanations = [
        "Active Inventory category not found.",
        "Active Inventory measurement unit not found.",
        "Active Inventory opening stock location not found.",
        "Inventory registration quantity or cost exceeds supported precision.",
        "Opening stock location is required.",
      ];
      return NextResponse.json({ error: explanations.includes(message) ? message :
        `Inventory rejected the entry (database code ${code}). See the development server terminal for details.` }, { status: 400 });
    }
    console.error("Live inventory registration failed", error);
    return NextResponse.json({ error: "Could not complete the inventory operation." }, { status: 500 });
  }
}

export function GET(request: NextRequest) { return handle(request, false); }
export function POST(request: NextRequest) { return handle(request, true); }
