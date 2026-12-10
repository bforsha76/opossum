-- Opossum Estimates: project-linked, revisioned cost estimates.
-- Estimate lines retain inventory cost snapshots so later catalog changes
-- never rewrite a previously saved estimate.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.schema_migrations WHERE version = '027'
    ) THEN
        RAISE EXCEPTION 'Migration 027 is required before Estimates.';
    END IF;

    IF to_regclass('public.estimate_records') IS NOT NULL
       OR to_regclass('public.estimate_line_items') IS NOT NULL
       OR to_regclass('public.opossum_estimate_reference_seq') IS NOT NULL
    THEN
        RAISE EXCEPTION 'Estimates architecture already exists.';
    END IF;
END;
$$;

CREATE SEQUENCE public.opossum_estimate_reference_seq
    AS BIGINT START WITH 1 INCREMENT BY 1 NO CYCLE;

CREATE TABLE public.estimate_records (
    record_id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL,
    reference_number VARCHAR(30) NOT NULL,
    project_record_id UUID NOT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'draft',
    overhead_percent NUMERIC(7,2) NOT NULL DEFAULT 0,
    markup_percent NUMERIC(7,2) NOT NULL DEFAULT 0,
    direct_cost NUMERIC(16,2) NOT NULL DEFAULT 0,
    overhead_cost NUMERIC(16,2) NOT NULL DEFAULT 0,
    total_cost NUMERIC(16,2) NOT NULL DEFAULT 0,
    estimated_profit NUMERIC(16,2) NOT NULL DEFAULT 0,
    estimated_price NUMERIC(16,2) NOT NULL DEFAULT 0,
    estimated_margin_percent NUMERIC(7,2) NOT NULL DEFAULT 0,
    revision BIGINT NOT NULL DEFAULT 1,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT estimate_records_core_fk
        FOREIGN KEY (workspace_id, record_id)
        REFERENCES public.opossum_records(workspace_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT estimate_records_project_fk
        FOREIGN KEY (workspace_id, project_record_id)
        REFERENCES public.projects(workspace_id, record_id)
        ON DELETE RESTRICT,
    CONSTRAINT estimate_records_creator_fk
        FOREIGN KEY (created_by)
        REFERENCES public.users(id)
        ON DELETE RESTRICT,
    CONSTRAINT estimate_records_workspace_reference_unique
        UNIQUE (workspace_id, reference_number),
    CONSTRAINT estimate_records_workspace_record_unique
        UNIQUE (workspace_id, record_id),
    CONSTRAINT estimate_records_status_check
        CHECK (status IN ('draft', 'reviewed')),
    CONSTRAINT estimate_records_rates_check
        CHECK (overhead_percent BETWEEN 0 AND 1000
           AND markup_percent BETWEEN 0 AND 1000),
    CONSTRAINT estimate_records_amounts_check
        CHECK (direct_cost >= 0 AND overhead_cost >= 0
           AND total_cost >= 0 AND estimated_profit >= 0
           AND estimated_price >= 0 AND estimated_margin_percent BETWEEN 0 AND 100),
    CONSTRAINT estimate_records_revision_check
        CHECK (revision >= 1)
);

CREATE TABLE public.estimate_line_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    estimate_record_id UUID NOT NULL,
    line_number INTEGER NOT NULL,
    category VARCHAR(20) NOT NULL,
    description VARCHAR(240) NOT NULL,
    source_inventory_item_id VARCHAR(100),
    source_inventory_name VARCHAR(200),
    quantity NUMERIC(14,4) NOT NULL,
    unit VARCHAR(40) NOT NULL,
    unit_cost NUMERIC(14,2) NOT NULL,
    extended_cost NUMERIC(16,2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT estimate_line_items_estimate_fk
        FOREIGN KEY (workspace_id, estimate_record_id)
        REFERENCES public.estimate_records(workspace_id, record_id)
        ON DELETE RESTRICT,
    CONSTRAINT estimate_line_items_number_unique
        UNIQUE (workspace_id, estimate_record_id, line_number),
    CONSTRAINT estimate_line_items_category_check
        CHECK (category IN ('material', 'labor', 'equipment', 'other')),
    CONSTRAINT estimate_line_items_description_check
        CHECK (length(btrim(description)) BETWEEN 1 AND 240),
    CONSTRAINT estimate_line_items_quantity_check
        CHECK (quantity > 0 AND quantity <= 1000000),
    CONSTRAINT estimate_line_items_unit_check
        CHECK (length(btrim(unit)) BETWEEN 1 AND 40),
    CONSTRAINT estimate_line_items_cost_check
        CHECK (unit_cost >= 0 AND extended_cost >= 0)
);

CREATE INDEX estimate_records_project_idx
    ON public.estimate_records(workspace_id, project_record_id, created_at DESC);
CREATE INDEX estimate_records_workspace_updated_idx
    ON public.estimate_records(workspace_id, updated_at DESC);
CREATE INDEX estimate_line_items_estimate_idx
    ON public.estimate_line_items(workspace_id, estimate_record_id, line_number);
