import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync } from "node:fs";
import { SplashScreen } from "../components/SplashScreen.jsx";
import React from "react";
import { prerenderToNodeStream } from "react-dom/static";
import { text } from "node:stream/consumers";
import { JSDOM } from "jsdom";
import axe from "axe-core";
import { expect, it } from "vitest";
import { PortalApp } from "../PortalApp.jsx";
import { navigationFor } from "../layouts/AppLayouts.jsx";
import { LoginPage } from "../pages/auth/LoginPage.jsx";
import { SignupPage } from "../pages/auth/SignupPage.jsx";
import { EmailVerificationPage } from "../pages/auth/EmailVerificationPage.jsx";
import { PasswordRecoveryPage } from "../pages/auth/PasswordRecoveryPage.jsx";
import { AcceptInvitationPage } from "../pages/auth/AcceptInvitationPage.jsx";

const cases = [
  ["PUBLIC","welcome",<SplashScreen onContinue={() => {}} />],
  ["PUBLIC","opening",<SplashScreen />],
  ["PUBLIC","login",<LoginPage />],
  ["PUBLIC","signup",<SignupPage />],
  ["PUBLIC","verification",<EmailVerificationPage />],
  ["PUBLIC","invitation",<AcceptInvitationPage />],
  ["PUBLIC","forgot",<PasswordRecoveryPage />],
  ["PUBLIC","reset",<PasswordRecoveryPage initialMode="reset" initialToken="fixture" />],
];
for (const role of ["ADMIN","AUDITOR","MEMBER"]) {
  const user = { role, full_name: "Long synthetic member name ".repeat(4), email:"a.very.long.synthetic.member.email.address@example.invalid" };
  for (const [page] of navigationFor(role)) {
    cases.push([role,page,<PortalApp user={user} page={page} />]);
  }
}

// Wait for lazy screens without running effects or making API requests.
async function markup(node) {
  const { prelude } = await prerenderToNodeStream(node);
  return text(prelude);
}

it.each(cases)("%s %s initial markup passes structural accessibility checks", async (role,page,node) => {
  await markup(node); // Warm lazy imports before inspecting the settled shell.
  const html = renderToStaticMarkup(node);
  expect(html).not.toMatch(/Loading workspace page|This page is not available yet/);
  if (process.env.UI13_SNAPSHOTS) {
    writeFileSync(process.env.UI13_SNAPSHOTS + "/" + role + "-" + page + ".html", html, { flag: "wx" });
  }
  const {window} = new JSDOM('<!doctype html><html lang="en"><title>Visionaries Village Banking</title><body>'+html+'</body></html>', {runScripts:"outside-only"});
  try {
    window.eval(axe.source);
    const result = await window.axe.run(window.document, {
      runOnly: {type:"tag", values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]},
      rules: {"color-contrast":{enabled:false}},
    });
    expect(result.violations.map(v => [v.id,v.nodes.map(n => n.target)])).toEqual([]);
  } finally {
    window.close();
  }
});
