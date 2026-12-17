ALTER TABLE public.tasks ADD COLUMN board_step smallint CHECK(board_step BETWEEN 1 AND 11);
CREATE UNIQUE INDEX tasks_one_board_step ON public.tasks(workspace_id,project_record_id,board_step) WHERE board_step IS NOT NULL;
ALTER TABLE public.projects ADD COLUMN board_review text, ADD COLUMN board_release timestamptz;
ALTER TABLE public.purchase_orders ADD COLUMN board_generated boolean NOT NULL DEFAULT false;

ALTER TABLE public.project_milestones ADD COLUMN board_lane text,
 ADD COLUMN board_weight numeric(5,2) CHECK(board_weight BETWEEN 0 AND 100),
 ADD COLUMN board_percent numeric(6,3) DEFAULT 0 CHECK(board_percent BETWEEN 0 AND 100);
CREATE UNIQUE INDEX board_milestone_unique ON public.project_milestones(workspace_id,project_record_id,board_lane) WHERE board_lane IS NOT NULL;
CREATE FUNCTION public.seed_board_tasks(w uuid,p uuid,actor uuid,stage text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE n integer; rid uuid; mid uuid; lane text;
labels text[] := ARRAY['Review scope and handoff to Eng','Create submittal drawing','Review','Submit to customer',
 'Revise/Resubmit','Approved','Production documents/Programming','Purchase materials','Match materials',
 'Create/Review purchase orders','Release to Maker'];
BEGIN
 IF stage='review' AND NOT EXISTS(SELECT FROM public.project_milestones WHERE workspace_id=w AND project_record_id=p AND board_lane='review') THEN
   INSERT INTO public.opossum_records(workspace_id,module_key,record_type,created_by)
     VALUES(w,'projects','milestone',actor) RETURNING id INTO mid;
   INSERT INTO public.project_milestones(record_id,workspace_id,project_record_id,name,description,sort_order,board_lane,board_weight)
     VALUES(mid,w,p,'Review','Add review tasks in Project Milestones. No additional project weight assigned.',12,'review',0);
 END IF;
 IF stage IS NULL OR stage NOT IN ('planning','design','execution') THEN RETURN; END IF;
 FOR n IN 1..11 LOOP
   lane:=CASE WHEN n=1 THEN 'planning' WHEN n<=8 THEN 'design' ELSE 'execution' END;
   IF n IN (1,2,9) THEN
     SELECT record_id INTO mid FROM public.project_milestones WHERE workspace_id=w AND project_record_id=p AND board_lane=lane;
     IF mid IS NULL THEN
       INSERT INTO public.opossum_records(workspace_id,module_key,record_type,created_by)
         VALUES(w,'projects','milestone',actor) RETURNING id INTO mid;
       INSERT INTO public.project_milestones(record_id,workspace_id,project_record_id,name,description,sort_order,board_lane,board_weight)
         VALUES(mid,w,p,CASE n WHEN 1 THEN 'Planning' WHEN 2 THEN 'Design/Engineering' ELSE 'Purchasing' END,
                'Managed by Project Kanban - ' || (CASE n WHEN 1 THEN '5' WHEN 2 THEN '30' ELSE '15' END) || '% of project',n,lane,CASE n WHEN 1 THEN 5 WHEN 2 THEN 30 ELSE 15 END);
     END IF;
   END IF;
   IF EXISTS(SELECT FROM public.tasks WHERE workspace_id=w AND project_record_id=p AND board_step=n) THEN CONTINUE; END IF;
   INSERT INTO public.opossum_records(workspace_id,module_key,record_type,created_by)
    VALUES(w,'projects','task',actor) RETURNING id INTO rid;
   INSERT INTO public.tasks(record_id,workspace_id,reference_number,project_record_id,title,description,board_step)
    VALUES(rid,w,NULL,p,labels[n],'Project workflow',n);
   INSERT INTO public.project_milestone_tasks(workspace_id,project_record_id,milestone_record_id,task_record_id)
     VALUES(w,p,mid,rid);
 END LOOP;
END $$;
CREATE FUNCTION public.board_start() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.workflow_stage IS DISTINCT FROM NEW.workflow_stage
 AND current_setting('opossum.board_action',true) IS DISTINCT FROM 'yes' THEN
   RAISE EXCEPTION 'Use the Projects checklist to advance.' USING ERRCODE='23514';
 END IF;
 PERFORM public.seed_board_tasks(NEW.workspace_id,NEW.record_id,
   (SELECT created_by FROM public.opossum_records WHERE workspace_id=NEW.workspace_id AND id=NEW.record_id),
   NEW.workflow_stage::text);
 RETURN NEW;
END $$;
CREATE TRIGGER project_board_start AFTER INSERT OR UPDATE OF workflow_stage ON public.projects
 FOR EACH ROW EXECUTE FUNCTION public.board_start();
SELECT public.seed_board_tasks(p.workspace_id,p.record_id,r.created_by,p.workflow_stage::text)
 FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 WHERE r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled') AND p.workflow_stage IN ('planning','design','execution','review');

CREATE FUNCTION public.board_task_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE stage text; expected int;
BEGIN
 IF OLD.board_step IS NULL THEN RETURN NEW; END IF;
 IF NEW.title IS DISTINCT FROM OLD.title OR NEW.project_record_id IS DISTINCT FROM OLD.project_record_id
 OR OLD.board_step IS DISTINCT FROM NEW.board_step THEN RAISE EXCEPTION 'Workflow task identity is fixed.' USING ERRCODE='23514'; END IF;
 IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 SELECT workflow_stage INTO stage FROM public.projects WHERE workspace_id=NEW.workspace_id AND record_id=NEW.project_record_id FOR UPDATE;
 IF OLD.board_step>=9 THEN
   IF current_setting('opossum.board_action',true) IS DISTINCT FROM 'yes' OR stage<>'execution' THEN
     RAISE EXCEPTION 'Review purchasing actions on the Projects board.' USING ERRCODE='23514';
   END IF;
   RETURN NEW;
 END IF;
 IF (stage='review' OR (stage='planning' AND OLD.board_step<>1) OR OLD.status='completed' AND (stage='execution' OR (stage='design' AND OLD.board_step=1)))
 OR EXISTS(SELECT FROM public.tasks WHERE workspace_id=NEW.workspace_id AND project_record_id=NEW.project_record_id
      AND board_step>OLD.board_step AND status='completed') THEN
   RAISE EXCEPTION 'This handoff has already advanced.' USING ERRCODE='23514';
 END IF;
 IF NEW.status='completed' THEN
   SELECT min(board_step) INTO expected FROM public.tasks WHERE workspace_id=NEW.workspace_id AND project_record_id=NEW.project_record_id
    AND board_step BETWEEN 1 AND 8 AND status<>'completed';
   IF OLD.board_step IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Finish the earlier steps first.' USING ERRCODE='23514'; END IF;
   IF (OLD.board_step=1 AND stage='planning') OR (OLD.board_step=8 AND stage='design') THEN
     PERFORM set_config('opossum.board_action','yes',true);
     UPDATE public.projects SET workflow_stage=CASE WHEN OLD.board_step=1 THEN 'design' ELSE 'execution' END,updated_at=now()
      WHERE workspace_id=NEW.workspace_id AND record_id=NEW.project_record_id;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER workflow_task_change BEFORE UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.board_task_change();

CREATE FUNCTION public.board_progress() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE mid uuid; total int; done int;
BEGIN
 IF NEW.board_step IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 SELECT milestone_record_id INTO STRICT mid FROM public.project_milestone_tasks
  WHERE workspace_id=NEW.workspace_id AND task_record_id=NEW.record_id;
 SELECT count(*),count(*) FILTER(WHERE t.status='completed') INTO total,done
 FROM public.project_milestone_tasks l JOIN public.tasks t ON (t.workspace_id,t.record_id)=(l.workspace_id,l.task_record_id)
 WHERE l.workspace_id=NEW.workspace_id AND l.milestone_record_id=mid;
 UPDATE public.project_milestones SET board_percent=100.0*done/total,
   status=CASE WHEN done=total THEN 'completed' WHEN done>0 THEN 'in_progress' ELSE 'not_started' END,
   completed_at=CASE WHEN done=total THEN now() END,updated_at=now()
 WHERE record_id=mid AND workspace_id=NEW.workspace_id;
 RETURN NEW;
END $$;
CREATE TRIGGER board_task_progress AFTER UPDATE OF status ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.board_progress();

CREATE FUNCTION public.board_lock_milestone() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.board_lane IN ('planning','design','execution') AND pg_trigger_depth()=1 THEN
  RAISE EXCEPTION 'Workflow milestones are managed by project tasks.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER board_milestone_guard BEFORE UPDATE ON public.project_milestones FOR EACH ROW EXECUTE FUNCTION public.board_lock_milestone();

-- Verify the actual task and milestone triggers inside a rolled-back subtransaction.
DO $$
DECLARE job record; n int; earned numeric; lane text;
BEGIN
 SELECT p.workspace_id w,p.record_id id INTO job FROM public.projects p
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 WHERE p.workflow_stage='planning' AND p.status='planning' AND r.lifecycle_status='active'
 ORDER BY p.record_id LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 BEGIN
   FOR n IN 1..11 LOOP
     PERFORM set_config('opossum.board_action','yes',true);
     UPDATE public.tasks SET status='completed',completed_at=now()
       WHERE workspace_id=job.w AND project_record_id=job.id AND board_step=n;
     IF NOT FOUND THEN RAISE EXCEPTION 'Missing checklist task %',n; END IF;
     SELECT round(sum(board_weight*board_percent/100),2) INTO earned FROM public.project_milestones
       WHERE workspace_id=job.w AND project_record_id=job.id AND board_lane IS NOT NULL;
     SELECT workflow_stage INTO lane FROM public.projects WHERE workspace_id=job.w AND record_id=job.id;
     IF earned IS DISTINCT FROM (ARRAY[5,9.29,13.57,17.86,22.14,26.43,30.71,35,40,45,50])[n]
       OR lane IS DISTINCT FROM (CASE WHEN n<8 THEN 'design' ELSE 'execution' END) THEN
       RAISE EXCEPTION 'Invalid project progress at step %',n;
     END IF;
   END LOOP;
   RAISE EXCEPTION 'Undo simulated task completions' USING ERRCODE='P5801';
 EXCEPTION WHEN SQLSTATE 'P5801' THEN NULL;
 END;
END $$;

CREATE FUNCTION public.board_restore() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.lifecycle_status='active' AND OLD.lifecycle_status IS DISTINCT FROM NEW.lifecycle_status AND NEW.record_type='project' THEN
   PERFORM public.seed_board_tasks(NEW.workspace_id,NEW.id,NEW.created_by,p.workflow_stage::text)
    FROM public.projects p WHERE p.workspace_id=NEW.workspace_id AND p.record_id=NEW.id AND p.status NOT IN ('completed','cancelled');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER board_restore AFTER UPDATE OF lifecycle_status ON public.opossum_records FOR EACH ROW EXECUTE FUNCTION public.board_restore();
