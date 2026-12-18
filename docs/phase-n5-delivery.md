# N5 notification delivery

Apply backend migration 020 before restarting the API and deploying the frontend.
Keep credentials in the backend environment. Enable the intended channels in admin
settings. Members opt in under Notifications → Delivery preferences. No one is
automatically enrolled. In-app activity keeps its existing audience and details.
External alerts prompt members to open the app without exposing transaction details.

- Email requires RESEND_API_KEY, EMAIL_FROM, FRONTEND_ORIGIN and a verified account email.
- SMS requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM and
  TWILIO_VERIFY_SERVICE_SID. Members verify their registered international phone
  number with a code. Verification and messages can incur charges.
- Web Push requires HTTPS or localhost. Serve /notification-worker.js from the app
  origin. Generate a stable key pair once with
  `./node_modules/.bin/web-push generate-vapid-keys` in backend. Configure
  VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (mailto or HTTPS).
  Each account can enroll one browser. Turning off delivery removes the server
  mapping and leaves browser permissions under the device owner's control.

## Operations

The outbox records the latest notice per audience or recipient in each five-minute
window. Workers expand subscriptions in pages of 500. A unique job per subscription
and window limits bursts. Workers recheck authorization and preferences before
sending. A request already sent to a provider cannot be recalled.

Keep NOTIFICATION_DELIVERY_WORKER enabled on at least one API instance. Set it
to false on additional replicas to constrain spend. Workers claim up to eight jobs
at once using PostgreSQL row locks. Budget for aggregate throughput across
replicas and check provider quotas before increasing worker count.

Monitor with `node scripts/monitor.js` in backend. Inspect notification_deliveries
for failures and uncertain SMS outcomes. Check provider records before considering
any manual resend. Jobs age out of delivery after 24 hours and cleanup removes
delivery history after seven days. Provider acceptance does not guarantee receipt.

Run `node scripts/channelRegression.js` with a dedicated test PostgreSQL
configuration and database creation privileges. The regression uses simulated
delivery. Before broad rollout verify receipt and opt-out on controlled devices
with authorized test accounts for each configured provider.
