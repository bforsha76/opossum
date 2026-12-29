-- INT-OPS.2B.1b candidate: project-scoped engineering evidence only.
-- Migration runner owns the transaction. No operational writes or backfill.
-- Command gateway: engineering_import_commands. Do not expose direct DB access.
-- Pilot policy deliberately matches 079/080: active owner/admin, unreleased Design project.
-- Requires isolated rehearsal and auth/integrity regression before deployment.
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version='079' AND description='079_engineering_drawings.sql')
 OR NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version='080' AND description='080_engineering_components.sql')
 OR to_regclass('public.engineering_component_register') IS NULL THEN
  RAISE EXCEPTION 'Engineering migrations 079 and 080 must be applied first' USING ERRCODE='55000';
 END IF;
END;
$$;

CREATE TABLE public.engineering_import_commands (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL,
 request_id uuid NOT NULL, command_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('capture','associate','review')),
 actor uuid NOT NULL, session_check uuid CHECK(session_check IS NULL),
 recorded_at timestamptz NOT NULL,
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=8388608),
 request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(workspace_id,project_id,command_id),
 UNIQUE(workspace_id,request_id),
 FOREIGN KEY(workspace_id,project_id) REFERENCES public.projects(workspace_id,record_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,actor) REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT
);

CREATE TABLE public.engineering_import_documents (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, document_id uuid NOT NULL,
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 byte_length bigint NOT NULL CHECK(byte_length BETWEEN 1 AND 536870912),
 page_count integer NOT NULL CHECK(page_count BETWEEN 1 AND 1000000),
 created_by_command uuid NOT NULL,
 PRIMARY KEY(workspace_id,project_id,document_id),
 UNIQUE(workspace_id,project_id,sha256),
 FOREIGN KEY(workspace_id,project_id,created_by_command)
 REFERENCES public.engineering_import_commands(workspace_id,project_id,command_id) ON DELETE RESTRICT
);

CREATE TABLE public.engineering_import_batches (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, batch_id uuid NOT NULL,
 document_id uuid NOT NULL, provider text NOT NULL CHECK(provider='open-pdf-studio'),
 source_contract text NOT NULL CHECK(source_contract='opossum.open-pdf-studio.provenance.v1'),
 normalized_schema text NOT NULL CHECK(normalized_schema='opossum.engineering-import.redacted.v1'),
 trust_class text NOT NULL CHECK(trust_class='unverified-submission'),
 annotation_count integer NOT NULL CHECK(annotation_count BETWEEN 0 AND 10000),
 schedule_count integer NOT NULL CHECK(schedule_count BETWEEN 0 AND 100),
 reported_overlap_count integer NOT NULL CHECK(reported_overlap_count BETWEEN 0 AND 10000),
 source_limitations jsonb NOT NULL CHECK(source_limitations='{"localFileFingerprintReported":true,"opossumDrawingRevisionVerified":false,"annotationMembershipInFileVerified":false,"calibrationVerified":false,"snapshotIsAtomic":false,"eligibleForOperationalImport":false}'::jsonb),
 PRIMARY KEY(workspace_id,project_id,batch_id),
 UNIQUE(workspace_id,project_id,batch_id,document_id),
 UNIQUE(workspace_id,project_id,batch_id,document_id,provider,source_contract,normalized_schema),
 FOREIGN KEY(workspace_id,project_id,batch_id) REFERENCES public.engineering_import_commands(workspace_id,project_id,command_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,project_id,document_id) REFERENCES public.engineering_import_documents(workspace_id,project_id,document_id) ON DELETE RESTRICT
);

CREATE TABLE public.engineering_import_observations (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, observation_id uuid NOT NULL,
 document_id uuid NOT NULL, provider text NOT NULL CHECK(provider='open-pdf-studio'),
 source_contract text NOT NULL CHECK(source_contract='opossum.open-pdf-studio.provenance.v1'),
 normalized_schema text NOT NULL CHECK(normalized_schema='opossum.engineering-import.redacted.v1'),
 kind text NOT NULL CHECK(kind IN ('annotation','schedule')),
 source_id text NOT NULL CHECK(octet_length(source_id) BETWEEN 1 AND 256 AND btrim(source_id)<>'' AND source_id !~ '[[:cntrl:]]'),
 observation_key text NOT NULL CHECK(observation_key ~ '^[0-9a-f]{64}$'),
 reported_evidence_digest text NOT NULL CHECK(reported_evidence_digest ~ '^[0-9a-f]{64}$'),
 stored_payload_digest text NOT NULL CHECK(stored_payload_digest ~ '^[0-9a-f]{64}$'),
 -- Digest of the exact stored JSONB representation, NOT the connector raw-evidence digest.
 classification text NOT NULL CHECK(classification IN ('measurement-candidate','unresolved-measurement','unresolved-physical-count','presentation-only','review-markup','unclassified','schedule-observation')),
 page_no integer CHECK(page_no>0),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=1048576),
 created_by_command uuid NOT NULL,
 PRIMARY KEY(workspace_id,project_id,observation_id),
 UNIQUE(workspace_id,project_id,document_id,provider,source_contract,normalized_schema,kind,source_id,reported_evidence_digest,stored_payload_digest),
 UNIQUE(workspace_id,project_id,observation_id,document_id,provider,source_contract,normalized_schema,kind,source_id),
 CHECK((kind='schedule')=(classification='schedule-observation')),
 CHECK((kind='annotation')=(page_no IS NOT NULL)),
 FOREIGN KEY(workspace_id,project_id,document_id) REFERENCES public.engineering_import_documents(workspace_id,project_id,document_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,project_id,created_by_command) REFERENCES public.engineering_import_commands(workspace_id,project_id,command_id) ON DELETE RESTRICT
);

CREATE TABLE public.engineering_import_batch_observations (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, batch_id uuid NOT NULL,
 observation_id uuid NOT NULL, document_id uuid NOT NULL,
 provider text NOT NULL, source_contract text NOT NULL, normalized_schema text NOT NULL,
 kind text NOT NULL, source_id text NOT NULL,
 receipt_disposition text NOT NULL CHECK(receipt_disposition IN ('new','replay','conflict')),
 PRIMARY KEY(workspace_id,project_id,batch_id,kind,source_id),
 UNIQUE(workspace_id,project_id,batch_id,observation_id),
 FOREIGN KEY(workspace_id,project_id,batch_id,document_id,provider,source_contract,normalized_schema)
  REFERENCES public.engineering_import_batches(workspace_id,project_id,batch_id,document_id,provider,source_contract,normalized_schema) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,project_id,observation_id,document_id,provider,source_contract,normalized_schema,kind,source_id)
  REFERENCES public.engineering_import_observations(workspace_id,project_id,observation_id,document_id,provider,source_contract,normalized_schema,kind,source_id) ON DELETE RESTRICT
);

CREATE TABLE public.engineering_import_revision_links (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, document_id uuid NOT NULL,
 association_id uuid NOT NULL, association_no integer NOT NULL CHECK(association_no>0),
 drawing_event_id uuid NOT NULL, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 PRIMARY KEY(workspace_id,project_id,association_id),
 UNIQUE(workspace_id,project_id,document_id,association_no),
 UNIQUE(workspace_id,project_id,document_id,association_id),
 FOREIGN KEY(workspace_id,project_id,association_id) REFERENCES public.engineering_import_commands(workspace_id,project_id,command_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,project_id,document_id) REFERENCES public.engineering_import_documents(workspace_id,project_id,document_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,project_id,drawing_event_id) REFERENCES public.engineering_drawing_events(workspace_id,project_id,event_id) ON DELETE RESTRICT
);

-- Review is batch-scoped, item-specific findings can be added later via a new
-- versioned contract. This conservative pilot cannot accept measurements as
-- verified quantities: only informational review/reject/archive/restore.
CREATE TABLE public.engineering_import_review_events (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, batch_id uuid NOT NULL,
 review_event_id uuid NOT NULL, event_no integer NOT NULL CHECK(event_no>0),
 document_id uuid NOT NULL, association_id uuid,
 decision text NOT NULL CHECK(decision IN ('start','acknowledge','reject','archive','restore')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 PRIMARY KEY(workspace_id,project_id,batch_id,event_no),
 UNIQUE(workspace_id,project_id,review_event_id),
 CHECK((decision='acknowledge')=(association_id IS NOT NULL)),
 FOREIGN KEY(workspace_id,project_id,batch_id,document_id) REFERENCES public.engineering_import_batches(workspace_id,project_id,batch_id,document_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,project_id,document_id,association_id) REFERENCES public.engineering_import_revision_links(workspace_id,project_id,document_id,association_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,project_id,review_event_id) REFERENCES public.engineering_import_commands(workspace_id,project_id,command_id) ON DELETE RESTRICT
);

CREATE INDEX engineering_import_command_project_time ON public.engineering_import_commands(workspace_id,project_id,recorded_at DESC,command_id);
CREATE INDEX engineering_import_batches_document ON public.engineering_import_batches(workspace_id,project_id,document_id);
CREATE INDEX engineering_import_membership_observation ON public.engineering_import_batch_observations(workspace_id,project_id,observation_id);
CREATE INDEX engineering_import_revision_drawing ON public.engineering_import_revision_links(workspace_id,project_id,drawing_event_id);

-- Strict allowlists, no guessed fields, no raw provider responses, no PDF bytes,
-- no file path or credentials. Bounded free-text identifiers are untrusted data.
CREATE FUNCTION public.engineering_import_object(j jsonb, keys text[])
 RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(j) IS DISTINCT FROM 'object' OR NOT (j ?& keys) OR j-keys<>'{}'::jsonb THEN
  RAISE EXCEPTION 'Invalid import object' USING ERRCODE='23514';
 END IF;
END;
$$;
CREATE FUNCTION public.engineering_import_text(j jsonb,k text,lim integer)
 RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text;
BEGIN
 v:=j->>k;
 IF jsonb_typeof(j->k) IS DISTINCT FROM 'string' OR v IS NULL OR btrim(v)='' OR octet_length(v)>lim OR v ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'Invalid import text field' USING ERRCODE='23514';
 END IF;
 RETURN v;
END;
$$;
CREATE FUNCTION public.engineering_import_int(j jsonb,k text,lo bigint,hi bigint)
 RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v numeric;
BEGIN
 IF jsonb_typeof(j->k) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Invalid import integer' USING ERRCODE='23514'; END IF;
 v:=(j->>k)::numeric;
 IF v<>trunc(v) OR v<lo OR v>hi THEN RAISE EXCEPTION 'Invalid import integer range' USING ERRCODE='23514'; END IF;
 RETURN v::bigint;
END;
$$;
CREATE FUNCTION public.engineering_import_uuid(j jsonb,k text)
 RETURNS uuid LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v text;
BEGIN
 v:=public.engineering_import_text(j,k,36);
 IF v !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  RAISE EXCEPTION 'Invalid import identity' USING ERRCODE='23514';
 END IF;
 RETURN v::uuid;
END;
$$;
CREATE FUNCTION public.engineering_import_hash(j jsonb)
 RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(j::text,'UTF8')),'hex');
$$;
-- This is DB-jsonb-v1 hashing, distinct from JS canonical JSON over raw source.
-- For opaque IDs, reconstruct the connector's exact array encoding separately.
CREATE FUNCTION public.engineering_import_source_key(k text,h text,i text)
 RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to('['||to_json('opossum.open-pdf-studio.provenance.v1'::text)::text||','||to_json(k)::text||','||to_json(h)::text||','||to_json(i)::text||']','UTF8')),'hex');
$$;
CREATE FUNCTION public.engineering_import_array(j jsonb,lim integer)
 RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(j) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid import array' USING ERRCODE='23514'; END IF;
 IF jsonb_array_length(j)>lim THEN RAISE EXCEPTION 'Import array limit exceeded' USING ERRCODE='23514'; END IF;
END;
$$;
CREATE FUNCTION public.engineering_import_issues(j jsonb)
 RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE x jsonb;
BEGIN
 PERFORM public.engineering_import_array(j,32);
 FOR x IN SELECT value FROM jsonb_array_elements(j) LOOP
  IF jsonb_typeof(x)<>'string' OR x#>>'{}' !~ '^[A-Z][A-Z0-9_]{0,63}$' THEN
   RAISE EXCEPTION 'Invalid import issue code' USING ERRCODE='23514';
  END IF;
 END LOOP;
END;
$$;

-- No rounding to a fixed numeric scale. Reject values outside pilot bounds.
-- Recheck unit conversion to a narrow floating-point tolerance, not proof of calibration.
CREATE FUNCTION public.engineering_import_quantity(q jsonb, expected_kind text, allow_zero boolean)
 RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text; su text; nu text; pr text; a numeric; b numeric; factor numeric; u text;
BEGIN
 PERFORM public.engineering_import_object(q,ARRAY['kind','sourceValue','sourceUnit','normalizedValue','normalizedUnit','precision','displayDecimals']);
 k:=public.engineering_import_text(q,'kind',8);
 su:=public.engineering_import_text(q,'sourceUnit',32);
 nu:=public.engineering_import_text(q,'normalizedUnit',8);
 pr:=public.engineering_import_text(q,'precision',32);
 IF k NOT IN ('length','area') OR (expected_kind IS NOT NULL AND k<>expected_kind)
 OR jsonb_typeof(q->'sourceValue') IS DISTINCT FROM 'number' OR jsonb_typeof(q->'normalizedValue') IS DISTINCT FROM 'number' THEN
  RAISE EXCEPTION 'Invalid import quantity' USING ERRCODE='23514';
 END IF;
 a:=(q->>'sourceValue')::numeric; b:=(q->>'normalizedValue')::numeric;
 IF a<0 OR b<0 OR a>1e15 OR b>1e15 OR (a<>0 AND a<1e-15) OR (b<>0 AND b<1e-15)
 OR (a=0)<>(b=0) OR (NOT allow_zero AND a=0) THEN
  RAISE EXCEPTION 'Import quantity outside pilot range' USING ERRCODE='23514';
 END IF;
 u:=lower(btrim(su));
 IF k='length' THEN
  IF nu<>'mm' THEN RAISE EXCEPTION 'Invalid normalized length unit' USING ERRCODE='23514'; END IF;
  factor:=CASE u WHEN 'mm' THEN 1 WHEN 'cm' THEN 10 WHEN 'm' THEN 1000 WHEN 'in' THEN 25.4 WHEN 'ft' THEN 304.8 WHEN 'yd' THEN 914.4 END;
 ELSE
  IF nu<>'m²' THEN RAISE EXCEPTION 'Invalid normalized area unit' USING ERRCODE='23514'; END IF;
  IF u IN ('ac','acre','acres') THEN factor:=4046.8564224;
  ELSIF u IN ('ha','hectare','hectares') THEN factor:=10000;
  ELSE
   IF u LIKE 'sq %' THEN u:=substring(u from 4);
   ELSIF right(u,2)='^2' THEN u:=left(u,-2);
   ELSIF right(u,1) IN ('2','²') THEN u:=left(u,-1);
   ELSE u:=''; END IF;
   factor:=CASE u WHEN 'mm' THEN 0.000001 WHEN 'cm' THEN 0.0001 WHEN 'm' THEN 1 WHEN 'in' THEN 0.00064516 WHEN 'ft' THEN 0.09290304 WHEN 'yd' THEN 0.83612736 END;
  END IF;
 END IF;
 IF factor IS NULL OR abs(b-a*factor)>greatest(abs(b),abs(a*factor))*0.000000000001 THEN
  RAISE EXCEPTION 'Import unit conversion mismatch' USING ERRCODE='23514';
 END IF;
 IF pr='display-rounded' THEN
  IF k<>'length' OR allow_zero THEN RAISE EXCEPTION 'Invalid display precision' USING ERRCODE='23514'; END IF;
  PERFORM public.engineering_import_int(q,'displayDecimals',0,15);
 ELSIF pr='structured-number' THEN
  IF q->'displayDecimals'<>'null'::jsonb OR (NOT allow_zero AND k='length') THEN
   RAISE EXCEPTION 'Unexpected structured precision' USING ERRCODE='23514';
  END IF;
 ELSE RAISE EXCEPTION 'Unknown measurement precision' USING ERRCODE='23514'; END IF;
END;
$$;

CREATE FUNCTION public.engineering_import_schedule_totals(j jsonb)
 RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE x jsonb; k text; s text; seen text[]:=ARRAY[]::text[];
BEGIN
 PERFORM public.engineering_import_array(j,2);
 FOR x IN SELECT value FROM jsonb_array_elements(j) LOOP
  PERFORM public.engineering_import_object(x,ARRAY['key','status','quantity','issue']);
  k:=public.engineering_import_text(x,'key',8); s:=public.engineering_import_text(x,'status',32);
  IF k NOT IN ('length','area') OR k=ANY(seen) THEN RAISE EXCEPTION 'Invalid schedule total identity' USING ERRCODE='23514'; END IF;
  seen:=array_append(seen,k);
  IF s='unlinked-observation' THEN
   PERFORM public.engineering_import_quantity(x->'quantity',k,true);
   IF x->'issue'<>'null'::jsonb THEN RAISE EXCEPTION 'Unexpected schedule issue' USING ERRCODE='23514'; END IF;
  ELSIF s IN ('unresolved','not-applicable') THEN
   IF x->'quantity'<>'null'::jsonb THEN RAISE EXCEPTION 'Unresolved schedule quantity' USING ERRCODE='23514'; END IF;
   IF s='unresolved' THEN
    IF public.engineering_import_text(x,'issue',64) !~ '^[A-Z][A-Z0-9_]{0,63}$' THEN RAISE EXCEPTION 'Invalid schedule issue' USING ERRCODE='23514'; END IF;
   ELSIF x->'issue'<>'null'::jsonb THEN RAISE EXCEPTION 'Unexpected schedule issue' USING ERRCODE='23514'; END IF;
  ELSE RAISE EXCEPTION 'Invalid schedule total status' USING ERRCODE='23514'; END IF;
 END LOOP;
END;
$$;

CREATE FUNCTION public.engineering_import_validate_capture(j jsonb)
 RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE h text; pages integer; x jsonb; g jsonb; k text; i text; c text; a text;
 n_annotations integer:=0; n_schedules integer:=0; n_groups integer:=0;
BEGIN
 PERFORM public.engineering_import_object(j,ARRAY['provider','sourceContract','normalizedSchema','sourceFileSha256','byteLength','pageCount','sourceLimitations','reportedOverlapCount','observations']);
 IF j->>'provider' IS DISTINCT FROM 'open-pdf-studio'
 OR j->>'sourceContract' IS DISTINCT FROM 'opossum.open-pdf-studio.provenance.v1'
 OR j->>'normalizedSchema' IS DISTINCT FROM 'opossum.engineering-import.redacted.v1'
 OR j->'sourceLimitations' IS DISTINCT FROM '{"localFileFingerprintReported":true,"opossumDrawingRevisionVerified":false,"annotationMembershipInFileVerified":false,"calibrationVerified":false,"snapshotIsAtomic":false,"eligibleForOperationalImport":false}'::jsonb THEN
  RAISE EXCEPTION 'Unsupported import contract or trust claim' USING ERRCODE='23514';
 END IF;
 h:=public.engineering_import_text(j,'sourceFileSha256',64);
 IF h !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid file hash' USING ERRCODE='23514'; END IF;
 PERFORM public.engineering_import_int(j,'byteLength',1,536870912);
 pages:=public.engineering_import_int(j,'pageCount',1,1000000);
 PERFORM public.engineering_import_int(j,'reportedOverlapCount',0,10000);
 PERFORM public.engineering_import_array(j->'observations',10100);
 FOR x IN SELECT value FROM jsonb_array_elements(j->'observations') LOOP
  k:=public.engineering_import_text(x,'kind',16);
  IF k='annotation' THEN
   PERFORM public.engineering_import_object(x,ARRAY['kind','sourceId','observationKey','reportedEvidenceDigest','classification','page','annotationType','layerReference','quantity','issues']);
   n_annotations:=n_annotations+1;
   PERFORM public.engineering_import_int(x,'page',1,pages);
   a:=public.engineering_import_text(x,'annotationType',128);
   IF x->'layerReference'<>'null'::jsonb THEN PERFORM public.engineering_import_text(x,'layerReference',256); END IF;
   PERFORM public.engineering_import_issues(x->'issues');
   c:=public.engineering_import_text(x,'classification',40);
   IF a IN ('measureDistance','measureArea') THEN
    IF c='measurement-candidate' THEN
     IF jsonb_array_length(x->'issues')<>0 THEN RAISE EXCEPTION 'Unresolved candidate measurement' USING ERRCODE='23514'; END IF;
     PERFORM public.engineering_import_quantity(x->'quantity',CASE WHEN a='measureDistance' THEN 'length' ELSE 'area' END,false);
    ELSIF c='unresolved-measurement' THEN
     IF x->'quantity'<>'null'::jsonb OR jsonb_array_length(x->'issues')=0 THEN RAISE EXCEPTION 'Missing unresolved evidence' USING ERRCODE='23514'; END IF;
    ELSE RAISE EXCEPTION 'Invalid measurement classification' USING ERRCODE='23514'; END IF;
   ELSE
    IF x->'quantity'<>'null'::jsonb OR c<>(CASE WHEN a='count' THEN 'unresolved-physical-count' WHEN a='scheduleTable' THEN 'presentation-only' WHEN a IN ('textbox','comment','callout') THEN 'review-markup' ELSE 'unclassified' END) THEN
     RAISE EXCEPTION 'Invalid non-measurement classification' USING ERRCODE='23514';
    END IF;
    IF a='count' AND NOT ((x->'issues') ? 'COUNT_CONTRACT_UNVERIFIED') THEN RAISE EXCEPTION 'Unverified count flag required' USING ERRCODE='23514'; END IF;
   END IF;
  ELSIF k='schedule' THEN
   PERFORM public.engineering_import_object(x,ARRAY['kind','sourceId','observationKey','reportedEvidenceDigest','classification','includedElementCount','totals','groups']);
   n_schedules:=n_schedules+1;
   IF x->>'classification' IS DISTINCT FROM 'schedule-observation' THEN RAISE EXCEPTION 'Invalid schedule classification' USING ERRCODE='23514'; END IF;
   PERFORM public.engineering_import_int(x,'includedElementCount',0,9007199254740991);
   PERFORM public.engineering_import_schedule_totals(x->'totals');
   PERFORM public.engineering_import_array(x->'groups',1000);
   n_groups:=n_groups+jsonb_array_length(x->'groups');
   FOR g IN SELECT value FROM jsonb_array_elements(x->'groups') LOOP
    -- Group label deliberately redacted; source order supplies a display ordinal.
    PERFORM public.engineering_import_object(g,ARRAY['includedElementCount','totals']);
    PERFORM public.engineering_import_int(g,'includedElementCount',0,9007199254740991);
    PERFORM public.engineering_import_schedule_totals(g->'totals');
   END LOOP;
  ELSE RAISE EXCEPTION 'Unsupported observation kind' USING ERRCODE='23514'; END IF;
  i:=public.engineering_import_text(x,'sourceId',256);
  IF public.engineering_import_text(x,'observationKey',64)<>public.engineering_import_source_key(k,h,i)
  OR public.engineering_import_text(x,'reportedEvidenceDigest',64) !~ '^[0-9a-f]{64}$' THEN
   RAISE EXCEPTION 'Invalid observation provenance key or digest' USING ERRCODE='23514';
  END IF;
  IF octet_length(x::text)>1048576 THEN RAISE EXCEPTION 'Observation exceeds size limit' USING ERRCODE='23514'; END IF;
 END LOOP;
 IF n_annotations>10000 OR n_schedules>100 OR n_groups>1000 THEN RAISE EXCEPTION 'Import collection limit exceeded' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(j->'observations') AS e(value) GROUP BY e.value->>'kind',e.value->>'sourceId' HAVING count(*)>1) THEN
  RAISE EXCEPTION 'Duplicate observation identity in capture' USING ERRCODE='23514';
 END IF;
END;
$$;

CREATE FUNCTION public.engineering_import_immutable()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Engineering import history is immutable' USING ERRCODE='55000';
END;
$$;
CREATE FUNCTION public.engineering_import_nested_insert()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF pg_trigger_depth()<=1 THEN RAISE EXCEPTION 'Use engineering import command gateway' USING ERRCODE='55000'; END IF;
 RETURN NULL;
END;
$$;
-- Direct runtime DML is denied by triggers; database owners can still change
-- DDL/triggers. As in 080, owner/runtime privilege separation is a later gate.
CREATE FUNCTION public.engineering_import_child_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE id uuid; k text;
BEGIN
 IF pg_trigger_depth()<=1 THEN RAISE EXCEPTION 'Direct import child insert denied' USING ERRCODE='55000'; END IF;
 IF TG_TABLE_NAME='engineering_import_documents' OR TG_TABLE_NAME='engineering_import_observations' THEN
  id:=NEW.created_by_command; k:='capture';
 ELSIF TG_TABLE_NAME='engineering_import_batches' OR TG_TABLE_NAME='engineering_import_batch_observations' THEN
  id:=NEW.batch_id; k:='capture';
 ELSIF TG_TABLE_NAME='engineering_import_revision_links' THEN
  id:=NEW.association_id; k:='associate';
 ELSIF TG_TABLE_NAME='engineering_import_review_events' THEN
  id:=NEW.review_event_id; k:='review';
 ELSE RAISE EXCEPTION 'Invalid import child' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.engineering_import_commands q
   WHERE q.workspace_id=NEW.workspace_id AND q.project_id=NEW.project_id AND q.command_id=id AND q.kind=k) THEN
  RAISE EXCEPTION 'Import child has no scoped command' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

-- Auth and project locks precede replay. BEFORE trigger has no durable writes.
CREATE FUNCTION public.engineering_import_prepare()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE prior public.engineering_import_commands%ROWTYPE; sid uuid:=NEW.session_check;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Import commands require READ COMMITTED' USING ERRCODE='55000'; END IF;
 IF NEW.workspace_id IS NULL OR NEW.project_id IS NULL OR NEW.actor IS NULL OR NEW.request_id IS NULL OR sid IS NULL THEN
  RAISE EXCEPTION 'Authenticated import scope required' USING ERRCODE='42501';
 END IF;
 IF NEW.command_id IS NOT NULL OR NEW.recorded_at IS NOT NULL OR NEW.request_digest IS NOT NULL THEN
  RAISE EXCEPTION 'Import command identity is server generated' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM public.user_sessions s JOIN public.users u ON u.id=s.user_id
  JOIN public.workspace_members m ON m.user_id=u.id JOIN public.workspaces w ON w.id=m.workspace_id
  WHERE s.id=sid AND u.id=NEW.actor AND w.id=NEW.workspace_id AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() AND m.role IN ('owner','admin')
   AND m.status='active' AND u.status='active' AND w.status='active' FOR SHARE OF s,u,m,w;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active owner/admin session required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
  WHERE p.workspace_id=NEW.workspace_id AND p.record_id=NEW.project_id AND r.lifecycle_status='active'
   AND p.workflow_stage='design' AND p.status IN ('active','planning') AND p.board_release IS NULL
  FOR UPDATE OF p FOR SHARE OF r;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM public.knowledge_production_closeouts c WHERE c.workspace_id=NEW.workspace_id AND c.project_id=NEW.project_id) THEN
  RAISE EXCEPTION 'Active unreleased Design project required' USING ERRCODE='55000';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('opossum.engineering_import.request'),hashtext(NEW.workspace_id::text||':'||NEW.request_id::text));
 IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' OR octet_length(NEW.payload::text)>8388608 THEN RAISE EXCEPTION 'Invalid or oversized import command' USING ERRCODE='23514'; END IF;
 IF NEW.kind='capture' THEN
  PERFORM public.engineering_import_validate_capture(NEW.payload);
 ELSIF NEW.kind='associate' THEN
  PERFORM public.engineering_import_object(NEW.payload,ARRAY['documentId','drawingEventId','expectedAssociationNo','reason']);
  PERFORM public.engineering_import_uuid(NEW.payload,'documentId');
  PERFORM public.engineering_import_uuid(NEW.payload,'drawingEventId');
  PERFORM public.engineering_import_int(NEW.payload,'expectedAssociationNo',0,2147483646);
  PERFORM public.engineering_import_text(NEW.payload,'reason',500);
 ELSIF NEW.kind='review' THEN
  PERFORM public.engineering_import_object(NEW.payload,ARRAY['batchId','expectedEventNo','decision','reason','expectedAssociationId']);
  PERFORM public.engineering_import_uuid(NEW.payload,'batchId');
  PERFORM public.engineering_import_int(NEW.payload,'expectedEventNo',0,2147483646);
  PERFORM public.engineering_import_text(NEW.payload,'reason',500);
  IF public.engineering_import_text(NEW.payload,'decision',16) NOT IN ('start','acknowledge','reject','archive','restore') THEN
   RAISE EXCEPTION 'Unknown review decision' USING ERRCODE='23514';
  END IF;
  IF NEW.payload->>'decision'='acknowledge' THEN
   PERFORM public.engineering_import_uuid(NEW.payload,'expectedAssociationId');
  ELSIF NEW.payload->'expectedAssociationId'<>'null'::jsonb THEN
   RAISE EXCEPTION 'Unexpected review association' USING ERRCODE='23514';
  END IF;
 ELSE RAISE EXCEPTION 'Unknown import command kind' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.user_sessions WHERE id=sid AND user_id=NEW.actor AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'Expired import session' USING ERRCODE='42501';
 END IF;
 NEW.request_digest:=public.engineering_import_hash(NEW.payload);
 SELECT * INTO prior FROM public.engineering_import_commands WHERE workspace_id=NEW.workspace_id AND request_id=NEW.request_id;
 IF FOUND THEN
  IF prior.project_id=NEW.project_id AND prior.actor=NEW.actor AND prior.kind=NEW.kind
     AND prior.request_digest=NEW.request_digest AND prior.payload=NEW.payload THEN RETURN NULL; END IF;
  RAISE EXCEPTION 'Import request reused with changed input' USING ERRCODE='23505';
 END IF;
 NEW.command_id:=gen_random_uuid(); NEW.recorded_at:=clock_timestamp(); NEW.session_check:=NULL;
 RETURN NEW;
END;
$$;

-- Current review must surface any competing version even if an earlier batch
-- was originally received as 'new'. Never compare across provider/file/project.
CREATE FUNCTION public.engineering_import_batch_conflict(w uuid,p uuid,b uuid)
 RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.engineering_import_batch_observations m
  JOIN public.engineering_import_observations o ON (o.workspace_id,o.project_id,o.observation_id)=(m.workspace_id,m.project_id,m.observation_id)
  JOIN public.engineering_import_observations v ON
    (v.workspace_id,v.project_id,v.document_id,v.provider,v.source_contract,v.kind,v.source_id)=
    (o.workspace_id,o.project_id,o.document_id,o.provider,o.source_contract,o.kind,o.source_id)
    AND v.observation_id<>o.observation_id
  WHERE m.workspace_id=w AND m.project_id=p AND m.batch_id=b
 );
$$;

-- AFTER ROW: the command receipt already exists, so any failure rolls back
-- receipt, children and audit together. ON CONFLICT cannot retain BEFORE
-- side effects. Project lock serializes import and existing drawing changes.
CREATE FUNCTION public.engineering_import_apply()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 w uuid:=NEW.workspace_id; p uuid:=NEW.project_id; cmd uuid:=NEW.command_id; j jsonb:=NEW.payload;
 d public.engineering_import_documents%ROWTYPE; b public.engineering_import_batches%ROWTYPE;
 l public.engineering_import_revision_links%ROWTYPE; r public.engineering_import_review_events%ROWTYPE;
 x jsonb; o public.engineering_import_observations%ROWTYPE; oid uuid; pd text; disp text;
 src text; k text; seq integer; decision text; n_annotations integer; n_schedules integer;
BEGIN
 IF NEW.kind='capture' THEN
  SELECT * INTO d FROM public.engineering_import_documents
    WHERE workspace_id=w AND project_id=p AND sha256=j->>'sourceFileSha256';
  IF FOUND THEN
   IF d.byte_length<>(j->>'byteLength')::bigint OR d.page_count<>(j->>'pageCount')::integer THEN
    RAISE EXCEPTION 'Inconsistent observations for same file fingerprint' USING ERRCODE='23514';
   END IF;
  ELSE
   INSERT INTO public.engineering_import_documents(workspace_id,project_id,document_id,sha256,byte_length,page_count,created_by_command)
    VALUES(w,p,gen_random_uuid(),j->>'sourceFileSha256',(j->>'byteLength')::bigint,(j->>'pageCount')::integer,cmd) RETURNING * INTO d;
  END IF;
  SELECT count(*) FILTER(WHERE value->>'kind'='annotation'),count(*) FILTER(WHERE value->>'kind'='schedule')
   INTO n_annotations,n_schedules FROM jsonb_array_elements(j->'observations');
  INSERT INTO public.engineering_import_batches(workspace_id,project_id,batch_id,document_id,provider,source_contract,normalized_schema,trust_class,
   annotation_count,schedule_count,reported_overlap_count,source_limitations)
   VALUES(w,p,cmd,d.document_id,j->>'provider',j->>'sourceContract',j->>'normalizedSchema','unverified-submission',
   n_annotations,n_schedules,(j->>'reportedOverlapCount')::integer,j->'sourceLimitations');
  FOR x IN SELECT value FROM jsonb_array_elements(j->'observations') LOOP
   k:=x->>'kind'; src:=x->>'sourceId'; pd:=public.engineering_import_hash(x);
   SELECT * INTO o FROM public.engineering_import_observations
    WHERE workspace_id=w AND project_id=p AND document_id=d.document_id AND provider=j->>'provider'
     AND source_contract=j->>'sourceContract' AND normalized_schema=j->>'normalizedSchema'
     AND kind=k AND source_id=src AND reported_evidence_digest=x->>'reportedEvidenceDigest' AND stored_payload_digest=pd;
   IF FOUND THEN
    IF o.payload<>x THEN RAISE EXCEPTION 'Import evidence digest collision' USING ERRCODE='23514'; END IF;
    oid:=o.observation_id; disp:='replay';
   ELSE
    disp:=CASE WHEN EXISTS(SELECT 1 FROM public.engineering_import_observations v
     WHERE v.workspace_id=w AND v.project_id=p AND v.document_id=d.document_id AND v.provider=j->>'provider'
      AND v.source_contract=j->>'sourceContract' AND v.kind=k AND v.source_id=src) THEN 'conflict' ELSE 'new' END;
    oid:=gen_random_uuid();
    INSERT INTO public.engineering_import_observations(workspace_id,project_id,observation_id,document_id,provider,source_contract,normalized_schema,
     kind,source_id,observation_key,reported_evidence_digest,stored_payload_digest,classification,page_no,payload,created_by_command)
     VALUES(w,p,oid,d.document_id,j->>'provider',j->>'sourceContract',j->>'normalizedSchema',
      k,src,x->>'observationKey',x->>'reportedEvidenceDigest',pd,x->>'classification',(x->>'page')::integer,x,cmd);
   END IF;
   INSERT INTO public.engineering_import_batch_observations(workspace_id,project_id,batch_id,observation_id,document_id,provider,source_contract,normalized_schema,kind,source_id,receipt_disposition)
    VALUES(w,p,cmd,oid,d.document_id,j->>'provider',j->>'sourceContract',j->>'normalizedSchema',k,src,disp);
  END LOOP;
  IF (SELECT count(*) FROM public.engineering_import_batch_observations m WHERE m.workspace_id=w AND m.project_id=p AND m.batch_id=cmd)<>n_annotations+n_schedules THEN
   RAISE EXCEPTION 'Incomplete import batch' USING ERRCODE='55000';
  END IF;
 ELSIF NEW.kind='associate' THEN
  SELECT * INTO d FROM public.engineering_import_documents
   WHERE workspace_id=w AND project_id=p AND document_id=(j->>'documentId')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import document unavailable' USING ERRCODE='55000'; END IF;
  SELECT coalesce(max(association_no),0) INTO seq FROM public.engineering_import_revision_links
   WHERE workspace_id=w AND project_id=p AND document_id=d.document_id;
  IF seq<>(j->>'expectedAssociationNo')::integer THEN RAISE EXCEPTION 'Refresh import association' USING ERRCODE='40001'; END IF;
  -- Selected exact current register/revise event, no guessing by drawing name.
  IF NOT EXISTS(SELECT 1 FROM public.engineering_drawing_events e JOIN public.engineering_drawing_register v
     ON (v.workspace_id,v.project_id,v.revision_id)=(e.workspace_id,e.project_id,e.event_id)
    WHERE e.workspace_id=w AND e.project_id=p AND e.event_id=(j->>'drawingEventId')::uuid
     AND e.kind IN ('register','revise') AND e.metadata->>'sha256'=d.sha256 AND NOT v.archived) THEN
   RAISE EXCEPTION 'Matching current drawing revision required' USING ERRCODE='55000';
  END IF;
  INSERT INTO public.engineering_import_revision_links(workspace_id,project_id,document_id,association_id,association_no,drawing_event_id,reason)
   VALUES(w,p,d.document_id,cmd,seq+1,(j->>'drawingEventId')::uuid,j->>'reason');
 ELSE
  SELECT * INTO b FROM public.engineering_import_batches WHERE workspace_id=w AND project_id=p AND batch_id=(j->>'batchId')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import batch unavailable' USING ERRCODE='55000'; END IF;
  SELECT * INTO r FROM public.engineering_import_review_events WHERE workspace_id=w AND project_id=p AND batch_id=b.batch_id ORDER BY event_no DESC LIMIT 1;
  seq:=coalesce(r.event_no,0); decision:=j->>'decision';
  IF seq<>(j->>'expectedEventNo')::integer THEN RAISE EXCEPTION 'Refresh import review' USING ERRCODE='40001'; END IF;
  IF (CASE decision
     WHEN 'start' THEN seq=0 OR r.decision='restore'
     WHEN 'acknowledge' THEN r.decision IS NOT DISTINCT FROM 'start'
     WHEN 'reject' THEN seq=0 OR r.decision IN ('start','restore')
     WHEN 'archive' THEN r.decision IN ('acknowledge','reject')
     WHEN 'restore' THEN r.decision IS NOT DISTINCT FROM 'archive'
     ELSE false END) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid import review transition' USING ERRCODE='55000'; END IF;
  IF decision='acknowledge' THEN
   SELECT * INTO l FROM public.engineering_import_revision_links
    WHERE workspace_id=w AND project_id=p AND document_id=b.document_id ORDER BY association_no DESC LIMIT 1;
   IF NOT FOUND OR l.association_id<>(j->>'expectedAssociationId')::uuid OR NOT EXISTS(SELECT 1 FROM public.engineering_drawing_register v
    WHERE v.workspace_id=w AND v.project_id=p AND v.revision_id=l.drawing_event_id AND NOT v.archived)
    OR public.engineering_import_batch_conflict(w,p,b.batch_id) THEN RAISE EXCEPTION 'Current drawing association and conflict-free evidence required' USING ERRCODE='55000'; END IF;
  END IF;
  -- Acknowledgement is informational ONLY. It does not verify calibration,
  -- membership, physical count, or any other measurement qualification.
  INSERT INTO public.engineering_import_review_events(workspace_id,project_id,batch_id,review_event_id,event_no,document_id,association_id,decision,reason)
   VALUES(w,p,b.batch_id,cmd,seq+1,b.document_id,CASE WHEN decision='acknowledge' THEN l.association_id ELSE NULL END,decision,j->>'reason');
 END IF;
 INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
  VALUES(w,NEW.actor,p,'projects','project.engineering_import',
   jsonb_build_object('commandId',cmd,'requestId',NEW.request_id,'kind',NEW.kind,'eligibleForOperationalImport',false));
 RETURN NULL;
END;
$$;
CREATE FUNCTION public.engineering_import_one_command()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF (SELECT count(*) FROM import_commands_inserted)>1 THEN RAISE EXCEPTION 'Submit one import command per statement' USING ERRCODE='55000'; END IF;
 RETURN NULL;
END;
$$;
CREATE TRIGGER engineering_import_command_prepare BEFORE INSERT ON public.engineering_import_commands
 FOR EACH ROW EXECUTE FUNCTION public.engineering_import_prepare();
CREATE TRIGGER engineering_import_command_apply AFTER INSERT ON public.engineering_import_commands
 FOR EACH ROW EXECUTE FUNCTION public.engineering_import_apply();
CREATE TRIGGER engineering_import_command_one AFTER INSERT ON public.engineering_import_commands
 REFERENCING NEW TABLE AS import_commands_inserted FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_import_one_command();
CREATE TRIGGER engineering_import_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.engineering_import_commands
 FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_import_immutable();
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['engineering_import_documents','engineering_import_batches','engineering_import_observations',
  'engineering_import_batch_observations','engineering_import_revision_links','engineering_import_review_events'] LOOP
  EXECUTE format('CREATE TRIGGER engineering_import_nested BEFORE INSERT ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_import_nested_insert()',t);
  EXECUTE format('CREATE TRIGGER engineering_import_child BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.engineering_import_child_guard()',t);
  EXECUTE format('CREATE TRIGGER engineering_import_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.engineering_import_immutable()',t);
 END LOOP;
END;
$$;

CREATE VIEW public.engineering_import_review_register WITH (security_invoker=true) AS
 SELECT b.workspace_id,b.project_id,b.batch_id,b.document_id,d.sha256,d.byte_length,d.page_count,
  b.provider,b.source_contract,b.normalized_schema,b.trust_class,b.source_limitations,b.annotation_count,b.schedule_count,b.reported_overlap_count,
  c.actor AS captured_by,c.recorded_at AS captured_at,c.request_id,
  l.association_id,l.association_no,l.drawing_event_id,
  l.association_id IS NOT NULL AND v.revision_id IS NOT NULL AND NOT v.archived AS current_revision_match,
  coalesce(r.event_no,0) AS review_event_no,
  CASE r.decision WHEN 'start' THEN 'in_review' WHEN 'acknowledge' THEN 'acknowledged_evidence_only'
   WHEN 'reject' THEN 'rejected' WHEN 'archive' THEN 'archived' ELSE 'pending' END AS review_status,
  r.review_event_id,r.association_id AS reviewed_association_id,rc.actor AS last_reviewer,rc.recorded_at AS reviewed_at,
  coalesce(r.decision='acknowledge' AND (r.association_id IS DISTINCT FROM l.association_id OR v.revision_id IS NULL OR v.archived),false) AS acknowledgement_stale,
  public.engineering_import_batch_conflict(b.workspace_id,b.project_id,b.batch_id) AS conflicting_evidence,
  false AS eligible_for_operational_import
 FROM public.engineering_import_batches b
 JOIN public.engineering_import_documents d USING(workspace_id,project_id,document_id)
 JOIN public.engineering_import_commands c ON (c.workspace_id,c.project_id,c.command_id)=(b.workspace_id,b.project_id,b.batch_id)
 LEFT JOIN LATERAL (SELECT q.* FROM public.engineering_import_revision_links q
  WHERE q.workspace_id=b.workspace_id AND q.project_id=b.project_id AND q.document_id=b.document_id ORDER BY q.association_no DESC LIMIT 1) l ON true
 LEFT JOIN public.engineering_drawing_register v ON (v.workspace_id,v.project_id,v.revision_id)=(l.workspace_id,l.project_id,l.drawing_event_id)
 LEFT JOIN LATERAL (SELECT q.* FROM public.engineering_import_review_events q
  WHERE q.workspace_id=b.workspace_id AND q.project_id=b.project_id AND q.batch_id=b.batch_id ORDER BY q.event_no DESC LIMIT 1) r ON true
 LEFT JOIN public.engineering_import_commands rc ON (rc.workspace_id,rc.project_id,rc.command_id)=(r.workspace_id,r.project_id,r.review_event_id);

REVOKE ALL ON TABLE public.engineering_import_commands,public.engineering_import_documents,public.engineering_import_batches,
 public.engineering_import_observations,public.engineering_import_batch_observations,public.engineering_import_revision_links,
 public.engineering_import_review_events,public.engineering_import_review_register FROM PUBLIC;
DO $$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure AS identity FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND starts_with(p.proname::text,'engineering_import_') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f.identity);
 END LOOP;
END;
$$;
