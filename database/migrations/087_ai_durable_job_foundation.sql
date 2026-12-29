-- AIO.8B: owner-only synthetic durable job ledger. Runner owns transaction.
-- No runtime role grants, provider dispatch, service credentials or domain effects.
CREATE TABLE public.ai_job_queues (
 workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE RESTRICT
);
CREATE TABLE public.ai_job_workers (
 workspace_id uuid NOT NULL REFERENCES public.ai_job_queues(workspace_id) ON DELETE RESTRICT,
 worker_id uuid NOT NULL,
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 PRIMARY KEY(workspace_id, worker_id)
);
CREATE TABLE public.ai_jobs (
 workspace_id uuid NOT NULL REFERENCES public.ai_job_queues(workspace_id) ON DELETE RESTRICT,
 job_id uuid NOT NULL,
 creator_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 -- No FK to user_sessions: session cleanup must not destroy or be blocked by audit history.
 initiating_session_id uuid NOT NULL,
 policy_version text NOT NULL DEFAULT 'synthetic-aio8b-v1' CHECK(policy_version='synthetic-aio8b-v1'),
 kind text NOT NULL DEFAULT 'synthetic.verify_fixture' CHECK(kind='synthetic.verify_fixture'),
 fixture text NOT NULL CHECK(fixture IN ('success','transient_once','transient_always','permanent_failure','ambiguous')),
 created_at timestamptz NOT NULL,
 not_before timestamptz NOT NULL,
 deadline_at timestamptz NOT NULL,
 available_at timestamptz NOT NULL,
 delegation_revoked_at timestamptz,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','running','retry_wait','completed','failed','cancelled','expired','reconciliation_required')),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 fence integer NOT NULL DEFAULT 0 CHECK(fence=attempts),
 worker_id uuid,
 lease_id uuid,
 lease_expires_at timestamptz,
 cancel_requested boolean NOT NULL DEFAULT false,
 reason text CHECK(reason IN ('deadline','lease_lost_before_start','running_lease_or_authority_lost','retry_limit','retry_past_deadline','fixture_transient_no_effect','fixture_permanent_no_effect','fixture_ambiguous','cancelled_before_start','cancel_requested','confirmed_no_effect','delegation_revoked','reconciled_completed','reconciled_no_effect')),
 result text CHECK(result IN ('fixture_verified','reconciled_completed')),
 reviewer_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
 CHECK(reviewer_id IS NULL OR (reviewer_id<>creator_id AND status IN ('completed','failed','cancelled'))),
 PRIMARY KEY(workspace_id,job_id),
 FOREIGN KEY(workspace_id,worker_id) REFERENCES public.ai_job_workers(workspace_id,worker_id) ON DELETE RESTRICT,
 CHECK(job_id <> '00000000-0000-0000-0000-000000000000'::uuid),
 CHECK(created_at<=not_before AND deadline_at>not_before AND not_before<=created_at+interval '15 minutes' AND deadline_at<=created_at+interval '30 minutes'),
 CHECK(available_at>=not_before),
 CHECK((status IN ('leased','running') AND worker_id IS NOT NULL AND lease_id IS NOT NULL AND lease_expires_at IS NOT NULL AND lease_expires_at<=deadline_at AND fence>0)
    OR (status NOT IN ('leased','running') AND worker_id IS NULL AND lease_id IS NULL AND lease_expires_at IS NULL)),
 CHECK((status='completed')=(result IS NOT NULL))
);
CREATE UNIQUE INDEX ai_jobs_one_worker_lease ON public.ai_jobs(workspace_id,worker_id) WHERE worker_id IS NOT NULL;
CREATE INDEX ai_jobs_due ON public.ai_jobs(workspace_id,available_at,created_at,job_id) WHERE status IN ('queued','retry_wait');
CREATE TABLE public.ai_job_events (
 workspace_id uuid NOT NULL,
 job_id uuid NOT NULL,
 revision bigint NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 previous_status text,
 new_status text NOT NULL,
 attempts integer NOT NULL,
 fence integer NOT NULL,
 worker_id uuid,
 lease_id uuid,
 reason text,
 cancel_requested boolean NOT NULL,
 reviewer_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
 PRIMARY KEY(workspace_id,job_id,revision),
 FOREIGN KEY(workspace_id,job_id) REFERENCES public.ai_jobs(workspace_id,job_id) ON DELETE RESTRICT
);
-- Only the exact migration/table owner can access the rehearsal tables. RLS is not
-- a runtime grant and does not authenticate caller-supplied identities.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['ai_job_queues','ai_job_workers','ai_jobs','ai_job_events'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('CREATE POLICY owner_rehearsal ON public.%I FOR ALL USING (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid=%L::regclass))) WITH CHECK (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid=%L::regclass)))', t,'public.'||t,'public.'||t);
 END LOOP;
END $$;

CREATE FUNCTION public.ai_job_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'AI_JOB_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF (NEW.workspace_id,NEW.job_id,NEW.creator_id,NEW.initiating_session_id,NEW.policy_version,NEW.kind,NEW.fixture,NEW.created_at,NEW.not_before,NEW.deadline_at)
 IS DISTINCT FROM (OLD.workspace_id,OLD.job_id,OLD.creator_id,OLD.initiating_session_id,OLD.policy_version,OLD.kind,OLD.fixture,OLD.created_at,OLD.not_before,OLD.deadline_at)
 OR (OLD.reviewer_id IS NOT NULL AND NEW.reviewer_id IS DISTINCT FROM OLD.reviewer_id)
 OR NEW.revision<>OLD.revision+1 OR NEW.attempts<OLD.attempts OR NEW.attempts>OLD.attempts+1
 OR (OLD.cancel_requested AND NOT NEW.cancel_requested)
 OR (OLD.delegation_revoked_at IS NOT NULL AND NEW.delegation_revoked_at IS DISTINCT FROM OLD.delegation_revoked_at)
 OR NOT (CASE OLD.status
 WHEN 'queued' THEN NEW.status IN ('leased','cancelled','expired')
 WHEN 'retry_wait' THEN NEW.status IN ('leased','cancelled','expired')
 WHEN 'leased' THEN NEW.status IN ('running','retry_wait','cancelled','expired','failed')
 WHEN 'running' THEN NEW.status IN ('running','completed','retry_wait','failed','cancelled','expired','reconciliation_required')
 WHEN 'reconciliation_required' THEN NEW.status IN ('completed','failed','cancelled')
 ELSE false END)
 OR (NEW.attempts=OLD.attempts+1) IS DISTINCT FROM (NEW.status='leased')
 THEN RAISE EXCEPTION 'AI_JOB_TRANSITION_DENIED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION public.ai_job_immutable() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'AI_JOB_IMMUTABLE' USING ERRCODE='23514'; END $$;
CREATE FUNCTION public.ai_job_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO public.ai_job_events(workspace_id,job_id,revision,previous_status,new_status,attempts,fence,worker_id,lease_id,reason,cancel_requested,reviewer_id)
 VALUES(NEW.workspace_id,NEW.job_id,NEW.revision,CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.status END,NEW.status,NEW.attempts,NEW.fence,
 COALESCE(NEW.worker_id,CASE WHEN TG_OP='UPDATE' THEN OLD.worker_id END),COALESCE(NEW.lease_id,CASE WHEN TG_OP='UPDATE' THEN OLD.lease_id END),NEW.reason,NEW.cancel_requested,NEW.reviewer_id);
 RETURN NEW;
END $$;
CREATE TRIGGER ai_job_guard BEFORE UPDATE OR DELETE ON public.ai_jobs FOR EACH ROW EXECUTE FUNCTION public.ai_job_guard();
CREATE TRIGGER ai_job_events_emit AFTER INSERT OR UPDATE ON public.ai_jobs FOR EACH ROW EXECUTE FUNCTION public.ai_job_event();
CREATE TRIGGER ai_job_events_immutable BEFORE UPDATE OR DELETE ON public.ai_job_events FOR EACH ROW EXECUTE FUNCTION public.ai_job_immutable();
CREATE TRIGGER ai_jobs_no_truncate BEFORE TRUNCATE ON public.ai_jobs FOR EACH STATEMENT EXECUTE FUNCTION public.ai_job_immutable();
CREATE TRIGGER ai_job_events_no_truncate BEFORE TRUNCATE ON public.ai_job_events FOR EACH STATEMENT EXECUTE FUNCTION public.ai_job_immutable();

-- Short per-workspace transactions; serialize capacity, lease allocation and state transitions.
-- Owner-only trusted inputs. Do not expose through a route or adopt as a production identity.
CREATE FUNCTION public.ai_job_lock(p_w uuid) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM public.ai_job_queues WHERE workspace_id=p_w FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_JOB_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
END $$;
CREATE FUNCTION public.ai_job_worker_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'AI_JOB_WORKER_IMMUTABLE' USING ERRCODE='23514'; END IF;
 PERFORM public.ai_job_lock(NEW.workspace_id);
 IF TG_OP='INSERT' THEN
  IF NEW.worker_id='00000000-0000-0000-0000-000000000000'::uuid OR NEW.revoked_at IS NOT NULL OR NEW.expires_at<=clock_timestamp()
    OR (SELECT count(*) FROM public.ai_job_workers WHERE workspace_id=NEW.workspace_id)>=8 THEN
   RAISE EXCEPTION 'AI_JOB_WORKER_REGISTRY_DENIED' USING ERRCODE='23514'; END IF;
 ELSE
  IF (NEW.workspace_id,NEW.worker_id,NEW.expires_at) IS DISTINCT FROM (OLD.workspace_id,OLD.worker_id,OLD.expires_at)
   OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN RAISE EXCEPTION 'AI_JOB_WORKER_IMMUTABLE' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_job_worker_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ai_job_workers FOR EACH ROW EXECUTE FUNCTION public.ai_job_worker_guard();
CREATE TRIGGER ai_job_workers_no_truncate BEFORE TRUNCATE ON public.ai_job_workers FOR EACH STATEMENT EXECUTE FUNCTION public.ai_job_immutable();
CREATE FUNCTION public.ai_job_actor(p_w uuid,p_u uuid,p_s uuid,p_owner boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM public.workspaces w JOIN public.workspace_members m ON m.workspace_id=w.id
 JOIN public.users u ON u.id=m.user_id JOIN public.user_sessions s ON s.user_id=u.id
 WHERE w.id=p_w AND u.id=p_u AND s.id=p_s AND w.status='active' AND u.status='active' AND m.status='active'
 AND (m.role='owner' OR (NOT p_owner AND m.role='admin')) AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 FOR SHARE OF w,m,u,s;
 RETURN FOUND;
END $$;
CREATE FUNCTION public.ai_job_worker(p_w uuid,p_worker uuid) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM public.ai_job_workers WHERE workspace_id=p_w AND worker_id=p_worker AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
 RETURN FOUND;
END $$;
CREATE FUNCTION public.ai_job_enqueue(p_w uuid,p_u uuid,p_s uuid,p_id uuid,p_fixture text,p_not_before timestamptz,p_deadline timestamptz)
RETURNS public.ai_jobs LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.ai_jobs; n timestamptz;
BEGIN
 PERFORM public.ai_job_lock(p_w);
 IF NOT public.ai_job_actor(p_w,p_u,p_s) THEN RAISE EXCEPTION 'AI_JOB_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.ai_jobs WHERE workspace_id=p_w AND job_id=p_id;
 IF FOUND THEN
  IF (j.creator_id,j.initiating_session_id,j.fixture,j.not_before,j.deadline_at) IS DISTINCT FROM (p_u,p_s,p_fixture,p_not_before,p_deadline)
  THEN RAISE EXCEPTION 'AI_JOB_REPLAY_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN j;
 END IF;
 n:=clock_timestamp();
 IF p_not_before<n OR p_not_before>n+interval '15 minutes' OR p_deadline<=p_not_before OR p_deadline>n+interval '30 minutes'
 OR (SELECT count(*) FROM public.ai_jobs WHERE workspace_id=p_w)>=100 THEN RAISE EXCEPTION 'AI_JOB_SCHEDULE_OR_CAPACITY' USING ERRCODE='23514'; END IF;
 INSERT INTO public.ai_jobs(workspace_id,job_id,creator_id,initiating_session_id,fixture,created_at,not_before,deadline_at,available_at)
 VALUES(p_w,p_id,p_u,p_s,p_fixture,n,p_not_before,p_deadline,p_not_before) RETURNING * INTO j;
 RETURN j;
END $$;

-- Lease loss before start may retry. Loss after start is always ambiguous.
CREATE FUNCTION public.ai_job_maintain(p_w uuid,p_worker uuid) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.ai_jobs; n timestamptz; next_time timestamptz; next_state text; why text; valid boolean; c integer:=0;
BEGIN
 PERFORM public.ai_job_lock(p_w);
 IF NOT public.ai_job_worker(p_w,p_worker) THEN RAISE EXCEPTION 'AI_JOB_WORKER_DENIED' USING ERRCODE='42501'; END IF;
 FOR j IN SELECT * FROM public.ai_jobs WHERE workspace_id=p_w AND status IN ('queued','retry_wait','leased','running') ORDER BY job_id FOR UPDATE LOOP
  n:=clock_timestamp();
  valid:=j.delegation_revoked_at IS NULL AND public.ai_job_actor(p_w,j.creator_id,j.initiating_session_id);
  IF j.worker_id IS NOT NULL THEN valid:=valid AND public.ai_job_worker(p_w,j.worker_id); END IF;
  IF j.status='running' AND (NOT valid OR n>=j.lease_expires_at OR n>=j.deadline_at) THEN next_state:='reconciliation_required'; why:='running_lease_or_authority_lost';
  ELSIF n>=j.deadline_at THEN next_state:='expired'; why:='deadline';
  ELSIF NOT valid THEN next_state:='cancelled'; why:='delegation_revoked';
  ELSIF j.status='leased' AND n>=j.lease_expires_at THEN
   next_time:=n+make_interval(secs=>power(2,j.attempts-1)::double precision);
   IF j.attempts>=3 THEN next_state:='failed'; why:='retry_limit';
   ELSIF next_time>=j.deadline_at THEN next_state:='expired'; why:='retry_past_deadline';
   ELSE next_state:='retry_wait'; why:='lease_lost_before_start'; END IF;
  ELSE CONTINUE;
  END IF;
  UPDATE public.ai_jobs SET status=next_state,reason=why,revision=revision+1,worker_id=NULL,lease_id=NULL,lease_expires_at=NULL,
   available_at=CASE WHEN next_state='retry_wait' THEN next_time ELSE available_at END
   WHERE workspace_id=p_w AND job_id=j.job_id;
  c:=c+1;
 END LOOP;
 RETURN c;
END $$;
CREATE FUNCTION public.ai_job_claim(p_w uuid,p_worker uuid) RETURNS public.ai_jobs LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.ai_jobs; n timestamptz;
BEGIN
 PERFORM public.ai_job_maintain(p_w,p_worker);
 IF EXISTS(SELECT 1 FROM public.ai_jobs WHERE workspace_id=p_w AND worker_id=p_worker) THEN RETURN NULL; END IF;
 n:=clock_timestamp();
 SELECT * INTO j FROM public.ai_jobs WHERE workspace_id=p_w AND status IN ('queued','retry_wait') AND available_at<=n AND deadline_at>n ORDER BY available_at,created_at,job_id LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT public.ai_job_actor(p_w,j.creator_id,j.initiating_session_id) OR j.delegation_revoked_at IS NOT NULL OR NOT public.ai_job_worker(p_w,p_worker) THEN RETURN NULL; END IF;
 n:=clock_timestamp(); IF n>=j.deadline_at THEN RETURN NULL; END IF;
 UPDATE public.ai_jobs SET status='leased',revision=revision+1,attempts=attempts+1,fence=fence+1,reason=NULL,worker_id=p_worker,
 lease_id=gen_random_uuid(),lease_expires_at=least(n+interval '10 seconds',deadline_at)
 WHERE workspace_id=p_w AND job_id=j.job_id RETURNING * INTO j;
 RETURN j;
END $$;
CREATE FUNCTION public.ai_job_advance(p_w uuid,p_worker uuid,p_id uuid,p_lease uuid,p_fence integer,p_action text)
RETURNS public.ai_jobs LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.ai_jobs; n timestamptz; next_state text; why text; outcome text; next_time timestamptz;
BEGIN
 PERFORM public.ai_job_lock(p_w);
 IF NOT public.ai_job_worker(p_w,p_worker) THEN RAISE EXCEPTION 'AI_JOB_WORKER_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.ai_jobs WHERE workspace_id=p_w AND job_id=p_id FOR UPDATE;
 IF NOT FOUND OR p_action IS NULL OR p_action NOT IN ('start','run_fixture') OR p_lease IS NULL OR p_fence IS NULL
 OR j.worker_id IS DISTINCT FROM p_worker OR j.lease_id IS DISTINCT FROM p_lease OR j.fence<>p_fence
 OR j.status<>(CASE WHEN p_action='start' THEN 'leased' ELSE 'running' END)
 OR j.delegation_revoked_at IS NOT NULL OR NOT public.ai_job_actor(p_w,j.creator_id,j.initiating_session_id)
 THEN RAISE EXCEPTION 'AI_JOB_FENCE_OR_AUTHORITY_DENIED' USING ERRCODE='42501'; END IF;
 n:=clock_timestamp();
 IF n>=j.lease_expires_at OR n>=j.deadline_at THEN RAISE EXCEPTION 'AI_JOB_LEASE_EXPIRED' USING ERRCODE='42501'; END IF;
 IF p_action='start' THEN
  UPDATE public.ai_jobs SET status='running',revision=revision+1 WHERE workspace_id=p_w AND job_id=p_id RETURNING * INTO j;
  RETURN j;
 END IF;
 IF j.fixture='success' OR (j.fixture='transient_once' AND j.attempts>1) THEN next_state:='completed'; outcome:='fixture_verified';
 ELSIF j.fixture='ambiguous' THEN next_state:='reconciliation_required'; why:='fixture_ambiguous';
 ELSIF j.cancel_requested THEN next_state:='cancelled'; why:='confirmed_no_effect';
 ELSIF j.fixture='permanent_failure' THEN next_state:='failed'; why:='fixture_permanent_no_effect';
 ELSE
  next_time:=n+make_interval(secs=>power(2,j.attempts-1)::double precision);
  IF j.attempts>=3 THEN next_state:='failed'; why:='retry_limit';
  ELSIF next_time>=j.deadline_at THEN next_state:='expired'; why:='retry_past_deadline';
  ELSE next_state:='retry_wait'; why:='fixture_transient_no_effect'; END IF;
 END IF;
 UPDATE public.ai_jobs SET status=next_state,revision=revision+1,reason=why,result=outcome,worker_id=NULL,lease_id=NULL,lease_expires_at=NULL,
 available_at=CASE WHEN next_state='retry_wait' THEN next_time ELSE available_at END WHERE workspace_id=p_w AND job_id=p_id RETURNING * INTO j;
 RETURN j;
END $$;
CREATE FUNCTION public.ai_job_review(p_w uuid,p_u uuid,p_s uuid,p_id uuid,p_revision bigint,p_action text)
RETURNS public.ai_jobs LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.ai_jobs; n timestamptz; next_state text; why text; outcome text; should_revoke boolean:=false; cancelling boolean:=false;
BEGIN
 PERFORM public.ai_job_lock(p_w);
 IF p_action IS NULL OR p_action NOT IN ('cancel','revoke','confirm_completed','confirm_no_effect') OR p_revision IS NULL
 OR NOT public.ai_job_actor(p_w,p_u,p_s,p_action IN ('confirm_completed','confirm_no_effect')) THEN RAISE EXCEPTION 'AI_JOB_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.ai_jobs WHERE workspace_id=p_w AND job_id=p_id FOR UPDATE;
 IF NOT FOUND OR j.revision<>p_revision THEN RAISE EXCEPTION 'AI_JOB_REVIEW_STALE' USING ERRCODE='42501'; END IF;
 n:=clock_timestamp();
 IF p_action IN ('cancel','revoke') THEN
  IF j.creator_id<>p_u OR j.cancel_requested OR j.status NOT IN ('queued','retry_wait','leased','running') THEN RAISE EXCEPTION 'AI_JOB_CANCEL_DENIED' USING ERRCODE='42501'; END IF;
  should_revoke:=p_action='revoke'; cancelling:=true;
  IF j.status='running' AND should_revoke THEN next_state:='reconciliation_required'; why:='running_lease_or_authority_lost';
  ELSIF j.status='running' THEN next_state:='running'; why:='cancel_requested';
  ELSE next_state:='cancelled'; why:='cancelled_before_start'; END IF;
 ELSE
  IF j.status<>'reconciliation_required' OR j.creator_id=p_u THEN RAISE EXCEPTION 'AI_JOB_RECONCILIATION_DENIED' USING ERRCODE='42501'; END IF;
  IF p_action='confirm_completed' THEN next_state:='completed'; why:='reconciled_completed'; outcome:='reconciled_completed';
  ELSE next_state:=CASE WHEN j.cancel_requested THEN 'cancelled' ELSE 'failed' END; why:='reconciled_no_effect'; END IF;
 END IF;
 UPDATE public.ai_jobs SET status=next_state,revision=revision+1,reason=why,result=outcome,cancel_requested=cancel_requested OR cancelling,
 reviewer_id=CASE WHEN p_action IN ('confirm_completed','confirm_no_effect') THEN p_u ELSE reviewer_id END,
 delegation_revoked_at=CASE WHEN should_revoke THEN n ELSE delegation_revoked_at END,
 worker_id=CASE WHEN next_state='running' THEN worker_id END,lease_id=CASE WHEN next_state='running' THEN lease_id END,
 lease_expires_at=CASE WHEN next_state='running' THEN lease_expires_at END WHERE workspace_id=p_w AND job_id=p_id RETURNING * INTO j;
 RETURN j;
END $$;
-- Revoke default PUBLIC EXECUTE for every new routine, including trigger helpers.
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'ai_job_%' LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',r.signature);
 END LOOP;
END $$;

DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
   WHERE n.nspname='public' AND c.relname IN ('ai_job_queues','ai_job_workers','ai_jobs','ai_job_events') AND a.grantee<>c.relowner)
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE n.nspname='public' AND p.proname LIKE 'ai_job_%' AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'AI_JOB_UNREVIEWED_DEFAULT_PRIVILEGES'; END IF;
END $$;
