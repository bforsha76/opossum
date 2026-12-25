-- P1-C.2. Forward only. Existing links retain their original source and timestamp.
ALTER TABLE public.material_identity_links
 DROP CONSTRAINT material_identity_links_link_source_check,
 ALTER COLUMN link_source DROP DEFAULT,
 ADD COLUMN award_estimate_id uuid,
 ADD COLUMN approved_by uuid,
 ADD COLUMN approval_session uuid,
 ADD CONSTRAINT material_link_origin CHECK (
  approval_session IS NULL AND (
  (link_source='baseline_reconciliation' AND award_estimate_id IS NULL AND approved_by IS NULL) OR
  (link_source='estimate_award' AND award_estimate_id IS NOT NULL AND approved_by IS NOT NULL))),
 ADD FOREIGN KEY(workspace_id,award_estimate_id) REFERENCES public.estimate_awards(workspace_id,estimate_id) ON DELETE RESTRICT,
 ADD FOREIGN KEY(workspace_id,approved_by) REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT;

-- Validate the actual saved revision, including every occurrence of a repeated component.
CREATE FUNCTION public.check_award_material_source(w uuid,e uuid,c uuid,u uuid,s uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE ok boolean;
BEGIN
 PERFORM public.authorize_inventory_registration(w,u,s);
 IF NOT EXISTS (SELECT FROM public.workspace_members WHERE workspace_id=w AND user_id=u
  AND status='active' AND role IN ('owner','admin') FOR SHARE) THEN
  RAISE EXCEPTION 'Owner or admin required to register an award material.' USING ERRCODE='42501';
 END IF;
 SELECT count(*)>0 AND bool_and(
  lower(btrim(coalesce(p.part->>'unit','')))=lower(btrim(m.unit))
  AND lower(btrim(coalesce(p.part->>'description','')))=lower(btrim(m.name))
 ) INTO ok
 FROM public.estimate_awards a JOIN public.estimate_revisions h
 ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
 JOIN public.estimate_material_catalog m ON m.workspace_id=a.workspace_id AND m.id=c
 CROSS JOIN LATERAL jsonb_array_elements(h.snapshot->'lines') l(line)
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.line->'group')='object'
   THEN l.line#>'{group,parts}' ELSE jsonb_build_array(l.line) END) p(part)
 WHERE a.workspace_id=w AND a.estimate_id=e AND a.recorded_by=u
 AND a.xmin=pg_current_xact_id()::xid
 AND l.line->>'category'='material' AND p.part->>'category'='material'
 AND lower(p.part->>'sourceInventoryItemId')=c::text
 AND m.archived_at IS NULL AND m.hardwood IS NULL;
 IF ok IS NOT TRUE THEN
  RAISE EXCEPTION 'Expected matching material on a new award in this transaction.' USING ERRCODE='55000';
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.check_award_material_source(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;

-- A direct write cannot bind a legacy item or attach an arbitrary supplier SKU.
CREATE FUNCTION public.guard_award_material_link() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.link_source IS DISTINCT FROM 'estimate_award' OR NEW.approval_session IS NULL THEN
  RAISE EXCEPTION 'Authorized award registration required.' USING ERRCODE='55000';
 END IF;
 PERFORM public.check_award_material_source(NEW.workspace_id,NEW.award_estimate_id,
   NEW.catalog_id,NEW.approved_by,NEW.approval_session);
 IF NOT EXISTS (
  SELECT FROM public.material_identity_candidates v
  JOIN public.inventory_item_registrations r ON (r.workspace_id,r.item_id)=(v.workspace_id,v.candidate_inventory_id)
  JOIN public.inventory_item_stock_locations t ON (t.workspace_id,t.item_id)=(r.workspace_id,r.item_id)
  JOIN public.inventory_locations l ON (l.workspace_id,l.id)=(t.workspace_id,t.location_id)
  JOIN public.inventory_warehouses b ON (b.workspace_id,b.id)=(l.workspace_id,l.warehouse_id)
  WHERE v.workspace_id=NEW.workspace_id AND v.catalog_id=NEW.catalog_id
   AND v.candidate_inventory_id=NEW.inventory_item_id AND v.candidate_status='eligible'
   AND cardinality(v.other_name_candidates)=0
   AND r.actor_user_id=NEW.approved_by AND t.assigned_by=NEW.approved_by
   AND r.xmin=pg_current_xact_id()::xid AND r.registration_mode='deferred'
   AND r.opening_quantity=0 AND r.opening_movement_id IS NULL
   AND l.archived_at IS NULL AND b.archived_at IS NULL
 ) THEN RAISE EXCEPTION 'Expected a new compatible zero-stock registration.' USING ERRCODE='55000'; END IF;
 NEW.approval_session:=NULL;
 NEW.linked_at:=clock_timestamp();
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_award_material_link() FROM PUBLIC;
DROP TRIGGER material_identity_links_immutable ON public.material_identity_links;
CREATE TRIGGER material_identity_links_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON public.material_identity_links FOR EACH STATEMENT EXECUTE FUNCTION public.reject_material_identity_link_mutation();
CREATE TRIGGER material_identity_links_award_only BEFORE INSERT ON public.material_identity_links
 FOR EACH ROW EXECUTE FUNCTION public.guard_award_material_link();

-- Call after award insertion, before commit. Use sorted catalog IDs in multi-item awards.
CREATE FUNCTION public.register_award_material(w uuid,e uuid,c uuid,u uuid,s uuid,loc uuid,expected_revision integer)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE m public.estimate_material_catalog%ROWTYPE; cats uuid[]; units uuid[];
 item uuid; answer jsonb; prior uuid; state text;
BEGIN
 PERFORM public.check_award_material_source(w,e,c,u,s);
 SELECT * INTO STRICT m FROM public.estimate_material_catalog WHERE workspace_id=w AND id=c FOR UPDATE;
 IF m.revision IS DISTINCT FROM expected_revision OR m.archived_at IS NOT NULL OR m.hardwood IS NOT NULL THEN
  RAISE EXCEPTION 'Review changed or specialized material.' USING ERRCODE='55000';
 END IF;
 SELECT v.candidate_status,l.inventory_item_id,v.candidate_inventory_id INTO STRICT state,prior,item
 FROM public.material_identity_candidates v LEFT JOIN public.material_identity_links l
 ON (l.workspace_id,l.catalog_id)=(v.workspace_id,v.catalog_id) WHERE v.workspace_id=w AND v.catalog_id=c;
 IF prior IS NOT NULL AND state='eligible' AND prior=item THEN
  RETURN prior;
 END IF;
 IF prior IS NOT NULL OR state IS DISTINCT FROM 'catalog_only' OR EXISTS (
  SELECT FROM public.estimate_material_catalog x WHERE x.workspace_id=w AND x.id<>c AND x.archived_at IS NULL
  AND lower(btrim(regexp_replace(x.name,'[[:space:]]+',' ','g')))=lower(btrim(regexp_replace(m.name,'[[:space:]]+',' ','g')))
 ) THEN RAISE EXCEPTION 'Material requires manual identity review.' USING ERRCODE='55000'; END IF;
 PERFORM 1 FROM public.inventory_locations l JOIN public.inventory_warehouses b
 ON (b.workspace_id,b.id)=(l.workspace_id,l.warehouse_id)
 WHERE l.workspace_id=w AND l.id=loc AND l.archived_at IS NULL AND b.archived_at IS NULL FOR SHARE OF l,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'Select an active workspace location.' USING ERRCODE='22023'; END IF;
 SELECT array_agg(id) INTO cats FROM public.inventory_categories WHERE workspace_id=w AND archived_at IS NULL
  AND lower(btrim(name))=lower(btrim(m.category));
 SELECT array_agg(id) INTO units FROM public.inventory_units WHERE workspace_id=w AND archived_at IS NULL
  AND lower(btrim(m.unit)) IN (lower(btrim(name)),lower(btrim(code)));
 IF cardinality(cats) IS DISTINCT FROM 1 OR cardinality(units) IS DISTINCT FROM 1 THEN
  RAISE EXCEPTION 'An unambiguous active category and unit are required.' USING ERRCODE='55000';
 END IF;
 answer:=public.register_inventory_item(w,u,s,gen_random_uuid(),jsonb_build_object(
  'name',m.name,'sku',m.sku,'categoryId',cats[1],'unitId',units[1],
  'registrationMode','deferred','currencyCode','USD','unitCost',m.unit_cost,'openingQuantity',0));
 item:=(answer->>'itemId')::uuid;
 INSERT INTO public.inventory_item_stock_locations(workspace_id,item_id,location_id,assigned_by) VALUES(w,item,loc,u);
 INSERT INTO public.material_identity_links(workspace_id,catalog_id,inventory_item_id,link_source,award_estimate_id,approved_by,approval_session)
 VALUES(w,c,item,'estimate_award',e,u,s);
 INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
 VALUES(w,u,item,'inventory','inventory.award_material_registered',
 jsonb_build_object('catalogId',c,'estimateId',e,'locationId',loc,'catalogRevision',m.revision));
 RETURN item;
END;
$$;
REVOKE ALL ON FUNCTION public.register_award_material(uuid,uuid,uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
