import { passwordError } from "./authFeedback.js";
import React, { useState } from "react";
import { Eye, EyeOff, Lock, Mail, Smartphone, UserRound } from "lucide-react";
import { api } from "../../api/client.js";
import { Alert, Button } from "../../components/ui/index.jsx";
import { AuthAccessShell, AuthAccessField, AccessSteps } from "./AuthAccessShell.jsx";
import { DevEmailLink } from "./DevEmailLink.jsx";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validateSignupForm({ firstName, lastName, phone, email, password, confirmPassword }) {
  const errors = {};
  if (!String(firstName || "").trim()) errors.firstName = "First name is required.";
  if (!String(lastName || "").trim()) errors.lastName = "Last name is required.";
  const number = String(phone || "").trim().replace(/[ ()-]/g, "");
  if (String(phone || "").trim() && !/^\+?[0-9]{7,15}$/.test(number)) errors.phone = "Use 7 to 15 digits, for example 0977 000 000.";
  if (!String(email || "").trim()) {
    errors.email = "Email is required.";
  } else if (!emailPattern.test(String(email).trim())) {
    errors.email = "Enter a valid email address.";
  }
  if (!String(password || "")) {
    errors.password = "Password is required.";
  } else if (passwordError(password)) {
    errors.password = passwordError(password);
  }
  if (!String(confirmPassword || "")) {
    errors.confirmPassword = "Confirm your password.";
  } else if (password !== confirmPassword) {
    errors.confirmPassword = "Passwords do not match.";
  }
  return errors;
}

export function signupPayload(form) {
  return {
    firstName: String(form.firstName || "").trim(),
    lastName: String(form.lastName || "").trim(),
    phone: String(form.phone || "").trim() || null,
    email: String(form.email || "").trim().toLowerCase(),
    password: form.password,
  };
}

export async function performSignup({ form, authApi = api }) {
  const errors = validateSignupForm(form);
  if (Object.keys(errors).length) {
    const validationError = new Error("Validation failed");
    validationError.validationErrors = errors;
    throw validationError;
  }
  return authApi("/auth/signup", {
    method: "POST",
    body: signupPayload(form),
  });
}

export function SignupPage({ onVerifyEmail, onBackToLogin, onBackToWelcome, authApi = api }) {
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    email: "",
    password: "",
    confirmPassword: "",
  });
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(null);
  const [loading, setLoading] = useState(false);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    if (errors[field]) setErrors((current) => ({ ...current, [field]: "" }));
  }

  async function submit(event) {
    event.preventDefault();
    if (loading) return;
    setError("");
    const nextErrors = validateSignupForm(form);
    if (!acceptedTerms) nextErrors.terms = "Accept the terms and privacy policy.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setLoading(true);
    try {
      const session = await performSignup({ form, authApi });
      setForm(current => ({ ...current, password:"", confirmPassword:"" }));
      setSuccess(session);
    } catch (err) {
      setError(err.validationErrors ? "Check the highlighted fields." : "Account creation could not be completed. Check your details or try signing in.");
      if (err.validationErrors) setErrors(err.validationErrors);
    } finally {
      setLoading(false);
    }
  }

  if (success) return <AuthAccessShell eyebrow="Registration" title="Check your email"
    description="Verify your email, then wait for administrator approval before signing in."
    note="Check your spam folder if the link is missing.">
    <AccessSteps labels={["Created","Verify email","Approval","Activation"]} current={1} />
    <DevEmailLink delivery={success.delivery} />
    {onVerifyEmail && <Button type="button" onClick={() => onVerifyEmail(success.email || form.email)}>Request another verification link</Button>}
    <Button type="button" variant="secondary" onClick={onBackToLogin}>Back to Login</Button>
  </AuthAccessShell>;

  function field(key, label, icon, autoComplete, type = "text", extra = {}) {
    return <AuthAccessField label={label} icon={icon} autoComplete={autoComplete}
      type={type} value={form[key]} onChange={value => update(key, value)} required={key !== "phone"}
      error={errors[key]} readOnly={loading} {...extra} />;
  }

  function reveal(visible, toggle, name) {
    return <button className="grid h-11 w-11 place-items-center border-0 bg-transparent text-forest" type="button"
      aria-label={(visible ? "Hide " : "Show ") + name} onClick={() => toggle(!visible)}>
      {visible ? <EyeOff size={20} /> : <Eye size={20} />}
    </button>;
  }

  return <AuthAccessShell title="Create Account" eyebrow="Create member access" onBackToWelcome={onBackToWelcome}
    description="Fields marked * are required. Email verification and administrator approval are needed before you can sign in.">
    <form className="grid gap-5" onSubmit={submit} noValidate aria-label="Create account form">
      <fieldset><legend>Personal details</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("firstName","First Name",UserRound,"given-name")}
          {field("lastName","Last Name",UserRound,"family-name")}
        </div>
      </fieldset>
      <fieldset><legend>Contact</legend>
        {field("phone","Phone Number (optional)",Smartphone,"tel","tel",{placeholder:"0977 000 000",hint:"Use local or international format, for example +260 977 000 000."})}
        {field("email","Email",Mail,"email","email")}
      </fieldset>
      <fieldset><legend>Security</legend>
        {field("password","Password",Lock,"new-password",showPassword ? "text" : "password",{
          hint:"Use at least 10 characters with uppercase and lowercase letters, a number and a symbol.",
          action:reveal(showPassword,setShowPassword,"password")})}
        {field("confirmPassword","Confirm Password",Lock,"new-password",showConfirmPassword ? "text" : "password",{
          action:reveal(showConfirmPassword,setShowConfirmPassword,"confirm password")})}
      </fieldset>
      <fieldset><legend>Confirmation</legend>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input className="h-5 w-5 accent-emerald" type="checkbox" required checked={acceptedTerms} disabled={loading}
            aria-invalid={!!errors.terms} aria-describedby={errors.terms ? "terms-error" : undefined}
            onChange={event => { setAcceptedTerms(event.target.checked); setErrors(current => ({...current,terms:""})); }} />
          I agree to the Terms &amp; Privacy Policy
        </label>
        {errors.terms && <small id="terms-error" role="alert" className="text-alert">{errors.terms}</small>}
      </fieldset>
      {error && <Alert tone="danger" title="Unable to create account">{error}</Alert>}
      <Button type="submit" loading={loading}>Create Account</Button>
      <Button type="button" variant="secondary" disabled={loading} onClick={onBackToLogin}>Back to Login</Button>
    </form>
  </AuthAccessShell>;
}
