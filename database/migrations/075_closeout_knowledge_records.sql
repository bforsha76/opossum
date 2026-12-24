-- Materialize each production closeout as a workspace-scoped Knowledge entry.
-- The immutable closeout remains the authority for actuals and private notes.
ALTER TABLE public.knowledge_records
  ADD COLUMN source_production_project_id uuid,
  ADD CONSTRAINT knowledge_records_source_closeout_fk
    FOREIGN KEY (workspace_id,source_production_project_id)
    REFERENCES public.knowledge_production_closeouts(workspace_id,project_id)
    ON DELETE RESTRICT;

CREATE UNIQUE INDEX knowledge_records_source_closeout_unique
  ON public.knowledge_records(workspace_id,source_production_project_id)
  WHERE source_production_project_id IS NOT NULL;

CREATE FUNCTION public.create_closeout_knowledge_record(c public.knowledge_production_closeouts)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  knowledge_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.knowledge_records k
    WHERE k.workspace_id=c.workspace_id AND k.source_production_project_id=c.project_id) THEN
    RETURN;
  END IF;

  INSERT INTO public.opossum_records(workspace_id,module_key,record_type,created_by)
  VALUES(c.workspace_id,'knowledge','knowledge',c.closed_by)
  RETURNING id INTO knowledge_id;

  INSERT INTO public.knowledge_records(record_id,workspace_id,title,category,description,tags,source_production_project_id)
  VALUES(knowledge_id,c.workspace_id,
    left(coalesce(nullif(btrim(c.snapshot->>'ref'),''),'Project')||' — '||
      coalesce(nullif(btrim(c.snapshot->>'name'),''),'Production closeout'),200),
    'Production closeout',
    concat_ws(E'\n\n','Completed: '||to_char(c.closed_at AT TIME ZONE 'UTC','YYYY-MM-DD'),
      CASE WHEN nullif(c.snapshot->>'hours','') IS NOT NULL
        THEN 'Planned labor: '||(c.snapshot->>'hours')||' hours' END,
      CASE WHEN nullif(c.snapshot#>>'{actual,hours}','') IS NOT NULL
        THEN 'Actual labor: '||(c.snapshot#>>'{actual,hours}')||' hours' END,
      'Original actuals and lessons learned are preserved in Production closeout history.'),
    ARRAY['production closeout','project learning'],c.project_id);

  INSERT INTO public.opossum_relationships(workspace_id,source_record_id,target_record_id,relationship_type)
  VALUES(c.workspace_id,knowledge_id,c.project_id,'related_to');

  INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data)
  VALUES(c.workspace_id,c.closed_by,knowledge_id,'knowledge','knowledge.production_closeout_linked',
    jsonb_build_object('projectId',c.project_id,'closedAt',c.closed_at));
END;
$$;

CREATE FUNCTION public.materialize_production_closeout_knowledge()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.create_closeout_knowledge_record(NEW);
  RETURN NEW;
END;
$$;

-- Backfill earlier projects, including any closed before migration 075.
-- CREATE TRIGGER takes a lock on the source table for the migration transaction,
-- so no concurrent closeout can fall between the backfill and trigger creation.
CREATE TRIGGER production_closeout_to_knowledge
  AFTER INSERT ON public.knowledge_production_closeouts
  FOR EACH ROW EXECUTE FUNCTION public.materialize_production_closeout_knowledge();

DO $$
DECLARE c public.knowledge_production_closeouts%ROWTYPE;
BEGIN
  FOR c IN SELECT * FROM public.knowledge_production_closeouts
  LOOP
    PERFORM public.create_closeout_knowledge_record(c);
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_closeout_knowledge_record(public.knowledge_production_closeouts) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.materialize_production_closeout_knowledge() FROM PUBLIC;
