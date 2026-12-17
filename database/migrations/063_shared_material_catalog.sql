CREATE TABLE public.estimate_material_catalog (
 workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
 id uuid NOT NULL,
 sku text NOT NULL CHECK (length(sku) BETWEEN 1 AND 80 AND sku=upper(btrim(sku))),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
 category text NOT NULL CHECK (length(category) BETWEEN 1 AND 80),
 unit text NOT NULL CHECK (length(unit) BETWEEN 1 AND 40),
 unit_cost numeric(15,6) NOT NULL CHECK(unit_cost>=0 AND unit_cost<>'NaN'::numeric),
 supplier text NOT NULL,
 notes text NOT NULL,
 hardwood jsonb CHECK(jsonb_typeof(hardwood)='object'),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz,
 updated_by uuid NOT NULL REFERENCES public.users(id),
 PRIMARY KEY(workspace_id,id),
 UNIQUE(workspace_id,sku)
);
CREATE TABLE public.estimate_material_history (
 workspace_id uuid NOT NULL,
 material_id uuid NOT NULL,
 revision integer NOT NULL,
 action text NOT NULL CHECK(action IN ('import','create','edit','archive','restore')),
 actor uuid NOT NULL REFERENCES public.users(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 snapshot jsonb NOT NULL,
 PRIMARY KEY(workspace_id,material_id,revision),
 FOREIGN KEY(workspace_id,material_id) REFERENCES public.estimate_material_catalog(workspace_id,id) ON DELETE RESTRICT
);

-- Verify tenant-scoped keys without inserting test rows in the catalog.
DO $catalog_check$
DECLARE
  w1 uuid := gen_random_uuid();
  w2 uuid := gen_random_uuid();
  mid uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
BEGIN
  CREATE TEMP TABLE catalog_key_test (LIKE public.estimate_material_catalog INCLUDING ALL) ON COMMIT DROP;
  INSERT INTO catalog_key_test(workspace_id,id,sku,name,category,unit,unit_cost,supplier,notes,updated_by)
  VALUES(w1,mid,'CHECK','Material','Lumber','board ft',1,'','',actor),
        (w2,mid,'CHECK','Material','Lumber','board ft',1,'','',actor);
  BEGIN
    INSERT INTO catalog_key_test(workspace_id,id,sku,name,category,unit,unit_cost,supplier,notes,updated_by)
    VALUES(w1,gen_random_uuid(),'CHECK','Duplicate','Lumber','board ft',2,'','',actor);
    RAISE EXCEPTION 'Duplicate SKU was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  UPDATE catalog_key_test SET archived_at=now(),revision=revision+1 WHERE workspace_id=w1 AND id=mid AND revision=1;
  IF (SELECT count(*) FROM catalog_key_test WHERE archived_at IS NULL)<>1 THEN
    RAISE EXCEPTION 'Catalog archive scope failed';
  END IF;
  UPDATE catalog_key_test SET archived_at=NULL WHERE workspace_id=w1 AND id=mid AND revision=1;
  IF FOUND THEN RAISE EXCEPTION 'Stale revision check failed'; END IF;
  DROP TABLE pg_temp.catalog_key_test;
END;
$catalog_check$;

-- // Workspace material catalog 063
