-- Waivers and settlements retain the assessment. Only a reversal permits
-- an explicit replacement. Existing duplicates must be reviewed, never deleted.
CREATE UNIQUE INDEX one_current_penalty_assessment
  ON penalties(cycle_month_id, penalty_type_id, cycle_member_id)
  WHERE status <> 'REVERSED';
