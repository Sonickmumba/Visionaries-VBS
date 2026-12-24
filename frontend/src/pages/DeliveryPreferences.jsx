import React, { useState } from "react";
import { Alert, Button, Field, Modal } from "../components/ui/index.jsx";

const base = "/notifications/channels";

const deliveryLabels = {
  pending:"Queued or waiting to retry.",
  failed:"The last alert failed. Check your contact details or permission.",
  uncertain:"Delivery could not be confirmed.",
  skipped:"The last alert was skipped.",
  accepted:"The service accepted the last alert. Receipt is unconfirmed.",
};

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

  const permission = supportsPush ? window.Notification.permission : "unsupported";
  function refresh() {
    return run(async () => setSettings(await api(base)));
  }

  async function run(action) {
    if (busy) return;
    setError("");
    setBusy(true);
    try { await action(); }
    catch {
      setError("Could not confirm delivery preferences. Check your connection, permissions or verification code and retry.");
    }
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
    setSettings(null);
    setSettings(await api(base));
  }

  return <>
    <Button type="button" variant="secondary" onClick={() => {
      setOpen(true);
      setSettings(null);
      setCode("");
      setSent(false);
      refresh();
    }}>Delivery preferences</Button>
    <Modal open={open} title="Delivery preferences" onClose={() => !busy && setOpen(false)}>
      <strong>In-app · Enabled</strong>
      <p>Personal activity includes your transactions and direct reminders. Group activity includes shared financial records. Announcements come from administrators.</p>
      <p>Optional channels can send grouped alerts every five minutes. Open the app for details. Sign-in and security messages are handled separately.</p>
      {error && <Button disabled={busy} onClick={refresh}>Retry status check</Button>}
      {error && <Alert tone="danger" title="Delivery preferences">{error}</Alert>}
      {!settings && busy && <p>Loading preferences…</p>}
      {settings && Object.entries({ email:"Email", sms:"SMS", push:"Browser push" }).map(([channel,label]) => {
        const on = settings.subscriptions.includes(channel);
        const available = settings.available[channel] && (channel !== "push" || (supportsPush && permission !== "denied"));
        const delivery = settings.delivery?.[channel];
        const status = delivery?.currentContact === false ? "Contact changed · turn off and enrol again"
          : channel === "push" && !supportsPush ? "Unsupported on this device"
          : channel === "push" && permission === "denied" ? "Permission denied on this device"
          : channel === "email" && settings.emailVerified === false ? "Verification required"
          : !available ? "Unavailable"
          : channel === "push" && permission !== "granted" ? "Permission required on this device"
          : channel === "sms" && !on ? "Verification required"
          : channel === "push" ? "Permission granted on this device" : "Verified";
        const verify = channel === "sms" && sent && !on;
        return <section key={channel} className="grid gap-2 border-b border-mist py-4">
          <strong>{label} · {on ? "Enrolled" : "Off"} · {status}</strong>
          <p className="text-sm">{delivery?.currentContact === false ? "Alerts are paused for your previous contact."
            : !available
            ? channel === "push" && permission === "denied" ? "Allow notifications in your browser settings before enrolling this device."
            : channel === "push" && !supportsPush ? "Use a supported browser over HTTPS." : "Unavailable. Check group settings and your contact details."
            : channel === "email" ? "Uses your verified account email."
            : channel === "sms" ? "Uses your phone number ending in " + settings.phoneSuffix + ". Message charges may apply."
            : "One browser per account. Permission alone does not confirm delivery to this device."}</p>
          {deliveryLabels[delivery?.latest] && <p className="text-sm">{deliveryLabels[delivery.latest]}</p>}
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
