import { expect, it, vi } from "vitest";

it("reuses a lost payment key after reload, then rotates it on confirmation", async () => {
  const storage = new Map();
  vi.stubGlobal("sessionStorage", {
    getItem: key => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  });
  const keys = [];
  vi.stubGlobal("fetch", async (url, options) => {
    if (url.endsWith("/csrf")) return Response.json({ csrfToken: "token" });
    keys.push(options.headers["Idempotency-Key"]);
    if (keys.length === 1) throw new Error("Connection lost");
    return Response.json({ data: "posted" });
  });
  try {
    const pay = async () => (await import("../api/client.js")).api("/loans/repayments", {
      method: "POST", body: { principalAmount: 100 },
    });
    await expect(pay()).rejects.toThrow("Connection lost");
    vi.resetModules();
    await pay();
    await pay();
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toEqual(keys[0]);
    expect(keys[2]).not.toEqual(keys[0]);
    expect(storage.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

it("waits for the background receipt without posting twice", async () => {
  const { api } = await import("../api/client.js");
  let polls = 0;
  let posts = 0;
  vi.stubGlobal("fetch",async (url,opts) => {
    if (url.endsWith("/csrf")) return Response.json({ csrfToken: "token" });
    if (opts.method === "POST") {
      posts++;
      expect(opts.headers.Prefer).toBe("respond-async");
      return Response.json({jobId:"test-job"}, {status:202});
    }
    expect(url).toMatch(/jobs\/test-job$/);
    return Response.json(++polls === 1 ? {status:"QUEUED"} : {status:"COMPLETED",result:{snapshotCount:500}});
  });
  try {
    const response = await api("/monthly-closing/run",{method:"POST",body:{lock:true}});
    expect(response.data.snapshotCount).toBe(500);
    expect(posts).toBe(1);
    expect(polls).toBe(2);
  } finally { vi.unstubAllGlobals(); vi.resetModules(); }
});

it("finishes a timed-out closing intent via a status check after reload", async () => {
  const storage = new Map();
  vi.stubGlobal("sessionStorage", {
    getItem:key => storage.get(key), setItem:(key,value) => storage.set(key,value), removeItem:key => storage.delete(key),
  });
  const queued = vi.fn();
  let polls = 0;
  vi.stubGlobal("fetch", async (url,opts) => {
    if (url.endsWith("/csrf")) return Response.json({csrfToken:"test"});
    if (opts.method === "POST") return Response.json({jobId:"test-job"},{status:202});
    if (++polls === 1) throw Error("Timeout");
    return Response.json({status:"COMPLETED",result:{run:{status:"APPROVED"}}});
  });
  try {
    const first = await import("../api/client.js");
    await expect(first.api("/monthly-closing/run",{method:"POST",body:{lock:true},onClosingJob:queued})).rejects.toThrow("Timeout");
    expect(queued).toHaveBeenCalledWith("test-job");
    vi.resetModules();
    const second = await import("../api/client.js");
    await second.api("/monthly-closing/jobs/test-job");
    expect(storage.size).toBe(0);
  } finally { vi.unstubAllGlobals(); vi.resetModules(); }
});
