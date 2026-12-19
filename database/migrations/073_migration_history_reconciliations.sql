CREATE TABLE IF NOT EXISTS public.schema_migration_reconciliations (
    original_version varchar(50) NOT NULL,
    original_description text NOT NULL,
    original_applied_at timestamptz NOT NULL,
    canonical_version varchar(50) NOT NULL,
    canonical_description text NOT NULL,
    reconciled_at timestamptz NOT NULL DEFAULT now(),
    reason text NOT NULL,
    PRIMARY KEY (original_version, original_description)
);
