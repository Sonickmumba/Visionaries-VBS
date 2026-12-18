-- Pending work only. Delivery moves the UUID into notifications.id atomically.
CREATE TABLE notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  failed_at timestamptz
);
CREATE INDEX notification_outbox_ready ON notification_outbox(available_at,id)
  WHERE failed_at IS NULL;
