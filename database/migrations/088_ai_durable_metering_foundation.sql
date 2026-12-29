-- AIO.9B: synthetic owner-only durable metering candidate. Migration runner owns transaction.
-- No live provider, customer invoice, payment, subscription, runtime role or business mutation.
CREATE TABLE public.ai_meter_accounts (
 workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE RESTRICT
);
CREATE TABLE public.ai_meter_periods (
 workspace_id uuid NOT NULL REFERENCES public.ai_meter_accounts(workspace_id) ON DELETE RESTRICT,
 period_id uuid NOT NULL, currency text NOT NULL CHECK(currency~'^[A-Z]{3}$'),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 limit_microunits bigint NOT NULL CHECK(limit_microunits BETWEEN 0 AND 9007199254740991),
 PRIMARY KEY(workspace_id,period_id), UNIQUE(workspace_id,period_id,currency),
 CHECK(isfinite(starts_at) AND isfinite(ends_at) AND starts_at<ends_at AND ends_at<=starts_at+interval '366 days'),
 CHECK(period_id<>'00000000-0000-0000-0000-000000000000'::uuid)
);
CREATE TABLE public.ai_meter_rates (
 workspace_id uuid NOT NULL REFERENCES public.ai_meter_accounts(workspace_id) ON DELETE RESTRICT,
 registry_version text NOT NULL CHECK(registry_version~'^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
 provider_id text NOT NULL CHECK(provider_id~'^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
 model_id text NOT NULL CHECK(model_id~'^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
 price_version text NOT NULL CHECK(price_version~'^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
 currency text NOT NULL CHECK(currency~'^[A-Z]{3}$'),
 input_rate bigint NOT NULL CHECK(input_rate BETWEEN 0 AND 9007199254740991),
 output_rate bigint NOT NULL CHECK(output_rate BETWEEN 0 AND 9007199254740991),
 PRIMARY KEY(workspace_id,registry_version,provider_id,model_id,price_version,currency),
 UNIQUE(workspace_id,registry_version,provider_id,model_id)
);
CREATE TABLE public.ai_meter_requests (
 workspace_id uuid NOT NULL,
 request_id uuid NOT NULL, run_id uuid NOT NULL, period_id uuid NOT NULL, currency text NOT NULL,
 creator_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 initiating_session_id uuid NOT NULL,
 policy_version text NOT NULL CHECK(policy_version~'^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
 request_fingerprint text NOT NULL CHECK(request_fingerprint~'^[a-f0-9]{64}$'),
 input_max integer NOT NULL CHECK(input_max BETWEEN 1 AND 100000000),
 output_max integer NOT NULL CHECK(output_max BETWEEN 1 AND 100000000),
 request_limit bigint NOT NULL CHECK(request_limit BETWEEN 0 AND 9007199254740991),
 max_fallbacks integer NOT NULL CHECK(max_fallbacks BETWEEN 0 AND 3),
 CHECK(request_id<>'00000000-0000-0000-0000-000000000000'::uuid AND run_id<>'00000000-0000-0000-0000-000000000000'::uuid),
 PRIMARY KEY(workspace_id,request_id), UNIQUE(workspace_id,run_id), UNIQUE(workspace_id,request_id,period_id,currency),
 FOREIGN KEY(workspace_id,period_id,currency) REFERENCES public.ai_meter_periods(workspace_id,period_id,currency) ON DELETE RESTRICT
);
CREATE TABLE public.ai_meter_attempts (
 workspace_id uuid NOT NULL, attempt_id uuid NOT NULL, request_id uuid NOT NULL, period_id uuid NOT NULL, currency text NOT NULL,
 registry_version text NOT NULL,provider_id text NOT NULL,model_id text NOT NULL,price_version text NOT NULL,
 attempt_no integer NOT NULL CHECK(attempt_no BETWEEN 1 AND 4),
 reserved_at timestamptz NOT NULL,expires_at timestamptz NOT NULL CHECK(expires_at>reserved_at AND expires_at<=reserved_at+interval '120 seconds'),
 reserved_microunits numeric(38,0) NOT NULL CHECK(reserved_microunits BETWEEN 0 AND 9007199254740991),
 held_microunits numeric(38,0) NOT NULL CHECK(held_microunits>=0),
 settled_microunits numeric(38,0) NOT NULL DEFAULT 0 CHECK(settled_microunits>=0),
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','inflight','settled','released','reconciliation_required')),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 4),
 usage_state text NOT NULL DEFAULT 'unknown' CHECK(usage_state IN ('unknown','estimated','reported')),
 input_tokens integer CHECK(input_tokens BETWEEN 0 AND 100000000),
 output_tokens integer CHECK(output_tokens BETWEEN 0 AND 100000000),
 disposition text CHECK(disposition IN ('confirmed_no_inflight','ambiguous','not_dispatched')),
 outcome text CHECK(outcome IN ('success','failure')),
 failure text CHECK(failure IN ('unavailable','rate_limited','timeout','invalid_output','denied','internal','invalid_input','budget_exceeded','conflict')),
 overrun boolean NOT NULL DEFAULT false,
 reviewer_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
 last_receipt_id uuid, last_receipt_payload jsonb,
 CHECK(attempt_id<>'00000000-0000-0000-0000-000000000000'::uuid),
 PRIMARY KEY(workspace_id,attempt_id), UNIQUE(workspace_id,request_id,attempt_no), UNIQUE(workspace_id,request_id,provider_id,model_id),
 FOREIGN KEY(workspace_id,request_id,period_id,currency) REFERENCES public.ai_meter_requests(workspace_id,request_id,period_id,currency) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,registry_version,provider_id,model_id,price_version,currency) REFERENCES public.ai_meter_rates(workspace_id,registry_version,provider_id,model_id,price_version,currency) ON DELETE RESTRICT,
 CHECK((usage_state='unknown' AND input_tokens IS NULL AND output_tokens IS NULL) OR (usage_state IN ('estimated','reported') AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL)),
 CHECK((outcome IS NULL AND failure IS NULL) OR (outcome='success' AND failure IS NULL AND disposition='confirmed_no_inflight') OR (outcome='failure' AND failure IS NOT NULL)),
 CHECK((status IN ('reserved','inflight') AND held_microunits=reserved_microunits AND settled_microunits=0)
 OR (status='reconciliation_required' AND held_microunits>=reserved_microunits AND settled_microunits=0)
 OR (status='settled' AND held_microunits=0 AND usage_state='reported')
 OR (status='released' AND held_microunits=0 AND settled_microunits=0)),
 CHECK((last_receipt_id IS NULL)=(last_receipt_payload IS NULL))
);
CREATE INDEX ai_meter_attempts_period ON public.ai_meter_attempts(workspace_id,period_id,status);
CREATE TABLE public.ai_meter_events (
 workspace_id uuid NOT NULL, attempt_id uuid NOT NULL, revision bigint NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(), prior_status text, status text NOT NULL,
 held_microunits numeric(38,0) NOT NULL, settled_microunits numeric(38,0) NOT NULL, overrun boolean NOT NULL,
 usage_state text NOT NULL,input_tokens integer,output_tokens integer,disposition text,outcome text,failure text,
 reviewer_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,receipt_id uuid,receipt_payload jsonb,
 PRIMARY KEY(workspace_id,attempt_id,revision), UNIQUE(workspace_id,receipt_id),
 FOREIGN KEY(workspace_id,attempt_id) REFERENCES public.ai_meter_attempts(workspace_id,attempt_id) ON DELETE RESTRICT,
 CHECK((receipt_id IS NULL)=(receipt_payload IS NULL))
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['ai_meter_accounts','ai_meter_periods','ai_meter_rates','ai_meter_requests','ai_meter_attempts','ai_meter_events'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('CREATE POLICY owner_rehearsal ON public.%I FOR ALL USING (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid=%L::regclass))) WITH CHECK (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid=%L::regclass)))',t,'public.'||t,'public.'||t);
 END LOOP;
END $$;
CREATE FUNCTION public.ai_meter_lock(p_w uuid) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'AI_METER_READ_COMMITTED_REQUIRED' USING ERRCODE='25001'; END IF;
 PERFORM 1 FROM public.ai_meter_accounts WHERE workspace_id=p_w FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_METER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
END $$;
CREATE FUNCTION public.ai_meter_immutable() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'AI_METER_IMMUTABLE' USING ERRCODE='23514'; END $$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['ai_meter_accounts','ai_meter_periods','ai_meter_rates','ai_meter_requests','ai_meter_events'] LOOP
  EXECUTE format('CREATE TRIGGER ai_meter_immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.ai_meter_immutable()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['ai_meter_accounts','ai_meter_periods','ai_meter_rates','ai_meter_requests','ai_meter_attempts','ai_meter_events'] LOOP
  EXECUTE format('CREATE TRIGGER ai_meter_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.ai_meter_immutable()',t);
 END LOOP;
END $$;
CREATE FUNCTION public.ai_meter_period_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.ai_meter_lock(NEW.workspace_id);
 IF EXISTS(SELECT 1 FROM public.ai_meter_periods p WHERE p.workspace_id=NEW.workspace_id AND p.starts_at<NEW.ends_at AND NEW.starts_at<p.ends_at)
 THEN RAISE EXCEPTION 'AI_METER_PERIOD_OVERLAP' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_meter_period_guard BEFORE INSERT ON public.ai_meter_periods FOR EACH ROW EXECUTE FUNCTION public.ai_meter_period_guard();
CREATE FUNCTION public.ai_meter_rate_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.ai_meter_lock(NEW.workspace_id);
 IF EXISTS(SELECT 1 FROM public.ai_meter_rates r WHERE r.workspace_id=NEW.workspace_id AND r.provider_id=NEW.provider_id
  AND r.model_id=NEW.model_id AND r.price_version=NEW.price_version AND (r.currency,r.input_rate,r.output_rate) IS DISTINCT FROM (NEW.currency,NEW.input_rate,NEW.output_rate))
 THEN RAISE EXCEPTION 'AI_METER_PRICE_VERSION_DRIFT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_meter_rate_guard BEFORE INSERT ON public.ai_meter_rates FOR EACH ROW EXECUTE FUNCTION public.ai_meter_rate_guard();
CREATE FUNCTION public.ai_meter_attempt_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'AI_METER_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF (NEW.workspace_id,NEW.attempt_id,NEW.request_id,NEW.period_id,NEW.currency,NEW.registry_version,NEW.provider_id,NEW.model_id,NEW.price_version,NEW.attempt_no,NEW.reserved_at,NEW.expires_at,NEW.reserved_microunits)
 IS DISTINCT FROM (OLD.workspace_id,OLD.attempt_id,OLD.request_id,OLD.period_id,OLD.currency,OLD.registry_version,OLD.provider_id,OLD.model_id,OLD.price_version,OLD.attempt_no,OLD.reserved_at,OLD.expires_at,OLD.reserved_microunits)
 OR NEW.revision<>OLD.revision+1 OR (OLD.overrun AND NOT NEW.overrun)
 OR NOT (CASE OLD.status WHEN 'reserved' THEN NEW.status IN ('inflight','released')
 WHEN 'inflight' THEN NEW.status IN ('settled','released','reconciliation_required')
 WHEN 'reconciliation_required' THEN NEW.status IN ('settled','released') ELSE false END)
 THEN RAISE EXCEPTION 'AI_METER_TRANSITION_DENIED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_meter_attempt_guard BEFORE UPDATE OR DELETE ON public.ai_meter_attempts FOR EACH ROW EXECUTE FUNCTION public.ai_meter_attempt_guard();
CREATE FUNCTION public.ai_meter_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO public.ai_meter_events(workspace_id,attempt_id,revision,prior_status,status,held_microunits,settled_microunits,overrun,usage_state,input_tokens,output_tokens,disposition,outcome,failure,reviewer_id,receipt_id,receipt_payload)
 VALUES(NEW.workspace_id,NEW.attempt_id,NEW.revision,CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.status END,NEW.status,NEW.held_microunits,NEW.settled_microunits,NEW.overrun,NEW.usage_state,NEW.input_tokens,NEW.output_tokens,NEW.disposition,NEW.outcome,NEW.failure,NEW.reviewer_id,NEW.last_receipt_id,NEW.last_receipt_payload);
 RETURN NEW;
END $$;
CREATE TRIGGER ai_meter_event AFTER INSERT OR UPDATE ON public.ai_meter_attempts FOR EACH ROW EXECUTE FUNCTION public.ai_meter_event();
-- Separate round-up per direction; exact NUMERIC preserves overrun beyond bigint/JS safe range.
CREATE FUNCTION public.ai_meter_cost(p_input integer,p_output integer,p_inrate bigint,p_outrate bigint) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT div(p_input::numeric*p_inrate::numeric+999999,1000000)+div(p_output::numeric*p_outrate::numeric+999999,1000000)
$$;
CREATE FUNCTION public.ai_meter_reserve(p_w uuid,p_u uuid,p_s uuid,p_period uuid,p_request uuid,p_run uuid,p_attempt uuid,
 p_registry text,p_provider text,p_model text,p_price text,p_currency text,p_policy text,p_fingerprint text,
 p_input integer,p_output integer,p_request_limit bigint,p_fallbacks integer)
RETURNS public.ai_meter_attempts LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.ai_meter_attempts; r public.ai_meter_requests; b public.ai_meter_periods; rate public.ai_meter_rates; n timestamptz; cost numeric; used numeric; held numeric; cnt integer; blocked boolean;
BEGIN
 PERFORM public.ai_meter_lock(p_w);
 IF NOT public.ai_job_actor(p_w,p_u,p_s) THEN RAISE EXCEPTION 'AI_METER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.ai_meter_requests WHERE workspace_id=p_w AND request_id=p_request;
 IF FOUND AND (r.run_id,r.period_id,r.currency,r.creator_id,r.initiating_session_id,r.policy_version,r.request_fingerprint,r.input_max,r.output_max,r.request_limit,r.max_fallbacks)
 IS DISTINCT FROM (p_run,p_period,p_currency,p_u,p_s,p_policy,p_fingerprint,p_input,p_output,p_request_limit,p_fallbacks)
 THEN RAISE EXCEPTION 'AI_METER_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
 SELECT * INTO a FROM public.ai_meter_attempts WHERE workspace_id=p_w AND attempt_id=p_attempt;
 IF FOUND THEN
  IF (a.request_id,a.period_id,a.registry_version,a.provider_id,a.model_id,a.price_version,a.currency)
  IS DISTINCT FROM (p_request,p_period,p_registry,p_provider,p_model,p_price,p_currency)
  THEN RAISE EXCEPTION 'AI_METER_ATTEMPT_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN a;
 END IF;
 SELECT * INTO b FROM public.ai_meter_periods WHERE workspace_id=p_w AND period_id=p_period AND currency=p_currency;
 n:=clock_timestamp();
 IF NOT FOUND OR n<b.starts_at OR n>=b.ends_at THEN RAISE EXCEPTION 'AI_METER_PERIOD_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO rate FROM public.ai_meter_rates WHERE workspace_id=p_w AND registry_version=p_registry AND provider_id=p_provider AND model_id=p_model AND price_version=p_price AND currency=p_currency;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_METER_PRICE_UNAVAILABLE' USING ERRCODE='23514'; END IF;
 IF p_input IS NULL OR p_output IS NULL OR p_input NOT BETWEEN 1 AND 100000000 OR p_output NOT BETWEEN 1 AND 100000000
 OR p_input+p_output>100000000 OR p_request_limit IS NULL OR p_request_limit NOT BETWEEN 0 AND 9007199254740991 OR p_fallbacks IS NULL OR p_fallbacks NOT BETWEEN 0 AND 3
 THEN RAISE EXCEPTION 'AI_METER_INVALID_BOUNDS' USING ERRCODE='23514'; END IF;
 cost:=public.ai_meter_cost(p_input,p_output,rate.input_rate,rate.output_rate);
 SELECT count(*)::int,coalesce(sum(held_microunits+settled_microunits),0),coalesce(bool_or(overrun),false) INTO cnt,held,blocked
 FROM public.ai_meter_attempts WHERE workspace_id=p_w AND period_id=p_period;
 IF blocked OR cnt>=256 OR held+cost>b.limit_microunits THEN RAISE EXCEPTION 'AI_METER_BUDGET_DENIED' USING ERRCODE='23514'; END IF;
 -- Sticky incident/unknown holds in old periods are not hidden by rollover. Any previous-period
 -- overrun or unresolved hold blocks a new period until a separately designed remediation gate.
 IF EXISTS(SELECT 1 FROM public.ai_meter_attempts WHERE workspace_id=p_w AND period_id<>p_period AND (overrun OR status IN ('reserved','inflight','reconciliation_required')))
 THEN RAISE EXCEPTION 'AI_METER_PRIOR_PERIOD_HOLD' USING ERRCODE='23514'; END IF;
 SELECT count(*)::int,coalesce(sum(settled_microunits),0) INTO cnt,used FROM public.ai_meter_attempts WHERE workspace_id=p_w AND request_id=p_request;
 IF cnt>p_fallbacks OR used+cost>p_request_limit
 OR EXISTS(SELECT 1 FROM public.ai_meter_attempts t WHERE t.workspace_id=p_w AND t.request_id=p_request AND
  (t.status NOT IN ('settled','released') OR t.overrun OR t.outcome IS DISTINCT FROM 'failure' OR t.disposition IS DISTINCT FROM 'confirmed_no_inflight' OR t.failure IS NULL OR t.failure NOT IN ('unavailable','rate_limited') OR t.provider_id<>p_provider))
 THEN RAISE EXCEPTION 'AI_METER_FALLBACK_DENIED' USING ERRCODE='23514'; END IF;
 IF r.request_id IS NULL THEN
  INSERT INTO public.ai_meter_requests(workspace_id,request_id,run_id,period_id,currency,creator_id,initiating_session_id,policy_version,request_fingerprint,input_max,output_max,request_limit,max_fallbacks)
  VALUES(p_w,p_request,p_run,p_period,p_currency,p_u,p_s,p_policy,p_fingerprint,p_input,p_output,p_request_limit,p_fallbacks);
 END IF;
 INSERT INTO public.ai_meter_attempts(workspace_id,attempt_id,request_id,period_id,currency,registry_version,provider_id,model_id,price_version,attempt_no,reserved_at,expires_at,reserved_microunits,held_microunits)
 VALUES(p_w,p_attempt,p_request,p_period,p_currency,p_registry,p_provider,p_model,p_price,cnt+1,n,least(n+interval '120 seconds',b.ends_at),cost,cost) RETURNING * INTO a;
 RETURN a;
END $$;
CREATE FUNCTION public.ai_meter_transition(p_w uuid,p_u uuid,p_s uuid,p_attempt uuid,p_revision bigint,p_action text)
RETURNS public.ai_meter_attempts LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.ai_meter_attempts; r public.ai_meter_requests; n timestamptz;
BEGIN
 PERFORM public.ai_meter_lock(p_w);
 IF NOT public.ai_job_actor(p_w,p_u,p_s) THEN RAISE EXCEPTION 'AI_METER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.ai_meter_attempts WHERE workspace_id=p_w AND attempt_id=p_attempt FOR UPDATE;
 SELECT * INTO r FROM public.ai_meter_requests WHERE workspace_id=p_w AND request_id=a.request_id;
 IF a.attempt_id IS NULL OR r.creator_id IS DISTINCT FROM p_u OR r.initiating_session_id IS DISTINCT FROM p_s OR a.revision IS DISTINCT FROM p_revision OR a.status<>'reserved' OR p_action IS NULL OR p_action NOT IN ('begin','release')
 THEN RAISE EXCEPTION 'AI_METER_TRANSITION_DENIED' USING ERRCODE='42501'; END IF;
 n:=clock_timestamp();
 IF p_action='begin' AND (n>=a.expires_at OR EXISTS(SELECT 1 FROM public.ai_meter_attempts WHERE workspace_id=p_w AND (overrun OR (period_id<>a.period_id AND status IN ('reserved','inflight','reconciliation_required')))))
 THEN RAISE EXCEPTION 'AI_METER_BEGIN_DENIED' USING ERRCODE='23514'; END IF;
 UPDATE public.ai_meter_attempts SET status=CASE WHEN p_action='begin' THEN 'inflight' ELSE 'released' END,
 held_microunits=CASE WHEN p_action='begin' THEN held_microunits ELSE 0 END,
 disposition=CASE WHEN p_action='release' THEN 'not_dispatched' END,revision=revision+1
 WHERE workspace_id=p_w AND attempt_id=p_attempt RETURNING * INTO a;
 RETURN a;
END $$;
-- One command handles observations and independent owner reconciliation. Receipt payload is generated
-- from bound scalar fields, never free-form provider messages or raw usage JSON.
CREATE FUNCTION public.ai_meter_receipt(p_w uuid,p_u uuid,p_s uuid,p_attempt uuid,p_revision bigint,p_receipt uuid,
 p_action text,p_usage text,p_input integer,p_output integer,p_disposition text,p_outcome text,p_failure text)
RETURNS public.ai_meter_attempts LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.ai_meter_attempts; r public.ai_meter_requests; rate public.ai_meter_rates; old public.ai_meter_events; payload jsonb;
 cost numeric:=0; next_state text; over boolean; held numeric:=0; settled numeric:=0; review boolean;
BEGIN
 PERFORM public.ai_meter_lock(p_w);
 IF p_action IS NULL OR p_action NOT IN ('observe','reported','confirmed_no_charge') OR p_receipt IS NULL OR p_receipt='00000000-0000-0000-0000-000000000000'::uuid
 THEN RAISE EXCEPTION 'AI_METER_RECEIPT_INVALID' USING ERRCODE='23514'; END IF;
 review:=p_action<>'observe';
 IF NOT public.ai_job_actor(p_w,p_u,p_s,review) THEN RAISE EXCEPTION 'AI_METER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.ai_meter_attempts WHERE workspace_id=p_w AND attempt_id=p_attempt FOR UPDATE;
 SELECT * INTO r FROM public.ai_meter_requests WHERE workspace_id=p_w AND request_id=a.request_id;
 IF a.attempt_id IS NULL OR (review AND r.creator_id=p_u) OR (NOT review AND (r.creator_id IS DISTINCT FROM p_u OR r.initiating_session_id IS DISTINCT FROM p_s))
 THEN RAISE EXCEPTION 'AI_METER_RECEIPT_DENIED' USING ERRCODE='42501'; END IF;
 payload:=jsonb_build_array(p_action,p_revision,p_u,p_s,p_usage,p_input,p_output,p_disposition,p_outcome,p_failure);
 SELECT * INTO old FROM public.ai_meter_events WHERE workspace_id=p_w AND receipt_id=p_receipt;
 IF FOUND THEN
  IF old.attempt_id<>p_attempt OR old.receipt_payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'AI_METER_RECEIPT_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN a;
 END IF;
 IF a.revision IS DISTINCT FROM p_revision OR a.status<>(CASE WHEN review THEN 'reconciliation_required' ELSE 'inflight' END)
 THEN RAISE EXCEPTION 'AI_METER_RECEIPT_STALE' USING ERRCODE='42501'; END IF;
 IF p_usage IS NULL OR NOT ((p_usage='unknown' AND p_input IS NULL AND p_output IS NULL) OR
   (p_usage IN ('reported','estimated') AND p_input IS NOT NULL AND p_output IS NOT NULL AND p_input BETWEEN 0 AND 100000000 AND p_output BETWEEN 0 AND 100000000))
 THEN RAISE EXCEPTION 'AI_METER_USAGE_INVALID' USING ERRCODE='23514'; END IF;
 IF review THEN
  IF p_disposition IS NOT NULL OR p_outcome IS NOT NULL OR p_failure IS NOT NULL OR (p_action='reported' AND p_usage<>'reported') OR
  (p_action='confirmed_no_charge' AND (p_usage<>'unknown' OR (a.usage_state='reported' AND (a.input_tokens>0 OR a.output_tokens>0))))
  THEN RAISE EXCEPTION 'AI_METER_RESOLUTION_INVALID' USING ERRCODE='23514'; END IF;
 ELSE
  IF p_disposition IS NULL OR p_disposition NOT IN ('confirmed_no_inflight','ambiguous','not_dispatched') OR p_outcome IS NULL OR p_outcome NOT IN ('success','failure')
  OR (p_outcome='success' AND (p_failure IS NOT NULL OR p_disposition<>'confirmed_no_inflight'))
  OR (p_outcome='failure' AND (p_failure IS NULL OR p_failure NOT IN ('unavailable','rate_limited','timeout','invalid_output','denied','internal','invalid_input','budget_exceeded','conflict')))
  THEN RAISE EXCEPTION 'AI_METER_OBSERVATION_INVALID' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO rate FROM public.ai_meter_rates WHERE (workspace_id,registry_version,provider_id,model_id,price_version,currency)=(a.workspace_id,a.registry_version,a.provider_id,a.model_id,a.price_version,a.currency);
 IF p_usage<>'unknown' THEN cost:=public.ai_meter_cost(p_input,p_output,rate.input_rate,rate.output_rate); END IF;
 over:=a.overrun OR (p_usage<>'unknown' AND (p_input>r.input_max OR p_output>r.output_max OR cost>a.reserved_microunits));
 IF p_action='confirmed_no_charge' OR (NOT review AND p_disposition='not_dispatched' AND p_usage='unknown') THEN next_state:='released';
 ELSIF p_action='reported' OR (NOT review AND p_disposition='confirmed_no_inflight' AND p_usage='reported') THEN next_state:='settled';settled:=cost;
 ELSE next_state:='reconciliation_required';held:=greatest(a.reserved_microunits,cost); END IF;
 UPDATE public.ai_meter_attempts SET status=next_state,revision=revision+1,held_microunits=held,settled_microunits=settled,
 usage_state=p_usage,input_tokens=p_input,output_tokens=p_output,disposition=CASE WHEN review THEN disposition ELSE p_disposition END,
 outcome=CASE WHEN review THEN outcome ELSE p_outcome END,failure=CASE WHEN review THEN failure ELSE p_failure END,
 overrun=over,reviewer_id=CASE WHEN review THEN p_u END,last_receipt_id=p_receipt,last_receipt_payload=payload
 WHERE workspace_id=p_w AND attempt_id=p_attempt RETURNING * INTO a;
 RETURN a;
END $$;
CREATE FUNCTION public.ai_meter_maintain(p_w uuid,p_u uuid,p_s uuid) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE cnt integer; n timestamptz;
BEGIN
 PERFORM public.ai_meter_lock(p_w);
 IF NOT public.ai_job_actor(p_w,p_u,p_s,true) THEN RAISE EXCEPTION 'AI_METER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 n:=clock_timestamp();
 UPDATE public.ai_meter_attempts SET status=CASE WHEN status='reserved' THEN 'released' ELSE 'reconciliation_required' END,
 held_microunits=CASE WHEN status='reserved' THEN 0 ELSE held_microunits END,
 disposition=CASE WHEN status='reserved' THEN 'not_dispatched' ELSE 'ambiguous' END,revision=revision+1
 WHERE workspace_id=p_w AND status IN ('reserved','inflight') AND expires_at<=n;
 GET DIAGNOSTICS cnt=ROW_COUNT; RETURN cnt;
END $$;
CREATE FUNCTION public.ai_meter_report(p_w uuid,p_u uuid,p_s uuid,p_period uuid)
RETURNS TABLE(currency text,limit_microunits bigint,held_microunits numeric,settled_microunits numeric,available_microunits numeric,overage_microunits numeric,blocked boolean,attempt_count bigint,unresolved_count bigint)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.ai_meter_lock(p_w);
 IF NOT public.ai_job_actor(p_w,p_u,p_s) THEN RAISE EXCEPTION 'AI_METER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT p.currency,p.limit_microunits,coalesce(sum(a.held_microunits),0),coalesce(sum(a.settled_microunits),0),
 greatest(0::numeric,p.limit_microunits-coalesce(sum(a.held_microunits+a.settled_microunits),0)),
 greatest(0::numeric,coalesce(sum(a.held_microunits+a.settled_microunits),0)-p.limit_microunits),
 coalesce(bool_or(a.overrun),false) OR EXISTS(SELECT 1 FROM public.ai_meter_attempts z WHERE z.workspace_id=p_w AND z.period_id<>p_period AND (z.overrun OR z.status IN ('reserved','inflight','reconciliation_required'))),
 count(a.attempt_id),count(a.attempt_id) FILTER(WHERE a.status='reconciliation_required')
 FROM public.ai_meter_periods p LEFT JOIN public.ai_meter_attempts a ON a.workspace_id=p.workspace_id AND a.period_id=p.period_id
 WHERE p.workspace_id=p_w AND p.period_id=p_period GROUP BY p.currency,p.limit_microunits;
END $$;
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT p.oid::regprocedure signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname~'^ai_meter_' LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',r.signature);
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
 WHERE n.nspname='public' AND c.relname IN ('ai_meter_accounts','ai_meter_periods','ai_meter_rates','ai_meter_requests','ai_meter_attempts','ai_meter_events') AND a.grantee<>c.relowner)
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 WHERE n.nspname='public' AND p.proname~'^ai_meter_' AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'AI_METER_UNREVIEWED_DEFAULT_PRIVILEGES'; END IF;
END $$;
