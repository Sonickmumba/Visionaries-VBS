// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App.jsx";
import { api } from "../api/client.js";
import { LoginPage } from "../pages/auth/LoginPage.jsx";
import { SignupPage } from "../pages/auth/SignupPage.jsx";
import { PasswordRecoveryPage } from "../pages/auth/PasswordRecoveryPage.jsx";
import { EmailVerificationPage } from "../pages/auth/EmailVerificationPage.jsx";
import { AcceptInvitationPage } from "../pages/auth/AcceptInvitationPage.jsx";

vi.mock("../api/client.js", () => ({api:vi.fn(), clearSession:vi.fn()}));
vi.mock("../contexts/NotificationUnreadContext.jsx", () => ({NotificationUnreadProvider:({children}) => children}));
vi.mock("../PortalApp.jsx", () => ({PortalApp:({page}) => <div>{page}</div>}));
let root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  api.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const render = node => act(async () => root.render(node));
const button = name => [...document.querySelectorAll("button")].find(el => (el.ariaLabel || el.textContent.trim()) === name);
const click = name => act(async () => button(name).click());
const submit = () => act(async () => {document.querySelector("form").requestSubmit();});
const fill = values => act(async () => {
  const inputs = document.querySelectorAll('form input:not([type=checkbox])');
  values.forEach((value,i) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(inputs[i],value);
    inputs[i].dispatchEvent(new Event("input",{bubbles:true}));
  });
});
const email = "example@example.test";
const password = "ExamplePassword1!";

it.each([["MEMBER","member-dashboard"],["ADMIN","dashboard"]])("restores an existing %s session directly", async (role,page) => {
  api.mockResolvedValue({user:{id:"demo",role}});
  await render(<App />);
  expect(api.mock.calls).toEqual([["/auth/me"]]);
  expect(document.body.textContent).toBe(page);
});

it("validates, reveals and hides the password and prevents repeat sign-in while waiting", async () => {
  const login = vi.fn();
  let finish;
  api.mockImplementation(() => new Promise(resolve => {finish = resolve;}));
  await render(<LoginPage onLogin={login} />);
  await fill(["bad",password]);
  await submit();
  expect(api).not.toHaveBeenCalled();
  expect(document.querySelector('input[type=email]').getAttribute("aria-invalid")).toBe("true");
  await click("Show password");
  expect(document.querySelector('[autocomplete=current-password]').type).toBe("text");
  await click("Hide password");
  await fill([email,password]);
  await submit();
  expect(button("Signing in…").disabled).toBe(true);
  await submit();
  expect(api).toHaveBeenCalledTimes(1);
  expect(login).not.toHaveBeenCalled();
  await act(async () => finish({user:{role:"MEMBER"}}));
  expect(login.mock.calls[0][1]).toBe("member-dashboard");
});

it("masks MFA, enforces cooldown, clears rejected codes and accepts a replacement only after verification", async () => {
  vi.useFakeTimers();
  const login = vi.fn();
  const challenge = {mfaRequired:true,expiresIn:10,resendAfter:2};
  api.mockResolvedValueOnce(challenge).mockRejectedValueOnce(new Error("Invalid admin verification code."))
    .mockResolvedValueOnce(challenge).mockResolvedValueOnce({user:{role:"ADMIN"}});
  await render(<LoginPage onLogin={login} />);
  await fill([email,password]);
  await submit();
  expect(document.body.innerHTML).not.toContain(email);
  expect(button("Resend in 2s").disabled).toBe(true);
  await fill(["123 456"]);
  expect(document.querySelector('[autocomplete=one-time-code]').value).toBe("123456");
  await submit();
  expect(document.querySelector("input").value).toBe("");
  await act(async () => {vi.advanceTimersByTime(2000);});
  await click("Resend code");
  expect(document.body.textContent).toContain("Use the newest code");
  expect(login).not.toHaveBeenCalled();
  await fill(["654321"]);
  await submit();
  expect(login.mock.calls[0][1]).toBe("dashboard");
});

it("expires the code and restarts without the password", async () => {
  vi.useFakeTimers();
  api.mockResolvedValue({mfaRequired:true,expiresIn:1,resendAfter:2});
  await render(<LoginPage />);
  await fill([email,password]);
  await submit();
  await act(async () => {vi.advanceTimersByTime(1000);});
  expect(button("Verify Code").disabled).toBe(true);
  await click("Restart sign-in");
  expect(document.querySelector("[type=password]").value).toBe("");
  expect(api).toHaveBeenCalledTimes(1);
});

it("retains safe signup fields after mismatch and waits for membership approval", async () => {
  api.mockResolvedValue({emailVerificationRequired:true,email});
  await render(<SignupPage />);
  const data = ["Demo","Member","0977000000",email,password];
  await fill([...data,"mismatch"]);
  await act(async () => document.querySelector("[type=checkbox]").click());
  await submit();
  expect(api).not.toHaveBeenCalled();
  expect(document.querySelector("[type=email]").value).toBe(email);
  await fill([...data,password]);
  await submit();
  expect(document.body.textContent).toContain("administrator approval");
  expect(document.querySelector("input")).toBeNull();
  expect(api.mock.calls.map(([path])=>path)).toEqual(["/auth/signup"]);
});

it.each(["eligible","unknown"])("keeps the same public recovery response for %s accounts", async kind => {
  api.mockResolvedValue({message:kind});
  await render(<PasswordRecoveryPage />);
  await fill([email]);
  await submit();
  expect(document.querySelector("h1").textContent).toBe("Check your inbox");
  expect(document.body.textContent).toContain("If this email belongs to an active account, check your inbox and spam folder.");
  expect(document.body.textContent).not.toContain(kind);
});

it("keeps provider details out of recovery errors", async () => {
  api.mockRejectedValue(new Error("provider diagnostic " + email));
  await render(<PasswordRecoveryPage />);
  await fill([email]);
  await submit();
  expect(document.body.textContent).not.toMatch(/provider diagnostic|example@example|Request received/);
  expect(document.body.textContent).toContain("Unable to request");
});

it.each(["already been used","expired"])("does not enter the portal for an invitation that has %s", async message => {
  const accepted = vi.fn();
  api.mockRejectedValue(new Error(message));
  await render(<AcceptInvitationPage token="demo-secret" onAccepted={accepted} />);
  await fill([password,password]);
  await submit();
  expect(accepted).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("no longer valid");
  expect(document.body.innerHTML).not.toContain("demo-secret");
});

it.each([[409,"already been used"],[400,"invalid or expired"]])("handles verification status %s without disclosing the link", async (status,text) => {
  api.mockRejectedValue(Object.assign(new Error("expired demo-secret"), {status}));
  await render(<React.StrictMode><EmailVerificationPage token="demo-secret" /></React.StrictMode>);
  expect(api).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain(text);
  expect(document.body.innerHTML).not.toContain("demo-secret");
});
