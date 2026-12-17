-- Run inside the migration runner transaction. No orders or releases are written.
LOCK TABLE public.projects, public.tasks, public.project_milestones, public.project_milestone_tasks IN SHARE ROW EXCLUSIVE MODE;
CREATE OR REPLACE FUNCTION public.seed_board_tasks(w uuid,p uuid,actor uuid,stage text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE n integer; rid uuid; mid uuid; lane text;
labels text[] := ARRAY['Review scope and handoff to Eng','Create submittal drawing','Review','Submit to customer',
 'Revise/Resubmit','Approved','Production documents/Programming','Purchase materials','Match materials',
 'Create/Review purchase orders','Handoff to Maker'];
BEGIN
 IF stage IN ('planning','design','execution','review') AND NOT EXISTS(SELECT FROM public.project_milestones WHERE workspace_id=w AND project_record_id=p AND board_lane='review') THEN
   INSERT INTO public.opossum_records(workspace_id,module_key,record_type,created_by)
     VALUES(w,'projects','milestone',actor) RETURNING id INTO mid;
   INSERT INTO public.project_milestones(record_id,workspace_id,project_record_id,name,description,sort_order,board_lane,board_weight)
     VALUES(mid,w,p,'Review','Confirm handoff to Maker. No additional project weight assigned.',12,'review',0);
 END IF;
 IF stage IS NULL OR stage NOT IN ('planning','design','execution') THEN RETURN; END IF;
 FOR n IN 1..11 LOOP
   lane:=CASE WHEN n=1 THEN 'planning' WHEN n<=8 THEN 'design' WHEN n<=10 THEN 'execution' ELSE 'review' END;
   IF n IN (1,2,9,11) THEN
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

-- Restrict the one-time data correction to this transaction's locked tables.
CREATE OR REPLACE FUNCTION public.board_task_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE stage text; expected int;
BEGIN
 IF OLD.board_step=11 AND OLD.title='Release to Maker' AND NEW.title='Handoff to Maker'
 AND (to_jsonb(NEW)-'title'-'updated_at')=(to_jsonb(OLD)-'title'-'updated_at') THEN RETURN NEW; END IF;
 IF OLD.board_step IS NULL THEN RETURN NEW; END IF;
 IF NEW.title IS DISTINCT FROM OLD.title OR NEW.project_record_id IS DISTINCT FROM OLD.project_record_id
 OR OLD.board_step IS DISTINCT FROM NEW.board_step THEN RAISE EXCEPTION 'Workflow task identity is fixed.' USING ERRCODE='23514'; END IF;
 IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 SELECT workflow_stage INTO stage FROM public.projects WHERE workspace_id=NEW.workspace_id AND record_id=NEW.project_record_id FOR UPDATE;
 IF OLD.board_step>=9 THEN
   IF current_setting('opossum.board_action',true) IS DISTINCT FROM 'yes' OR stage IS DISTINCT FROM (CASE WHEN OLD.board_step=11 THEN 'review' ELSE 'execution' END) THEN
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
CREATE OR REPLACE FUNCTION public.board_lock_milestone() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.board_lane IN ('planning','design') AND pg_trigger_depth()=1 THEN
  RAISE EXCEPTION 'Workflow milestones are managed by project tasks.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

DO $$
DECLARE job record; mid uuid; done int; previous text:=current_setting('opossum.board_action',true);
BEGIN
 PERFORM set_config('opossum.board_action','yes',true);
 FOR job IN SELECT p.workspace_id w,p.record_id id,p.workflow_stage stage,r.created_by actor
 FROM public.projects p JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
 WHERE p.board_release IS NULL AND p.workflow_stage IN ('planning','design','execution','review')
 AND p.status NOT IN ('completed','cancelled') AND r.lifecycle_status='active'
 AND EXISTS(SELECT 1 FROM public.tasks t WHERE t.workspace_id=p.workspace_id AND t.project_record_id=p.record_id AND t.board_step=11 AND t.status<>'completed')
 LOOP
   PERFORM public.seed_board_tasks(job.w,job.id,job.actor,'review');
   SELECT record_id INTO STRICT mid FROM public.project_milestones WHERE workspace_id=job.w AND project_record_id=job.id AND board_lane='review' AND board_weight=0;
   UPDATE public.project_milestone_tasks k SET milestone_record_id=mid FROM public.tasks t
    WHERE k.workspace_id=job.w AND k.project_record_id=job.id AND k.task_record_id=t.record_id
    AND t.workspace_id=job.w AND t.project_record_id=job.id AND t.board_step=11;
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing handoff link for %',job.id; END IF;
   UPDATE public.tasks SET title='Handoff to Maker' WHERE workspace_id=job.w AND project_record_id=job.id AND board_step=11 AND title='Release to Maker';
   SELECT count(*) INTO done FROM public.tasks WHERE workspace_id=job.w AND project_record_id=job.id AND board_step IN (9,10) AND status='completed';
   UPDATE public.project_milestones SET board_percent=done*50,
    status=CASE WHEN done=2 THEN 'completed' WHEN done=1 THEN 'in_progress' ELSE 'not_started' END,
    completed_at=CASE WHEN done=2 THEN coalesce(completed_at,now()) END,updated_at=now()
    WHERE workspace_id=job.w AND project_record_id=job.id AND board_lane='execution';
   IF job.stage='execution' AND done=2 THEN
     UPDATE public.projects SET workflow_stage='review',updated_at=now() WHERE workspace_id=job.w AND record_id=job.id;
   END IF;
 END LOOP;
 PERFORM set_config('opossum.board_action',coalesce(previous,''),true);
END $$;
CREATE OR REPLACE FUNCTION public.board_task_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE stage text; expected int;
BEGIN
 IF OLD.board_step IS NULL THEN RETURN NEW; END IF;
 IF NEW.title IS DISTINCT FROM OLD.title OR NEW.project_record_id IS DISTINCT FROM OLD.project_record_id
 OR OLD.board_step IS DISTINCT FROM NEW.board_step THEN RAISE EXCEPTION 'Workflow task identity is fixed.' USING ERRCODE='23514'; END IF;
 IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 SELECT workflow_stage INTO stage FROM public.projects WHERE workspace_id=NEW.workspace_id AND record_id=NEW.project_record_id FOR UPDATE;
 IF OLD.board_step>=9 THEN
   IF current_setting('opossum.board_action',true) IS DISTINCT FROM 'yes' OR stage IS DISTINCT FROM (CASE WHEN OLD.board_step=11 THEN 'review' ELSE 'execution' END) THEN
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
CREATE OR REPLACE FUNCTION public.board_lock_milestone() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.board_lane IN ('planning','design','execution') AND pg_trigger_depth()=1 THEN
  RAISE EXCEPTION 'Workflow milestones are managed by project tasks.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.projects p
   JOIN public.opossum_records r ON r.id=p.record_id AND r.workspace_id=p.workspace_id
   JOIN public.tasks t ON t.workspace_id=p.workspace_id AND t.project_record_id=p.record_id
   JOIN public.project_milestone_tasks l ON l.workspace_id=t.workspace_id AND l.task_record_id=t.record_id
   JOIN public.project_milestones m ON m.workspace_id=l.workspace_id AND m.record_id=l.milestone_record_id
   WHERE p.board_release IS NULL AND r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled')
   AND p.workflow_stage IN ('planning','design','execution','review') AND t.board_step=11 AND t.status<>'completed'
   AND (m.board_lane IS DISTINCT FROM 'review' OR m.board_weight IS DISTINCT FROM 0))
 THEN RAISE EXCEPTION 'Handoff must belong to zero-weight Review'; END IF;
END $$;
-- Verify the actual task and milestone triggers inside a rolled-back subtransaction.
DO $$
DECLARE job record; n int; earned numeric; lane text;
BEGIN
 SELECT p.workspace_id w,p.record_id id INTO job FROM public.projects p
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
 WHERE p.workflow_stage='planning' AND p.status='planning' AND p.board_release IS NULL AND NOT EXISTS(SELECT 1 FROM public.tasks t WHERE t.workspace_id=p.workspace_id AND t.project_record_id=p.record_id AND t.board_step IS NOT NULL AND t.status='completed') AND r.lifecycle_status='active'
 ORDER BY p.record_id LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 BEGIN
   FOR n IN 1..11 LOOP
     PERFORM set_config('opossum.board_action','yes',true);
     UPDATE public.tasks SET status='completed',completed_at=now()
       WHERE workspace_id=job.w AND project_record_id=job.id AND board_step=n;
     IF NOT FOUND THEN RAISE EXCEPTION 'Missing checklist task %',n; END IF;
     IF n=10 THEN
       UPDATE public.projects SET workflow_stage='review' WHERE workspace_id=job.w AND record_id=job.id;
     END IF;
     SELECT round(sum(board_weight*board_percent/100),2) INTO earned FROM public.project_milestones
       WHERE workspace_id=job.w AND project_record_id=job.id AND board_lane IS NOT NULL;
     SELECT workflow_stage INTO lane FROM public.projects WHERE workspace_id=job.w AND record_id=job.id;
     IF earned IS DISTINCT FROM (ARRAY[5,9.29,13.57,17.86,22.14,26.43,30.71,35,42.5,50,50])[n]
       OR lane IS DISTINCT FROM (CASE WHEN n<8 THEN 'design' WHEN n<10 THEN 'execution' ELSE 'review' END) THEN
       RAISE EXCEPTION 'Invalid project progress at step %',n;
     END IF;
   END LOOP;
   RAISE EXCEPTION 'Undo simulated task completions' USING ERRCODE='P5801';
 EXCEPTION WHEN SQLSTATE 'P5801' THEN NULL;
 END;
END $$;
