-- OPSM FIN.2D.2: additive, INACTIVE finance storage candidate.
-- Candidate 095 follows tracked AIO candidates 089–094 (review before promotion).
-- No transaction wrappers: repository runner owns transaction boundaries.
-- No data migration, DML, existing object changes, posting functions or activation.
-- Every new table is sealed against DML and defaults to deny via forced RLS.
-- Future controlled migration must explicitly implement posting/authorization,
-- cross-row conservation checks, activation, and qualified grants before use.

CREATE TABLE public.finance_valuation_policies (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    policy_version integer NOT NULL CHECK (policy_version > 0),
    valuation_method text NOT NULL CHECK (valuation_method = 'fifo_eligible_balance'),
    currency_code text NOT NULL CHECK (currency_code = 'USD'),
    status text NOT NULL CHECK (status IN ('inactive', 'active', 'retired')),
    approved_by uuid NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    activation_at timestamptz,
    opening_snapshot_sha256 text CHECK (opening_snapshot_sha256 ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (workspace_id, policy_version),
    FOREIGN KEY (workspace_id, approved_by)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT,
    CHECK ((status = 'inactive' AND activation_at IS NULL AND opening_snapshot_sha256 IS NULL)
        OR (status IN ('active', 'retired') AND activation_at IS NOT NULL AND opening_snapshot_sha256 IS NOT NULL))
);
CREATE UNIQUE INDEX finance_valuation_one_active_policy
    ON public.finance_valuation_policies(workspace_id) WHERE status = 'active';

CREATE TABLE public.finance_material_cost_origins (
    workspace_id uuid NOT NULL,
    origin_id uuid NOT NULL,
    policy_version integer NOT NULL,
    item_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    origin_balance_id uuid NOT NULL,
    origin_location_id uuid NOT NULL,
    origin_kind text NOT NULL CHECK (origin_kind IN ('receipt', 'opening', 'adjustment')),
    source_movement_id uuid,
    originating_quantity numeric(20,6) NOT NULL
        CHECK (originating_quantity > 0 AND originating_quantity <> 'NaN'::numeric),
    unit_rate_usd numeric(20,6)
        CHECK (unit_rate_usd >= 0 AND unit_rate_usd <> 'NaN'::numeric),
    rate_basis text NOT NULL CHECK (rate_basis IN ('priced_receipt', 'unpriced_receipt', 'unknown_opening', 'unpriced_adjustment')),
    effective_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor_user_id uuid NOT NULL,
    source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (workspace_id, origin_id),
    UNIQUE (workspace_id, origin_id, policy_version, item_id, unit_id),
    UNIQUE (workspace_id, source_movement_id),
    FOREIGN KEY (workspace_id, policy_version)
        REFERENCES public.finance_valuation_policies(workspace_id, policy_version) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, origin_balance_id, item_id, unit_id, origin_location_id)
        REFERENCES public.inventory_stock_balances(workspace_id, id, item_id, unit_id, location_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, source_movement_id)
        REFERENCES public.inventory_stock_movements(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, actor_user_id)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT,
    CHECK ((origin_kind = 'opening' AND source_movement_id IS NULL AND unit_rate_usd IS NULL AND rate_basis = 'unknown_opening')
        OR (origin_kind = 'receipt' AND source_movement_id IS NOT NULL AND
            ((unit_rate_usd IS NOT NULL AND rate_basis = 'priced_receipt')
             OR (unit_rate_usd IS NULL AND rate_basis = 'unpriced_receipt')))
        OR (origin_kind = 'adjustment' AND source_movement_id IS NOT NULL AND unit_rate_usd IS NULL AND rate_basis = 'unpriced_adjustment'))
);
CREATE UNIQUE INDEX finance_material_one_opening_origin
    ON public.finance_material_cost_origins(workspace_id, policy_version, origin_balance_id)
    WHERE origin_kind = 'opening';
CREATE INDEX finance_material_origin_fifo
    ON public.finance_material_cost_origins(workspace_id, item_id, unit_id, effective_at, origin_id);

CREATE TABLE public.finance_material_cost_events (
    workspace_id uuid NOT NULL,
    event_id uuid NOT NULL,
    policy_version integer NOT NULL,
    origin_id uuid NOT NULL,
    item_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    balance_id uuid NOT NULL,
    location_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    slice_ordinal integer NOT NULL CHECK (slice_ordinal > 0),
    source_movement_id uuid,
    source_request_id uuid,
    event_kind text NOT NULL CHECK (event_kind IN (
        'opening', 'receipt', 'issue', 'return', 'transfer_out', 'transfer_in',
        'adjustment_out', 'adjustment_in', 'reversal_out', 'reversal_in')),
    quantity_delta numeric(20,6) NOT NULL
        CHECK (quantity_delta <> 0 AND quantity_delta <> 'NaN'::numeric),
    effective_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor_user_id uuid NOT NULL,
    source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (workspace_id, event_id),
    UNIQUE (workspace_id, event_id, policy_version, origin_id, item_id, unit_id),
    UNIQUE (workspace_id, operation_id, slice_ordinal),
    UNIQUE (workspace_id, source_movement_id, slice_ordinal),
    FOREIGN KEY (workspace_id, origin_id, policy_version, item_id, unit_id)
        REFERENCES public.finance_material_cost_origins(workspace_id, origin_id, policy_version, item_id, unit_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, balance_id, item_id, unit_id, location_id)
        REFERENCES public.inventory_stock_balances(workspace_id, id, item_id, unit_id, location_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, source_movement_id)
        REFERENCES public.inventory_stock_movements(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, source_request_id)
        REFERENCES public.inventory_request_registry(workspace_id, request_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, actor_user_id)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT,
    CHECK ((event_kind = 'opening' AND source_movement_id IS NULL AND source_request_id IS NULL)
        OR (event_kind <> 'opening' AND source_movement_id IS NOT NULL AND source_request_id IS NOT NULL)),
    CHECK ((event_kind IN ('opening', 'receipt', 'return', 'transfer_in', 'adjustment_in', 'reversal_in') AND quantity_delta > 0)
        OR (event_kind IN ('issue', 'transfer_out', 'adjustment_out', 'reversal_out') AND quantity_delta < 0))
);
CREATE UNIQUE INDEX finance_material_one_opening_event
    ON public.finance_material_cost_events(workspace_id, origin_id) WHERE event_kind = 'opening';
CREATE INDEX finance_material_position_events
    ON public.finance_material_cost_events(workspace_id, policy_version, balance_id, origin_id, effective_at, event_id);

-- Issue/return cost is derived from immutable origin rate, never a duplicated
-- mutable PO price or rounded blended rate. Cross-record source/quantity
-- agreement and cumulative return caps are future controlled posting invariants.
CREATE TABLE public.finance_material_issue_cost_slices (
    workspace_id uuid NOT NULL,
    issue_id uuid NOT NULL,
    slice_ordinal integer NOT NULL CHECK (slice_ordinal > 0),
    event_id uuid NOT NULL,
    policy_version integer NOT NULL,
    origin_id uuid NOT NULL,
    item_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    quantity numeric(20,6) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'::numeric),
    PRIMARY KEY (workspace_id, issue_id, slice_ordinal),
    UNIQUE (workspace_id, event_id),
    UNIQUE (workspace_id, issue_id, slice_ordinal, policy_version, origin_id, item_id, unit_id),
    FOREIGN KEY (workspace_id, issue_id)
        REFERENCES public.project_material_issues(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, event_id, policy_version, origin_id, item_id, unit_id)
        REFERENCES public.finance_material_cost_events(workspace_id, event_id, policy_version, origin_id, item_id, unit_id) ON DELETE RESTRICT
);

CREATE TABLE public.finance_material_return_cost_slices (
    workspace_id uuid NOT NULL,
    return_id uuid NOT NULL,
    slice_ordinal integer NOT NULL CHECK (slice_ordinal > 0),
    original_issue_id uuid NOT NULL,
    original_slice_ordinal integer NOT NULL CHECK (original_slice_ordinal > 0),
    event_id uuid NOT NULL,
    policy_version integer NOT NULL,
    origin_id uuid NOT NULL,
    item_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    quantity numeric(20,6) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'::numeric),
    PRIMARY KEY (workspace_id, return_id, slice_ordinal),
    UNIQUE (workspace_id, event_id),
    FOREIGN KEY (workspace_id, return_id)
        REFERENCES public.project_material_returns(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, original_issue_id, original_slice_ordinal, policy_version, origin_id, item_id, unit_id)
        REFERENCES public.finance_material_issue_cost_slices(workspace_id, issue_id, slice_ordinal, policy_version, origin_id, item_id, unit_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, event_id, policy_version, origin_id, item_id, unit_id)
        REFERENCES public.finance_material_cost_events(workspace_id, event_id, policy_version, origin_id, item_id, unit_id) ON DELETE RESTRICT
);
CREATE INDEX finance_material_return_original
    ON public.finance_material_return_cost_slices(workspace_id, original_issue_id, original_slice_ordinal);

CREATE TABLE public.finance_purchase_allocation_versions (
    workspace_id uuid NOT NULL,
    order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    allocation_version integer NOT NULL CHECK (allocation_version > 0),
    previous_version integer,
    unit_id uuid NOT NULL,
    attribution_mode text NOT NULL CHECK (attribution_mode IN ('single', 'shared', 'general')),
    header_project_id uuid,
    ordered_quantity numeric(20,6) NOT NULL
        CHECK (ordered_quantity > 0 AND ordered_quantity <> 'NaN'::numeric),
    unit_cost_usd numeric(14,2)
        CHECK (unit_cost_usd >= 0 AND unit_cost_usd <> 'NaN'::numeric),
    currency_code text NOT NULL CHECK (currency_code = 'USD'),
    settled_line_usd numeric(38,2)
        GENERATED ALWAYS AS (round(ordered_quantity * unit_cost_usd, 2)) STORED,
    approved_by uuid NOT NULL,
    approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revision_reason text NOT NULL CHECK (length(btrim(revision_reason)) BETWEEN 1 AND 2000),
    source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (workspace_id, order_id, item_id, allocation_version),
    UNIQUE (workspace_id, order_id, item_id, allocation_version, unit_id),
    FOREIGN KEY (workspace_id, order_id, item_id)
        REFERENCES public.purchase_order_lines(workspace_id, order_id, item_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, item_id, unit_id)
        REFERENCES public.inventory_items(workspace_id, record_id, unit_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, header_project_id)
        REFERENCES public.projects(workspace_id, record_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, approved_by)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, order_id, item_id, previous_version)
        REFERENCES public.finance_purchase_allocation_versions(workspace_id, order_id, item_id, allocation_version) ON DELETE RESTRICT,
    CHECK ((allocation_version = 1 AND previous_version IS NULL)
        OR (allocation_version > 1 AND previous_version = allocation_version - 1 AND previous_version IS NOT NULL)),
    CHECK ((attribution_mode = 'single' AND header_project_id IS NOT NULL)
        OR (attribution_mode IN ('shared', 'general') AND header_project_id IS NULL))
);

CREATE TABLE public.finance_purchase_allocation_lines (
    workspace_id uuid NOT NULL,
    order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    allocation_version integer NOT NULL,
    allocation_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    allocation_kind text NOT NULL CHECK (allocation_kind IN ('project', 'general')),
    project_id uuid,
    allocated_quantity numeric(20,6) NOT NULL
        CHECK (allocated_quantity > 0 AND allocated_quantity <> 'NaN'::numeric),
    settled_share_usd numeric(38,2)
        CHECK (settled_share_usd >= 0 AND settled_share_usd <> 'NaN'::numeric),
    PRIMARY KEY (workspace_id, order_id, item_id, allocation_version, allocation_id),
    UNIQUE (workspace_id, order_id, item_id, allocation_version, allocation_id, unit_id),
    UNIQUE NULLS NOT DISTINCT (workspace_id, order_id, item_id, allocation_version, project_id),
    FOREIGN KEY (workspace_id, order_id, item_id, allocation_version, unit_id)
        REFERENCES public.finance_purchase_allocation_versions(workspace_id, order_id, item_id, allocation_version, unit_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, project_id)
        REFERENCES public.projects(workspace_id, record_id) ON DELETE RESTRICT,
    CHECK ((allocation_kind = 'project' AND project_id IS NOT NULL)
        OR (allocation_kind = 'general' AND project_id IS NULL))
);
CREATE INDEX finance_purchase_project_allocation
    ON public.finance_purchase_allocation_lines(workspace_id, project_id, order_id, item_id);

CREATE TABLE public.finance_purchase_allocation_events (
    workspace_id uuid NOT NULL,
    event_id uuid NOT NULL,
    order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    allocation_version integer NOT NULL,
    allocation_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    slice_ordinal integer NOT NULL CHECK (slice_ordinal > 0),
    event_kind text NOT NULL CHECK (event_kind IN ('receipt', 'issue', 'return_assigned', 'return_general', 'release', 'cancel', 'reallocate_out', 'reallocate_in')),
    quantity numeric(20,6) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'::numeric),
    source_receipt_id uuid,
    source_reservation_id uuid,
    source_issue_id uuid,
    source_return_id uuid,
    actor_user_id uuid NOT NULL,
    effective_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (workspace_id, event_id),
    UNIQUE (workspace_id, operation_id, slice_ordinal),
    FOREIGN KEY (workspace_id, order_id, item_id, allocation_version, allocation_id, unit_id)
        REFERENCES public.finance_purchase_allocation_lines(workspace_id, order_id, item_id, allocation_version, allocation_id, unit_id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, source_receipt_id)
        REFERENCES public.purchase_order_receipts(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, source_reservation_id)
        REFERENCES public.project_material_reservations(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, source_issue_id)
        REFERENCES public.project_material_issues(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, source_return_id)
        REFERENCES public.project_material_returns(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, actor_user_id)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT,
    CHECK ((event_kind = 'receipt' AND source_receipt_id IS NOT NULL AND source_issue_id IS NULL AND source_return_id IS NULL)
        OR (event_kind = 'issue' AND source_issue_id IS NOT NULL AND source_return_id IS NULL AND source_reservation_id IS NOT NULL)
        OR (event_kind IN ('return_assigned', 'return_general') AND source_return_id IS NOT NULL AND source_issue_id IS NOT NULL)
        OR (event_kind IN ('release', 'cancel', 'reallocate_out', 'reallocate_in') AND source_issue_id IS NULL AND source_return_id IS NULL))
);
CREATE INDEX finance_purchase_allocation_event_history
    ON public.finance_purchase_allocation_events(workspace_id, order_id, item_id, allocation_version, allocation_id, effective_at, event_id);
CREATE INDEX finance_purchase_allocation_receipt
    ON public.finance_purchase_allocation_events(workspace_id, source_receipt_id) WHERE source_receipt_id IS NOT NULL;

-- Seal all eight new relations, including the policy table. Future activation
-- requires a separately reviewed migration replacing this seal with validated
-- controlled posting functions, appropriate row access, and immutable history.
-- The database object owner can still alter ownership/triggers/RLS; do not
-- mistake this application-role seal for owner/superuser isolation.
CREATE FUNCTION public.finance_inactive_foundation_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION 'FINANCE FOUNDATION INACTIVE: financial writes are not yet authorized.'
        USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION public.finance_inactive_foundation_guard() FROM PUBLIC;

CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.finance_valuation_policies FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();
CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.finance_material_cost_origins FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();
CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.finance_material_cost_events FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();
CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.finance_material_issue_cost_slices FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();
CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.finance_material_return_cost_slices FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();
CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.finance_purchase_allocation_versions FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();
CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.finance_purchase_allocation_lines FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();
CREATE TRIGGER finance_inactive_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.finance_purchase_allocation_events FOR EACH STATEMENT EXECUTE FUNCTION public.finance_inactive_foundation_guard();

REVOKE ALL ON TABLE public.finance_valuation_policies, public.finance_material_cost_origins, public.finance_material_cost_events, public.finance_material_issue_cost_slices, public.finance_material_return_cost_slices, public.finance_purchase_allocation_versions, public.finance_purchase_allocation_lines, public.finance_purchase_allocation_events FROM PUBLIC;

ALTER TABLE public.finance_valuation_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_valuation_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE public.finance_material_cost_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_material_cost_origins FORCE ROW LEVEL SECURITY;
ALTER TABLE public.finance_material_cost_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_material_cost_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.finance_material_issue_cost_slices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_material_issue_cost_slices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.finance_material_return_cost_slices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_material_return_cost_slices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.finance_purchase_allocation_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_purchase_allocation_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.finance_purchase_allocation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_purchase_allocation_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE public.finance_purchase_allocation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_purchase_allocation_events FORCE ROW LEVEL SECURITY;
