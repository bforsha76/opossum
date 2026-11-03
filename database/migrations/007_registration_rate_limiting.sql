-- ============================================================
-- Opossum CORE
-- Migration 007: Registration Rate Limiting
-- ============================================================

CREATE TABLE registration_rate_limits (
    identifier_hash TEXT PRIMARY KEY,

    attempt_count INTEGER NOT NULL DEFAULT 0
        CHECK (attempt_count >= 0),

    window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    blocked_until TIMESTAMPTZ,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Support efficient cleanup of old rate-limit records.
CREATE INDEX idx_registration_rate_limits_updated_at
ON registration_rate_limits (updated_at);

-- Support lookup and cleanup of temporary restrictions.
CREATE INDEX idx_registration_rate_limits_blocked_until
ON registration_rate_limits (blocked_until);