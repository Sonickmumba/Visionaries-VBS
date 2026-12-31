import { useCountdown } from "./authFeedback.js";
import React, { useId, useState } from "react";
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck } from "lucide-react";
import { api } from "../../api/client.js";
import { Alert } from "../../components/ui/index.jsx";
import { AccessVisual } from "./AccessVisual.jsx";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateLoginForm({ email, password }) {
  const errors = {};
  if (!String(email || "").trim()) {
    errors.email = "Email is required.";
  } else if (!emailPattern.test(String(email).trim())) {
    errors.email = "Enter a valid email address.";
  }

  if (!String(password || "").trim()) {
    errors.password = "Password is required.";
  }

  return errors;
}

export function landingPageForRole(role) {
  return role === "MEMBER" ? "member-dashboard" : "dashboard";
}

export function friendlyLoginError(error) {
  const message = String(error?.message || "");
  if (!message || message === "Request failed") return "Login failed. Check your email and password, then try again.";
  if (/^(Invalid admin verification code|Too many requests[.] Try again in [0-9]+ seconds)[.]$/.test(message)) return message;
  if (error?.status === 429) return "Too many attempts. Wait before trying again.";
  if (/expired/i.test(message)) return "Your code has expired. Restart sign-in.";
  if (/verification code/i.test(message)) return "Check the latest verification code and try again.";
  if (/invalid|unauthorized|password|credential/i.test(message)) {
    return "Invalid email or password.";
  }
  return "Sign-in unavailable. Check your connection and try again.";
}

export async function performLogin({ email, password, authApi = api }) {
  const errors = validateLoginForm({ email, password });
  if (Object.keys(errors).length) {
    const validationError = new Error("Validation failed");
    validationError.validationErrors = errors;
    throw validationError;
  }

  return authApi("/auth/login", {
    method: "POST",
    body: {
      email: String(email).trim().toLowerCase(),
      password,
    },
  });
}

function AuthInput({ label, icon: Icon, error, action, ...props }) {
  const id = useId();
  return (
    <div className="signin-field">
      <label htmlFor={id}>{label}</label>
      <div className="signin-control">
        <Icon size={20} aria-hidden="true" />
        <input id={id} aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined} {...props} />
        {action}
      </div>
      {error && <small id={id + "-error"} role="alert">{error}</small>}
    </div>
  );
}

export function LoginPage({
  onLogin,
  onNavigateSignup,
  onNavigateForgot,
  onSignup,
  onForgotPassword,
  onBackToWelcome,
  authApi = api,
  initialEmail = "",
  onVerifyEmail,
}) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const rememberMe = true;
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [expires, startExpiry] = useCountdown();
  const [cooldown, startCooldown] = useCountdown();
  const [resent, setResent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigateSignup = onNavigateSignup || onSignup;
  const navigateForgot = onNavigateForgot || onForgotPassword;

  function showChallenge(response, replacement) {
    setMfaRequired(true);
    setResent(replacement);
    setMfaCode("");
    setPassword("");
    setShowPassword(false);
    startExpiry(response.expiresIn ?? 600);
    startCooldown(response.resendAfter ?? 60);
    setError("");
  }

  async function resendCode() {
    if (loading || cooldown || !expires) return;
    setLoading(true);
    setError("");
    try {
      showChallenge(await authApi("/auth/mfa/resend", { method:"POST" }), true);
    } catch (err) {
      if (err.retryAfter) startCooldown(err.retryAfter);
      if (err.status === 401) startExpiry(0);
      setError(friendlyLoginError(err));
    } finally { setLoading(false); }
  }

  async function submit(event) {
    event.preventDefault();
    if (loading || (mfaRequired && !expires)) return;
    setError("");
    if (mfaRequired) {
      if (!/^\d{6}$/.test(mfaCode.trim())) {
        setError("Enter the 6-digit admin verification code.");
        return;
      }
      setLoading(true);
      try {
        const session = await authApi("/auth/mfa/verify", { method: "POST", body: { code: mfaCode.trim() } });
        if (!session?.user?.role) throw new Error("Request failed");
        onLogin?.(session.user, landingPageForRole(session.user?.role), { rememberMe });
      } catch (err) {
        setError(friendlyLoginError(err));
        setMfaCode("");
        if (/expired/i.test(err.message)) startExpiry(0);
      } finally {
        setLoading(false);
      }
      return;
    }

    const nextErrors = validateLoginForm({ email, password });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setLoading(true);
    try {
      const session = await performLogin({ email, password, authApi });
      if (session?.mfaRequired) {
        showChallenge(session, false);
        return;
      }
      if (!session?.user?.role) throw new Error("Request failed");
      onLogin?.(session.user, landingPageForRole(session.user?.role), { rememberMe });
    } catch (err) {
      setError(err.validationErrors ? "Check the highlighted fields." : friendlyLoginError(err));
      if (err.validationErrors) setErrors(err.validationErrors);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="signin-page">
      <AccessVisual onBack={onBackToWelcome} disabled={loading} />
      <form className="signin-form" onSubmit={submit} noValidate aria-labelledby="signin-heading">
        <div className="signin-heading">
          <h1 id="signin-heading">{mfaRequired ? "Verify your sign-in" : "Welcome back"}</h1>
          <p>{mfaRequired ? "Enter the six-digit code for " + email.trim().replace(/^(.).*@/, "$1•••@") + "." : "Sign in to your village banking account."}</p>
        </div>
        {!mfaRequired && <AuthInput
          label="Email address"
          value={email}
          onChange={(value) => {
            setEmail(value.target.value);
            if (errors.email) setErrors((current) => ({ ...current, email: "" }));
          }}
          type="email"
          placeholder="you@example.com"
          readOnly={mfaRequired || loading}
          autoComplete="email"
          error={errors.email}
          icon={Mail}
        />}

        {mfaRequired ? (
          <AuthInput
            label="Admin verification code"
            autoFocus
            key="mfa"
            value={mfaCode}
            onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, "").slice(0,6))}
            inputMode="numeric"
            readOnly={!expires || loading}
            type="text"
            placeholder="6-digit code"
            autoComplete="one-time-code"
            icon={ShieldCheck}
          />
        ) : (
          <AuthInput
            label="Password"
            key="password"
            value={password}
            onChange={(value) => {
              setPassword(value.target.value);
              if (errors.password) setErrors((current) => ({ ...current, password: "" }));
            }}
            type={showPassword ? "text" : "password"}
            placeholder="Enter your password"
            autoComplete="current-password"
            error={errors.password}
            icon={Lock}
            action={(
              <button type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? "Hide password" : "Show password"}>
                {showPassword ? <EyeOff size={22} aria-hidden="true" /> : <Eye size={22} aria-hidden="true" />}
              </button>
            )}
          />
        )}

        {mfaRequired && <div className="grid gap-2 text-sm text-forest">
          <p className="m-0" role={expires ? "timer" : "status"}>{expires
            ? (resent ? "Use the newest code. " : "Check your email. ") + "Code expires in " + Math.floor(expires/60) + ":" + String(expires%60).padStart(2,"0")
            : "Code expired. Restart sign-in to request another."}</p>
          <div className="flex flex-wrap justify-between gap-2 font-bold">
            {expires > 0 && <button type="button" disabled={loading || cooldown > 0} onClick={resendCode}>
              {cooldown ? "Resend in " + cooldown + "s" : "Resend code"}
            </button>}
            <button type="button" disabled={loading} onClick={() => {
              setMfaRequired(false); setMfaCode(""); setError(""); startExpiry(0); startCooldown(0);
            }}>Restart sign-in</button>
          </div>
        </div>}
        {!mfaRequired ? (
          <div className="signin-help">
            {onVerifyEmail && <button type="button" disabled={loading} className={error || email ? "" : "verification-shortcut"} onClick={() => onVerifyEmail(email)}>Verify email</button>}
            <button type="button" disabled={loading} onClick={() => navigateForgot?.(email)}>Forgot password?</button>
          </div>
        ) : null}

        {error ? <Alert tone="danger" title="Unable to log in">{error}</Alert> : null}

        <button type="submit" className="signin-submit" disabled={loading || (mfaRequired && !expires)} aria-busy={loading ? "true" : undefined}>
          <span role="status">{loading ? (mfaRequired ? "Verifying…" : "Signing in…") : mfaRequired ? "Verify Code" : "Sign in"}</span>
          <ArrowRight size={20} aria-hidden="true" />
        </button>

        {!mfaRequired && <p className="signin-register">
          New to Visionaries? <button type="button" disabled={loading} onClick={navigateSignup}>Create account</button>
        </p>}
      </form>
    </main>
  );
}
