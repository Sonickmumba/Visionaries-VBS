import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminNav, memberNav } from "../layouts/AppLayouts.jsx";

const adminRoutes = [
  "dashboard",
  "cycles",
  "members",
  "declarations",
  "savings",
  "loans",
  "common-interest",
  "penalties",
  "expenses",
  "closing",
  "ledger",
  "reports",
  "shareout",
  "audit",
  "notifications",
  "settings",
];

const memberRoutes = [
  "member-dashboard",
  "my-declaration",
  "my-savings",
  "my-loans",
  "my-penalties",
  "my-statement",
  "my-reports",
  "my-shareout",
  "my-notifications",
  "member-more",
];

describe("frontend redesign contracts", () => {
  it("keeps every admin and member route represented in navigation", () => {
    expect(adminNav.map(([id]) => id)).toEqual(adminRoutes);
    expect(memberNav.map(([id]) => id)).toEqual(memberRoutes);
  });

  it("keeps all navigable screens connected to the portal router", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "src/PortalApp.jsx"), "utf8");
    [...adminRoutes, ...memberRoutes, "member-more"].forEach((route) => {
      expect(source).toContain(`case "${route}"`);
    });
  });

  it("loads the final responsive visual layer after the existing styles", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "src/main.jsx"), "utf8");
    const polishIndex = source.indexOf('import "./styles/visual-polish.css"');
    const redesignIndex = source.indexOf('import "./styles/redesign.css"');
    expect(redesignIndex).toBeGreaterThan(polishIndex);
  });

  it("documents every screen and the frontend-only boundary", () => {
    const matrix = fs.readFileSync(path.join(process.cwd(), "docs/frontend-redesign-matrix.md"), "utf8");
    ["Dashboard", "Cycles", "Members", "Declarations", "Savings", "Loans", "Monthly Closing", "Shareout", "Home", "Statement", "More"].forEach((screen) => {
      expect(matrix).toContain(`| ${screen} |`);
    });
    expect(matrix).toContain("financial totals");
    expect(matrix).toContain("approval handlers");
  });

  it("locks the numbered redesign plan and shared visual foundation", () => {
    const plan = fs.readFileSync(path.join(process.cwd(), "docs/frontend-redesign-plan.md"), "utf8");
    const css = fs.readFileSync(path.join(process.cwd(), "src/styles/redesign.css"), "utf8");
    const tailwind = fs.readFileSync(path.join(process.cwd(), "tailwind.config.cjs"), "utf8");

    for (let index = 1; index <= 9; index += 1) {
      expect(plan).toContain(`FND-${String(index).padStart(3, "0")}`);
    }
    expect(plan).toContain("FND-001 | Design foundations");
    expect(plan).toContain("FND-002 | Portal shells");
    expect(plan).toContain("| Complete |");
    expect(fs.readFileSync(path.join(process.cwd(), "src/styles/tailwind.css"), "utf8")).toContain("--ui-control: 44px");
    expect(css).toContain("border-radius: var(--ui-radius-lg)");
    expect(css).toContain("font-family: var(--ui-brand-font)");
    expect(css).toContain("font-variant-numeric: tabular-nums");
    expect(tailwind).toContain('mobile: "12px"');
  });

  it("keeps every account-access workflow on the shared responsive auth composition", () => {
    const accessShell = fs.readFileSync(path.join(process.cwd(), "src/pages/auth/AuthAccessShell.jsx"), "utf8");
    const recovery = fs.readFileSync(path.join(process.cwd(), "src/pages/auth/PasswordRecoveryPage.jsx"), "utf8");
    const verification = fs.readFileSync(path.join(process.cwd(), "src/pages/auth/EmailVerificationPage.jsx"), "utf8");
    const invitation = fs.readFileSync(path.join(process.cwd(), "src/pages/auth/AcceptInvitationPage.jsx"), "utf8");

    const visual = fs.readFileSync(path.join(process.cwd(), "src/pages/auth/AccessVisual.jsx"), "utf8");
    const styles = fs.readFileSync(path.join(process.cwd(), "src/styles/sign-in.css"), "utf8");
    const login = fs.readFileSync(path.join(process.cwd(), "src/pages/auth/LoginPage.jsx"), "utf8");
    expect(visual).toContain("background-image-splash.webp");
    expect(login).toContain("<AccessVisual");
    expect(accessShell).toContain("<AccessVisual");
    expect(styles).toContain("min-height: 100svh");
    expect(styles).toContain("41.5%");
    expect(styles).not.toContain("background-size: 100% 100%");
    expect(accessShell).toContain("focus-within:border-emerald");

    [recovery, verification, invitation].forEach((source) => {
      expect(source).toContain("AuthAccessShell");
      expect(source).toContain("AuthAccessField");
      expect(source).not.toContain("authCardClass");
    });
  });
});
