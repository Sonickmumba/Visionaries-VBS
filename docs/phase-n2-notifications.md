# N2 notification delivery

Apply migration 018 before deploying the API. Restart each API instance with the new code. No historical backfill runs. Existing financial broadcasts remain visible to members. A read receipt still belongs to one user.

## Delivery guarantees

The existing idempotent write and its notification outbox entry commit in one PostgreSQL transaction. An outbox insert failure rolls back that write. Reusing the request's idempotency key returns the existing result. A distinct installment or revision can produce another notification for the same source.

Each API process polls once a second when idle and continues immediately when a batch fills. Workers lock up to 32 ready rows with SKIP LOCKED. The notification, recipient rows and removal of pending work commit together. The notification primary key is the outbox UUID. Replaying a committed UUID produces no second inbox item.

The persisted inbox is authoritative. Live events are sent after commit and can be missed during a disconnect. Refreshing the feed retrieves the saved items. Redis distributes live updates between instances when enabled. BullMQ workers drain previously queued jobs. New financial writes use PostgreSQL even if the optional Redis queue is disabled.

## Operations

Run `node scripts/monitor.js` from the backend directory. The monitor flags terminal failures and pending work overdue by five minutes. An individual failure retries with exponential delays capped at five minutes. After ten failed attempts the row stays available for investigation and automatic delivery stops.

Inspect failed rows without printing member details.

```sql
SELECT id, payload->>'type' AS activity, attempts, last_error, failed_at
FROM notification_outbox WHERE failed_at IS NOT NULL
ORDER BY failed_at;
```

After addressing the cause, bind the affected UUID to $1 and requeue that row. Keep the original UUID. Never resubmit a financial transaction to repair a notification.

```sql
UPDATE notification_outbox
SET attempts=0, last_error=NULL, failed_at=NULL, available_at=now()
WHERE id=$1 AND failed_at IS NOT NULL
RETURNING id;
```

Retain the outbox table and any pending records during an application rollback. Older API versions cannot drain them.

## Regression checks

Run `npm test` in the backend. For native database tests set TEST_DATABASE_URL to a local PostgreSQL connection with temporary database creation privileges and run `node scripts/phase1Regression.js`. The script creates and removes an isolated database. It simulates failed writes, retries, concurrent workers, interrupted delivery, private recipient failures and recovery.
