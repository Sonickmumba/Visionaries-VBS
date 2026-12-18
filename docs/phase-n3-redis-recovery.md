# N3 notification recovery

Deploy the API and frontend together. No database migration is required beyond N2. PostgreSQL remains the source of truth for inbox items, read status and pending work. Group activity retains its existing audience.

## Deployment

Use the same PostgreSQL database and a dedicated Redis deployment for all instances of one environment. Redis Pub/Sub channels are shared across Redis database numbers. Keep unrelated installations and test environments separate. Configure REDIS_URL and set NOTIFICATIONS_REDIS_FANOUT_ENABLED=true for cross-instance updates. NOTIFICATIONS_QUEUE_ENABLED=true also enables the legacy BullMQ worker. Run Redis separately from the app. Restart the API instances when deploying the code or changing environment variables.

Each process polls the PostgreSQL outbox independently. Concurrent claims skip locked rows. Retention work runs without overlap in each process and archives at most 500 notices per database statement. Budget PostgreSQL pool capacity across instances. For SSE, disable proxy buffering and allow idle intervals longer than the 25-second heartbeat.

## Failure behaviour

A startup outage leaves the inbox and local delivery operational. Connections retry with backoff and jitter. Once Redis returns, instances subscribe again and request an inbox refresh. The browser fetches authorised data on each signal and combines bursts. During a detected outage, visible tabs also refresh every 45–60 seconds. Slow streams disconnect and EventSource reconnects. Pub/Sub does not replay missed events. A refresh reads durable records from PostgreSQL. When Redis is down, the existing rate limiter falls back to per-process counters.

Check the API logs for Redis availability and recovery. Run the existing backend monitor to check overdue or failed outbox rows. A healthy PostgreSQL readiness response alone does not establish Redis availability.

## Repeatable test

From backend, set TEST_DATABASE_URL to a local PostgreSQL connection with database creation privileges. With redis-server on PATH, run `node scripts/notificationRecovery.js`. This starts two independent notification runtimes with synthetic users and in-memory stream recorders. It creates a temporary database and a loopback-only, password-protected Redis process on a temporary port. Connection errors during the two deliberate outages are expected. The test checks reconnection, targeted notices, shared messages, BullMQ processing, and a burst of 2,000 distinct notifications. It does not measure end-user browser or proxy throughput.
