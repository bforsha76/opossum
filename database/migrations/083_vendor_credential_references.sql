-- OPSM CORE | VC.4F.3b Secure credential reference persistence
-- Source-only forward migration after verified 082. Runner owns transaction.
-- Stores opaque reference metadata ONLY. No secret material, provider paths,
-- network addresses, tokens, certificates, or arbitrary payload columns.
-- No seed rows, privileges, RLS, or changes to the existing connection tables.
--
-- The trusted service must generate opaque identifiers, authenticate/authorize
-- every read and write, validate canonical input, and use scoped expected-revision
-- CAS. Membership existence is not permission or active status. SQL cannot prove
-- that an opaque-looking value is not a secret. Privileged DDL roles are trusted.
-- Timestamp persistence is restricted to canonical UTC millisecond instants;
-- the service must reject unsupported precision before sending values to SQL.
-- PostgreSQL parses timestamps before constraints; it cannot check input syntax.
--
-- A connection is structurally active independently of credential readiness.
-- A reference starts disabled, attached to an existing active connection revision.
-- Activation, rotation and rebinding require the exact current active parent.
-- Suspension/archive/resume never silently reactivates stale reference metadata.
-- Disable/revoke remain possible on stale bindings. Rebind only while disabled,
-- then activate explicitly. Rotation is a metadata revision, not secret rotation.
-- Revocation is terminal; since 082 fixes reference ID, replacement after
-- revocation requires a new connection identity under the current architecture.
-- Actual secure-store provisioning, authorization and resolution are later work.
-- Trusted resolution must check current connection and reference revisions,
-- active states, full scope and evaluated-at validity, and handle concurrent
-- changes; neither an active reference nor its history proves secret existence.

CREATE TABLE public.vendor_credential_references (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    reference_id text COLLATE "C" NOT NULL,
    connector_id text COLLATE "C" NOT NULL,
    environment text COLLATE "C" NOT NULL,
    catalog_namespace text COLLATE "C" NOT NULL,
    schema_version text COLLATE "C" NOT NULL,
    authentication_method text COLLATE "C" NOT NULL,
    endpoint_profile_id text COLLATE "C" NOT NULL,
    bound_connection_revision bigint NOT NULL,
    reference_revision bigint NOT NULL,
    state text COLLATE "C" NOT NULL,
    last_action text COLLATE "C" NOT NULL,
    valid_from timestamptz NOT NULL,
    expires_at timestamptz,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    created_by uuid NOT NULL,
    updated_by uuid NOT NULL,
    CONSTRAINT vendor_credential_refs_pkey PRIMARY KEY (workspace_id, connection_id, reference_id),
    CONSTRAINT vendor_credential_refs_one_per_connection UNIQUE (workspace_id, connection_id),
    CONSTRAINT vendor_credential_refs_scope_fk FOREIGN KEY
        (workspace_id, connection_id, connector_id, environment, catalog_namespace)
        REFERENCES public.vendor_connections
        (workspace_id, connection_id, connector_id, environment, catalog_namespace) ON DELETE RESTRICT,
    CONSTRAINT vendor_credential_refs_binding_fk FOREIGN KEY
        (workspace_id, connection_id, bound_connection_revision)
        REFERENCES public.vendor_connection_events(workspace_id, connection_id, revision) ON DELETE RESTRICT,
    CONSTRAINT vendor_credential_refs_creator_fk FOREIGN KEY (created_by)
        REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT vendor_credential_refs_updater_fk FOREIGN KEY (updated_by)
        REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT vendor_credential_refs_id_ck CHECK (
        char_length(reference_id) <= 128 AND reference_id ~ '^credref-[A-Za-z0-9][A-Za-z0-9_-]*$'
    ),
    CONSTRAINT vendor_credential_refs_version_ck CHECK (schema_version = '1.0.0'),
    CONSTRAINT vendor_credential_refs_env_ck CHECK (environment IN ('sandbox','production')),
    CONSTRAINT vendor_credential_refs_auth_ck CHECK (
        authentication_method IN ('api-key','bearer-token','oauth2','basic','mutual-tls','custom')
    ),
    CONSTRAINT vendor_credential_refs_endpoint_ck CHECK (
        endpoint_profile_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
    ),
    CONSTRAINT vendor_credential_refs_revision_ck CHECK (
        bound_connection_revision BETWEEN 1 AND 9007199254740991
        AND reference_revision BETWEEN 1 AND 9007199254740991
    ),
    CONSTRAINT vendor_credential_refs_action_ck CHECK (
        (reference_revision = 1 AND state = 'disabled' AND last_action = 'create')
        OR (reference_revision > 1 AND (
            (state = 'active' AND last_action = 'activate')
            OR (state = 'disabled' AND last_action IN ('disable','rotate','rebind'))
            OR (state = 'revoked' AND last_action = 'revoke')
        ))
    ),
    CONSTRAINT vendor_credential_refs_validity_ck CHECK (
        isfinite(valid_from)
        AND extract(year FROM valid_from AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND valid_from = date_trunc('milliseconds', valid_from)
        AND (expires_at IS NULL OR (
            isfinite(expires_at)
            AND extract(year FROM expires_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
            AND expires_at = date_trunc('milliseconds', expires_at)
            AND expires_at > valid_from
        ))
    ),
    CONSTRAINT vendor_credential_refs_clock_ck CHECK (
        isfinite(created_at) AND isfinite(updated_at)
        AND extract(year FROM created_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND extract(year FROM updated_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND created_at = date_trunc('milliseconds',created_at)
        AND updated_at = date_trunc('milliseconds',updated_at)
        AND updated_at >= created_at
    )
);

CREATE INDEX vendor_credential_refs_workspace_state_idx
    ON public.vendor_credential_references(workspace_id, environment, state, connection_id);

CREATE TABLE public.vendor_credential_reference_events (
    workspace_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    reference_id text COLLATE "C" NOT NULL,
    reference_revision bigint NOT NULL,
    bound_connection_revision bigint NOT NULL,
    action text COLLATE "C" NOT NULL,
    prior_state text COLLATE "C",
    resulting_state text COLLATE "C" NOT NULL,
    valid_from timestamptz NOT NULL,
    expires_at timestamptz,
    actor_user_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL,
    CONSTRAINT vendor_credential_events_pkey PRIMARY KEY
        (workspace_id, connection_id, reference_id, reference_revision),
    CONSTRAINT vendor_credential_events_reference_fk FOREIGN KEY
        (workspace_id, connection_id, reference_id)
        REFERENCES public.vendor_credential_references(workspace_id, connection_id, reference_id)
        ON DELETE RESTRICT,
    CONSTRAINT vendor_credential_events_binding_fk FOREIGN KEY
        (workspace_id, connection_id, bound_connection_revision)
        REFERENCES public.vendor_connection_events(workspace_id, connection_id, revision) ON DELETE RESTRICT,
    CONSTRAINT vendor_credential_events_actor_fk FOREIGN KEY (actor_user_id)
        REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT vendor_credential_events_revision_ck CHECK (
        reference_revision BETWEEN 1 AND 9007199254740991
        AND bound_connection_revision BETWEEN 1 AND 9007199254740991
    ),
    CONSTRAINT vendor_credential_events_transition_ck CHECK (
        (reference_revision = 1 AND action = 'create' AND prior_state IS NULL AND resulting_state = 'disabled')
        OR (reference_revision > 1 AND prior_state IS NOT NULL AND (
            (action = 'activate' AND prior_state = 'disabled' AND resulting_state = 'active')
            OR (action = 'disable' AND prior_state = 'active' AND resulting_state = 'disabled')
            OR (action IN ('rotate','rebind') AND prior_state = 'disabled' AND resulting_state = 'disabled')
            OR (action = 'revoke' AND prior_state IN ('active','disabled') AND resulting_state = 'revoked')
        ))
    ),
    CONSTRAINT vendor_credential_events_validity_ck CHECK (
        isfinite(valid_from)
        AND extract(year FROM valid_from AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND valid_from = date_trunc('milliseconds', valid_from)
        AND (expires_at IS NULL OR (
            isfinite(expires_at)
            AND extract(year FROM expires_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
            AND expires_at = date_trunc('milliseconds', expires_at)
            AND expires_at > valid_from
        ))
    ),
    CONSTRAINT vendor_credential_events_clock_ck CHECK (
        isfinite(occurred_at)
        AND extract(year FROM occurred_at AT TIME ZONE 'UTC') BETWEEN 1 AND 9999
        AND occurred_at = date_trunc('milliseconds',occurred_at)
    )
);

CREATE INDEX vendor_credential_events_binding_idx
    ON public.vendor_credential_reference_events(workspace_id, connection_id, bound_connection_revision);

CREATE FUNCTION public.vendor_credential_reference_guard_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
DECLARE
    parent_row public.vendor_connections%ROWTYPE;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.state IS DISTINCT FROM 'disabled' OR NEW.last_action IS DISTINCT FROM 'create'
            OR NEW.reference_revision IS DISTINCT FROM 1
            OR NEW.created_at IS DISTINCT FROM NEW.updated_at
            OR NEW.created_by IS DISTINCT FROM NEW.updated_by THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Credential reference must begin as revision-one disabled';
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF ROW(NEW.workspace_id, NEW.connection_id, NEW.reference_id, NEW.connector_id,
               NEW.environment, NEW.catalog_namespace, NEW.schema_version, NEW.authentication_method,
               NEW.endpoint_profile_id, NEW.created_at, NEW.created_by)
           IS DISTINCT FROM
           ROW(OLD.workspace_id, OLD.connection_id, OLD.reference_id, OLD.connector_id,
               OLD.environment, OLD.catalog_namespace, OLD.schema_version, OLD.authentication_method,
               OLD.endpoint_profile_id, OLD.created_at, OLD.created_by) THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Credential reference scope and creation configuration are immutable';
        END IF;
        IF OLD.reference_revision >= 9007199254740991
            OR NEW.reference_revision IS DISTINCT FROM OLD.reference_revision + 1
            OR NEW.updated_at < OLD.updated_at THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid credential reference revision or timestamp';
        END IF;
        IF NOT COALESCE((
            (NEW.last_action = 'activate' AND OLD.state = 'disabled' AND NEW.state = 'active')
            OR (NEW.last_action = 'disable' AND OLD.state = 'active' AND NEW.state = 'disabled')
            OR (NEW.last_action IN ('rotate','rebind') AND OLD.state = 'disabled' AND NEW.state = 'disabled')
            OR (NEW.last_action = 'revoke' AND OLD.state IN ('active','disabled') AND NEW.state = 'revoked')
        ), false) THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid credential reference lifecycle transition';
        END IF;
        IF NEW.last_action = 'rebind' THEN
            IF NEW.bound_connection_revision IS NULL OR NEW.bound_connection_revision <= OLD.bound_connection_revision THEN
                RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Rebinding must advance the connection revision';
            END IF;
        ELSIF NEW.bound_connection_revision IS DISTINCT FROM OLD.bound_connection_revision THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Only rebinding may change the bound connection revision';
        END IF;
        IF NEW.last_action <> 'rotate' AND
            ROW(NEW.valid_from, NEW.expires_at) IS DISTINCT FROM ROW(OLD.valid_from, OLD.expires_at) THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Only rotation may change reference validity metadata';
        END IF;
    ELSE
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Unexpected credential reference mutation';
    END IF;

    -- FOR SHARE blocks concurrent parent state/revision updates until commit.
    -- Trusted writer must use bounded lock/statement timeouts and consistent
    -- lock order (parent first, then reference, then membership) before CAS.
    SELECT c.* INTO parent_row FROM public.vendor_connections AS c
        WHERE c.workspace_id = NEW.workspace_id AND c.connection_id = NEW.connection_id
        FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '23503', MESSAGE = 'Credential reference parent connection not found';
    END IF;
    IF ROW(parent_row.connector_id, parent_row.environment, parent_row.catalog_namespace,
           parent_row.credential_reference_id, parent_row.authentication_method, parent_row.endpoint_profile_id)
       IS DISTINCT FROM
       ROW(NEW.connector_id, NEW.environment, NEW.catalog_namespace,
           NEW.reference_id, NEW.authentication_method, NEW.endpoint_profile_id) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Credential reference does not match immutable parent binding';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.vendor_connection_events AS e
        WHERE e.workspace_id = NEW.workspace_id AND e.connection_id = NEW.connection_id
            AND e.revision = NEW.bound_connection_revision AND e.resulting_state = 'active'
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Credential reference must bind to an active connection event';
    END IF;
    IF NEW.last_action IN ('create','activate','rotate','rebind') AND
        (parent_row.state <> 'active' OR parent_row.revision IS DISTINCT FROM NEW.bound_connection_revision) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Credential reference operation requires current active connection revision';
    END IF;
    -- Referencing a member does not authenticate that actor or grant permission.
    PERFORM 1 FROM public.workspace_members AS m
        WHERE m.workspace_id = NEW.workspace_id AND m.user_id = NEW.updated_by
        FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '23503', MESSAGE = 'Credential reference actor is not a workspace member';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE FUNCTION public.vendor_credential_reference_append_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
DECLARE
    previous_state text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        previous_state := NULL;
    ELSE
        previous_state := OLD.state;
    END IF;
    INSERT INTO public.vendor_credential_reference_events
        (workspace_id, connection_id, reference_id, reference_revision, bound_connection_revision,
         action, prior_state, resulting_state, valid_from, expires_at, actor_user_id, occurred_at)
    VALUES
        (NEW.workspace_id, NEW.connection_id, NEW.reference_id, NEW.reference_revision,
         NEW.bound_connection_revision, NEW.last_action, previous_state, NEW.state,
         NEW.valid_from, NEW.expires_at, NEW.updated_by, NEW.updated_at);
    RETURN NEW;
END;
$function$;

CREATE FUNCTION public.vendor_credential_reference_guard_event_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
DECLARE
    prior_event public.vendor_credential_reference_events%ROWTYPE;
BEGIN
    -- Depth is a structural check, not a security or privilege boundary.
    IF pg_trigger_depth() <> 2 OR NOT EXISTS (
        SELECT 1 FROM public.vendor_credential_references AS r
        WHERE r.workspace_id = NEW.workspace_id AND r.connection_id = NEW.connection_id
            AND r.reference_id = NEW.reference_id
            AND r.reference_revision = NEW.reference_revision
            AND r.bound_connection_revision = NEW.bound_connection_revision
            AND r.state = NEW.resulting_state AND r.last_action = NEW.action
            AND r.valid_from = NEW.valid_from
            AND r.expires_at IS NOT DISTINCT FROM NEW.expires_at
            AND r.updated_by = NEW.actor_user_id AND r.updated_at = NEW.occurred_at
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Credential reference event must match its generating head mutation';
    END IF;
    IF NEW.reference_revision > 1 THEN
        SELECT e.* INTO prior_event FROM public.vendor_credential_reference_events AS e
            WHERE e.workspace_id = NEW.workspace_id AND e.connection_id = NEW.connection_id
                AND e.reference_id = NEW.reference_id AND e.reference_revision = NEW.reference_revision - 1;
        IF NOT FOUND OR prior_event.resulting_state IS DISTINCT FROM NEW.prior_state
            OR prior_event.occurred_at > NEW.occurred_at THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Credential reference event must extend its prior event';
        END IF;
        IF NEW.action = 'rebind' THEN
            IF NEW.bound_connection_revision <= prior_event.bound_connection_revision THEN
                RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Credential reference event binding must advance';
            END IF;
        ELSIF NEW.bound_connection_revision IS DISTINCT FROM prior_event.bound_connection_revision THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Unexpected credential reference event binding change';
        END IF;
        IF NEW.action <> 'rotate' AND
            ROW(NEW.valid_from, NEW.expires_at) IS DISTINCT FROM ROW(prior_event.valid_from, prior_event.expires_at) THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Unexpected credential reference event validity change';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

CREATE FUNCTION public.vendor_credential_reference_reject_removal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Credential reference identity and event history cannot be removed or rewritten';
END;
$function$;

CREATE TRIGGER vendor_credential_refs_guard_write
    BEFORE INSERT OR UPDATE ON public.vendor_credential_references
    FOR EACH ROW EXECUTE FUNCTION public.vendor_credential_reference_guard_mutation();
CREATE TRIGGER vendor_credential_refs_append_history
    AFTER INSERT OR UPDATE ON public.vendor_credential_references
    FOR EACH ROW EXECUTE FUNCTION public.vendor_credential_reference_append_event();
CREATE TRIGGER vendor_credential_refs_no_delete
    BEFORE DELETE ON public.vendor_credential_references
    FOR EACH ROW EXECUTE FUNCTION public.vendor_credential_reference_reject_removal();
CREATE TRIGGER vendor_credential_refs_no_truncate
    BEFORE TRUNCATE ON public.vendor_credential_references
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_credential_reference_reject_removal();
CREATE TRIGGER vendor_credential_events_guard_insert
    BEFORE INSERT ON public.vendor_credential_reference_events
    FOR EACH ROW EXECUTE FUNCTION public.vendor_credential_reference_guard_event_insert();
CREATE TRIGGER vendor_credential_events_no_mutation
    BEFORE UPDATE OR DELETE ON public.vendor_credential_reference_events
    FOR EACH ROW EXECUTE FUNCTION public.vendor_credential_reference_reject_removal();
CREATE TRIGGER vendor_credential_events_no_truncate
    BEFORE TRUNCATE ON public.vendor_credential_reference_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_credential_reference_reject_removal();

-- Later rehearsal/regression gates:
--   Transactional rollback; exact DDL inventory and validated constraints.
--   Parent scope/auth/endpoint/reference/revision matching and tenant boundaries.
--   Reject no-auth/demo, inactive/stale creation/activation, invalid timestamps,
--   nonmonotonic revisions and binding changes, forbidden transitions, duplicates.
--   Connection suspend/resume invalidates effective eligibility; stale disable
--   or revoke allowed; require explicit disabled rebind and activation.
--   Rotation only when disabled and current; terminal revocation; no direct
--   event insertion, edits, deletion or truncation; atomic head/history rollback.
--   Concurrent CAS and parent lifecycle race; bounded timeout and retry policy.
--   Verify no modifications to 082, existing business data, or primary database.
