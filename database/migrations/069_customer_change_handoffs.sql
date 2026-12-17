CREATE TABLE public.customer_change_receipts(
 workspace_id uuid NOT NULL,project_id uuid NOT NULL,num integer NOT NULL,seq integer NOT NULL,
 team text NOT NULL CHECK(team IN ('purchase','maker')),
 actor uuid NOT NULL REFERENCES public.users(id),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 3 AND 500),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(workspace_id,project_id,num,seq,team),
 FOREIGN KEY(workspace_id,project_id,num,seq) REFERENCES public.customer_change_events(workspace_id,project_id,num,seq) ON DELETE RESTRICT
);
CREATE TRIGGER change_receipt_history BEFORE UPDATE OR DELETE OR TRUNCATE ON public.customer_change_receipts
 FOR EACH STATEMENT EXECUTE FUNCTION public.reject_estimate_revision_mutation();

-- The current approval itself supplies the two tasks, including pre-existing approvals.
CREATE VIEW public.customer_change_queue AS
 SELECT c.workspace_id,c.project_id,c.num,c.seq,c.scope,c.hours,c.materials,c.recorded_at,
        p.name,p.reference_number,p.board_release,t.team,
        own.note AS own_note,other.note AS other_note
 FROM public.customer_change_current c
 JOIN public.projects p ON (p.workspace_id,p.record_id)=(c.workspace_id,c.project_id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(c.workspace_id,c.project_id)
 CROSS JOIN (VALUES('purchase'),('maker')) AS t(team)
 LEFT JOIN public.customer_change_receipts own ON
 (own.workspace_id,own.project_id,own.num,own.seq,own.team)=(c.workspace_id,c.project_id,c.num,c.seq,t.team)
 LEFT JOIN public.customer_change_receipts other ON
 (other.workspace_id,other.project_id,other.num,other.seq)=(c.workspace_id,c.project_id,c.num,c.seq) AND other.team<>t.team
 WHERE c.state='approved' AND r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled')
 AND NOT EXISTS(SELECT 1 FROM public.knowledge_production_closeouts x WHERE (x.workspace_id,x.project_id)=(c.workspace_id,c.project_id));
CREATE FUNCTION public.require_change_handoffs() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.state='implemented' AND (SELECT count(*) FROM public.customer_change_receipts
  WHERE (workspace_id,project_id,num,seq)=(NEW.workspace_id,NEW.project_id,NEW.num,NEW.seq-1))<>2 THEN
  RAISE EXCEPTION 'Both departments must confirm this change' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER require_change_handoffs BEFORE INSERT ON public.customer_change_events
 FOR EACH ROW EXECUTE FUNCTION public.require_change_handoffs();
