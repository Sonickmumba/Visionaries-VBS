import { Resolver, lookup } from "node:dns/promises";
import { Pool } from "undici";

const host = "api.resend.com";

// Resolve only this origin through the configured DNS servers. Avoid blocking
// Node's filesystem worker pool on a stalled OS lookup for each queued email.
export function createLookup(resolver = new Resolver({ timeout: 1500, tries: 1 }), system = lookup) {
  let pending, cached, expires = 0;
  async function resolve() {
    const records = await Promise.allSettled([
      resolver.resolve4(host, { ttl: true }), resolver.resolve6(host, { ttl: true }),
    ]);
    const addresses = records.flatMap((result, index) => result.status === "fulfilled"
      ? result.value.map(({ address, ttl }) => ({ address, ttl, family: index ? 6 : 4 })) : []);
    if (!addresses.length) {
      console.warn("Resend DNS unavailable, trying system resolver");
      return system(host, { all: true });
    }
    expires = Date.now() + Math.min(60, ...addresses.map(row => row.ttl)) * 1000;
    cached = addresses.map(({ address, family }) => ({ address, family }));
    return cached;
  }

  return (hostname, options, callback) => {
    if (hostname !== host) return callback(new Error("Unexpected email provider host"));
    if (Date.now() >= expires && !pending) {
      pending = resolve().finally(() => { pending = undefined; });
    }
    Promise.resolve(pending || cached).then(rows => {
      const matches = rows.filter(row => !options.family || row.family === options.family);
      if (!matches.length) return callback(new Error("No matching email provider address"));
      if (options.all) return callback(null, matches.slice());
      callback(null, matches[0].address, matches[0].family);
    }, callback);
  };
}

export const resendPool = new Pool("https://" + host, {
  connections: 4,
  autoSelectFamily: true,
  connect: { lookup: createLookup(), timeout: 7000 },
});
