import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
import { idPattern } from "@/lib/projects/materialRequirements";
import { materialPriceUnit, type SupplierMaterialPrice } from "@/lib/suppliers/priceBook";
import { purchasingEditors, purchasingReaders } from "@/lib/suppliers/purchaseOrders";

class PriceError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const response = (data: object) => NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
const priceFields = `p.id,s.name AS supplier,p.material_sku AS sku,p.unit_key AS unit,p.unit_price::text AS price,
  p.effective_on::text AS "effectiveOn",p.valid_through::text AS "validThrough",p.source_reference AS source,
  CASE WHEN p.effective_on>CURRENT_DATE THEN 'scheduled'
       WHEN coalesce(p.valid_through,p.effective_on+30)<CURRENT_DATE THEN 'stale' ELSE 'current' END AS status`;
const priceSource = `FROM public.eligible_supplier_quotes p
  JOIN public.procurement_suppliers s ON (s.workspace_id,s.id)=(p.workspace_id,p.supplier_id)`;

function id(value: unknown) {
  if (typeof value !== "string" || !idPattern.test(value)) throw new PriceError("Choose a valid workspace, supplier, or request.");
  return value.toLowerCase();
}
function text(value: unknown, max: number) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || trimmed.length > max || /[\u0000-\u001f]/.test(trimmed)) throw new PriceError("Check the price book fields.");
  return trimmed;
}
function date(value: unknown) {
  const entry = text(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry) || entry.startsWith("0000") ||
      !Number.isFinite(Date.parse(entry)) || new Date(entry).toISOString().slice(0, 10) !== entry) {
    throw new PriceError("Enter a valid effective or expiration date.");
  }
  return entry;
}

async function handle(request: NextRequest, writing: boolean) {
  try {
    if (writing && !hasLocalRequestOrigin(request, request.headers.get("origin"))) throw new PriceError("Invalid request origin.", 403);
    const token = await getSessionCookie();
    const session = token ? await validateSession(token) : null;
    if (!session) throw new PriceError("Please sign in.", 401);

    const body = writing ? await request.json().catch(() => null) : Object.fromEntries(request.nextUrl.searchParams);
    if (!body || typeof body !== "object") throw new PriceError("Invalid price request.");
    const workspaceId = id(body.workspaceId);

    const data = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: writing ? purchasingEditors : purchasingReaders,
      });
      if (!writing && body.itemId !== undefined) {
        const item = (await client.query<{sku:string;unit:string}>(
          `SELECT upper(trim(i.sku)) sku, u.name AS unit FROM public.inventory_items i
           JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
           JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
           WHERE i.workspace_id=$1 AND i.record_id=$2 AND r.lifecycle_status='active'`,
          [workspaceId,id(body.itemId)])).rows[0];
        if(!item?.sku)throw new PriceError("Check the active item's SKU.");
        const suppliers=await client.query<{id:string;name:string}>("SELECT id,name FROM public.procurement_suppliers WHERE workspace_id=$1 ORDER BY name,id",[workspaceId]);
        const prices=await client.query<SupplierMaterialPrice>(`SELECT DISTINCT ON (p.supplier_id) ${priceFields} ${priceSource}
          WHERE p.workspace_id=$1 AND p.material_sku=$2 AND p.unit_key=$3 AND p.effective_on<=CURRENT_DATE
          ORDER BY p.supplier_id,p.effective_on DESC,p.recorded_at DESC,p.id`,[workspaceId,item.sku,materialPriceUnit(item.unit)]);
        return {...item,today:(await client.query("SELECT to_char(current_date,'YYYY-MM-DD') AS today")).rows[0].today,suppliers:suppliers.rows,prices:prices.rows};
      }
      if (!writing && body.sku !== undefined) {
        const sku = text(text(body.sku, 80).toUpperCase(), 80);
        const unit = materialPriceUnit(text(body.unit, 40));
        const quotes = await client.query<SupplierMaterialPrice>(
          `SELECT * FROM (
              SELECT DISTINCT ON (p.supplier_id) p.supplier_id, ${priceFields}
              ${priceSource}
              WHERE p.workspace_id=$1 AND p.material_sku=$2 AND p.unit_key=$3 AND p.effective_on<=CURRENT_DATE
              ORDER BY p.supplier_id,p.effective_on DESC,p.recorded_at DESC,p.id ASC
            ) quotes ORDER BY (status='current' AND price::numeric>0) DESC,price::numeric,supplier_id`, [workspaceId, sku, unit]
        );
        return { prices: quotes.rows };
      }
      if (!writing) {
        const prices = await client.query<SupplierMaterialPrice>(
          `SELECT ${priceFields},p.supplier_id AS "supplierId",p.supersedes,
             n.material_sku AS "replacedBy",prev.material_sku AS "correctedFrom"
           FROM public.supplier_material_prices p
           JOIN public.procurement_suppliers s ON (s.workspace_id,s.id)=(p.workspace_id,p.supplier_id)
           LEFT JOIN public.supplier_material_prices n ON n.workspace_id=p.workspace_id AND n.supersedes=p.id
           LEFT JOIN public.supplier_material_prices prev ON prev.workspace_id=p.workspace_id AND prev.id=p.supersedes
           WHERE p.workspace_id=$1 ORDER BY p.recorded_at DESC,p.id DESC LIMIT 100`, [workspaceId]
        );
        const suppliers = await client.query<{ id: string; name: string }>(
          "SELECT id,name FROM public.procurement_suppliers WHERE workspace_id=$1 ORDER BY name,id", [workspaceId]
        );
        return { prices: prices.rows, suppliers: suppliers.rows };
      }

      const supplierId = id(body.supplierId);
      const requestId = id(body.requestId);
      const sku = text(text(body.sku, 80).toUpperCase(), 80);
      const unit = materialPriceUnit(text(body.unit, 40));
      const original=body.supersedes?id(body.supersedes):null;
      if(body.itemId&&original)throw new PriceError("Correct quotes in the Price Book.");
      const selected=body.itemId
        ?await client.query<{sku:string;unit:string}>(`SELECT upper(trim(i.sku)) sku,u.name AS unit FROM public.inventory_items i
          JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
          JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
          WHERE i.workspace_id=$1 AND i.record_id=$2 AND r.lifecycle_status='active' FOR SHARE OF i,r,u`,[workspaceId,id(body.itemId)])
        :await client.query<{sku:string;unit:string}>("SELECT sku,unit FROM public.estimate_material_catalog WHERE workspace_id=$1 AND id=$2 AND archived_at IS NULL FOR SHARE",[workspaceId,id(body.catalogId)]);
      const material=selected.rows[0];
      if(!material||material.sku!==sku||materialPriceUnit(material.unit)!==unit)throw new PriceError("Material changed. Reload and select it again.",409);
      if(original){
        if(original===requestId)throw new PriceError("Invalid correction.");
        const prior=await client.query("SELECT id FROM public.supplier_material_prices WHERE workspace_id=$1 AND id=$2 FOR UPDATE",[workspaceId,original]);
        if(!prior.rowCount)throw new PriceError("Original quote unavailable.",404);
        const newer=await client.query("SELECT id FROM public.supplier_material_prices WHERE workspace_id=$1 AND supersedes=$2",[workspaceId,original]);
        if(newer.rowCount&&newer.rows[0].id!==requestId)throw new PriceError("Already corrected. Refresh the Price Book.",409);
      }
      const price = text(body.price, 12);
      if (!/^\d{1,9}(\.\d{1,2})?$/.test(price)) throw new PriceError("Enter a non-negative price with up to two decimal places.");
      const effective = date(body.effective);
      const expiry = body.expiry ? date(body.expiry) : null;
      if (expiry && expiry < effective) throw new PriceError("Expiration must be on or after the effective date.");
      const source = text(body.source, 200);
      const values = [workspaceId, requestId, supplierId, sku, unit, price, effective, expiry, source, session.user.id,original];
      const inserted = await client.query(
        `INSERT INTO public.supplier_material_prices
           (workspace_id,id,supplier_id,material_sku,unit_key,unit_price,effective_on,valid_through,source_reference,recorded_by,supersedes)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
         FROM public.procurement_suppliers WHERE workspace_id=$1 AND id=$3
         ON CONFLICT (workspace_id,id) DO NOTHING RETURNING id`, values
      );
      if (!inserted.rowCount) {
        const existing = await client.query<{ matches: boolean }>(
          `SELECT (supplier_id=$3 AND material_sku=$4 AND unit_key=$5 AND unit_price=$6::numeric
                   AND effective_on=$7::date AND valid_through IS NOT DISTINCT FROM $8::date
                   AND source_reference=$9 AND recorded_by=$10 AND supersedes IS NOT DISTINCT FROM $11::uuid) AS matches
           FROM public.supplier_material_prices WHERE workspace_id=$1 AND id=$2`, values
        );
        if (!existing.rows[0]) throw new PriceError("Choose a supplier from this workspace.");
        if (!existing.rows[0].matches) throw new PriceError("This request already identifies a different price entry.", 409);
      }
      return { id: requestId };
    });
    return response(data);
  } catch (error) {
    if (error instanceof PriceError || error instanceof TransactionAccessError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Supplier price book failed", error);
    return NextResponse.json({ error: "Could not load or save supplier prices." }, { status: 500 });
  }
}
export function GET(request: NextRequest) { return handle(request, false); }
export function POST(request: NextRequest) { return handle(request, true); }

// Matched material vendor price v1

// OPOSSUM lowest current quote v1

// OPOSSUM supplier corrections 064
