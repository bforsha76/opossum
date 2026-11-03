-- Add email verification status to existing users.
ALTER TABLE users
ADD COLUMN email_verified_at TIMESTAMPTZ;

-- Preserve existing active accounts.
-- Existing users are grandfathered as verified so they are not locked out.
UPDATE users
SET email_verified_at = NOW()
WHERE status = 'active';

-- Store hashed email verification tokens.
CREATE TABLE email_verification_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,

    token_hash CHAR(64) NOT NULL UNIQUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    expires_at TIMESTAMPTZ NOT NULL,

    used_at TIMESTAMPTZ,

    CHECK (expires_at > created_at)
);

-- Efficient token lookup.
CREATE INDEX idx_email_verification_token_hash
ON email_verification_tokens(token_hash);

-- Efficient user token lookup.
CREATE INDEX idx_email_verification_user
ON email_verification_tokens(user_id);

-- Efficient expiration cleanup.
CREATE INDEX idx_email_verification_expiration
ON email_verification_tokens(expires_at);

-- Prevent multiple unused verification tokens per user.
CREATE UNIQUE INDEX idx_email_verification_one_active
ON email_verification_tokens(user_id)
WHERE used_at IS NULL;