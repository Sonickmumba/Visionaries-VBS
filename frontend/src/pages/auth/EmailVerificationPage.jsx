import React, { useEffect, useState } from "react";
import { ArrowLeft, Mail, MailCheck, Send } from "lucide-react";
import { api } from "../../api/client.js";
import { Alert, Button } from "../../components/ui/index.jsx";
import { DevEmailLink } from "./DevEmailLink.jsx";
import { AuthAccessField, AuthAccessShell } from "./AuthAccessShell.jsx";
import "../../styles/auth.css";

export async function verifyEmailToken({ token, authApi = api }) {
  return authApi("/auth/verify-email", { method: "POST", body: { token } });
}

export async function resendVerificationEmail({ email, authApi = api }) {
  return authApi("/auth/resend-verification", { method: "POST", body: { email: String(email || "").trim().toLowerCase() } });
}

export function EmailVerificationPage({ token = "", email = "", onBackToLogin, authApi = api }) {
  const [status, setStatus] = useState(token ? "verifying" : "idle");
  const [message, setMessage] = useState("");
  const [resendEmail, setResendEmail] = useState(email);
  const [delivery, setDelivery] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) return;
    let active = true;
    verifyEmailToken({ token, authApi })
      .then((response) => {
        if (!active) return;
        setStatus("success");
        setMessage(response.message || "Email verified. Awaiting membership approval.");
      })
      .catch((error) => {
        if (!active) return;
        setStatus("error");
        setMessage(error.message || "Verification failed.");
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function resend(event) {
    event.preventDefault();
    setLoading(true);
    setMessage("");
    setDelivery(null);
    try {
      const response = await resendVerificationEmail({ email: resendEmail, authApi });
      setStatus("sent");
      setMessage(response.message || "If the account needs verification, a new email has been sent.");
      setDelivery(response.delivery || null);
    } catch (error) {
      setStatus("error");
      setMessage(error.message || "Could not resend verification email.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthAccessShell
      eyebrow="Email verification"
      title={status === "success" ? "Email verified" : "Verify your email"}
      description={token ? "We are securely checking your verification link." : "Enter your email to request a fresh verification link."}
      note={status === "success" ? "An administrator must approve your membership before you can sign in." : "Verification links are sent only to the email registered on your account."}
      icon={MailCheck}
    >
      <div className="grid gap-4">
        {status === "verifying" ? <Alert title="Checking link">Please wait while we verify your email.</Alert> : null}
        {message ? <Alert tone={status === "success" || status === "sent" ? "success" : "danger"} title={status === "error" ? "Verification failed" : "Verification update"}>{message}</Alert> : null}
        <DevEmailLink delivery={delivery} />

        {status !== "success" ? (
          <form onSubmit={resend} className="grid gap-3">
            <AuthAccessField label="Email" type="email" value={resendEmail} onChange={setResendEmail} placeholder="name@example.com" autoComplete="email" icon={Mail} required />
            <Button className="min-h-12 w-full" icon={Send} loading={loading} disabled={loading || !resendEmail}>Resend Email</Button>
          </form>
        ) : null}

        <Button className="w-full" type="button" variant={status === "success" ? "primary" : "secondary"} icon={ArrowLeft} onClick={onBackToLogin}>Back to Login</Button>
      </div>
    </AuthAccessShell>
  );
}
