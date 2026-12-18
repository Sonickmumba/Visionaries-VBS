CREATE TABLE notification_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email','sms','push')),
  destination text NOT NULL,
  keys jsonb,
  opted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(user_id,channel)
);
CREATE UNIQUE INDEX notification_push_owner ON notification_channels(destination) WHERE channel='push';

CREATE TABLE notification_sms_checks (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0,
  day date NOT NULL DEFAULT CURRENT_DATE,
  sends int NOT NULL DEFAULT 1
);

-- One work item per audience (or direct user) per five-minute interval.
CREATE TABLE notification_batches (
  bucket timestamptz NOT NULL,
  scope text NOT NULL,
  recipient uuid,
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  cursor_id uuid,
  PRIMARY KEY(bucket,scope)
);
CREATE TABLE notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
  bucket timestamptz NOT NULL,
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  attempts int NOT NULL DEFAULT 0,
  ready_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  outcome text CHECK(outcome IN ('accepted','failed','skipped','uncertain')),
  UNIQUE(subscription_id,bucket)
);
CREATE INDEX delivery_due ON notification_deliveries(ready_at,id) WHERE outcome IS NULL;
CREATE INDEX delivery_cleanup ON notification_deliveries(bucket);
