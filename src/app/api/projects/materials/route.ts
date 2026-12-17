import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";

const editors = ["owner", "admin"] as const;
const roles = [...editors, "manager", "member", "viewer"] as const;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const scale = BigInt(1000000);
const zero = BigInt(0);

type Line = {
  category: string;
  description: string;
  quantity: string | number;
  unit: string;
  sourceInventoryItemId?: string | null;
  group?: { parts: Line[] } | null;
};

type Award = {
  estimateId: string;
  reference: string;
  revision: string;
  lines: Line[];
};

type Stock = { id: string; name: string; unitCode: string; unitName: string; quantity: string; stockLocation: string | null };
type Source = { catalogId?: string | null; estimateId: string; reference: string; revision: string; line: string; description: string; group: string | null };
type Material = {
  key: string;
  name: string;
  unit: string;
  required: bigint;
  onHand: bigint | null;
  stockLocation: string | null;
  status: "matched" | "needs_match" | "unit_mismatch";
  sources: Source[];
};

function quantity(value: string | number) {
  const text = String(value);
  if (!/^\d+(\.\d{1,6})?$/.test(text)) throw new Error("Invalid material quantity in awarded revision or inventory.");
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * scale + BigInt(fraction.padEnd(6, "0"));
}

function display(value: bigint) {
  return (value / scale).toString() + "." + (value % scale).toString().padStart(6, "0");
}

function materialLines(award: Award) {
  return award.lines.flatMap((line, index) => {
    if (line.category !== "material") return [];
    const parts = line.group?.parts ?? [line];
    return parts.flatMap((part, partIndex) => part.category === "material" ? [{
      part,
      source: {
        estimateId: award.estimateId,
        reference: award.reference,
        revision: award.revision,
        line: line.group ? `${index + 1}.${partIndex + 1}` : String(index + 1),
        description: part.description, catalogId: part.sourceInventoryItemId ?? null,
        group: line.group ? line.description : null,
      },
    }] : []);
  });
}

function normalizeUnit(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function matchesUnit(stock: { unitCode: string; unitName: string }, unit: string) {
  return [stock.unitCode, stock.unitName].some(label => normalizeUnit(label) === normalizeUnit(unit));
}

const activeInventory = `
  FROM public.inventory_items i
  JOIN public.opossum_records r ON (r.workspace_id,r.id) = (i.workspace_id,i.record_id)
  JOIN public.inventory_units u ON (u.workspace_id,u.id) = (i.workspace_id,i.unit_id)
`;
const preferredStockLocation = `
  LEFT JOIN public.inventory_item_stock_locations m ON (m.workspace_id,m.item_id)=(i.workspace_id,i.record_id)
  LEFT JOIN public.inventory_locations l ON (l.workspace_id,l.id)=(m.workspace_id,m.location_id) AND l.archived_at IS NULL
  LEFT JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id) AND w.archived_at IS NULL
`;
const matchKey = (estimateId: string, line: string) => `${estimateId}:${line}`;

async function readRequirements(client: PoolClient, workspaceId: string, projectId: string) {
  const awards = await client.query<Award>(
    `SELECT a.estimate_id AS "estimateId", a.revision::text,
            h.snapshot->>'reference_number' AS reference, h.snapshot->'lines' AS lines
     FROM public.estimate_awards a
     JOIN public.award_work_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision) =
                                        (a.workspace_id,a.estimate_id,a.revision)
     WHERE a.workspace_id=$1 AND a.project_id=$2
     ORDER BY a.recorded_at, a.estimate_id`, [workspaceId, projectId]
  );
  const mappings = await client.query<{ estimateId: string; line: string; itemId: string }>(
    `SELECT m.estimate_id AS "estimateId", m.line_key AS line, m.item_id AS "itemId"
     FROM public.project_material_matches m
     JOIN public.estimate_awards a USING (workspace_id, estimate_id)
     WHERE a.workspace_id=$1 AND a.project_id=$2`, [workspaceId, projectId]
  );
  const matchedIds = new Map(mappings.rows.map(row => [matchKey(row.estimateId, row.line), row.itemId]));
  const lines = awards.rows.flatMap(materialLines).map(({ part, source }) => {
    const key = matchKey(source.estimateId, source.line);
    return { part, source, key, itemId: matchedIds.get(key) ?? part.sourceInventoryItemId?.toLowerCase() };
  });
  const ids = [...new Set(lines.map(({ itemId }) => itemId)
    .filter((id): id is string => typeof id === "string" && idPattern.test(id)))];
  const balances = ids.length > 0 ? await client.query<Stock>(
    `SELECT i.record_id AS id, i.name, u.code AS "unitCode", u.name AS "unitName",
            COALESCE(sum(b.quantity),0)::text AS quantity, w.name || ' / ' || l.name AS "stockLocation"
     ${activeInventory}
     ${preferredStockLocation}
     LEFT JOIN public.inventory_stock_balances b ON (b.workspace_id,b.item_id,b.unit_id) =
                                                    (i.workspace_id,i.record_id,i.unit_id)
     WHERE i.workspace_id=$1 AND i.record_id=ANY($2::uuid[]) AND r.lifecycle_status='active'
     GROUP BY i.record_id,i.name,u.code,u.name,w.name,l.name`, [workspaceId, ids]
  ) : { rows: [] };
  const stock = new Map(balances.rows.map(row => [row.id, row]));
  const materials = new Map<string, Material>();
  for (const { part, source, key, itemId } of lines) {
    const item = stock.get(itemId ?? "");
    const matched = item && matchesUnit(item, part.unit);
    const materialKey = matched ? item.id : key;
    let material = materials.get(materialKey);
    if (!material) {
      material = {
        key: materialKey, name: matched ? item.name : part.description, unit: matched ? item.unitName : part.unit,
        onHand: matched ? quantity(item.quantity) : null,
        stockLocation: matched ? item.stockLocation : null,
        required: zero, status: matched ? "matched" : item ? "unit_mismatch" : "needs_match", sources: [],
      };
      materials.set(materialKey, material);
    }
    material.required += quantity(part.quantity);
    material.sources.push(source);
  }
  return { awardCount: awards.rowCount, materials };
}

export async function GET(request: NextRequest) {
  try {
    const token = await getSessionCookie();
    const session = token && await validateSession(token);
    if (!session) return NextResponse.json({ error: "Please sign in." }, { status: 401 });

    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    const projectId = request.nextUrl.searchParams.get("projectId");
    if (!workspaceId || !projectId || !idPattern.test(workspaceId) || !idPattern.test(projectId)) {
      return NextResponse.json({ error: "Choose a valid project and workspace." }, { status: 400 });
    }

    const unit = request.nextUrl.searchParams.get("matchUnit");
    const search = (request.nextUrl.searchParams.get("search") ?? "").trim().slice(0, 100);
    if (unit !== null && (!unit.trim() || unit.length > 100)) {
      return NextResponse.json({ error: "Choose a valid material unit." }, { status: 400 });
    }

    const plan = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: unit === null ? roles : editors,
      });
      const project = await client.query(
        `SELECT p.record_id FROM public.projects p
         JOIN public.opossum_records r ON (r.workspace_id, r.id) = (p.workspace_id, p.record_id)
         WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'`,
        [workspaceId, projectId]
      );
      if (!project.rowCount) return null;
      if (unit !== null) {
        const catalog = (request.nextUrl.searchParams.get("catalog") ?? "").slice(0,160);
        const skuHint = (request.nextUrl.searchParams.get("catalogSku") ?? "").trim().slice(0,80);
        const options = await client.query(
          `WITH history AS (
             SELECT DISTINCT m.item_id
             FROM public.project_material_matches m
             JOIN public.estimate_awards a USING (workspace_id,estimate_id)
             JOIN public.award_work_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
             WHERE m.workspace_id=$1 AND $4::text<>''
             AND lower((h.snapshot->'lines'->(split_part(m.line_key,'.',1)::int-1)
               #>> (CASE WHEN strpos(m.line_key,'.')>0
                 THEN ARRAY['group','parts',(split_part(m.line_key,'.',2)::int-1)::text,'sourceInventoryItemId']
                 ELSE ARRAY['sourceInventoryItemId'] END)))=lower($4)
           )
           SELECT i.record_id AS id, i.name, i.sku, i.record_id IN (SELECT item_id FROM history) AS reused, i.reference_number AS reference, u.name AS unit, w.name || ' / ' || l.name AS "stockLocation"
           ${activeInventory}
           ${preferredStockLocation}
           WHERE i.workspace_id=$1 AND r.lifecycle_status='active'
             AND $2 IN (regexp_replace(lower(btrim(u.code)), '[[:space:]]+', ' ', 'g'),
                        regexp_replace(lower(btrim(u.name)), '[[:space:]]+', ' ', 'g'))
             AND (i.record_id IN (SELECT item_id FROM history)
                          OR ($5::text<>'' AND lower(btrim(i.sku))=lower($5))
                          OR $3 = '' OR strpos(lower(i.name),lower($3)) > 0
                          OR strpos(lower(i.reference_number),lower($3)) > 0
                          OR strpos(lower(coalesce(i.sku,'')),lower($3)) > 0
                          OR strpos(lower(coalesce(w.name || ' / ' || l.name,'')),lower($3)) > 0)
           ORDER BY reused DESC, lower(i.name), i.record_id LIMIT 51`, [workspaceId, normalizeUnit(unit), search, catalog, skuHint]
        );
        return { options: options.rows.slice(0, 50), hasMore: options.rows.length > 50 };
      }

      const { awardCount, materials } = await readRequirements(client, workspaceId, projectId);
      const matched = [...materials.values()].filter(row => row.status === "matched");
      const matchedIds = matched.map(row => row.key);
      const reservations = await client.query<{
        id: string; itemId: string; name: string; location: string; quantity: string; unit: string;
        balances: { id: string; name: string; quantity: string }[];
      }>(
        `SELECT m.id, m.item_id AS "itemId", i.name, w.name || ' / ' || l.name AS location,
                (m.quantity - m.issued_quantity)::text AS quantity, u.name AS unit,
                coalesce(picks.options,'[]'::jsonb) AS balances
         FROM public.project_material_reservations m
         JOIN public.inventory_items i ON (i.workspace_id,i.record_id)=(m.workspace_id,m.item_id)
         JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
         JOIN public.inventory_locations l ON (l.workspace_id,l.id)=(m.workspace_id,m.location_id)
         JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
         LEFT JOIN LATERAL (
           SELECT jsonb_agg(jsonb_build_object(
                    'id',b.id,'name',coalesce(lot.lot_code,'Unlotted stock'),'quantity',b.quantity::text
                  ) ORDER BY lot.lot_code NULLS FIRST,b.id) AS options
           FROM public.inventory_stock_balances b
           LEFT JOIN public.inventory_lots lot ON (lot.workspace_id,lot.item_id,lot.id)=(b.workspace_id,b.item_id,b.lot_id)
           WHERE (b.workspace_id,b.item_id,b.location_id)=(m.workspace_id,m.item_id,m.location_id)
             AND b.unit_id=i.unit_id AND b.quantity > 0 AND (lot.id IS NULL OR lot.archived_at IS NULL)
         ) picks ON true
         WHERE m.workspace_id=$1 AND m.project_id=$2 AND m.released_at IS NULL AND m.issued_quantity < m.quantity
         ORDER BY m.reserved_at, m.id`, [workspaceId, projectId]
      );
      const issues = await client.query<{
        id: string; itemId: string; name: string; location: string; locationId: string; batch: string; unit: string;
        issued: string; returned: string; issuedAt: Date;
        returns: { id: string; quantity: string; location: string; reserved: boolean }[];
      }>(
        `SELECT i.id, r.item_id AS "itemId", m.item_name_snapshot AS name,
                w.name || ' / ' || l.name AS location, l.id AS "locationId",
                coalesce(lot.lot_code,'Unlotted stock') AS batch, m.unit_code_snapshot AS unit,
                i.quantity::text AS issued, coalesce(returned_stock.quantity,0)::text AS returned,
                coalesce(returned_stock.details,'[]'::jsonb) AS returns, i.issued_at AS "issuedAt"
         FROM public.project_material_issues i
         JOIN public.project_material_reservations r ON (r.workspace_id,r.id)=(i.workspace_id,i.reservation_id)
         JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(i.workspace_id,i.movement_id)
         JOIN public.inventory_stock_balances b ON (b.workspace_id,b.id)=(m.workspace_id,m.balance_id)
         JOIN public.inventory_locations l ON (l.workspace_id,l.id)=(b.workspace_id,b.location_id)
         JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
         LEFT JOIN public.inventory_lots lot ON (lot.workspace_id,lot.item_id,lot.id)=(b.workspace_id,b.item_id,b.lot_id)
         LEFT JOIN LATERAL (
           SELECT sum(t.quantity) AS quantity, jsonb_agg(jsonb_build_object(
               'id',t.id,'quantity',t.quantity::text,'location',tw.name || ' / ' || tl.name,
               'reserved',t.restock_reservation_id IS NOT NULL
             ) ORDER BY t.returned_at,t.id) AS details
           FROM public.project_material_returns t
           JOIN public.inventory_stock_movements tm ON (tm.workspace_id,tm.id)=(t.workspace_id,t.movement_id)
           JOIN public.inventory_stock_balances tb ON (tb.workspace_id,tb.id)=(tm.workspace_id,tm.balance_id)
           JOIN public.inventory_locations tl ON (tl.workspace_id,tl.id)=(tb.workspace_id,tb.location_id)
           JOIN public.inventory_warehouses tw ON (tw.workspace_id,tw.id)=(tl.workspace_id,tl.warehouse_id)
           WHERE (t.workspace_id,t.issue_id)=(i.workspace_id,i.id)
         ) returned_stock ON true
         WHERE r.workspace_id=$1 AND r.project_id=$2
         ORDER BY i.issued_at DESC,i.id`, [workspaceId, projectId]
      );
      const returnLocations = issues.rows.some(issue => quantity(issue.issued) > quantity(issue.returned))
        ? (await client.query<{ id: string; name: string }>(
            `SELECT l.id,w.name || ' / ' || l.name AS name
             FROM public.inventory_locations l
             JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
             WHERE l.workspace_id=$1 AND l.archived_at IS NULL AND w.archived_at IS NULL
             ORDER BY w.name,l.name,l.id`, [workspaceId]
          )).rows
        : [];
      const usedByItem = new Map<string, { issued: bigint; returned: bigint }>();
      for (const issue of issues.rows) {
        const totals = usedByItem.get(issue.itemId) ?? { issued: zero, returned: zero };
        totals.issued += quantity(issue.issued);
        totals.returned += quantity(issue.returned);
        usedByItem.set(issue.itemId, totals);
      }
      const locationStock = await client.query<{ itemId: string; id: string; name: string; available: string }>(
        `WITH balances AS (
           SELECT item_id, location_id, sum(quantity) AS on_hand
           FROM public.inventory_stock_balances
           WHERE workspace_id=$1 AND item_id=ANY($2::uuid[])
           GROUP BY item_id, location_id
         ), holds AS (
           SELECT item_id, location_id, sum(quantity - issued_quantity) AS held
           FROM public.project_material_reservations
           WHERE workspace_id=$1 AND item_id=ANY($2::uuid[]) AND released_at IS NULL
           GROUP BY item_id, location_id
         )
         SELECT b.item_id AS "itemId", l.id, w.name || ' / ' || l.name AS name,
                greatest(b.on_hand-coalesce(h.held,0),0)::text AS available
         FROM balances b
         LEFT JOIN holds h USING (item_id,location_id)
         JOIN public.inventory_locations l ON l.workspace_id=$1 AND l.id=b.location_id AND l.archived_at IS NULL
         JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id) AND w.archived_at IS NULL
         ORDER BY w.name,l.name,l.id`, [workspaceId, matchedIds]
      );

      return {
        awardCount,
        reservations: reservations.rows,
        returnLocations,
        issues: issues.rows.map(issue => ({ ...issue, returnable: display(quantity(issue.issued) - quantity(issue.returned)) })),
        materials: [...materials.values()].map(row => {
          const reserved = reservations.rows.filter(hold => hold.itemId === row.key)
            .reduce((sum, hold) => sum + quantity(hold.quantity), zero);
          const locations = locationStock.rows.filter(location => location.itemId === row.key);
          const available = locations.reduce((sum, location) => sum + quantity(location.available), zero);
          const usage = usedByItem.get(row.key) ?? { issued: zero, returned: zero };
          const netUsed = usage.issued - usage.returned;
          const covered = available + reserved + netUsed;
          return {
            ...row, required: display(row.required), onHand: row.onHand === null ? null : display(row.onHand),
            reserved: row.onHand === null ? null : display(reserved),
            issued: row.onHand === null ? null : display(usage.issued),
            returned: row.onHand === null ? null : display(usage.returned),
            netUsed: row.onHand === null ? null : display(netUsed),
            available: row.onHand === null ? null : display(available),
            shortage: row.onHand === null ? null : display(row.required > covered ? row.required - covered : zero),
            locations,
          };
        }),
      };
    });

    if (!plan) return NextResponse.json({ error: "Project unavailable." }, { status: 404 });
    return NextResponse.json(plan, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TransactionAccessError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Project materials request failed", error);
    return NextResponse.json({ error: "Could not load the project materials." }, { status: 500 });
  }
}

async function auditReservation(client: PoolClient, workspaceId: string, projectId: string, actor: string, reservationId: string, action: string) {
  await client.query(
    `INSERT INTO public.opossum_audit_log (workspace_id,actor_user_id,record_id,module_key,action,new_data)
     SELECT workspace_id,$3,project_id,'projects',$4,
            jsonb_build_object('reservationId',id,'inventoryItemId',item_id,'locationId',location_id,'quantity',quantity-issued_quantity)
     FROM public.project_material_reservations WHERE workspace_id=$1 AND id=$2 AND project_id=$5`,
    [workspaceId, reservationId, actor, action, projectId]
  );
}

export async function POST(request: NextRequest) {
  try {
    const token = await getSessionCookie();
    const session = token && await validateSession(token);
    if (!session) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
    if (!hasLocalRequestOrigin(request, request.headers.get("origin"))) {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }

    const data = await request.json().catch(() => null);
    const { workspaceId, projectId, estimateId, line, itemId, action, requestId, locationId, amount, reservationId, balanceId, issueId, disposition } = data ?? {};
    const reserving = action === "reserve";
    const releasing = action === "release";
    const issuing = action === "issue";
    const returning = action === "return";
    if (![workspaceId, projectId].every(id => typeof id === "string" && idPattern.test(id))) {
      return NextResponse.json({ error: "Choose a valid project and workspace." }, { status: 400 });
    }
    if ((reserving || releasing || issuing || returning) && (typeof requestId !== "string" || !idPattern.test(requestId))) {
      return NextResponse.json({ error: "Choose a valid reservation request." }, { status: 400 });
    }
    if (reserving && (
      ![itemId, locationId].every(id => typeof id === "string" && idPattern.test(id)) ||
      typeof amount !== "string" || !/^\d{1,14}(\.\d{1,6})?$/.test(amount) || quantity(amount) === zero
    )) {
      return NextResponse.json({ error: "Choose a stock location and a positive quantity." }, { status: 400 });
    }
    if (issuing && (
      ![reservationId, balanceId].every(id => typeof id === "string" && idPattern.test(id)) ||
      typeof amount !== "string" || !/^\d{1,14}(\.\d{1,6})?$/.test(amount) || quantity(amount) === zero
    )) {
      return NextResponse.json({ error: "Choose the stock batch and a positive quantity to issue." }, { status: 400 });
    }
    if (returning && (
      typeof issueId !== "string" || !idPattern.test(issueId) ||
      typeof locationId !== "string" || !idPattern.test(locationId) ||
      (disposition !== "reserve" && disposition !== "release") ||
      typeof amount !== "string" || !/^\d{1,14}(\.\d{1,6})?$/.test(amount) || quantity(amount) === zero
    )) {
      return NextResponse.json({ error: "Choose an issued material, destination, return quantity, and stock disposition." }, { status: 400 });
    }
    if (!reserving && !releasing && !issuing && !returning && (
      ![estimateId, itemId].every(id => typeof id === "string" && idPattern.test(id)) ||
      typeof line !== "string" || line.length > 24 || !/^[1-9]\d*(\.[1-9]\d*)?$/.test(line)
    )) {
      return NextResponse.json({ error: "Choose an awarded material and inventory item." }, { status: 400 });
    }

    const result = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: editors,
      });
      const project = await client.query(
        `SELECT p.record_id FROM public.projects p
         JOIN public.opossum_records r ON (r.workspace_id,r.id) = (p.workspace_id,p.record_id)
         WHERE p.workspace_id=$1 AND p.record_id=$2 AND r.lifecycle_status='active'
         FOR NO KEY UPDATE OF p FOR SHARE OF r`, [workspaceId, projectId]
      );
      if (!project.rowCount) return { status: 404, error: "Project unavailable." };

      if (returning) {
        const keepReserved = disposition === "reserve";
        const prior = await client.query<{ matches: boolean }>(
          `SELECT (r.project_id=$3 AND t.issue_id=$4 AND t.quantity=$5::numeric
                  AND b.location_id=$6 AND (t.restock_reservation_id IS NOT NULL)=$7::boolean) AS matches
           FROM public.project_material_returns t
           JOIN public.project_material_issues i ON (i.workspace_id,i.id)=(t.workspace_id,t.issue_id)
           JOIN public.project_material_reservations r ON (r.workspace_id,r.id)=(i.workspace_id,i.reservation_id)
           JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(t.workspace_id,t.movement_id)
           JOIN public.inventory_stock_balances b ON (b.workspace_id,b.id)=(m.workspace_id,m.balance_id)
           WHERE t.workspace_id=$1 AND t.id=$2`, [workspaceId, requestId, projectId, issueId, amount, locationId, keepReserved]
        );
        if (prior.rowCount) return prior.rows[0].matches ? { status: 200 } :
          { status: 409, error: "This request already identifies a different material return." };

        const source = await client.query<{ itemId: string; lotId: string | null; quantity: string }>(
          `SELECT r.item_id AS "itemId", b.lot_id AS "lotId", i.quantity::text
           FROM public.project_material_issues i
           JOIN public.project_material_reservations r ON (r.workspace_id,r.id)=(i.workspace_id,i.reservation_id)
           JOIN public.inventory_stock_movements m ON (m.workspace_id,m.id)=(i.workspace_id,i.movement_id)
           JOIN public.inventory_stock_balances b ON (b.workspace_id,b.id)=(m.workspace_id,m.balance_id)
           WHERE i.workspace_id=$1 AND r.project_id=$2 AND i.id=$3
           FOR UPDATE OF i`, [workspaceId, projectId, issueId]
        );
        const issue = source.rows[0];
        if (!issue) return { status: 404, error: "Project material issue unavailable." };
        const returned = await client.query<{ amount: string }>(
          `SELECT coalesce(sum(quantity),0)::text AS amount
           FROM public.project_material_returns WHERE workspace_id=$1 AND issue_id=$2`, [workspaceId, issueId]
        );
        if (quantity(returned.rows[0].amount) + quantity(amount) > quantity(issue.quantity)) {
          return { status: 409, error: "The return exceeds the remaining issued quantity." };
        }

        const destination = await client.query(
          `SELECT 1 FROM public.inventory_locations l
           JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
           WHERE l.workspace_id=$1 AND l.id=$2 AND l.archived_at IS NULL AND w.archived_at IS NULL`,
          [workspaceId, locationId]
        );
        if (!destination.rowCount) return { status: 409, error: "Choose an active return location." };
        await client.query(
          "SELECT pg_advisory_xact_lock(public.inventory_reservation_stock_lock($1::uuid,$2::uuid,$3::uuid))",
          [workspaceId, issue.itemId, locationId]
        );

        const posted = await client.query<{ movement: { movementId: string; replayed?: boolean } }>(
          `SELECT public.post_inventory_stock(
             $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
             'received'::text,$8::numeric,$9::text,''::text,''::text,NULL::numeric
           ) AS movement`,
          [workspaceId, session.user.id, session.id, requestId, issue.itemId, locationId, issue.lotId, amount,
            `Returned from project ${projectId}, issue ${issueId}`]
        );
        const movement = posted.rows[0]?.movement;
        if (!movement || movement.replayed || !idPattern.test(movement.movementId)) {
          throw new Error("The project return did not create a new inventory movement.");
        }
        if (keepReserved) {
          await client.query(
            `INSERT INTO public.project_material_reservations
               (workspace_id,id,project_id,item_id,location_id,quantity,reserved_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [workspaceId, requestId, projectId, issue.itemId, locationId, amount, session.user.id]
          );
        }
        const restockId = keepReserved ? requestId : null;
        await client.query(
          `INSERT INTO public.project_material_returns (workspace_id,id,issue_id,movement_id,quantity,restock_reservation_id)
           VALUES ($1,$2,$3,$4,$5,$6)`, [workspaceId, requestId, issueId, movement.movementId, amount, restockId]
        );
        await client.query(
          `INSERT INTO public.opossum_audit_log (workspace_id,actor_user_id,record_id,module_key,action,new_data)
           VALUES ($1,$2,$3,'projects','project.material_returned',jsonb_build_object(
             'issueId',$4::uuid,'movementId',$5::uuid,'quantity',$6::numeric,'locationId',$7::uuid,
             'reservationId',$8::uuid))`,
          [workspaceId, session.user.id, projectId, issueId, movement.movementId, amount, locationId, restockId]
        );
        return { status: 200 };
      }

      if (issuing) {
        const prior = await client.query<{ matches: boolean }>(
          `SELECT (r.project_id=$3 AND i.reservation_id=$4 AND m.balance_id=$5 AND i.quantity=$6::numeric) AS matches
           FROM public.project_material_issues i
           JOIN public.project_material_reservations r ON (r.workspace_id,r.id)=(i.workspace_id,i.reservation_id)
           JOIN public.inventory_stock_movements m ON m.id=i.movement_id
           WHERE i.workspace_id=$1 AND i.id=$2`, [workspaceId, requestId, projectId, reservationId, balanceId, amount]
        );
        if (prior.rowCount) return prior.rows[0].matches ? { status: 200 } :
          { status: 409, error: "This request already identifies a different material issue." };

        const stock = await client.query<{ itemId: string; locationId: string; lotId: string | null; quantity: string }>(
          `SELECT b.item_id AS "itemId", b.location_id AS "locationId", b.lot_id AS "lotId", b.quantity::text
           FROM public.project_material_reservations r
           JOIN public.inventory_stock_balances b ON (b.workspace_id,b.item_id,b.location_id)=(r.workspace_id,r.item_id,r.location_id)
           JOIN public.inventory_items item ON (item.workspace_id,item.record_id,item.unit_id)=(b.workspace_id,b.item_id,b.unit_id)
           WHERE r.workspace_id=$1 AND r.project_id=$2 AND r.id=$3 AND b.id=$4 AND r.released_at IS NULL`,
          [workspaceId, projectId, reservationId, balanceId]
        );
        const target = stock.rows[0];
        if (!target || quantity(target.quantity) < quantity(amount)) {
          return { status: 409, error: "The selected stock batch no longer has that quantity. Refresh and try again." };
        }
        const updated = await client.query(
          `UPDATE public.project_material_reservations SET issued_quantity=issued_quantity+$4::numeric
           WHERE workspace_id=$1 AND project_id=$2 AND id=$3 AND released_at IS NULL
             AND issued_quantity+$4::numeric <= quantity
           RETURNING id`, [workspaceId, projectId, reservationId, amount]
        );
        if (!updated.rowCount) return { status: 409, error: "The amount exceeds the remaining reservation." };

        const posted = await client.query<{ movement: { movementId: string; replayed?: boolean } }>(
          `SELECT public.post_inventory_stock(
             $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
             'consumed'::text,$8::numeric,$9::text,''::text,''::text,NULL::numeric
           ) AS movement`,
          [workspaceId, session.user.id, session.id, requestId, target.itemId, target.locationId, target.lotId, amount,
            `Issued to project ${projectId}`]
        );
        const movement = posted.rows[0]?.movement;
        if (!movement || movement.replayed || !idPattern.test(movement.movementId)) {
          throw new Error("The project issue did not create a new inventory movement.");
        }
        await client.query(
          `INSERT INTO public.project_material_issues (workspace_id,id,reservation_id,movement_id,quantity)
           VALUES ($1,$2,$3,$4,$5)`, [workspaceId, requestId, reservationId, movement.movementId, amount]
        );
        await client.query(
          `INSERT INTO public.opossum_audit_log (workspace_id,actor_user_id,record_id,module_key,action,new_data)
           VALUES ($1,$2,$3,'projects','project.material_issued',jsonb_build_object(
             'reservationId',$4::uuid,'movementId',$5::uuid,'quantity',$6::numeric))`,
          [workspaceId, session.user.id, projectId, reservationId, movement.movementId, amount]
        );
        return { status: 200 };
      }

      if (releasing) {
        const released = await client.query(
          `UPDATE public.project_material_reservations
           SET released_by=$4, released_at=clock_timestamp()
           WHERE workspace_id=$1 AND project_id=$2 AND id=$3 AND released_at IS NULL AND issued_quantity < quantity
           RETURNING id`, [workspaceId, projectId, requestId, session.user.id]
        );
        if (released.rowCount) {
          await auditReservation(client, workspaceId, projectId, session.user.id, requestId, "project.material_released");
        } else {
          const prior = await client.query(
            "SELECT 1 FROM public.project_material_reservations WHERE workspace_id=$1 AND project_id=$2 AND id=$3",
            [workspaceId, projectId, requestId]
          );
          if (!prior.rowCount) return { status: 404, error: "Reservation unavailable." };
        }
        return { status: 200 };
      }

      if (reserving) {
        const prior = await client.query<{ matches: boolean }>(
          `SELECT (project_id=$3 AND item_id=$4 AND location_id=$5 AND quantity=$6::numeric) AS matches
           FROM public.project_material_reservations WHERE workspace_id=$1 AND id=$2`,
          [workspaceId, requestId, projectId, itemId, locationId, amount]
        );
        if (prior.rowCount) return prior.rows[0].matches ? { status: 200 } :
          { status: 409, error: "This request already identifies a different reservation." };

        const { materials } = await readRequirements(client, workspaceId, projectId);
        const requirement = materials.get(itemId.toLowerCase());
        if (!requirement || requirement.status !== "matched") {
          return { status: 409, error: "Match this item to the awarded material before reserving stock." };
        }

        const target = await client.query(
          `SELECT 1
           FROM public.inventory_items i
           JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
           JOIN public.inventory_locations l ON l.workspace_id=i.workspace_id AND l.id=$3
           JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id)
           WHERE i.workspace_id=$1 AND i.record_id=$2 AND r.lifecycle_status='active'
             AND l.archived_at IS NULL AND w.archived_at IS NULL
           FOR SHARE OF r,l,w`, [workspaceId, itemId, locationId]
        );
        if (!target.rowCount) return { status: 409, error: "Choose an active item and stock location." };
        const held = await client.query<{ amount: string }>(
          `SELECT (
             coalesce(sum(CASE WHEN r.released_at IS NULL THEN r.quantity ELSE r.issued_quantity END),0) -
             coalesce((
               SELECT sum(t.quantity)
               FROM public.project_material_returns t
               JOIN public.project_material_issues i ON (i.workspace_id,i.id)=(t.workspace_id,t.issue_id)
               JOIN public.project_material_reservations source ON (source.workspace_id,source.id)=(i.workspace_id,i.reservation_id)
               WHERE source.workspace_id=$1 AND source.project_id=$2 AND source.item_id=$3
             ),0)
           )::text AS amount
           FROM public.project_material_reservations r
           WHERE r.workspace_id=$1 AND r.project_id=$2 AND r.item_id=$3`,
          [workspaceId, projectId, itemId]
        );
        if (quantity(held.rows[0].amount) + quantity(amount) > requirement.required) {
          return { status: 409, error: "The net used and reserved quantities would exceed this project's award." };
        }
        await client.query(
          `INSERT INTO public.project_material_reservations (workspace_id,id,project_id,item_id,location_id,quantity,reserved_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`, [workspaceId, requestId, projectId, itemId, locationId, amount, session.user.id]
        );
        await auditReservation(client, workspaceId, projectId, session.user.id, requestId, "project.material_reserved");
        return { status: 200 };
      }

      const award = await client.query<Award>(
        `SELECT a.estimate_id AS "estimateId", a.revision::text,
                h.snapshot->>'reference_number' AS reference, h.snapshot->'lines' AS lines
         FROM public.estimate_awards a
         JOIN public.award_work_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision) =
                                            (a.workspace_id,a.estimate_id,a.revision)
         WHERE a.workspace_id=$1 AND a.project_id=$2 AND a.estimate_id=$3`, [workspaceId, projectId, estimateId]
      );
      const material = award.rows[0] && materialLines(award.rows[0]).find(row => row.source.line === line);
      if (!material) return { status: 404, error: "Awarded material unavailable." };

      const previous = await client.query<{ itemId: string }>(
        `SELECT item_id AS "itemId" FROM public.project_material_matches
         WHERE workspace_id=$1 AND estimate_id=$2 AND line_key=$3`, [workspaceId, estimateId, line]
      );
      const priorId = previous.rows[0]?.itemId ?? material.part.sourceInventoryItemId?.toLowerCase();
      const selectedId = itemId.toLowerCase();
      const ids = [selectedId];
      if (priorId && idPattern.test(priorId) && priorId !== selectedId) ids.push(priorId);
      const items = await client.query<Pick<Stock, "id" | "unitCode" | "unitName">>(
        `SELECT i.record_id AS id, u.code AS "unitCode", u.name AS "unitName" ${activeInventory}
         WHERE i.workspace_id=$1 AND i.record_id=ANY($2::uuid[]) AND r.lifecycle_status='active'
         ORDER BY i.record_id FOR SHARE OF i,r,u`, [workspaceId, ids]
      );
      const selected = items.rows.find(item => item.id === selectedId);
      if (!selected || !matchesUnit(selected, material.part.unit)) {
        return { status: 409, error: "Choose an active inventory item with the same unit as the awarded line." };
      }
      const prior = items.rows.find(item => item.id === priorId);
      if (prior && matchesUnit(prior, material.part.unit)) {
        return prior.id === selectedId ? { status: 200 } :
          { status: 409, error: "This material already has a compatible inventory match. Refresh the project." };
      }

      await client.query(
        `INSERT INTO public.project_material_matches (workspace_id,estimate_id,line_key,item_id,matched_by)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (workspace_id, estimate_id, line_key) DO UPDATE
         SET item_id=EXCLUDED.item_id, matched_by=EXCLUDED.matched_by, matched_at=clock_timestamp()`,
        [workspaceId, estimateId, line, selectedId, session.user.id]
      );
      await client.query(
        `INSERT INTO public.opossum_audit_log (workspace_id,actor_user_id,record_id,module_key,action,previous_data,new_data)
         VALUES ($1,$2,$3,'projects','project.material_matched',
                 jsonb_build_object('inventoryItemId',$4::text),
                 jsonb_build_object('estimateId',$5::uuid,'revision',$6::text,'line',$7::text,'inventoryItemId',$8::uuid))`,
        [workspaceId, session.user.id, projectId, priorId ?? null, estimateId, award.rows[0].revision, line, selectedId]
      );
      return { status: 200 };
    });

    return result.status === 200 ? NextResponse.json({ ok: true }) :
      NextResponse.json({ error: result.error }, { status: result.status });
  } catch (error) {
    if (error instanceof TransactionAccessError) return NextResponse.json({ error: error.message }, { status: error.status });
    const code = (error as { code?: string } | null)?.code;
    if (code === "P0043") return NextResponse.json({ error: "The return exceeds the remaining issued quantity." }, { status: 409 });
    if (code === "P0041") return NextResponse.json({ error: "There is insufficient unreserved stock at this location." }, { status: 409 });
    if (code === "40001" || code === "40P01") return NextResponse.json({ error: "Stock changed during this request. Refresh and try again." }, { status: 409 });
    console.error("Project material update failed", error);
    return NextResponse.json({ error: "Could not update project materials." }, { status: 500 });
  }
}

// Workspace material catalog 063

// OPOSSUM post-award materials 065
