-- Existing enrolments retain their baseline. joined_at can be a data entry date.
CREATE TABLE cycle_participation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cycle_member_id uuid NOT NULL REFERENCES cycle_members(id) ON DELETE CASCADE,
  from_month integer NOT NULL CHECK (from_month > 0),
  previous_status cycle_member_status NOT NULL,
  status cycle_member_status NOT NULL CHECK (status <> previous_status),
  reason text NOT NULL,
  changed_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX participation_timeline ON cycle_participation_events(cycle_member_id,from_month,id)
  INCLUDE (previous_status);

-- The first subsequent transition records the status before it took effect.
CREATE FUNCTION participation_status(participant uuid, latest cycle_member_status, period_id uuid)
RETURNS cycle_member_status LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT e.previous_status FROM cycle_participation_events e
    WHERE e.cycle_member_id=participant AND e.from_month >
      (SELECT month_number FROM cycle_months WHERE id=period_id)
    ORDER BY e.from_month,e.id LIMIT 1),latest)
$$;

CREATE FUNCTION participates_in_month(participant uuid, latest cycle_member_status, period_id uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT participation_status(participant,latest,period_id)='ACTIVE'
$$;

CREATE FUNCTION participation_months(cycle uuid, participant uuid DEFAULT NULL, latest cycle_member_status DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH periods AS (
    SELECT m.*, max(m.month_number) FILTER (WHERE m.status NOT IN ('OPEN','DECLARATION_PERIOD')
      OR EXISTS (SELECT FROM monthly_closing_runs r WHERE r.cycle_month_id=m.id)
      OR EXISTS (SELECT FROM common_interest_runs r WHERE r.cycle_month_id=m.id AND r.status IN ('PENDING','APPROVED'))
      OR EXISTS (SELECT FROM member_monthly_snapshots s WHERE s.cycle_month_id=m.id)
    ) OVER () AS frozen
    FROM cycle_months m WHERE m.cycle_id=cycle
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'month_number',month_number,'period_start',period_start,
    'available',month_number>coalesce(frozen,0) AND month_number>=coalesce(
      (SELECT max(from_month) FROM cycle_participation_events WHERE cycle_member_id=participant),1),
    'participating',participates_in_month(participant,latest,id)
  ) ORDER BY month_number),'[]'::jsonb) FROM periods
$$;

CREATE OR REPLACE FUNCTION require_active_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_status cycle_member_status;
BEGIN
  SELECT status INTO current_status FROM cycle_members
    WHERE id=NEW.cycle_member_id AND cycle_id=NEW.cycle_id FOR SHARE;
  IF NOT FOUND OR (NEW.cycle_month_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM cycle_months WHERE id=NEW.cycle_month_id AND cycle_id=NEW.cycle_id))
    OR NOT participates_in_month(NEW.cycle_member_id,current_status,NEW.cycle_month_id) THEN
    RAISE EXCEPTION 'Active cycle participation required' USING ERRCODE = 'VB003';
  END IF;
  RETURN NEW;
END $$;

-- Mirror the dashboard's declaration/open month priority.
CREATE FUNCTION participation_month(cycle uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT id FROM cycle_months WHERE cycle_id=cycle AND status IN ('DECLARATION_PERIOD','OPEN')
  ORDER BY CASE status WHEN 'DECLARATION_PERIOD' THEN 1 ELSE 2 END,month_number LIMIT 1
$$;
