import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { performSignup, SignupPage, signupPayload, validateSignupForm } from "../pages/auth/SignupPage.jsx";

const validForm = {
  firstName: "Mary",
  lastName: "Phiri",
  phone: "0977000000",
  email: "MARY@example.COM",
  password: "Password123!",
  confirmPassword: "Password123!",
};

describe("signup screen", () => {
  it("validates required fields and password confirmation", () => {
    expect(validateSignupForm({})).toMatchObject({
      firstName: "First name is required.",
      lastName: "Last name is required.",
      email: "Email is required.",
      password: "Password is required.",
      confirmPassword: "Confirm your password.",
    });
    expect(validateSignupForm({ ...validForm, confirmPassword: "Different123!" })).toMatchObject({
      confirmPassword: "Passwords do not match.",
    });
  });

  it("normalizes signup payload", () => {
    expect(signupPayload(validForm)).toEqual({
      firstName: "Mary",
      lastName: "Phiri",
      phone: "0977000000",
      email: "mary@example.com",
      password: "Password123!",
    });
  });

  it("submits valid signup requests", async () => {
    const authApi = vi.fn().mockResolvedValue({ emailVerificationRequired: true, email: "mary@example.com" });

    const response = await performSignup({ form: validForm, authApi });

    expect(response.emailVerificationRequired).toBe(true);
    expect(authApi).toHaveBeenCalledWith("/auth/signup", {
      method: "POST",
      body: signupPayload(validForm),
    });
  });

  it("blocks invalid signup requests before API calls", async () => {
    const authApi = vi.fn();

    await expect(performSignup({ form: { ...validForm, password: "short" }, authApi })).rejects.toMatchObject({
      validationErrors: {
        password: "Password must be at least 10 characters.",
      },
    });
    expect(authApi).not.toHaveBeenCalled();
  });

  it("uses one responsive form with labelled groups and approval guidance", () => {
    const form = renderToStaticMarkup(<SignupPage onBackToLogin={() => {}} onBackToWelcome={() => {}} />);
    expect(form.match(/<form /g)).toHaveLength(1);
    expect(form.match(/<fieldset>/g)).toHaveLength(4);
    for (const label of ["Personal details", "Contact", "Security", "Confirmation", "First Name", "Last Name",
      "Phone Number", "Email", "Confirm Password", "Terms &amp; Privacy Policy", "Back to Login", "Back to welcome",
      "Create Account", "administrator approval", "Show password", "Show confirm password"]) expect(form).toContain(label);
    expect(form).not.toContain("Continue with Biometrics");
  });

  it("checks an optional local or international phone number before sending", () => {
    for (const phone of ["", "0977 123 456", "+260 977 123 456"]) expect(validateSignupForm({...validForm,phone}).phone).toBeUndefined();
    expect(validateSignupForm({...validForm,phone:"123ABC"}).phone).toBeTruthy();
  });
});
