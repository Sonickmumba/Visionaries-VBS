import { Queue, Worker } from "bullmq";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import { createHash } from "node:crypto";
import { getRedisQueueConnection, redisEnabled } from "./redisService.js";

const QUEUE_NAME = "visionaries-notifications";
let queue = null;
let worker = null;

export function notificationQueueEnabled() {
  return env.notificationsQueueEnabled && redisEnabled();
}

function getQueue() {
  if (!notificationQueueEnabled()) return null;
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: getRedisQueueConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });
    queue.on("error", error => console.warn("Notification queue unavailable", error.code || error.name));
  }
  return queue;
}

export async function addNotificationJob(input) {
  const activeQueue = getQueue();
  if (!activeQueue) return false;
  await activeQueue.add("publish-activity", input);
  return true;
}

export function startNotificationWorker() {
  if (!notificationQueueEnabled() || worker) return null;
  worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      // Drain jobs queued before the outbox rollout. Reusing the delivery ID
      // makes a worker restart after the INSERT safe, even after outbox cleanup.
      const hash = createHash("sha256").update(JSON.stringify([QUEUE_NAME, job.id, job.timestamp])).digest();
      hash[6] = (hash[6] & 15) | 0x50;
      hash[8] = (hash[8] & 63) | 0x80;
      await query(`INSERT INTO notification_outbox(id,payload)
        SELECT $1,$2 WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE id=$1)
        ON CONFLICT (id) DO NOTHING`, [hash.subarray(0,16).toString("hex"), job.data]);
    },
    {
      connection: getRedisQueueConnection(),
      concurrency: 5,
    }
  );
  worker.on("error", error => {
    console.warn("Redis notification worker error", error.code || error.name);
  });
  worker.on("failed", (job, error) => {
    console.warn(`Notification job ${job?.id || "unknown"} failed: ${error.message}`);
  });
  return worker;
}

export async function closeNotificationQueue() {
  await Promise.allSettled([worker?.close(true), queue?.close()].filter(Boolean));
  worker = null;
  queue = null;
}
