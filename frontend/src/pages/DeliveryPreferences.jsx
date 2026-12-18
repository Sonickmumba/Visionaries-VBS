import React, { useState } from "react";
import { Alert, Button, Field, Modal } from "../components/ui/index.jsx";

const base = "/notifications/channels";

async function subscribe(publicKey) {
  if (await Notification.requestPermission() !== "granted") throw new Error("Allow notifications in browser settings to enable push.");
  await navigator.serviceWorker.register("/notification-worker.js");
  const registration = await navigator.serviceWorker.ready;
  const key = publicKey.replace(/-/g, "+").replace(/_/g, "/");
  const subscription = await registration.pushManager.getSubscription() ||
    await registration.pushManager.subscribe({ userVisibleOnly:true,
      applicationServerKey: Uint8Array.from(atob(key), character => character.charCodeAt(0)) });
  const { endpoint, keys } = subscription.toJSON();
  return { endpoint, keys };
}

export function DeliveryPreferences({ api }) {
  const [open,setOpen] = useState(false);
  const [settings,setSettings] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [sent,setSent] = useState(false);
  const [code,setCode] = useState("");
  const supportsPush = typeof window !== "undefined" && window.isSecureContext &&
    "Notification" in window && "PushManager" in window && "serviceWorker" in navigator;

  async function run(action) {
    if (busy) return;
    setError("");
    setBusy(true);
    try { await action(); }
    catch (err) { setError(err.message || "Unable to update alerts."); }
    finally { setBusy(false); }
  }

  async function change(channel, on) {
    if (on) {
      await api(base + "/" + channel, { method:"DELETE" });
      // The local browser subscription may belong to a different signed-in account.
      // Removing the server mapping revokes delivery on the enrolled device.
    } else if (channel === "sms" && !sent) {
      await api(base + "/sms-code", { method:"POST",body:{} });
      setSent(true);
      return;
    } else {
      const body = { channel };
      if (channel === "sms") body.code = code;
      if (channel === "push") body.subscription = await subscribe(settings.publicKey);
      await api(base, { method:"POST",body });
    }
    setCode("");
    setSent(false);
    setSettings(await api(base));
  }

  return <>
    <Button type="button" variant="secondary" onClick={() => {
      setOpen(true);
      setSettings(null);
      run(async () => setSettings(await api(base)));
    }}>Delivery preferences</Button>
    <Modal open={open} title="Delivery preferences" onClose={() => !busy && setOpen(false)}>
      <p>Your in-app feed stays on. Each enabled channel sends a short alert for activity grouped in five-minute intervals. Open the app to see financial details.</p>
      {error && <Alert tone="danger" title="Delivery preferences">{error}</Alert>}
      {!settings && busy && <p>Loading preferences…</p>}
      {settings && Object.entries({ email:"Email", sms:"SMS", push:"Browser push" }).map(([channel,label]) => {
        const on = settings.subscriptions.includes(channel);
        const available = settings.available[channel] && (channel !== "push" || supportsPush);
        const verify = channel === "sms" && sent && !on;
        return <section key={channel} className="grid gap-2 border-b border-mist py-4">
          <strong>{label} · {on ? available ? "On" : "Paused" : "Off"}</strong>
          <p className="text-sm">{!available
            ? channel === "push" && !supportsPush ? "Use a supported browser over HTTPS." : "Unavailable. Check group settings and your contact details."
            : channel === "email" ? "Uses your verified account email."
            : channel === "sms" ? "Uses your member number ending in " + settings.phoneSuffix + ". Message charges may apply."
            : "One browser per account. This device needs notification permission."}</p>
          {verify && <Field label="Verification code" value={code} onChange={setCode} inputMode="numeric" maxLength={10} />}
          {(on || available) && <Button type="button" disabled={busy || (verify && !/^\d{4,10}$/.test(code))}
            onClick={() => run(() => change(channel,on))}>
            {on ? "Turn off " + label : verify ? "Verify and enable SMS" : channel === "sms" ? "Send verification code" : "Enable " + label}
          </Button>}
          {verify && <Button type="button" variant="secondary" disabled={busy} onClick={() => { setSent(false); setCode(""); }}>Request a different code</Button>}
        </section>;
      })}
    </Modal>
  </>;
}
