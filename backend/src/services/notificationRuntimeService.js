import { startDelivery } from "./channelDelivery.js";
import { startReminders } from "./reminderService.js";
import { startOutbox, stopOutbox } from "./notificationOutbox.js";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import {
  archiveExpiredNotifications, fanoutReady, resetNotificationFanout, startNotificationFanoutSubscriber,
} from "./notificationService.js";
import { closeNotificationQueue, startNotificationWorker } from "./notificationQueueService.js";
import { closeRedisConnections, probeRedisAvailability } from "./redisService.js";

let runtime;

async function checkRedis(state) {
  let healthy = false;
  try {
    if (await probeRedisAvailability() && runtime === state) {
      startNotificationWorker();
      await startNotificationFanoutSubscriber();
      healthy = !env.notificationsRedisFanoutEnabled || fanoutReady();
    }
  } catch (error) {
    if (state.healthy !== false) console.warn("Notification runtime", error.code || error.name);
  }
  if (runtime !== state) return;
  if (state.healthy !== healthy) {
    if (healthy) console.info("Redis notification services ready");
    else console.warn("Redis unavailable, continuing local delivery and retrying");
    state.healthy = healthy;
  }
  state.delay = healthy ? 1000 : Math.min(15000, (state.delay || 500) * 2);
  state.retry = setTimeout(() => {
    state.check = checkRedis(state);
  }, (healthy ? 5000 : state.delay) + Math.floor(Math.random() * 400)).unref();
}

export async function startNotificationRuntime() {
  if (runtime) return runtime.check;
  const state = runtime = {};
  startOutbox();
  state.stopReminders = startReminders();
  state.stopDelivery = startDelivery();
  const maintain = async () => {
    try {
      await archiveExpiredNotifications(query);
    } catch (error) {
      console.warn("Notification maintenance failed", error.code || error.name);
    } finally {
      if (runtime === state && env.notificationMaintenanceIntervalMs > 0) {
        state.maintenance = setTimeout(maintain, env.notificationMaintenanceIntervalMs).unref();
      }
    }
  };
  void maintain();
  if (env.redisUrl) state.check = checkRedis(state);
  return state.check;
}

export async function stopNotificationRuntime() {
  const state = runtime;
  if (!state) return;
  runtime = undefined;
  clearTimeout(state.retry);
  state.stopReminders();
  state.stopDelivery();
  clearTimeout(state.maintenance);
  await Promise.allSettled([state.check, stopOutbox()]);
  resetNotificationFanout();
  await closeNotificationQueue();
  closeRedisConnections();
}
