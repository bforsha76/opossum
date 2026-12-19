CREATE TABLE public.password_recovery_tokens (
  digest text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  binding text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX password_recovery_user_idx ON public.password_recovery_tokens(user_id);
CREATE INDEX password_recovery_expiry_idx ON public.password_recovery_tokens(expires_at);
CREATE TABLE public.password_recovery_limits (
  bucket text PRIMARY KEY,
  attempts integer NOT NULL,
  until_at timestamptz NOT NULL
);
CREATE INDEX password_recovery_limit_expiry_idx ON public.password_recovery_limits(until_at);
