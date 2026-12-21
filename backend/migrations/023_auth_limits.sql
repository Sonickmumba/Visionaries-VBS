CREATE TABLE auth_rate_windows (
  bucket text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_rate_expiry ON auth_rate_windows(expires_at);

-- Rules arrive in the same order on every replica. Stop on the first rejection
-- so repeated cooldown checks do not consume the daily allowance.
CREATE FUNCTION check_auth_limits(rules jsonb)
RETURNS TABLE(blocked integer, wait_ms bigint, first_block boolean)
LANGUAGE plpgsql AS $$
DECLARE
  rule jsonb;
  cap integer;
  n integer := 0;
  current_window auth_rate_windows%ROWTYPE;
  stamp timestamptz := statement_timestamp();
BEGIN
  FOR rule IN SELECT value FROM jsonb_array_elements(rules) LOOP
    n := n + 1;
    cap := (rule->>'max')::integer;
    INSERT INTO auth_rate_windows AS w(bucket,hits,expires_at)
      VALUES (rule->>'key',1,stamp + (rule->>'ms')::bigint * interval '1 millisecond')
    ON CONFLICT (bucket) DO UPDATE
      SET hits = CASE WHEN w.expires_at <= stamp THEN 1 ELSE w.hits+1 END,
          expires_at = CASE WHEN w.expires_at <= stamp THEN excluded.expires_at ELSE w.expires_at END
      WHERE w.expires_at <= stamp OR w.hits <= cap
    RETURNING * INTO current_window;
    IF NOT FOUND THEN
      SELECT * INTO current_window FROM auth_rate_windows WHERE bucket=rule->>'key';
      first_block := false;
    ELSE
      first_block := true;
    END IF;
    IF current_window.hits > cap THEN
      blocked := n;
      wait_ms := ceil(extract(epoch FROM current_window.expires_at-stamp)*1000);
      RETURN NEXT;
      RETURN;
    END IF;
  END LOOP;
END $$;
