-- OPSM-AIO.5b: staged AI persistence, PostgreSQL 16.
-- Runner owns the transaction. No role creation, existing-table DDL, or live AI activation.
-- RLS supplements server-authenticated transaction-local identity; GUCs are not credentials.

CREATE TABLE public.ai_conversations (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    id uuid NOT NULL,
    owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    lifecycle_status text NOT NULL DEFAULT 'active' CHECK (lifecycle_status IN ('active','archived')),
    next_message_sequence bigint NOT NULL DEFAULT 1 CHECK (next_message_sequence > 0),
    row_version bigint NOT NULL DEFAULT 1 CHECK (row_version > 0),
    retention_policy_version text NOT NULL CHECK (retention_policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    archived_at timestamptz,
    content_purge_after timestamptz,
    PRIMARY KEY (workspace_id,id),
    CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CHECK ((lifecycle_status='archived') = (archived_at IS NOT NULL)),
    CHECK (updated_at >= created_at AND (archived_at IS NULL OR archived_at >= created_at)),
    CHECK (content_purge_after IS NULL OR content_purge_after >= created_at)
);
CREATE INDEX ai_conversations_owner_lookup ON public.ai_conversations(workspace_id,owner_user_id,lifecycle_status,updated_at DESC);
CREATE INDEX ai_conversations_owner_fk ON public.ai_conversations(owner_user_id);

CREATE TABLE public.ai_messages (
    workspace_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    id uuid NOT NULL,
    sequence_no bigint NOT NULL CHECK (sequence_no > 0),
    request_key uuid CHECK (request_key <> '00000000-0000-0000-0000-000000000000'::uuid),
    role text NOT NULL CHECK (role IN ('user','assistant')),
    actor_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
    content_state text NOT NULL DEFAULT 'present' CHECK (content_state IN ('present','redacted')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    redacted_at timestamptz,
    PRIMARY KEY (workspace_id,id),
    UNIQUE (workspace_id,conversation_id,id),
    UNIQUE (workspace_id,conversation_id,sequence_no),
    FOREIGN KEY (workspace_id,conversation_id) REFERENCES public.ai_conversations(workspace_id,id) ON DELETE RESTRICT,
    CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CHECK ((role='user') = (actor_user_id IS NOT NULL)),
    CHECK (request_key IS NULL OR role='user'),
    CHECK ((content_state='redacted') = (redacted_at IS NOT NULL)),
    CHECK (redacted_at IS NULL OR redacted_at >= created_at)
);
CREATE UNIQUE INDEX ai_messages_request_key ON public.ai_messages(workspace_id,conversation_id,request_key) WHERE request_key IS NOT NULL;
CREATE INDEX ai_messages_actor_fk ON public.ai_messages(actor_user_id);

CREATE TABLE public.ai_message_contents (
    workspace_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    body text NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 64000),
    content_format text NOT NULL CHECK (content_format IN ('plain_text','bounded_json')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id,message_id),
    FOREIGN KEY (workspace_id,conversation_id,message_id) REFERENCES public.ai_messages(workspace_id,conversation_id,id) ON DELETE RESTRICT
);

CREATE TABLE public.ai_runs (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    request_id uuid NOT NULL,
    input_message_id uuid NOT NULL,
    output_message_id uuid,
    actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    task_kind text NOT NULL CHECK (task_kind IN ('advisory_question','operational_summary','industry_guidance','draft_action_proposal')),
    request_mode text NOT NULL CHECK (request_mode IN ('observer','advisor','draft')),
    policy_version text NOT NULL CHECK (policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
    state text NOT NULL DEFAULT 'accepted' CHECK (state IN ('accepted','planning','awaiting_model','validating','awaiting_approval','executing','completed','failed','cancelled','expired','denied','reconciliation_required')),
    state_version bigint NOT NULL DEFAULT 1 CHECK (state_version > 0),
    registry_version text CHECK (registry_version ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
    provider_id text CHECK (provider_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
    model_id text CHECK (model_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    terminal_at timestamptz,
    PRIMARY KEY (workspace_id,id),
    UNIQUE (workspace_id,request_id),
    FOREIGN KEY (workspace_id,conversation_id) REFERENCES public.ai_conversations(workspace_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id,conversation_id,input_message_id) REFERENCES public.ai_messages(workspace_id,conversation_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id,conversation_id,output_message_id) REFERENCES public.ai_messages(workspace_id,conversation_id,id) ON DELETE RESTRICT,
    CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid AND request_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CHECK ((task_kind='draft_action_proposal') = (request_mode='draft')),
    -- The shared contract includes future states; persistence explicitly forbids activation in this milestone.
    CHECK (request_mode <> 'draft' AND state NOT IN ('awaiting_approval','executing','reconciliation_required')),
    CHECK (num_nonnulls(registry_version,provider_id,model_id) IN (0,3)),
    CHECK (state NOT IN ('awaiting_model','validating','completed') OR provider_id IS NOT NULL),
    CHECK ((state='completed') = (output_message_id IS NOT NULL)),
    CHECK (output_message_id IS NULL OR output_message_id <> input_message_id),
    CHECK ((state IN ('completed','failed','cancelled','expired','denied')) = (terminal_at IS NOT NULL)),
    CHECK (updated_at >= created_at AND (terminal_at IS NULL OR terminal_at >= created_at))
);
CREATE INDEX ai_runs_conversation_state ON public.ai_runs(workspace_id,conversation_id,state);
CREATE INDEX ai_runs_input_fk ON public.ai_runs(workspace_id,conversation_id,input_message_id);
CREATE INDEX ai_runs_output_fk ON public.ai_runs(workspace_id,conversation_id,output_message_id) WHERE output_message_id IS NOT NULL;
CREATE INDEX ai_runs_actor_fk ON public.ai_runs(actor_user_id);

CREATE TABLE public.ai_run_steps (
    workspace_id uuid NOT NULL,
    run_id uuid NOT NULL,
    id uuid NOT NULL,
    step_sequence bigint NOT NULL CHECK (step_sequence > 0),
    step_kind text NOT NULL CHECK (step_kind IN ('planning','context','routing','model','validation','completion')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','succeeded','failed','cancelled')),
    reason_code text CHECK (reason_code IN ('success','cancelled','invalid_input','denied','unavailable','timeout','rate_limited','budget_exceeded','invalid_output','conflict','internal')),
    started_at timestamptz,
    finished_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id,id),
    UNIQUE (workspace_id,run_id,step_sequence),
    FOREIGN KEY (workspace_id,run_id) REFERENCES public.ai_runs(workspace_id,id) ON DELETE RESTRICT,
    CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CHECK ((status IN ('succeeded','failed','cancelled')) = (finished_at IS NOT NULL)),
    CHECK ((status IN ('succeeded','failed','cancelled')) = (reason_code IS NOT NULL)),
    CHECK (status NOT IN ('running','succeeded','failed') OR started_at IS NOT NULL),
    CHECK (status <> 'pending' OR started_at IS NULL),
    CHECK (status <> 'succeeded' OR reason_code='success'),
    CHECK (status <> 'cancelled' OR reason_code='cancelled'),
    CHECK (status <> 'failed' OR reason_code NOT IN ('success','cancelled')),
    CHECK (started_at IS NULL OR started_at >= created_at),
    CHECK (finished_at IS NULL OR finished_at >= COALESCE(started_at,created_at))
);

CREATE TABLE public.ai_context_sources (
    workspace_id uuid NOT NULL,
    run_id uuid NOT NULL,
    id uuid NOT NULL,
    source_sequence bigint NOT NULL CHECK (source_sequence > 0),
    source_scope text NOT NULL CHECK (source_scope IN ('shared','workspace')),
    source_workspace_id uuid,
    source_kind text NOT NULL CHECK (source_kind IN ('industry_reference','knowledge_record','operational_record')),
    source_id text NOT NULL CHECK (source_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
    observed_revision text CHECK (observed_revision ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
    sensitivity text NOT NULL CHECK (sensitivity IN ('public','workspace_private')),
    retrieved_at timestamptz NOT NULL,
    content_status text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id,id),
    UNIQUE (workspace_id,run_id,source_sequence),
    UNIQUE NULLS NOT DISTINCT (workspace_id,run_id,source_scope,source_kind,source_id,observed_revision),
    FOREIGN KEY (workspace_id,run_id) REFERENCES public.ai_runs(workspace_id,id) ON DELETE RESTRICT,
    CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CHECK ((source_scope='shared' AND source_workspace_id IS NULL AND source_kind='industry_reference'
            AND sensitivity='public' AND content_status='initial_foundation_requires_domain_review') OR
           (source_scope='workspace' AND source_workspace_id IS NOT NULL AND source_workspace_id=workspace_id
            AND source_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
            AND source_id <> '00000000-0000-0000-0000-000000000000' AND sensitivity='workspace_private'
            AND ((source_kind='knowledge_record' AND content_status='active_workspace_record_unreviewed') OR
                 (source_kind='operational_record' AND content_status='active_project_snapshot'))))
);

CREATE TABLE public.ai_run_events (
    workspace_id uuid NOT NULL,
    run_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    event_sequence bigint NOT NULL CHECK (event_sequence > 0),
    -- Only automatically emitted transition receipts are enabled here; other event kinds are deferred.
    event_kind text NOT NULL CHECK (event_kind='run_transition'),
    previous_state text,
    new_state text NOT NULL CHECK (new_state IN ('accepted','planning','awaiting_model','validating','completed','failed','cancelled','expired','denied')),
    state_version bigint NOT NULL CHECK (state_version > 0),
    actor_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    policy_version text NOT NULL CHECK (policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
    reason_code text NOT NULL CHECK (reason_code IN ('run_accepted','state_transition')),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id,id),
    UNIQUE (workspace_id,run_id,event_sequence),
    UNIQUE (workspace_id,run_id,state_version),
    FOREIGN KEY (workspace_id,run_id) REFERENCES public.ai_runs(workspace_id,id) ON DELETE RESTRICT,
    CHECK (event_sequence=state_version),
    CHECK ((state_version=1 AND previous_state IS NULL AND new_state='accepted' AND reason_code='run_accepted') OR
           (state_version>1 AND previous_state IS NOT NULL AND previous_state<>new_state AND reason_code='state_transition'))
);
CREATE INDEX ai_run_events_actor_fk ON public.ai_run_events(actor_user_id);

-- No SECURITY DEFINER; caller needs the appropriate read privileges. Missing/malformed identity denies.
-- Exact UUID text comparison avoids casting attacker-controlled GUCs. The trusted server must set
-- canonical lowercase UUIDs locally inside its authorized transaction. No arbitrary SQL access.
CREATE FUNCTION public.ai_actor_can_access(p_workspace uuid,p_owner uuid) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog AS $$
    SELECT COALESCE(p_workspace::text = current_setting('opossum.ai_workspace_id',true)
      AND p_owner::text = current_setting('opossum.ai_user_id',true)
      AND EXISTS (
          SELECT 1 FROM public.workspaces w
          JOIN public.workspace_members m ON m.workspace_id=w.id
          JOIN public.users u ON u.id=m.user_id
          JOIN public.user_sessions s ON s.user_id=u.id
          WHERE w.id=p_workspace AND u.id=p_owner AND w.status='active' AND m.status='active'
            AND u.status='active' AND s.id::text=current_setting('opossum.ai_session_id',true)
            AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      ),false);
$$;

-- Full AIO.1 transition map; the table disables the action/delegation states until reviewed.
CREATE FUNCTION public.ai_run_transition_allowed(p_from text,p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = pg_catalog AS $$
    SELECT CASE p_from
      WHEN 'accepted' THEN p_to IN ('planning','cancelled','denied','expired','failed')
      WHEN 'planning' THEN p_to IN ('awaiting_model','cancelled','denied','expired','failed')
      WHEN 'awaiting_model' THEN p_to IN ('validating','cancelled','expired','failed')
      WHEN 'validating' THEN p_to IN ('completed','awaiting_approval','cancelled','denied','expired','failed')
      WHEN 'awaiting_approval' THEN p_to IN ('executing','cancelled','denied','expired','failed')
      WHEN 'executing' THEN p_to IN ('completed','failed','reconciliation_required')
      WHEN 'reconciliation_required' THEN p_to IN ('completed','failed')
      ELSE false END;
$$;
CREATE FUNCTION public.ai_guard_no_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_IMMUTABLE_OR_PURGE_DISABLED';
END;
$$;
CREATE FUNCTION public.ai_guard_conversation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.lifecycle_status<>'active' OR NEW.row_version<>1 OR NEW.next_message_sequence<>1
           OR NEW.archived_at IS NOT NULL OR NEW.content_purge_after IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CONVERSATION_INITIAL_STATE';
        END IF;
        NEW.created_at:=clock_timestamp(); NEW.updated_at:=NEW.created_at;
        RETURN NEW;
    END IF;
    IF ROW(NEW.workspace_id,NEW.id,NEW.owner_user_id,NEW.created_at,NEW.retention_policy_version,NEW.content_purge_after)
       IS DISTINCT FROM ROW(OLD.workspace_id,OLD.id,OLD.owner_user_id,OLD.created_at,OLD.retention_policy_version,OLD.content_purge_after)
       OR NEW.row_version<>OLD.row_version+1 THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CONVERSATION_IDENTITY_OR_VERSION';
    END IF;
    IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status THEN
        IF NEW.next_message_sequence<>OLD.next_message_sequence OR
           (NEW.lifecycle_status='archived' AND EXISTS (SELECT 1 FROM public.ai_runs r
             WHERE r.workspace_id=OLD.workspace_id AND r.conversation_id=OLD.id AND r.terminal_at IS NULL)) THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_ARCHIVE_ACTIVE_RUN_OR_COUNTER';
        END IF;
        NEW.archived_at:=CASE WHEN NEW.lifecycle_status='archived' THEN clock_timestamp() ELSE NULL END;
    ELSIF OLD.lifecycle_status='active' AND NEW.next_message_sequence=OLD.next_message_sequence+1
        AND EXISTS (SELECT 1 FROM public.ai_messages m WHERE m.workspace_id=OLD.workspace_id
          AND m.conversation_id=OLD.id AND m.sequence_no=OLD.next_message_sequence) THEN
        NEW.archived_at:=OLD.archived_at;
    ELSE
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CONVERSATION_INVALID_UPDATE';
    END IF;
    NEW.updated_at:=clock_timestamp();
    RETURN NEW;
END;
$$;
CREATE FUNCTION public.ai_guard_message() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE c public.ai_conversations%ROWTYPE;
BEGIN
    IF TG_OP='UPDATE' THEN
        IF ROW(NEW.workspace_id,NEW.conversation_id,NEW.id,NEW.sequence_no,NEW.request_key,NEW.role,NEW.actor_user_id,NEW.created_at)
           IS DISTINCT FROM ROW(OLD.workspace_id,OLD.conversation_id,OLD.id,OLD.sequence_no,OLD.request_key,OLD.role,OLD.actor_user_id,OLD.created_at)
           OR OLD.content_state<>'present' OR NEW.content_state<>'redacted' THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_MESSAGE_IMMUTABLE_OR_INVALID_REDACTION';
        END IF;
    END IF;
    SELECT * INTO c FROM public.ai_conversations WHERE workspace_id=NEW.workspace_id AND id=NEW.conversation_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='AI_MESSAGE_PARENT_NOT_VISIBLE'; END IF;
    IF TG_OP='INSERT' THEN
        IF c.lifecycle_status<>'active' OR NEW.content_state<>'present' OR NEW.redacted_at IS NOT NULL
           OR NEW.sequence_no<>c.next_message_sequence OR (NEW.role='user' AND NEW.actor_user_id IS DISTINCT FROM c.owner_user_id) THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_MESSAGE_STATE_SEQUENCE_OR_ACTOR';
        END IF;
        NEW.created_at:=clock_timestamp();
    ELSE
        IF EXISTS(SELECT 1 FROM public.ai_runs r WHERE r.workspace_id=OLD.workspace_id AND r.conversation_id=OLD.conversation_id
            AND r.terminal_at IS NULL AND (r.input_message_id=OLD.id OR r.output_message_id=OLD.id)) THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_REDACTION_ACTIVE_RUN';
        END IF;
        NEW.redacted_at:=clock_timestamp();
    END IF;
    RETURN NEW;
END;
$$;
CREATE FUNCTION public.ai_advance_message_sequence() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    UPDATE public.ai_conversations SET next_message_sequence=next_message_sequence+1,row_version=row_version+1
    WHERE workspace_id=NEW.workspace_id AND id=NEW.conversation_id AND next_message_sequence=NEW.sequence_no;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_MESSAGE_SEQUENCE_CONFLICT'; END IF;
    RETURN NULL;
END;
$$;
CREATE FUNCTION public.ai_guard_message_content() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE m public.ai_messages%ROWTYPE;
BEGIN
    IF TG_OP='DELETE' THEN
        SELECT * INTO m FROM public.ai_messages WHERE workspace_id=OLD.workspace_id AND conversation_id=OLD.conversation_id AND id=OLD.message_id;
        IF NOT FOUND OR m.content_state<>'redacted' THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CONTENT_DELETE_WITHOUT_REDACTION';
        END IF;
        RETURN OLD;
    END IF;
    SELECT * INTO m FROM public.ai_messages WHERE workspace_id=NEW.workspace_id AND conversation_id=NEW.conversation_id AND id=NEW.message_id;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='AI_CONTENT_PARENT_NOT_VISIBLE'; END IF;
    IF m.content_state<>'present' OR octet_length(NEW.body) NOT BETWEEN 1 AND 64000 THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CONTENT_STATE_OR_SIZE';
    END IF;
    IF NEW.content_format='bounded_json' THEN PERFORM NEW.body::jsonb; END IF;
    NEW.created_at:=clock_timestamp();
    RETURN NEW;
END;
$$;
-- Deferred integrity: a present metadata row has exactly one body; a redacted row has none.
-- A visibility/context change cannot quietly bypass the check. Services must flush constraints
-- while the verified actor context is still installed in the transaction.
CREATE FUNCTION public.ai_check_message_content_pair() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE w uuid; c uuid; m uuid; message_state text; has_body boolean;
BEGIN
    IF TG_TABLE_NAME='ai_messages' THEN w:=NEW.workspace_id; c:=NEW.conversation_id; m:=NEW.id;
    ELSIF TG_OP='DELETE' THEN w:=OLD.workspace_id; c:=OLD.conversation_id; m:=OLD.message_id;
    ELSE w:=NEW.workspace_id; c:=NEW.conversation_id; m:=NEW.message_id; END IF;
    SELECT content_state INTO message_state FROM public.ai_messages WHERE workspace_id=w AND conversation_id=c AND id=m;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CONTENT_PAIR_PARENT_NOT_VISIBLE'; END IF;
    SELECT EXISTS(SELECT 1 FROM public.ai_message_contents WHERE workspace_id=w AND conversation_id=c AND message_id=m) INTO has_body;
    IF (message_state='present') IS DISTINCT FROM has_body THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CONTENT_PAIR_INTEGRITY';
    END IF;
    RETURN NULL;
END;
$$;
CREATE FUNCTION public.ai_guard_run() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE c public.ai_conversations%ROWTYPE; m public.ai_messages%ROWTYPE;
BEGIN
    SELECT * INTO c FROM public.ai_conversations WHERE workspace_id=NEW.workspace_id AND id=NEW.conversation_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='AI_RUN_PARENT_NOT_VISIBLE'; END IF;
    IF c.lifecycle_status<>'active' OR NEW.actor_user_id IS DISTINCT FROM c.owner_user_id THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_RUN_ARCHIVED_OR_ACTOR';
    END IF;
    IF TG_OP='INSERT' THEN
        IF NEW.state<>'accepted' OR NEW.state_version<>1 OR NEW.output_message_id IS NOT NULL
           OR num_nonnulls(NEW.registry_version,NEW.provider_id,NEW.model_id)<>0 OR NEW.terminal_at IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_RUN_INITIAL_STATE';
        END IF;
        SELECT * INTO m FROM public.ai_messages WHERE workspace_id=NEW.workspace_id AND conversation_id=NEW.conversation_id AND id=NEW.input_message_id;
        IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='AI_RUN_INPUT_NOT_VISIBLE'; END IF;
        IF m.role<>'user' OR m.actor_user_id IS DISTINCT FROM NEW.actor_user_id OR m.content_state<>'present' THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_RUN_INPUT_ROLE_OR_CONTENT';
        END IF;
        NEW.created_at:=clock_timestamp(); NEW.updated_at:=NEW.created_at;
        RETURN NEW;
    END IF;
    IF ROW(NEW.workspace_id,NEW.id,NEW.conversation_id,NEW.request_id,NEW.input_message_id,NEW.actor_user_id,NEW.task_kind,NEW.request_mode,NEW.policy_version,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.workspace_id,OLD.id,OLD.conversation_id,OLD.request_id,OLD.input_message_id,OLD.actor_user_id,OLD.task_kind,OLD.request_mode,OLD.policy_version,OLD.created_at)
       OR NEW.state_version<>OLD.state_version+1 OR NOT public.ai_run_transition_allowed(OLD.state,NEW.state) THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_RUN_IDENTITY_VERSION_OR_TRANSITION';
    END IF;
    IF ROW(NEW.registry_version,NEW.provider_id,NEW.model_id) IS DISTINCT FROM ROW(OLD.registry_version,OLD.provider_id,OLD.model_id)
       AND NOT (OLD.state='planning' AND NEW.state='awaiting_model' AND OLD.provider_id IS NULL) THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_RUN_ROUTING_IMMUTABLE';
    END IF;
    IF NEW.output_message_id IS NOT NULL THEN
        SELECT * INTO m FROM public.ai_messages WHERE workspace_id=NEW.workspace_id AND conversation_id=NEW.conversation_id AND id=NEW.output_message_id;
        IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='AI_RUN_OUTPUT_NOT_VISIBLE'; END IF;
        IF m.role<>'assistant' OR m.content_state<>'present' THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_RUN_OUTPUT_ROLE_OR_CONTENT';
        END IF;
    END IF;
    -- A terminal receipt must not leave pending/running step records.
    IF NEW.state IN ('completed','failed','cancelled','expired','denied') AND EXISTS (
       SELECT 1 FROM public.ai_run_steps s WHERE s.workspace_id=OLD.workspace_id AND s.run_id=OLD.id AND s.status IN ('pending','running')) THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_RUN_UNFINISHED_STEPS';
    END IF;
    NEW.updated_at:=clock_timestamp();
    NEW.terminal_at:=CASE WHEN NEW.state IN ('completed','failed','cancelled','expired','denied') THEN NEW.updated_at ELSE NULL END;
    RETURN NEW;
END;
$$;
CREATE FUNCTION public.ai_emit_run_event() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO public.ai_run_events(workspace_id,run_id,event_sequence,event_kind,previous_state,new_state,state_version,actor_user_id,policy_version,reason_code,occurred_at)
      VALUES(NEW.workspace_id,NEW.id,NEW.state_version,'run_transition',CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.state END,
             NEW.state,NEW.state_version,NEW.actor_user_id,NEW.policy_version,CASE WHEN TG_OP='INSERT' THEN 'run_accepted' ELSE 'state_transition' END,NEW.updated_at);
    RETURN NULL;
END;
$$;
CREATE FUNCTION public.ai_guard_run_event() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE r public.ai_runs%ROWTYPE; prior_state text;
BEGIN
    SELECT * INTO r FROM public.ai_runs WHERE workspace_id=NEW.workspace_id AND id=NEW.run_id;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='AI_EVENT_PARENT_NOT_VISIBLE'; END IF;
    IF NEW.state_version<>r.state_version OR NEW.new_state<>r.state OR NEW.actor_user_id<>r.actor_user_id OR NEW.policy_version<>r.policy_version
       OR NEW.occurred_at IS DISTINCT FROM r.updated_at THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_EVENT_RUN_BINDING';
    END IF;
    IF NEW.state_version>1 THEN
        SELECT new_state INTO prior_state FROM public.ai_run_events WHERE workspace_id=NEW.workspace_id AND run_id=NEW.run_id AND state_version=NEW.state_version-1;
        IF NOT FOUND OR NEW.previous_state IS DISTINCT FROM prior_state OR NOT public.ai_run_transition_allowed(prior_state,NEW.new_state) THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_EVENT_PREVIOUS_STATE';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE FUNCTION public.ai_lock_nonterminal_run(p_workspace uuid,p_run uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE parent_id uuid; terminal timestamptz; lifecycle text;
BEGIN
    SELECT conversation_id INTO parent_id FROM public.ai_runs WHERE workspace_id=p_workspace AND id=p_run;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23503', MESSAGE='AI_CHILD_RUN_NOT_VISIBLE'; END IF;
    SELECT lifecycle_status INTO lifecycle FROM public.ai_conversations WHERE workspace_id=p_workspace AND id=parent_id FOR UPDATE;
    IF NOT FOUND OR lifecycle<>'active' THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CHILD_CONVERSATION_NOT_ACTIVE'; END IF;
    SELECT terminal_at INTO terminal FROM public.ai_runs WHERE workspace_id=p_workspace AND id=p_run FOR UPDATE;
    IF NOT FOUND OR terminal IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_CHILD_RUN_TERMINAL'; END IF;
END;
$$;
CREATE FUNCTION public.ai_guard_run_step() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM public.ai_lock_nonterminal_run(NEW.workspace_id,NEW.run_id);
    IF TG_OP='INSERT' THEN
        IF NEW.status<>'pending' OR NEW.started_at IS NOT NULL OR NEW.finished_at IS NOT NULL OR NEW.reason_code IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_STEP_INITIAL_STATE';
        END IF;
        NEW.created_at:=clock_timestamp();
    ELSE
        IF ROW(NEW.workspace_id,NEW.run_id,NEW.id,NEW.step_sequence,NEW.step_kind,NEW.created_at)
           IS DISTINCT FROM ROW(OLD.workspace_id,OLD.run_id,OLD.id,OLD.step_sequence,OLD.step_kind,OLD.created_at)
           OR NOT ((OLD.status='pending' AND NEW.status IN ('running','cancelled')) OR
                   (OLD.status='running' AND NEW.status IN ('succeeded','failed','cancelled'))) THEN
            RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='AI_STEP_IDENTITY_OR_TRANSITION';
        END IF;
        NEW.started_at:=CASE WHEN NEW.status='running' THEN clock_timestamp() ELSE OLD.started_at END;
        NEW.finished_at:=CASE WHEN NEW.status IN ('succeeded','failed','cancelled') THEN clock_timestamp() ELSE NULL END;
    END IF;
    RETURN NEW;
END;
$$;
CREATE FUNCTION public.ai_guard_context_source() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM public.ai_lock_nonterminal_run(NEW.workspace_id,NEW.run_id);
    NEW.created_at:=clock_timestamp();
    RETURN NEW;
END;
$$;

CREATE TRIGGER ai_conversation_guard BEFORE INSERT OR UPDATE ON public.ai_conversations FOR EACH ROW EXECUTE FUNCTION public.ai_guard_conversation();
CREATE TRIGGER ai_message_guard BEFORE INSERT OR UPDATE ON public.ai_messages FOR EACH ROW EXECUTE FUNCTION public.ai_guard_message();
CREATE TRIGGER ai_message_sequence AFTER INSERT ON public.ai_messages FOR EACH ROW EXECUTE FUNCTION public.ai_advance_message_sequence();
CREATE TRIGGER ai_content_guard BEFORE INSERT OR DELETE ON public.ai_message_contents FOR EACH ROW EXECUTE FUNCTION public.ai_guard_message_content();
CREATE CONSTRAINT TRIGGER ai_message_content_pair AFTER INSERT OR UPDATE ON public.ai_messages DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ai_check_message_content_pair();
CREATE CONSTRAINT TRIGGER ai_content_message_pair AFTER INSERT OR DELETE ON public.ai_message_contents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ai_check_message_content_pair();
CREATE TRIGGER ai_run_guard BEFORE INSERT OR UPDATE ON public.ai_runs FOR EACH ROW EXECUTE FUNCTION public.ai_guard_run();
CREATE TRIGGER ai_run_emit_event AFTER INSERT OR UPDATE ON public.ai_runs FOR EACH ROW EXECUTE FUNCTION public.ai_emit_run_event();
CREATE TRIGGER ai_run_event_guard BEFORE INSERT ON public.ai_run_events FOR EACH ROW EXECUTE FUNCTION public.ai_guard_run_event();
CREATE TRIGGER ai_step_guard BEFORE INSERT OR UPDATE ON public.ai_run_steps FOR EACH ROW EXECUTE FUNCTION public.ai_guard_run_step();
CREATE TRIGGER ai_context_source_guard BEFORE INSERT ON public.ai_context_sources FOR EACH ROW EXECUTE FUNCTION public.ai_guard_context_source();

-- No content updates; redaction is the only permitted physical row deletion.
CREATE TRIGGER ai_no_mutation BEFORE DELETE ON public.ai_conversations FOR EACH ROW EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_truncate BEFORE TRUNCATE ON public.ai_conversations FOR EACH STATEMENT EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_mutation BEFORE DELETE ON public.ai_messages FOR EACH ROW EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_truncate BEFORE TRUNCATE ON public.ai_messages FOR EACH STATEMENT EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_mutation BEFORE UPDATE ON public.ai_message_contents FOR EACH ROW EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_truncate BEFORE TRUNCATE ON public.ai_message_contents FOR EACH STATEMENT EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_mutation BEFORE DELETE ON public.ai_runs FOR EACH ROW EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_truncate BEFORE TRUNCATE ON public.ai_runs FOR EACH STATEMENT EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_mutation BEFORE DELETE ON public.ai_run_steps FOR EACH ROW EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_truncate BEFORE TRUNCATE ON public.ai_run_steps FOR EACH STATEMENT EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_mutation BEFORE UPDATE OR DELETE ON public.ai_context_sources FOR EACH ROW EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_truncate BEFORE TRUNCATE ON public.ai_context_sources FOR EACH STATEMENT EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_mutation BEFORE UPDATE OR DELETE ON public.ai_run_events FOR EACH ROW EXECUTE FUNCTION public.ai_guard_no_mutation();
CREATE TRIGGER ai_no_truncate BEFORE TRUNCATE ON public.ai_run_events FOR EACH STATEMENT EXECUTE FUNCTION public.ai_guard_no_mutation();

-- Creator-only policy, inherited down the tenant-qualified relationship chain.
-- Both USING and WITH CHECK; no PUBLIC privileges or AI runtime grants are installed.
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_creator_scope ON public.ai_conversations FOR ALL TO PUBLIC USING (public.ai_actor_can_access(workspace_id,owner_user_id)) WITH CHECK (public.ai_actor_can_access(workspace_id,owner_user_id));
REVOKE ALL ON TABLE public.ai_conversations FROM PUBLIC;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_creator_scope ON public.ai_messages FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public.ai_conversations c WHERE c.workspace_id=ai_messages.workspace_id AND c.id=ai_messages.conversation_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.ai_conversations c WHERE c.workspace_id=ai_messages.workspace_id AND c.id=ai_messages.conversation_id));
REVOKE ALL ON TABLE public.ai_messages FROM PUBLIC;
ALTER TABLE public.ai_message_contents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_message_contents FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_creator_scope ON public.ai_message_contents FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public.ai_conversations c WHERE c.workspace_id=ai_message_contents.workspace_id AND c.id=ai_message_contents.conversation_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.ai_conversations c WHERE c.workspace_id=ai_message_contents.workspace_id AND c.id=ai_message_contents.conversation_id));
REVOKE ALL ON TABLE public.ai_message_contents FROM PUBLIC;
ALTER TABLE public.ai_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_creator_scope ON public.ai_runs FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public.ai_conversations c WHERE c.workspace_id=ai_runs.workspace_id AND c.id=ai_runs.conversation_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.ai_conversations c WHERE c.workspace_id=ai_runs.workspace_id AND c.id=ai_runs.conversation_id));
REVOKE ALL ON TABLE public.ai_runs FROM PUBLIC;
ALTER TABLE public.ai_run_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_run_steps FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_creator_scope ON public.ai_run_steps FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public.ai_runs r WHERE r.workspace_id=ai_run_steps.workspace_id AND r.id=ai_run_steps.run_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.ai_runs r WHERE r.workspace_id=ai_run_steps.workspace_id AND r.id=ai_run_steps.run_id));
REVOKE ALL ON TABLE public.ai_run_steps FROM PUBLIC;
ALTER TABLE public.ai_context_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_context_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_creator_scope ON public.ai_context_sources FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public.ai_runs r WHERE r.workspace_id=ai_context_sources.workspace_id AND r.id=ai_context_sources.run_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.ai_runs r WHERE r.workspace_id=ai_context_sources.workspace_id AND r.id=ai_context_sources.run_id));
REVOKE ALL ON TABLE public.ai_context_sources FROM PUBLIC;
ALTER TABLE public.ai_run_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_run_events FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_creator_scope ON public.ai_run_events FOR ALL TO PUBLIC USING (EXISTS (SELECT 1 FROM public.ai_runs r WHERE r.workspace_id=ai_run_events.workspace_id AND r.id=ai_run_events.run_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.ai_runs r WHERE r.workspace_id=ai_run_events.workspace_id AND r.id=ai_run_events.run_id));
REVOKE ALL ON TABLE public.ai_run_events FROM PUBLIC;

-- Future least-privilege role and function grants require a separate reviewed installation.
REVOKE ALL ON FUNCTION public.ai_actor_can_access(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_run_transition_allowed(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_guard_no_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_guard_conversation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_guard_message() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_advance_message_sequence() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_guard_message_content() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_check_message_content_pair() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_guard_run() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_emit_run_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_guard_run_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_lock_nonterminal_run(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_guard_run_step() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_guard_context_source() FROM PUBLIC;
