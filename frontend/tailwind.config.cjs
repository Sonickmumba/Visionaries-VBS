const palette = {
  forest: "#0D3B2E",
  emerald: "#127A5A",
  emeraldDark: "#0B6047",
  gold: "#D9A227",
  cream: "#F6F8FA",
  paper: "#FFFFFF",
  mist: "#E2E8E6",
  charcoal: "#172B26",
  alert: "#B42318",
  info: "#1D4ED8",
  violet: "#6046B7",
  teal: "#0F766E",
  muted: "#52636B",
  mint: "#EAF7F1",
  warning: "#92400E",
  highlight: "#FFCE6B",
};

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  corePlugins: {
    preflight: false,
  },
  theme: {
    extend: {
      colors: { ...palette, brand: palette },
      fontFamily: {
        brand: ["Poppins", "system-ui", "sans-serif"],
        sans: ["Inter Variable", "system-ui", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
      },
      boxShadow: {
        soft: "0 6px 18px rgba(31, 41, 51, 0.06)",
        lift: "0 16px 40px rgba(31, 41, 51, 0.13)",
      },
      borderRadius: {
        app: "12px",
        mobile: "12px",
      },
    },
  },
  plugins: [],
};
