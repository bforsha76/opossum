-- OPOSSUM CORE P3-C.2c.1: Engineering technical component register.
-- CANDIDATE ONLY. Requires rehearsal, fixture and auth verification before deployment.
-- Runner owns the transaction. Additive DDL; no backfill or operational writes.
-- Commands: INSERT into engineering_component_events with scope, request_id,
-- kind, actor, session_check and command_payload. All resulting rows are sealed.
-- See accompanying command contract. No direct child-table writes.

CREATE TABLE public.engineering_components (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, component_id uuid NOT NULL,
 component_number text NOT NULL CHECK (component_number ~ '^[A-Z0-9][A-Z0-9._/-]{0,63}$'),
 PRIMARY KEY (workspace_id,project_id,component_id),
 UNIQUE (workspace_id,project_id,component_number),
 FOREIGN KEY (workspace_id,project_id) REFERENCES public.projects(workspace_id,record_id) ON DELETE RESTRICT
);

CREATE TABLE public.engineering_component_revisions (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, component_id uuid NOT NULL,
 revision_no integer NOT NULL CHECK (revision_no>0), revision_id uuid NOT NULL,
 component_kind text NOT NULL CHECK (component_kind IN ('part','assembly','detail','other')),
 title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
 category text CHECK (length(category) BETWEEN 1 AND 80),
 description text CHECK (length(description) BETWEEN 1 AND 2000),
 technical_notes text CHECK (length(technical_notes) BETWEEN 1 AND 4000),
 length numeric(14,6) CHECK (length>0 AND length<=1000000),
 width numeric(14,6) CHECK (width>0 AND width<=1000000),
 thickness_depth numeric(14,6) CHECK (thickness_depth>0 AND thickness_depth<=1000000),
 dimension_unit text CHECK (dimension_unit IN ('mm','in')),
 dimensional_tolerance numeric(14,6) CHECK (dimensional_tolerance>=0 AND dimensional_tolerance<=1000000),
 parent_component_id uuid CHECK (parent_component_id<>component_id),
 PRIMARY KEY (workspace_id,project_id,component_id,revision_no),
 UNIQUE (workspace_id,project_id,revision_id),
 FOREIGN KEY (workspace_id,project_id,component_id)
  REFERENCES public.engineering_components(workspace_id,project_id,component_id) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,project_id,parent_component_id)
  REFERENCES public.engineering_components(workspace_id,project_id,component_id) ON DELETE RESTRICT,
 CHECK ((dimension_unit IS NOT NULL)=(length IS NOT NULL OR width IS NOT NULL OR thickness_depth IS NOT NULL)),
 CHECK (dimensional_tolerance IS NULL OR
       (dimension_unit IS NOT NULL AND dimensional_tolerance<least(length,width,thickness_depth)))
);

CREATE TABLE public.engineering_component_events (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, component_id uuid NOT NULL,
 event_no integer NOT NULL CHECK (event_no>0), event_id uuid NOT NULL,
 request_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('register','revise','archive','restore')),
 revision_no integer NOT NULL CHECK (revision_no>0),
 actor uuid NOT NULL, reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
 recorded_at timestamptz NOT NULL,
 command_payload jsonb NOT NULL CHECK (jsonb_typeof(command_payload)='object' AND octet_length(command_payload::text)<=65536),
 session_check uuid CHECK (session_check IS NULL),
 PRIMARY KEY (workspace_id,project_id,component_id,event_no),
 UNIQUE (workspace_id,project_id,event_id),
 UNIQUE (workspace_id,request_id),
 FOREIGN KEY (workspace_id,project_id,component_id)
  REFERENCES public.engineering_components(workspace_id,project_id,component_id) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,project_id,component_id,revision_no)
  REFERENCES public.engineering_component_revisions(workspace_id,project_id,component_id,revision_no) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,actor) REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX engineering_component_technical_once
 ON public.engineering_component_events(workspace_id,project_id,component_id,revision_no)
 WHERE kind IN ('register','revise');
CREATE INDEX engineering_component_events_actor
 ON public.engineering_component_events(workspace_id,actor);

CREATE TABLE public.engineering_component_revision_drawings (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, component_id uuid NOT NULL, revision_no integer NOT NULL,
 drawing_event_id uuid NOT NULL,
 reference_mode text NOT NULL CHECK (reference_mode IN ('current','historical')),
 PRIMARY KEY (workspace_id,project_id,component_id,revision_no,drawing_event_id),
 FOREIGN KEY (workspace_id,project_id,component_id,revision_no)
  REFERENCES public.engineering_component_revisions(workspace_id,project_id,component_id,revision_no) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,project_id,drawing_event_id)
  REFERENCES public.engineering_drawing_events(workspace_id,project_id,event_id) ON DELETE RESTRICT
);

CREATE TABLE public.engineering_component_revision_materials (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, component_id uuid NOT NULL, revision_no integer NOT NULL,
 slot_no integer NOT NULL CHECK (slot_no BETWEEN 1 AND 64),
 material_role text NOT NULL CHECK (material_role IN ('body','core','face','edge','finish','hardware','other')),
 requirement_text text NOT NULL CHECK (length(requirement_text) BETWEEN 1 AND 500),
 resolution_kind text NOT NULL CHECK (resolution_kind IN ('unresolved','catalog_only','inventory_only','linked')),
 reference_mode text NOT NULL CHECK (reference_mode IN ('selected','historical')),
 catalog_id uuid, catalog_revision integer CHECK (catalog_revision>0),
 inventory_item_id uuid, inventory_unit_id uuid, profile_id uuid, profile_version integer CHECK (profile_version>0),
 technical_snapshot jsonb NOT NULL CHECK (jsonb_typeof(technical_snapshot)='object'
   AND technical_snapshot-ARRAY['catalog','inventory','identity']='{}'::jsonb
   AND octet_length(technical_snapshot::text)<=8192),
 PRIMARY KEY (workspace_id,project_id,component_id,revision_no,slot_no),
 FOREIGN KEY (workspace_id,project_id,component_id,revision_no)
  REFERENCES public.engineering_component_revisions(workspace_id,project_id,component_id,revision_no) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,catalog_id,catalog_revision)
  REFERENCES public.estimate_material_history(workspace_id,material_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,inventory_item_id)
  REFERENCES public.inventory_items(workspace_id,record_id) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,inventory_unit_id)
  REFERENCES public.inventory_units(workspace_id,id) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,profile_id,profile_version,inventory_unit_id)
  REFERENCES public.inventory_material_profile_versions(workspace_id,profile_id,version_number,output_unit_id) ON DELETE RESTRICT,
 CHECK ((catalog_id IS NOT NULL)=(catalog_revision IS NOT NULL)),
 CHECK ((inventory_item_id IS NOT NULL)=(inventory_unit_id IS NOT NULL)),
 CHECK ((profile_id IS NOT NULL)=(profile_version IS NOT NULL)),
 CHECK (profile_id IS NULL OR inventory_item_id IS NOT NULL),
 CHECK ((catalog_id IS NOT NULL)=(resolution_kind IN ('catalog_only','linked'))),
 CHECK ((inventory_item_id IS NOT NULL)=(resolution_kind IN ('inventory_only','linked'))),
 CHECK (resolution_kind<>'unresolved' OR (reference_mode='selected' AND technical_snapshot='{}'::jsonb)),
 CHECK ((technical_snapshot ? 'catalog')=(catalog_id IS NOT NULL)),
 CHECK ((technical_snapshot ? 'inventory')=(inventory_item_id IS NOT NULL)),
 CHECK ((technical_snapshot ? 'identity')=(resolution_kind='linked'))
);

CREATE TABLE public.engineering_component_revision_sources (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, component_id uuid NOT NULL, revision_no integer NOT NULL,
 source_no integer NOT NULL CHECK (source_no BETWEEN 1 AND 32),
 source_kind text NOT NULL CHECK (source_kind IN ('award_part','award_material_line','award_material_revision','maker_key','unresolved')),
 estimate_id uuid, accepted_revision bigint CHECK (accepted_revision>0),
 part_id text CHECK (part_id ~ '^[a-zA-Z0-9-]{1,48}$'),
 line_key text CHECK (line_key ~ '^[1-9][0-9]{0,9}(\.[1-9][0-9]{0,9})?$'),
 operational_seq integer CHECK (operational_seq>0),
 maker_component_key text CHECK (length(maker_component_key) BETWEEN 1 AND 160),
 review_note text NOT NULL CHECK (length(review_note) BETWEEN 1 AND 500),
 source_snapshot jsonb NOT NULL CHECK (jsonb_typeof(source_snapshot)='object'
   AND source_snapshot ? 'classification' AND octet_length(source_snapshot::text)<=4096
   AND source_snapshot-ARRAY['classification','estimateId','acceptedRevision','partId','lineKey',
     'operationalSeq','makerComponentKey','savedMakerRowObserved']='{}'::jsonb),
 PRIMARY KEY (workspace_id,project_id,component_id,revision_no,source_no),
 FOREIGN KEY (workspace_id,project_id,component_id,revision_no)
  REFERENCES public.engineering_component_revisions(workspace_id,project_id,component_id,revision_no) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,estimate_id)
  REFERENCES public.estimate_awards(workspace_id,estimate_id) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,estimate_id,accepted_revision)
  REFERENCES public.estimate_revisions(workspace_id,estimate_record_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY (workspace_id,estimate_id,operational_seq)
  REFERENCES public.award_material_revisions(workspace_id,estimate_id,seq) ON DELETE RESTRICT,
 CHECK ((estimate_id IS NOT NULL)=(accepted_revision IS NOT NULL)),
 CHECK ((estimate_id IS NOT NULL)=(part_id IS NOT NULL)),
 CHECK ((line_key IS NOT NULL)=(source_kind='award_material_line')),
 CHECK ((operational_seq IS NOT NULL)=(source_kind='award_material_revision')),
 CHECK ((maker_component_key IS NOT NULL)=(source_kind='maker_key')),
 CHECK (CASE WHEN source_kind='unresolved' THEN estimate_id IS NULL
        WHEN source_kind='maker_key' THEN
          CASE WHEN estimate_id IS NULL THEN maker_component_key='job'
          ELSE maker_component_key=estimate_id::text||':'||accepted_revision::text||':'||part_id END
        ELSE estimate_id IS NOT NULL END)
);
CREATE UNIQUE INDEX engineering_component_source_identity_once ON public.engineering_component_revision_sources
 (workspace_id,project_id,component_id,revision_no,source_kind,estimate_id,accepted_revision,part_id,line_key,operational_seq,maker_component_key)
 NULLS NOT DISTINCT WHERE source_kind<>'unresolved';

-- Internal gate: a trusted trigger authorizes exactly one full append. It must
-- be empty when the statement finishes; see AFTER ROW and AFTER STATEMENT guards.
CREATE TABLE public.engineering_component_append_gate (
 transaction_id xid8 NOT NULL,
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, component_id uuid NOT NULL,
 event_id uuid NOT NULL, event_no integer NOT NULL CHECK (event_no>0),
 revision_no integer NOT NULL CHECK (revision_no>0),
 kind text NOT NULL CHECK (kind IN ('register','revise')),
 expected_drawings integer NOT NULL CHECK (expected_drawings BETWEEN 0 AND 32),
 expected_materials integer NOT NULL CHECK (expected_materials BETWEEN 0 AND 64),
 expected_sources integer NOT NULL CHECK (expected_sources BETWEEN 0 AND 32),
 PRIMARY KEY (transaction_id,workspace_id,project_id,component_id,event_id),
 UNIQUE (workspace_id,project_id,component_id,event_id),
 UNIQUE (transaction_id,workspace_id,project_id,component_id,revision_no)
);

CREATE INDEX engineering_component_parent ON public.engineering_component_revisions
 (workspace_id,project_id,parent_component_id,component_id,revision_no DESC) WHERE parent_component_id IS NOT NULL;
CREATE INDEX engineering_component_drawing_reverse ON public.engineering_component_revision_drawings
 (workspace_id,project_id,drawing_event_id);
CREATE INDEX engineering_component_catalog_reverse ON public.engineering_component_revision_materials
 (workspace_id,catalog_id,catalog_revision) WHERE catalog_id IS NOT NULL;
CREATE INDEX engineering_component_inventory_reverse ON public.engineering_component_revision_materials
 (workspace_id,inventory_item_id) WHERE inventory_item_id IS NOT NULL;
CREATE INDEX engineering_component_unit_reverse ON public.engineering_component_revision_materials
 (workspace_id,inventory_unit_id) WHERE inventory_unit_id IS NOT NULL;
CREATE INDEX engineering_component_profile_reverse ON public.engineering_component_revision_materials
 (workspace_id,profile_id,profile_version,inventory_unit_id) WHERE profile_id IS NOT NULL;
CREATE INDEX engineering_component_award_reverse ON public.engineering_component_revision_sources
 (workspace_id,estimate_id,accepted_revision) WHERE estimate_id IS NOT NULL;
CREATE INDEX engineering_component_operational_reverse ON public.engineering_component_revision_sources
 (workspace_id,estimate_id,operational_seq) WHERE operational_seq IS NOT NULL;
CREATE INDEX engineering_component_maker_reverse ON public.engineering_component_revision_sources
 (workspace_id,project_id,maker_component_key) WHERE maker_component_key IS NOT NULL;

CREATE VIEW public.engineering_component_register WITH (security_invoker=true) AS
 WITH latest AS (
  SELECT DISTINCT ON (e.workspace_id,e.project_id,e.component_id)
   e.workspace_id,e.project_id,e.component_id,e.event_no,e.event_id,e.kind,
   e.revision_no,e.actor,e.recorded_at
  FROM public.engineering_component_events e
  ORDER BY e.workspace_id,e.project_id,e.component_id,e.event_no DESC
 )
 SELECT a.workspace_id,a.project_id,a.component_id,a.component_number,
  e.event_no,e.event_id,e.kind='archive' AS archived,e.revision_no,r.revision_id,
  r.component_kind,r.title,r.category,r.description,r.technical_notes,
  r.length,r.width,r.thickness_depth,r.dimension_unit,r.dimensional_tolerance,r.parent_component_id,
  v.actor AS author,v.recorded_at AS revision_at,e.actor AS last_actor,e.recorded_at AS last_event_at
 FROM public.engineering_components a
 JOIN latest e USING (workspace_id,project_id,component_id)
 JOIN public.engineering_component_revisions r
  ON (r.workspace_id,r.project_id,r.component_id,r.revision_no)=(e.workspace_id,e.project_id,e.component_id,e.revision_no)
 JOIN public.engineering_component_events v
  ON (v.workspace_id,v.project_id,v.component_id,v.revision_no)=(r.workspace_id,r.project_id,r.component_id,r.revision_no)
  AND v.kind IN ('register','revise');

-- Strict bounded command normalization. These helpers accept JSONB values, not
-- SQL strings to interpolate; all errors are domain validation errors.
CREATE FUNCTION public.engineering_component_object(j jsonb, allowed text[], required text[])
 RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(j) IS DISTINCT FROM 'object' OR NOT (j ?& required) OR j-allowed<>'{}'::jsonb THEN
  RAISE EXCEPTION 'Invalid component command shape' USING ERRCODE='23514';
 END IF;
END;
$$;

CREATE FUNCTION public.engineering_component_text(j jsonb,k text,max_len integer,
 required boolean,multiline boolean DEFAULT false)
 RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text; ck text;
BEGIN
 IF j->k IS NULL OR j->k='null'::jsonb THEN
  IF required THEN RAISE EXCEPTION 'Missing component field: %',k USING ERRCODE='23514'; END IF;
  RETURN NULL;
 END IF;
 IF jsonb_typeof(j->k)<>'string' THEN RAISE EXCEPTION 'Invalid component field: %',k USING ERRCODE='23514'; END IF;
 v:=j->>k;
 ck:=CASE WHEN multiline THEN replace(replace(v,chr(10),''),chr(9),'') ELSE v END;
 IF ck ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Invalid control character in %',k USING ERRCODE='23514'; END IF;
 v:=regexp_replace(v,'^[[:space:]]+|[[:space:]]+$','','g');
 IF v='' AND NOT required THEN RETURN NULL; END IF;
 IF length(v) NOT BETWEEN 1 AND max_len THEN RAISE EXCEPTION 'Invalid length for %',k USING ERRCODE='23514'; END IF;
 RETURN v;
END;
$$;

CREATE FUNCTION public.engineering_component_uuid(j jsonb,k text,required boolean)
 RETURNS uuid LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text;
BEGIN
 IF j->k IS NULL OR j->k='null'::jsonb THEN
  IF required THEN RAISE EXCEPTION 'Missing identity: %',k USING ERRCODE='23514'; END IF;
  RETURN NULL;
 END IF;
 v:=j->>k;
 IF jsonb_typeof(j->k)<>'string' OR v !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$' THEN
  RAISE EXCEPTION 'Invalid identity: %',k USING ERRCODE='23514';
 END IF;
 RETURN v::uuid;
END;
$$;

CREATE FUNCTION public.engineering_component_int(j jsonb,k text,lo integer,hi integer,required boolean)
 RETURNS integer LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text; n numeric;
BEGIN
 IF j->k IS NULL OR j->k='null'::jsonb THEN
  IF required THEN RAISE EXCEPTION 'Missing sequence: %',k USING ERRCODE='23514'; END IF;
  RETURN NULL;
 END IF;
 v:=j->>k;
 IF jsonb_typeof(j->k)<>'number' OR v !~ '^(0|[1-9][0-9]{0,9})$' THEN
  RAISE EXCEPTION 'Invalid sequence: %',k USING ERRCODE='23514';
 END IF;
 n:=v::numeric;
 IF n<lo OR n>hi THEN RAISE EXCEPTION 'Out of range: %',k USING ERRCODE='23514'; END IF;
 RETURN n::integer;
END;
$$;

CREATE FUNCTION public.engineering_component_accepted_revision(j jsonb,k text)
 RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text;
BEGIN
 IF j->k IS NULL OR j->k='null'::jsonb THEN RETURN NULL; END IF;
 v:=j->>k;
 IF jsonb_typeof(j->k)<>'string' OR v !~ '^[1-9][0-9]{0,18}$' THEN
  RAISE EXCEPTION 'Invalid accepted revision' USING ERRCODE='23514';
 END IF;
 IF v::numeric>9223372036854775807::numeric THEN
  RAISE EXCEPTION 'Accepted revision out of range' USING ERRCODE='23514';
 END IF;
 RETURN v::bigint;
END;
$$;

CREATE FUNCTION public.engineering_component_decimal(j jsonb,k text,allow_zero boolean)
 RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text; n numeric;
BEGIN
 IF j->k IS NULL OR j->k='null'::jsonb THEN RETURN NULL; END IF;
 v:=j->>k;
 IF jsonb_typeof(j->k)<>'string' OR v !~ '^(0|[1-9][0-9]{0,6})(\.[0-9]{1,6})?$' THEN
  RAISE EXCEPTION 'Invalid exact decimal: %',k USING ERRCODE='23514';
 END IF;
 n:=v::numeric;
 IF n>1000000 OR (NOT allow_zero AND n=0) THEN
  RAISE EXCEPTION 'Dimension outside range: %',k USING ERRCODE='23514';
 END IF;
 RETURN trim_scale(n)::text;
END;
$$;

CREATE FUNCTION public.engineering_component_array(j jsonb,k text,max_count integer)
 RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(j->k) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Missing or invalid array: %',k USING ERRCODE='23514';
 END IF;
 IF jsonb_array_length(j->k)>max_count THEN
  RAISE EXCEPTION 'Too many component references: %',k USING ERRCODE='23514';
 END IF;
 RETURN j->k;
END;
$$;

-- Returns normalized exact wire intent, independent of live source state.
-- For identity keys/enums, do not trim or case-fold except component number
-- and UUIDs. Text fields are normalized once; link arrays are sorted.
CREATE FUNCTION public.engineering_component_normalize(kind text, raw jsonb)
 RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE
 result jsonb; s jsonb; d jsonb; m jsonb; x jsonb; n jsonb;
 drawings jsonb:='[]'; materials jsonb:='[]'; sources jsonb:='[]';
 ek integer; rk integer; cn text; mode text; role_text text; resolution text;
 sk text; eid uuid; cr integer; item uuid; unit_id uuid; profile uuid; pv integer;
 ar bigint; part text; line text; seq integer; maker text; pkind text;
 l text; wi text; th text; du text; tol text;
BEGIN
 IF kind IS NULL OR kind NOT IN ('register','revise','archive','restore') OR
    raw IS NULL OR octet_length(raw::text)>65536 THEN
  RAISE EXCEPTION 'Invalid or oversized component command' USING ERRCODE='23514';
 END IF;
 IF kind='register' THEN
  PERFORM public.engineering_component_object(raw,
   ARRAY['expectedEventNo','expectedRevisionNo','reason','componentNumber','specification'],
   ARRAY['expectedEventNo','expectedRevisionNo','reason','componentNumber','specification']);
 ELSIF kind='revise' THEN
  PERFORM public.engineering_component_object(raw,
   ARRAY['expectedEventNo','expectedRevisionNo','reason','specification'],
   ARRAY['expectedEventNo','expectedRevisionNo','reason','specification']);
 ELSE
  PERFORM public.engineering_component_object(raw,ARRAY['expectedEventNo','expectedRevisionNo','reason'],
   ARRAY['expectedEventNo','expectedRevisionNo','reason']);
 END IF;
 ek:=public.engineering_component_int(raw,'expectedEventNo',0,2147483647,true);
 rk:=public.engineering_component_int(raw,'expectedRevisionNo',0,2147483647,true);
 result:=jsonb_build_object('expectedEventNo',ek,'expectedRevisionNo',rk,
  'reason',public.engineering_component_text(raw,'reason',500,true,true));
 IF kind='register' THEN
  cn:=public.engineering_component_text(raw,'componentNumber',64,true);
  IF cn !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$' THEN
   RAISE EXCEPTION 'Invalid component number' USING ERRCODE='23514';
  END IF;
  result:=result||jsonb_build_object('componentNumber',upper(cn COLLATE "C"));
 END IF;
 IF kind NOT IN ('register','revise') THEN RETURN result; END IF;
 s:=raw->'specification';
 PERFORM public.engineering_component_object(s,
  ARRAY['componentKind','title','category','description','technicalNotes','length','width','thicknessDepth',
   'dimensionUnit','dimensionalTolerance','parentComponentId','drawings','materials','sources'],
  ARRAY['componentKind','title','drawings','materials','sources']);
 pkind:=s->>'componentKind';
 IF jsonb_typeof(s->'componentKind') IS DISTINCT FROM 'string' OR pkind NOT IN ('part','assembly','detail','other') THEN
  RAISE EXCEPTION 'Invalid component kind' USING ERRCODE='23514';
 END IF;
 l:=public.engineering_component_decimal(s,'length',false);
 wi:=public.engineering_component_decimal(s,'width',false);
 th:=public.engineering_component_decimal(s,'thicknessDepth',false);
 tol:=public.engineering_component_decimal(s,'dimensionalTolerance',true);
 du:=s->>'dimensionUnit';
 IF (du IS NOT NULL AND (jsonb_typeof(s->'dimensionUnit')<>'string' OR du NOT IN ('mm','in'))) OR
    ((du IS NOT NULL)<>(l IS NOT NULL OR wi IS NOT NULL OR th IS NOT NULL)) OR
    (tol IS NOT NULL AND (du IS NULL OR tol::numeric>=least(l::numeric,wi::numeric,th::numeric))) THEN
  RAISE EXCEPTION 'Invalid dimension unit or tolerance' USING ERRCODE='23514';
 END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(public.engineering_component_array(s,'drawings',32)) LOOP
  PERFORM public.engineering_component_object(d,ARRAY['drawingEventId','referenceMode'],ARRAY['drawingEventId','referenceMode']);
  mode:=d->>'referenceMode';
  IF jsonb_typeof(d->'referenceMode') IS DISTINCT FROM 'string' OR mode NOT IN ('current','historical') THEN
   RAISE EXCEPTION 'Invalid drawing reference mode' USING ERRCODE='23514';
  END IF;
  drawings:=drawings||jsonb_build_array(jsonb_build_object('drawingEventId',
   public.engineering_component_uuid(d,'drawingEventId',true),'referenceMode',mode));
 END LOOP;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(drawings) q GROUP BY q->>'drawingEventId' HAVING count(*)>1) THEN
  RAISE EXCEPTION 'Duplicate drawing reference' USING ERRCODE='23514';
 END IF;
 SELECT coalesce(jsonb_agg(q ORDER BY q->>'drawingEventId'),'[]'::jsonb) INTO drawings FROM jsonb_array_elements(drawings) q;

 FOR m IN SELECT value FROM jsonb_array_elements(public.engineering_component_array(s,'materials',64)) LOOP
  PERFORM public.engineering_component_object(m,
   ARRAY['slotNo','materialRole','requirementText','resolutionKind','referenceMode','catalogId','catalogRevision',
    'inventoryItemId','inventoryUnitId','profileId','profileVersion'],
   ARRAY['slotNo','materialRole','requirementText','resolutionKind','referenceMode']);
  role_text:=m->>'materialRole'; resolution:=m->>'resolutionKind'; mode:=m->>'referenceMode';
  IF jsonb_typeof(m->'materialRole') IS DISTINCT FROM 'string' OR role_text NOT IN ('body','core','face','edge','finish','hardware','other')
   OR jsonb_typeof(m->'resolutionKind') IS DISTINCT FROM 'string' OR resolution NOT IN ('unresolved','catalog_only','inventory_only','linked')
   OR jsonb_typeof(m->'referenceMode') IS DISTINCT FROM 'string' OR mode NOT IN ('selected','historical') THEN
   RAISE EXCEPTION 'Invalid material classification' USING ERRCODE='23514';
  END IF;
  eid:=public.engineering_component_uuid(m,'catalogId',false);
  cr:=public.engineering_component_int(m,'catalogRevision',1,2147483647,false);
  item:=public.engineering_component_uuid(m,'inventoryItemId',false);
  unit_id:=public.engineering_component_uuid(m,'inventoryUnitId',false);
  profile:=public.engineering_component_uuid(m,'profileId',false);
  pv:=public.engineering_component_int(m,'profileVersion',1,2147483647,false);
  IF ((eid IS NOT NULL)<>(cr IS NOT NULL)) OR ((item IS NOT NULL)<>(unit_id IS NOT NULL))
   OR ((profile IS NOT NULL)<>(pv IS NOT NULL)) OR (profile IS NOT NULL AND item IS NULL)
   OR ((eid IS NOT NULL)<>(resolution IN ('catalog_only','linked')))
   OR ((item IS NOT NULL)<>(resolution IN ('inventory_only','linked')))
   OR (resolution='unresolved' AND mode<>'selected') THEN
   RAISE EXCEPTION 'Invalid material evidence tuple' USING ERRCODE='23514';
  END IF;
  materials:=materials||jsonb_build_array(jsonb_build_object(
   'slotNo',public.engineering_component_int(m,'slotNo',1,64,true),
   'materialRole',role_text,'requirementText',public.engineering_component_text(m,'requirementText',500,true,true),
   'resolutionKind',resolution,'referenceMode',mode,'catalogId',eid,'catalogRevision',cr,
   'inventoryItemId',item,'inventoryUnitId',unit_id,'profileId',profile,'profileVersion',pv));
 END LOOP;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(materials) q GROUP BY q->>'slotNo' HAVING count(*)>1) THEN
  RAISE EXCEPTION 'Duplicate material slot' USING ERRCODE='23514';
 END IF;
 SELECT coalesce(jsonb_agg(q ORDER BY (q->>'slotNo')::integer),'[]'::jsonb) INTO materials FROM jsonb_array_elements(materials) q;

 FOR x IN SELECT value FROM jsonb_array_elements(public.engineering_component_array(s,'sources',32)) LOOP
  PERFORM public.engineering_component_object(x,
   ARRAY['sourceNo','sourceKind','estimateId','acceptedRevision','partId','lineKey','operationalSeq','makerComponentKey','reviewNote'],
   ARRAY['sourceNo','sourceKind','reviewNote']);
  sk:=x->>'sourceKind';
  IF jsonb_typeof(x->'sourceKind') IS DISTINCT FROM 'string' OR sk NOT IN ('award_part','award_material_line','award_material_revision','maker_key','unresolved') THEN
   RAISE EXCEPTION 'Invalid source kind' USING ERRCODE='23514';
  END IF;
  eid:=public.engineering_component_uuid(x,'estimateId',false);
  ar:=public.engineering_component_accepted_revision(x,'acceptedRevision');
  part:=x->>'partId'; line:=x->>'lineKey'; maker:=x->>'makerComponentKey';
  seq:=public.engineering_component_int(x,'operationalSeq',1,2147483647,false);
  IF (part IS NOT NULL AND (jsonb_typeof(x->'partId')<>'string' OR part !~ '^[a-zA-Z0-9-]{1,48}$'))
   OR (line IS NOT NULL AND (jsonb_typeof(x->'lineKey')<>'string' OR line !~ '^[1-9][0-9]{0,9}(\.[1-9][0-9]{0,9})?$'))
   OR (maker IS NOT NULL AND (jsonb_typeof(x->'makerComponentKey')<>'string' OR length(maker)>160 OR maker ~ '[[:cntrl:]]'))
   OR ((eid IS NOT NULL)<>(ar IS NOT NULL)) OR ((eid IS NOT NULL)<>(part IS NOT NULL))
   OR ((line IS NOT NULL)<>(sk='award_material_line')) OR ((seq IS NOT NULL)<>(sk='award_material_revision'))
   OR ((maker IS NOT NULL)<>(sk='maker_key'))
   OR (sk='unresolved' AND eid IS NOT NULL)
   OR (sk NOT IN ('unresolved','maker_key') AND eid IS NULL)
   OR (sk='maker_key' AND maker IS DISTINCT FROM
       CASE WHEN eid IS NULL THEN 'job' ELSE eid::text||':'||ar::text||':'||part END) THEN
   RAISE EXCEPTION 'Invalid exact source identity' USING ERRCODE='23514';
  END IF;
  sources:=sources||jsonb_build_array(jsonb_build_object(
   'sourceNo',public.engineering_component_int(x,'sourceNo',1,32,true),'sourceKind',sk,
   'estimateId',eid,'acceptedRevision',ar::text,'partId',part,'lineKey',line,
   'operationalSeq',seq,'makerComponentKey',maker,
   'reviewNote',public.engineering_component_text(x,'reviewNote',500,true,true)));
 END LOOP;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(sources) q GROUP BY q->>'sourceNo' HAVING count(*)>1) OR
    EXISTS (SELECT 1 FROM jsonb_array_elements(sources) q WHERE q->>'sourceKind'<>'unresolved'
       GROUP BY q-ARRAY['sourceNo','reviewNote'] HAVING count(*)>1) THEN
  RAISE EXCEPTION 'Duplicate component source' USING ERRCODE='23514';
 END IF;
 SELECT coalesce(jsonb_agg(q ORDER BY (q->>'sourceNo')::integer),'[]'::jsonb) INTO sources FROM jsonb_array_elements(sources) q;
 n:=jsonb_build_object('componentKind',pkind,'title',public.engineering_component_text(s,'title',200,true),
  'category',public.engineering_component_text(s,'category',80,false),
  'description',public.engineering_component_text(s,'description',2000,false,true),
  'technicalNotes',public.engineering_component_text(s,'technicalNotes',4000,false,true),
  'length',l,'width',wi,'thicknessDepth',th,'dimensionUnit',du,'dimensionalTolerance',tol,
  'parentComponentId',public.engineering_component_uuid(s,'parentComponentId',false),
  'drawings',drawings,'materials',materials,'sources',sources);
 result:=result||jsonb_build_object('specification',n);
 IF octet_length(result::text)>65536 THEN RAISE EXCEPTION 'Normalized command too large' USING ERRCODE='23514'; END IF;
 RETURN result;
END;
$$;

-- Reproduce the pinned production parser's identity/owner/dependency semantics
-- without loading commercial values or executing Maker work. Null/missing plan
-- is the existing synthetic 'main'. Invalid source snapshots fail closed.
CREATE FUNCTION public.engineering_component_source_plan(snapshot jsonb)
 RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE
 lines jsonb; plan jsonb; parts jsonb; owners jsonb; p jsonb; own jsonb;
 ids text[]:=ARRAY[]::text[]; names text[]:=ARRAY[]::text[];
 ready text[]:=ARRAY[]::text[]; nm text; pid text; next_id text; k integer;
BEGIN
 IF jsonb_typeof(snapshot) IS DISTINCT FROM 'object' OR jsonb_typeof(snapshot->'lines') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Invalid accepted source snapshot' USING ERRCODE='23514';
 END IF;
 lines:=snapshot->'lines';
 -- The Maker projection expects line objects and grouped arrays; never
 -- declare a malformed source a verified selectable Maker part.
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(lines) q
     WHERE jsonb_typeof(q) IS DISTINCT FROM 'object' OR jsonb_typeof(q->'category') IS DISTINCT FROM 'string') THEN
  RAISE EXCEPTION 'Invalid source line shape' USING ERRCODE='23514';
 END IF;
 FOR p IN SELECT value FROM jsonb_array_elements(lines) LOOP
  IF p->'group' IS NOT NULL AND p->'group'<>'null'::jsonb THEN
   IF jsonb_typeof(p->'group') IS DISTINCT FROM 'object' OR jsonb_typeof(p#>'{group,parts}') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid grouped source line shape' USING ERRCODE='23514';
   END IF;
   IF EXISTS (SELECT 1 FROM jsonb_array_elements(p#>'{group,parts}') q
        WHERE jsonb_typeof(q) IS DISTINCT FROM 'object' OR jsonb_typeof(q->'category') IS DISTINCT FROM 'string'
          OR (q->>'category'='labor' AND jsonb_typeof(q->'unit') IS DISTINCT FROM 'string')) THEN
    RAISE EXCEPTION 'Invalid grouped source part shape' USING ERRCODE='23514';
   END IF;
  ELSIF p->>'category'='labor' AND jsonb_typeof(p->'unit') IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'Invalid source labor line shape' USING ERRCODE='23514';
  END IF;
 END LOOP;
 plan:=snapshot->'production';
 IF plan IS NULL OR plan='null'::jsonb THEN
  SELECT coalesce(jsonb_agg(to_jsonb('main'::text)),'[]'::jsonb) INTO owners
   FROM generate_series(1,jsonb_array_length(lines));
  RETURN jsonb_build_object('parts',jsonb_build_array(jsonb_build_object('id','main','name','Complete job','after','[]'::jsonb)),
   'owners',owners,'synthetic',true);
 END IF;
 IF jsonb_typeof(plan) IS DISTINCT FROM 'object' OR jsonb_typeof(plan->'parts') IS DISTINCT FROM 'array'
  OR jsonb_typeof(plan->'owners') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Invalid accepted production plan' USING ERRCODE='23514';
 END IF;
 parts:=plan->'parts'; owners:=plan->'owners';
 IF jsonb_array_length(parts) NOT BETWEEN 1 AND 100 OR jsonb_array_length(owners)<>jsonb_array_length(lines) THEN
  RAISE EXCEPTION 'Invalid accepted production assignments' USING ERRCODE='23514';
 END IF;
 FOR p IN SELECT value FROM jsonb_array_elements(parts) LOOP
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p->'id') IS DISTINCT FROM 'string' OR
   jsonb_typeof(p->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(p->'after') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Invalid accepted production component' USING ERRCODE='23514';
  END IF;
  pid:=p->>'id'; nm:=regexp_replace(p->>'name','^[[:space:]]+|[[:space:]]+$','','g');
  IF pid !~ '^[a-zA-Z0-9-]{1,48}$' OR pid=ANY(ids) OR nm='' OR length(p->>'name')>100
    OR p->>'name' ~ '[[:cntrl:]]' OR lower(nm)=ANY(names) OR jsonb_array_length(p->'after')>99 THEN
   RAISE EXCEPTION 'Invalid accepted production component or name' USING ERRCODE='23514';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p->'after') q WHERE jsonb_typeof(q)<>'string')
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'after') q GROUP BY q HAVING count(*)>1) THEN
   RAISE EXCEPTION 'Invalid accepted component dependencies' USING ERRCODE='23514';
  END IF;
  ids:=array_append(ids,pid); names:=array_append(names,lower(nm));
 END LOOP;
 FOR own IN SELECT value FROM jsonb_array_elements(owners) LOOP
  IF jsonb_typeof(own)<>'string' OR NOT ((own#>>'{}')=ANY(ids)) THEN
   RAISE EXCEPTION 'Invalid accepted component owner' USING ERRCODE='23514';
  END IF;
 END LOOP;
 -- Topological check exactly as the existing parser: dependencies must exist
 -- and become ready in order. No dependence on JSON line labels.
 FOR k IN 1..cardinality(ids) LOOP
  next_id:=NULL;
  SELECT q->>'id' INTO next_id FROM jsonb_array_elements(parts) q
   WHERE NOT ((q->>'id')=ANY(ready))
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q->'after') a WHERE NOT ((a#>>'{}')=ANY(ready)))
   LIMIT 1;
  IF next_id IS NULL THEN RAISE EXCEPTION 'Invalid or cyclic source dependencies' USING ERRCODE='23514'; END IF;
  ready:=array_append(ready,next_id);
 END LOOP;
 RETURN jsonb_build_object('parts',parts,'owners',owners,'synthetic',false);
END;
$$;

CREATE FUNCTION public.engineering_component_verify_source(w uuid,p uuid,x jsonb)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 sk text:=x->>'sourceKind'; e uuid:=(x->>'estimateId')::uuid;
 ar bigint:=(x->>'acceptedRevision')::bigint; part text:=x->>'partId'; lk text:=x->>'lineKey';
 op_seq integer:=(x->>'operationalSeq')::integer; mk text:=x->>'makerComponentKey';
 base jsonb; plan jsonb; effective jsonb; ep jsonb; raw_line jsonb; group_parts jsonb;
 i bigint; j bigint; classification text; result jsonb;
BEGIN
 IF sk='unresolved' THEN RETURN jsonb_build_object('classification','unresolved'); END IF;
 IF sk='maker_key' AND e IS NULL THEN
  IF mk<>'job' OR EXISTS (SELECT 1 FROM public.estimate_awards a WHERE a.workspace_id=w AND a.project_id=p) THEN
   RAISE EXCEPTION 'Legacy standalone job is not applicable' USING ERRCODE='23514';
  END IF;
  RETURN jsonb_build_object('classification','legacy_job','makerComponentKey','job',
   'savedMakerRowObserved',EXISTS (SELECT 1 FROM public.maker_component_work m WHERE m.workspace_id=w AND m.project_id=p AND m.component_key='job'));
 END IF;
 SELECT h.snapshot INTO base
 FROM public.estimate_awards a JOIN public.estimate_revisions h
  ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
 WHERE a.workspace_id=w AND a.project_id=p AND a.estimate_id=e AND a.revision=ar
 FOR SHARE OF a,h;
 IF NOT FOUND THEN RAISE EXCEPTION 'Accepted source does not belong to this project and revision' USING ERRCODE='23514'; END IF;
 plan:=public.engineering_component_source_plan(base);
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(plan->'parts') q WHERE q->>'id'=part) THEN
  RAISE EXCEPTION 'Unknown original accepted part' USING ERRCODE='23514';
 END IF;
 classification:=CASE WHEN (plan->>'synthetic')::boolean THEN 'synthetic_main' ELSE 'accepted_plan' END;
 result:=jsonb_build_object('estimateId',e,'acceptedRevision',ar::text,'partId',part);
 IF sk='award_material_line' THEN
  i:=split_part(lk,'.',1)::bigint;
  IF i<1 OR i>jsonb_array_length(base->'lines') THEN RAISE EXCEPTION 'Unknown original material line' USING ERRCODE='23514'; END IF;
  raw_line:=(base->'lines')->((i-1)::integer);
  IF raw_line->>'category' IS DISTINCT FROM 'material' OR (plan->'owners')->>((i-1)::integer) IS DISTINCT FROM part THEN
   RAISE EXCEPTION 'Material line does not belong to the selected part' USING ERRCODE='23514';
  END IF;
  IF raw_line->'group' IS NOT NULL AND raw_line->'group'<>'null'::jsonb THEN
   IF strpos(lk,'.')=0 OR jsonb_typeof(raw_line->'group') IS DISTINCT FROM 'object' OR
     jsonb_typeof(raw_line#>'{group,parts}') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Select a real grouped material subline' USING ERRCODE='23514';
   END IF;
   group_parts:=raw_line#>'{group,parts}'; j:=split_part(lk,'.',2)::bigint;
   IF j<1 OR j>jsonb_array_length(group_parts) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(group_parts) q WHERE jsonb_typeof(q) IS DISTINCT FROM 'object'
      OR q->>'category' IS DISTINCT FROM 'material' OR (q->'group' IS NOT NULL AND q->'group'<>'null'::jsonb)) THEN
    RAISE EXCEPTION 'Invalid grouped material source' USING ERRCODE='23514';
   END IF;
  ELSIF strpos(lk,'.')<>0 THEN
   RAISE EXCEPTION 'Ungrouped material has no subline' USING ERRCODE='23514';
  END IF;
  classification:='original_material_line'; result:=result||jsonb_build_object('lineKey',lk);
 ELSIF sk='award_material_revision' THEN
  PERFORM 1 FROM public.award_material_revisions a
   WHERE a.workspace_id=w AND a.estimate_id=e AND a.seq=op_seq AND a.component=part
    AND a.line->>'category'='material' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Operational material revision does not match the part' USING ERRCODE='23514'; END IF;
  classification:='operational_material_revision'; result:=result||jsonb_build_object('operationalSeq',op_seq);
 ELSIF sk='maker_key' THEN
  SELECT h.snapshot INTO effective FROM public.award_work_revisions h
   WHERE h.workspace_id=w AND h.estimate_record_id=e AND h.revision=ar;
  IF NOT FOUND THEN RAISE EXCEPTION 'Effective award source unavailable' USING ERRCODE='23514'; END IF;
  ep:=public.engineering_component_source_plan(effective);
  IF mk IS DISTINCT FROM e::text||':'||ar::text||':'||part OR NOT EXISTS (
   SELECT 1 FROM jsonb_array_elements(ep->'parts') q WHERE q->>'id'=part) THEN
   RAISE EXCEPTION 'Maker key not verified in effective projection' USING ERRCODE='23514';
  END IF;
  classification:='verified_maker_key';
  result:=result||jsonb_build_object('makerComponentKey',mk,
   'savedMakerRowObserved',EXISTS (SELECT 1 FROM public.maker_component_work m
     WHERE m.workspace_id=w AND m.project_id=p AND m.component_key=mk));
 END IF;
 RETURN result||jsonb_build_object('classification',classification);
END;
$$;

-- Drawing links point to immutable technical events. The project lock held
-- by the caller coordinates drawing appends (079) and component appends (080).
CREATE FUNCTION public.engineering_component_verify_drawing(w uuid,p uuid,c uuid,prior_rev integer,d jsonb)
 RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE exact_event public.engineering_drawing_events%ROWTYPE;
 latest public.engineering_drawing_events%ROWTYPE; mode text:=d->>'referenceMode';
BEGIN
 SELECT * INTO exact_event FROM public.engineering_drawing_events e
  WHERE e.workspace_id=w AND e.project_id=p AND e.event_id=(d->>'drawingEventId')::uuid;
 IF NOT FOUND OR exact_event.kind NOT IN ('register','revise') THEN
  RAISE EXCEPTION 'Drawing reference is not an exact technical event in this project' USING ERRCODE='23514';
 END IF;
 SELECT * INTO latest FROM public.engineering_drawing_events e
  WHERE e.workspace_id=w AND e.project_id=p AND e.drawing_id=exact_event.drawing_id ORDER BY e.event_no DESC LIMIT 1;
 IF mode='current' AND (latest.kind='archive' OR latest.revision_no<>exact_event.revision_no) THEN
  RAISE EXCEPTION 'Drawing selection is no longer current' USING ERRCODE='23514';
 END IF;
 IF mode='historical' AND latest.kind='archive' AND NOT EXISTS (
  SELECT 1 FROM public.engineering_component_revision_drawings r WHERE
   r.workspace_id=w AND r.project_id=p AND r.component_id=c AND r.revision_no=prior_rev AND r.drawing_event_id=exact_event.event_id) THEN
  RAISE EXCEPTION 'Archived drawing was not retained from the preceding component revision' USING ERRCODE='23514';
 END IF;
END;
$$;

-- Material evidence is re-derived from actual history/current identity. This
-- deliberately never calls registration, matching, stock or purchasing routines.
CREATE FUNCTION public.engineering_component_verify_material(w uuid,p uuid,c uuid,prior_rev integer,m jsonb)
 RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 cid uuid:=(m->>'catalogId')::uuid; cr integer:=(m->>'catalogRevision')::integer;
 item uuid:=(m->>'inventoryItemId')::uuid; uid uuid:=(m->>'inventoryUnitId')::uuid;
 pid uuid:=(m->>'profileId')::uuid; pv integer:=(m->>'profileVersion')::integer;
 resolution text:=m->>'resolutionKind'; mode text:=m->>'referenceMode';
 cat public.estimate_material_catalog%ROWTYPE; hist jsonb;
 inv public.inventory_items%ROWTYPE; ulabel text; prof_cat uuid;
 before_material public.engineering_component_revision_materials%ROWTYPE;
 current_technical jsonb; history_technical jsonb; hardwood jsonb; k text;
 result jsonb:='{}'; cat_ref jsonb; inv_ref jsonb;
 candidates integer; candidate_state text; candidate_id uuid; durable_item uuid;
BEGIN
 IF resolution='unresolved' THEN RETURN '{}'::jsonb; END IF;
 IF mode='historical' THEN
  SELECT * INTO before_material FROM public.engineering_component_revision_materials r
   WHERE r.workspace_id=w AND r.project_id=p AND r.component_id=c AND r.revision_no=prior_rev
    AND r.slot_no=(m->>'slotNo')::integer;
  IF NOT FOUND OR before_material.resolution_kind<>resolution OR
     ROW(before_material.catalog_id,before_material.catalog_revision,before_material.inventory_item_id,
       before_material.inventory_unit_id,before_material.profile_id,before_material.profile_version)
      IS DISTINCT FROM ROW(cid,cr,item,uid,pid,pv) THEN
   RAISE EXCEPTION 'Historical material must retain exact preceding slot evidence' USING ERRCODE='23514';
  END IF;
  RETURN before_material.technical_snapshot;
 END IF;
 IF cid IS NOT NULL THEN
  SELECT * INTO cat FROM public.estimate_material_catalog a
   WHERE a.workspace_id=w AND a.id=cid AND a.revision=cr AND a.archived_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catalog revision is not current and active' USING ERRCODE='23514'; END IF;
  SELECT h.snapshot INTO hist FROM public.estimate_material_history h
   WHERE h.workspace_id=w AND h.material_id=cid AND h.revision=cr FOR SHARE;
  IF NOT FOUND OR jsonb_typeof(hist) IS DISTINCT FROM 'object' OR NOT (hist ?& ARRAY['workspace_id','id','revision','sku','name','category','unit','hardwood','archived_at']) THEN
   RAISE EXCEPTION 'Catalog history evidence unavailable' USING ERRCODE='23514';
  END IF;
  current_technical:=jsonb_build_object('workspace_id',w,'id',cid,'revision',cr,'sku',cat.sku,'name',cat.name,
    'category',cat.category,'unit',cat.unit,'hardwood',cat.hardwood,'archived_at',cat.archived_at);
  history_technical:=jsonb_build_object('workspace_id',hist->'workspace_id','id',hist->'id','revision',hist->'revision',
    'sku',hist->'sku','name',hist->'name','category',hist->'category','unit',hist->'unit','hardwood',hist->'hardwood','archived_at',hist->'archived_at');
  IF current_technical IS DISTINCT FROM history_technical THEN
   RAISE EXCEPTION 'Current catalog and exact history disagree' USING ERRCODE='23514';
  END IF;
  cat_ref:=jsonb_build_object('id',cid,'revision',cr,'sku',cat.sku,'name',cat.name,'category',cat.category,'unit',cat.unit);
  IF cat.hardwood IS NOT NULL AND cat.hardwood<>'null'::jsonb THEN
   IF jsonb_typeof(cat.hardwood) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid hardwood evidence' USING ERRCODE='23514'; END IF;
   hardwood:='{}';
   FOREACH k IN ARRAY ARRAY['species','customSpecies','thickness','grade','cut'] LOOP
    IF cat.hardwood ? k THEN
     IF jsonb_typeof(cat.hardwood->k) IS DISTINCT FROM 'string' OR length(cat.hardwood->>k)>150 OR cat.hardwood->>k ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'Invalid hardwood technical attribute' USING ERRCODE='23514';
     END IF;
     hardwood:=hardwood||jsonb_build_object(k,cat.hardwood->k);
    END IF;
   END LOOP;
   cat_ref:=cat_ref||jsonb_build_object('hardwood',hardwood);
  END IF;
  result:=result||jsonb_build_object('catalog',cat_ref);
 END IF;
 IF item IS NOT NULL THEN
  SELECT i.* INTO inv FROM public.inventory_items i
   JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
   JOIN public.inventory_units u ON (u.workspace_id,u.id)=(i.workspace_id,i.unit_id)
   JOIN public.inventory_categories g ON (g.workspace_id,g.id)=(i.workspace_id,i.category_id)
   WHERE i.workspace_id=w AND i.record_id=item AND i.unit_id=uid AND r.lifecycle_status='active'
    AND u.archived_at IS NULL AND g.archived_at IS NULL FOR SHARE OF i,r,u,g;
  IF NOT FOUND OR inv.material_profile_id IS DISTINCT FROM pid OR inv.material_profile_version IS DISTINCT FROM pv THEN
   RAISE EXCEPTION 'Inventory item, unit or profile evidence changed' USING ERRCODE='23514';
  END IF;
  SELECT CASE WHEN length(u.name)<=40 THEN u.name ELSE u.code END INTO ulabel
   FROM public.inventory_units u WHERE u.workspace_id=w AND u.id=uid;
  IF pid IS NOT NULL THEN
   SELECT v.category_id INTO prof_cat FROM public.inventory_material_profile_versions v
    WHERE v.workspace_id=w AND v.profile_id=pid AND v.version_number=pv AND v.output_unit_id=uid FOR SHARE;
   IF NOT FOUND OR prof_cat IS DISTINCT FROM inv.category_id THEN
    RAISE EXCEPTION 'Exact measurement profile version/output is incompatible' USING ERRCODE='23514';
   END IF;
  END IF;
  inv_ref:=jsonb_build_object('itemId',item,'referenceNumber',inv.reference_number,'name',inv.name,
   'categoryId',inv.category_id,'unitId',uid,'unitLabel',ulabel);
  IF pid IS NOT NULL THEN inv_ref:=inv_ref||jsonb_build_object('profileId',pid,'profileVersion',pv); END IF;
  result:=result||jsonb_build_object('inventory',inv_ref);
 END IF;
 -- Use the actual deployed identity-candidate view. A later concurrent source
 -- change is not retroactive; a subsequent selected reference must revalidate.
 IF cid IS NOT NULL THEN
  SELECT l.inventory_item_id INTO durable_item FROM public.material_identity_links l
   WHERE l.workspace_id=w AND l.catalog_id=cid FOR SHARE;
  SELECT count(*)::integer,min(v.candidate_status),(array_agg(v.candidate_inventory_id))[1]
   INTO candidates,candidate_state,candidate_id
   FROM public.material_identity_candidates v WHERE v.workspace_id=w AND v.catalog_id=cid;
  IF candidates<>1 THEN RAISE EXCEPTION 'Ambiguous catalog candidate' USING ERRCODE='23514'; END IF;
  IF resolution='catalog_only' AND (durable_item IS NOT NULL OR candidate_state IS DISTINCT FROM 'catalog_only') THEN
   RAISE EXCEPTION 'Catalog identity requires explicit review' USING ERRCODE='23514';
  ELSIF resolution='linked' THEN
   IF durable_item IS DISTINCT FROM item OR candidate_id IS DISTINCT FROM item OR candidate_state IS DISTINCT FROM 'eligible' THEN
    RAISE EXCEPTION 'No verified eligible durable material identity pair' USING ERRCODE='23514';
   END IF;
   result:=result||jsonb_build_object('identity',jsonb_build_object('catalogId',cid,'inventoryItemId',item));
  END IF;
 ELSE
  -- Match the inventory-only branch of materialSelectionQuery without exposing
  -- unit cost, balances, reservations or other commercial data.
  IF EXISTS (SELECT 1 FROM public.material_identity_links l WHERE l.workspace_id=w AND l.inventory_item_id=item)
   OR EXISTS (SELECT 1 FROM public.estimate_material_catalog a WHERE a.workspace_id=w
      AND (a.id=item OR lower(a.sku)=lower(btrim(inv.sku))))
   OR EXISTS (SELECT 1 FROM public.material_identity_candidates v WHERE v.workspace_id=w
      AND v.candidate_status LIKE 'review_%' AND item=ANY(v.historical_inventory_ids))
   OR length(inv.sku)>80 OR inv.unit_cost>=999999999.995 THEN
   RAISE EXCEPTION 'Inventory identity requires explicit review' USING ERRCODE='23514';
  END IF;
 END IF;
 IF octet_length(result::text)>8192 THEN RAISE EXCEPTION 'Material technical evidence too large' USING ERRCODE='23514'; END IF;
 RETURN result;
END;
$$;

-- All hierarchy checks use the current graph under the project's exclusive
-- row lock. No production dependency is interpreted as component containment.
CREATE FUNCTION public.engineering_component_check_parent(w uuid,p uuid,c uuid,parent_id uuid)
 RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 cur uuid:=parent_id; visited uuid[]:=ARRAY[c]; node record;
BEGIN
 WHILE cur IS NOT NULL LOOP
  IF cur=ANY(visited) THEN RAISE EXCEPTION 'Component assembly cycle' USING ERRCODE='23514'; END IF;
  visited:=array_append(visited,cur);
  SELECT r.parent_component_id,r.component_kind,r.archived INTO node
   FROM public.engineering_component_register r WHERE r.workspace_id=w AND r.project_id=p AND r.component_id=cur;
  IF NOT FOUND OR node.archived OR node.component_kind<>'assembly' THEN
   RAISE EXCEPTION 'Parent must be an active assembly in this project' USING ERRCODE='23514';
  END IF;
  cur:=node.parent_component_id;
 END LOOP;
END;
$$;

-- Ordinary SQL cannot mutate retained history. Trigger depth is not a defense
-- against a database owner changing DDL; the owner/runtime split is a later gate.
CREATE FUNCTION public.engineering_component_immutable()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Engineering component history is immutable' USING ERRCODE='55000';
END;
$$;

CREATE FUNCTION public.engineering_component_nested_insert()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF pg_trigger_depth()<=1 THEN RAISE EXCEPTION 'Use the component event command gateway' USING ERRCODE='55000'; END IF;
 RETURN NULL;
END;
$$;

CREATE FUNCTION public.engineering_component_gate_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF pg_trigger_depth()<=1 THEN RAISE EXCEPTION 'Direct component append gate write denied' USING ERRCODE='55000'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.transaction_id<>pg_current_xact_id() THEN RAISE EXCEPTION 'Invalid component append transaction' USING ERRCODE='55000'; END IF;
  RETURN NEW;
 ELSIF TG_OP='DELETE' THEN
  IF OLD.transaction_id<>pg_current_xact_id() OR NOT EXISTS (
   SELECT 1 FROM public.engineering_component_events e
   WHERE (e.workspace_id,e.project_id,e.component_id,e.event_id,e.event_no,e.revision_no,e.kind)=
         (OLD.workspace_id,OLD.project_id,OLD.component_id,OLD.event_id,OLD.event_no,OLD.revision_no,OLD.kind)
  ) THEN RAISE EXCEPTION 'Cannot seal component append without its event' USING ERRCODE='55000'; END IF;
  RETURN OLD;
 END IF;
 RAISE EXCEPTION 'Invalid component append gate operation' USING ERRCODE='55000';
END;
$$;

CREATE FUNCTION public.engineering_component_child_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE g public.engineering_component_append_gate%ROWTYPE;
BEGIN
 IF pg_trigger_depth()<=1 THEN RAISE EXCEPTION 'Direct component child insert denied' USING ERRCODE='55000'; END IF;
 IF TG_TABLE_NAME='engineering_components' THEN
  SELECT * INTO g FROM public.engineering_component_append_gate a WHERE a.transaction_id=pg_current_xact_id()
    AND a.workspace_id=NEW.workspace_id AND a.project_id=NEW.project_id AND a.component_id=NEW.component_id
    AND a.kind='register' AND a.revision_no=1;
 ELSE
  SELECT * INTO g FROM public.engineering_component_append_gate a WHERE a.transaction_id=pg_current_xact_id()
    AND a.workspace_id=NEW.workspace_id AND a.project_id=NEW.project_id AND a.component_id=NEW.component_id
    AND a.revision_no=NEW.revision_no;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'No exact component append gate' USING ERRCODE='55000'; END IF;
 IF EXISTS (SELECT 1 FROM public.engineering_component_events e WHERE e.workspace_id=g.workspace_id AND e.project_id=g.project_id
    AND e.component_id=g.component_id AND e.revision_no=g.revision_no AND e.kind IN ('register','revise')) THEN
  RAISE EXCEPTION 'Component technical revision is already sealed' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

-- Single mutation gateway. Auth/session checks deliberately precede replay.
-- No untrusted ID, timestamp, revision, snapshot or actor claim is materialized.
CREATE FUNCTION public.engineering_component_append()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 prior public.engineering_component_events%ROWTYPE; latest public.engineering_component_events%ROWTYPE;
 normalized jsonb; s jsonb; d jsonb; m jsonb; x jsonb;
 sid uuid:=NEW.session_check; w uuid:=NEW.workspace_id; p uuid:=NEW.project_id; c uuid:=NEW.component_id;
 previous_r integer; previous_e integer; new_r integer; rid uuid; parent_id uuid; component_kind text;
 snap jsonb; num text;
BEGIN
 -- The project lock plus fresh READ COMMITTED snapshots serializes graph
 -- changes. A stale REPEATABLE READ snapshot must not validate another
 -- component's concurrent reparenting against old graph evidence.
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'Component commands require READ COMMITTED transactions' USING ERRCODE='55000';
 END IF;
 IF w IS NULL OR p IS NULL OR c IS NULL OR NEW.actor IS NULL OR NEW.request_id IS NULL OR sid IS NULL THEN
  RAISE EXCEPTION 'Authenticated component command scope required' USING ERRCODE='42501';
 END IF;
 IF NEW.event_id IS NOT NULL OR NEW.event_no IS NOT NULL OR NEW.revision_no IS NOT NULL OR NEW.recorded_at IS NOT NULL THEN
  RAISE EXCEPTION 'Component event sequence and identity are server generated' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM public.user_sessions s0 JOIN public.users u ON u.id=s0.user_id
  JOIN public.workspace_members m0 ON m0.user_id=u.id JOIN public.workspaces ws ON ws.id=m0.workspace_id
  WHERE s0.id=sid AND u.id=NEW.actor AND ws.id=w AND s0.revoked_at IS NULL
    AND s0.expires_at>clock_timestamp() AND m0.role IN ('owner','admin')
    AND m0.status='active' AND u.status='active' AND ws.status='active' FOR SHARE OF s0,u,m0,ws;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active owner/admin session required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.projects pr JOIN public.opossum_records r ON (r.workspace_id,r.id)=(pr.workspace_id,pr.record_id)
  WHERE pr.workspace_id=w AND pr.record_id=p AND r.lifecycle_status='active' AND pr.workflow_stage='design'
    AND pr.status IN ('active','planning') AND pr.board_release IS NULL FOR UPDATE OF pr FOR SHARE OF r;
 IF NOT FOUND OR EXISTS (SELECT 1 FROM public.knowledge_production_closeouts cl WHERE cl.workspace_id=w AND cl.project_id=p) THEN
  RAISE EXCEPTION 'Active unreleased Design project required' USING ERRCODE='55000';
 END IF;
 -- Serialize request IDs even across different projects. Hash collisions only
 -- serialize unrelated requests; the actual unique constraint is authoritative.
 PERFORM pg_advisory_xact_lock(hashtext('opossum.engineering_component.request'),hashtext(w::text||':'||NEW.request_id::text));
 IF NOT EXISTS (SELECT 1 FROM public.user_sessions s0 WHERE s0.id=sid AND s0.user_id=NEW.actor
  AND s0.revoked_at IS NULL AND s0.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'Expired component session' USING ERRCODE='42501';
 END IF;
 normalized:=public.engineering_component_normalize(NEW.kind,NEW.command_payload);
 IF NEW.reason IS NOT NULL AND NEW.reason IS DISTINCT FROM normalized->>'reason' THEN
  RAISE EXCEPTION 'Component reason does not match command' USING ERRCODE='23514';
 END IF;
 SELECT * INTO prior FROM public.engineering_component_events e WHERE e.workspace_id=w AND e.request_id=NEW.request_id;
 IF FOUND THEN
  IF prior.project_id=p AND prior.component_id=c AND prior.actor=NEW.actor AND prior.kind=NEW.kind
   AND prior.command_payload=normalized THEN RETURN NULL; END IF;
  RAISE EXCEPTION 'Component request reused with changed input' USING ERRCODE='23505';
 END IF;
 SELECT * INTO latest FROM public.engineering_component_events e
  WHERE e.workspace_id=w AND e.project_id=p AND e.component_id=c ORDER BY e.event_no DESC LIMIT 1;
 previous_r:=coalesce(latest.revision_no,0); previous_e:=coalesce(latest.event_no,0);
 IF (normalized->>'expectedEventNo')::integer<>previous_e OR (normalized->>'expectedRevisionNo')::integer<>previous_r THEN
  RAISE EXCEPTION 'Refresh component revision and event sequence' USING ERRCODE='40001';
 END IF;
 IF previous_e=2147483647 OR (NEW.kind='revise' AND previous_r=2147483647) THEN
  RAISE EXCEPTION 'Component sequence exhausted' USING ERRCODE='55000';
 END IF;
 IF previous_e=0 THEN
  IF NEW.kind<>'register' OR EXISTS (SELECT 1 FROM public.engineering_components a WHERE a.workspace_id=w AND a.project_id=p AND a.component_id=c) THEN
   RAISE EXCEPTION 'Register component revision one first' USING ERRCODE='55000';
  END IF;
 ELSE
  IF NEW.kind='register' OR (latest.kind='archive')<>(NEW.kind='restore') THEN
   RAISE EXCEPTION 'Invalid component lifecycle transition' USING ERRCODE='55000';
  END IF;
 END IF;
 NEW.event_no:=previous_e+1; NEW.event_id:=gen_random_uuid(); NEW.reason:=normalized->>'reason';
 NEW.command_payload:=normalized;
 new_r:=previous_r+CASE WHEN NEW.kind IN ('register','revise') THEN 1 ELSE 0 END;
 NEW.revision_no:=new_r;
 IF NEW.kind IN ('register','revise') THEN
  s:=normalized->'specification'; parent_id:=(s->>'parentComponentId')::uuid; component_kind:=s->>'componentKind';
  PERFORM public.engineering_component_check_parent(w,p,c,parent_id);
  IF component_kind<>'assembly' AND EXISTS (
    SELECT 1 FROM public.engineering_component_register v WHERE v.workspace_id=w AND v.project_id=p
       AND v.parent_component_id=c AND NOT v.archived) THEN
   RAISE EXCEPTION 'Active assembly children prevent reclassification' USING ERRCODE='55000';
  END IF;
  INSERT INTO public.engineering_component_append_gate(transaction_id,workspace_id,project_id,component_id,event_id,
   event_no,revision_no,kind,expected_drawings,expected_materials,expected_sources)
   VALUES(pg_current_xact_id(),w,p,c,NEW.event_id,NEW.event_no,new_r,NEW.kind,
    jsonb_array_length(s->'drawings'),jsonb_array_length(s->'materials'),jsonb_array_length(s->'sources'));
  IF NEW.kind='register' THEN
   num:=normalized->>'componentNumber';
   INSERT INTO public.engineering_components(workspace_id,project_id,component_id,component_number) VALUES(w,p,c,num);
  END IF;
  rid:=gen_random_uuid();
  INSERT INTO public.engineering_component_revisions(workspace_id,project_id,component_id,revision_no,revision_id,
    component_kind,title,category,description,technical_notes,length,width,thickness_depth,dimension_unit,dimensional_tolerance,parent_component_id)
   VALUES(w,p,c,new_r,rid,component_kind,s->>'title',s->>'category',s->>'description',s->>'technicalNotes',
    (s->>'length')::numeric,(s->>'width')::numeric,(s->>'thicknessDepth')::numeric,s->>'dimensionUnit',
    (s->>'dimensionalTolerance')::numeric,parent_id);
  FOR d IN SELECT value FROM jsonb_array_elements(s->'drawings') LOOP
   PERFORM public.engineering_component_verify_drawing(w,p,c,previous_r,d);
   INSERT INTO public.engineering_component_revision_drawings(workspace_id,project_id,component_id,revision_no,drawing_event_id,reference_mode)
    VALUES(w,p,c,new_r,(d->>'drawingEventId')::uuid,d->>'referenceMode');
  END LOOP;
  FOR m IN SELECT value FROM jsonb_array_elements(s->'materials')
     ORDER BY value->>'catalogId',value->>'inventoryItemId',(value->>'slotNo')::integer LOOP
   snap:=public.engineering_component_verify_material(w,p,c,previous_r,m);
   INSERT INTO public.engineering_component_revision_materials(workspace_id,project_id,component_id,revision_no,slot_no,
    material_role,requirement_text,resolution_kind,reference_mode,catalog_id,catalog_revision,inventory_item_id,inventory_unit_id,
    profile_id,profile_version,technical_snapshot)
    VALUES(w,p,c,new_r,(m->>'slotNo')::integer,m->>'materialRole',m->>'requirementText',m->>'resolutionKind',m->>'referenceMode',
     (m->>'catalogId')::uuid,(m->>'catalogRevision')::integer,(m->>'inventoryItemId')::uuid,(m->>'inventoryUnitId')::uuid,
     (m->>'profileId')::uuid,(m->>'profileVersion')::integer,snap);
  END LOOP;
  FOR x IN SELECT value FROM jsonb_array_elements(s->'sources')
     ORDER BY value->>'estimateId',(value->>'operationalSeq')::integer,(value->>'sourceNo')::integer LOOP
   snap:=public.engineering_component_verify_source(w,p,x);
   INSERT INTO public.engineering_component_revision_sources(workspace_id,project_id,component_id,revision_no,source_no,source_kind,
    estimate_id,accepted_revision,part_id,line_key,operational_seq,maker_component_key,review_note,source_snapshot)
    VALUES(w,p,c,new_r,(x->>'sourceNo')::integer,x->>'sourceKind',(x->>'estimateId')::uuid,(x->>'acceptedRevision')::bigint,
     x->>'partId',x->>'lineKey',(x->>'operationalSeq')::integer,x->>'makerComponentKey',x->>'reviewNote',snap);
  END LOOP;
 ELSIF NEW.kind='archive' THEN
  IF EXISTS (SELECT 1 FROM public.engineering_component_register v WHERE v.workspace_id=w AND v.project_id=p
     AND v.parent_component_id=c AND NOT v.archived) THEN
   RAISE EXCEPTION 'Active assembly children prevent archive' USING ERRCODE='55000';
  END IF;
 ELSE
  SELECT r.parent_component_id INTO parent_id FROM public.engineering_component_revisions r
   WHERE r.workspace_id=w AND r.project_id=p AND r.component_id=c AND r.revision_no=previous_r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Component revision is unavailable' USING ERRCODE='55000'; END IF;
  PERFORM public.engineering_component_check_parent(w,p,c,parent_id);
 END IF;
 -- The actual event must be inserted before its gate can be sealed. Do not
 -- clear the gate here: ON CONFLICT DO NOTHING could otherwise suppress an
 -- event while retaining BEFORE-trigger side effects.
 IF NOT EXISTS (SELECT 1 FROM public.user_sessions s0 WHERE s0.id=sid AND s0.user_id=NEW.actor
  AND s0.revoked_at IS NULL AND s0.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'Expired component session' USING ERRCODE='42501';
 END IF;
 NEW.session_check:=NULL; NEW.recorded_at:=clock_timestamp();
 RETURN NEW;
END;
$$;

-- AFTER ROW: confirm exact set counts and seal. Audit failure rolls back
-- anchor/revision/refs/event/gate together. No audit occurs on skipped replay.
CREATE FUNCTION public.engineering_component_finish()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE g public.engineering_component_append_gate%ROWTYPE; rid uuid; num text;
 w uuid:=NEW.workspace_id; p uuid:=NEW.project_id; c uuid:=NEW.component_id; r integer:=NEW.revision_no;
BEGIN
 IF NEW.kind IN ('register','revise') THEN
  SELECT * INTO g FROM public.engineering_component_append_gate a
   WHERE a.transaction_id=pg_current_xact_id() AND a.workspace_id=w AND a.project_id=p AND a.component_id=c
     AND a.event_id=NEW.event_id AND a.revision_no=r AND a.event_no=NEW.event_no AND a.kind=NEW.kind;
  IF NOT FOUND OR
   (SELECT count(*) FROM public.engineering_component_revision_drawings q WHERE q.workspace_id=w AND q.project_id=p AND q.component_id=c AND q.revision_no=r)<>g.expected_drawings OR
   (SELECT count(*) FROM public.engineering_component_revision_materials q WHERE q.workspace_id=w AND q.project_id=p AND q.component_id=c AND q.revision_no=r)<>g.expected_materials OR
   (SELECT count(*) FROM public.engineering_component_revision_sources q WHERE q.workspace_id=w AND q.project_id=p AND q.component_id=c AND q.revision_no=r)<>g.expected_sources THEN
   RAISE EXCEPTION 'Component reference set is incomplete' USING ERRCODE='55000';
  END IF;
  DELETE FROM public.engineering_component_append_gate a WHERE a.transaction_id=pg_current_xact_id()
   AND a.workspace_id=w AND a.project_id=p AND a.component_id=c AND a.event_id=NEW.event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Component append gate was not sealed' USING ERRCODE='55000'; END IF;
 END IF;
 SELECT a.component_number,v.revision_id INTO num,rid FROM public.engineering_components a
  JOIN public.engineering_component_revisions v USING(workspace_id,project_id,component_id)
  WHERE a.workspace_id=w AND a.project_id=p AND a.component_id=c AND v.revision_no=r;
 IF NOT FOUND THEN RAISE EXCEPTION 'Component append identity missing' USING ERRCODE='55000'; END IF;
 INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
  VALUES(w,NEW.actor,p,'projects','project.engineering_component',
   jsonb_build_object('componentId',c,'componentNumber',num,'eventId',NEW.event_id,'eventNo',NEW.event_no,
      'revisionId',rid,'revisionNo',r,'kind',NEW.kind));
 RETURN NULL;
END;
$$;

CREATE FUNCTION public.engineering_component_finish_statement()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.engineering_component_append_gate a WHERE a.transaction_id=pg_current_xact_id()) THEN
  RAISE EXCEPTION 'Unsealed component append; entire statement rolled back' USING ERRCODE='55000';
 END IF;
 IF (SELECT count(*) FROM component_events_inserted)>1 THEN
  RAISE EXCEPTION 'Submit one component event per statement' USING ERRCODE='55000';
 END IF;
 RETURN NULL;
END;
$$;

-- Protect all durable tables and the internal gate. The gate is permitted to
-- insert/delete only inside the trusted event trigger; no gate modification.
CREATE TRIGGER engineering_component_gate_nested BEFORE INSERT OR DELETE ON public.engineering_component_append_gate
 FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_component_nested_insert();
CREATE TRIGGER engineering_component_gate_rows BEFORE INSERT OR DELETE ON public.engineering_component_append_gate
 FOR EACH ROW EXECUTE FUNCTION public.engineering_component_gate_guard();
CREATE TRIGGER engineering_component_gate_immutable BEFORE UPDATE OR TRUNCATE ON public.engineering_component_append_gate
 FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_component_immutable();

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['engineering_components','engineering_component_revisions','engineering_component_revision_drawings',
     'engineering_component_revision_materials','engineering_component_revision_sources'] LOOP
  EXECUTE format('CREATE TRIGGER engineering_component_nested BEFORE INSERT ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_component_nested_insert()',tbl);
  EXECUTE format('CREATE TRIGGER engineering_component_child BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.engineering_component_child_guard()',tbl);
  EXECUTE format('CREATE TRIGGER engineering_component_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_component_immutable()',tbl);
 END LOOP;
END;
$$;
CREATE TRIGGER engineering_component_event_append BEFORE INSERT ON public.engineering_component_events
 FOR EACH ROW EXECUTE FUNCTION public.engineering_component_append();
CREATE TRIGGER engineering_component_event_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.engineering_component_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_component_immutable();
CREATE TRIGGER engineering_component_event_finish AFTER INSERT ON public.engineering_component_events
 FOR EACH ROW EXECUTE FUNCTION public.engineering_component_finish();
CREATE TRIGGER engineering_component_event_finish_statement AFTER INSERT ON public.engineering_component_events
 REFERENCING NEW TABLE AS component_events_inserted FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_component_finish_statement();

-- No new PUBLIC access. The existing object-owner role remains a known
-- administrative boundary. No edits to existing tables, functions or policies.
REVOKE ALL ON TABLE public.engineering_components,public.engineering_component_revisions,
 public.engineering_component_events,public.engineering_component_revision_drawings,
 public.engineering_component_revision_materials,public.engineering_component_revision_sources,
 public.engineering_component_append_gate,public.engineering_component_register FROM PUBLIC;
DO $$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure AS identity FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND starts_with(p.proname::text,'engineering_component_')
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f.identity);
 END LOOP;
END;
$$;
