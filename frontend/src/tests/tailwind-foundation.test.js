import fs from "node:fs";
import path from "node:path";
import themeConfig from "../../tailwind.config.cjs";
import { describe, expect, it } from "vitest";

describe("Tailwind foundation", () => {
  it("uses the approved Visionaries palette and keeps preflight disabled", () => {
    const config = fs.readFileSync(path.join(process.cwd(), "tailwind.config.cjs"), "utf8");

    expect(themeConfig.theme.extend.colors).toMatchObject({
      forest: "#0D3B2E", emerald: "#127A5A", cream: "#F6F8FA", paper: "#FFFFFF",
      charcoal: "#172B26", alert: "#B42318", gold: "#D9A227",
      emeraldDark: "#0B6047", mint: "#EAF7F1", warning: "#92400E",
      muted: "#52636B", mist: "#E2E8E6", info: "#1D4ED8",
    });
    expect(themeConfig.theme.extend.fontFamily.sans[0]).toBe("Inter Variable");
    expect(config).toContain("preflight: false");
    expect(config).toContain("content: [\"./index.html\", \"./src/**/*.{js,jsx}\"]");
  });

  it("loads Tailwind after existing app CSS for incremental migration", () => {
    const main = fs.readFileSync(path.join(process.cwd(), "src/main.jsx"), "utf8");
    const tailwindCss = fs.readFileSync(path.join(process.cwd(), "src/styles/tailwind.css"), "utf8");

    expect(main.indexOf("./styles/app.css")).toBeLessThan(main.indexOf("./styles/tailwind.css"));
    expect(tailwindCss).toContain("@tailwind base;");
    expect(tailwindCss).toContain("@tailwind components;");
    expect(tailwindCss).toContain("@tailwind utilities;");
    expect(tailwindCss).toContain(".tw-app-card");
    expect(tailwindCss).toContain(".tw-primary-action");
  });
});

function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels.reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
}

it("keeps normal text and semantic actions legible on their shared surfaces", () => {
  const palette = themeConfig.theme.extend.colors;
  for (const dark of ["forest", "emerald", "charcoal", "muted", "warning", "alert", "info", "violet"]) {
    for (const light of ["paper", "cream"]) {
      expect((luminance(palette[light]) + 0.05) / (luminance(palette[dark]) + 0.05),
        dark + " on " + light).toBeGreaterThanOrEqual(4.5);
    }
  }
});
