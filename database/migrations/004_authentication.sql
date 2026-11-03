-- ============================================================
-- OPOSSUM DATABASE MIGRATION 004
-- User Authentication and Session Management
-- ============================================================

-- 1. USER CREDENTIALS
-- Authentication credentials are separate from user identity.
-- One credential record per platform user.

CREATE TABLE user_credentials (
    user_id UUID PRIMARY KEY
        REFERENCES users(id) ON DELETE CASCADE,

    password_hash TEXT NOT NULL,

    password_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- 2. USER SESSIONS
-- Stores hashed session tokens, never raw tokens.
-- Sessions can be expired or individually revoked.

CREATE TABLE user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,

    token_hash CHAR(64) NOT NULL UNIQUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,

    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,

    CHECK (expires_at > created_at)
);


-- 3. INDEXES

CREATE INDEX idx_user_sessions_user
    ON user_sessions(user_id);

CREATE INDEX idx_user_sessions_expiration
    ON user_sessions(expires_at);

CREATE INDEX idx_user_sessions_active
    ON user_sessions(user_id, expires_at)
    WHERE revoked_at IS NULL;


-- ============================================================
-- END OF MIGRATION 004
-- ============================================================