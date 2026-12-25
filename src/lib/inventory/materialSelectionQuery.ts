// Bound to the workspace authorized by the catalog transaction. A candidate
// may flag a conflict, but only a persistent link supplies a catalog balance.
export const materialSelectionQuery = `
WITH balances AS (
 SELECT item_id,location_id,sum(quantity) AS qty
 FROM public.inventory_stock_balances WHERE workspace_id=$1 GROUP BY item_id,location_id
), holds AS (
 SELECT item_id,location_id,sum(quantity-issued_quantity) AS qty
 FROM public.project_material_reservations WHERE workspace_id=$1 AND released_at IS NULL
 GROUP BY item_id,location_id
), stock AS (
 SELECT b.item_id,sum(b.qty) AS physical,
   sum(CASE WHEN l.archived_at IS NULL AND w.archived_at IS NULL AND w.id IS NOT NULL
     THEN greatest(b.qty-coalesce(h.qty,0),0) ELSE 0 END) AS free
 FROM balances b LEFT JOIN holds h USING(item_id,location_id)
 LEFT JOIN public.inventory_locations l ON l.workspace_id=$1 AND l.id=b.location_id
 LEFT JOIN public.inventory_warehouses w ON w.workspace_id=$1 AND w.id=l.warehouse_id
 GROUP BY b.item_id
), reserved AS (
 SELECT item_id,sum(qty) AS held FROM holds GROUP BY item_id
), live AS (
 SELECT i.record_id,i.name,i.sku,i.reference_number,i.unit_cost,i.supplier_name,
   g.name AS category,CASE WHEN length(u.name)<=40 THEN u.name ELSE u.code END AS unit,
   coalesce(t.held,0)::text AS held,coalesce(s.physical,0)::text AS physical,coalesce(s.free,0)::text AS free,
   (r.lifecycle_status='active' AND g.archived_at IS NULL AND u.archived_at IS NULL) AS active
 FROM public.inventory_items i
 JOIN public.opossum_records r ON r.workspace_id=i.workspace_id AND r.id=i.record_id
 JOIN public.inventory_units u ON u.workspace_id=i.workspace_id AND u.id=i.unit_id
 JOIN public.inventory_categories g ON g.workspace_id=i.workspace_id AND g.id=i.category_id
 LEFT JOIN reserved t ON t.item_id=i.record_id LEFT JOIN stock s ON s.item_id=i.record_id WHERE i.workspace_id=$1
), choices AS (
 SELECT c.id,l.inventory_item_id AS "liveId",c.name,c.sku,c.category,c.supplier,c.unit,
   c.unit_cost::float8 AS "unitCost",i.reference_number AS reference,
   CASE WHEN i.active AND v.candidate_status='eligible' AND v.candidate_inventory_id=i.record_id THEN i.free END AS available,
   CASE WHEN i.active AND v.candidate_status='eligible' AND v.candidate_inventory_id=i.record_id THEN i.physical END AS "onHand",
   CASE WHEN i.active AND v.candidate_status='eligible' AND v.candidate_inventory_id=i.record_id THEN i.held END AS reserved,
   CASE WHEN l.catalog_id IS NOT NULL THEN
      CASE WHEN i.active AND v.candidate_status='eligible' AND v.candidate_inventory_id=i.record_id
        THEN 'linked' ELSE 'review_link_changed' END
     WHEN v.candidate_status='eligible' THEN 'review_unconfirmed_link'
     ELSE v.candidate_status END AS state
 FROM public.estimate_material_catalog c
 JOIN public.material_identity_candidates v ON v.workspace_id=c.workspace_id AND v.catalog_id=c.id
 LEFT JOIN public.material_identity_links l ON l.workspace_id=c.workspace_id AND l.catalog_id=c.id
 LEFT JOIN live i ON i.record_id=l.inventory_item_id
 WHERE c.workspace_id=$1 AND c.archived_at IS NULL
 UNION ALL
 SELECT i.record_id,i.record_id,i.name,i.sku,i.category,i.supplier_name,i.unit,
   i.unit_cost::float8,i.reference_number,i.free,i.physical,i.held,
   CASE WHEN EXISTS (SELECT 1 FROM public.material_identity_candidates v
     WHERE v.workspace_id=$1 AND v.candidate_status LIKE 'review_%'
       AND i.record_id=ANY(v.historical_inventory_ids)) THEN 'review_historical_match'
     WHEN length(i.sku)>80 OR i.unit_cost>=999999999.995 THEN 'review_estimate_limits'
     ELSE 'live' END
 FROM live i WHERE i.active AND NOT EXISTS (
   SELECT 1 FROM public.material_identity_links l WHERE l.workspace_id=$1 AND l.inventory_item_id=i.record_id
 ) AND NOT EXISTS (
   SELECT 1 FROM public.estimate_material_catalog c WHERE c.workspace_id=$1
   AND (c.id=i.record_id OR lower(c.sku)=lower(btrim(i.sku)))
 )
)
SELECT * FROM choices ORDER BY lower(name),sku,id`;
