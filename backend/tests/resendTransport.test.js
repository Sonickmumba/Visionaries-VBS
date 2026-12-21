import { expect, it, vi } from "vitest";
import { promisify } from "node:util";
import { createLookup } from "../src/services/resendTransport.js";

it("shares a lookup across a burst, caches by TTL and works without IPv6", async () => {
  const resolver = {
    resolve4: vi.fn(async () => [{ address: "192.0.2.1", ttl: 5 }]),
    resolve6: vi.fn(async () => { throw new Error("No AAAA"); }),
  };
  const system = vi.fn();
  const lookup = promisify(createLookup(resolver, system));
  const read = () => lookup("api.resend.com", { all: true });
  vi.useFakeTimers();
  try {
    await Promise.all(Array.from({length: 1000}, read));
    expect(await read()).toEqual([{ address: "192.0.2.1", family: 4 }]);
    expect(resolver.resolve4).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5001);
    await read();
    expect(resolver.resolve4).toHaveBeenCalledTimes(2);
    expect(system).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("falls back to the OS when DNS fails, then recovers and restricts the host", async () => {
  const resolver = {
    resolve4: async () => [],
    resolve6: vi.fn().mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValue([{ address: "2001:db8::1", ttl: 10 }]),
  };
  const lookup = promisify(createLookup(resolver, async () => [{ address: "192.0.2.2", family: 4 }]));
  expect(await lookup("api.resend.com", {})).toBe("192.0.2.2");
  expect(await lookup("api.resend.com", { family: 6 })).toBe("2001:db8::1");
  await expect(lookup("other.invalid", {})).rejects.toThrow("Unexpected");
});
