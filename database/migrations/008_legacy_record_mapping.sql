-- =========================================================
-- OPOSSUM CORE
-- Migration 008: Legacy Record Mapping
-- =========================================================
-- Verify the complete identity of imported records.

ALTER TABLE opossum_records
ADD CONSTRAINT opossum_records_mapping_identity_unique
UNIQUE (
    workspace_id,
    id,
    module_key,
    record_type
);
CREATE TABLE IF NOT EXISTS legacy_record_mappings (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL,

    source_system VARCHAR(100) NOT NULL,
module_key VARCHAR(50) NOT NULL,
    record_type VARCHAR(100) NOT NULL,

    legacy_id TEXT NOT NULL,

    record_id UUID NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT legacy_mapping_workspace_fk
        FOREIGN KEY (workspace_id)
        REFERENCES workspaces(id)
        ON DELETE RESTRICT,

 CONSTRAINT legacy_mapping_record_fk
    FOREIGN KEY (
        workspace_id,
        record_id,
        module_key,
        record_type
    )
    REFERENCES opossum_records (
        workspace_id,
        id,
        module_key,
        record_type
    )
    ON DELETE RESTRICT,

   CONSTRAINT legacy_mapping_source_unique
    UNIQUE (
        workspace_id,
        source_system,
        module_key,
        record_type,
        legacy_id
    ),

    CONSTRAINT legacy_mapping_destination_unique
        UNIQUE (
            workspace_id,
            source_system,
            record_id
        ),

    CONSTRAINT legacy_mapping_source_nonempty
        CHECK (length(trim(source_system)) > 0),

    CONSTRAINT legacy_mapping_type_nonempty
        CHECK (length(trim(record_type)) > 0),

    CONSTRAINT legacy_mapping_legacy_id_nonempty
        CHECK (length(trim(legacy_id)) > 0)

);

CREATE INDEX IF NOT EXISTS
    idx_legacy_record_mappings_record
ON legacy_record_mappings(record_id);

CREATE INDEX IF NOT EXISTS
    idx_legacy_record_mappings_workspace
ON legacy_record_mappings(workspace_id);