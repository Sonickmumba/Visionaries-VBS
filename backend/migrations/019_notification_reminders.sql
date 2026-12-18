INSERT INTO app_settings(key,value,description)
VALUES ('notification_preferences',
  '{"emailEnabled":false,"smsEnabled":false,"declarationReminderDays":[28,1,3],"payoutReminderDays":[4,5]}',
  'System-wide notification preferences')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE notification_reminder_runs (
  cycle_month_id uuid NOT NULL REFERENCES cycle_months(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('DECLARATION','PAYOUT')),
  local_day date NOT NULL,
  PRIMARY KEY (cycle_month_id,kind,local_day)
);
