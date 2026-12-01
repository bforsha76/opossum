-- OPOSSUM CORE | Migration 015 | Inventory foundation
-- Additive schema only. No legacy import, workspace seeding, API exposure,
-- or cross-module business integration. Run inside the migration transaction.
-- Runtime stock posting, lifecycle guards, and role enforcement are required
-- before enabling writes. The trusted migration owner is not a security boundary.

CREATE TABLE public.inventory_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    description text NOT NULL DEFAULT '',
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX inventory_categories_name_unique
    ON public.inventory_categories (workspace_id, lower(btrim(name)));

CREATE TABLE public.inventory_units (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    code varchar(30) NOT NULL CHECK (btrim(code) <> ''),
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX inventory_units_code_unique
    ON public.inventory_units (workspace_id, lower(btrim(code)));

CREATE TABLE public.inventory_warehouses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    code varchar(50) NOT NULL CHECK (btrim(code) <> ''),
    name varchar(150) NOT NULL CHECK (btrim(name) <> ''),
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX inventory_warehouses_code_unique
    ON public.inventory_warehouses (workspace_id, lower(btrim(code)));

CREATE TABLE public.inventory_locations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    code varchar(50) NOT NULL CHECK (btrim(code) <> ''),
    name varchar(150) NOT NULL CHECK (btrim(name) <> ''),
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    FOREIGN KEY (workspace_id, warehouse_id)
        REFERENCES public.inventory_warehouses(workspace_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX inventory_locations_code_unique
    ON public.inventory_locations (workspace_id, warehouse_id, lower(btrim(code)));

-- Profile identity is stable. Measurement rules live in append-only versions.
CREATE TABLE public.inventory_material_profiles (
    record_id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    module_key varchar(50) NOT NULL DEFAULT 'inventory' CHECK (module_key = 'inventory'),
    record_type varchar(100) NOT NULL DEFAULT 'material_profile' CHECK (record_type = 'material_profile'),
    name varchar(80) NOT NULL CHECK (btrim(name) <> ''),
    template_key varchar(80) CHECK (template_key IS NULL OR btrim(template_key) <> ''),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, record_id),
    UNIQUE (workspace_id, template_key),
    FOREIGN KEY (workspace_id, record_id, module_key, record_type)
        REFERENCES public.opossum_records(workspace_id, id, module_key, record_type)
        ON DELETE RESTRICT
);
CREATE UNIQUE INDEX inventory_profiles_name_unique
    ON public.inventory_material_profiles (workspace_id, lower(btrim(name)));

CREATE TABLE public.inventory_material_profile_versions (
    workspace_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    version_number integer NOT NULL CHECK (version_number > 0),
    profile_name_snapshot varchar(80) NOT NULL CHECK (btrim(profile_name_snapshot) <> ''),
    category_id uuid NOT NULL,
    output_unit_id uuid NOT NULL,
    description text NOT NULL DEFAULT '',
    field_definitions jsonb NOT NULL DEFAULT '[]'::jsonb,
    formula varchar(120) NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, profile_id, version_number),
    UNIQUE (workspace_id, profile_id, version_number, output_unit_id),
    FOREIGN KEY (workspace_id, profile_id)
        REFERENCES public.inventory_material_profiles(workspace_id, record_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, category_id)
        REFERENCES public.inventory_categories(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, output_unit_id)
        REFERENCES public.inventory_units(workspace_id, id) ON DELETE RESTRICT,
    -- Only structural validation here; the service must validate the grammar,
    -- unique A-D keys, required measurements, and calculation results.
    CHECK (CASE WHEN jsonb_typeof(field_definitions) = 'array' THEN
        (jsonb_array_length(field_definitions) = 0 AND formula = '') OR
        (jsonb_array_length(field_definitions) BETWEEN 1 AND 4 AND btrim(formula) <> '')
        ELSE false END),
    CHECK (formula !~ '[^0-9A-D.()+*/[:space:]-]')
);
CREATE INDEX inventory_profile_versions_category_idx
    ON public.inventory_material_profile_versions(workspace_id, category_id);
CREATE INDEX inventory_profile_versions_unit_idx
    ON public.inventory_material_profile_versions(workspace_id, output_unit_id);

-- References are globally allocated, never recycled, and may have gaps.
CREATE SEQUENCE public.inventory_item_reference_seq AS bigint NO CYCLE;
CREATE TABLE public.inventory_items (
    record_id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    module_key varchar(50) NOT NULL DEFAULT 'inventory' CHECK (module_key = 'inventory'),
    record_type varchar(100) NOT NULL DEFAULT 'item' CHECK (record_type = 'item'),
    reference_number varchar(40) NOT NULL DEFAULT
        ('INV-' || nextval('public.inventory_item_reference_seq'::regclass)::text)
        CHECK (reference_number ~ '^INV-[0-9]+$'),
    name varchar(200) NOT NULL CHECK (btrim(name) <> ''),
    sku varchar(100) NOT NULL DEFAULT '',
    category_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    unit_cost numeric(20,6) NOT NULL DEFAULT 0
        CHECK (unit_cost >= 0 AND unit_cost <> 'NaN'::numeric),
    currency_code varchar(3) NOT NULL DEFAULT 'USD' CHECK (currency_code = 'USD'),
    reorder_level numeric(20,6) NOT NULL DEFAULT 0
        CHECK (reorder_level >= 0 AND reorder_level <> 'NaN'::numeric),
    supplier_name text NOT NULL DEFAULT '',
    notes text NOT NULL DEFAULT '',
    material_profile_id uuid,
    material_profile_version integer,
    measurement_snapshot jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, record_id),
    UNIQUE (workspace_id, record_id, unit_id),
    UNIQUE (workspace_id, reference_number),
    FOREIGN KEY (workspace_id, record_id, module_key, record_type)
        REFERENCES public.opossum_records(workspace_id, id, module_key, record_type) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, category_id)
        REFERENCES public.inventory_categories(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, unit_id)
        REFERENCES public.inventory_units(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, material_profile_id, material_profile_version, unit_id)
        REFERENCES public.inventory_material_profile_versions(workspace_id, profile_id, version_number, output_unit_id)
        ON DELETE RESTRICT,
    CHECK ((material_profile_id IS NULL AND material_profile_version IS NULL AND measurement_snapshot IS NULL)
        OR (material_profile_id IS NOT NULL AND material_profile_version IS NOT NULL
            AND measurement_snapshot IS NOT NULL AND jsonb_typeof(measurement_snapshot) = 'object'))
);
ALTER SEQUENCE public.inventory_item_reference_seq OWNED BY public.inventory_items.reference_number;
CREATE UNIQUE INDEX inventory_items_sku_unique
    ON public.inventory_items(workspace_id, lower(btrim(sku))) WHERE btrim(sku) <> '';
CREATE INDEX inventory_items_category_idx ON public.inventory_items(workspace_id, category_id);
CREATE INDEX inventory_items_unit_idx ON public.inventory_items(workspace_id, unit_id);
CREATE INDEX inventory_items_profile_idx ON public.inventory_items(workspace_id, material_profile_id, material_profile_version);

-- Lots are optional for a balance. A lot can never belong to another item or workspace.
CREATE TABLE public.inventory_lots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    item_id uuid NOT NULL,
    lot_code varchar(100) NOT NULL CHECK (btrim(lot_code) <> ''),
    supplier_lot_code varchar(100) NOT NULL DEFAULT '',
    notes text NOT NULL DEFAULT '',
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, item_id, id),
    FOREIGN KEY (workspace_id, item_id)
        REFERENCES public.inventory_items(workspace_id, record_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX inventory_lots_code_unique
    ON public.inventory_lots(workspace_id, item_id, lower(btrim(lot_code)));

-- The item master does not contain a second editable on-hand quantity.
-- One balance exists per item/location/lot, including a single untracked lot.
CREATE TABLE public.inventory_stock_balances (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    item_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    location_id uuid NOT NULL,
    lot_id uuid,
    quantity numeric(20,6) NOT NULL DEFAULT 0
        CHECK (quantity >= 0 AND quantity <> 'NaN'::numeric),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE NULLS NOT DISTINCT (workspace_id, item_id, location_id, lot_id),
    UNIQUE (workspace_id, id, item_id, unit_id, location_id),
    FOREIGN KEY (workspace_id, item_id, unit_id)
        REFERENCES public.inventory_items(workspace_id, record_id, unit_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, location_id)
        REFERENCES public.inventory_locations(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, item_id, lot_id)
        REFERENCES public.inventory_lots(workspace_id, item_id, id) ON DELETE RESTRICT
);
CREATE INDEX inventory_balances_location_idx ON public.inventory_stock_balances(workspace_id, location_id);
CREATE INDEX inventory_balances_lot_idx ON public.inventory_stock_balances(workspace_id, item_id, lot_id);

-- Ledger entries point to a stable balance identity. Posting will lock the
-- item and balance, calculate before/after on the server, and write atomically.
CREATE TABLE public.inventory_stock_movements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    balance_id uuid NOT NULL,
    item_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    location_id uuid NOT NULL,
    item_name_snapshot varchar(200) NOT NULL CHECK (btrim(item_name_snapshot) <> ''),
    unit_code_snapshot varchar(30) NOT NULL CHECK (btrim(unit_code_snapshot) <> ''),
    kind varchar(20) NOT NULL CHECK (kind IN ('received', 'consumed', 'adjustment')),
    quantity_before numeric(20,6) NOT NULL
        CHECK (quantity_before >= 0 AND quantity_before <> 'NaN'::numeric),
    quantity_after numeric(20,6) NOT NULL
        CHECK (quantity_after >= 0 AND quantity_after <> 'NaN'::numeric),
    quantity_change numeric(21,6) GENERATED ALWAYS AS (quantity_after - quantity_before) STORED,
    reason text NOT NULL CHECK (btrim(reason) <> ''),
    supplier_name text NOT NULL DEFAULT '',
    purchase_reference text NOT NULL DEFAULT '',
    purchase_unit_cost numeric(20,6)
        CHECK (purchase_unit_cost >= 0 AND purchase_unit_cost <> 'NaN'::numeric),
    purchase_currency_code varchar(3) CHECK (purchase_currency_code = 'USD'),
    -- USD-only two-decimal purchase totals for this initial valuation scope.
    -- Multi-currency valuation and currency-specific rounding are deferred.
    purchase_total_cost numeric(38,2) GENERATED ALWAYS AS
        (round((quantity_after - quantity_before) * purchase_unit_cost, 2)) STORED,
    actor_user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, balance_id, item_id, unit_id, location_id)
        REFERENCES public.inventory_stock_balances(workspace_id, id, item_id, unit_id, location_id)
        ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, actor_user_id)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT,
    CHECK ((kind = 'received' AND quantity_after > quantity_before)
        OR (kind = 'consumed' AND quantity_after < quantity_before)
        OR kind = 'adjustment'),
    CHECK ((purchase_unit_cost IS NULL AND purchase_currency_code IS NULL)
        OR (kind = 'received' AND purchase_unit_cost IS NOT NULL AND purchase_currency_code IS NOT NULL)),
    CHECK (kind = 'received' OR (supplier_name = '' AND purchase_reference = ''))
);
CREATE INDEX inventory_movements_item_idx ON public.inventory_stock_movements(workspace_id, item_id, created_at DESC, id);
CREATE INDEX inventory_movements_balance_idx ON public.inventory_stock_movements(workspace_id, balance_id, created_at DESC, id);
CREATE INDEX inventory_movements_actor_idx ON public.inventory_stock_movements(workspace_id, actor_user_id);

-- Initial history guards. Privilege separation and controlled posting are
-- subsequent steps; a database owner can still alter or disable these guards.
CREATE FUNCTION public.reject_inventory_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Inventory history is append-only: %.%', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER inventory_profile_versions_immutable
    BEFORE UPDATE OR DELETE ON public.inventory_material_profile_versions
    FOR EACH ROW EXECUTE FUNCTION public.reject_inventory_history_mutation();
CREATE TRIGGER inventory_stock_movements_immutable
    BEFORE UPDATE OR DELETE ON public.inventory_stock_movements
    FOR EACH ROW EXECUTE FUNCTION public.reject_inventory_history_mutation();
CREATE TRIGGER inventory_profile_versions_no_truncate
    BEFORE TRUNCATE ON public.inventory_material_profile_versions
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_inventory_history_mutation();
CREATE TRIGGER inventory_stock_movements_no_truncate
    BEFORE TRUNCATE ON public.inventory_stock_movements
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_inventory_history_mutation();
