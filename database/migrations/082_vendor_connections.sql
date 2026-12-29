-- OPSM CORE | VC.4F.2b Vendor connection persistence
-- 082_vendor_connections.sql | source-only implementation.
-- Rehearse and verify in an isolated PostgreSQL database before any deployment.
-- Based on VC.4F.1 + VC.4F.2a metadata, PostgreSQL 16.
-- Transaction ownership: scripts/run-migrations.mjs. No BEGIN/COMMIT/ROLLBACK wrappers.
-- No credentials, secrets, network endpoints, business data, or seed rows.
--
-- Persistence decisions:
--   Application assigns canonical UUID workspace and connection identities.
--   Scope is immutable; another connector/environment/namespace is a new ID.
--   Multiple legitimate connections to the same connector/namespace may exist.
--   Supplier association is optional and immutable for this first contract.
--   Only lifecycle transitions may mutate rows; config editing/rotation deferred.
--   Server supplies UTC millisecond timestamps; API bounds and canonicalization
--   must be verified before writes. SQL alone cannot enforce JS UTF-16 lengths.
--   The server MUST authenticate, authorize workspace/operation, validate against
--   the registered descriptor, and use expected-revision CAS before writing.
--   No RLS or runtime grants are introduced in this migration. Scoped foreign keys
--   do not prevent a privileged SQL client from querying other workspaces.
--   Actor membership is checked and locked at each mutation, not retained as an
--   FK to membership (so later removal of membership is not blocked).
--   Actor user IDs are retained with restrictive FK for lifecycle audit.
--   No claim about active membership, permissions, entitlement, credential
--   existence, endpoint eligibility, or actual vendor connection health.
--   Database owners/DDL-capable roles are trusted; trigger guards cannot
--   protect history against such roles disabling or replacing the triggers.
--   No permanent deletion or truncation path in this phase.

CREATE FUNCTION public.vendor_connection_capabilities_valid(values_to_check text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = pg_catalog
AS $function$
    SELECT CASE
        WHEN array_ndims(values_to_check) IS DISTINCT FROM 1
          OR array_lower(values_to_check, 1) IS DISTINCT FROM 1
          OR cardinality(values_to_check) NOT BETWEEN 1 AND 14
        THEN false
        ELSE COALESCE(
        array_position(values_to_check, NULL) IS NULL
        AND (SELECT count(DISTINCT c COLLATE "C") FROM unnest(values_to_check) AS t(c))
            = cardinality(values_to_check)
        AND (values_to_check COLLATE "C") <@ ARRAY[
            'connection-health', 'product-search', 'product-detail',
            'category-browse', 'pricing', 'account-pricing',
            'quantity-pricing', 'availability', 'warehouse-availability',
            'lead-time', 'technical-specifications', 'technical-documents',
            'product-images', 'catalog-pagination'
        ]::text[]
        AND (NOT ('account-pricing' = ANY(values_to_check)) OR 'pricing' = ANY(values_to_check))
        AND (NOT ('quantity-pricing' = ANY(values_to_check)) OR 'pricing' = ANY(values_to_check))
        AND (NOT ('warehouse-availability' = ANY(values_to_check)) OR 'availability' = ANY(values_to_check))
        AND (NOT ('technical-specifications' = ANY(values_to_check)) OR 'product-detail' = ANY(values_to_check))
        AND (NOT ('technical-documents' = ANY(values_to_check)) OR 'product-detail' = ANY(values_to_check))
        AND (NOT ('product-images' = ANY(values_to_check)) OR 'product-detail' = ANY(values_to_check))
        AND (NOT ('catalog-pagination' = ANY(values_to_check))
             OR 'product-search' = ANY(values_to_check) OR 'category-browse' = ANY(values_to_check))
        AND (NOT ('lead-time' = ANY(values_to_check))
             OR 'availability' = ANY(values_to_check) OR 'product-detail' = ANY(values_to_check)),
        false
        )
    END;
$function$;

CREATE TABLE public.vendor_connections (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    supplier_id uuid,
    connector_id text COLLATE "C" NOT NULL,
    environment text COLLATE "C" NOT NULL,
    catalog_namespace text COLLATE "C" NOT NULL,
    schema_version text COLLATE "C" NOT NULL,
    connector_contract_version text COLLATE "C" NOT NULL,
    display_name text COLLATE "C" NOT NULL,
    authentication_method text COLLATE "C" NOT NULL,
    endpoint_profile_id text COLLATE "C",
    credential_reference_id text COLLATE "C",
    enabled_capabilities text[] COLLATE "C" NOT NULL,
    state text COLLATE "C" NOT NULL,
    revision bigint NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    created_by uuid NOT NULL,
    updated_by uuid NOT NULL,
    CONSTRAINT vendor_connections_pkey PRIMARY KEY (workspace_id, connection_id),
    CONSTRAINT vendor_connections_full_scope_key UNIQUE
        (workspace_id, connection_id, connector_id, environment, catalog_namespace),
    CONSTRAINT vendor_connections_workspace_fk FOREIGN KEY (workspace_id)
        REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    CONSTRAINT vendor_connections_supplier_fk FOREIGN KEY (workspace_id, supplier_id)
        REFERENCES public.procurement_suppliers(workspace_id, id) ON DELETE RESTRICT,
    CONSTRAINT vendor_connections_creator_fk FOREIGN KEY (created_by)
        REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT vendor_connections_updater_fk FOREIGN KEY (updated_by)
        REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT vendor_connections_connector_id_ck CHECK (connector_id ~ '^[a-z][a-z0-9-]{1,63}$'),
    CONSTRAINT vendor_connections_environment_ck CHECK (environment IN ('demonstration','sandbox','production')),
    CONSTRAINT vendor_connections_namespace_ck CHECK (
        char_length(catalog_namespace) BETWEEN 1 AND 512
        AND catalog_namespace = btrim(catalog_namespace)
        AND catalog_namespace !~ '[[:cntrl:]]'
    ),
    CONSTRAINT vendor_connections_versions_ck CHECK (
        schema_version = '1.0.0' AND connector_contract_version = '1.0.0'
    ),
    CONSTRAINT vendor_connections_label_ck CHECK (
        char_length(display_name) BETWEEN 1 AND 120
        AND display_name = btrim(display_name)
        AND display_name !~ '[[:cntrl:]]'
    ),
    CONSTRAINT vendor_connections_auth_ck CHECK (
        authentication_method IN ('none','api-key','bearer-token','oauth2','basic','mutual-tls','custom')
    ),
    CONSTRAINT vendor_connections_endpoint_ck CHECK (
        endpoint_profile_id IS NULL OR endpoint_profile_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
    ),
    CONSTRAINT vendor_connections_credential_id_ck CHECK (
        credential_reference_id IS NULL OR
        (char_length(credential_reference_id) <= 128
         AND credential_reference_id ~ '^credref-[A-Za-z0-9][A-Za-z0-9_-]*$')
    ),
    CONSTRAINT vendor_connections_demo_ck CHECK (
        environment <> 'demonstration'
        OR (authentication_method = 'none' AND endpoint_profile_id IS NULL AND credential_reference_id IS NULL)
    ),
    CONSTRAINT vendor_connections_noauth_ck CHECK (
        authentication_method <> 'none' OR credential_reference_id IS NULL
    ),
    CONSTRAINT vendor_connections_capabilities_ck CHECK (
        public.vendor_connection_capabilities_valid(enabled_capabilities)
    ),
    CONSTRAINT vendor_connections_state_ck CHECK (state IN ('draft','active','suspended','archived')),
    CONSTRAINT vendor_connections_activation_ck CHECK (
        state <> 'active' OR
        ((environment = 'demonstration' OR endpoint_profile_id IS NOT NULL)
        AND (authentication_method = 'none' OR credential_reference_id IS NOT NULL))
    ),
    CONSTRAINT vendor_connections_revision_ck CHECK (revision BETWEEN 1 AND 9007199254740991),
    CONSTRAINT vendor_connections_clock_ck CHECK (
        isfinite(created_at) AND isfinite(updated_at)
        AND extract(year FROM created_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND extract(year FROM updated_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND created_at = date_trunc('milliseconds',created_at)
        AND updated_at = date_trunc('milliseconds',updated_at)
        AND updated_at >= created_at
    )
);

CREATE INDEX vendor_connections_workspace_state_idx
    ON public.vendor_connections(workspace_id, environment, state, connection_id);
CREATE INDEX vendor_connections_workspace_supplier_idx
    ON public.vendor_connections(workspace_id, supplier_id)
    WHERE supplier_id IS NOT NULL;

CREATE TABLE public.vendor_connection_events (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    revision bigint NOT NULL,
    action text COLLATE "C" NOT NULL,
    prior_state text COLLATE "C",
    resulting_state text COLLATE "C" NOT NULL,
    actor_user_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL,
    CONSTRAINT vendor_connection_events_pkey PRIMARY KEY (workspace_id, connection_id, revision),
    CONSTRAINT vendor_connection_events_connection_fk FOREIGN KEY (workspace_id, connection_id)
        REFERENCES public.vendor_connections(workspace_id, connection_id) ON DELETE RESTRICT,
    CONSTRAINT vendor_connection_events_actor_fk FOREIGN KEY (actor_user_id)
        REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT vendor_connection_events_revision_ck CHECK (revision BETWEEN 1 AND 9007199254740991),
    CONSTRAINT vendor_connection_events_clock_ck CHECK (
        isfinite(occurred_at) AND occurred_at = date_trunc('milliseconds',occurred_at)
    ),
    CONSTRAINT vendor_connection_events_transition_ck CHECK (
        (revision = 1 AND action = 'create' AND prior_state IS NULL AND resulting_state = 'draft')
        OR (revision > 1 AND prior_state IS NOT NULL AND (
            (action = 'activate' AND prior_state = 'draft' AND resulting_state = 'active')
            OR (action = 'suspend' AND prior_state = 'active' AND resulting_state = 'suspended')
            OR (action = 'resume' AND prior_state = 'suspended' AND resulting_state = 'active')
            OR (action = 'archive' AND prior_state IN ('draft','active','suspended') AND resulting_state = 'archived')
            OR (action = 'restore' AND prior_state = 'archived' AND resulting_state = 'draft')
        ))
    )
);

CREATE FUNCTION public.vendor_connection_guard_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.state <> 'draft' OR NEW.revision <> 1
            OR NEW.created_at IS DISTINCT FROM NEW.updated_at
            OR NEW.created_by IS DISTINCT FROM NEW.updated_by THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Vendor connection must begin as revision-one draft';
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF ROW(NEW.workspace_id, NEW.connection_id, NEW.supplier_id, NEW.connector_id,
               NEW.environment, NEW.catalog_namespace, NEW.schema_version, NEW.connector_contract_version,
               NEW.display_name, NEW.authentication_method, NEW.endpoint_profile_id,
               NEW.credential_reference_id, NEW.enabled_capabilities, NEW.created_at, NEW.created_by)
           IS DISTINCT FROM
           ROW(OLD.workspace_id, OLD.connection_id, OLD.supplier_id, OLD.connector_id,
               OLD.environment, OLD.catalog_namespace, OLD.schema_version, OLD.connector_contract_version,
               OLD.display_name, OLD.authentication_method, OLD.endpoint_profile_id,
               OLD.credential_reference_id, OLD.enabled_capabilities, OLD.created_at, OLD.created_by) THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Vendor connection creation configuration is immutable';
        END IF;
        IF OLD.revision >= 9007199254740991 OR NEW.revision <> OLD.revision + 1
            OR NEW.updated_at < OLD.updated_at THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid vendor connection revision or timestamp';
        END IF;
        IF NOT (
            (OLD.state = 'draft' AND NEW.state IN ('active','archived'))
            OR (OLD.state = 'active' AND NEW.state IN ('suspended','archived'))
            OR (OLD.state = 'suspended' AND NEW.state IN ('active','archived'))
            OR (OLD.state = 'archived' AND NEW.state = 'draft')
        ) THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid vendor connection lifecycle transition';
        END IF;
    ELSE
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Unexpected vendor connection mutation';
    END IF;

    -- A membership must exist in this workspace at write time. This is only
    -- a referential check: active status and permission must be checked by the
    -- trusted service in the same transaction, not inferred from this trigger.
    PERFORM 1 FROM public.workspace_members AS m
        WHERE m.workspace_id = NEW.workspace_id AND m.user_id = NEW.updated_by
        FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '23503', MESSAGE = 'Vendor connection actor is not a workspace member';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE FUNCTION public.vendor_connection_append_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
DECLARE
    event_action text;
    previous_state text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        event_action := 'create';
        previous_state := NULL;
    ELSE
        previous_state := OLD.state;
        event_action := CASE
            WHEN NEW.state = 'archived' THEN 'archive'
            WHEN NEW.state = 'draft' THEN 'restore'
            WHEN NEW.state = 'suspended' THEN 'suspend'
            WHEN OLD.state = 'draft' AND NEW.state = 'active' THEN 'activate'
            WHEN OLD.state = 'suspended' AND NEW.state = 'active' THEN 'resume'
            ELSE NULL
        END;
    END IF;
    INSERT INTO public.vendor_connection_events
        (workspace_id, connection_id, revision, action, prior_state, resulting_state, actor_user_id, occurred_at)
    VALUES
        (NEW.workspace_id, NEW.connection_id, NEW.revision, event_action, previous_state, NEW.state, NEW.updated_by, NEW.updated_at);
    RETURN NEW;
END;
$function$;

CREATE FUNCTION public.vendor_connection_guard_event_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
    -- Only nested insertion during a connection mutation is expected.
    -- Depth alone is not a privilege boundary. The row must also match its
    -- current head and (for subsequent revisions) the preceding event.
    IF pg_trigger_depth() <> 2 OR NOT EXISTS (
        SELECT 1 FROM public.vendor_connections AS c
        WHERE c.workspace_id = NEW.workspace_id AND c.connection_id = NEW.connection_id
            AND c.revision = NEW.revision AND c.state = NEW.resulting_state
            AND c.updated_by = NEW.actor_user_id AND c.updated_at = NEW.occurred_at
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Vendor connection event must be generated by a matching head mutation';
    END IF;
    IF NEW.revision > 1 AND NOT EXISTS (
        SELECT 1 FROM public.vendor_connection_events AS e
        WHERE e.workspace_id = NEW.workspace_id AND e.connection_id = NEW.connection_id
            AND e.revision = NEW.revision - 1 AND e.resulting_state = NEW.prior_state
            AND e.occurred_at <= NEW.occurred_at
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Vendor connection event must extend its prior event';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE FUNCTION public.vendor_connection_reject_removal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Vendor connection identity and event history cannot be removed or rewritten';
END;
$function$;

CREATE TRIGGER vendor_connections_guard_write
    BEFORE INSERT OR UPDATE ON public.vendor_connections
    FOR EACH ROW EXECUTE FUNCTION public.vendor_connection_guard_mutation();
CREATE TRIGGER vendor_connections_append_history
    AFTER INSERT OR UPDATE ON public.vendor_connections
    FOR EACH ROW EXECUTE FUNCTION public.vendor_connection_append_event();
CREATE TRIGGER vendor_connections_no_delete
    BEFORE DELETE ON public.vendor_connections
    FOR EACH ROW EXECUTE FUNCTION public.vendor_connection_reject_removal();
CREATE TRIGGER vendor_connections_no_truncate
    BEFORE TRUNCATE ON public.vendor_connections
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_connection_reject_removal();
CREATE TRIGGER vendor_connection_events_guard_insert
    BEFORE INSERT ON public.vendor_connection_events
    FOR EACH ROW EXECUTE FUNCTION public.vendor_connection_guard_event_insert();
CREATE TRIGGER vendor_connection_events_no_mutation
    BEFORE UPDATE OR DELETE ON public.vendor_connection_events
    FOR EACH ROW EXECUTE FUNCTION public.vendor_connection_reject_removal();
CREATE TRIGGER vendor_connection_events_no_truncate
    BEFORE TRUNCATE ON public.vendor_connection_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_connection_reject_removal();

-- Repository/service implementation in a later controlled phase must use
-- an authenticated, authorized actor and a scoped atomic compare-and-swap:
-- UPDATE public.vendor_connections
-- SET state=$1, revision=revision+1, updated_at=$2, updated_by=$3
-- WHERE workspace_id=$4 AND connection_id=$5 AND revision=$6
--   AND connector_id=$7 AND environment=$8 AND catalog_namespace=$9
-- RETURNING ...;
-- Exactly one updated row required. Zero rows = conflict/not accessible;
-- caller must not disclose existence of another workspace's connection.
--
-- Regression gate before installation:
--   Draft insert + exact automatic event; valid transitions and restore.
--   Reject invalid states/revisions/times, duplicate ID, scope/config mutation,
--   cross-workspace supplier and actor, orphan workspace, invalid capabilities,
--   unknown auth method, demo endpoint/credential, unready active connection,
--   direct event insert/update/delete, deletion and truncation.
--   Two transactions with same expected revision: exactly one succeeds,
--   no duplicate event, no partial head/event commit on rollback.
--   Confirm no effects on existing supplier/price/inventory/engineering rows.
--   Verify same connector/environment/namespace can support distinct IDs.
--   Confirm membership removal semantics and existing user deletion policy.
--   Test privileges/tenant authorization independently of structural FKs.
--   Prove transactional migration rollback and isolated install before primary.
