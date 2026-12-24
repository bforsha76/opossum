-- Market CRM: canonical customer identity, pipeline, history, follow-ups.
-- All business references are workspace-qualified; no cascading deletions.
CREATE TABLE public.market_customers (
 workspace_id uuid NOT NULL, record_id uuid NOT NULL,
 module_key varchar(50) NOT NULL DEFAULT 'market' CHECK(module_key='market'),
 record_type varchar(100) NOT NULL DEFAULT 'customer' CHECK(record_type='customer'),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 name varchar(200) NOT NULL CHECK(length(btrim(name))>0),
 kind text NOT NULL CHECK(kind IN ('individual','company')),
 email varchar(254) NOT NULL DEFAULT '', phone varchar(80) NOT NULL DEFAULT '',
 address varchar(1000) NOT NULL DEFAULT '', notes varchar(2000) NOT NULL DEFAULT '',
 PRIMARY KEY(workspace_id,record_id),
 FOREIGN KEY(workspace_id,record_id,module_key,record_type)
  REFERENCES public.opossum_records(workspace_id,id,module_key,record_type) ON DELETE RESTRICT
);
CREATE TABLE public.market_contacts (
 workspace_id uuid NOT NULL, record_id uuid NOT NULL, customer_id uuid NOT NULL,
 module_key varchar(50) NOT NULL DEFAULT 'market' CHECK(module_key='market'),
 record_type varchar(100) NOT NULL DEFAULT 'contact' CHECK(record_type='contact'),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 name varchar(200) NOT NULL CHECK(length(btrim(name))>0),
 title varchar(150) NOT NULL DEFAULT '', email varchar(254) NOT NULL DEFAULT '', phone varchar(80) NOT NULL DEFAULT '',
 PRIMARY KEY(workspace_id,record_id), UNIQUE(workspace_id,customer_id,record_id),
 FOREIGN KEY(workspace_id,record_id,module_key,record_type)
  REFERENCES public.opossum_records(workspace_id,id,module_key,record_type) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,customer_id) REFERENCES public.market_customers(workspace_id,record_id) ON DELETE RESTRICT
);
CREATE TABLE public.market_opportunities (
 workspace_id uuid NOT NULL, record_id uuid NOT NULL, customer_id uuid NOT NULL, contact_id uuid,
 module_key varchar(50) NOT NULL DEFAULT 'market' CHECK(module_key='market'),
 record_type varchar(100) NOT NULL DEFAULT 'opportunity' CHECK(record_type='opportunity'),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 title varchar(200) NOT NULL CHECK(length(btrim(title))>0),
 stage text NOT NULL DEFAULT 'lead' CHECK(stage IN ('lead','qualified','estimating','proposal','negotiation','lost')),
 amount numeric(14,2) NOT NULL DEFAULT 0 CHECK(amount>=0 AND amount<1000000000000),
 probability integer NOT NULL DEFAULT 10 CHECK(probability BETWEEN 0 AND 100),
 expected_close date, source varchar(150) NOT NULL DEFAULT '', notes varchar(2000) NOT NULL DEFAULT '',
 PRIMARY KEY(workspace_id,record_id), UNIQUE(workspace_id,customer_id,record_id),
 FOREIGN KEY(workspace_id,record_id,module_key,record_type)
  REFERENCES public.opossum_records(workspace_id,id,module_key,record_type) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,customer_id) REFERENCES public.market_customers(workspace_id,record_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,customer_id,contact_id) REFERENCES public.market_contacts(workspace_id,customer_id,record_id) ON DELETE RESTRICT
);
CREATE TABLE public.market_activities (
 workspace_id uuid NOT NULL, record_id uuid NOT NULL, customer_id uuid NOT NULL, opportunity_id uuid,
 module_key varchar(50) NOT NULL DEFAULT 'market' CHECK(module_key='market'),
 record_type varchar(100) NOT NULL DEFAULT 'activity' CHECK(record_type='activity'),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 kind text NOT NULL CHECK(kind IN ('follow_up','email','call','meeting','note')),
 title varchar(200) NOT NULL CHECK(length(btrim(title))>0), notes varchar(2000) NOT NULL DEFAULT '',
 event_date date NOT NULL, assigned_user_id uuid, completed_at timestamptz,
 CHECK(kind='follow_up' OR (assigned_user_id IS NULL AND completed_at IS NULL)),
 PRIMARY KEY(workspace_id,record_id),
 FOREIGN KEY(workspace_id,record_id,module_key,record_type)
  REFERENCES public.opossum_records(workspace_id,id,module_key,record_type) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,customer_id) REFERENCES public.market_customers(workspace_id,record_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,customer_id,opportunity_id) REFERENCES public.market_opportunities(workspace_id,customer_id,record_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,assigned_user_id) REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT
);
-- One evolving estimate per opportunity. Estimate revisions remain the authoritative
-- immutable quote snapshots, and the existing estimate award is the source of Won.
CREATE TABLE public.market_estimate_links (
 workspace_id uuid NOT NULL, opportunity_id uuid NOT NULL, estimate_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,opportunity_id),
 UNIQUE(workspace_id,estimate_id),
 FOREIGN KEY(workspace_id,opportunity_id) REFERENCES public.market_opportunities(workspace_id,record_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,estimate_id) REFERENCES public.estimate_records(workspace_id,record_id) ON DELETE RESTRICT
);
CREATE INDEX market_contacts_customer_idx ON public.market_contacts(workspace_id,customer_id);
CREATE INDEX market_opportunities_customer_idx ON public.market_opportunities(workspace_id,customer_id);
CREATE INDEX market_activities_customer_idx ON public.market_activities(workspace_id,customer_id,event_date);
CREATE INDEX market_activities_due_idx ON public.market_activities(workspace_id,event_date) WHERE kind='follow_up' AND completed_at IS NULL;

-- A communication is factual history, not an editable follow-up.
CREATE FUNCTION public.guard_market_communication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Market activity history may not be truncated.' USING ERRCODE='55000'; END IF;
 IF OLD.kind<>'follow_up' THEN RAISE EXCEPTION 'Recorded communication history is immutable.' USING ERRCODE='55000'; END IF;
 IF TG_OP='UPDATE' THEN
   IF (NEW.workspace_id,NEW.record_id,NEW.customer_id,NEW.opportunity_id,NEW.kind) IS DISTINCT FROM
      (OLD.workspace_id,OLD.record_id,OLD.customer_id,OLD.opportunity_id,OLD.kind) THEN
      RAISE EXCEPTION 'Market activity identity is immutable.' USING ERRCODE='55000';
   END IF;
   RETURN NEW;
 END IF;
 RETURN OLD;
END;
$$;
CREATE TRIGGER market_activity_history BEFORE UPDATE OR DELETE ON public.market_activities
 FOR EACH ROW EXECUTE FUNCTION public.guard_market_communication();
CREATE TRIGGER market_activity_no_truncate BEFORE TRUNCATE ON public.market_activities
 FOR EACH STATEMENT EXECUTE FUNCTION public.guard_market_communication();
CREATE TRIGGER market_estimate_links_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.market_estimate_links
 FOR EACH STATEMENT EXECUTE FUNCTION public.reject_estimate_award_mutation();

UPDATE public.opossum_modules SET status='enabled',updated_at=now() WHERE module_key='market';
