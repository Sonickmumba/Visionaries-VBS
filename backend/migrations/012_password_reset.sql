ALTER TYPE auth_token_type ADD VALUE IF NOT EXISTS 'PASSWORD_RESET';
CREATE INDEX IF NOT EXISTS sessions_by_user ON user_sessions ((sess #>> '{passport,user}'));
CREATE INDEX IF NOT EXISTS sessions_by_challenge ON user_sessions ((sess #>> '{pendingAdminMfa,userId}'));
