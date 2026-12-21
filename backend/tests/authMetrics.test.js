import { EventEmitter } from "node:events";
import { expect, it } from "vitest";
import { createAuthMetrics } from "../src/middleware/authMetrics.js";

function request(metrics, statusCode, path = "/LOGIN/") {
  const res = Object.assign(new EventEmitter(), { statusCode });
  let passed = false;
  metrics.observe({ method: "POST", path, body: { email: "private" } }, res, () => { passed = true; });
  expect(passed).toBe(true);
  return res;
}

it("counts concurrent requests once across intervals, including aborted connections", () => {
  let clock = 0;
  const metrics = createAuthMetrics(() => clock);
  const responses = [200, 400, 429, 503, 500, 200].map(code => request(metrics, code));
  expect(metrics.drain()[0]).toMatchObject({ peak: 6, active: 6 });
  clock = 30;
  responses.pop().emit("close");
  for (const res of responses) {
    res.emit("finish");
    res.emit("close");
  }
  expect(metrics.drain()).toEqual([{ route: "login", completed: 1, limited: 1, unavailable: 1,
    clientError: 1, serverError: 1, aborted: 1, peak: 6, active: 0, totalMs: 180, maxMs: 30 }]);
  expect(metrics.drain()).toEqual([]);
});

it("ignores unknown paths and keeps only fixed route labels", () => {
  const metrics = createAuthMetrics();
  request(metrics, 404, "/private").emit("finish");
  request(metrics, 200, "/mfa/resend").emit("finish");
  const rows = metrics.drain();
  expect(rows).toHaveLength(1);
  expect(rows[0].route).toBe("mfa/resend");
  expect(JSON.stringify(rows)).not.toContain("private");
});
