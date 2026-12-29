-- OPSM CORE | VC.4F.4b observation and replay persistence
-- Based on reviewed 4F4a audit. PostgreSQL 16 UTF8; no extension required.
-- Runner owns transaction. No seed rows, grants, RLS, external calls, or changes
-- to 082/083 or existing application/business tables.
--
-- Metadata only for retrieval/credential bindings. Payload is the validated
-- canonical serialization (NOT raw response bytes); provenance is sanitized
-- canonical metadata. Trusted server must prevalidate all input with pinned
-- validators, enforce authorization/entitlement/retention, reconstruct replay
-- keys using the canonical contract, and use the recording function. This SQL
-- does not implement JS canonical serialization, source authenticity, secret
-- resolution, license enforcement, or tenant read isolation. No stored raw
-- evidence, external document bytes, secret values or provider paths.
-- Storage subset: UTC millisecond instants, UUID parent scope, PostgreSQL
-- JSONB-representable Unicode and numbers; reject unsupported precision,
-- embedded NUL or invalid Unicode and noncanonical inputs before conversion.
-- Separate application-independent SHA256 lookup format; not a replacement
-- for the canonical JS namespace/product/observation/stream key. Store exact
-- decomposed identity and compare on collision. Scope uses UUID parent keys.
-- Ordinal means acceptance order under stream lock, NOT vendor clock order.
-- Source timing remains provenance. A new retrieval with unchanged content
-- is still accepted. Retry uses stable retrieval ID and fresh attempt UUID;
-- duplicate attempt ID is a uniqueness conflict (not an automatic retry).
-- A replay conflict is recorded only if caller commits the decision ledger.
-- Raw digest equality is not authentication. Exact same digest but different
-- serialized bytes is an integrity collision and aborts rather than suppresses.
-- Initial provenance retention policy: not-retained / unverified / not-checked.
-- Fingerprint-only raw evidence, retained evidence and attestation are deferred.
-- Current active connection/credential metadata required on admission and
-- recording; no claim about real secret existence or live request execution.
-- All four tables append-only. DB owners/DDL roles remain trusted. No runtime
-- grants or API exposure; controlled repository/service authorization later.

CREATE FUNCTION public.vendor_observation_stream_digest(p_product text,p_variant text,p_kind text,p_discriminator text)
RETURNS bytea LANGUAGE sql STABLE SET search_path = pg_catalog
AS $fn$
    SELECT sha256(convert_to(jsonb_build_array('opsm-observation-stream-v1',p_product,p_variant,p_kind,p_discriminator)::text,'UTF8'));
$fn$;

CREATE FUNCTION public.vendor_observation_content_digest(p_content text)
RETURNS bytea LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $fn$
    SELECT sha256(convert_to('["opossum-vendor-evidence","1.0.0","canonical-content","1.0.0"]','UTF8')
        || decode('00','hex') || convert_to(p_content,'UTF8'));
$fn$;

CREATE TABLE public.vendor_retrieval_events (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    connector_id text COLLATE "C" NOT NULL,
    environment text COLLATE "C" NOT NULL,
    catalog_namespace text COLLATE "C" NOT NULL,
    retrieval_key bytea NOT NULL,
    retrieval_event_id text COLLATE "C" NOT NULL,
    request_id text COLLATE "C" NOT NULL,
    operation text COLLATE "C" NOT NULL,
    connection_revision bigint NOT NULL,
    credential_reference_id text COLLATE "C",
    credential_reference_revision bigint,
    actor_user_id uuid NOT NULL,
    retrieved_at timestamptz NOT NULL,
    normalized_at timestamptz NOT NULL,
    CONSTRAINT vendor_retrieval_events_pkey PRIMARY KEY (workspace_id,connection_id,retrieval_key),
    CONSTRAINT vendor_retrieval_scope_fk FOREIGN KEY (workspace_id,connection_id,connector_id,environment,catalog_namespace)
        REFERENCES public.vendor_connections(workspace_id,connection_id,connector_id,environment,catalog_namespace) ON DELETE RESTRICT,
    CONSTRAINT vendor_retrieval_revision_fk FOREIGN KEY (workspace_id,connection_id,connection_revision)
        REFERENCES public.vendor_connection_events(workspace_id,connection_id,revision) ON DELETE RESTRICT,
    CONSTRAINT vendor_retrieval_credential_fk FOREIGN KEY (workspace_id,connection_id,credential_reference_id,credential_reference_revision)
        REFERENCES public.vendor_credential_reference_events(workspace_id,connection_id,reference_id,reference_revision) ON DELETE RESTRICT,
    CONSTRAINT vendor_retrieval_actor_fk FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT vendor_retrieval_key_ck CHECK (retrieval_key=sha256(convert_to(retrieval_event_id,'UTF8'))),
    CONSTRAINT vendor_retrieval_tokens_ck CHECK (
        char_length(retrieval_event_id) BETWEEN 1 AND 512
        AND retrieval_event_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
        AND char_length(request_id) BETWEEN 1 AND 512
        AND request_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
    ),
    CONSTRAINT vendor_retrieval_operation_ck CHECK (operation IN ('product-search','product-detail','pricing','availability')),
    CONSTRAINT vendor_retrieval_revision_ck CHECK (
        connection_revision BETWEEN 1 AND 9007199254740991
        AND ((credential_reference_id IS NULL AND credential_reference_revision IS NULL)
          OR (credential_reference_id IS NOT NULL AND credential_reference_revision IS NOT NULL
             AND credential_reference_revision BETWEEN 1 AND 9007199254740991))
    ),
    CONSTRAINT vendor_retrieval_clock_ck CHECK (
        isfinite(retrieved_at) AND isfinite(normalized_at)
        AND extract(year FROM retrieved_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND extract(year FROM normalized_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND retrieved_at=date_trunc('milliseconds',retrieved_at)
        AND normalized_at=date_trunc('milliseconds',normalized_at)
        AND normalized_at>=retrieved_at
    )
);

CREATE TABLE public.vendor_observation_streams (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    stream_key bytea NOT NULL,
    external_product_id text COLLATE "C" NOT NULL,
    external_variant_id text COLLATE "C",
    observation_kind text COLLATE "C" NOT NULL,
    observation_discriminator text COLLATE "C",
    CONSTRAINT vendor_observation_streams_pkey PRIMARY KEY (workspace_id,connection_id,stream_key),
    CONSTRAINT vendor_observation_stream_parent_fk FOREIGN KEY (workspace_id,connection_id)
        REFERENCES public.vendor_connections(workspace_id,connection_id) ON DELETE RESTRICT,
    CONSTRAINT vendor_observation_stream_identity_ck CHECK (
        char_length(external_product_id) BETWEEN 1 AND 512
        AND external_product_id=btrim(external_product_id) AND external_product_id !~ '[[:cntrl:]]'
        AND (external_variant_id IS NULL OR (char_length(external_variant_id) BETWEEN 1 AND 512 AND external_variant_id=btrim(external_variant_id) AND external_variant_id !~ '[[:cntrl:]]'))
        AND (observation_discriminator IS NULL OR (char_length(observation_discriminator) BETWEEN 1 AND 512 AND observation_discriminator=btrim(observation_discriminator) AND observation_discriminator !~ '[[:cntrl:]]'))
    ),
    CONSTRAINT vendor_observation_stream_kind_ck CHECK (observation_kind IN ('product','pricing','availability','specifications','documentation')),
    CONSTRAINT vendor_observation_stream_key_ck CHECK (
        stream_key=public.vendor_observation_stream_digest(external_product_id,external_variant_id,observation_kind,observation_discriminator)
    )
);

CREATE TABLE public.vendor_observations (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    stream_key bytea NOT NULL,
    ordinal bigint NOT NULL,
    retrieval_key bytea NOT NULL,
    attempt_id uuid NOT NULL,
    classification text COLLATE "C" NOT NULL,
    content_digest bytea NOT NULL,
    canonical_content text COLLATE "C" NOT NULL,
    provenance jsonb NOT NULL,
    accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT vendor_observations_pkey PRIMARY KEY (workspace_id,connection_id,stream_key,ordinal),
    CONSTRAINT vendor_observation_exact_key UNIQUE (workspace_id,connection_id,stream_key,retrieval_key),
    CONSTRAINT vendor_observation_attempt_key UNIQUE (workspace_id,connection_id,attempt_id),
    CONSTRAINT vendor_observation_stream_fk FOREIGN KEY (workspace_id,connection_id,stream_key)
        REFERENCES public.vendor_observation_streams(workspace_id,connection_id,stream_key) ON DELETE RESTRICT,
    CONSTRAINT vendor_observation_retrieval_fk FOREIGN KEY (workspace_id,connection_id,retrieval_key)
        REFERENCES public.vendor_retrieval_events(workspace_id,connection_id,retrieval_key) ON DELETE RESTRICT,
    CONSTRAINT vendor_observation_ordinal_ck CHECK (ordinal BETWEEN 1 AND 9007199254740991),
    CONSTRAINT vendor_observation_class_ck CHECK (classification IN ('new-observation','unchanged-content','changed-content')),
    CONSTRAINT vendor_observation_content_ck CHECK (
        octet_length(canonical_content) BETWEEN 2 AND 8388608
        AND octet_length(content_digest)=32 AND content_digest=public.vendor_observation_content_digest(canonical_content)
        AND jsonb_typeof(canonical_content::jsonb)='object'
    ),
    CONSTRAINT vendor_observation_provenance_ck CHECK (jsonb_typeof(provenance)='object' AND octet_length(provenance::text)<=8388608),
    CONSTRAINT vendor_observation_clock_ck CHECK (isfinite(accepted_at))
);

CREATE INDEX vendor_observation_retrieval_idx ON public.vendor_observations(workspace_id,connection_id,retrieval_key);

CREATE TABLE public.vendor_observation_replay_events (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    attempt_id uuid NOT NULL,
    stream_key bytea NOT NULL,
    retrieval_key bytea NOT NULL,
    matched_ordinal bigint NOT NULL,
    candidate_digest bytea NOT NULL,
    classification text COLLATE "C" NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT vendor_observation_replay_events_pkey PRIMARY KEY (workspace_id,connection_id,attempt_id),
    CONSTRAINT vendor_observation_replay_retrieval_fk FOREIGN KEY (workspace_id,connection_id,retrieval_key)
        REFERENCES public.vendor_retrieval_events(workspace_id,connection_id,retrieval_key) ON DELETE RESTRICT,
    CONSTRAINT vendor_observation_replay_match_fk FOREIGN KEY (workspace_id,connection_id,stream_key,matched_ordinal)
        REFERENCES public.vendor_observations(workspace_id,connection_id,stream_key,ordinal) ON DELETE RESTRICT,
    CONSTRAINT vendor_observation_replay_class_ck CHECK (classification IN ('new-observation','unchanged-content','changed-content','exact-replay','identity-conflict')),
    CONSTRAINT vendor_observation_replay_digest_ck CHECK (octet_length(candidate_digest)=32),
    CONSTRAINT vendor_observation_replay_clock_ck CHECK (isfinite(decided_at))
);
-- Every accepted observation must have a matching classification event by COMMIT.
-- Insert observation first, then event. No delete cascade. The trigger verifies
-- the reverse binding. Deferral is explicit; repository must not SET ALL IMMEDIATE
-- before recording unless it explicitly defers this FK in its transaction.
ALTER TABLE public.vendor_observations ADD CONSTRAINT vendor_observation_decision_fk
    FOREIGN KEY (workspace_id,connection_id,attempt_id)
    REFERENCES public.vendor_observation_replay_events(workspace_id,connection_id,attempt_id)
    DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX vendor_observation_replay_match_idx ON public.vendor_observation_replay_events(workspace_id,connection_id,stream_key,matched_ordinal);
CREATE INDEX vendor_observation_replay_retrieval_idx ON public.vendor_observation_replay_events(workspace_id,connection_id,retrieval_key);

CREATE FUNCTION public.vendor_retrieval_assert_binding(r public.vendor_retrieval_events)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    c public.vendor_connections%ROWTYPE;
    v public.vendor_credential_references%ROWTYPE;
BEGIN
    SELECT * INTO c FROM public.vendor_connections WHERE workspace_id=r.workspace_id AND connection_id=r.connection_id FOR SHARE;
    IF NOT FOUND OR c.state<>'active' OR c.revision IS DISTINCT FROM r.connection_revision
        OR ROW(c.connector_id,c.environment,c.catalog_namespace) IS DISTINCT FROM ROW(r.connector_id,r.environment,r.catalog_namespace)
        OR NOT (r.operation=ANY(c.enabled_capabilities)) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Retrieval requires matching current active connection and capability';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.vendor_connection_events e WHERE e.workspace_id=r.workspace_id AND e.connection_id=r.connection_id AND e.revision=r.connection_revision AND e.resulting_state='active') THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Retrieval requires active connection history';
    END IF;
    IF c.authentication_method='none' THEN
        IF r.credential_reference_id IS NOT NULL OR r.credential_reference_revision IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Unauthenticated retrieval cannot bind credential metadata';
        END IF;
    ELSE
        SELECT * INTO v FROM public.vendor_credential_references WHERE workspace_id=r.workspace_id AND connection_id=r.connection_id AND reference_id=r.credential_reference_id FOR SHARE;
        IF NOT FOUND OR v.state<>'active' OR v.reference_revision IS DISTINCT FROM r.credential_reference_revision
            OR v.bound_connection_revision IS DISTINCT FROM r.connection_revision
            OR v.reference_id IS DISTINCT FROM c.credential_reference_id
            OR v.authentication_method IS DISTINCT FROM c.authentication_method
            OR v.endpoint_profile_id IS DISTINCT FROM c.endpoint_profile_id
            OR r.retrieved_at<v.valid_from OR (v.expires_at IS NOT NULL AND r.retrieved_at>=v.expires_at) THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Retrieval requires current matching credential reference metadata';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.vendor_credential_reference_events e WHERE e.workspace_id=r.workspace_id AND e.connection_id=r.connection_id AND e.reference_id=r.credential_reference_id AND e.reference_revision=r.credential_reference_revision AND e.bound_connection_revision=r.connection_revision AND e.resulting_state='active') THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Retrieval credential history mismatch';
        END IF;
    END IF;
    PERFORM 1 FROM public.workspace_members m WHERE m.workspace_id=r.workspace_id AND m.user_id=r.actor_user_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='Retrieval actor not a workspace member'; END IF;
END;
$fn$;

CREATE FUNCTION public.vendor_retrieval_guard_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
BEGIN
    PERFORM public.vendor_retrieval_assert_binding(NEW);
    RETURN NEW;
END;
$fn$;

-- Guard both function input and direct accepted inserts. Scope must be explicit
-- and derived from trusted server metadata. JSON parsing is not schema validation.
CREATE FUNCTION public.vendor_observation_validate_envelope(r public.vendor_retrieval_events,s public.vendor_observation_streams,p_content text,p_provenance jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    data jsonb;
    ident jsonb;
    expected_scope jsonb;
BEGIN
    IF p_content IS NULL OR octet_length(p_content)>8388608 OR p_provenance IS NULL OR octet_length(p_provenance::text)>8388608 THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Observation envelope missing or exceeds bound';
    END IF;
    data:=p_content::jsonb;
    ident:=CASE WHEN s.observation_kind='product' THEN data->'identity' ELSE data->'productIdentity' END;
    expected_scope:=jsonb_build_object('workspaceId',r.workspace_id::text,'connectionId',r.connection_id::text,'connectorId',r.connector_id,'environment',r.environment,'catalogNamespace',r.catalog_namespace);
    IF jsonb_typeof(data) IS DISTINCT FROM 'object' OR jsonb_typeof(ident) IS DISTINCT FROM 'object'
        OR ident->'scope' IS DISTINCT FROM expected_scope
        OR ident->'externalProductId' IS DISTINCT FROM to_jsonb(s.external_product_id)
        OR (s.external_variant_id IS NULL AND ident ? 'externalVariantId')
        OR (s.external_variant_id IS NOT NULL AND ident->'externalVariantId' IS DISTINCT FROM to_jsonb(s.external_variant_id))
        OR p_provenance->'scope' IS DISTINCT FROM expected_scope
        OR p_provenance->>'schemaVersion' IS DISTINCT FROM '1.0.0'
        OR p_provenance->>'observationKind' IS DISTINCT FROM s.observation_kind
        OR p_provenance#>>'{request,requestId}' IS DISTINCT FROM r.request_id
        OR p_provenance#>>'{source,operation,capability}' IS DISTINCT FROM r.operation
        OR (p_provenance#>>'{timing,retrievedAt}')::timestamptz IS DISTINCT FROM r.retrieved_at
        OR (p_provenance#>>'{timing,normalizedAt}')::timestamptz IS DISTINCT FROM r.normalized_at
        OR p_provenance#>>'{evidence,status}' IS DISTINCT FROM 'not-retained'
        OR p_provenance#>>'{verification,sourceStatus}' IS DISTINCT FROM 'unverified'
        OR p_provenance#>>'{verification,integrityStatus}' IS DISTINCT FROM 'not-checked'
        OR NOT ((r.operation='product-search' AND s.observation_kind='product')
             OR (r.operation='product-detail' AND s.observation_kind IN ('product','specifications','documentation'))
             OR (r.operation='pricing' AND s.observation_kind='pricing')
             OR (r.operation='availability' AND s.observation_kind='availability'))
        OR (s.observation_kind IN ('pricing','availability') AND s.observation_discriminator IS NULL) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Observation envelope does not match retrieval and stream';
    END IF;
END;
$fn$;

CREATE FUNCTION public.vendor_observation_guard_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    r public.vendor_retrieval_events%ROWTYPE;
    s public.vendor_observation_streams%ROWTYPE;
    prev public.vendor_observations%ROWTYPE;
    expected_class text;
BEGIN
    IF current_setting('transaction_isolation')<>'read committed' THEN
        RAISE EXCEPTION USING ERRCODE='25000',MESSAGE='Recording requires READ COMMITTED isolation';
    END IF;
    SELECT * INTO r FROM public.vendor_retrieval_events WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND retrieval_key=NEW.retrieval_key;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='Missing retrieval'; END IF;
    PERFORM public.vendor_retrieval_assert_binding(r);
    SELECT * INTO s FROM public.vendor_observation_streams WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND stream_key=NEW.stream_key FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='Missing observation stream'; END IF;
    PERFORM public.vendor_observation_validate_envelope(r,s,NEW.canonical_content,NEW.provenance);
    SELECT * INTO prev FROM public.vendor_observations WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND stream_key=NEW.stream_key ORDER BY ordinal DESC LIMIT 1;
    IF NOT FOUND THEN
        expected_class:='new-observation';
        IF NEW.ordinal IS DISTINCT FROM 1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='First ordinal must be one'; END IF;
    ELSE
        IF NEW.ordinal IS DISTINCT FROM prev.ordinal+1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Observation ordinal must advance by one'; END IF;
        IF NEW.content_digest=prev.content_digest AND NEW.canonical_content IS DISTINCT FROM prev.canonical_content THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Canonical digest collision';
        END IF;
        expected_class:=CASE WHEN NEW.content_digest=prev.content_digest THEN 'unchanged-content' ELSE 'changed-content' END;
    END IF;
    IF NEW.classification IS DISTINCT FROM expected_class THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid accepted replay classification'; END IF;
    RETURN NEW;
END;
$fn$;

CREATE FUNCTION public.vendor_observation_replay_guard_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    r public.vendor_retrieval_events%ROWTYPE;
    o public.vendor_observations%ROWTYPE;
BEGIN
    IF current_setting('transaction_isolation')<>'read committed' THEN
        RAISE EXCEPTION USING ERRCODE='25000',MESSAGE='Recording requires READ COMMITTED isolation';
    END IF;
    SELECT * INTO r FROM public.vendor_retrieval_events WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND retrieval_key=NEW.retrieval_key;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='Missing replay retrieval'; END IF;
    PERFORM public.vendor_retrieval_assert_binding(r);
    PERFORM 1 FROM public.vendor_observation_streams WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND stream_key=NEW.stream_key FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='Missing replay stream'; END IF;
    SELECT * INTO o FROM public.vendor_observations WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND stream_key=NEW.stream_key AND ordinal=NEW.matched_ordinal;
    IF NOT FOUND OR o.retrieval_key IS DISTINCT FROM NEW.retrieval_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Replay decision requires matching exact observation'; END IF;
    IF NEW.classification IN ('new-observation','unchanged-content','changed-content') THEN
        IF o.attempt_id IS DISTINCT FROM NEW.attempt_id OR o.classification IS DISTINCT FROM NEW.classification OR o.content_digest IS DISTINCT FROM NEW.candidate_digest THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Accepted decision does not match observation';
        END IF;
    ELSIF NEW.classification='exact-replay' THEN
        IF o.attempt_id=NEW.attempt_id OR o.content_digest IS DISTINCT FROM NEW.candidate_digest THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid exact replay decision'; END IF;
    ELSIF NEW.classification='identity-conflict' THEN
        IF o.attempt_id=NEW.attempt_id OR o.content_digest IS NOT DISTINCT FROM NEW.candidate_digest THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid identity conflict decision'; END IF;
    ELSE
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid replay classification';
    END IF;
    RETURN NEW;
END;
$fn$;

-- Trusted service entry point: lock current parent/credential/member, then
-- stream; exact lookup first, latest accepted ordinal second. READ COMMITTED
-- only: waiting writers must see committed predecessor. No caller-supplied
-- classification or ordinal. Caller creates or resolves immutable retrieval
-- by exact event token beforehand and uses one transaction per batch, sorted
-- stream lock order (or bounded deadlock retry). No SECURITY DEFINER.
CREATE FUNCTION public.vendor_observation_record(
    p_workspace uuid,p_connection uuid,p_retrieval_event_id text,
    p_product text,p_variant text,p_kind text,p_discriminator text,
    p_attempt uuid,p_content text,p_provenance jsonb
)
RETURNS TABLE(classification text,matched_ordinal bigint)
LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    r public.vendor_retrieval_events%ROWTYPE;
    s public.vendor_observation_streams%ROWTYPE;
    exact_row public.vendor_observations%ROWTYPE;
    prev public.vendor_observations%ROWTYPE;
    k bytea;
    digest bytea;
    result_class text;
    result_ordinal bigint;
BEGIN
    IF current_setting('transaction_isolation')<>'read committed' THEN
        RAISE EXCEPTION USING ERRCODE='25000',MESSAGE='Recording requires READ COMMITTED isolation';
    END IF;
    SELECT * INTO r FROM public.vendor_retrieval_events WHERE workspace_id=p_workspace AND connection_id=p_connection AND retrieval_key=sha256(convert_to(p_retrieval_event_id,'UTF8'));
    IF NOT FOUND OR r.retrieval_event_id IS DISTINCT FROM p_retrieval_event_id COLLATE "C" THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Retrieval missing or identity digest collision';
    END IF;
    PERFORM public.vendor_retrieval_assert_binding(r);
    k:=public.vendor_observation_stream_digest(p_product,p_variant,p_kind,p_discriminator);
    INSERT INTO public.vendor_observation_streams(workspace_id,connection_id,stream_key,external_product_id,external_variant_id,observation_kind,observation_discriminator)
        VALUES(p_workspace,p_connection,k,p_product,p_variant,p_kind,p_discriminator) ON CONFLICT (workspace_id,connection_id,stream_key) DO NOTHING;
    SELECT * INTO s FROM public.vendor_observation_streams WHERE workspace_id=p_workspace AND connection_id=p_connection AND stream_key=k FOR UPDATE;
    IF NOT FOUND OR ROW(s.external_product_id,s.external_variant_id,s.observation_kind,s.observation_discriminator)
        IS DISTINCT FROM ROW(p_product COLLATE "C",p_variant COLLATE "C",p_kind COLLATE "C",p_discriminator COLLATE "C") THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Observation stream identity digest collision';
    END IF;
    PERFORM public.vendor_observation_validate_envelope(r,s,p_content,p_provenance);
    digest:=public.vendor_observation_content_digest(p_content);
    SELECT * INTO exact_row FROM public.vendor_observations WHERE workspace_id=p_workspace AND connection_id=p_connection AND stream_key=k AND retrieval_key=r.retrieval_key;
    IF FOUND THEN
        IF exact_row.content_digest=digest AND exact_row.canonical_content IS DISTINCT FROM p_content COLLATE "C" THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Canonical digest collision';
        END IF;
        result_class:=CASE WHEN exact_row.content_digest=digest THEN 'exact-replay' ELSE 'identity-conflict' END;
        result_ordinal:=exact_row.ordinal;
    ELSE
        SELECT * INTO prev FROM public.vendor_observations WHERE workspace_id=p_workspace AND connection_id=p_connection AND stream_key=k ORDER BY ordinal DESC LIMIT 1;
        IF FOUND THEN
            result_ordinal:=prev.ordinal+1;
            result_class:=CASE WHEN prev.content_digest=digest THEN 'unchanged-content' ELSE 'changed-content' END;
        ELSE result_ordinal:=1; result_class:='new-observation'; END IF;
        INSERT INTO public.vendor_observations(workspace_id,connection_id,stream_key,ordinal,retrieval_key,attempt_id,classification,content_digest,canonical_content,provenance)
            VALUES(p_workspace,p_connection,k,result_ordinal,r.retrieval_key,p_attempt,result_class,digest,p_content,p_provenance);
    END IF;
    INSERT INTO public.vendor_observation_replay_events(workspace_id,connection_id,attempt_id,stream_key,retrieval_key,matched_ordinal,candidate_digest,classification)
        VALUES(p_workspace,p_connection,p_attempt,k,r.retrieval_key,result_ordinal,digest,result_class);
    RETURN QUERY SELECT result_class,result_ordinal;
END;
$fn$;

CREATE FUNCTION public.vendor_observation_reject_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
BEGIN
    RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Vendor retrieval and observation history is append-only';
END;
$fn$;

CREATE TRIGGER vendor_retrieval_guard_insert BEFORE INSERT ON public.vendor_retrieval_events
    FOR EACH ROW EXECUTE FUNCTION public.vendor_retrieval_guard_insert();
CREATE TRIGGER vendor_observation_guard_insert BEFORE INSERT ON public.vendor_observations
    FOR EACH ROW EXECUTE FUNCTION public.vendor_observation_guard_insert();
CREATE TRIGGER vendor_observation_replay_guard_insert BEFORE INSERT ON public.vendor_observation_replay_events
    FOR EACH ROW EXECUTE FUNCTION public.vendor_observation_replay_guard_insert();
CREATE TRIGGER vendor_retrieval_no_mutation BEFORE UPDATE OR DELETE ON public.vendor_retrieval_events
    FOR EACH ROW EXECUTE FUNCTION public.vendor_observation_reject_mutation();
CREATE TRIGGER vendor_retrieval_no_truncate BEFORE TRUNCATE ON public.vendor_retrieval_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_observation_reject_mutation();
CREATE TRIGGER vendor_observation_stream_no_mutation BEFORE UPDATE OR DELETE ON public.vendor_observation_streams
    FOR EACH ROW EXECUTE FUNCTION public.vendor_observation_reject_mutation();
CREATE TRIGGER vendor_observation_stream_no_truncate BEFORE TRUNCATE ON public.vendor_observation_streams
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_observation_reject_mutation();
CREATE TRIGGER vendor_observation_no_mutation BEFORE UPDATE OR DELETE ON public.vendor_observations
    FOR EACH ROW EXECUTE FUNCTION public.vendor_observation_reject_mutation();
CREATE TRIGGER vendor_observation_no_truncate BEFORE TRUNCATE ON public.vendor_observations
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_observation_reject_mutation();
CREATE TRIGGER vendor_observation_replay_no_mutation BEFORE UPDATE OR DELETE ON public.vendor_observation_replay_events
    FOR EACH ROW EXECUTE FUNCTION public.vendor_observation_reject_mutation();
CREATE TRIGGER vendor_observation_replay_no_truncate BEFORE TRUNCATE ON public.vendor_observation_replay_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_observation_reject_mutation();

-- Regression gates: exact domain fingerprint cross-runtime, scope/credential
-- revision binding, stale/revoked denial, long Unicode IDs / digest collisions,
-- distinct case/leading zeros/null variant/discriminators, all 5 classifications,
-- event FK deferral and rollback, concurrent first stream / exact replay /
-- distinct retrieval wins, parent lifecycle race, no public data side effects.
