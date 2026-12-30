-- Candidate, not active. Render only by reviewed installer; no PUBLIC grants or
-- changes to core schema ACLs. A single explicitly provisioned local probe per workspace.
DO $guard$
BEGIN
 IF current_database() <> '@DATABASE@' OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='@EXECUTOR@' AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls)
 OR EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname='@EXECUTOR@')
 THEN RAISE EXCEPTION 'operational_target_denied' USING ERRCODE='42501'; END IF;
END $guard$;
SET LOCAL ROLE opossum_dev_user;
CREATE SCHEMA ai_operational;
REVOKE ALL ON SCHEMA ai_operational FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO @EXECUTOR@;
GRANT USAGE,CREATE ON SCHEMA ai_operational TO @EXECUTOR@;
CREATE TABLE ai_operational.lanes(
 workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE RESTRICT,
 period_id uuid NOT NULL,
 app_role name NOT NULL UNIQUE, app_oid oid NOT NULL UNIQUE,
 worker_role name NOT NULL UNIQUE, worker_oid oid NOT NULL UNIQUE,
 enabled boolean NOT NULL DEFAULT false,
 expires_at timestamptz NOT NULL,
 CHECK(app_role<>worker_role AND app_oid<>worker_oid),
 CHECK(isfinite(expires_at)),
 FOREIGN KEY(workspace_id,period_id) REFERENCES public.ai_meter_periods(workspace_id,period_id) ON DELETE RESTRICT
);
CREATE TABLE ai_operational.probes(
 workspace_id uuid PRIMARY KEY REFERENCES ai_operational.lanes(workspace_id) ON DELETE RESTRICT,
 probe_id uuid NOT NULL UNIQUE, creator_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 creator_session uuid NOT NULL, created_at timestamptz NOT NULL,
 proposal_expires_at timestamptz NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint~'^[a-f0-9]{64}$'),
 request_id uuid NOT NULL UNIQUE, run_id uuid NOT NULL UNIQUE, attempt_id uuid NOT NULL UNIQUE,
 receipt_id uuid NOT NULL UNIQUE,
 approver_id uuid REFERENCES public.users(id) ON DELETE RESTRICT, approver_session uuid,
 approved_at timestamptz, approval_expires_at timestamptz,
 state text NOT NULL DEFAULT 'proposed' CHECK(state IN ('proposed','approved','denied','inflight','settled','reconciliation_required','cancelled')),
 ticket uuid UNIQUE, began_at timestamptz, deadline_at timestamptz, dispatch_at timestamptz, finished_at timestamptz,
 CHECK(approver_id IS NULL OR approver_id<>creator_id),
 CHECK(proposal_expires_at=created_at+interval '3 minutes'),
 CHECK((ticket IS NULL)=(began_at IS NULL) AND (ticket IS NULL)=(deadline_at IS NULL)),
 CHECK((approver_id IS NULL)=(approver_session IS NULL)),
 CHECK((approved_at IS NULL)=(approval_expires_at IS NULL)),
 CHECK(state NOT IN ('approved','inflight','settled','reconciliation_required') OR (approver_id IS NOT NULL AND approved_at IS NOT NULL)),
 CHECK(state NOT IN ('inflight','settled','reconciliation_required') OR ticket IS NOT NULL)
);
ALTER TABLE ai_operational.lanes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_operational.lanes FORCE ROW LEVEL SECURITY;
ALTER TABLE ai_operational.probes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_operational.probes FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_lane ON ai_operational.lanes TO opossum_dev_user USING(true) WITH CHECK(true);
CREATE POLICY owner_probe ON ai_operational.probes TO opossum_dev_user USING(true) WITH CHECK(true);
CREATE POLICY executor_lane ON ai_operational.lanes TO @EXECUTOR@
 USING((app_role=session_user AND app_oid=to_regrole(session_user::text)::oid) OR (worker_role=session_user AND worker_oid=to_regrole(session_user::text)::oid));
GRANT SELECT,UPDATE(enabled) ON ai_operational.lanes TO @EXECUTOR@;
CREATE FUNCTION ai_operational.in_scope(p_w uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM ai_operational.lanes l WHERE l.workspace_id=p_w)
$$;
CREATE POLICY executor_probe ON ai_operational.probes TO @EXECUTOR@ USING(ai_operational.in_scope(workspace_id)) WITH CHECK(ai_operational.in_scope(workspace_id));
GRANT SELECT,INSERT ON ai_operational.probes TO @EXECUTOR@;
GRANT UPDATE(approver_id,approver_session,approved_at,approval_expires_at,state,ticket,began_at,deadline_at,dispatch_at,finished_at) ON ai_operational.probes TO @EXECUTOR@;
CREATE FUNCTION ai_operational.immutable() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'operational_history_immutable' USING ERRCODE='23514';
END $$;
CREATE FUNCTION ai_operational.lane_immutable() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP<>'UPDATE' OR (NEW.workspace_id,NEW.period_id,NEW.app_role,NEW.app_oid,NEW.worker_role,NEW.worker_oid,NEW.expires_at)
 IS DISTINCT FROM (OLD.workspace_id,OLD.period_id,OLD.app_role,OLD.app_oid,OLD.worker_role,OLD.worker_oid,OLD.expires_at)
 THEN RAISE EXCEPTION 'operational_lane_identity_immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER lane_immutable BEFORE UPDATE OR DELETE ON ai_operational.lanes FOR EACH ROW EXECUTE FUNCTION ai_operational.lane_immutable();
CREATE TRIGGER no_lane_truncate BEFORE TRUNCATE ON ai_operational.lanes FOR EACH STATEMENT EXECUTE FUNCTION ai_operational.immutable();
CREATE FUNCTION ai_operational.probe_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF (NEW.workspace_id,NEW.probe_id,NEW.creator_id,NEW.creator_session,NEW.created_at,NEW.proposal_expires_at,NEW.fingerprint,NEW.request_id,NEW.run_id,NEW.attempt_id,NEW.receipt_id)
 IS DISTINCT FROM (OLD.workspace_id,OLD.probe_id,OLD.creator_id,OLD.creator_session,OLD.created_at,OLD.proposal_expires_at,OLD.fingerprint,OLD.request_id,OLD.run_id,OLD.attempt_id,OLD.receipt_id)
 OR (OLD.approver_id IS NOT NULL AND (NEW.approver_id,NEW.approver_session,NEW.approved_at,NEW.approval_expires_at) IS DISTINCT FROM (OLD.approver_id,OLD.approver_session,OLD.approved_at,OLD.approval_expires_at))
 OR (OLD.ticket IS NOT NULL AND (NEW.ticket,NEW.began_at,NEW.deadline_at) IS DISTINCT FROM (OLD.ticket,OLD.began_at,OLD.deadline_at))
 OR (OLD.dispatch_at IS NOT NULL AND NEW.dispatch_at IS DISTINCT FROM OLD.dispatch_at)
 OR NOT (CASE OLD.state WHEN 'proposed' THEN NEW.state IN ('approved','denied')
 WHEN 'approved' THEN NEW.state IN ('inflight','cancelled')
 WHEN 'inflight' THEN NEW.state IN ('settled','reconciliation_required') OR (NEW.state='inflight' AND OLD.dispatch_at IS NULL AND NEW.dispatch_at IS NOT NULL)
 ELSE false END)
 THEN RAISE EXCEPTION 'operational_probe_transition_denied' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER probe_guard BEFORE UPDATE ON ai_operational.probes FOR EACH ROW EXECUTE FUNCTION ai_operational.probe_guard();
CREATE TRIGGER no_probe_delete BEFORE DELETE ON ai_operational.probes FOR EACH ROW EXECUTE FUNCTION ai_operational.immutable();
CREATE TRIGGER no_probe_truncate BEFORE TRUNCATE ON ai_operational.probes FOR EACH STATEMENT EXECUTE FUNCTION ai_operational.immutable();
DO $policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['ai_meter_accounts','ai_meter_periods','ai_meter_rates','ai_meter_requests','ai_meter_attempts','ai_meter_events'] LOOP
  EXECUTE format('CREATE POLICY operational_scope ON public.%I TO @EXECUTOR@ USING(ai_operational.in_scope(workspace_id)) WITH CHECK(ai_operational.in_scope(workspace_id))',t);
 END LOOP;
END $policies$;
-- Locks in the existing actor and accounting functions require these narrowly
-- scoped column privileges. The executor cannot log in, nor can either caller SET ROLE.
GRANT SELECT(id,status),UPDATE(status) ON public.workspaces TO @EXECUTOR@;
GRANT SELECT(id,status),UPDATE(status) ON public.users TO @EXECUTOR@;
GRANT SELECT(workspace_id,user_id,status,role),UPDATE(status) ON public.workspace_members TO @EXECUTOR@;
GRANT SELECT(id,user_id,token_hash,expires_at,revoked_at),UPDATE(revoked_at) ON public.user_sessions TO @EXECUTOR@;
GRANT SELECT(workspace_id),UPDATE(workspace_id) ON public.ai_meter_accounts TO @EXECUTOR@;
GRANT SELECT ON public.ai_meter_periods,public.ai_meter_rates,public.ai_meter_requests,public.ai_meter_attempts,public.ai_meter_events TO @EXECUTOR@;
GRANT INSERT(workspace_id,request_id,run_id,period_id,currency,creator_id,initiating_session_id,policy_version,request_fingerprint,input_max,output_max,request_limit,max_fallbacks) ON public.ai_meter_requests TO @EXECUTOR@;
GRANT INSERT(workspace_id,attempt_id,request_id,period_id,currency,registry_version,provider_id,model_id,price_version,attempt_no,reserved_at,expires_at,reserved_microunits,held_microunits),
 UPDATE(status,held_microunits,settled_microunits,revision,usage_state,input_tokens,output_tokens,disposition,outcome,failure,overrun,reviewer_id,last_receipt_id,last_receipt_payload) ON public.ai_meter_attempts TO @EXECUTOR@;
GRANT INSERT(workspace_id,attempt_id,revision,prior_status,status,held_microunits,settled_microunits,overrun,usage_state,input_tokens,output_tokens,disposition,outcome,failure,reviewer_id,receipt_id,receipt_payload) ON public.ai_meter_events TO @EXECUTOR@;
GRANT EXECUTE ON FUNCTION public.ai_job_actor(uuid,uuid,uuid,boolean),public.ai_meter_lock(uuid),public.ai_meter_cost(integer,integer,bigint,bigint),
 public.ai_meter_reserve(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,integer,integer,bigint,integer),
 public.ai_meter_transition(uuid,uuid,uuid,uuid,bigint,text),
 public.ai_meter_receipt(uuid,uuid,uuid,uuid,bigint,uuid,text,text,integer,integer,text,text,text) TO @EXECUTOR@;

CREATE FUNCTION ai_operational.lane(p_kind text,p_active boolean) RETURNS ai_operational.lanes
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_operational.lanes;
BEGIN
 IF current_database()<>'@DATABASE@' OR NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname=session_user AND r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication AND NOT r.rolbypassrls)
 OR EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=to_regrole(session_user::text)::oid OR m.roleid=to_regrole(session_user::text)::oid)
 THEN RAISE EXCEPTION 'operational_role_denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO l FROM ai_operational.lanes WHERE
 ((p_kind='app' AND app_role=session_user AND app_oid=to_regrole(session_user::text)::oid)
 OR (p_kind='worker' AND worker_role=session_user AND worker_oid=to_regrole(session_user::text)::oid))
 FOR UPDATE;
 IF NOT FOUND OR (p_active AND (NOT l.enabled OR l.expires_at<=clock_timestamp())) THEN RAISE EXCEPTION 'operational_lane_denied' USING ERRCODE='42501'; END IF;
 RETURN l;
END $$;
CREATE FUNCTION ai_operational.actor(p_w uuid,p_s uuid,p_h text,p_owner boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a uuid;
BEGIN
 IF p_h IS NULL OR p_h !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'operational_actor_denied' USING ERRCODE='42501'; END IF;
 SELECT s.user_id INTO a FROM public.user_sessions s WHERE s.id=p_s AND s.token_hash=p_h FOR SHARE;
 IF a IS NULL OR NOT public.ai_job_actor(p_w,a,p_s,p_owner) THEN RAISE EXCEPTION 'operational_actor_denied' USING ERRCODE='42501'; END IF;
 RETURN a;
END $$;
CREATE FUNCTION ai_operational.projection(p ai_operational.probes) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('probeId',p.probe_id,'state',p.state,'provider','ollama','model','qwen2.5-coder:7b','syntheticOnly',true,'providerTokenCostMicrounits','0')
$$;
CREATE FUNCTION ai_operational.propose(p_w uuid,p_s uuid,p_h text,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_operational.lanes; p ai_operational.probes; a uuid; n timestamptz;
BEGIN
 l:=ai_operational.lane('app',true);
 IF p_w IS DISTINCT FROM l.workspace_id OR p_id IS NULL THEN RAISE EXCEPTION 'operational_scope_denied' USING ERRCODE='42501'; END IF;
 a:=ai_operational.actor(p_w,p_s,p_h,false);
 SELECT * INTO p FROM ai_operational.probes WHERE workspace_id=p_w;
 IF FOUND THEN
  IF (p.probe_id,p.creator_id,p.creator_session) IS DISTINCT FROM (p_id,a,p_s) THEN RAISE EXCEPTION 'operational_one_probe_limit' USING ERRCODE='23505'; END IF;
  RETURN ai_operational.projection(p);
 END IF;
 n:=clock_timestamp();
 INSERT INTO ai_operational.probes(workspace_id,probe_id,creator_id,creator_session,created_at,proposal_expires_at,fingerprint,request_id,run_id,attempt_id,receipt_id)
 VALUES(p_w,p_id,a,p_s,n,n+interval '3 minutes',encode(sha256(convert_to(jsonb_build_array(p_w,p_id,a,p_s,l.period_id,'ollama','qwen2.5-coder:7b','dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364','synthetic-arithmetic-v1',1024,512,0)::text,'UTF8')),'hex'),
 gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) RETURNING * INTO p;
 RETURN ai_operational.projection(p);
END $$;
CREATE FUNCTION ai_operational.decide(p_w uuid,p_s uuid,p_h text,p_id uuid,p_approve boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_operational.lanes; p ai_operational.probes; a uuid; n timestamptz;
BEGIN
 l:=ai_operational.lane('app',true);
 IF p_w IS DISTINCT FROM l.workspace_id OR p_approve IS NULL THEN RAISE EXCEPTION 'operational_scope_denied' USING ERRCODE='42501'; END IF;
 a:=ai_operational.actor(p_w,p_s,p_h,true);
 SELECT * INTO p FROM ai_operational.probes WHERE workspace_id=p_w AND probe_id=p_id;
 n:=clock_timestamp();
 IF NOT FOUND OR p.state<>'proposed' OR a=p.creator_id OR n>=p.proposal_expires_at OR NOT public.ai_job_actor(p_w,p.creator_id,p.creator_session,false)
 THEN RAISE EXCEPTION 'operational_approval_denied' USING ERRCODE='42501'; END IF;
 UPDATE ai_operational.probes SET approver_id=a,approver_session=p_s,approved_at=CASE WHEN p_approve THEN n END,
 approval_expires_at=CASE WHEN p_approve THEN n+interval '90 seconds' END,state=CASE WHEN p_approve THEN 'approved' ELSE 'denied' END
 WHERE workspace_id=p_w RETURNING * INTO p;
 RETURN ai_operational.projection(p);
END $$;
CREATE FUNCTION ai_operational.begin_probe() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_operational.lanes; p ai_operational.probes; a public.ai_meter_attempts; n timestamptz;
BEGIN
 l:=ai_operational.lane('worker',true);
 PERFORM public.ai_meter_lock(l.workspace_id);
 SELECT * INTO p FROM ai_operational.probes WHERE workspace_id=l.workspace_id;
 IF NOT FOUND OR p.state<>'approved' THEN RETURN NULL; END IF;
 n:=clock_timestamp();
 IF p.approval_expires_at<=n OR NOT public.ai_job_actor(p.workspace_id,p.creator_id,p.creator_session,false)
 OR NOT public.ai_job_actor(p.workspace_id,p.approver_id,p.approver_session,true) THEN
  UPDATE ai_operational.probes SET state='cancelled',finished_at=n WHERE workspace_id=l.workspace_id;
  RETURN NULL;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ai_meter_rates WHERE workspace_id=l.workspace_id AND registry_version='aio14-local-v1' AND provider_id='ollama' AND model_id='qwen2.5-coder:7b' AND price_version='local-provider-token-charge-zero' AND currency='USD' AND input_rate=0 AND output_rate=0)
 THEN RAISE EXCEPTION 'operational_price_denied' USING ERRCODE='42501'; END IF;
 a:=public.ai_meter_reserve(p.workspace_id,p.creator_id,p.creator_session,l.period_id,p.request_id,p.run_id,p.attempt_id,
 'aio14-local-v1','ollama','qwen2.5-coder:7b','local-provider-token-charge-zero','USD','aio14-local-v1',p.fingerprint,1024,512,0,0);
 IF a.status<>'reserved' OR a.revision<>1 OR a.reserved_microunits<>0 THEN RAISE EXCEPTION 'operational_meter_denied' USING ERRCODE='42501'; END IF;
 a:=public.ai_meter_transition(p.workspace_id,p.creator_id,p.creator_session,p.attempt_id,1,'begin');
 IF a.status<>'inflight' OR a.revision<>2 THEN RAISE EXCEPTION 'operational_meter_denied' USING ERRCODE='42501'; END IF;
 UPDATE ai_operational.probes SET state='inflight',ticket=gen_random_uuid(),began_at=n,deadline_at=least(a.expires_at,n+interval '75 seconds',p.approval_expires_at,l.expires_at)
 WHERE workspace_id=l.workspace_id RETURNING * INTO p;
 RETURN jsonb_build_object('probeId',p.probe_id,'ticket',p.ticket,'deadlineAt',p.deadline_at,'provider','ollama','model','qwen2.5-coder:7b','syntheticOnly',true);
END $$;
CREATE FUNCTION ai_operational.dispatch_permit(p_id uuid,p_ticket uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_operational.lanes; p ai_operational.probes;
BEGIN
 l:=ai_operational.lane('worker',true);
 PERFORM public.ai_meter_lock(l.workspace_id);
 SELECT * INTO p FROM ai_operational.probes WHERE workspace_id=l.workspace_id AND probe_id=p_id AND ticket=p_ticket;
 IF NOT FOUND OR p.state<>'inflight' OR p.dispatch_at IS NOT NULL OR clock_timestamp()+interval '5 seconds'>=p.deadline_at
 OR NOT public.ai_job_actor(p.workspace_id,p.creator_id,p.creator_session,false)
 OR NOT public.ai_job_actor(p.workspace_id,p.approver_id,p.approver_session,true)
 THEN RETURN false; END IF;
 UPDATE ai_operational.probes SET dispatch_at=clock_timestamp() WHERE workspace_id=l.workspace_id;
 RETURN true;
END $$;
CREATE FUNCTION ai_operational.finish_probe(p_id uuid,p_ticket uuid,p_ok boolean,p_input integer,p_output integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_operational.lanes; p ai_operational.probes; a public.ai_meter_attempts; ok boolean;
BEGIN
 l:=ai_operational.lane('worker',false);
 PERFORM public.ai_meter_lock(l.workspace_id);
 SELECT * INTO p FROM ai_operational.probes WHERE workspace_id=l.workspace_id AND probe_id=p_id AND ticket=p_ticket;
 IF NOT FOUND OR p.state<>'inflight' THEN RAISE EXCEPTION 'operational_ticket_denied' USING ERRCODE='42501'; END IF;
 ok:=coalesce(p_ok AND p.dispatch_at IS NOT NULL AND p_input BETWEEN 1 AND 1024 AND p_output BETWEEN 1 AND 512 AND clock_timestamp()<p.deadline_at
 AND l.enabled AND l.expires_at>clock_timestamp() AND public.ai_job_actor(p.workspace_id,p.creator_id,p.creator_session,false)
 AND public.ai_job_actor(p.workspace_id,p.approver_id,p.approver_session,true),false);
 IF ok THEN
  a:=public.ai_meter_receipt(p.workspace_id,p.creator_id,p.creator_session,p.attempt_id,2,p.receipt_id,'observe','reported',p_input,p_output,'confirmed_no_inflight','success',NULL);
  IF a.status<>'settled' OR a.usage_state<>'reported' OR a.settled_microunits<>0 THEN RAISE EXCEPTION 'operational_receipt_denied' USING ERRCODE='42501'; END IF;
 ELSE
  UPDATE public.ai_meter_attempts SET status='reconciliation_required',disposition='ambiguous',revision=revision+1
   WHERE workspace_id=l.workspace_id AND attempt_id=p.attempt_id AND status='inflight' AND revision=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'operational_meter_pair_missing' USING ERRCODE='23514'; END IF;
 END IF;
 UPDATE ai_operational.probes SET state=CASE WHEN ok THEN 'settled' ELSE 'reconciliation_required' END,finished_at=clock_timestamp()
 WHERE workspace_id=l.workspace_id RETURNING * INTO p;
 RETURN ai_operational.projection(p);
END $$;
CREATE FUNCTION ai_operational.recover_probe() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_operational.lanes; p ai_operational.probes;
BEGIN
 l:=ai_operational.lane('worker',false);
 PERFORM public.ai_meter_lock(l.workspace_id);
 SELECT * INTO p FROM ai_operational.probes WHERE workspace_id=l.workspace_id AND state='inflight';
 IF NOT FOUND OR (clock_timestamp()<p.deadline_at AND l.enabled AND l.expires_at>clock_timestamp()) THEN RETURN false; END IF;
 UPDATE public.ai_meter_attempts SET status='reconciliation_required',disposition='ambiguous',revision=revision+1
 WHERE workspace_id=l.workspace_id AND attempt_id=p.attempt_id AND status='inflight' AND revision=2;
 IF NOT FOUND THEN RAISE EXCEPTION 'operational_meter_pair_missing' USING ERRCODE='23514'; END IF;
 UPDATE ai_operational.probes SET state='reconciliation_required',finished_at=clock_timestamp() WHERE workspace_id=l.workspace_id;
 RETURN true;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ai_operational FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai_operational.in_scope(uuid),ai_operational.lane(text,boolean),ai_operational.actor(uuid,uuid,text,boolean),ai_operational.projection(ai_operational.probes) TO @EXECUTOR@;
RESET ROLE;
ALTER FUNCTION ai_operational.propose(uuid,uuid,text,uuid) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_operational.decide(uuid,uuid,text,uuid,boolean) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_operational.begin_probe() OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_operational.dispatch_permit(uuid,uuid) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_operational.finish_probe(uuid,uuid,boolean,integer,integer) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_operational.recover_probe() OWNER TO @EXECUTOR@;
REVOKE CREATE ON SCHEMA ai_operational FROM @EXECUTOR@;
