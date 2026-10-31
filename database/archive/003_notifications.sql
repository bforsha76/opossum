-- ============================================================
-- Opossum CORE — Migration 003
-- Notifications & Alerts
-- ============================================================

-- ------------------------------------------------------------
-- 1. Canonical notifications
-- ------------------------------------------------------------
loadEnvConfig(process.cwd());
CREATE TABLE opossum_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL
        REFERENCES workspaces(id) ON DELETE RESTRICT,

    created_by UUID
        REFERENCES users(id) ON DELETE SET NULL,

    module_key VARCHAR(50)
        REFERENCES opossum_modules(module_key),

    category VARCHAR(50) NOT NULL
        CHECK (category IN (
            'task',
            'project',
            'inventory',
            'supplier',
            'estimate',
            'approval',
            'system'
        )),

    priority VARCHAR(20) NOT NULL DEFAULT 'informational'
        CHECK (priority IN (
            'informational',
            'warning',
            'critical'
        )),

    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,

    -- Optional link to the related business record.
    -- The record ID is retained as contextual information.
    related_record_id UUID,

    action_url TEXT,

    -- Prevents repeated creation of the same unresolved alert.
    deduplication_key VARCHAR(200),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,

    UNIQUE (id, workspace_id)
);

-- ------------------------------------------------------------
-- 2. Per-user notification delivery and status
-- ------------------------------------------------------------

CREATE TABLE opossum_notification_recipients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    notification_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    user_id UUID NOT NULL,

    delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    read_at TIMESTAMPTZ,
    dismissed_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_notification_recipient_notification
        FOREIGN KEY (notification_id, workspace_id)
        REFERENCES opossum_notifications(id, workspace_id)
        ON DELETE CASCADE,

    CONSTRAINT fk_notification_recipient_membership
        FOREIGN KEY (workspace_id, user_id)
        REFERENCES workspace_members(workspace_id, user_id)
        ON DELETE RESTRICT,

    UNIQUE (notification_id, user_id)
);

-- ------------------------------------------------------------
-- 3. Per-user notification preferences
-- ------------------------------------------------------------

CREATE TABLE opossum_notification_preferences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL,
    user_id UUID NOT NULL,

    category VARCHAR(50) NOT NULL
        CHECK (category IN (
            'task',
            'project',
            'inventory',
            'supplier',
            'estimate',
            'approval',
            'system'
        )),

    enabled BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_notification_preference_membership
        FOREIGN KEY (workspace_id, user_id)
        REFERENCES workspace_members(workspace_id, user_id)
        ON DELETE RESTRICT,

    UNIQUE (workspace_id, user_id, category)
);

-- ------------------------------------------------------------
-- 4. Indexes
-- ------------------------------------------------------------

CREATE INDEX idx_notifications_workspace_date
    ON opossum_notifications(workspace_id, created_at DESC);

CREATE INDEX idx_notifications_workspace_priority
    ON opossum_notifications(workspace_id, priority);

CREATE INDEX idx_notifications_unresolved
    ON opossum_notifications(workspace_id, resolved_at)
    WHERE resolved_at IS NULL;

CREATE UNIQUE INDEX idx_notifications_deduplication
    ON opossum_notifications(workspace_id, deduplication_key)
    WHERE deduplication_key IS NOT NULL
      AND resolved_at IS NULL;

CREATE INDEX idx_notification_recipients_user
    ON opossum_notification_recipients(
        workspace_id,
        user_id,
        delivered_at DESC
    );

CREATE INDEX idx_notification_recipients_unread
    ON opossum_notification_recipients(
        workspace_id,
        user_id
    )
    WHERE read_at IS NULL
      AND dismissed_at IS NULL;

CREATE INDEX idx_notification_preferences_user
    ON opossum_notification_preferences(workspace_id, user_id);