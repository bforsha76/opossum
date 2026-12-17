CREATE TABLE public.procurement_suppliers (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    id uuid NOT NULL,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 150),
    contact_email text,
    created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, id)
);
CREATE UNIQUE INDEX procurement_suppliers_name_unique
    ON public.procurement_suppliers (workspace_id, lower(btrim(name)));

CREATE TABLE public.purchase_orders (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    supplier_id uuid NOT NULL,
    expected_on date,
    notes text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ordered','received','cancelled')),
    created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    ordered_at timestamptz,
    cancelled_at timestamptz,
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, supplier_id) REFERENCES public.procurement_suppliers(workspace_id,id) ON DELETE RESTRICT
);

CREATE TABLE public.purchase_order_lines (
    workspace_id uuid NOT NULL,
    order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_name text NOT NULL,
    unit_id uuid NOT NULL,
    unit_name text NOT NULL,
    ordered_quantity numeric(20,6) NOT NULL CHECK (ordered_quantity > 0),
    received_quantity numeric(20,6) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0 AND received_quantity <= ordered_quantity),
    unit_cost numeric(14,2) CHECK (unit_cost >= 0),
    PRIMARY KEY (workspace_id, order_id, item_id),
    FOREIGN KEY (workspace_id, order_id) REFERENCES public.purchase_orders(workspace_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, item_id) REFERENCES public.inventory_items(workspace_id,record_id) ON DELETE RESTRICT
);
CREATE INDEX purchase_order_lines_open_item ON public.purchase_order_lines(workspace_id,item_id)
    WHERE received_quantity < ordered_quantity;

-- Preserve the job label used at purchase time, including after job retirement.
CREATE TABLE public.purchase_order_line_jobs (
    workspace_id uuid NOT NULL,
    order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    project_id uuid NOT NULL,
    project_reference text NOT NULL,
    project_name text NOT NULL,
    PRIMARY KEY (workspace_id, order_id, item_id, project_id),
    FOREIGN KEY (workspace_id, order_id, item_id)
        REFERENCES public.purchase_order_lines(workspace_id,order_id,item_id) ON DELETE RESTRICT
);

CREATE TABLE public.purchase_order_receipts (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    location_id uuid NOT NULL,
    movement_id uuid NOT NULL,
    quantity numeric(20,6) NOT NULL CHECK (quantity > 0),
    received_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, id),
    UNIQUE (workspace_id, movement_id),
    FOREIGN KEY (workspace_id, order_id, item_id)
        REFERENCES public.purchase_order_lines(workspace_id,order_id,item_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, location_id) REFERENCES public.inventory_locations(workspace_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (movement_id) REFERENCES public.inventory_stock_movements(id) ON DELETE RESTRICT
);
CREATE INDEX purchase_order_receipts_order ON public.purchase_order_receipts(workspace_id,order_id);
