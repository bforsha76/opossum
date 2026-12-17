import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { idPattern, quantity, readRequirements, zero } from "@/lib/projects/materialRequirements";
import { awardedPurchaseProjects, loadPurchasingData, purchasingEditors, purchasingReaders } from "@/lib/suppliers/purchaseOrders";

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

function id(value: unknown) {
  if (typeof value !== "string" || !idPattern.test(value)) throw new PurchaseError("A valid workspace and record are required.");
  return value.toLowerCase();
}

function inputText(value: unknown, max: number) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > max || text.includes("\0")) throw new PurchaseError("A text field is invalid or too long.");
  return text;
}

function amount(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,14}(\.\d{1,6})?$/.test(value) || quantity(value) <= zero) {
    throw new PurchaseError("Enter a positive quantity with up to six decimal places.");
  }
  return value;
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

export async function GET(request: NextRequest) {
  try {
    const session = await sessionForPurchase();
    const workspaceId = id(request.nextUrl.searchParams.get("workspaceId"));
    const data = await withTransaction(async (client) => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: purchasingReaders,
      });
      return loadPurchasingData(client, workspaceId);
    });
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await sessionForPurchase();
    if (!hasPurchaseOrigin(request)) throw new PurchaseError("Invalid request origin.", 403);
    const input = object(await request.json().catch(() => null));
    const workspaceId = id(input.workspaceId);
    const requestId = id(input.requestId);
    const result = await withTransaction(async (client) => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: purchasingEditors,
      });

      if (input.action === "supplier") {
        const name = inputText(input.name, 150);
        const email = inputText(input.email, 254);
        if (!name || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
          throw new PurchaseError("Enter a supplier name and a valid optional email.");
        }
        const inserted = await client.query(
          `INSERT INTO public.procurement_suppliers (workspace_id,id,name,contact_email,created_by)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT (workspace_id,id) DO NOTHING RETURNING id`,
          [workspaceId, requestId, name, email || null, session.user.id]
        );
        if (!inserted.rowCount) {
          const prior = await client.query(
            `SELECT id FROM public.procurement_suppliers WHERE workspace_id=$1 AND id=$2
               AND name=$3 AND contact_email IS NOT DISTINCT FROM $4::text AND created_by=$5`,
            [workspaceId, requestId, name, email || null, session.user.id]
          );
          if (!prior.rowCount) throw new PurchaseError("This supplier request already refers to different details.", 409);
        }
        return { id: requestId };
      }

      if (input.action === "draft") {
        const supplierId = id(input.supplierId);
        const projectId = input.projectId === "" || input.projectId == null ? null : id(input.projectId);
        const notes = inputText(input.notes, 2000);
        const expectedOn = inputText(input.expectedOn, 10);
        if (expectedOn && (!/^\d{4}-\d{2}-\d{2}$/.test(expectedOn) ||
            !Number.isFinite(Date.parse(expectedOn)) || new Date(expectedOn).toISOString().slice(0, 10) !== expectedOn)) {
          throw new PurchaseError("Choose a valid expected delivery date.");
        }
        if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 50) {
          throw new PurchaseError("Add between one and fifty unique inventory items.");
        }
        const lines = input.lines.map((value) => {
          const row = object(value);
          const cost = inputText(row.unitCost, 15);
          if (cost && !/^\d{1,12}(\.\d{1,2})?$/.test(cost)) throw new PurchaseError("Enter a valid unit cost.");
          return { itemId: id(row.itemId), quantity: amount(row.quantity), unitCost: cost || null };
        });
        const itemIds = lines.map((row) => row.itemId);
        if (new Set(itemIds).size !== lines.length) throw new PurchaseError("Add each item only once per order.");

        const supplier = await client.query(
          "SELECT id FROM public.procurement_suppliers WHERE workspace_id=$1 AND id=$2", [workspaceId, supplierId]
        );
        if (!supplier.rowCount) throw new PurchaseError("Choose a supplier from this workspace.");
        if (projectId) await client.query("SELECT record_id FROM public.projects WHERE workspace_id=$1 AND record_id=$2 FOR UPDATE", [workspaceId,projectId]);
        const draftProject = projectId ? (await client.query<{ name: string; reference: string }>(
          `SELECT p.name,p.reference_number AS reference
           ${awardedPurchaseProjects} AND p.record_id=$2 FOR SHARE OF r`, [workspaceId, projectId]
        )).rows[0] : null;
        if (projectId && !draftProject) throw new PurchaseError("Choose an active project with an awarded estimate.");
        const order = await client.query(
          `INSERT INTO public.purchase_orders (workspace_id,id,supplier_id,expected_on,notes,created_by,project_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (workspace_id,id) DO NOTHING RETURNING id`,
          [workspaceId, requestId, supplierId, expectedOn || null, notes, session.user.id, projectId]
        );
        if (!order.rowCount) {
          const prior = await client.query(
            `SELECT o.id FROM public.purchase_orders o
              WHERE (o.workspace_id,o.id)=($1,$2) AND o.supplier_id=$3
                AND o.expected_on IS NOT DISTINCT FROM $4::date AND o.notes=$5 AND o.created_by=$6
                AND o.project_id IS NOT DISTINCT FROM $9::uuid
                AND (SELECT count(*) FROM public.purchase_order_lines l
                      WHERE (l.workspace_id,l.order_id)=(o.workspace_id,o.id)) = $7
                AND NOT EXISTS (
                  SELECT 1 FROM jsonb_to_recordset($8::jsonb) AS r("itemId" uuid, quantity numeric, "unitCost" numeric)
                  WHERE NOT EXISTS (
                    SELECT 1 FROM public.purchase_order_lines l
                     WHERE (l.workspace_id,l.order_id,l.item_id)=(o.workspace_id,o.id,r."itemId")
                       AND l.ordered_quantity=r.quantity AND l.unit_cost IS NOT DISTINCT FROM r."unitCost"
                  )
                )`,
            [workspaceId, requestId, supplierId, expectedOn || null, notes, session.user.id, lines.length, JSON.stringify(lines), projectId]
          );
          if (!prior.rowCount) throw new PurchaseError("This draft request already refers to a different order.", 409);
          return { id: requestId };
        }

        const items = await client.query<{ id: string; name: string; unitId: string; unit: string }>(
          `SELECT i.record_id AS id,i.name,i.unit_id AS "unitId",u.name AS unit
             FROM public.inventory_items i
             JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
             JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
            WHERE i.workspace_id=$1 AND i.record_id=ANY($2::uuid[]) AND r.lifecycle_status='active'`,
          [workspaceId, itemIds]
        );
        if (items.rowCount !== itemIds.length) throw new PurchaseError("One of the items is unavailable.");
        const itemMap = new Map(items.rows.map((item) => [item.id, item]));
        for (const line of lines) {
          const item = itemMap.get(line.itemId);
          if (!item) throw new PurchaseError("One of the items is unavailable.");
          await client.query(
            `INSERT INTO public.purchase_order_lines
               (workspace_id,order_id,item_id,item_name,unit_id,unit_name,ordered_quantity,unit_cost)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [workspaceId, requestId, item.id, item.name, item.unitId, item.unit, line.quantity, line.unitCost]
          );
        }
        if (projectId && draftProject) {
          const { materials } = await readRequirements(client, workspaceId, projectId);
          if (itemIds.some(itemId => materials.get(itemId)?.status !== "matched")) {
            throw new PurchaseError("Match each item to an awarded material on the project before adding it to this PO.", 409);
          }
          for (const itemId of itemIds) {
            await client.query(
              `INSERT INTO public.purchase_order_line_jobs
                 (workspace_id,order_id,item_id,project_id,project_reference,project_name)
               VALUES ($1,$2,$3,$4,$5,$6)`,
              [workspaceId, requestId, itemId, projectId, draftProject.reference, draftProject.name]
            );
          }
        }
        return { id: requestId };
      }

      if (input.action !== "order" && input.action !== "cancel" && input.action !== "receive") {
        throw new PurchaseError("Choose a supported purchasing action.");
      }
      const orderId = id(input.orderId);
      const orderResult = await client.query<{ status: string; number: string; supplier: string; projectId: string | null }>(
        `SELECT o.status,o.number::text,o.project_id AS "projectId",s.name AS supplier
           FROM public.purchase_orders o
           JOIN public.procurement_suppliers s ON (s.workspace_id,s.id)=(o.workspace_id,o.supplier_id)
          WHERE o.workspace_id=$1 AND o.id=$2 FOR UPDATE OF o`,
        [workspaceId, orderId]
      );
      const order = orderResult.rows[0];
      if (!order) throw new PurchaseError("Purchase order not found.", 404);

      if (input.action === "order") {
        if (order.projectId && order.status === "draft" && (await client.query("SELECT 1 FROM public.projects WHERE workspace_id=$1 AND record_id=$2 AND workflow_stage IN ('planning','design','execution','review') AND board_release IS NULL", [workspaceId,order.projectId])).rowCount) throw new PurchaseError("Review and release project orders on the Projects board.",409);
        if (order.status === "ordered") return { id: orderId };
        if (order.status !== "draft") throw new PurchaseError("Only a draft can be marked ordered.", 409);
        const opened = await client.query(
          `UPDATE public.purchase_orders o SET status='ordered',ordered_at=now()
            WHERE (o.workspace_id,o.id)=($1,$2) AND NOT EXISTS (
              SELECT 1 FROM public.purchase_order_lines l
               WHERE (l.workspace_id,l.order_id)=(o.workspace_id,o.id) AND NOT EXISTS (
                 SELECT 1 FROM public.inventory_items i
                 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
                  WHERE (i.workspace_id,i.record_id,i.unit_id)=(l.workspace_id,l.item_id,l.unit_id)
                    AND r.lifecycle_status='active'
               )
            ) RETURNING o.id`, [workspaceId, orderId]
        );
        if (!opened.rowCount) throw new PurchaseError("An item was archived or its unit changed. Cancel this draft and recreate it.", 409);
        return { id: orderId };
      }
      if (input.action === "cancel") {
        if (order.status === "cancelled") return { id: orderId };
        if (order.status === "received") throw new PurchaseError("A fully received order cannot be cancelled.", 409);
        await client.query(
          "UPDATE public.purchase_orders SET status='cancelled',cancelled_at=now() WHERE workspace_id=$1 AND id=$2",
          [workspaceId, orderId]
        );
        return { id: orderId };
      }

      const itemId = id(input.itemId);
      const locationId = id(input.locationId);
      const received = amount(input.quantity);
      const retry = await client.query<{ matches: boolean; reserved: boolean }>(
        `SELECT (order_id=$3 AND item_id=$4 AND location_id=$5 AND quantity=$6::numeric) AS matches,
                project_reservation_id IS NOT NULL AS reserved
           FROM public.purchase_order_receipts WHERE workspace_id=$1 AND id=$2`,
        [workspaceId, requestId, orderId, itemId, locationId, received]
      );
      if (retry.rowCount) {
        if (!retry.rows[0].matches) throw new PurchaseError("The receipt request refers to a different posting.", 409);
        return { id: orderId, reserved: retry.rows[0].reserved };
      }
      if (order.status !== "ordered") throw new PurchaseError("Only an open, ordered PO can receive stock.", 409);

      if (order.projectId) {
        const project = await client.query(
          `SELECT 1 ${awardedPurchaseProjects} AND p.record_id=$2 FOR SHARE OF r`, [workspaceId, order.projectId]
        );
        if (!project.rowCount) throw new PurchaseError("The PO project is no longer active. No stock was received.", 409);
        const { materials } = await readRequirements(client, workspaceId, order.projectId);
        if (materials.get(itemId)?.status !== "matched") {
          throw new PurchaseError("Restore the awarded material match before receiving this project item.", 409);
        }
        await client.query(
          "SELECT pg_advisory_xact_lock(public.inventory_reservation_stock_lock($1::uuid,$2::uuid,$3::uuid))",
          [workspaceId, itemId, locationId]
        );
      }

      const updated = await client.query<{ unitCost: string | null }>(
        `UPDATE public.purchase_order_lines l
            SET received_quantity=l.received_quantity+$4::numeric
           FROM public.inventory_items i
          WHERE (l.workspace_id,l.order_id,l.item_id)=($1,$2,$3)
            AND (i.workspace_id,i.record_id,i.unit_id)=(l.workspace_id,l.item_id,l.unit_id)
            AND received_quantity+$4::numeric<=ordered_quantity RETURNING l.unit_cost::text AS "unitCost"`,
        [workspaceId, orderId, itemId, received]
      );
      if (!updated.rowCount) throw new PurchaseError("The quantity exceeds what remains, or the inventory unit changed.", 409);
      const reference = "PO-" + order.number.padStart(5, "0");
      const posted = await client.query<{ movement: { movementId?: string; replayed?: boolean } }>(
        `SELECT public.post_inventory_stock(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,NULL::uuid,
           'received'::text,$7::numeric,$8::text,$9::text,$10::text,$11::numeric
         ) AS movement`,
        [workspaceId, session.user.id, session.id, requestId, itemId, locationId, received,
          "Received against " + reference, order.supplier, reference, updated.rows[0].unitCost]
      );
      const movement = posted.rows[0]?.movement;
      if (!movement?.movementId || movement.replayed || !idPattern.test(movement.movementId)) {
        throw new Error("A new inventory movement was required for this receipt.");
      }
      if (order.projectId) {
        await client.query(
          `INSERT INTO public.project_material_reservations
             (workspace_id,id,project_id,item_id,location_id,quantity,reserved_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [workspaceId, requestId, order.projectId, itemId, locationId, received, session.user.id]
        );
        await client.query(
          `INSERT INTO public.opossum_audit_log (workspace_id,actor_user_id,record_id,module_key,action,new_data)
           VALUES ($1,$2,$3,'projects','project.material_reserved',
             jsonb_build_object('reservationId',$4::uuid,'purchaseOrderId',$5::uuid,
                                'inventoryItemId',$6::uuid,'locationId',$7::uuid,'quantity',$8::numeric))`,
          [workspaceId, session.user.id, order.projectId, requestId, orderId, itemId, locationId, received]
        );
      }
      await client.query(
        `INSERT INTO public.purchase_order_receipts
           (workspace_id,id,order_id,item_id,location_id,movement_id,quantity,received_by,project_reservation_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [workspaceId, requestId, orderId, itemId, locationId, movement.movementId, received, session.user.id,
          order.projectId ? requestId : null]
      );
      await client.query(
        `UPDATE public.purchase_orders o SET status='received'
          WHERE (o.workspace_id,o.id)=($1,$2) AND NOT EXISTS (
            SELECT 1 FROM public.purchase_order_lines l
             WHERE (l.workspace_id,l.order_id)=(o.workspace_id,o.id) AND l.received_quantity<l.ordered_quantity
          )`, [workspaceId, orderId]
      );
      return { id: orderId, reserved: Boolean(order.projectId) };
    });
    return NextResponse.json(result);
  } catch (error) {
    return failure(error);
  }
}
