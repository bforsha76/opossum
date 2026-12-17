CREATE TABLE public.supplier_material_prices (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    supplier_id uuid NOT NULL,
    material_sku text NOT NULL CHECK (material_sku=btrim(upper(material_sku)) AND char_length(material_sku) BETWEEN 1 AND 80),
    unit_key text NOT NULL CHECK (unit_key=btrim(lower(unit_key)) AND char_length(unit_key) BETWEEN 1 AND 40),
    unit_price numeric(11,2) NOT NULL CHECK (unit_price>=0 AND unit_price<>'NaN'::numeric),
    effective_on date NOT NULL,
    valid_through date,
    source_reference text NOT NULL CHECK (char_length(btrim(source_reference)) BETWEEN 1 AND 200),
    recorded_by uuid NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id,id),
    FOREIGN KEY (workspace_id,supplier_id) REFERENCES public.procurement_suppliers(workspace_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id,recorded_by) REFERENCES public.workspace_members(workspace_id,user_id) ON DELETE RESTRICT,
    CHECK (valid_through IS NULL OR valid_through>=effective_on)
);
CREATE INDEX supplier_material_prices_lookup ON public.supplier_material_prices
    (workspace_id,material_sku,unit_key,supplier_id,effective_on DESC,recorded_at DESC,id);
CREATE INDEX supplier_material_prices_history ON public.supplier_material_prices(workspace_id,recorded_at DESC,id);

CREATE FUNCTION public.guard_supplier_material_price_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Record a new price to preserve supplier price history.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER supplier_material_price_history_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.supplier_material_prices
FOR EACH STATEMENT EXECUTE FUNCTION public.guard_supplier_material_price_history();
