export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000/api";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
let csrfToken = null;

let csrfRequest;
let generation = 0;
let expiryTimer;
let signedIn = false;
const authChanges = new Set(["/auth/login", "/auth/accept-invite", "/auth/mfa/verify"]);
const publicAuth = path => path.startsWith("/auth/") && !["/auth/logout", "/auth/me"].includes(path);

export function clearSession(reason) {
  generation++;
  signedIn = false;
  csrfToken = csrfRequest = null;
  clearTimeout(expiryTimer);
  if (reason && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("session-ended", { detail: reason }));
}

function fetchCsrfToken() {
  if (csrfToken) return csrfToken;
  if (!csrfRequest) {
    const start = generation;
    csrfRequest = fetch(`${API_URL}/auth/csrf`, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(10000) })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !data.csrfToken) throw new Error(data.error || "Unable to prepare secure request");
        if (start !== generation) throw new Error("Session changed. Please try again.");
        csrfToken = data.csrfToken;
        return csrfToken;
      }).finally(() => { if (start === generation) csrfRequest = null; });
  }
  return csrfRequest;
}

// Keep the same key for concurrent submits and ambiguous network failures.
// A confirmed response completes the intent, allowing another identical payment.
const pending = new Map();
const closingJobs = new Map();

// A resumed status GET can finish the original pending intent after a reload.
// Keep the retry key until this exact job reaches a terminal state.
function settleClosingJob(jobId) {
  const slot = "vb:job:" + jobId;
  let ref = closingJobs.get(jobId);
  closingJobs.delete(jobId);
  try {
    ref ??= JSON.parse(globalThis.sessionStorage?.getItem(slot) || "null");
    globalThis.sessionStorage?.removeItem(slot);
    if (ref?.intent?.startsWith("vb:pending:") && globalThis.sessionStorage?.getItem(ref.intent) === ref.key) {
      globalThis.sessionStorage.removeItem(ref.intent);
    }
  } catch { /* In-memory retry tracking still works in private mode. */ }
  if (ref && pending.get(ref.intent)?.key === ref.key) pending.delete(ref.intent);
}
const financial = /^\/(notifications\/announcements|expenses|loans|declarations|contributions|savings|penalties|monthly-closing|ledger|overrides|shareout|common-interest)(\/|$)/;

export async function api(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  if (!UNSAFE_METHODS.has(method) || !financial.test(path) || options.headers?.["Idempotency-Key"]) {
    return send(path, options);
  }
  const payload = JSON.stringify([method, path, options.body]);
  // Persist only an opaque fingerprint and random key across same-tab reloads.
  const digest = await crypto.subtle?.digest("SHA-256", new TextEncoder().encode(payload));
  const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
  const intent = digest ? "vb:pending:" + hex(new Uint8Array(digest)) : payload;
  let saved;
  try { if (digest) saved = globalThis.sessionStorage?.getItem(intent); } catch { /* private mode */ }
  const entry = pending.get(intent) || { key: saved || hex(crypto.getRandomValues(new Uint8Array(16))) };
  function complete() {
    if (pending.get(intent) === entry) pending.delete(intent);
    try { if (digest && globalThis.sessionStorage?.getItem(intent) === entry.key) globalThis.sessionStorage.removeItem(intent); } catch { /* private mode */ }
  }
  if (entry.promise) return entry.promise;
  pending.set(intent, entry);
  try { if (digest) globalThis.sessionStorage?.setItem(intent, entry.key); } catch { /* keep in memory */ }
  entry.promise = send(path, {
    ...options, headers: { ...options.headers, "Idempotency-Key": entry.key },
    onClosingJob(jobId) {
      const ref = { intent, key:entry.key };
      closingJobs.set(jobId, ref);
      try {
        if (digest) globalThis.sessionStorage?.setItem("vb:job:" + jobId, JSON.stringify(ref));
      } catch { /* Storage is optional. */ }
      options.onClosingJob?.(jobId);
    },
  }).then(data => {
    complete();
    return data;
  }, error => {
    entry.promise = null;
    if ([202, 400, 404, 409, 422].includes(error.status)) complete();
    throw error;
  });
  return entry.promise;
}

async function send(path, options, retried = false) {
  const start = generation;
  const startedAt = Date.now();
  const method = (options.method || "GET").toUpperCase();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (method === "POST" && path === "/monthly-closing/run") headers.Prefer = "respond-async";
  if (UNSAFE_METHODS.has(method)) {
    headers["X-CSRF-Token"] = await fetchCsrfToken();
    if (start !== generation) throw new Error("Session changed. Please try again.");
  }

  const { onClosingJob, ...requestOptions } = options;
  const response = await fetch(`${API_URL}${path}`, {
    ...requestOptions,
    method,
    headers,
    credentials: "include",
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(error => {
    if (response.ok && (headers["Idempotency-Key"] || path.startsWith("/auth/"))) throw error;
    return {};
  });
  if (start !== generation && (path === "/auth/me" || authChanges.has(path))) {
    throw new Error("Session changed. Please try again.");
  }
  if (response.ok && method === "GET" && path.startsWith("/monthly-closing/jobs/") &&
      ["COMPLETED","FAILED"].includes(data.status)) {
    settleClosingJob(path.split("/").at(-1));
  }
  if (response.status === 202 && data.jobId) {
    onClosingJob?.(data.jobId);
    for (let i = 0; i < 180; i++) {
      await new Promise(resolve => setTimeout(resolve, Math.min(3000, 300 * (i + 1))));
      const job = await send("/monthly-closing/jobs/" + data.jobId, {});
      if (job.status === "COMPLETED") return { data: job.result };
      if (job.status === "FAILED") throw Object.assign(new Error(job.error), { status: 409, jobFailed:true });
    }
    throw new Error("Closing is still pending. Retry with the same settings to check its status.");
  }
  if (response.status === 202 && data.reviewId) {
    throw Object.assign(new Error(data.message), { status: 202, reviewId: data.reviewId });
  }
  if (start === generation) {
    const rejected = response.status === 403 && data.details?.code === "CSRF_REJECTED";
    if (rejected && headers["X-CSRF-Token"] === csrfToken) csrfToken = null;
    // Only retry an auth request explicitly rejected before the handler ran.
    if (rejected && !retried && (publicAuth(path) || path === "/auth/logout")) {
      return send(path, options, true);
    }
    if (path === "/auth/logout" && (response.ok || response.status === 401)) {
      clearSession();
      return data;
    }
    if (signedIn && !publicAuth(path) && (response.status === 401 || rejected)) {
      clearSession("Your session has ended or changed. Please sign in again.");
    }
    if (response.ok && data.csrfToken && (authChanges.has(path) || path === "/auth/me")) {
      if (authChanges.has(path)) clearSession();
      signedIn = true;
      csrfToken = data.csrfToken;
      if (Number.isFinite(data.sessionRemainingMs)) {
        clearTimeout(expiryTimer);
        expiryTimer = setTimeout(() => clearSession("Your session expired. Please sign in again."),
          Math.max(0, data.sessionRemainingMs - (Date.now() - startedAt)));
      }
    }
  }
  if (!response.ok) {
    throw Object.assign(new Error(data.error || "Request failed"), {
      status: response.status, retryAfter: data.details?.retryAfter, code: data.details?.code,
    });
  }
  return data;
}
