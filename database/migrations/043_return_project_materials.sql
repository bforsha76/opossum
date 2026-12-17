CREATE TABLE public.project_material_returns (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    issue_id uuid NOT NULL,
    movement_id uuid NOT NULL UNIQUE REFERENCES public.inventory_stock_movements(id) ON DELETE RESTRICT,
    quantity numeric(20,6) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'::numeric),
    returned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, issue_id)
        REFERENCES public.project_material_issues(workspace_id, id) ON DELETE RESTRICT
);
CREATE INDEX project_material_returns_by_issue ON public.project_material_returns(workspace_id, issue_id);

CREATE FUNCTION public.guard_project_material_return()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    original_quantity numeric;
    original_balance uuid;
    already_returned numeric;
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Use READ COMMITTED for material returns.' USING ERRCODE = '40001';
    END IF;
    SELECT i.quantity, m.balance_id INTO original_quantity, original_balance
    FROM public.project_material_issues i
    JOIN public.inventory_stock_movements m ON m.workspace_id=i.workspace_id AND m.id=i.movement_id
    WHERE i.workspace_id=NEW.workspace_id AND i.id=NEW.issue_id
    FOR UPDATE OF i;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The original project issue is unavailable.' USING ERRCODE = '23503';
    END IF;
    SELECT coalesce(sum(quantity),0) INTO already_returned
    FROM public.project_material_returns WHERE workspace_id=NEW.workspace_id AND issue_id=NEW.issue_id;
    IF already_returned + NEW.quantity > original_quantity THEN
        RAISE EXCEPTION 'The return exceeds the remaining issued quantity.' USING ERRCODE = 'P0043';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.inventory_stock_movements m
        WHERE m.workspace_id=NEW.workspace_id AND m.id=NEW.movement_id
          AND m.balance_id=original_balance AND m.kind='received' AND m.quantity_change=NEW.quantity
          AND m.purchase_unit_cost IS NULL
    ) THEN
        RAISE EXCEPTION 'Return must match a stock receipt at the original balance.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER project_material_returns_guard
BEFORE INSERT ON public.project_material_returns
FOR EACH ROW EXECUTE FUNCTION public.guard_project_material_return();

CREATE FUNCTION public.reject_project_material_return_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Project material returns are immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER project_material_returns_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.project_material_returns
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_project_material_return_mutation();

CREATE OR REPLACE FUNCTION public.guard_project_material_issue_reversal()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.project_material_issues i
               WHERE i.workspace_id=NEW.workspace_id AND i.movement_id=NEW.original_movement_id) THEN
        RAISE EXCEPTION 'Use Return from Job to reconcile a project issue.' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.project_material_returns t
               WHERE t.workspace_id=NEW.workspace_id AND t.movement_id=NEW.original_movement_id) THEN
        RAISE EXCEPTION 'A project material return cannot be reversed through Stock Movements.' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
