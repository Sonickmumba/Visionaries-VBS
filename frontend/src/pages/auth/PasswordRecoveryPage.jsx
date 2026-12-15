import React, { useState } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, Lock, Mail, RotateCcw } from "lucide-react";
import { api } from "../../api/client.js";
import { Alert, Button } from "../../components/ui/index.jsx";
import { AuthAccessField, AuthAccessShell } from "./AuthAccessShell.jsx";
import "../../styles/auth.css";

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
  } else if (String(password).length < 10) {
    errors.password = "Password must be at least 10 characters.";
  }
  if (!String(confirmPassword || "")) {
    errors.confirmPassword = "Confirm your new password.";
  } else if (password !== confirmPassword) {
    errors.confirmPassword = "Passwords do not match.";
  }
  return errors;
}

export function isInvalidResetTokenError(error) {
  return /token|expired|invalid/i.test(String(error?.message || ""));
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
}) {
  const [mode, setMode] = useState(initialToken ? "reset" : initialMode);
  const [email, setEmail] = useState("");
  const [token, setToken] = useState(initialToken);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  async function submitForgot(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    const nextErrors = validateForgotPasswordForm({ email });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setLoading(true);
    try {
      const response = await requestPasswordReset({ email, authApi });
      setSuccess(response.message || "If the email exists, a reset link will be sent.");
    } catch (err) {
      setError(err.validationErrors ? "Check the highlighted fields." : err.message || "Could not request a reset link.");
      if (err.validationErrors) setErrors(err.validationErrors);
    } finally {
      setLoading(false);
    }
  }

  async function submitReset(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    const nextErrors = validateResetPasswordForm({ token, password, confirmPassword });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setLoading(true);
    try {
      const response = await resetPassword({ token, password, confirmPassword, authApi });
      setSuccess(response.message || "Your password has been reset.");
    } catch (err) {
      setError(isInvalidResetTokenError(err) ? "This reset link is invalid or expired. Request a new link." : err.message || "Could not reset password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthAccessShell
      eyebrow="Account recovery"
      title={mode === "forgot" ? "Reset access" : "Set new password"}
      description={mode === "forgot" ? "Request a secure reset link for your account email." : "Enter your reset token and choose a new password."}
      note={mode === "forgot" ? "We only send reset instructions to registered account emails." : "Use at least 10 characters, including uppercase, lowercase, a number and a symbol."}
      icon={KeyRound}
      onBackToWelcome={onBackToWelcome && !initialToken ? onBackToWelcome : undefined}
      compact={mode === "reset"}
    >
      <form className="grid gap-4" onSubmit={mode === "forgot" ? submitForgot : submitReset} noValidate>
        {mode === "forgot" ? (
          <AuthAccessField
            label="Email"
            value={email}
            onChange={(value) => {
              setEmail(value);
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
            <AuthAccessField label="Reset token" value={token} onChange={setToken} error={errors.token} icon={KeyRound} required />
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

        {success ? <Alert tone="success" title="Request complete">{success}</Alert> : null}
        {error ? <Alert tone="danger" title={mode === "reset" ? "Invalid reset" : "Unable to send reset"}>{error}</Alert> : null}

        <Button className="min-h-12 w-full" icon={mode === "forgot" ? ArrowRight : KeyRound} loading={loading} disabled={loading}>
          {mode === "forgot" ? "Send Reset Link" : "Reset Password"}
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button className="!min-h-11 w-full !gap-1 !px-2 !text-[11px] whitespace-nowrap" size="sm" type="button" variant="secondary" icon={ArrowLeft} disabled={loading} onClick={onBackToLogin}>Back to Login</Button>
          <Button className="!min-h-11 w-full !gap-1 !px-2 !text-[11px] whitespace-nowrap" size="sm" type="button" variant="secondary" icon={RotateCcw} disabled={loading} onClick={() => { setMode(mode === "forgot" ? "reset" : "forgot"); setError(""); setSuccess(""); setErrors({}); }}>
            {mode === "forgot" ? "I Have a Token" : "Request New Link"}
          </Button>
        </div>
      </form>
    </AuthAccessShell>
  );
}
