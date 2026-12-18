import IORedis from "ioredis";
import { env } from "../config/env.js";

const connections = new Map();
let redisAvailable;

export function redisEnabled() {
  return Boolean(env.redisUrl) && redisAvailable !== false;
}

function connection(role) {
  if (!env.redisUrl) return null;
  if (connections.has(role)) return connections.get(role);
  const queue = role === "queue";
  const redis = new IORedis(env.redisUrl, {
    lazyConnect: true,
    connectTimeout: 1500,
    maxRetriesPerRequest: queue ? null : 1,
    ...(queue ? {} : { commandTimeout: 2000, enableOfflineQueue: false }),
    autoResubscribe: role !== "subscriber",
    enableAutoPipelining: role === "publisher",
    retryStrategy(attempt) {
      return Math.min(15000, 500 * 2 ** Math.min(attempt - 1, 5)) + Math.floor(Math.random() * 400);
    },
  });
  let warned = false;
  redis.on("error", error => {
    if (!warned) console.warn("Redis connection unavailable", role, error.code || error.name);
    warned = true;
  });
  redis.on("ready", () => { warned = false; });
  connections.set(role, redis);
  return redis;
}

export async function probeRedisAvailability() {
  if (!env.redisUrl) return false;
  const probe = connection("command");
  try {
    if (probe.status === "wait" || probe.status === "end") await probe.connect();
    if (probe.status !== "ready") {
      redisAvailable = false;
      return false;
    }
    await probe.ping();
    redisAvailable = true;
    return true;
  } catch {
    redisAvailable = false;
    return false;
  }
}

export function getRedisCommandConnection() {
  return redisEnabled() ? connection("command") : null;
}

export function getRedisSubscriberConnection() {
  return connection("subscriber");
}

export function getRedisPublisherConnection() {
  return connection("publisher");
}

export function getRedisQueueConnection() {
  return connection("queue");
}

export function closeRedisConnections() {
  for (const redis of connections.values()) redis.disconnect();
  connections.clear();
  redisAvailable = undefined;
}
