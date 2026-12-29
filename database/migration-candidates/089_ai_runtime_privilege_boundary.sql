-- AIO.13B candidate ONLY. Not an active migration. Provisioned role names are
-- validated and rendered by the isolated rehearsal harness; runner owns transaction.
-- No real provider dispatch, metering writes, approval issuance, or production grants.
DO $$
BEGIN
 IF current_database() !~ '^opossum_aio13b_db_[0-9a-f]{12}$'
 OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 OR NOT EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)='opossum_dev_user')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='@DEFINER@' AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls)
 OR EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname='@DEFINER@')
 THEN RAISE EXCEPTION 'AI_RUNTIME_CANDIDATE_TARGET_DENIED' USING ERRCODE='42501'; END IF;
END $$;
SET LOCAL ROLE opossum_dev_user;
CREATE SCHEMA ai_runtime;
REVOKE ALL ON SCHEMA ai_runtime FROM PUBLIC;
-- PUBLIC grants cannot be negated with a per-login REVOKE. In this disposable
-- database only, isolate the API schema from existing public-schema functions.
REVOKE USAGE,CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO @DEFINER@;
GRANT USAGE,CREATE ON SCHEMA ai_runtime TO @DEFINER@;

CREATE TABLE ai_runtime.bindings (
 role_oid oid PRIMARY KEY, role_name name NOT NULL UNIQUE,
 workspace_id uuid NOT NULL REFERENCES public.ai_job_queues(workspace_id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN ('application','worker')),
 worker_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 FOREIGN KEY(workspace_id,worker_id) REFERENCES public.ai_job_workers(workspace_id,worker_id) ON DELETE RESTRICT,
 UNIQUE(workspace_id,worker_id),
 CHECK((kind='worker')=(worker_id IS NOT NULL)),
 CHECK(isfinite(created_at) AND isfinite(expires_at) AND created_at<expires_at AND expires_at<=created_at+interval '24 hours'),
 CHECK(revoked_at IS NULL OR revoked_at>=created_at)
);
ALTER TABLE ai_runtime.bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_runtime.bindings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ai_runtime.bindings FROM PUBLIC;
CREATE POLICY owner_registry ON ai_runtime.bindings FOR ALL TO opossum_dev_user USING(true) WITH CHECK(true);
CREATE POLICY executor_binding ON ai_runtime.bindings FOR ALL TO @DEFINER@
 USING(role_name=session_user AND role_oid=to_regrole(session_user::text)::oid)
 WITH CHECK(role_name=session_user AND role_oid=to_regrole(session_user::text)::oid);
GRANT SELECT ON ai_runtime.bindings TO @DEFINER@;
-- UPDATE on one column is needed for FOR SHARE; executor never issues UPDATE
-- against this registry, nor against the four core authorization tables.
GRANT UPDATE(revoked_at) ON ai_runtime.bindings TO @DEFINER@;

CREATE FUNCTION ai_runtime.binding_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'AI_RUNTIME_BINDING_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF (NEW.role_oid,NEW.role_name,NEW.workspace_id,NEW.kind,NEW.worker_id,NEW.created_at,NEW.expires_at) IS DISTINCT FROM
 (OLD.role_oid,OLD.role_name,OLD.workspace_id,OLD.kind,OLD.worker_id,OLD.created_at,OLD.expires_at)
 OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revoked_at>clock_timestamp()
 THEN RAISE EXCEPTION 'AI_RUNTIME_BINDING_IMMUTABLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER binding_immutable BEFORE UPDATE OR DELETE ON ai_runtime.bindings FOR EACH ROW EXECUTE FUNCTION ai_runtime.binding_guard();
CREATE TRIGGER binding_no_truncate BEFORE TRUNCATE ON ai_runtime.bindings FOR EACH STATEMENT EXECUTE FUNCTION ai_runtime.binding_guard();

-- Invoker helpers are private. The actual authenticated database login is
-- session_user, not a caller-set GUC, argument, current_user or SET ROLE identity.
CREATE FUNCTION ai_runtime.in_scope(p_w uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM ai_runtime.bindings b
 WHERE b.role_name=session_user AND b.role_oid=to_regrole(session_user::text)::oid
 AND b.workspace_id=p_w AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp())
$$;
CREATE FUNCTION ai_runtime.require_binding(p_kind text) RETURNS ai_runtime.bindings
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings;
BEGIN
 IF current_database() !~ '^opossum_aio13b_db_[0-9a-f]{12}$'
 OR NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname=session_user AND r.rolcanlogin AND NOT r.rolinherit
  AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication AND NOT r.rolbypassrls)
 OR EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=to_regrole(session_user::text)::oid OR m.roleid=to_regrole(session_user::text)::oid)
 THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM ai_runtime.bindings WHERE role_name=session_user AND role_oid=to_regrole(session_user::text)::oid
 AND kind=p_kind AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
 RETURN b;
END $$;
CREATE FUNCTION ai_runtime.require_actor(p_w uuid,p_s uuid,p_digest text) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid;
BEGIN
 IF p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$' OR p_s IS NULL
 THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT u.id INTO actor FROM public.user_sessions s
 JOIN public.users u ON u.id=s.user_id
 JOIN public.workspace_members m ON m.user_id=u.id
 JOIN public.workspaces w ON w.id=m.workspace_id
 WHERE s.id=p_s AND s.token_hash=p_digest AND w.id=p_w AND w.status='active' AND u.status='active' AND m.status='active'
 AND m.role IN ('owner','admin') AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND w.slug='aio13b-'||w.id::text AND u.email=u.id::text||'@aio13b.invalid'
 FOR SHARE OF w,m,u,s;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
 RETURN actor;
END $$;
CREATE FUNCTION ai_runtime.require_worker(b ai_runtime.bindings) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.workspaces WHERE id=b.workspace_id AND status='active' AND slug='aio13b-'||id::text FOR SHARE;
 IF NOT FOUND OR NOT public.ai_job_worker(b.workspace_id,b.worker_id)
 THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
END $$;
-- Existing forced RLS stays enabled. Executor can see only its bound workspace.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['ai_job_queues','ai_job_workers','ai_jobs','ai_job_events','ai_meter_accounts','ai_meter_periods','ai_meter_attempts'] LOOP
  EXECUTE format('CREATE POLICY runtime_executor_scope ON public.%I FOR ALL TO @DEFINER@ USING (ai_runtime.in_scope(workspace_id)) WITH CHECK (ai_runtime.in_scope(workspace_id))',t);
 END LOOP;
END $$;
GRANT SELECT(id,status,slug),UPDATE(status) ON public.workspaces TO @DEFINER@;
GRANT SELECT(id,status,email),UPDATE(status) ON public.users TO @DEFINER@;
GRANT SELECT(workspace_id,user_id,status,role),UPDATE(status) ON public.workspace_members TO @DEFINER@;
GRANT SELECT(id,user_id,token_hash,expires_at,revoked_at),UPDATE(revoked_at) ON public.user_sessions TO @DEFINER@;
GRANT SELECT(workspace_id),UPDATE(workspace_id) ON public.ai_job_queues TO @DEFINER@;
GRANT SELECT(workspace_id,worker_id,expires_at,revoked_at),UPDATE(revoked_at) ON public.ai_job_workers TO @DEFINER@;
GRANT SELECT ON public.ai_jobs TO @DEFINER@;
GRANT INSERT(workspace_id,job_id,creator_id,initiating_session_id,fixture,created_at,not_before,deadline_at,available_at),
 UPDATE(status,reason,revision,worker_id,lease_id,lease_expires_at,available_at,attempts,fence,result,cancel_requested,reviewer_id,delegation_revoked_at)
 ON public.ai_jobs TO @DEFINER@;
GRANT INSERT(workspace_id,job_id,revision,previous_status,new_status,attempts,fence,worker_id,lease_id,reason,cancel_requested,reviewer_id)
 ON public.ai_job_events TO @DEFINER@;
GRANT SELECT(workspace_id),UPDATE(workspace_id) ON public.ai_meter_accounts TO @DEFINER@;
GRANT SELECT(workspace_id,period_id,currency,limit_microunits) ON public.ai_meter_periods TO @DEFINER@;
GRANT SELECT(workspace_id,period_id,attempt_id,held_microunits,settled_microunits,overrun,status) ON public.ai_meter_attempts TO @DEFINER@;
GRANT EXECUTE ON FUNCTION public.ai_job_lock(uuid),public.ai_job_actor(uuid,uuid,uuid,boolean),public.ai_job_worker(uuid,uuid),
 public.ai_job_enqueue(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz),public.ai_job_maintain(uuid,uuid),
 public.ai_job_claim(uuid,uuid),public.ai_job_advance(uuid,uuid,uuid,uuid,integer,text),
 public.ai_job_review(uuid,uuid,uuid,uuid,bigint,text),public.ai_meter_lock(uuid),public.ai_meter_report(uuid,uuid,uuid,uuid)
 TO @DEFINER@;

-- Public API: exactly six typed functions. No SQL text, provider input, arbitrary
-- worker identity, hidden session hash/receipt, or general approval API.
CREATE FUNCTION ai_runtime.app_enqueue(p_w uuid,p_s uuid,p_digest text,p_id uuid,p_fixture text,p_not_before timestamptz,p_deadline timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; actor uuid; j public.ai_jobs;
BEGIN
 b:=ai_runtime.require_binding('application');
 IF b.workspace_id IS DISTINCT FROM p_w THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM public.ai_job_lock(b.workspace_id);
 actor:=ai_runtime.require_actor(b.workspace_id,p_s,p_digest);
 j:=public.ai_job_enqueue(b.workspace_id,actor,p_s,p_id,p_fixture,p_not_before,p_deadline);
 RETURN jsonb_build_object('jobId',j.job_id,'status',j.status,'revision',j.revision::text);
END $$;
CREATE FUNCTION ai_runtime.app_cancel(p_w uuid,p_s uuid,p_digest text,p_id uuid,p_revision bigint,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; actor uuid; j public.ai_jobs;
BEGIN
 b:=ai_runtime.require_binding('application');
 IF b.workspace_id IS DISTINCT FROM p_w OR p_action IS NULL OR p_action NOT IN ('cancel','revoke')
 THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM public.ai_job_lock(b.workspace_id);
 actor:=ai_runtime.require_actor(b.workspace_id,p_s,p_digest);
 j:=public.ai_job_review(b.workspace_id,actor,p_s,p_id,p_revision,p_action);
 RETURN jsonb_build_object('jobId',j.job_id,'status',j.status,'revision',j.revision::text);
END $$;
CREATE FUNCTION ai_runtime.app_meter_report(p_w uuid,p_s uuid,p_digest text,p_period uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; actor uuid; report jsonb;
BEGIN
 b:=ai_runtime.require_binding('application');
 IF b.workspace_id IS DISTINCT FROM p_w THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM public.ai_meter_lock(b.workspace_id);
 actor:=ai_runtime.require_actor(b.workspace_id,p_s,p_digest);
 SELECT jsonb_build_object('currency',r.currency,'limitMicrounits',r.limit_microunits::text,'heldMicrounits',r.held_microunits::text,
 'settledMicrounits',r.settled_microunits::text,'availableMicrounits',r.available_microunits::text,'overageMicrounits',r.overage_microunits::text,
 'blocked',r.blocked,'attemptCount',r.attempt_count::text,'unresolvedCount',r.unresolved_count::text) INTO report
 FROM public.ai_meter_report(b.workspace_id,actor,p_s,p_period) r;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_RUNTIME_AUTHORIZATION_DENIED' USING ERRCODE='42501'; END IF;
 RETURN report;
END $$;
CREATE FUNCTION ai_runtime.worker_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; j public.ai_jobs;
BEGIN
 b:=ai_runtime.require_binding('worker');
 PERFORM public.ai_job_lock(b.workspace_id);
 PERFORM ai_runtime.require_worker(b);
 j:=public.ai_job_claim(b.workspace_id,b.worker_id);
 IF j.job_id IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('jobId',j.job_id,'status',j.status,'revision',j.revision::text,'leaseId',j.lease_id,'fence',j.fence);
END $$;
CREATE FUNCTION ai_runtime.worker_advance(p_id uuid,p_lease uuid,p_fence integer,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; j public.ai_jobs;
BEGIN
 b:=ai_runtime.require_binding('worker');
 PERFORM public.ai_job_lock(b.workspace_id);
 PERFORM ai_runtime.require_worker(b);
 j:=public.ai_job_advance(b.workspace_id,b.worker_id,p_id,p_lease,p_fence,p_action);
 RETURN jsonb_build_object('jobId',j.job_id,'status',j.status,'revision',j.revision::text,'leaseId',j.lease_id,'fence',j.fence);
END $$;
CREATE FUNCTION ai_runtime.worker_maintain() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings;
BEGIN
 b:=ai_runtime.require_binding('worker');
 PERFORM public.ai_job_lock(b.workspace_id);
 PERFORM ai_runtime.require_worker(b);
 RETURN public.ai_job_maintain(b.workspace_id,b.worker_id);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ai_runtime FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai_runtime.in_scope(uuid),ai_runtime.require_binding(text),ai_runtime.require_actor(uuid,uuid,text),
 ai_runtime.require_worker(ai_runtime.bindings) TO @DEFINER@;
RESET ROLE;
ALTER FUNCTION ai_runtime.app_enqueue(uuid,uuid,text,uuid,text,timestamptz,timestamptz) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.app_cancel(uuid,uuid,text,uuid,bigint,text) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.app_meter_report(uuid,uuid,text,uuid) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.worker_claim() OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.worker_advance(uuid,uuid,integer,text) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.worker_maintain() OWNER TO @DEFINER@;
REVOKE CREATE ON SCHEMA ai_runtime FROM @DEFINER@;
-- Login-role grants and bindings are performed explicitly by the administrator,
-- after verifying cluster role identity; never grant membership in the executor.
