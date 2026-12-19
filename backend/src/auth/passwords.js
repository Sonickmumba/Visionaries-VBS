import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { HttpError } from "../utils/httpError.js";

function setting(name, fallback, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error("Invalid " + name);
  return value;
}

const capacity = setting("PASSWORD_WORKERS", Math.max(1, Math.min(4, availableParallelism() - 1)), 32);
const queueLimit = setting("PASSWORD_QUEUE_LIMIT", capacity * 8, 512);
const unavailable = () => Object.assign(
  new HttpError(503, "Password service busy. Please try again shortly."),
  { code: "PASSWORD_BUSY" }
);

// Workers are created on demand. Idle workers must not keep scripts or tests alive.
export function createPasswordPool(size, limit) {
  const workers = new Set();
  const waiting = [];
  let closed = false;

  function retire(slot) {
    if (!workers.delete(slot)) return;
    clearTimeout(slot.timer);
    slot.job?.reject(unavailable());
    slot.job = null;
    void slot.worker.terminate();
    pump();
  }

  function spawn() {
    const worker = new Worker(new URL("./passwordWorker.js", import.meta.url), {
      env: {}, execArgv: [],
    });
    const slot = { worker, job: null };
    workers.add(slot);
    worker.on("error", () => retire(slot));
    worker.on("exit", () => retire(slot));
    worker.on("message", ({ result, failed }) => {
      if (!slot.job) return;
      clearTimeout(slot.timer);
      if (failed) slot.job.reject(unavailable());
      else slot.job.resolve(result);
      slot.job = null;
      worker.unref();
      pump();
    });
    return slot;
  }

  function pump() {
    while (!closed && waiting.length) {
      let slot = Array.from(workers).find(item => !item.job);
      if (!slot && workers.size >= size) return;
      const job = waiting.shift();
      clearTimeout(job.timer);
      try {
        slot ||= spawn();
        slot.job = job;
        slot.timer = setTimeout(() => retire(slot), 15000);
        slot.worker.ref();
        slot.worker.postMessage(job.message);
        job.message = null;
      } catch {
        job.reject(unavailable());
        if (slot) retire(slot);
      }
    }
  }

  function submit(operation, password, parameter) {
    if (closed || waiting.length >= limit) return Promise.reject(unavailable());
    return new Promise((resolve, reject) => {
      const job = { resolve, reject, message: { operation, password, parameter } };
      job.timer = setTimeout(() => {
        const index = waiting.indexOf(job);
        if (index !== -1) waiting.splice(index, 1);
        reject(unavailable());
      }, 5000);
      waiting.push(job);
      pump();
    });
  }

  return {
    hash: (password, cost) => submit("hash", password, cost),
    compare: (password, hash) => submit("compare", password, hash),
    close() {
      closed = true;
      for (const job of waiting.splice(0)) {
        clearTimeout(job.timer);
        job.reject(unavailable());
      }
      for (const slot of workers) retire(slot);
    },
  };
}

export const passwords = createPasswordPool(capacity, queueLimit);
