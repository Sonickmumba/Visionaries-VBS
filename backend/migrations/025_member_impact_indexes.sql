-- Member reviews span open periods and use a membership lookup, not a month range.
CREATE INDEX IF NOT EXISTS declarations_by_participant ON declarations(cycle_member_id, status);
CREATE INDEX IF NOT EXISTS loan_requests_by_participant ON loan_requests(cycle_member_id, status);
CREATE INDEX IF NOT EXISTS interest_allocations_by_participant ON common_interest_allocations(cycle_member_id);
