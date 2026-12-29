-- AIO.13C rehearsal candidate ONLY; apply after 089, with the 090 login
-- allowlist in the SAME transaction. No external calls, real approvals,
-- provider credentials, customer context, production role or billing.
DO $$
BEGIN
 IF current_database() !~ '^opossum_aio13b_db_[0-9a-f]{12}$'
 OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 OR NOT EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)='opossum_dev_user')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='@DEFINER@' AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls)
 OR EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname='@DEFINER@')
 OR NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ai_runtime' AND p.proname='worker_claim' AND p.prosecdef AND pg_get_userbyid(p.proowner)='@DEFINER@')
 THEN RAISE EXCEPTION 'AI_INTEGRATED_CANDIDATE_TARGET_DENIED' USING ERRCODE='42501'; END IF;
END $$;
SET LOCAL ROLE opossum_dev_user;
GRANT CREATE ON SCHEMA ai_runtime TO @DEFINER@;

CREATE TABLE ai_runtime.execution_proposals (
 workspace_id uuid NOT NULL REFERENCES public.ai_job_queues(workspace_id) ON DELETE RESTRICT,
 execution_id uuid NOT NULL, period_id uuid NOT NULL, creator_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 initiating_session_id uuid NOT NULL, fixture text NOT NULL CHECK(fixture IN ('success','ambiguous')),
 request_id uuid NOT NULL, run_id uuid NOT NULL, attempt_id uuid NOT NULL, observation_id uuid NOT NULL, resolution_id uuid NOT NULL,
 created_at timestamptz NOT NULL, proposal_expires_at timestamptz NOT NULL,
 registry_version text NOT NULL DEFAULT 'aio13c-synthetic-v1' CHECK(registry_version='aio13c-synthetic-v1'),
 provider_id text NOT NULL DEFAULT 'synthetic-fixture' CHECK(provider_id='synthetic-fixture'),
 model_id text NOT NULL DEFAULT 'synthetic-v1' CHECK(model_id='synthetic-v1'),
 price_version text NOT NULL DEFAULT 'aio13c-fixed-v1' CHECK(price_version='aio13c-fixed-v1'),
 currency text NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 policy_version text NOT NULL DEFAULT 'aio13c-synthetic-approval-v1' CHECK(policy_version='aio13c-synthetic-approval-v1'),
 classification text NOT NULL DEFAULT 'synthetic_public_fixture' CHECK(classification='synthetic_public_fixture'),
 input_max integer NOT NULL DEFAULT 10 CHECK(input_max=10), output_max integer NOT NULL DEFAULT 5 CHECK(output_max=5),
 request_limit bigint NOT NULL DEFAULT 125 CHECK(request_limit=125), max_fallbacks integer NOT NULL DEFAULT 0 CHECK(max_fallbacks=0),
 input_rate bigint NOT NULL DEFAULT 7000000 CHECK(input_rate=7000000),output_rate bigint NOT NULL DEFAULT 11000000 CHECK(output_rate=11000000),
 fingerprint text NOT NULL CHECK(fingerprint~'^[a-f0-9]{64}$'),
 PRIMARY KEY(workspace_id,execution_id), UNIQUE(workspace_id,request_id), UNIQUE(workspace_id,run_id),
 UNIQUE(workspace_id,attempt_id), UNIQUE(workspace_id,observation_id), UNIQUE(workspace_id,resolution_id),
 FOREIGN KEY(workspace_id,period_id,currency) REFERENCES public.ai_meter_periods(workspace_id,period_id,currency) ON DELETE RESTRICT,
 CHECK(execution_id<>'00000000-0000-0000-0000-000000000000'::uuid),
 CHECK(proposal_expires_at=created_at+interval '3 minutes')
);
CREATE TABLE ai_runtime.execution_decisions (
 workspace_id uuid NOT NULL, execution_id uuid NOT NULL,
 approver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT, approver_session_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approve','deny')), fingerprint text NOT NULL CHECK(fingerprint~'^[a-f0-9]{64}$'),
 decided_at timestamptz NOT NULL, approval_expires_at timestamptz,
 PRIMARY KEY(workspace_id,execution_id),
 FOREIGN KEY(workspace_id,execution_id) REFERENCES ai_runtime.execution_proposals(workspace_id,execution_id) ON DELETE RESTRICT,
 CHECK((decision='approve' AND approval_expires_at=decided_at+interval '90 seconds')
 OR (decision='deny' AND approval_expires_at IS NULL))
);
CREATE TABLE ai_runtime.execution_revocations (
 workspace_id uuid NOT NULL, execution_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 actor_session_id uuid NOT NULL, revoked_at timestamptz NOT NULL,
 PRIMARY KEY(workspace_id,execution_id),
 FOREIGN KEY(workspace_id,execution_id) REFERENCES ai_runtime.execution_decisions(workspace_id,execution_id) ON DELETE RESTRICT
);
CREATE TABLE ai_runtime.execution_resolutions (
 workspace_id uuid NOT NULL, execution_id uuid NOT NULL, reviewer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 reviewer_session_id uuid NOT NULL, resolution text NOT NULL CHECK(resolution IN ('reported_completed','confirmed_no_charge')), resolved_at timestamptz NOT NULL,
 PRIMARY KEY(workspace_id,execution_id),
 FOREIGN KEY(workspace_id,execution_id) REFERENCES ai_runtime.execution_decisions(workspace_id,execution_id) ON DELETE RESTRICT
);
CREATE FUNCTION ai_runtime.integrated_immutable() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN RAISE EXCEPTION 'AI_INTEGRATED_IMMUTABLE' USING ERRCODE='23514'; END $$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['execution_proposals','execution_decisions','execution_revocations','execution_resolutions'] LOOP
  EXECUTE format('ALTER TABLE ai_runtime.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE ai_runtime.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON ai_runtime.%I FROM PUBLIC',t);
  EXECUTE format('CREATE POLICY owner_rehearsal ON ai_runtime.%I FOR ALL TO opossum_dev_user USING(true) WITH CHECK(true)',t);
  EXECUTE format('CREATE POLICY runtime_executor_scope ON ai_runtime.%I FOR ALL TO @DEFINER@ USING(ai_runtime.in_scope(workspace_id)) WITH CHECK(ai_runtime.in_scope(workspace_id))',t);
  EXECUTE format('GRANT SELECT,INSERT ON ai_runtime.%I TO @DEFINER@',t);
  EXECUTE format('CREATE TRIGGER immutable_row BEFORE UPDATE OR DELETE ON ai_runtime.%I FOR EACH ROW EXECUTE FUNCTION ai_runtime.integrated_immutable()',t);
  EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON ai_runtime.%I FOR EACH STATEMENT EXECUTE FUNCTION ai_runtime.integrated_immutable()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['ai_meter_rates','ai_meter_requests','ai_meter_events'] LOOP
  EXECUTE format('CREATE POLICY runtime_executor_scope ON public.%I FOR ALL TO @DEFINER@ USING(ai_runtime.in_scope(workspace_id)) WITH CHECK(ai_runtime.in_scope(workspace_id))',t);
 END LOOP;
END $$;
GRANT SELECT ON public.ai_meter_rates,public.ai_meter_requests,public.ai_meter_attempts,public.ai_meter_events,public.ai_meter_periods TO @DEFINER@;
GRANT INSERT(workspace_id,request_id,run_id,period_id,currency,creator_id,initiating_session_id,policy_version,request_fingerprint,input_max,output_max,request_limit,max_fallbacks)
 ON public.ai_meter_requests TO @DEFINER@;
GRANT INSERT(workspace_id,attempt_id,request_id,period_id,currency,registry_version,provider_id,model_id,price_version,attempt_no,reserved_at,expires_at,reserved_microunits,held_microunits),
 UPDATE(status,held_microunits,settled_microunits,revision,usage_state,input_tokens,output_tokens,disposition,outcome,failure,overrun,reviewer_id,last_receipt_id,last_receipt_payload)
 ON public.ai_meter_attempts TO @DEFINER@;
GRANT INSERT(workspace_id,attempt_id,revision,prior_status,status,held_microunits,settled_microunits,overrun,usage_state,input_tokens,output_tokens,disposition,outcome,failure,reviewer_id,receipt_id,receipt_payload)
 ON public.ai_meter_events TO @DEFINER@;
GRANT EXECUTE ON FUNCTION public.ai_meter_cost(integer,integer,bigint,bigint),
 public.ai_meter_reserve(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,integer,integer,bigint,integer),
 public.ai_meter_transition(uuid,uuid,uuid,uuid,bigint,text),
 public.ai_meter_receipt(uuid,uuid,uuid,uuid,bigint,uuid,text,text,integer,integer,text,text,text)
 TO @DEFINER@;

-- All integrated mutations serialize in the same order: binding -> queue -> meter -> authority rows.
CREATE FUNCTION ai_runtime.integrated_lock(p_w uuid) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN PERFORM public.ai_job_lock(p_w); PERFORM public.ai_meter_lock(p_w); END $$;
CREATE FUNCTION ai_runtime.integrated_price(p_w uuid,p_period uuid,p_until timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.ai_meter_periods p WHERE p.workspace_id=p_w AND p.period_id=p_period AND p.currency='USD'
  AND p.starts_at<=clock_timestamp() AND p.ends_at>p_until)
 OR NOT EXISTS(SELECT 1 FROM public.ai_meter_rates r WHERE r.workspace_id=p_w AND r.registry_version='aio13c-synthetic-v1'
  AND r.provider_id='synthetic-fixture' AND r.model_id='synthetic-v1' AND r.price_version='aio13c-fixed-v1' AND r.currency='USD'
  AND r.input_rate=7000000 AND r.output_rate=11000000)
 THEN RAISE EXCEPTION 'AI_INTEGRATED_PRICE_OR_PERIOD_DENIED' USING ERRCODE='42501'; END IF;
END $$;
CREATE FUNCTION ai_runtime.integrated_projection(p_w uuid,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 SELECT jsonb_build_object('executionId',p.execution_id,'decision',coalesce(d.decision,'pending'),
 'revoked',v.execution_id IS NOT NULL,'resolution',s.resolution,'jobStatus',j.status,'jobRevision',j.revision::text,
 'meterStatus',a.status,'meterRevision',a.revision::text,'heldMicrounits',a.held_microunits::text,'settledMicrounits',a.settled_microunits::text,
 'providerId',p.provider_id,'modelId',p.model_id,'priceVersion',p.price_version,'inputMax',p.input_max,'outputMax',p.output_max,
 'requestLimitMicrounits',p.request_limit::text,'syntheticOnly',true,'liveDispatchAllowed',false)
 INTO result FROM ai_runtime.execution_proposals p
 LEFT JOIN ai_runtime.execution_decisions d USING(workspace_id,execution_id)
 LEFT JOIN ai_runtime.execution_revocations v USING(workspace_id,execution_id)
 LEFT JOIN ai_runtime.execution_resolutions s USING(workspace_id,execution_id)
 LEFT JOIN public.ai_jobs j ON j.workspace_id=p.workspace_id AND j.job_id=p.execution_id
 LEFT JOIN public.ai_meter_attempts a ON a.workspace_id=p.workspace_id AND a.attempt_id=p.attempt_id
 WHERE p.workspace_id=p_w AND p.execution_id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_INTEGRATED_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;
CREATE FUNCTION ai_runtime.integrated_authority(p_w uuid,p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p ai_runtime.execution_proposals; d ai_runtime.execution_decisions;
BEGIN
 SELECT * INTO p FROM ai_runtime.execution_proposals WHERE workspace_id=p_w AND execution_id=p_id;
 SELECT * INTO d FROM ai_runtime.execution_decisions WHERE workspace_id=p_w AND execution_id=p_id;
 IF p.execution_id IS NULL OR d.execution_id IS NULL OR d.decision<>'approve' OR d.approver_id=p.creator_id OR d.fingerprint<>p.fingerprint
 OR d.approval_expires_at<=clock_timestamp() OR EXISTS(SELECT 1 FROM ai_runtime.execution_revocations WHERE workspace_id=p_w AND execution_id=p_id)
 THEN RETURN false; END IF;
 RETURN public.ai_job_actor(p_w,p.creator_id,p.initiating_session_id) AND public.ai_job_actor(p_w,d.approver_id,d.approver_session_id,true);
END $$;
-- Recover conservatively, including authority loss after begin. Existing job
-- and meter guards emit append-only evidence. No arbitrary receipt or cost.
CREATE FUNCTION ai_runtime.integrated_sync(p_w uuid) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r record; j public.ai_jobs; a public.ai_meter_attempts; n integer:=0;
BEGIN
 FOR r IN SELECT p.execution_id,p.attempt_id FROM ai_runtime.execution_proposals p JOIN ai_runtime.execution_decisions d USING(workspace_id,execution_id)
  WHERE p.workspace_id=p_w AND d.decision='approve' ORDER BY p.execution_id LOOP
  SELECT * INTO j FROM public.ai_jobs WHERE workspace_id=p_w AND job_id=r.execution_id;
  SELECT * INTO a FROM public.ai_meter_attempts WHERE workspace_id=p_w AND attempt_id=r.attempt_id;
  IF j.job_id IS NULL OR a.attempt_id IS NULL THEN RAISE EXCEPTION 'AI_INTEGRATED_PAIR_MISSING' USING ERRCODE='23514'; END IF;
  IF j.status IN ('queued','retry_wait','leased','running') AND NOT ai_runtime.integrated_authority(p_w,j.job_id) THEN
   UPDATE public.ai_jobs SET status=CASE WHEN j.status='running' THEN 'reconciliation_required' ELSE 'cancelled' END,
    reason=CASE WHEN j.status='running' THEN 'running_lease_or_authority_lost' ELSE 'delegation_revoked' END,
    delegation_revoked_at=coalesce(delegation_revoked_at,clock_timestamp()),revision=revision+1,
    worker_id=NULL,lease_id=NULL,lease_expires_at=NULL WHERE workspace_id=p_w AND job_id=j.job_id RETURNING * INTO j;
   n:=n+1;
  END IF;
  IF a.status='reserved' AND j.status IN ('cancelled','expired','failed') THEN
   UPDATE public.ai_meter_attempts SET status='released',held_microunits=0,disposition='not_dispatched',revision=revision+1
    WHERE workspace_id=p_w AND attempt_id=a.attempt_id; n:=n+1;
  ELSIF a.status='inflight' AND j.status='reconciliation_required' THEN
   UPDATE public.ai_meter_attempts SET status='reconciliation_required',disposition='ambiguous',revision=revision+1
    WHERE workspace_id=p_w AND attempt_id=a.attempt_id; n:=n+1;
  ELSIF NOT ((a.status='reserved' AND j.status IN ('queued','retry_wait','leased'))
    OR (a.status='inflight' AND j.status='running')
    OR (a.status='reconciliation_required' AND j.status='reconciliation_required')
    OR (a.status='settled' AND j.status='completed')
    OR (a.status='released' AND j.status IN ('cancelled','expired','failed'))) THEN
   RAISE EXCEPTION 'AI_INTEGRATED_PAIR_INCONSISTENT' USING ERRCODE='23514';
  END IF;
 END LOOP;
 RETURN n;
END $$;

CREATE FUNCTION ai_runtime.app_propose(p_w uuid,p_s uuid,p_digest text,p_id uuid,p_period uuid,p_fixture text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; p ai_runtime.execution_proposals; actor uuid; n timestamptz; req uuid; run uuid; att uuid; obs uuid; res uuid; fp text;
BEGIN
 b:=ai_runtime.require_binding('application');
 IF b.workspace_id IS DISTINCT FROM p_w OR p_id IS NULL OR p_id='00000000-0000-0000-0000-000000000000'::uuid
 OR p_fixture IS NULL OR p_fixture NOT IN ('success','ambiguous') THEN RAISE EXCEPTION 'AI_INTEGRATED_REQUEST_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM ai_runtime.integrated_lock(p_w); actor:=ai_runtime.require_actor(p_w,p_s,p_digest);
 SELECT * INTO p FROM ai_runtime.execution_proposals WHERE workspace_id=p_w AND execution_id=p_id;
 IF FOUND THEN
  IF (p.creator_id,p.initiating_session_id,p.period_id,p.fixture) IS DISTINCT FROM (actor,p_s,p_period,p_fixture)
  THEN RAISE EXCEPTION 'AI_INTEGRATED_REPLAY_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN ai_runtime.integrated_projection(p_w,p_id);
 END IF;
 IF (SELECT count(*) FROM ai_runtime.execution_proposals WHERE workspace_id=p_w)>=100
 THEN RAISE EXCEPTION 'AI_INTEGRATED_CAPACITY' USING ERRCODE='23514'; END IF;
 n:=clock_timestamp();PERFORM ai_runtime.integrated_price(p_w,p_period,n+interval '90 seconds');
 req:=gen_random_uuid();run:=gen_random_uuid();att:=gen_random_uuid();obs:=gen_random_uuid();res:=gen_random_uuid();
 fp:=encode(sha256(convert_to(jsonb_build_array(p_w,p_id,p_period,actor,p_s,p_fixture,req,run,att,obs,res,
 'aio13c-synthetic-v1','synthetic-fixture','synthetic-v1','aio13c-fixed-v1','USD','aio13c-synthetic-approval-v1','synthetic_public_fixture',10,5,125,0,7000000,11000000)::text,'UTF8')),'hex');
 INSERT INTO ai_runtime.execution_proposals(workspace_id,execution_id,period_id,creator_id,initiating_session_id,fixture,request_id,run_id,attempt_id,observation_id,resolution_id,created_at,proposal_expires_at,fingerprint)
 VALUES(p_w,p_id,p_period,actor,p_s,p_fixture,req,run,att,obs,res,n,n+interval '3 minutes',fp);
 RETURN ai_runtime.integrated_projection(p_w,p_id);
END $$;
CREATE FUNCTION ai_runtime.app_decide(p_w uuid,p_s uuid,p_digest text,p_id uuid,p_decision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; p ai_runtime.execution_proposals; d ai_runtime.execution_decisions; actor uuid; n timestamptz;
BEGIN
 b:=ai_runtime.require_binding('application');
 IF b.workspace_id IS DISTINCT FROM p_w OR p_decision IS NULL OR p_decision NOT IN ('approve','deny')
 THEN RAISE EXCEPTION 'AI_INTEGRATED_DECISION_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM ai_runtime.integrated_lock(p_w); actor:=ai_runtime.require_actor(p_w,p_s,p_digest);
 SELECT * INTO p FROM ai_runtime.execution_proposals WHERE workspace_id=p_w AND execution_id=p_id;
 IF p.execution_id IS NULL OR actor=p.creator_id OR NOT public.ai_job_actor(p_w,actor,p_s,true)
 THEN RAISE EXCEPTION 'AI_INTEGRATED_DECISION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM ai_runtime.execution_decisions WHERE workspace_id=p_w AND execution_id=p_id;
 IF FOUND THEN
  IF (d.approver_id,d.approver_session_id,d.decision) IS DISTINCT FROM (actor,p_s,p_decision)
  THEN RAISE EXCEPTION 'AI_INTEGRATED_DECISION_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN ai_runtime.integrated_projection(p_w,p_id);
 END IF;
 n:=clock_timestamp();
 IF n>=p.proposal_expires_at OR NOT public.ai_job_actor(p_w,p.creator_id,p.initiating_session_id)
 THEN RAISE EXCEPTION 'AI_INTEGRATED_PROPOSER_STALE' USING ERRCODE='42501'; END IF;
 IF p_decision='approve' THEN
  PERFORM ai_runtime.integrated_price(p_w,p.period_id,n+interval '90 seconds');
  PERFORM public.ai_meter_reserve(p_w,p.creator_id,p.initiating_session_id,p.period_id,p.request_id,p.run_id,p.attempt_id,
   p.registry_version,p.provider_id,p.model_id,p.price_version,p.currency,p.policy_version,p.fingerprint,p.input_max,p.output_max,p.request_limit,p.max_fallbacks);
  PERFORM public.ai_job_enqueue(p_w,p.creator_id,p.initiating_session_id,p.execution_id,p.fixture,clock_timestamp()+interval '1 second',n+interval '90 seconds');
 END IF;
 INSERT INTO ai_runtime.execution_decisions(workspace_id,execution_id,approver_id,approver_session_id,decision,fingerprint,decided_at,approval_expires_at)
 VALUES(p_w,p_id,actor,p_s,p_decision,p.fingerprint,n,CASE WHEN p_decision='approve' THEN n+interval '90 seconds' END);
 RETURN ai_runtime.integrated_projection(p_w,p_id);
END $$;
CREATE FUNCTION ai_runtime.app_execution_status(p_w uuid,p_s uuid,p_digest text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings;
BEGIN
 b:=ai_runtime.require_binding('application');
 IF b.workspace_id IS DISTINCT FROM p_w THEN RAISE EXCEPTION 'AI_INTEGRATED_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM ai_runtime.integrated_lock(p_w); PERFORM ai_runtime.require_actor(p_w,p_s,p_digest);
 RETURN ai_runtime.integrated_projection(p_w,p_id);
END $$;
CREATE FUNCTION ai_runtime.app_revoke_execution(p_w uuid,p_s uuid,p_digest text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; p ai_runtime.execution_proposals; d ai_runtime.execution_decisions; v ai_runtime.execution_revocations; actor uuid; j public.ai_jobs;
BEGIN
 b:=ai_runtime.require_binding('application');
 IF b.workspace_id IS DISTINCT FROM p_w THEN RAISE EXCEPTION 'AI_INTEGRATED_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM ai_runtime.integrated_lock(p_w);actor:=ai_runtime.require_actor(p_w,p_s,p_digest);
 SELECT * INTO p FROM ai_runtime.execution_proposals WHERE workspace_id=p_w AND execution_id=p_id;
 SELECT * INTO d FROM ai_runtime.execution_decisions WHERE workspace_id=p_w AND execution_id=p_id;
 IF p.execution_id IS NULL OR d.execution_id IS NULL OR d.decision<>'approve' OR actor NOT IN (p.creator_id,d.approver_id)
 THEN RAISE EXCEPTION 'AI_INTEGRATED_REVOCATION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO v FROM ai_runtime.execution_revocations WHERE workspace_id=p_w AND execution_id=p_id;
 IF FOUND THEN
  IF (v.actor_id,v.actor_session_id) IS DISTINCT FROM (actor,p_s) THEN RAISE EXCEPTION 'AI_INTEGRATED_REVOKE_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN ai_runtime.integrated_projection(p_w,p_id);
 END IF;
 SELECT * INTO j FROM public.ai_jobs WHERE workspace_id=p_w AND job_id=p_id;
 IF j.job_id IS NULL OR j.status NOT IN ('queued','retry_wait','leased','running') THEN RAISE EXCEPTION 'AI_INTEGRATED_REVOCATION_DENIED' USING ERRCODE='42501'; END IF;
 INSERT INTO ai_runtime.execution_revocations VALUES(p_w,p_id,actor,p_s,clock_timestamp());
 PERFORM ai_runtime.integrated_sync(p_w);RETURN ai_runtime.integrated_projection(p_w,p_id);
END $$;
CREATE FUNCTION ai_runtime.worker_integrated_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; j public.ai_jobs;
BEGIN
 b:=ai_runtime.require_binding('worker');
 PERFORM ai_runtime.integrated_lock(b.workspace_id);PERFORM ai_runtime.require_worker(b);
 PERFORM ai_runtime.integrated_sync(b.workspace_id);
 PERFORM public.ai_job_maintain(b.workspace_id,b.worker_id);
 PERFORM ai_runtime.integrated_sync(b.workspace_id);
 j:=public.ai_job_claim(b.workspace_id,b.worker_id);
 PERFORM ai_runtime.integrated_sync(b.workspace_id);
 IF j.job_id IS NULL THEN RETURN NULL; END IF;
 IF NOT ai_runtime.integrated_authority(b.workspace_id,j.job_id) OR NOT EXISTS(SELECT 1 FROM public.ai_jobs WHERE workspace_id=b.workspace_id AND job_id=j.job_id AND status='leased' AND lease_id=j.lease_id)
 THEN RAISE EXCEPTION 'AI_INTEGRATED_CLAIM_DENIED' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('executionId',j.job_id,'leaseId',j.lease_id,'fence',j.fence);
END $$;
CREATE FUNCTION ai_runtime.worker_integrated_begin(p_id uuid,p_lease uuid,p_fence integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; p ai_runtime.execution_proposals; a public.ai_meter_attempts; j public.ai_jobs;
BEGIN
 b:=ai_runtime.require_binding('worker');PERFORM ai_runtime.integrated_lock(b.workspace_id);PERFORM ai_runtime.require_worker(b);
 IF NOT ai_runtime.integrated_authority(b.workspace_id,p_id) THEN RAISE EXCEPTION 'AI_INTEGRATED_BEGIN_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM ai_runtime.execution_proposals WHERE workspace_id=b.workspace_id AND execution_id=p_id;
 SELECT * INTO a FROM public.ai_meter_attempts WHERE workspace_id=b.workspace_id AND attempt_id=p.attempt_id;
 IF a.attempt_id IS NULL OR a.status<>'reserved' THEN RAISE EXCEPTION 'AI_INTEGRATED_BEGIN_DENIED' USING ERRCODE='42501'; END IF;
 j:=public.ai_job_advance(b.workspace_id,b.worker_id,p_id,p_lease,p_fence,'start');
 a:=public.ai_meter_transition(b.workspace_id,p.creator_id,p.initiating_session_id,p.attempt_id,a.revision,'begin');
 IF j.status<>'running' OR a.status<>'inflight' THEN RAISE EXCEPTION 'AI_INTEGRATED_PAIR_INCONSISTENT' USING ERRCODE='23514'; END IF;
 RETURN ai_runtime.integrated_projection(b.workspace_id,p_id);
END $$;
CREATE FUNCTION ai_runtime.worker_integrated_finish(p_id uuid,p_lease uuid,p_fence integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; p ai_runtime.execution_proposals; a public.ai_meter_attempts; j public.ai_jobs;
BEGIN
 b:=ai_runtime.require_binding('worker');PERFORM ai_runtime.integrated_lock(b.workspace_id);PERFORM ai_runtime.require_worker(b);
 IF NOT ai_runtime.integrated_authority(b.workspace_id,p_id) THEN RAISE EXCEPTION 'AI_INTEGRATED_FINISH_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM ai_runtime.execution_proposals WHERE workspace_id=b.workspace_id AND execution_id=p_id;
 SELECT * INTO a FROM public.ai_meter_attempts WHERE workspace_id=b.workspace_id AND attempt_id=p.attempt_id;
 IF a.attempt_id IS NULL OR a.status<>'inflight' THEN RAISE EXCEPTION 'AI_INTEGRATED_FINISH_DENIED' USING ERRCODE='42501'; END IF;
 j:=public.ai_job_advance(b.workspace_id,b.worker_id,p_id,p_lease,p_fence,'run_fixture');
 IF p.fixture='success' AND j.status='completed' THEN
  a:=public.ai_meter_receipt(b.workspace_id,p.creator_id,p.initiating_session_id,p.attempt_id,a.revision,p.observation_id,
   'observe','reported',4,2,'confirmed_no_inflight','success',NULL);
  IF a.status<>'settled' OR a.settled_microunits<>50 THEN RAISE EXCEPTION 'AI_INTEGRATED_PAIR_INCONSISTENT' USING ERRCODE='23514'; END IF;
 ELSIF p.fixture='ambiguous' AND j.status='reconciliation_required' THEN
  a:=public.ai_meter_receipt(b.workspace_id,p.creator_id,p.initiating_session_id,p.attempt_id,a.revision,p.observation_id,
   'observe','unknown',NULL,NULL,'ambiguous','failure','timeout');
  IF a.status<>'reconciliation_required' OR a.held_microunits<>125 THEN RAISE EXCEPTION 'AI_INTEGRATED_PAIR_INCONSISTENT' USING ERRCODE='23514'; END IF;
 ELSE RAISE EXCEPTION 'AI_INTEGRATED_PAIR_INCONSISTENT' USING ERRCODE='23514'; END IF;
 RETURN ai_runtime.integrated_projection(b.workspace_id,p_id);
END $$;
CREATE FUNCTION ai_runtime.worker_integrated_recover() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; n integer;
BEGIN
 b:=ai_runtime.require_binding('worker');PERFORM ai_runtime.integrated_lock(b.workspace_id);PERFORM ai_runtime.require_worker(b);
 n:=ai_runtime.integrated_sync(b.workspace_id);n:=n+public.ai_job_maintain(b.workspace_id,b.worker_id);n:=n+ai_runtime.integrated_sync(b.workspace_id);RETURN n;
END $$;
CREATE FUNCTION ai_runtime.app_reconcile_execution(p_w uuid,p_s uuid,p_digest text,p_id uuid,p_resolution text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b ai_runtime.bindings; p ai_runtime.execution_proposals; d ai_runtime.execution_decisions; r ai_runtime.execution_resolutions; j public.ai_jobs; a public.ai_meter_attempts; actor uuid;
BEGIN
 b:=ai_runtime.require_binding('application');
 IF b.workspace_id IS DISTINCT FROM p_w OR p_resolution IS NULL OR p_resolution NOT IN ('reported_completed','confirmed_no_charge')
 THEN RAISE EXCEPTION 'AI_INTEGRATED_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM ai_runtime.integrated_lock(p_w); actor:=ai_runtime.require_actor(p_w,p_s,p_digest);
 SELECT * INTO p FROM ai_runtime.execution_proposals WHERE workspace_id=p_w AND execution_id=p_id;
 SELECT * INTO d FROM ai_runtime.execution_decisions WHERE workspace_id=p_w AND execution_id=p_id;
 IF p.execution_id IS NULL OR d.execution_id IS NULL OR d.decision<>'approve' OR actor IN (p.creator_id,d.approver_id)
 OR NOT public.ai_job_actor(p_w,actor,p_s,true) THEN RAISE EXCEPTION 'AI_INTEGRATED_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM ai_runtime.execution_resolutions WHERE workspace_id=p_w AND execution_id=p_id;
 IF FOUND THEN
  IF (r.reviewer_id,r.reviewer_session_id,r.resolution) IS DISTINCT FROM (actor,p_s,p_resolution)
  THEN RAISE EXCEPTION 'AI_INTEGRATED_REVIEW_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN ai_runtime.integrated_projection(p_w,p_id);
 END IF;
 SELECT * INTO j FROM public.ai_jobs WHERE workspace_id=p_w AND job_id=p_id;
 SELECT * INTO a FROM public.ai_meter_attempts WHERE workspace_id=p_w AND attempt_id=p.attempt_id;
 IF j.job_id IS NULL OR a.attempt_id IS NULL OR j.status<>'reconciliation_required' OR a.status<>'reconciliation_required'
 THEN RAISE EXCEPTION 'AI_INTEGRATED_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 IF p_resolution='reported_completed' THEN
  a:=public.ai_meter_receipt(p_w,actor,p_s,p.attempt_id,a.revision,p.resolution_id,'reported','reported',4,2,NULL,NULL,NULL);
  j:=public.ai_job_review(p_w,actor,p_s,p_id,j.revision,'confirm_completed');
 ELSE
  a:=public.ai_meter_receipt(p_w,actor,p_s,p.attempt_id,a.revision,p.resolution_id,'confirmed_no_charge','unknown',NULL,NULL,NULL,NULL,NULL);
  j:=public.ai_job_review(p_w,actor,p_s,p_id,j.revision,'confirm_no_effect');
 END IF;
 INSERT INTO ai_runtime.execution_resolutions VALUES(p_w,p_id,actor,p_s,p_resolution,clock_timestamp());
 RETURN ai_runtime.integrated_projection(p_w,p_id);
END $$;
RESET ROLE;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ai_runtime FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai_runtime.integrated_lock(uuid),ai_runtime.integrated_price(uuid,uuid,timestamptz),ai_runtime.integrated_projection(uuid,uuid),
 ai_runtime.integrated_authority(uuid,uuid),ai_runtime.integrated_sync(uuid) TO @DEFINER@;
ALTER FUNCTION ai_runtime.app_propose(uuid,uuid,text,uuid,uuid,text) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.app_decide(uuid,uuid,text,uuid,text) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.app_execution_status(uuid,uuid,text,uuid) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.app_revoke_execution(uuid,uuid,text,uuid) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.app_reconcile_execution(uuid,uuid,text,uuid,text) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.worker_integrated_claim() OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.worker_integrated_begin(uuid,uuid,integer) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.worker_integrated_finish(uuid,uuid,integer) OWNER TO @DEFINER@;
ALTER FUNCTION ai_runtime.worker_integrated_recover() OWNER TO @DEFINER@;
REVOKE CREATE ON SCHEMA ai_runtime FROM @DEFINER@;
