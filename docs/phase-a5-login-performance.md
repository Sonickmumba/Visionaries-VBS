# A5 login performance

Deploy the complete backend, including src/auth/passwordWorker.js, and restart the API instances together. No schema migration or password conversion is needed. Admin sign-in codes issued before the rollout lack the account version. Restart sign-in to obtain a fresh code if necessary.

Passport reads the account once by its indexed email. Session metadata is set during serialization so the rotated session can be saved in one step. The last-login update checks that the account is still active and unchanged before session creation. Admin verification performs the update and returns the current user in the same statement.

The worker pool uses the existing bcryptjs implementation. Signups and accepted invitations retain cost 10 and password resets retain cost 12. Checks use the cost embedded in each existing hash. New unaccepted invitations have an unusable random placeholder until the recipient sets a password.

## Capacity

- PASSWORD_WORKERS sets the number of password workers per API process from 1 to 32. The default is available CPU parallelism minus one, with a minimum of one and a maximum of four.
- PASSWORD_QUEUE_LIMIT sets the number of waiting operations from 1 to 512. The default is eight per worker.
- Waiting jobs expire after five seconds. Running jobs time out after 15 seconds. A full queue or unavailable worker returns HTTP 503 with Retry-After of five seconds. A4 request limits remain independent.

Size workers across all replicas sharing the same CPU budget. Check event-loop delay, login latency and HTTP 503 rates under representative load before increasing concurrency.

## Local benchmark

From backend run `node scripts/loginPerformance.js` with TEST_DATABASE_URL pointing to a local PostgreSQL instance where the test account can create a disposable database. Use BENCHMARK_LOGINS to adjust the default 24 concurrent requests to fit worker capacity. The script checks the account lookup count, session responses and audit rows. It prepares CSRF tokens before each timed batch and uses synthetic accounts with real bcrypt checks and PostgreSQL sessions.

Three local A4 batches took 1312, 1304 and 1310 ms with 48 account lookups each. The final A5 run took 390, 352 and 366 ms with 24 account lookups each. Maximum observed event-loop delay fell from 429 to 8 ms. These results cover local concurrent member login with PostgreSQL rate-limit fallback. They exclude email delivery, MFA, external network latency and production traffic.
