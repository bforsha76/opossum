-- ==========================================
-- OPOSSUM CORE
-- Migration 001
-- Initial platform architecture
-- ==========================================


-- ==========================================
-- 1. WORKSPACES
-- Each business operates in its own workspace.
-- ==========================================

CREATE TABLE workspaces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    name VARCHAR(150) NOT NULL,
    slug VARCHAR(100) NOT NULL UNIQUE,

    status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended', 'closed')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ==========================================
-- 2. USERS
-- Platform-level user identities.
-- Authentication will be integrated separately.
-- ==========================================

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    email VARCHAR(255) NOT NULL UNIQUE,
    display_name VARCHAR(150) NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'disabled')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ==========================================
-- 3. WORKSPACE MEMBERS
-- Controls who can access each business.
-- ==========================================

CREATE TABLE workspace_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL
        REFERENCES workspaces(id) ON DELETE RESTRICT,

    user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

    role VARCHAR(30) NOT NULL DEFAULT 'member'
        CHECK (
            role IN (
                'owner',
                'admin',
                'manager',
                'member',
                'viewer'
            )
        ),

    status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'invited', 'suspended')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (workspace_id, user_id),
    UNIQUE (id, workspace_id)
);


-- ==========================================
-- 4. OPOSSUM MODULES
-- Central catalog of available modules.
-- ==========================================

CREATE TABLE opossum_modules (
    module_key VARCHAR(50) PRIMARY KEY,

    name VARCHAR(100) NOT NULL,
    description TEXT,

    version VARCHAR(30) NOT NULL DEFAULT '0.1.0',

    status VARCHAR(20) NOT NULL DEFAULT 'available'
        CHECK (
            status IN (
                'available',
                'enabled',
                'disabled',
                'development'
            )
        ),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Initial Opossum module catalog

INSERT INTO opossum_modules (
    module_key,
    name,
    description,
    status
)
VALUES
    ('core', 'Opossum CORE', 'Central business workspace', 'enabled'),
    ('projects', 'Projects', 'Project and task management', 'development'),
    ('knowledge', 'Knowledge', 'Business knowledge and documentation', 'development'),
    ('estimate', 'Estimates', 'Estimating and quotations', 'development'),
    ('inventory', 'Inventory', 'Materials and inventory management', 'development'),
    ('maker', 'Maker', 'Manufacturing and production management', 'development'),
    ('suppliers', 'Suppliers', 'Supplier management', 'development'),
    ('market', 'Market', 'Marketplace and sales management', 'development');


-- ==========================================
-- 5. OPOSSUM SETTINGS
-- Workspace-specific configuration.
-- ==========================================

CREATE TABLE opossum_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL
        REFERENCES workspaces(id) ON DELETE RESTRICT,

    setting_key VARCHAR(150) NOT NULL,
    setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (workspace_id, setting_key)
);


-- ==========================================
-- 6. OPOSSUM RECORDS
-- Shared identity registry for module records.
-- ==========================================

CREATE TABLE opossum_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL
        REFERENCES workspaces(id) ON DELETE RESTRICT,

    module_key VARCHAR(50) NOT NULL
        REFERENCES opossum_modules(module_key) ON DELETE RESTRICT,

    record_type VARCHAR(100) NOT NULL,

    lifecycle_status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (
            lifecycle_status IN (
                'active',
                'archived',
                'deleted'
            )
        ),

    created_by UUID
        REFERENCES users(id) ON DELETE SET NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    archived_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,

    UNIQUE (workspace_id, id)
);


-- ==========================================
-- 7. OPOSSUM RELATIONSHIPS
-- Connects records across modules.
-- ==========================================

CREATE TABLE opossum_relationships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL,

    source_record_id UUID NOT NULL,
    target_record_id UUID NOT NULL,

    relationship_type VARCHAR(50) NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT relationship_source_fk
        FOREIGN KEY (workspace_id, source_record_id)
        REFERENCES opossum_records(workspace_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT relationship_target_fk
        FOREIGN KEY (workspace_id, target_record_id)
        REFERENCES opossum_records(workspace_id, id)
        ON DELETE RESTRICT,

    CHECK (source_record_id <> target_record_id),

    UNIQUE (
        workspace_id,
        source_record_id,
        target_record_id,
        relationship_type
    )
);


-- ==========================================
-- 8. OPOSSUM AUDIT LOG
-- Preserves important historical events.
-- ==========================================

CREATE TABLE opossum_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL
        REFERENCES workspaces(id) ON DELETE RESTRICT,

    actor_user_id UUID
        REFERENCES users(id) ON DELETE SET NULL,

    record_id UUID,

    module_key VARCHAR(50),

    action VARCHAR(100) NOT NULL,

    previous_data JSONB,
    new_data JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ==========================================
-- INDEXES
-- Improve common database lookups.
-- ==========================================

CREATE INDEX idx_workspace_members_user
    ON workspace_members(user_id);

CREATE INDEX idx_records_workspace
    ON opossum_records(workspace_id);

CREATE INDEX idx_records_module
    ON opossum_records(workspace_id, module_key);

CREATE INDEX idx_records_lifecycle
    ON opossum_records(workspace_id, lifecycle_status);

CREATE INDEX idx_relationships_source
    ON opossum_relationships(workspace_id, source_record_id);

CREATE INDEX idx_relationships_target
    ON opossum_relationships(workspace_id, target_record_id);

CREATE INDEX idx_audit_workspace_date
    ON opossum_audit_log(workspace_id, created_at DESC);

CREATE INDEX idx_audit_record
    ON opossum_audit_log(workspace_id, record_id);


