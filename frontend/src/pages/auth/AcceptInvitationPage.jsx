import { passwordError } from "./authFeedback.js";
import React, { useState } from "react";
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, UserCheck } from "lucide-react";
import { api } from "../../api/client.js";
import { Alert, Button } from "../../components/ui/index.jsx";
import { landingPageForRole } from "./LoginPage.jsx";
import { AuthAccessField, AuthAccessShell } from "./AuthAccessShell.jsx";

export function validateAcceptInviteForm({ password, confirmPassword }) {
  const errors = {};
  if (!String(password || "")) errors.password = "Password is required.";
  else if (passwordError(password)) errors.password = passwordError(password);
  if (!String(confirmPassword || "")) errors.confirmPassword = "Confirm your password.";
  else if (password !== confirmPassword) errors.confirmPassword = "Passwords do not match.";
  return errors;
}

export async function acceptInvitation({ token, password, authApi = api }) {
  return authApi("/auth/accept-invite", { method: "POST", body: { token, password } });
}

export function AcceptInvitationPage({ token = "", onAccepted, onBackToLogin, authApi = api }) {
  const [form, setForm] = useState({ password: "", confirmPassword: "" });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    if (errors[field]) setErrors((current) => ({ ...current, [field]: "" }));
  }

  async function submit(event) {
    event.preventDefault();
    if (loading || !token) return;
    setError("");
    const nextErrors = validateAcceptInviteForm(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setLoading(true);
    try {
      const response = await acceptInvitation({ token, password: form.password, authApi });
      if (response.signInRequired) return onBackToLogin?.();
      if (!response.user) { setError("Unable to confirm this invitation. Try signing in."); return; }
      onAccepted?.(response.user, landingPageForRole(response.user?.role));
    } catch (err) {
      setError(/expired|already been used|invalid or|no longer available/i.test(err.message)
        ? "This invitation is no longer valid. If you already accepted, sign in. Otherwise ask your administrator for another invitation."
        : "Invitation could not be accepted. Please try again later.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthAccessShell
      eyebrow="Account invitation"
      title="Set your password"
      description="Use the account named in your Visionaries invitation. This single-use link is checked when you accept. You may need to sign in afterwards."
      note="Use at least 10 characters with uppercase and lowercase letters, a number and a symbol."
    >
      <form className="grid gap-4" onSubmit={submit} noValidate>
        {!token ? <Alert tone="danger" title="Missing invitation">This invitation link is missing a token.</Alert> : null}
        <AuthAccessField
          label="Password"
          type={showPassword ? "text" : "password"}
          value={form.password}
          onChange={(value) => update("password", value)}
          error={errors.password}
          autoComplete="new-password"
          icon={Lock}
          required
          action={(
            <button type="button" className="grid h-10 w-10 place-items-center rounded-full border-0 bg-transparent text-forest hover:bg-emerald/10" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? "Hide password" : "Show password"}>
              {showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
            </button>
          )}
        />
        <AuthAccessField
          label="Confirm password"
          type={showConfirmPassword ? "text" : "password"}
          value={form.confirmPassword}
          onChange={(value) => update("confirmPassword", value)}
          error={errors.confirmPassword}
          autoComplete="new-password"
          icon={KeyRound}
          required
          action={(
            <button type="button" className="grid h-10 w-10 place-items-center rounded-full border-0 bg-transparent text-forest hover:bg-emerald/10" onClick={() => setShowConfirmPassword((current) => !current)} aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}>
              {showConfirmPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
            </button>
          )}
        />
        {error ? <Alert tone="danger" title="Unable to accept invitation">{error}</Alert> : null}

        <Button className="min-h-12 w-full" icon={UserCheck} loading={loading} disabled={loading || !token}>Accept Invitation</Button>
        <Button className="w-full" type="button" variant="secondary" icon={ArrowLeft} disabled={loading} onClick={onBackToLogin}>Back to Login</Button>
      </form>
    </AuthAccessShell>
  );
}
