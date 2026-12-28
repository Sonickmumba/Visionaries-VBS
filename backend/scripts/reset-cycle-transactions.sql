-- PostgreSQL / Visionaries (schema through migration 023). Run as one statement
-- in a fresh autocommit session. No psql commands or installed functions needed.
-- 1. Run unchanged to list cycles in Messages / Notices.
--    If notices are hidden, run this query separately to find the UUID:
--    SELECT id, name, status, start_date, end_date FROM public.cycles ORDER BY start_date DESC;
-- 2. Replace NULL below with the quoted UUID. Run again to preview counts.
-- 3. Stop app and workers, drain external queues, back up and verify the database.
--    For example: pg_dump -Fc -d village_banking -f before-reset.dump
-- 4. Set confirmation to 'RESET ' followed by the EXACT cycle name. Run once.
--    Clear confirmation afterwards. Never save a confirmed copy as a template.
-- All months of one cycle. Keeps users, members, enrollment, dates, rules,
-- categories, audit history, announcements and the cycle (including its status).
-- Default restores month status to OPEN. A CLOSED/ARCHIVED cycle remains so.
-- Cloud proof files and external messages are outside this database.
DO $reset$
DECLARE
  target_id constant uuid := NULL;           -- e.g. 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
  confirmation constant text := '';         -- empty = PREVIEW ONLY
  reopen_months constant boolean := true;   -- false preserves month locks/statuses
  target public.cycles%ROWTYPE;
  financial_tables constant text[] := ARRAY[
    'shareout_line_items','member_shareouts','cycle_shareouts','group_surplus_months',
    'overrides','member_monthly_snapshots','cycle_month_summaries','monthly_closing_runs',
    'common_interest_allocations','common_interest_runs','expenses','contribution_payments',
    'loan_repayments','penalties','loan_disbursements','loan_requests',
    'declaration_attachments','declarations','ledger_entries','ledger_transactions'
  ];
  auxiliary constant text[] := ARRAY['closing_jobs','financial_reviews',
    'notification_outbox','notifications','idempotency_keys'];
  tbl text;
  n bigint;
  expected bigint;
  counts jsonb := '{}';
  edge record;
  crossed boolean;
  apply_reset boolean := coalesce(confirmation,'') <> '';
BEGIN
  PERFORM set_config('search_path','pg_catalog,public,pg_temp',true);
  PERFORM set_config('lock_timeout','5s',true);
  IF target_id IS NULL THEN
    FOR target IN SELECT * FROM public.cycles ORDER BY start_date DESC LOOP
      RAISE NOTICE '% | % | % | % to %',target.id,target.name,target.status,target.start_date,target.end_date;
    END LOOP;
    RAISE NOTICE 'No changes. Set target_id to preview one cycle.';
    RETURN;
  END IF;
  SELECT * INTO STRICT target FROM public.cycles WHERE id=target_id;
  IF apply_reset THEN
    IF confirmation IS DISTINCT FROM 'RESET ' || target.name THEN
      RAISE EXCEPTION 'Confirmation mismatch for cycle %',target_id;
    END IF;
    -- Short maintenance window. Allow reads while blocking concurrent writers.
    LOCK TABLE public.cycles, public.cycle_months, public.cycle_members,
      public.notification_reminder_runs IN SHARE ROW EXCLUSIVE MODE;
    FOREACH tbl IN ARRAY financial_tables || auxiliary LOOP
      EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE',tbl);
    END LOOP;
    PERFORM 1 FROM public.cycles WHERE id=target_id AND name=target.name;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cycle changed. Preview again.'; END IF;
  END IF;
  RAISE NOTICE '% | % | % | %', CASE WHEN apply_reset THEN 'RESET' ELSE 'PREVIEW' END,
    target.id,target.name,target.status;

  -- Capture only this cycle's identifiers. Never match a shared user/member ID.
  CREATE TEMP TABLE reset_scope (kind text, rid uuid, PRIMARY KEY(kind,rid)) ON COMMIT DROP;
  INSERT INTO pg_temp.reset_scope VALUES ('cycles',target_id);
  FOREACH tbl IN ARRAY financial_tables || ARRAY['cycle_members','cycle_months'] LOOP
    EXECUTE format('INSERT INTO pg_temp.reset_scope SELECT %L,id FROM public.%I WHERE cycle_id=$1',tbl,tbl)
      USING target_id;
  END LOOP;
  CREATE INDEX ON pg_temp.reset_scope(rid);
  CREATE INDEX ON pg_temp.reset_scope((rid::text));
  ANALYZE pg_temp.reset_scope;
  INSERT INTO pg_temp.reset_scope
    SELECT 'closing_jobs',j.id FROM public.closing_jobs j
    JOIN public.cycle_months m ON m.id=j.cycle_month_id WHERE m.cycle_id=target_id;

  -- Guard against inconsistent child rows that could cascade into another cycle.
  FOR edge IN
    SELECT child.relname child_name,parent.relname parent_name,a.attname fk
    FROM pg_constraint k JOIN pg_class child ON child.oid=k.conrelid
    JOIN pg_class parent ON parent.oid=k.confrelid
    JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1]
    WHERE k.contype='f' AND k.confdeltype='c' AND parent.relnamespace='public'::regnamespace
      AND parent.relname=ANY(financial_tables) AND child.relname=ANY(financial_tables)
  LOOP
    EXECUTE format('SELECT EXISTS(SELECT FROM public.%I c JOIN public.%I p ON p.id=c.%I
      WHERE p.cycle_id=$1 AND c.cycle_id IS DISTINCT FROM $1)',edge.child_name,edge.parent_name,edge.fk)
      INTO crossed USING target_id;
    IF crossed THEN RAISE EXCEPTION 'Cross-cycle reference in %. Aborting.',edge.child_name; END IF;
  END LOOP;

  -- Reviews can reference a transaction in the URL rather than in the payload.
  INSERT INTO pg_temp.reset_scope
    SELECT 'financial_reviews',r.id FROM public.financial_reviews r
    WHERE EXISTS (SELECT FROM pg_temp.reset_scope s WHERE s.rid::text IN
      (r.payload->>'cycleId',r.payload->>'cycleMonthId',r.payload->>'cycleMemberId',
       r.payload->>'targetId',split_part(r.path,'/',3)));
  INSERT INTO pg_temp.reset_scope
    SELECT 'notifications',a.id FROM public.notifications a
    WHERE a.type <> 'GROUP_ANNOUNCEMENT'
      AND (a.source_table=ANY(financial_tables || auxiliary) OR a.type LIKE '%REMINDER')
      AND (a.cycle_id=target_id OR (a.cycle_id IS NULL AND EXISTS (
        SELECT FROM pg_temp.reset_scope s WHERE s.rid IN (a.cycle_month_id,a.cycle_member_id,a.source_id))));
  INSERT INTO pg_temp.reset_scope
    SELECT 'notification_outbox',o.id FROM public.notification_outbox o
    WHERE o.payload->>'type' <> 'GROUP_ANNOUNCEMENT'
      AND (o.payload->>'sourceTable'=ANY(financial_tables || auxiliary) OR o.payload->>'type' LIKE '%REMINDER')
      AND coalesce(o.payload->>'cycleId',target_id::text)=target_id::text
      AND EXISTS (SELECT FROM pg_temp.reset_scope s WHERE s.rid::text IN
        (o.payload->>'cycleId',o.payload->>'cycleMonthId',o.payload->>'cycleMemberId',o.payload->>'sourceId'));

  -- Only remove identifiable financial replay keys. Never clear by route alone,
  -- user ID, text search or date. Use fresh client keys for any new transaction.
  INSERT INTO pg_temp.reset_scope
    SELECT 'idempotency_keys',k.id FROM public.idempotency_keys k
    CROSS JOIN LATERAL (SELECT coalesce(k.response_body->'value',k.response_body) AS body) b
    WHERE lower(k.route) ~ '^[a-z]+ /(api/)?(loans|savings|declarations|expenses|penalties|ledger|monthly-closing|common-interest|shareout|overrides|reviews)(/|$)'
      AND EXISTS (SELECT FROM pg_temp.reset_scope s WHERE s.rid::text IN
        (b.body->>'id',b.body->>'cycle_id',b.body->>'cycleId',b.body->>'cycle_month_id',
         b.body->>'cycleMonthId',b.body->>'reviewId',b.body->>'ledgerTransactionId',
         substring(lower(k.route) from '/([0-9a-f-]{36})(?:/|$)')));

  FOREACH tbl IN ARRAY auxiliary || financial_tables LOOP
    SELECT count(*) INTO n FROM pg_temp.reset_scope WHERE kind=tbl;
    counts := counts || jsonb_build_object(tbl,n);
    RAISE NOTICE '%: %',tbl,n;
  END LOOP;
  SELECT count(*) INTO n FROM public.notification_reminder_runs r JOIN public.cycle_months m
    ON m.id=r.cycle_month_id WHERE m.cycle_id=target_id;
  counts := counts || jsonb_build_object('notification_reminder_runs',n);
  RAISE NOTICE 'Reminder runs: %. Related notification receipts and deliveries cascade.',n;
  SELECT count(*) INTO n FROM public.cycle_months WHERE cycle_id=target_id AND reopen_months
    AND (status<>'OPEN' OR locked_at IS NOT NULL OR locked_by IS NOT NULL);
  RAISE NOTICE 'Months to reopen: %',n;
  IF NOT apply_reset THEN
    RAISE NOTICE 'Preview only. No application records changed.';
    RETURN;
  END IF;

  -- The penalty-to-loan cycle uses the schema's deferred source_penalty_id FK.
  DELETE FROM public.notification_reminder_runs r USING public.cycle_months m
    WHERE r.cycle_month_id=m.id AND m.cycle_id=target_id;
  FOREACH tbl IN ARRAY auxiliary || financial_tables LOOP
    expected := (counts->>tbl)::bigint;
    IF expected=0 THEN CONTINUE; END IF;
    EXECUTE format('DELETE FROM public.%I t USING pg_temp.reset_scope s WHERE s.kind=$1 AND t.id=s.rid',tbl)
      USING tbl;
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>expected THEN RAISE EXCEPTION 'Unexpected deletion count for %',tbl; END IF;
  END LOOP;
  FOREACH tbl IN ARRAY financial_tables LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM public.%I WHERE cycle_id=$1)',tbl)
      INTO crossed USING target_id;
    IF crossed THEN RAISE EXCEPTION 'Residual transactions in %',tbl; END IF;
  END LOOP;
  IF reopen_months THEN
    UPDATE public.cycle_months SET status='OPEN',locked_at=NULL,locked_by=NULL,updated_at=now()
      WHERE cycle_id=target_id AND (status<>'OPEN' OR locked_at IS NOT NULL OR locked_by IS NOT NULL);
  END IF;
  INSERT INTO public.audit_logs(action,entity_table,entity_id,before_data,after_data,reason)
    VALUES ('DELETE','ledger_transactions',NULL,counts,
      jsonb_build_object('cycleId',target_id,'cycleName',target.name,'reopenMonths',reopen_months,
                         'databaseUser',session_user),
      'Cycle transaction reset. Members, cycle and configuration retained.');
  RAISE NOTICE 'Reset complete for % (%). Cycle status unchanged.',target.name,target_id;
END
$reset$;
