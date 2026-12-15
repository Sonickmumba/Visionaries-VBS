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
