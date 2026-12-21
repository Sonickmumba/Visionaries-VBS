# Email configuration

Brevo is the default for account emails and notification summaries. Configure backend/.env locally or use the deployment secret store. Replace both placeholders before starting workers.

```dotenv
EMAIL_PROVIDER=brevo
BREVO_API_KEY=<Brevo API key>
EMAIL_FROM=Visionaries Village Banking <verified-sender@example.org>
```

Use a sender verified in Brevo. Set FRONTEND_ORIGIN to the address accessible to recipients. For Resend set EMAIL_PROVIDER=resend, RESEND_API_KEY and EMAIL_FROM for that account. Restart all backend instances together. Existing Resend installations must set EMAIL_PROVIDER explicitly before upgrading. Production requires the selected key and sender. Missing development credentials pause the authentication worker.

Drain outstanding jobs before switching providers. Jobs use the worker's current configuration and provider deduplication does not span providers. There is no automatic failover. No schema migration is required.

Each pool allows four connections per process. Budget AUTH_EMAIL_PER_SECOND across active workers and reserve quota for summaries. Disable AUTH_EMAIL_WORKER on additional API replicas when needed. Monitor auth_email_delivery_error for provider, status and retry decisions.

Run scripts/authEmailRegression.js from backend with TEST_DATABASE_URL pointing to a local PostgreSQL instance and EMAIL_PROVIDER set to each supported value in turn. The script creates and removes a disposable database and mocks the HTTP requests.
