const postRoutes = new Set(["login", "signup", "forgot-password", "resend-verification",
  "verify-email", "reset-password", "accept-invite", "mfa/verify", "mfa/resend", "logout"]);

function operation(req) {
  const path = req.path.slice(1).toLowerCase().replace(/\/$/, "");
  if (req.method === "POST" && postRoutes.has(path)) return path;
  if (["GET", "HEAD"].includes(req.method) && ["csrf", "me"].includes(path)) return path;
  return null;
}

function outcome(status) {
  if (status === 429) return "limited";
  if (status === 503) return "unavailable";
  if (status >= 500) return "serverError";
  if (status >= 400) return "clientError";
  return "completed";
}

export function createAuthMetrics(now = () => performance.now()) {
  let totals = new Map();
  const active = new Map();
  function bucket(key) {
    if (!totals.has(key)) totals.set(key, {
      completed: 0, clientError: 0, limited: 0, unavailable: 0, serverError: 0,
      aborted: 0, totalMs: 0, maxMs: 0, peak: active.get(key) || 0,
    });
    return totals.get(key);
  }

  function observe(req, res, next) {
    const key = operation(req);
    if (!key) return next();
    const start = now();
    active.set(key, (active.get(key) || 0) + 1);
    const row = bucket(key);
    row.peak = Math.max(row.peak, active.get(key));
    function end(event) {
      res.off("finish", finish);
      res.off("close", close);
      const result = bucket(key);
      const ms = Math.round(now() - start);
      result[event]++;
      result.totalMs += ms;
      result.maxMs = Math.max(result.maxMs, ms);
      if (active.get(key) === 1) active.delete(key);
      else active.set(key, active.get(key) - 1);
    }
    function finish() { end(outcome(res.statusCode)); }
    function close() { end("aborted"); }
    res.once("finish", finish);
    res.once("close", close);
    next();
  }

  function drain() {
    for (const key of active.keys()) bucket(key);
    const rows = Array.from(totals, ([route, stats]) => ({
      route, ...stats, active: active.get(route) || 0,
    }));
    totals = new Map();
    return rows;
  }
  return { observe, drain };
}

export const authMetrics = createAuthMetrics();
export function startAuthMetrics() {
  setInterval(() => {
    const routes = authMetrics.drain();
    if (routes.length) console.info(JSON.stringify({ event: "auth_http_minute", pid: process.pid, routes }));
  }, 60000).unref();
}
