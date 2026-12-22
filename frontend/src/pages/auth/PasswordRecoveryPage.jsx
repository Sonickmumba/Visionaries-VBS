import { passwordError, useCountdown } from "./authFeedback.js";
import React, { useState } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, Lock, Mail, RotateCcw } from "lucide-react";
import { api } from "../../api/client.js";
import { Alert, Button } from "../../components/ui/index.jsx";
import { AccessSteps, AuthAccessField, AuthAccessShell } from "./AuthAccessShell.jsx";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateForgotPasswordForm({ email }) {
  const errors = {};
  if (!String(email || "").trim()) {
    errors.email = "Email is required.";
  } else if (!emailPattern.test(String(email).trim())) {
    errors.email = "Enter a valid email address.";
  }
  return errors;
}

export function validateResetPasswordForm({ token, password, confirmPassword }) {
  const errors = {};
  if (!String(token || "").trim()) errors.token = "Reset token is required.";
  if (!String(password || "")) {
    errors.password = "New password is required.";
  } else if (passwordError(password)) {
    errors.password = passwordError(password);
  }
  if (!String(confirmPassword || "")) {
    errors.confirmPassword = "Confirm your new password.";
  } else if (password !== confirmPassword) {
    errors.confirmPassword = "Passwords do not match.";
  }
  return errors;
}

export function isInvalidResetTokenError(error) {
  return error?.status === 409 || /reset token|token expired|expired|invalid reset|already been used/i.test(String(error?.message || ""));
}

export async function requestPasswordReset({ email, authApi = api }) {
  const errors = validateForgotPasswordForm({ email });
  if (Object.keys(errors).length) {
    const validationError = new Error("Validation failed");
    validationError.validationErrors = errors;
    throw validationError;
  }
  return authApi("/auth/forgot-password", {
    method: "POST",
    body: { email: String(email).trim().toLowerCase() },
  });
}

export async function resetPassword({ token, password, confirmPassword, authApi = api }) {
  const errors = validateResetPasswordForm({ token, password, confirmPassword });
  if (Object.keys(errors).length) {
    const validationError = new Error("Validation failed");
    validationError.validationErrors = errors;
    throw validationError;
  }
  return authApi("/auth/reset-password", {
    method: "POST",
    body: { token: String(token).trim(), password },
  });
}

export function PasswordRecoveryPage({
  onBackToLogin,
  onBackToWelcome,
  authApi = api,
  initialMode = "forgot",
  initialToken = "",
  initialEmail = "",
}) {
  const [mode, setMode] = useState(initialToken ? "reset" : initialMode);
  const [email, setEmail] = useState(initialEmail);
  const [remaining,startCooldown] = useCountdown();
  const [complete,setComplete] = useState(false);
  const [token, setToken] = useState(initialToken);
  const [fromLink,setFromLink] = useState(Boolean(initialToken));
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  function switchMode() {
    setFromLink(false);
    setToken("");
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setMode(mode === "forgot" ? "reset" : "forgot");
    setError("");
    setSuccess("");
    setErrors({});
  }

  async function submitForgot(event) {
    event.preventDefault();
    if (loading || remaining) return;
    setError("");
    setSuccess("");
    const nextErrors = validateForgotPasswordForm({ email });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setLoading(true);
    try {
      const response = await requestPasswordReset({ email, authApi });
      startCooldown(response.resendAfter ?? 60);
      setSuccess("If this email belongs to an active account, check your inbox and spam folder. The reset link expires in 30 minutes.");
    } catch (err) {
      startCooldown(err.retryAfter);
      setError(err.validationErrors ? "Check the highlighted fields." : "Unable to request a reset link. Please try again later.");
      if (err.validationErrors) setErrors(err.validationErrors);
    } finally {
      setLoading(false);
    }
  }

  async function submitReset(event) {
    event.preventDefault();
    if (loading) return;
    setError("");
    setSuccess("");
    const nextErrors = validateResetPasswordForm({ token, password, confirmPassword });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setLoading(true);
    try {
      await resetPassword({ token, password, confirmPassword, authApi });
      setToken(""); setPassword(""); setConfirmPassword("");
      setComplete(true);
      setSuccess("Your password has been reset.");
    } catch (err) {
      setError(isInvalidResetTokenError(err) ? "This reset link is invalid or expired. Request a new link." : "Unable to update your password. Try again later.");
    } finally {
      setLoading(false);
    }
  }

  if (complete) return (
    <AuthAccessShell title="Password updated" eyebrow="Account recovery" description={success}
      note="Use your new password the next time you sign in." icon={KeyRound}>
      <Button type="button" onClick={onBackToLogin}>Back to Login</Button>
    </AuthAccessShell>
  );

  return (
    <AuthAccessShell
      eyebrow="Account recovery"
      title={mode === "forgot" ? success ? "Check your inbox" : "Reset access" : "Set new password"}
      description={mode === "forgot" ? success ? "Open the latest reset link to choose your new password." : "Request a secure reset link for your account email." : fromLink ? "Choose a new password for your account." : "Enter your reset token and choose a new password."}
      note={mode === "forgot" ? "We only send reset instructions to registered account emails." : "Use at least 10 characters, including uppercase, lowercase, a number and a symbol."}
      onBackToWelcome={onBackToWelcome && !initialToken ? onBackToWelcome : undefined}
    >
      <AccessSteps labels={["Email","Check inbox","New password"]} current={mode === "reset" ? 2 : success ? 1 : 0} />
      <form className="grid gap-4" onSubmit={mode === "forgot" ? submitForgot : submitReset} noValidate>
        {mode === "forgot" ? (
          <AuthAccessField
            readOnly={loading}
            label="Email"
            value={email}
            onChange={(value) => {
              setEmail(value);
              setSuccess("");
              if (errors.email) setErrors((current) => ({ ...current, email: "" }));
            }}
            type="email"
            autoComplete="email"
            placeholder="name@example.com"
            error={errors.email}
            icon={Mail}
            required
          />
        ) : (
          <>
            {!fromLink && <AuthAccessField type="password" autoComplete="off" label="Reset token" value={token} onChange={setToken} error={errors.token} icon={KeyRound} required />}
            <AuthAccessField
              label="New password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={setPassword}
              error={errors.password}
              autoComplete="new-password"
              icon={Lock}
              required
              action={(
                <button type="button" className="grid h-10 w-10 place-items-center rounded-full border-0 bg-transparent text-forest hover:bg-emerald/10" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? "Hide new password" : "Show new password"}>
                  {showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                </button>
              )}
            />
            <AuthAccessField
              label="Confirm new password"
              type={showConfirmPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={setConfirmPassword}
              error={errors.confirmPassword}
              autoComplete="new-password"
              icon={Lock}
              required
              action={(
                <button type="button" className="grid h-10 w-10 place-items-center rounded-full border-0 bg-transparent text-forest hover:bg-emerald/10" onClick={() => setShowConfirmPassword((current) => !current)} aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}>
                  {showConfirmPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                </button>
              )}
            />
          </>
        )}

        {success ? <Alert tone="info" title="Request received">{success}</Alert> : null}
        {error ? <Alert tone="danger" title={mode === "reset" ? "Invalid reset" : "Unable to send reset"}>{error}</Alert> : null}

        <Button className="min-h-12 w-full" icon={mode === "forgot" ? ArrowRight : KeyRound} loading={loading} disabled={loading || (mode === "forgot" && remaining > 0)}>
          {mode === "forgot" ? (remaining ? "Send again in " + remaining + "s" : "Send Reset Link") : "Reset Password"}
        </Button>
        <div className="grid gap-2">
          <Button className="w-full" size="sm" type="button" variant="secondary" icon={ArrowLeft} disabled={loading} onClick={onBackToLogin}>Back to Login</Button>
          {mode === "forgot" ? <details>
            <summary>Have a reset token?</summary>
            <Button type="button" variant="secondary" disabled={loading} onClick={switchMode}>Enter token manually</Button>
          </details> : <Button type="button" variant="secondary" icon={RotateCcw} disabled={loading} onClick={switchMode}>Request New Link</Button>}
        </div>
      </form>
    </AuthAccessShell>
  );
}
