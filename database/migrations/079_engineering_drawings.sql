-- P3-B.1 candidate. Each revision is draft technical metadata only.
CREATE TABLE public.engineering_drawing_events (
 workspace_id uuid NOT NULL, project_id uuid NOT NULL, drawing_id uuid NOT NULL,
 request_id uuid NOT NULL, event_id uuid NOT NULL DEFAULT gen_random_uuid(),
 event_no integer NOT NULL CHECK(event_no>0), revision_no integer NOT NULL CHECK(revision_no>0),
 kind text NOT NULL CHECK(kind IN ('register','revise','archive','restore')),
 drawing_number text NOT NULL CHECK(drawing_number ~ '^[A-Z0-9][A-Z0-9._/-]{0,63}$'),
 metadata jsonb, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 actor uuid NOT NULL, session_check uuid CHECK(session_check IS NULL),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(workspace_id,project_id,drawing_id,event_no),
 UNIQUE(workspace_id,request_id), UNIQUE(workspace_id,project_id,event_id),
 FOREIGN KEY(workspace_id,project_id) REFERENCES public.projects(workspace_id,record_id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,actor) REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT,
 CHECK(CASE WHEN kind IN ('register','revise') THEN metadata IS NOT NULL AND jsonb_typeof(metadata)='object'
 AND metadata ?& ARRAY['title','discipline','application','units','fileRef','fileVersion','sha256']
 AND metadata - ARRAY['title','discipline','application','units','fileRef','fileVersion','sha256'] = '{}'::jsonb
 AND metadata->>'sha256' ~ '^[0-9a-f]{64}$'
 ELSE metadata IS NULL END)
);
CREATE UNIQUE INDEX engineering_drawing_number_once ON public.engineering_drawing_events(workspace_id,project_id,drawing_number) WHERE kind='register';
CREATE UNIQUE INDEX engineering_revision_once ON public.engineering_drawing_events(workspace_id,project_id,drawing_id,revision_no) WHERE kind IN ('register','revise');
REVOKE ALL ON public.engineering_drawing_events FROM PUBLIC;
CREATE FUNCTION public.guard_engineering_drawing() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog AS $$
DECLARE last_event public.engineering_drawing_events%ROWTYPE; prior public.engineering_drawing_events%ROWTYPE;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Drawing history is immutable' USING ERRCODE='55000'; END IF;
 PERFORM 1 FROM public.user_sessions s JOIN public.users u ON u.id=s.user_id
 JOIN public.workspace_members m ON m.user_id=u.id JOIN public.workspaces w ON w.id=m.workspace_id
 WHERE s.id=NEW.session_check AND u.id=NEW.actor AND w.id=NEW.workspace_id
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND m.role IN ('owner','admin')
 AND m.status='active' AND u.status='active' AND w.status='active' FOR SHARE OF s,u,m,w;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active owner/admin session required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 WHERE p.workspace_id=NEW.workspace_id AND p.record_id=NEW.project_id AND r.lifecycle_status='active'
 AND p.workflow_stage='design' AND p.status IN ('active','planning') AND p.board_release IS NULL
 FOR UPDATE OF p FOR SHARE OF r;
 IF NOT FOUND OR EXISTS(SELECT FROM public.knowledge_production_closeouts c WHERE c.workspace_id=NEW.workspace_id AND c.project_id=NEW.project_id)
 THEN RAISE EXCEPTION 'Active unreleased Design project required' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT FROM public.user_sessions WHERE id=NEW.session_check AND expires_at>clock_timestamp())
 THEN RAISE EXCEPTION 'Expired session' USING ERRCODE='42501'; END IF;
 NEW.session_check:=NULL; NEW.recorded_at:=clock_timestamp(); NEW.event_id:=gen_random_uuid();
 NEW.drawing_number:=upper(btrim(NEW.drawing_number));
 SELECT * INTO prior FROM public.engineering_drawing_events WHERE workspace_id=NEW.workspace_id AND request_id=NEW.request_id;
 IF FOUND THEN
  IF (to_jsonb(prior)-'recorded_at'-'event_id')=(to_jsonb(NEW)-'recorded_at'-'event_id') THEN RETURN NULL; END IF;
  RAISE EXCEPTION 'Request reused with changed input' USING ERRCODE='23505';
 END IF;
 SELECT * INTO last_event FROM public.engineering_drawing_events
 WHERE workspace_id=NEW.workspace_id AND project_id=NEW.project_id AND drawing_id=NEW.drawing_id ORDER BY event_no DESC LIMIT 1;
 IF NEW.event_no<>coalesce(last_event.event_no,0)+1 THEN RAISE EXCEPTION 'Refresh drawing history' USING ERRCODE='40001'; END IF;
 IF last_event.event_no IS NULL THEN
  IF NEW.kind<>'register' OR NEW.revision_no<>1 THEN RAISE EXCEPTION 'Register revision one first' USING ERRCODE='55000'; END IF;
 ELSIF NEW.drawing_number<>last_event.drawing_number OR NEW.kind='register'
 OR (last_event.kind='archive')<>(NEW.kind='restore')
 OR NEW.revision_no<>last_event.revision_no+(CASE WHEN NEW.kind='revise' THEN 1 ELSE 0 END)
 THEN RAISE EXCEPTION 'Invalid drawing transition' USING ERRCODE='55000'; END IF;
 IF NEW.metadata IS NOT NULL AND jsonb_typeof(NEW.metadata)='object' THEN
  IF EXISTS(SELECT FROM jsonb_each(NEW.metadata) e WHERE jsonb_typeof(e.value)<>'string'
    OR length(btrim(e.value#>>'{}')) NOT BETWEEN 1 AND 512 OR (e.value#>>'{}') ~ '[[:cntrl:]]')
  THEN RAISE EXCEPTION 'Invalid drawing metadata' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_engineering_drawing() FROM PUBLIC;
CREATE TRIGGER engineering_drawing_append BEFORE INSERT ON public.engineering_drawing_events FOR EACH ROW EXECUTE FUNCTION public.guard_engineering_drawing();
CREATE TRIGGER engineering_drawing_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.engineering_drawing_events FOR EACH STATEMENT EXECUTE FUNCTION public.guard_engineering_drawing();
CREATE VIEW public.engineering_drawing_register WITH (security_invoker=true) AS
 SELECT DISTINCT ON (e.workspace_id,e.project_id,e.drawing_id)
 e.workspace_id,e.project_id,e.drawing_id,e.drawing_number,e.event_no,e.revision_no,
 e.kind='archive' archived,v.event_id revision_id,v.metadata,v.actor author,v.recorded_at revision_at
 FROM public.engineering_drawing_events e JOIN public.engineering_drawing_events v
 ON (e.workspace_id,e.project_id,e.drawing_id,e.revision_no)=(v.workspace_id,v.project_id,v.drawing_id,v.revision_no)
 AND v.kind IN ('register','revise')
 ORDER BY e.workspace_id,e.project_id,e.drawing_id,e.event_no DESC;
