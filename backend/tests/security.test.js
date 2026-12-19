import { describe, expect, it, vi } from "vitest";
import { validateProductionEnv } from "../src/config/env.js";
import { csrfProtection, ensureCsrfToken } from "../src/middleware/csrf.js";
import { checkLimits, networkRules, identityRules } from "../src/middleware/rateLimit.js";
import { sanitizeValue } from "../src/middleware/sanitizeInput.js";
import { validatePasswordPolicy } from "../src/services/passwordPolicy.js";

describe("security hardening", () => {
  it("enforces the password policy", () => {
    expect(validatePasswordPolicy("StrongPass1!")).toBe(true);
    expect(() => validatePasswordPolicy("password")).toThrow("Password must include");
    expect(() => validatePasswordPolicy("Longbutnonumber!")).toThrow("one number");
  });

  it("uses the shared fallback when Redis fails", async () => {
    const rules = networkRules({ip:"127.0.0.1",path:"/login",method:"POST"});
    const db = vi.fn().mockResolvedValue({rows:[{blocked:1,wait_ms:"1000",first_block:true}]});
    const redis = {status:"ready",eval:vi.fn().mockRejectedValue(new Error("offline"))};
    expect(await checkLimits(rules,redis,db)).toMatchObject({store:"postgres",wait:1000,first:true});
    expect(db).toHaveBeenCalledOnce();
  });

  it("isolates purposes, normalizes identities and groups IPv6 networks", () => {
    const login = (ip,email,path="/login") => ({ip,path,route:{path},method:"POST",body:{email}});
    const a = login("2001:db8::1","Mary@Example.com");
    const b = login("2001:db8::2"," mary@example.com ");
    expect(networkRules(a)).toEqual(networkRules(b));
    expect(identityRules(a)).toEqual(identityRules(b));
    expect(JSON.stringify(identityRules(a))).not.toContain("example.com");
    expect(identityRules(a)[0].key).not.toBe(identityRules(login(a.ip,a.body.email,"/signup"))[0].key);
    expect(networkRules({...a,path:"/logout"})).toEqual([]);
  });

  it("sanitizes strings and rejects unsafe object keys", () => {
    expect(sanitizeValue({ name: "  Mary\0  ", nested: [" A "] })).toEqual({
      name: "Mary",
      nested: ["A"],
    });

    expect(() => sanitizeValue(JSON.parse('{"__proto__":{"polluted":true}}'))).toThrow("Request contains unsafe object keys");
  });

  it("validates production-only environment requirements", () => {
    expect(() => validateProductionEnv({
      nodeEnv: "production",
      frontendOrigin: "http://localhost:5173",
      sessionSecret: "short",
      emailDevFallback: true,
      resendApiKey: "",
      emailFrom: "Visionaries <onboarding@resend.dev>",
      cloudinaryCloudName: "",
      cloudinaryApiKey: "",
      cloudinaryApiSecret: "",
      notificationsQueueEnabled: true,
      notificationsRedisFanoutEnabled: false,
      redisUrl: "",
    }, {})).toThrow(/Invalid production configuration/);

    expect(() => validateProductionEnv({
      nodeEnv: "production",
      frontendOrigin: "https://app.example.com",
      sessionSecret: "a".repeat(40), authEmailKey: "b".repeat(64),
      authRateLimitMax: 20, authRateLimitWindowMs: 900000,
      adminMfaRequired: true, adminMfaTtlMinutes: 10, sessionMaxAgeMs: 28800000,
      emailDevFallback: false,
      emailProvider: "resend", resendApiKey: "re_123",
      emailFrom: "Visionaries <no-reply@example.com>",
      cloudinaryCloudName: "cloud",
      cloudinaryApiKey: "key",
      cloudinaryApiSecret: "secret",
      notificationsQueueEnabled: true,
      notificationsRedisFanoutEnabled: true,
      redisUrl: "redis://redis:6379",
    }, {
      DATABASE_URL: "postgres://db",
      FRONTEND_ORIGIN: "https://app.example.com",
      SESSION_SECRET: "a".repeat(40),
    })).not.toThrow();
  });

  it("creates and validates session-bound CSRF tokens", () => {
    const req = {
      method: "POST",
      session: {},
      get: vi.fn(),
    };
    const token = ensureCsrfToken(req);
    expect(token).toHaveLength(43);
    req.get.mockReturnValue(token);

    const next = vi.fn();
    csrfProtection(req, {}, next);
    expect(next).toHaveBeenCalledWith();
  });
});

describe("production safeguards", () => {
  it("expires a challenge after five failed MFA attempts", async () => {
    const { assertAdminMfaCode } = await import("../src/services/adminMfaService.js");
    const req = { session: { pendingAdminMfa: { expiresAt: Date.now() + 60000, codeHash: "invalid" } } };
    for (let i = 0; i < 5; i++) expect(() => assertAdminMfaCode(req,"000000")).toThrow();
    expect(req.session.pendingAdminMfa).toBeUndefined();
  });

  it("neutralizes spreadsheet formulas while preserving numeric ledger values", async () => {
    const { csvEscape } = await import("../src/utils/csv.js");
    expect(csvEscape(" =1+2")).toBe('"\' =1+2"');
    expect(csvEscape("-20.50")).toBe('"-20.50"');
  });
});
