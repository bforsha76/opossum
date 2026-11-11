-- ============================================================
-- Opossum CORE
-- Migration 009: Knowledge Records
-- ============================================================

CREATE TABLE IF NOT EXISTS knowledge_records (

    record_id UUID PRIMARY KEY,

    workspace_id UUID NOT NULL,

    module_key VARCHAR(50) NOT NULL DEFAULT 'knowledge'
        CHECK (module_key = 'knowledge'),

    record_type VARCHAR(100) NOT NULL DEFAULT 'knowledge'
        CHECK (record_type = 'knowledge'),

    title VARCHAR(200) NOT NULL,

    category VARCHAR(100) NOT NULL DEFAULT 'Other',

    description TEXT NOT NULL DEFAULT '',

    tags TEXT[] NOT NULL DEFAULT '{}',

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT knowledge_records_central_fk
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

    CONSTRAINT knowledge_records_workspace_record_unique
        UNIQUE (workspace_id, record_id),

    CONSTRAINT knowledge_records_title_nonempty
        CHECK (length(trim(title)) > 0),

    CONSTRAINT knowledge_records_category_nonempty
        CHECK (length(trim(category)) > 0)

);

CREATE INDEX IF NOT EXISTS knowledge_records_workspace_idx
    ON knowledge_records(workspace_id);