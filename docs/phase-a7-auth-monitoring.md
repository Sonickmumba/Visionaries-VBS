# Authentication monitoring

Restart each API process after deployment. No migration is required. Each process writes one auth_http_minute JSON log per active minute. Use the log collector's host, process and timestamp metadata to aggregate across replicas. Idle intervals emit nothing. A restart discards the unfinished interval.

Each route reports completed HTTP responses below 400 (including MFA challenges), clientError for other 4xx, limited for 429, unavailable for 503, serverError for other 5xx and aborted for premature disconnects. Use the audit log for confirmed sign-ins. These counters cover known routes from before ingress limiting through response finish.

Sum totalMs across instances and divide by the sum of all six outcomes for mean duration in milliseconds. Take the largest maxMs for the slowest request. Active counts are interval-end snapshots. Peak is per process and peaks may occur at different times.

Investigate sustained increases in unavailable alongside peak concurrency, password worker capacity and database availability. Check limited separately before adjusting rate limits. Compare with a representative baseline using the isolated login benchmark in the A5 guide. The benchmark also checks completed requests and remaining active counts.
