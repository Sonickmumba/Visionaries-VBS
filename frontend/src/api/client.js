export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000/api";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
let csrfToken = null;

async function fetchCsrfToken() {
  if (csrfToken) return csrfToken;
  const response = await fetch(`${API_URL}/auth/csrf`, { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.csrfToken) throw new Error(data.error || "Unable to prepare secure request");
  csrfToken = data.csrfToken;
  return csrfToken;
}

// Keep the same key for concurrent submits and ambiguous network failures.
// A confirmed response completes the intent, allowing another identical payment.
const pending = new Map();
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
    pending.delete(intent);
    try { if (digest) globalThis.sessionStorage?.removeItem(intent); } catch { /* private mode */ }
  }
  if (entry.promise) return entry.promise;
  pending.set(intent, entry);
  try { if (digest) globalThis.sessionStorage?.setItem(intent, entry.key); } catch { /* keep in memory */ }
  entry.promise = send(path, {
    ...options, headers: { ...options.headers, "Idempotency-Key": entry.key },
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

async function send(path, options) {
  const method = (options.method || "GET").toUpperCase();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (method === "POST" && path === "/monthly-closing/run") headers.Prefer = "respond-async";
  if (UNSAFE_METHODS.has(method)) {
    headers["X-CSRF-Token"] = await fetchCsrfToken();
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    method,
    headers,
    credentials: "include",
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(error => {
    if (response.ok && headers["Idempotency-Key"]) throw error;
    return {};
  });
  if (response.status === 202 && data.jobId) {
    for (let i = 0; i < 180; i++) {
      await new Promise(resolve => setTimeout(resolve, Math.min(3000, 300 * (i + 1))));
      const job = await send("/monthly-closing/jobs/" + data.jobId, {});
      if (job.status === "COMPLETED") return { data: job.result };
      if (job.status === "FAILED") throw Object.assign(new Error(job.error), { status: 409 });
    }
    throw new Error("Closing is still pending. Retry with the same settings to check its status.");
  }
  if (response.status === 202 && data.reviewId) {
    throw Object.assign(new Error(data.message), { status: 202, reviewId: data.reviewId });
  }
  if (data.csrfToken) csrfToken = data.csrfToken;
  if (response.status === 403 && data.error?.toLowerCase?.().includes("csrf")) {
    csrfToken = null;
  }
  if (!response.ok) {
    throw Object.assign(new Error(data.error || "Request failed"), { status: response.status });
  }
  return data;
}
