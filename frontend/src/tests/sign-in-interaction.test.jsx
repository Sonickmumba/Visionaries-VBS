// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LoginPage } from "../pages/auth/LoginPage.jsx";

const node = document.createElement("div");
let root;
function mount(props) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(node);
  root = createRoot(node);
  act(() => root.render(<LoginPage {...props} />));
}
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.unstubAllGlobals();
});
function enter(field, value) {
  const input = node.querySelector('[autocomplete="' + field + '"]');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const submit = () => act(async () => node.querySelector('[type="submit"]').click());

it("links input errors and preserves the email for recovery and verification", async () => {
  const authApi = vi.fn(), recover = vi.fn(), verify = vi.fn(), signup = vi.fn();
  mount({ authApi, onForgotPassword: recover, onVerifyEmail: verify, onSignup: signup });
  await submit();
  for (const input of node.querySelectorAll("input")) {
    expect(document.getElementById(input.getAttribute("aria-describedby")).textContent).toContain("required");
  }
  enter("email", "member@example.test");
  for (const label of ["Forgot password?", "Verify email", "Create account"]) {
    act(() => [...node.querySelectorAll("button")].find(button => button.textContent === label).click());
  }
  expect(recover).toHaveBeenCalledWith("member@example.test");
  expect(verify).toHaveBeenCalledWith("member@example.test");
  expect(signup).toHaveBeenCalledOnce();
  expect(authApi).not.toHaveBeenCalled();
});

it("clears the password and waits for administrator verification before navigating", async () => {
  const authApi = vi.fn().mockResolvedValueOnce({ mfaRequired: true }).mockResolvedValueOnce({ user: { role: "ADMIN" } });
  const onLogin = vi.fn();
  mount({ authApi, onLogin });
  enter("email", "admin@example.test");
  enter("current-password", "example");
  act(() => node.querySelector('[aria-label="Show password"]').click());
  expect(node.querySelector('[autocomplete="current-password"]').type).toBe("text");
  await submit();
  expect(onLogin).not.toHaveBeenCalled();
  expect(node.querySelector('[autocomplete="current-password"]')).toBeNull();
  enter("one-time-code", "123456");
  await submit();
  expect(authApi).toHaveBeenCalledTimes(2);
  expect(onLogin).toHaveBeenCalledWith({ role: "ADMIN" }, "dashboard", { rememberMe: true });
});
