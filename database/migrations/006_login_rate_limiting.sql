-- ============================================================
-- Opossum CORE
-- Migration 006: Login Rate Limiting
-- ============================================================

CREATE TABLE login_rate_limits (
    identifier_hash TEXT PRIMARY KEY,

    failed_attempts INTEGER NOT NULL DEFAULT 0
        CHECK (failed_attempts >= 0),

    window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    blocked_until TIMESTAMPTZ,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Support efficient cleanup of expired rate-limit records.
CREATE INDEX idx_login_rate_limits_updated_at
ON login_rate_limits (updated_at);

-- Support lookup and cleanup of temporary restrictions.
CREATE INDEX idx_login_rate_limits_blocked_until
ON login_rate_limits (blocked_until);