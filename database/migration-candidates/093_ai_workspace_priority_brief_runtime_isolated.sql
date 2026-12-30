-- AIO17B isolated runtime candidate derived from qualified 092.
-- Actual restricted LOGIN callers in disposable AIO17C clone only; not a production migration.
-- Evidence is reconstructed from bounded active records, not caller payloads.
DO $guard$
BEGIN
 IF current_database() !~ '^opossum_aio17c_db_[a-f0-9]{12}$' OR current_database() <> '@DATABASE@' OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 OR '@EXECUTOR@' <> replace(current_database(),'_db_','_exec_')
 OR '@APP@' <> replace(current_database(),'_db_','_app_')
 OR '@WORKER@' <> replace(current_database(),'_db_','_worker_')
 OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('@APP@','@WORKER@') AND rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls)<>2
 OR EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname IN ('@APP@','@WORKER@'))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='@EXECUTOR@' AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls)
 OR EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname='@EXECUTOR@')
 THEN RAISE EXCEPTION 'priority_target_denied' USING ERRCODE='42501'; END IF;
END $guard$;
SET LOCAL ROLE opossum_dev_user;
CREATE SCHEMA ai_priority_brief;
REVOKE ALL ON SCHEMA ai_priority_brief FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO @EXECUTOR@;
GRANT USAGE,CREATE ON SCHEMA ai_priority_brief TO @EXECUTOR@;
CREATE TABLE ai_priority_brief.lanes(
 workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE RESTRICT,
 period_id uuid NOT NULL,
 app_role name NOT NULL UNIQUE, app_oid oid NOT NULL UNIQUE,
 worker_role name NOT NULL UNIQUE, worker_oid oid NOT NULL UNIQUE,
 enabled boolean NOT NULL DEFAULT false,
 expires_at timestamptz NOT NULL,
 CHECK(app_role<>worker_role AND app_oid<>worker_oid),
 CHECK(app_role='@APP@' AND worker_role='@WORKER@'),
 CHECK(isfinite(expires_at)),
 FOREIGN KEY(workspace_id,period_id) REFERENCES public.ai_meter_periods(workspace_id,period_id) ON DELETE RESTRICT
);
CREATE TABLE ai_priority_brief.probes(
 workspace_id uuid PRIMARY KEY REFERENCES ai_priority_brief.lanes(workspace_id) ON DELETE RESTRICT,
 probe_id uuid NOT NULL UNIQUE, creator_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 creator_session uuid NOT NULL, created_at timestamptz NOT NULL,
 proposal_expires_at timestamptz NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint~'^[a-f0-9]{64}$'),
 evidence jsonb NOT NULL, result jsonb,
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
 CHECK(state NOT IN ('inflight','settled','reconciliation_required') OR ticket IS NOT NULL),
 CHECK((state='settled')=(result IS NOT NULL))
);
ALTER TABLE ai_priority_brief.lanes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_priority_brief.lanes FORCE ROW LEVEL SECURITY;
ALTER TABLE ai_priority_brief.probes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_priority_brief.probes FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_lane ON ai_priority_brief.lanes TO opossum_dev_user USING(true) WITH CHECK(true);
CREATE POLICY owner_probe ON ai_priority_brief.probes TO opossum_dev_user USING(true) WITH CHECK(true);
CREATE POLICY executor_lane ON ai_priority_brief.lanes TO @EXECUTOR@
 USING((app_role=session_user AND app_oid=to_regrole(session_user::text)::oid) OR (worker_role=session_user AND worker_oid=to_regrole(session_user::text)::oid));
GRANT SELECT,UPDATE(enabled) ON ai_priority_brief.lanes TO @EXECUTOR@;
CREATE FUNCTION ai_priority_brief.in_scope(p_w uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM ai_priority_brief.lanes l WHERE l.workspace_id=p_w)
$$;
CREATE POLICY executor_probe ON ai_priority_brief.probes TO @EXECUTOR@ USING(ai_priority_brief.in_scope(workspace_id)) WITH CHECK(ai_priority_brief.in_scope(workspace_id));
GRANT SELECT,INSERT ON ai_priority_brief.probes TO @EXECUTOR@;
GRANT UPDATE(result,approver_id,approver_session,approved_at,approval_expires_at,state,ticket,began_at,deadline_at,dispatch_at,finished_at) ON ai_priority_brief.probes TO @EXECUTOR@;
CREATE FUNCTION ai_priority_brief.immutable() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'priority_history_immutable' USING ERRCODE='23514';
END $$;
CREATE FUNCTION ai_priority_brief.lane_immutable() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP<>'UPDATE' OR (NEW.workspace_id,NEW.period_id,NEW.app_role,NEW.app_oid,NEW.worker_role,NEW.worker_oid,NEW.expires_at)
 IS DISTINCT FROM (OLD.workspace_id,OLD.period_id,OLD.app_role,OLD.app_oid,OLD.worker_role,OLD.worker_oid,OLD.expires_at)
 THEN RAISE EXCEPTION 'priority_lane_identity_immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER lane_immutable BEFORE UPDATE OR DELETE ON ai_priority_brief.lanes FOR EACH ROW EXECUTE FUNCTION ai_priority_brief.lane_immutable();
CREATE TRIGGER no_lane_truncate BEFORE TRUNCATE ON ai_priority_brief.lanes FOR EACH STATEMENT EXECUTE FUNCTION ai_priority_brief.immutable();
CREATE FUNCTION ai_priority_brief.probe_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF (NEW.workspace_id,NEW.probe_id,NEW.creator_id,NEW.creator_session,NEW.created_at,NEW.proposal_expires_at,NEW.fingerprint,NEW.evidence,NEW.request_id,NEW.run_id,NEW.attempt_id,NEW.receipt_id)
 IS DISTINCT FROM (OLD.workspace_id,OLD.probe_id,OLD.creator_id,OLD.creator_session,OLD.created_at,OLD.proposal_expires_at,OLD.fingerprint,OLD.evidence,OLD.request_id,OLD.run_id,OLD.attempt_id,OLD.receipt_id)
 OR (OLD.approver_id IS NOT NULL AND (NEW.approver_id,NEW.approver_session,NEW.approved_at,NEW.approval_expires_at) IS DISTINCT FROM (OLD.approver_id,OLD.approver_session,OLD.approved_at,OLD.approval_expires_at))
 OR (OLD.ticket IS NOT NULL AND (NEW.ticket,NEW.began_at,NEW.deadline_at) IS DISTINCT FROM (OLD.ticket,OLD.began_at,OLD.deadline_at))
 OR (NEW.result IS DISTINCT FROM OLD.result AND NOT (OLD.state='inflight' AND NEW.state='settled' AND OLD.result IS NULL AND NEW.result IS NOT NULL))
 OR (OLD.dispatch_at IS NOT NULL AND NEW.dispatch_at IS DISTINCT FROM OLD.dispatch_at)
 OR NOT (CASE OLD.state WHEN 'proposed' THEN NEW.state IN ('approved','denied')
 WHEN 'approved' THEN NEW.state IN ('inflight','cancelled')
 WHEN 'inflight' THEN NEW.state IN ('settled','reconciliation_required') OR (NEW.state='inflight' AND OLD.dispatch_at IS NULL AND NEW.dispatch_at IS NOT NULL)
 ELSE false END)
 THEN RAISE EXCEPTION 'priority_probe_transition_denied' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER probe_guard BEFORE UPDATE ON ai_priority_brief.probes FOR EACH ROW EXECUTE FUNCTION ai_priority_brief.probe_guard();
CREATE TRIGGER no_probe_delete BEFORE DELETE ON ai_priority_brief.probes FOR EACH ROW EXECUTE FUNCTION ai_priority_brief.immutable();
CREATE TRIGGER no_probe_truncate BEFORE TRUNCATE ON ai_priority_brief.probes FOR EACH STATEMENT EXECUTE FUNCTION ai_priority_brief.immutable();
DO $policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['ai_meter_accounts','ai_meter_periods','ai_meter_rates','ai_meter_requests','ai_meter_attempts','ai_meter_events'] LOOP
  EXECUTE format('CREATE POLICY priority_scope ON public.%I TO @EXECUTOR@ USING(ai_priority_brief.in_scope(workspace_id)) WITH CHECK(ai_priority_brief.in_scope(workspace_id))',t);
 END LOOP;
END $policies$;
-- Locks in the existing actor and accounting functions require these narrowly
-- scoped column privileges. The executor cannot log in, nor can either caller SET ROLE.
GRANT SELECT(record_id,workspace_id,created_at) ON public.projects TO @EXECUTOR@;
GRANT SELECT(record_id,workspace_id,project_record_id,created_at,status,priority,due_date) ON public.tasks TO @EXECUTOR@;
GRANT SELECT(id,workspace_id,lifecycle_status) ON public.opossum_records TO @EXECUTOR@;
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

CREATE FUNCTION ai_priority_brief.lane(p_kind text,p_active boolean) RETURNS ai_priority_brief.lanes
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_priority_brief.lanes;
BEGIN
 IF current_database() !~ '^opossum_aio17c_db_[a-f0-9]{12}$' OR current_database()<>'@DATABASE@' OR NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname=session_user AND r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication AND NOT r.rolbypassrls)
 OR NOT coalesce((p_kind='app' AND session_user::text='@APP@') OR (p_kind='worker' AND session_user::text='@WORKER@'),false)
 OR EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=to_regrole(session_user::text)::oid OR m.roleid=to_regrole(session_user::text)::oid)
 THEN RAISE EXCEPTION 'priority_role_denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO l FROM ai_priority_brief.lanes WHERE
 ((p_kind='app' AND app_role=session_user AND app_oid=to_regrole(session_user::text)::oid)
 OR (p_kind='worker' AND worker_role=session_user AND worker_oid=to_regrole(session_user::text)::oid))
 FOR UPDATE;
 IF NOT FOUND OR (p_active AND (NOT l.enabled OR l.expires_at<=clock_timestamp())) THEN RAISE EXCEPTION 'priority_lane_denied' USING ERRCODE='42501'; END IF;
 RETURN l;
END $$;
CREATE FUNCTION ai_priority_brief.actor(p_w uuid,p_s uuid,p_h text,p_owner boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a uuid;
BEGIN
 IF p_h IS NULL OR p_h !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'priority_actor_denied' USING ERRCODE='42501'; END IF;
 SELECT s.user_id INTO a FROM public.user_sessions s WHERE s.id=p_s AND s.token_hash=p_h FOR SHARE;
 IF a IS NULL OR NOT public.ai_job_actor(p_w,a,p_s,p_owner) THEN RAISE EXCEPTION 'priority_actor_denied' USING ERRCODE='42501'; END IF;
 RETURN a;
END $$;
CREATE FUNCTION ai_priority_brief.evidence(p_w uuid,p_day date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 WITH p AS (
 SELECT p.record_id FROM public.projects p JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
 WHERE p.workspace_id=p_w AND r.lifecycle_status='active' ORDER BY p.created_at DESC,p.record_id LIMIT 100
 ), t AS (
 SELECT t.status,t.priority,t.due_date FROM public.tasks t
 JOIN public.opossum_records tr ON tr.workspace_id=t.workspace_id AND tr.id=t.record_id
 JOIN public.projects p ON p.workspace_id=t.workspace_id AND p.record_id=t.project_record_id
 JOIN public.opossum_records pr ON pr.workspace_id=p.workspace_id AND pr.id=p.record_id
 WHERE t.workspace_id=p_w AND tr.lifecycle_status='active' AND pr.lifecycle_status='active'
 ORDER BY t.created_at DESC,t.record_id LIMIT 100
 ), c AS (
 SELECT (SELECT count(*) FROM p) projects,count(*) tasks,
 count(*) FILTER(WHERE status NOT IN ('completed','cancelled')) outstanding,
 count(*) FILTER(WHERE status='blocked') blocked,
 count(*) FILTER(WHERE status NOT IN ('completed','cancelled') AND due_date<p_day) overdue,
 count(*) FILTER(WHERE status NOT IN ('completed','cancelled') AND priority='urgent') urgent,
 count(*) FILTER(WHERE status NOT IN ('completed','cancelled') AND priority='high') high,
 count(*) FILTER(WHERE status NOT IN ('completed','cancelled') AND due_date>=p_day AND due_date<p_day+7) upcoming,
 count(*) FILTER(WHERE status NOT IN ('completed','cancelled') AND due_date IS NULL) missing_due FROM t
 )
 SELECT jsonb_build_object('version','workspace-priority-brief-v1','asOf',to_char(p_day,'YYYY-MM-DD'),
 'scope','returned_records_only','providerDispatched',false,'recordsChanged',false,
 'counts',jsonb_build_object('projects',projects,'tasks',tasks,'outstanding',outstanding,'blocked',blocked,'overdue',overdue,'urgent',urgent,'high',high,'upcoming',upcoming,'missingDue',missing_due),
 'recommendations',CASE WHEN blocked+overdue+urgent+high+upcoming+missing_due=0 THEN jsonb_build_array('monitor')
 ELSE to_jsonb(array_remove(ARRAY[CASE WHEN blocked>0 THEN 'review_blocked' END,CASE WHEN overdue>0 THEN 'review_overdue' END,CASE WHEN urgent>0 THEN 'review_urgent' END,CASE WHEN high>0 THEN 'review_high' END,CASE WHEN upcoming>0 THEN 'review_upcoming' END,CASE WHEN missing_due>0 THEN 'review_missing_due' END],NULL)) END)
 FROM c WHERE ai_priority_brief.in_scope(p_w)
$$;
CREATE FUNCTION ai_priority_brief.fresh(p ai_priority_brief.probes) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(p.evidence=ai_priority_brief.evidence(p.workspace_id,(p.evidence->>'asOf')::date)
 AND (p.evidence->>'asOf')::date=(clock_timestamp() AT TIME ZONE 'UTC')::date,false)
$$;
CREATE FUNCTION ai_priority_brief.valid_result(p jsonb,e jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' OR NOT (p ? 'recommendations') OR (p-'recommendations')<>'{}'::jsonb OR jsonb_typeof(p->'recommendations')<>'array' THEN RETURN false; END IF;
 RETURN jsonb_array_length(p->'recommendations')=jsonb_array_length(e->'recommendations') AND ((p->'recommendations') @> (e->'recommendations')) AND ((e->'recommendations') @> (p->'recommendations'));
END $$;
CREATE FUNCTION ai_priority_brief.projection(p ai_priority_brief.probes) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('probeId',p.probe_id,'state',p.state,'provider','ollama','model','qwen2.5-coder:7b','workflow','workspace-priority-brief-v1','evidence',p.evidence,'fingerprint',p.fingerprint,'result',p.result,'providerTokenCostMicrounits','0')
$$;
CREATE FUNCTION ai_priority_brief.propose(p_w uuid,p_s uuid,p_h text,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_priority_brief.lanes; p ai_priority_brief.probes; a uuid; n timestamptz; e jsonb;
BEGIN
 l:=ai_priority_brief.lane('app',true);
 IF p_w IS DISTINCT FROM l.workspace_id OR p_id IS NULL THEN RAISE EXCEPTION 'priority_scope_denied' USING ERRCODE='42501'; END IF;
 a:=ai_priority_brief.actor(p_w,p_s,p_h,false);
 SELECT * INTO p FROM ai_priority_brief.probes WHERE workspace_id=p_w;
 IF FOUND THEN
  IF (p.probe_id,p.creator_id,p.creator_session) IS DISTINCT FROM (p_id,a,p_s) THEN RAISE EXCEPTION 'priority_one_probe_limit' USING ERRCODE='23505'; END IF;
  RETURN ai_priority_brief.projection(p);
 END IF;
 n:=clock_timestamp();
 e:=ai_priority_brief.evidence(p_w,(n AT TIME ZONE 'UTC')::date);
 IF e IS NULL THEN RAISE EXCEPTION 'priority_evidence_denied' USING ERRCODE='42501'; END IF;
 INSERT INTO ai_priority_brief.probes(workspace_id,probe_id,creator_id,creator_session,created_at,proposal_expires_at,fingerprint,evidence,request_id,run_id,attempt_id,receipt_id)
 VALUES(p_w,p_id,a,p_s,n,n+interval '3 minutes',encode(sha256(convert_to(jsonb_build_array(p_w,p_id,a,p_s,l.period_id,'ollama','qwen2.5-coder:7b','dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364','workspace-priority-brief-v1',e,1024,512,0)::text,'UTF8')),'hex'),
 e,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) RETURNING * INTO p;
 RETURN ai_priority_brief.projection(p);
END $$;
CREATE FUNCTION ai_priority_brief.decide(p_w uuid,p_s uuid,p_h text,p_id uuid,p_approve boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_priority_brief.lanes; p ai_priority_brief.probes; a uuid; n timestamptz;
BEGIN
 l:=ai_priority_brief.lane('app',true);
 IF p_w IS DISTINCT FROM l.workspace_id OR p_approve IS NULL THEN RAISE EXCEPTION 'priority_scope_denied' USING ERRCODE='42501'; END IF;
 a:=ai_priority_brief.actor(p_w,p_s,p_h,true);
 SELECT * INTO p FROM ai_priority_brief.probes WHERE workspace_id=p_w AND probe_id=p_id;
 n:=clock_timestamp();
 IF NOT FOUND OR p.state<>'proposed' OR a=p.creator_id OR n>=p.proposal_expires_at OR NOT ai_priority_brief.fresh(p) OR NOT public.ai_job_actor(p_w,p.creator_id,p.creator_session,false)
 THEN RAISE EXCEPTION 'priority_approval_denied' USING ERRCODE='42501'; END IF;
 UPDATE ai_priority_brief.probes SET approver_id=a,approver_session=p_s,approved_at=CASE WHEN p_approve THEN n END,
 approval_expires_at=CASE WHEN p_approve THEN n+interval '180 seconds' END,state=CASE WHEN p_approve THEN 'approved' ELSE 'denied' END
 WHERE workspace_id=p_w RETURNING * INTO p;
 RETURN ai_priority_brief.projection(p);
END $$;
-- Status inspection is authenticated and lane-scoped; never returns tickets or actor IDs.
CREATE FUNCTION ai_priority_brief.inspect(p_w uuid,p_s uuid,p_h text,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_priority_brief.lanes; p ai_priority_brief.probes;
BEGIN
 l:=ai_priority_brief.lane('app',true);
 IF p_w IS DISTINCT FROM l.workspace_id OR p_id IS NULL THEN RAISE EXCEPTION 'priority_scope_denied' USING ERRCODE='42501'; END IF;
 PERFORM ai_priority_brief.actor(p_w,p_s,p_h,false);
 SELECT * INTO p FROM ai_priority_brief.probes WHERE workspace_id=p_w AND probe_id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'priority_inspect_denied' USING ERRCODE='42501'; END IF;
 RETURN ai_priority_brief.projection(p);
END $$;
CREATE FUNCTION ai_priority_brief.begin_probe() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_priority_brief.lanes; p ai_priority_brief.probes; a public.ai_meter_attempts; n timestamptz;
BEGIN
 l:=ai_priority_brief.lane('worker',true);
 PERFORM public.ai_meter_lock(l.workspace_id);
 SELECT * INTO p FROM ai_priority_brief.probes WHERE workspace_id=l.workspace_id;
 IF NOT FOUND OR p.state<>'approved' THEN RETURN NULL; END IF;
 n:=clock_timestamp();
 IF p.approval_expires_at<=n OR NOT ai_priority_brief.fresh(p) OR NOT public.ai_job_actor(p.workspace_id,p.creator_id,p.creator_session,false)
 OR NOT public.ai_job_actor(p.workspace_id,p.approver_id,p.approver_session,true) THEN
  UPDATE ai_priority_brief.probes SET state='cancelled',finished_at=n WHERE workspace_id=l.workspace_id;
  RETURN NULL;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ai_meter_rates WHERE workspace_id=l.workspace_id AND registry_version='aio16-priority-v1' AND provider_id='ollama' AND model_id='qwen2.5-coder:7b' AND price_version='local-provider-token-charge-zero' AND currency='USD' AND input_rate=0 AND output_rate=0)
 THEN RAISE EXCEPTION 'priority_price_denied' USING ERRCODE='42501'; END IF;
 a:=public.ai_meter_reserve(p.workspace_id,p.creator_id,p.creator_session,l.period_id,p.request_id,p.run_id,p.attempt_id,
 'aio16-priority-v1','ollama','qwen2.5-coder:7b','local-provider-token-charge-zero','USD','aio16-priority-v1',p.fingerprint,1024,512,0,0);
 IF a.status<>'reserved' OR a.revision<>1 OR a.reserved_microunits<>0 THEN RAISE EXCEPTION 'priority_meter_denied' USING ERRCODE='42501'; END IF;
 a:=public.ai_meter_transition(p.workspace_id,p.creator_id,p.creator_session,p.attempt_id,1,'begin');
 IF a.status<>'inflight' OR a.revision<>2 THEN RAISE EXCEPTION 'priority_meter_denied' USING ERRCODE='42501'; END IF;
 UPDATE ai_priority_brief.probes SET state='inflight',ticket=gen_random_uuid(),began_at=n,deadline_at=least(a.expires_at,n+interval '110 seconds',p.approval_expires_at,l.expires_at)
 WHERE workspace_id=l.workspace_id RETURNING * INTO p;
 RETURN jsonb_build_object('probeId',p.probe_id,'ticket',p.ticket,'deadlineAt',p.deadline_at,'provider','ollama','model','qwen2.5-coder:7b','workflow','workspace-priority-brief-v1','evidence',p.evidence,'fingerprint',p.fingerprint);
END $$;
CREATE FUNCTION ai_priority_brief.dispatch_permit(p_id uuid,p_ticket uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_priority_brief.lanes; p ai_priority_brief.probes;
BEGIN
 l:=ai_priority_brief.lane('worker',true);
 PERFORM public.ai_meter_lock(l.workspace_id);
 SELECT * INTO p FROM ai_priority_brief.probes WHERE workspace_id=l.workspace_id AND probe_id=p_id AND ticket=p_ticket;
 IF NOT FOUND OR p.state<>'inflight' OR p.dispatch_at IS NOT NULL OR NOT ai_priority_brief.fresh(p) OR clock_timestamp()+interval '5 seconds'>=p.deadline_at
 OR NOT public.ai_job_actor(p.workspace_id,p.creator_id,p.creator_session,false)
 OR NOT public.ai_job_actor(p.workspace_id,p.approver_id,p.approver_session,true)
 THEN RETURN false; END IF;
 UPDATE ai_priority_brief.probes SET dispatch_at=clock_timestamp() WHERE workspace_id=l.workspace_id;
 RETURN true;
END $$;
CREATE FUNCTION ai_priority_brief.finish_probe(p_id uuid,p_ticket uuid,p_ok boolean,p_input integer,p_output integer,p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_priority_brief.lanes; p ai_priority_brief.probes; a public.ai_meter_attempts; ok boolean;
BEGIN
 l:=ai_priority_brief.lane('worker',false);
 PERFORM public.ai_meter_lock(l.workspace_id);
 SELECT * INTO p FROM ai_priority_brief.probes WHERE workspace_id=l.workspace_id AND probe_id=p_id AND ticket=p_ticket;
 IF NOT FOUND OR p.state<>'inflight' THEN RAISE EXCEPTION 'priority_ticket_denied' USING ERRCODE='42501'; END IF;
 ok:=coalesce(p_ok AND ai_priority_brief.valid_result(p_result,p.evidence) AND ai_priority_brief.fresh(p) AND p.dispatch_at IS NOT NULL AND p_input BETWEEN 1 AND 1024 AND p_output BETWEEN 1 AND 512 AND clock_timestamp()<p.deadline_at
 AND l.enabled AND l.expires_at>clock_timestamp() AND public.ai_job_actor(p.workspace_id,p.creator_id,p.creator_session,false)
 AND public.ai_job_actor(p.workspace_id,p.approver_id,p.approver_session,true),false);
 IF ok THEN
  a:=public.ai_meter_receipt(p.workspace_id,p.creator_id,p.creator_session,p.attempt_id,2,p.receipt_id,'observe','reported',p_input,p_output,'confirmed_no_inflight','success',NULL);
  IF a.status<>'settled' OR a.usage_state<>'reported' OR a.settled_microunits<>0 THEN RAISE EXCEPTION 'priority_receipt_denied' USING ERRCODE='42501'; END IF;
 ELSE
  UPDATE public.ai_meter_attempts SET status='reconciliation_required',disposition='ambiguous',revision=revision+1
   WHERE workspace_id=l.workspace_id AND attempt_id=p.attempt_id AND status='inflight' AND revision=2;
  IF NOT FOUND THEN RAISE EXCEPTION 'priority_meter_pair_missing' USING ERRCODE='23514'; END IF;
 END IF;
 UPDATE ai_priority_brief.probes SET state=CASE WHEN ok THEN 'settled' ELSE 'reconciliation_required' END,result=CASE WHEN ok THEN p_result ELSE NULL END,finished_at=clock_timestamp()
 WHERE workspace_id=l.workspace_id RETURNING * INTO p;
 RETURN ai_priority_brief.projection(p);
END $$;
CREATE FUNCTION ai_priority_brief.recover_probe() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE l ai_priority_brief.lanes; p ai_priority_brief.probes;
BEGIN
 l:=ai_priority_brief.lane('worker',false);
 PERFORM public.ai_meter_lock(l.workspace_id);
 SELECT * INTO p FROM ai_priority_brief.probes WHERE workspace_id=l.workspace_id AND state='inflight';
 IF NOT FOUND OR (clock_timestamp()<p.deadline_at AND l.enabled AND l.expires_at>clock_timestamp()) THEN RETURN false; END IF;
 UPDATE public.ai_meter_attempts SET status='reconciliation_required',disposition='ambiguous',revision=revision+1
 WHERE workspace_id=l.workspace_id AND attempt_id=p.attempt_id AND status='inflight' AND revision=2;
 IF NOT FOUND THEN RAISE EXCEPTION 'priority_meter_pair_missing' USING ERRCODE='23514'; END IF;
 UPDATE ai_priority_brief.probes SET state='reconciliation_required',finished_at=clock_timestamp() WHERE workspace_id=l.workspace_id;
 RETURN true;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ai_priority_brief FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai_priority_brief.in_scope(uuid),ai_priority_brief.lane(text,boolean),ai_priority_brief.actor(uuid,uuid,text,boolean),ai_priority_brief.projection(ai_priority_brief.probes),ai_priority_brief.evidence(uuid,date),ai_priority_brief.fresh(ai_priority_brief.probes),ai_priority_brief.valid_result(jsonb,jsonb) TO @EXECUTOR@;
RESET ROLE;
ALTER FUNCTION ai_priority_brief.propose(uuid,uuid,text,uuid) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_priority_brief.decide(uuid,uuid,text,uuid,boolean) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_priority_brief.inspect(uuid,uuid,text,uuid) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_priority_brief.begin_probe() OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_priority_brief.dispatch_permit(uuid,uuid) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_priority_brief.finish_probe(uuid,uuid,boolean,integer,integer,jsonb) OWNER TO @EXECUTOR@;
ALTER FUNCTION ai_priority_brief.recover_probe() OWNER TO @EXECUTOR@;
REVOKE CREATE ON SCHEMA ai_priority_brief FROM @EXECUTOR@;
-- AIO17C must qualify real restricted logins and exact HBA before enabling any lane.
GRANT USAGE ON SCHEMA ai_priority_brief TO @APP@,@WORKER@;
GRANT EXECUTE ON FUNCTION ai_priority_brief.propose(uuid,uuid,text,uuid),ai_priority_brief.decide(uuid,uuid,text,uuid,boolean),ai_priority_brief.inspect(uuid,uuid,text,uuid) TO @APP@;
GRANT EXECUTE ON FUNCTION ai_priority_brief.begin_probe(),ai_priority_brief.dispatch_permit(uuid,uuid),ai_priority_brief.finish_probe(uuid,uuid,boolean,integer,integer,jsonb),ai_priority_brief.recover_probe() TO @WORKER@;
