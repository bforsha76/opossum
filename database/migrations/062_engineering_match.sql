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
 FOREACH n IN ARRAY ARRAY[1,2,3,4,5,6,7,9,8,10,11] LOOP
   lane:=CASE WHEN n=1 THEN 'planning' WHEN n<=7 OR n=9 THEN 'design' WHEN n<=10 THEN 'execution' ELSE 'review' END;
   IF n IN (1,2,8,11) THEN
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
CREATE OR REPLACE FUNCTION public.board_task_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE stage text; expected int;
BEGIN
 IF OLD.board_step IS NULL THEN RETURN NEW; END IF;
 IF NEW.title IS DISTINCT FROM OLD.title OR NEW.project_record_id IS DISTINCT FROM OLD.project_record_id
 OR OLD.board_step IS DISTINCT FROM NEW.board_step THEN RAISE EXCEPTION 'Workflow task identity is fixed.' USING ERRCODE='23514'; END IF;
 IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 SELECT workflow_stage INTO stage FROM public.projects WHERE workspace_id=NEW.workspace_id AND record_id=NEW.project_record_id FOR UPDATE;
 IF OLD.board_step>=8 THEN
   IF current_setting('opossum.board_action',true) IS DISTINCT FROM 'yes' OR stage IS DISTINCT FROM (CASE WHEN OLD.board_step=9 THEN 'design' WHEN OLD.board_step=11 THEN 'review' ELSE 'execution' END) THEN
     RAISE EXCEPTION 'Review purchasing actions on the Projects board.' USING ERRCODE='23514';
   END IF;
   IF OLD.board_step=9 AND NEW.status='completed' THEN
     IF 7<>(SELECT count(*) FROM public.tasks WHERE workspace_id=NEW.workspace_id AND project_record_id=NEW.project_record_id AND board_step BETWEEN 1 AND 7 AND status='completed') THEN
       RAISE EXCEPTION 'Complete engineering before matching.' USING ERRCODE='23514';
     END IF;
     UPDATE public.projects SET workflow_stage='execution',updated_at=now() WHERE workspace_id=NEW.workspace_id AND record_id=NEW.project_record_id;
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
    AND board_step BETWEEN 1 AND 7 AND status<>'completed';
   IF OLD.board_step IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Finish the earlier steps first.' USING ERRCODE='23514'; END IF;
   IF OLD.board_step=1 AND stage='planning' THEN
     PERFORM set_config('opossum.board_action','yes',true);
     UPDATE public.projects SET workflow_stage=CASE WHEN OLD.board_step=1 THEN 'design' ELSE 'execution' END,updated_at=now()
      WHERE workspace_id=NEW.workspace_id AND record_id=NEW.project_record_id;
   END IF;
 END IF;
 RETURN NEW;
END $$;

-- Reassign the existing task, keeping its identity, completion and history.
-- Use a migration-local trigger to update managed progress at nested trigger depth.
CREATE FUNCTION public.rebalance_purchase_step_062() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 WITH counts AS (
 SELECT k.milestone_record_id mid,count(*) total,
 count(*) FILTER (WHERE t.status='completed') done,
 max(t.completed_at) finished
 FROM public.project_milestone_tasks k
 JOIN public.tasks t ON (t.workspace_id,t.record_id)=(k.workspace_id,k.task_record_id)
 WHERE k.workspace_id=NEW.workspace_id AND k.project_record_id=NEW.project_record_id
 AND k.milestone_record_id IN (OLD.milestone_record_id,NEW.milestone_record_id)
 GROUP BY k.milestone_record_id
 )
 UPDATE public.project_milestones m
 SET board_percent=100.0*c.done/c.total,
 status=CASE WHEN c.done=c.total THEN 'completed' WHEN c.done>0 THEN 'in_progress' ELSE 'not_started' END,
 completed_at=CASE WHEN c.done=c.total THEN coalesce(m.completed_at,c.finished,now()) END,updated_at=now()
 FROM counts c WHERE m.workspace_id=NEW.workspace_id AND m.record_id=c.mid;
 RETURN NEW;
END $$;
CREATE TRIGGER rebalance_purchase_step_062 AFTER UPDATE OF milestone_record_id
 ON public.project_milestone_tasks FOR EACH ROW EXECUTE FUNCTION public.rebalance_purchase_step_062();
UPDATE public.project_milestone_tasks k SET milestone_record_id=eng.record_id
 FROM public.tasks t
 JOIN public.project_milestones buy ON buy.workspace_id=t.workspace_id AND buy.project_record_id=t.project_record_id AND buy.board_lane='execution'
 JOIN public.project_milestones eng ON eng.workspace_id=t.workspace_id AND eng.project_record_id=t.project_record_id AND eng.board_lane='design'
 JOIN public.projects p ON p.workspace_id=t.workspace_id AND p.record_id=t.project_record_id
 JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
 WHERE t.board_step=9 AND k.workspace_id=t.workspace_id AND k.task_record_id=t.record_id AND k.project_record_id=t.project_record_id
 AND k.milestone_record_id=buy.record_id AND r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled')
 AND p.workflow_stage IN ('planning','design','execution','review');
DROP TRIGGER rebalance_purchase_step_062 ON public.project_milestone_tasks;
DROP FUNCTION public.rebalance_purchase_step_062();
DO $$
DECLARE job record; previous text:=current_setting('opossum.board_action',true);
BEGIN
 PERFORM set_config('opossum.board_action','yes',true);
 -- Reopen premature purchase acknowledgments without changing any inventory or PO.
 FOR job IN SELECT p.workspace_id w,p.record_id id FROM public.projects p
 JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
 WHERE r.lifecycle_status='active' AND p.workflow_stage='execution' AND p.board_release IS NULL
 AND p.status NOT IN ('completed','cancelled')
 AND EXISTS(SELECT 1 FROM public.tasks t WHERE t.workspace_id=p.workspace_id AND t.project_record_id=p.record_id AND t.board_step=9 AND t.status<>'completed')
 LOOP
   UPDATE public.tasks SET status='not_started',completed_at=NULL,updated_at=now()
    WHERE workspace_id=job.w AND project_record_id=job.id AND board_step=8 AND status='completed';
   UPDATE public.projects SET workflow_stage='design',updated_at=now() WHERE workspace_id=job.w AND record_id=job.id;
 END LOOP;
 PERFORM set_config('opossum.board_action',coalesce(previous,''),true);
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
       WHERE workspace_id=job.w AND project_record_id=job.id AND board_step=(CASE n WHEN 8 THEN 9 WHEN 9 THEN 8 ELSE n END);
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
