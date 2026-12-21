import { afterEach, expect, it, vi } from "vitest";
import { api, clearSession } from "../api/client.js";

const post = { method:"POST" };
const token = csrfToken => Response.json({ csrfToken });
const rejected = () => Response.json({details:{code:"CSRF_REJECTED"}},{status:403});
function mock(...responses) {
  const fetch = vi.fn(async () => responses.shift());
  vi.stubGlobal("fetch",fetch);
  return fetch;
}
afterEach(() => {
  clearSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reuses one preparation for concurrent forms", async () => {
  const fetch = mock(token("pre"),Response.json({}),Response.json({}));
  await Promise.all([api("/auth/signup",post),api("/auth/resend-verification",post)]);
  expect(fetch.mock.calls.filter(([url])=>url.endsWith("/csrf"))).toHaveLength(1);
});

it("rotates after login and obtains a fresh token after logout", async () => {
  const fetch = mock(token("pre"),token("active"),Response.json({message:"Logged out"}),token("fresh"),token("next"));
  await api("/auth/login",post);
  await api("/auth/logout",post);
  await api("/auth/login",post);
  expect(fetch.mock.calls[2][1].headers["X-CSRF-Token"]).toBe("active");
  expect(fetch.mock.calls[4][1].headers["X-CSRF-Token"]).toBe("fresh");
});

it("bounds authentication retries to one confirmed CSRF rejection", async () => {
  const fetch = mock(token("old"),rejected(),token("fresh"),rejected());
  await expect(api("/auth/login",post)).rejects.toMatchObject({status:403});
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("does not replay a financial submission on CSRF failure", async () => {
  const fetch = mock(token("stale"),rejected());
  await expect(api("/loans/repayments",post)).rejects.toMatchObject({status:403});
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("reports failed logout and lets the user retry", async () => {
  const fetch = mock(token("active"),Response.json({error:"Offline"},{status:503}),Response.json({}));
  await expect(api("/auth/logout",post)).rejects.toThrow("Offline");
  await api("/auth/logout",post);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("preserves anonymous deep links and ends an authenticated session at its deadline", async () => {
  vi.useFakeTimers();
  const dispatchEvent = vi.fn();
  vi.stubGlobal("window",{dispatchEvent});
  mock(Response.json({},{status:401}),Response.json({csrfToken:"current",sessionRemainingMs:1000}));
  await expect(api("/auth/me")).rejects.toMatchObject({status:401});
  expect(dispatchEvent).not.toHaveBeenCalled();
  await api("/auth/me");
  vi.advanceTimersByTime(1001);
  expect(dispatchEvent).toHaveBeenCalledOnce();
});
