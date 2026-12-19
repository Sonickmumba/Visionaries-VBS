import { afterEach, describe, expect, it, vi } from "vitest";
import * as webpush from "web-push";
import { env } from "../src/config/env.js";
import { allowedEndpoint, sendSummary, verifyPhone } from "../src/services/channelProviders.js";

vi.mock("web-push", () => ({ sendNotification:vi.fn() }));

const original = { ...env };
afterEach(() => {
  Object.assign(env,original);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function fakeProvider(status = "accepted") {
  Object.assign(env, { nodeEnv:"development", emailProvider:"resend", resendApiKey:"fake", twilioSid:"test",
    twilioToken:"fake", twilioFrom:"sender", twilioVerify:"test-verification",
    frontendOrigin:"https://example.org", emailFrom:"test@example.org" });
  const fetch = vi.fn(async () => ({ok:true,json:async()=>({status,id:"receipt"}),headers:new Headers()}));
  vi.stubGlobal("fetch",fetch);
  return fetch;
}

const privateJob = { id:"test-id", message:"Private K30000 loan", metadata:{ name:"Example member" } };

describe("external notification channels", () => {
  it("uses a stable email idempotency key and excludes financial details", async () => {
    const fetch = fakeProvider();
    await sendSummary({...privateJob,channel:"email",destination:"user@example.org"});
    const [url,opts] = fetch.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(opts.headers.get("Idempotency-Key")).toBe(privateJob.id);
    expect(JSON.parse(opts.body).to).toEqual(["user@example.org"]);
    expect(opts.body).not.toMatch(/K30000|Example member/);
  });
  it("sends minimal Brevo summaries and recognizes a repeated idempotency key", async () => {
    const fetch = fakeProvider();
    Object.assign(env, { emailProvider:"brevo", brevoApiKey:"fake-brevo" });
    const job = {...privateJob, channel:"email", destination:"user@example.org"};
    fetch.mockResolvedValueOnce(Response.json({messageId:"receipt"}, {status:201}));
    expect(await sendSummary(job)).toEqual({id:"receipt"});
    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(JSON.parse(opts.body)).toMatchObject({sender:{email:"test@example.org"},
      to:[{email:job.destination}],headers:{idempotencyKey:job.id}});
    expect(opts.body).not.toMatch(/K30000|Example member/);
    fetch.mockResolvedValueOnce(Response.json({code:"duplicate_parameter", message:"idempotencyKey already used"}, {status:400}));
    expect(await sendSummary(job)).toEqual({duplicate:true});
    fetch.mockResolvedValueOnce(Response.json({}, {status:429}));
    await expect(sendSummary(job)).rejects.toMatchObject({statusCode:429});
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("requires approval of the SMS code and uses the verified destination", async () => {
    const fetch = fakeProvider("pending");
    const phone = "+260970000000";
    expect(await verifyPhone(phone)).toBe(true);
    expect(await verifyPhone(phone,"123456")).toBe(false);
    fetch.mockResolvedValueOnce({ ok:true,json:async()=>({status:"approved"}) });
    expect(await verifyPhone(phone,"123456")).toBe(true);
    await sendSummary({...privateJob,channel:"sms",destination:phone});
    const [url,opts] = fetch.mock.calls.at(-1);
    expect(url).toMatch(/Messages.json$/);
    expect(opts.body.get("To")).toBe(phone);
    expect(opts.body.get("Body")).not.toContain("30000");
  });
  it("restricts push to supported HTTPS providers and leaves private data out", async () => {
    fakeProvider();
    for (const url of ["http://fcm.googleapis.com/test","https://localhost/", "https://fcm.googleapis.com.example.org/",
      "https://example.org@fcm.googleapis.com/", "https://127.0.0.1/"]) expect(allowedEndpoint(url)).toBe(false);
    const destination = "https://updates.push.services.mozilla.com/wpush/test";
    await sendSummary({...privateJob,channel:"push",destination,keys:{}});
    expect(webpush.sendNotification.mock.calls[0][0].endpoint).toBe(destination);
    expect(webpush.sendNotification.mock.calls[0][1]).not.toMatch(/K30000|Example member/);
  });
});
