import "server-only";

import type { PoolClient } from "pg";

export const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const scale = BigInt(1000000);
export const zero = BigInt(0);

type Line = {
  category: string;
  description: string;
  quantity: string | number;
  unit: string;
  sourceInventoryItemId?: string | null;
  group?: { parts: Line[] } | null;
};

type Award = {
  projectId: string;
  estimateId: string;
  reference: string;
  revision: string;
  lines: Line[];
};

export type Stock = { id: string; name: string; unitCode: string; unitName: string; quantity: string; stockLocation: string | null };
export type Source = { estimateId: string; reference: string; revision: string; line: string; description: string; group: string | null };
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

export function quantity(value: string | number) {
  const text = String(value);
  if (!/^\d+(\.\d{1,6})?$/.test(text)) throw new Error("Invalid material quantity in awarded revision or inventory.");
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * scale + BigInt(fraction.padEnd(6, "0"));
}

export function display(value: bigint) {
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
        description: part.description,
        group: line.group ? line.description : null,
      },
    }] : []);
  });
}

export function normalizeUnit(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function matchesUnit(stock: { unitCode: string; unitName: string }, unit: string) {
  return [stock.unitCode, stock.unitName].some(label => normalizeUnit(label) === normalizeUnit(unit));
}

export const activeInventory = `
  FROM public.inventory_items i
  JOIN public.opossum_records r ON (r.workspace_id,r.id) = (i.workspace_id,i.record_id)
  JOIN public.inventory_units u ON (u.workspace_id,u.id) = (i.workspace_id,i.unit_id)
`;
export const preferredStockLocation = `
  LEFT JOIN public.inventory_item_stock_locations m ON (m.workspace_id,m.item_id)=(i.workspace_id,i.record_id)
  LEFT JOIN public.inventory_locations l ON (l.workspace_id,l.id)=(m.workspace_id,m.location_id) AND l.archived_at IS NULL
  LEFT JOIN public.inventory_warehouses w ON (w.workspace_id,w.id)=(l.workspace_id,l.warehouse_id) AND w.archived_at IS NULL
`;
const matchKey = (estimateId: string, line: string) => `${estimateId}:${line}`;

export async function readMaterialDemand(client: PoolClient, workspaceId: string, projectIds: string[]) {
  const awards = await client.query<Award>(
    `SELECT a.project_id AS "projectId", a.estimate_id AS "estimateId", a.revision::text,
            h.snapshot->>'reference_number' AS reference, h.snapshot->'lines' AS lines
     FROM public.estimate_awards a
     JOIN public.award_work_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision) =
                                        (a.workspace_id,a.estimate_id,a.revision)
     WHERE a.workspace_id=$1 AND a.project_id=ANY($2::uuid[])
     ORDER BY a.recorded_at, a.estimate_id`, [workspaceId, projectIds]
  );
  const mappings = await client.query<{ estimateId: string; line: string; itemId: string }>(
    `SELECT m.estimate_id AS "estimateId", m.line_key AS line, m.item_id AS "itemId"
     FROM public.project_material_matches m
     JOIN public.estimate_awards a USING (workspace_id, estimate_id)
     WHERE a.workspace_id=$1 AND a.project_id=ANY($2::uuid[])`, [workspaceId, projectIds]
  );
  const matchedIds = new Map(mappings.rows.map(row => [matchKey(row.estimateId, row.line), row.itemId]));
  const lines = awards.rows.flatMap((award) => materialLines(award).map(({ part, source }) => {
    const key = matchKey(source.estimateId, source.line);
    return { projectId: award.projectId, part, source, key, itemId: matchedIds.get(key) ?? part.sourceInventoryItemId?.toLowerCase() };
  }));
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
  return { awardCount: awards.rowCount, lines, stock };
}


type Candidate={catalog:string;title:string;catalogUnit:string;sku:string;live:string;unitCode:string;unitName:string};
function chooseCatalogItem(rows:Candidate[],description:string,unit:string){
  if(rows.length!==1)return;
  const row=rows[0];
  const normalize=(s:string)=>s.trim().toLowerCase().replace(/\s+/g," ");
  if(normalize(row.title)!==normalize(description)||!matchesUnit(row,unit)||!matchesUnit(row,row.catalogUnit))return;
  return row;
}

export async function matchCatalogItems(c:PoolClient,w:string,p:string,user:string){
  const {lines,stock}=await readMaterialDemand(c,w,[p]);
  const pending=lines.filter(({part,itemId})=>itemId&&idPattern.test(itemId)&&itemId===part.sourceInventoryItemId?.toLowerCase()&&!stock.has(itemId));
  if(!pending.length)return 0;
  const ids=Array.from(new Set(pending.map(line=>line.itemId)));
  const candidates=await c.query<Candidate>(`
    SELECT a.id AS catalog,a.name AS title,a.unit AS "catalogUnit",a.sku,
      i.record_id AS live,u.code AS "unitCode",u.name AS "unitName"
    FROM public.estimate_material_catalog a
    JOIN public.material_identity_links l ON (l.workspace_id,l.catalog_id)=(a.workspace_id,a.id)
    JOIN public.material_identity_candidates v ON (v.workspace_id,v.catalog_id)=(a.workspace_id,a.id)
      AND v.candidate_status='eligible' AND v.candidate_inventory_id=l.inventory_item_id
    JOIN public.inventory_items i ON (i.workspace_id,i.record_id)=(l.workspace_id,l.inventory_item_id)
    JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
    JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
    WHERE a.workspace_id=$1 AND a.id=ANY($2::uuid[]) AND a.archived_at IS NULL
      AND r.lifecycle_status='active' AND u.archived_at IS NULL
    ORDER BY a.id,i.record_id FOR SHARE OF a,i,r,u`,[w,ids]);
  let count=0;
  for(const {part,source,itemId} of pending){
    const item=chooseCatalogItem(candidates.rows.filter(x=>x.catalog===itemId),part.description,part.unit);
    if(!item)continue;
    const inserted=await c.query(`INSERT INTO public.project_material_matches
      (workspace_id,estimate_id,line_key,item_id,matched_by)
      SELECT $1,$2,$3,$4,$5 FROM public.estimate_awards
      WHERE workspace_id=$1 AND estimate_id=$2 AND project_id=$6 AND revision::text=$7
      ON CONFLICT(workspace_id,estimate_id,line_key) DO NOTHING`,
      [w,source.estimateId,source.line,item.live,user,p,source.revision]);
    if(!inserted.rowCount)continue;
    await c.query(`INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
      VALUES($1,$2,$3,'projects','project.material_matched',$4::jsonb)`,
      [w,user,p,JSON.stringify({estimateId:source.estimateId,revision:source.revision,line:source.line,
      inventoryItemId:item.live,catalogId:item.catalog,sku:item.sku,method:"material_identity_link"})]);
    count++;
  }
  return count;
}

export async function readRequirements(client: PoolClient, workspaceId: string, projectId: string) {
  const { awardCount, lines, stock } = await readMaterialDemand(client, workspaceId, [projectId]);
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
  return { awardCount, materials };
}

// OPOSSUM engineering automatic matches v1

// OPOSSUM post-award materials 065
