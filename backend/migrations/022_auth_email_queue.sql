CREATE TABLE auth_email_jobs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('ADMIN_MFA','PASSWORD_RESET','EMAIL_VERIFICATION','ACCOUNT_INVITATION')),
  priority smallint GENERATED ALWAYS AS
    (CASE kind WHEN 'ADMIN_MFA' THEN 0 WHEN 'PASSWORD_RESET' THEN 1 ELSE 2 END) STORED,
  payload bytea,
  token_id uuid REFERENCES auth_email_tokens(id) ON DELETE CASCADE,
  challenge_id uuid,
  CHECK ((kind='ADMIN_MFA') = (challenge_id IS NOT NULL)),
  CHECK ((kind='ADMIN_MFA') = (token_id IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ready_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  attempts int NOT NULL DEFAULT 0,
  outcome text CHECK (outcome IN ('accepted','cancelled','failed')),
  finished_at timestamptz,
  CHECK ((payload IS NULL) = (outcome IS NOT NULL))
);
CREATE INDEX auth_email_ready ON auth_email_jobs(priority,ready_at,id) WHERE outcome IS NULL;
CREATE INDEX auth_email_age ON auth_email_jobs(created_at) WHERE outcome IS NULL;
CREATE INDEX auth_email_cleanup ON auth_email_jobs(finished_at) WHERE finished_at IS NOT NULL;
CREATE INDEX auth_email_user ON auth_email_jobs(user_id);
CREATE UNIQUE INDEX auth_email_token ON auth_email_jobs(token_id) WHERE token_id IS NOT NULL;
