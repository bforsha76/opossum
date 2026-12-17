ALTER TABLE public.customer_change_events
 ADD COLUMN work_plan jsonb CHECK(work_plan IS NULL OR jsonb_typeof(work_plan)='object'),
 ADD COLUMN work_result jsonb CHECK(work_result IS NULL OR jsonb_typeof(work_result)='object');
CREATE UNIQUE INDEX customer_change_once ON public.customer_change_events(workspace_id,project_id,num)
 WHERE state='approved' AND work_plan IS NOT NULL;
CREATE FUNCTION public.keep_customer_work_plan() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.state='implemented' THEN
  SELECT c.work_plan,c.work_result INTO NEW.work_plan,NEW.work_result FROM public.customer_change_events c
   WHERE (c.workspace_id,c.project_id,c.num,c.seq)=(NEW.workspace_id,NEW.project_id,NEW.num,NEW.seq-1) AND c.state='approved';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER copy_customer_work_plan BEFORE INSERT ON public.customer_change_events
 FOR EACH ROW EXECUTE FUNCTION public.keep_customer_work_plan();
