-- OPSM CORE | VC.4F.5b canonical vendor catalog persistence and indexing
-- Reviewed 4F5a isolated architecture: PostgreSQL 16 UTF8, native B-tree/GIN.
-- Runner owns the transaction. No seed rows, extensions, grants or RLS.
-- 082/083/084 and all internal business tables remain unchanged.
--
-- A rebuildable, bounded search projection of ACCEPTED canonical observations.
-- Product identity is the exact product/variant tuple under workspace/connection.
-- Reuse the 084 product stream digest for kind=product, discriminator=NULL;
-- always verify the exact tuple. SKU, manufacturer part and names are evidence,
-- not identity. Only the undiscriminated product stream supplies product fields.
-- Nonproduct streams are indexed independently (kind/discriminator remain on
-- the immutable stream). Reject child projection before product metadata exists;
-- the accepted observation remains available for retry. No placeholder product.
-- Search is descriptive, not approval, price, inventory or procurement authority.
-- Current means latest accepted ordinal in a stream, not vendor clock time.
-- A head may lag until the trusted service calls refresh; expose staleness.
-- Service must enforce current workspace/connection authorization, retention,
-- vendor licensing, pricing entitlement and canonical validators before writing
-- or reading. SQL does not grant or implement tenant read authorization.
-- Search vector excludes payloads, price, availability, private account data,
-- descriptions, arbitrary category paths, credentials and document bytes.
-- Product fields derived from 084; no caller-supplied searchable values trusted.
-- A service may record + refresh one accepted observation in one READ COMMITTED
-- transaction, or retry a previously accepted attempt while connection active.
-- Order: current connection SHARE, observation stream UPDATE, then projection.
-- Do not run multi-stream refresh in arbitrary order or expose direct DML.
-- No automatic cascade into materials, estimates, inventory or purchasing.
-- No automatic refresh trigger on 084; explicit trusted call is required.
-- Projection deletion/rebuild policy beyond monotonic upserts is future work.

CREATE TABLE public.vendor_catalog_products (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    product_key bytea NOT NULL,
    external_product_id text COLLATE "C" NOT NULL,
    external_variant_id text COLLATE "C",
    product_ordinal bigint NOT NULL,
    product_name text NOT NULL,
    vendor_sku text COLLATE "C",
    manufacturer_name text,
    manufacturer_part_number text COLLATE "C",
    brand_name text,
    product_kind text COLLATE "C" NOT NULL,
    lifecycle_status text COLLATE "C" NOT NULL,
    search_vector tsvector GENERATED ALWAYS AS (
        to_tsvector('pg_catalog.simple'::regconfig,
            coalesce(product_name,'') || ' ' || coalesce(manufacturer_name,'') || ' ' ||
            coalesce(brand_name,'') || ' ' || product_kind)
    ) STORED,
    CONSTRAINT vendor_catalog_products_pkey PRIMARY KEY (workspace_id,connection_id,product_key),
    CONSTRAINT vendor_catalog_product_observation_fk FOREIGN KEY (workspace_id,connection_id,product_key,product_ordinal)
        REFERENCES public.vendor_observations(workspace_id,connection_id,stream_key,ordinal) ON DELETE RESTRICT,
    CONSTRAINT vendor_catalog_product_key_ck CHECK (
        product_key=public.vendor_observation_stream_digest(external_product_id,external_variant_id,'product',NULL)
    ),
    CONSTRAINT vendor_catalog_product_identity_ck CHECK (
        char_length(external_product_id) BETWEEN 1 AND 512 AND external_product_id=btrim(external_product_id) AND external_product_id !~ '[[:cntrl:]]'
        AND (external_variant_id IS NULL OR (char_length(external_variant_id) BETWEEN 1 AND 512 AND external_variant_id=btrim(external_variant_id) AND external_variant_id !~ '[[:cntrl:]]'))
    ),
    CONSTRAINT vendor_catalog_product_ordinal_ck CHECK (product_ordinal BETWEEN 1 AND 9007199254740991),
    CONSTRAINT vendor_catalog_product_name_ck CHECK (char_length(product_name) BETWEEN 1 AND 512 AND btrim(product_name)<>'' AND octet_length(product_name)<=2048),
    CONSTRAINT vendor_catalog_product_sku_ck CHECK (vendor_sku IS NULL OR (char_length(vendor_sku) BETWEEN 1 AND 512 AND octet_length(vendor_sku)<=2048 AND vendor_sku=btrim(vendor_sku) AND vendor_sku !~ '[[:cntrl:]]')),
    CONSTRAINT vendor_catalog_product_manufacturer_ck CHECK (manufacturer_name IS NULL OR (char_length(manufacturer_name) BETWEEN 1 AND 512 AND btrim(manufacturer_name)<>'' AND octet_length(manufacturer_name)<=2048)),
    CONSTRAINT vendor_catalog_product_part_ck CHECK (manufacturer_part_number IS NULL OR (char_length(manufacturer_part_number) BETWEEN 1 AND 512 AND octet_length(manufacturer_part_number)<=2048 AND manufacturer_part_number=btrim(manufacturer_part_number) AND manufacturer_part_number !~ '[[:cntrl:]]')),
    CONSTRAINT vendor_catalog_product_brand_ck CHECK (brand_name IS NULL OR (char_length(brand_name) BETWEEN 1 AND 512 AND btrim(brand_name)<>'' AND octet_length(brand_name)<=2048)),
    CONSTRAINT vendor_catalog_product_kind_ck CHECK (product_kind IN ('raw-material','sheet-material','hardware','fastener','component','assembly','consumable','tool','equipment','finished-product','service','other','unknown')),
    CONSTRAINT vendor_catalog_product_lifecycle_ck CHECK (lifecycle_status IN ('active','discontinued','obsolete','removed','unknown'))
);

CREATE INDEX vendor_catalog_product_lifecycle_idx ON public.vendor_catalog_products(workspace_id,connection_id,lifecycle_status,product_key);
CREATE INDEX vendor_catalog_product_sku_idx ON public.vendor_catalog_products(workspace_id,connection_id,vendor_sku) WHERE vendor_sku IS NOT NULL;
CREATE INDEX vendor_catalog_product_part_idx ON public.vendor_catalog_products(workspace_id,connection_id,manufacturer_part_number) WHERE manufacturer_part_number IS NOT NULL;
CREATE INDEX vendor_catalog_product_search_idx ON public.vendor_catalog_products USING gin(search_vector);

CREATE TABLE public.vendor_catalog_stream_heads (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    product_key bytea NOT NULL,
    stream_key bytea NOT NULL,
    observation_ordinal bigint NOT NULL,
    observation_kind text COLLATE "C" NOT NULL,
    CONSTRAINT vendor_catalog_stream_heads_pkey PRIMARY KEY (workspace_id,connection_id,stream_key),
    CONSTRAINT vendor_catalog_head_product_fk FOREIGN KEY (workspace_id,connection_id,product_key)
        REFERENCES public.vendor_catalog_products(workspace_id,connection_id,product_key) ON DELETE RESTRICT,
    CONSTRAINT vendor_catalog_head_observation_fk FOREIGN KEY (workspace_id,connection_id,stream_key,observation_ordinal)
        REFERENCES public.vendor_observations(workspace_id,connection_id,stream_key,ordinal) ON DELETE RESTRICT,
    CONSTRAINT vendor_catalog_head_kind_ck CHECK (observation_kind IN ('pricing','availability','specifications','documentation')),
    CONSTRAINT vendor_catalog_head_ordinal_ck CHECK (observation_ordinal BETWEEN 1 AND 9007199254740991)
);

CREATE INDEX vendor_catalog_head_product_kind_idx ON public.vendor_catalog_stream_heads(workspace_id,connection_id,product_key,observation_kind,stream_key);

-- A current parent must be active. Historical accepted observations may be
-- projected after an authorized connection revision change; historical credential
-- metadata is not proof of present entitlement. The service owns authorization.
CREATE FUNCTION public.vendor_catalog_assert_observation(p_workspace uuid,p_connection uuid,p_stream bytea,p_ordinal bigint)
RETURNS public.vendor_observations LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    c public.vendor_connections%ROWTYPE;
    s public.vendor_observation_streams%ROWTYPE;
    o public.vendor_observations%ROWTYPE;
    d public.vendor_observation_replay_events%ROWTYPE;
BEGIN
    IF current_setting('transaction_isolation')<>'read committed' THEN
        RAISE EXCEPTION USING ERRCODE='25000',MESSAGE='Catalog refresh requires READ COMMITTED isolation';
    END IF;
    SELECT * INTO c FROM public.vendor_connections WHERE workspace_id=p_workspace AND connection_id=p_connection FOR SHARE;
    IF NOT FOUND OR c.state<>'active' THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Catalog refresh requires active connection';
    END IF;
    SELECT * INTO s FROM public.vendor_observation_streams WHERE workspace_id=p_workspace AND connection_id=p_connection AND stream_key=p_stream FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='Catalog stream missing';
    END IF;
    SELECT * INTO o FROM public.vendor_observations WHERE workspace_id=p_workspace AND connection_id=p_connection AND stream_key=p_stream ORDER BY ordinal DESC LIMIT 1;
    IF NOT FOUND OR o.ordinal IS DISTINCT FROM p_ordinal THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Catalog refresh requires latest accepted stream ordinal';
    END IF;
    SELECT * INTO d FROM public.vendor_observation_replay_events WHERE workspace_id=p_workspace AND connection_id=p_connection AND attempt_id=o.attempt_id;
    IF NOT FOUND OR d.classification NOT IN ('new-observation','unchanged-content','changed-content')
        OR ROW(d.stream_key,d.retrieval_key,d.matched_ordinal,d.candidate_digest,d.classification)
        IS DISTINCT FROM ROW(o.stream_key,o.retrieval_key,o.ordinal,o.content_digest,o.classification) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Catalog observation requires exact accepted decision';
    END IF;
    RETURN o;
END;
$fn$;

CREATE FUNCTION public.vendor_catalog_product_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    s public.vendor_observation_streams%ROWTYPE;
    o public.vendor_observations%ROWTYPE;
    data jsonb;
    field jsonb;
BEGIN
    IF TG_OP='UPDATE' THEN
        IF ROW(NEW.workspace_id,NEW.connection_id,NEW.product_key,NEW.external_product_id,NEW.external_variant_id)
            IS DISTINCT FROM ROW(OLD.workspace_id,OLD.connection_id,OLD.product_key,OLD.external_product_id,OLD.external_variant_id)
            OR NEW.product_ordinal<=OLD.product_ordinal THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Product projection identity immutable; ordinal must advance';
        END IF;
    END IF;
    o:=public.vendor_catalog_assert_observation(NEW.workspace_id,NEW.connection_id,NEW.product_key,NEW.product_ordinal);
    SELECT * INTO s FROM public.vendor_observation_streams WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND stream_key=NEW.product_key;
    IF NOT FOUND OR s.observation_kind<>'product' OR s.observation_discriminator IS NOT NULL
        OR ROW(s.external_product_id,s.external_variant_id) IS DISTINCT FROM ROW(NEW.external_product_id,NEW.external_variant_id) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Product projection requires exact undiscriminated product stream';
    END IF;
    data:=o.canonical_content::jsonb;
    -- Defense in depth only; full canonical validation is the service's job.
    IF data->>'schemaVersion' IS DISTINCT FROM '1.0.0'
        OR jsonb_typeof(data#>'{description,name}') IS DISTINCT FROM 'string'
        OR jsonb_typeof(data#>'{classification,kind}') IS DISTINCT FROM 'string'
        OR jsonb_typeof(data->'lifecycleStatus') IS DISTINCT FROM 'string'
        OR (data ? 'manufacturer' AND (jsonb_typeof(data->'manufacturer') IS DISTINCT FROM 'object' OR jsonb_typeof(data#>'{manufacturer,name}') IS DISTINCT FROM 'string'))
        OR (data ? 'brand' AND (jsonb_typeof(data->'brand') IS DISTINCT FROM 'object' OR jsonb_typeof(data#>'{brand,name}') IS DISTINCT FROM 'string')) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Accepted payload lacks supported canonical product fields';
    END IF;
    FOREACH field IN ARRAY ARRAY[data#>'{identity,vendorSku}',data#>'{manufacturer,partNumber}'] LOOP
        IF field IS NOT NULL AND jsonb_typeof(field) IS DISTINCT FROM 'string' THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid optional product search identifier';
        END IF;
    END LOOP;
    NEW.product_name:=data#>>'{description,name}';
    NEW.vendor_sku:=data#>>'{identity,vendorSku}';
    NEW.manufacturer_name:=data#>>'{manufacturer,name}';
    NEW.manufacturer_part_number:=data#>>'{manufacturer,partNumber}';
    NEW.brand_name:=data#>>'{brand,name}';
    NEW.product_kind:=data#>>'{classification,kind}';
    NEW.lifecycle_status:=data->>'lifecycleStatus';
    RETURN NEW;
END;
$fn$;

CREATE FUNCTION public.vendor_catalog_head_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    s public.vendor_observation_streams%ROWTYPE;
    p public.vendor_catalog_products%ROWTYPE;
BEGIN
    IF TG_OP='UPDATE' THEN
        IF ROW(NEW.workspace_id,NEW.connection_id,NEW.product_key,NEW.stream_key,NEW.observation_kind)
            IS DISTINCT FROM ROW(OLD.workspace_id,OLD.connection_id,OLD.product_key,OLD.stream_key,OLD.observation_kind)
            OR NEW.observation_ordinal<=OLD.observation_ordinal THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Stream head identity immutable; ordinal must advance';
        END IF;
    END IF;
    PERFORM public.vendor_catalog_assert_observation(NEW.workspace_id,NEW.connection_id,NEW.stream_key,NEW.observation_ordinal);
    SELECT * INTO s FROM public.vendor_observation_streams WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND stream_key=NEW.stream_key;
    IF NOT FOUND OR s.observation_kind NOT IN ('pricing','availability','specifications','documentation')
        OR NEW.observation_kind IS DISTINCT FROM s.observation_kind
        OR NEW.product_key IS DISTINCT FROM public.vendor_observation_stream_digest(s.external_product_id,s.external_variant_id,'product',NULL) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid catalog child stream binding';
    END IF;
    SELECT * INTO p FROM public.vendor_catalog_products WHERE workspace_id=NEW.workspace_id AND connection_id=NEW.connection_id AND product_key=NEW.product_key FOR SHARE;
    IF NOT FOUND OR ROW(p.external_product_id,p.external_variant_id) IS DISTINCT FROM ROW(s.external_product_id,s.external_variant_id) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Catalog child requires existing exact product projection';
    END IF;
    RETURN NEW;
END;
$fn$;

-- Trusted explicit refresh. Stable accepted attempt ID only; exact replay or
-- identity-conflict attempt IDs cannot create or advance a projection.
-- Idempotent when the same latest accepted ordinal is already projected.
CREATE FUNCTION public.vendor_catalog_refresh(p_workspace uuid,p_connection uuid,p_attempt uuid)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
DECLARE
    d public.vendor_observation_replay_events%ROWTYPE;
    s public.vendor_observation_streams%ROWTYPE;
    o public.vendor_observations%ROWTYPE;
    p public.vendor_catalog_products%ROWTYPE;
    h public.vendor_catalog_stream_heads%ROWTYPE;
    k bytea;
BEGIN
    SELECT * INTO d FROM public.vendor_observation_replay_events WHERE workspace_id=p_workspace AND connection_id=p_connection AND attempt_id=p_attempt;
    IF NOT FOUND OR d.classification NOT IN ('new-observation','unchanged-content','changed-content') THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Refresh requires accepted observation attempt';
    END IF;
    o:=public.vendor_catalog_assert_observation(p_workspace,p_connection,d.stream_key,d.matched_ordinal);
    IF o.attempt_id IS DISTINCT FROM p_attempt THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Refresh attempt does not match accepted observation';
    END IF;
    SELECT * INTO s FROM public.vendor_observation_streams WHERE workspace_id=p_workspace AND connection_id=p_connection AND stream_key=d.stream_key;
    k:=public.vendor_observation_stream_digest(s.external_product_id,s.external_variant_id,'product',NULL);
    IF s.observation_kind='product' THEN
        IF s.observation_discriminator IS NOT NULL OR k IS DISTINCT FROM s.stream_key THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Product projection policy requires undiscriminated stream';
        END IF;
        SELECT * INTO p FROM public.vendor_catalog_products WHERE workspace_id=p_workspace AND connection_id=p_connection AND product_key=k FOR UPDATE;
        IF FOUND THEN
            IF ROW(p.external_product_id,p.external_variant_id) IS DISTINCT FROM ROW(s.external_product_id,s.external_variant_id) THEN
                RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Catalog product digest collision';
            END IF;
            IF p.product_ordinal=o.ordinal THEN RETURN 'unchanged'; END IF;
            UPDATE public.vendor_catalog_products SET product_ordinal=o.ordinal WHERE workspace_id=p_workspace AND connection_id=p_connection AND product_key=k;
        ELSE
            INSERT INTO public.vendor_catalog_products(workspace_id,connection_id,product_key,external_product_id,external_variant_id,product_ordinal)
                VALUES(p_workspace,p_connection,k,s.external_product_id,s.external_variant_id,o.ordinal);
        END IF;
        RETURN 'projected-product';
    END IF;
    SELECT * INTO p FROM public.vendor_catalog_products WHERE workspace_id=p_workspace AND connection_id=p_connection AND product_key=k FOR SHARE;
    IF NOT FOUND OR ROW(p.external_product_id,p.external_variant_id) IS DISTINCT FROM ROW(s.external_product_id,s.external_variant_id) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Catalog child requires existing exact product projection';
    END IF;
    SELECT * INTO h FROM public.vendor_catalog_stream_heads WHERE workspace_id=p_workspace AND connection_id=p_connection AND stream_key=s.stream_key FOR UPDATE;
    IF FOUND THEN
        IF h.product_key IS DISTINCT FROM k OR h.observation_kind IS DISTINCT FROM s.observation_kind THEN
            RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Catalog head binding mismatch';
        END IF;
        IF h.observation_ordinal=o.ordinal THEN RETURN 'unchanged'; END IF;
        UPDATE public.vendor_catalog_stream_heads SET observation_ordinal=o.ordinal WHERE workspace_id=p_workspace AND connection_id=p_connection AND stream_key=s.stream_key;
    ELSE
        INSERT INTO public.vendor_catalog_stream_heads(workspace_id,connection_id,product_key,stream_key,observation_ordinal,observation_kind)
            VALUES(p_workspace,p_connection,k,s.stream_key,o.ordinal,s.observation_kind);
    END IF;
    RETURN 'projected-head';
END;
$fn$;

CREATE FUNCTION public.vendor_catalog_reject_removal()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
AS $fn$
BEGIN
    RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Catalog removal requires separate reviewed lifecycle policy';
END;
$fn$;

CREATE TRIGGER vendor_catalog_product_guard_write BEFORE INSERT OR UPDATE ON public.vendor_catalog_products
    FOR EACH ROW EXECUTE FUNCTION public.vendor_catalog_product_guard();
CREATE TRIGGER vendor_catalog_product_no_delete BEFORE DELETE ON public.vendor_catalog_products
    FOR EACH ROW EXECUTE FUNCTION public.vendor_catalog_reject_removal();
CREATE TRIGGER vendor_catalog_product_no_truncate BEFORE TRUNCATE ON public.vendor_catalog_products
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_catalog_reject_removal();
CREATE TRIGGER vendor_catalog_head_guard_write BEFORE INSERT OR UPDATE ON public.vendor_catalog_stream_heads
    FOR EACH ROW EXECUTE FUNCTION public.vendor_catalog_head_guard();
CREATE TRIGGER vendor_catalog_head_no_delete BEFORE DELETE ON public.vendor_catalog_stream_heads
    FOR EACH ROW EXECUTE FUNCTION public.vendor_catalog_reject_removal();
CREATE TRIGGER vendor_catalog_head_no_truncate BEFORE TRUNCATE ON public.vendor_catalog_stream_heads
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_catalog_reject_removal();
