import { startAuthMetrics } from "./middleware/authMetrics.js";
import { startLimitCleanup } from "./middleware/rateLimit.js";
import { startAuthEmailWorker } from "./services/authEmailQueue.js";
import { query } from "./db/pool.js";
import { drainClosings } from "./services/closingJobs.js";
import { app } from "./app.js";
import { env } from "./config/env.js";
import { startNotificationRuntime } from "./services/notificationRuntimeService.js";

app.listen(env.port, () => {
  startAuthMetrics();
  startLimitCleanup();
  startAuthEmailWorker(query);
  drainClosings();
  setInterval(drainClosings, 15000).unref();
  startNotificationRuntime().catch((error) => {
    console.warn(`Notification runtime startup failed: ${error.message}`);
  });
  console.log(`Visionaries Village Banking API running on http://localhost:${env.port}`);
});
