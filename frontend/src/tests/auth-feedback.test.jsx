import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { validateSignupForm } from "../pages/auth/SignupPage.jsx";
import { validateAcceptInviteForm } from "../pages/auth/AcceptInvitationPage.jsx";
import { validateResetPasswordForm } from "../pages/auth/PasswordRecoveryPage.jsx";
import { LoginPage } from "../pages/auth/LoginPage.jsx";
import { EmailVerificationPage } from "../pages/auth/EmailVerificationPage.jsx";

it("uses the same password guidance on all three new-password forms", () => {
  for (const validate of [validateSignupForm,validateAcceptInviteForm,validateResetPasswordForm]) {
    expect(validate({password:"longpassword"}).password).toContain("uppercase");
    expect(validate({password:"LongPassword1"}).password).toContain("symbol");
    expect(validate({password:"ValidPass1!"}).password).toBeUndefined();
    expect(validate({password:"ValidPass1!"+"é".repeat(32)}).password).toContain("72 bytes");
  }
});

it("offers verification from login and hides resend during a verification request", () => {
  expect(renderToStaticMarkup(<LoginPage onVerifyEmail={()=>{}}/>)).toContain("Verify email");
  const html = renderToStaticMarkup(<EmailVerificationPage token="example-private-token"/>);
  expect(html).toContain("Checking link");
  expect(html).not.toContain("Resend Email");
  expect(html).not.toContain("example-private-token");
});
