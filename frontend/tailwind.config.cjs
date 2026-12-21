const palette = {
  forest: "#0D3B2E",
  emerald: "#117456",
  gold: "#D9A227",
  cream: "#F4F7F6",
  paper: "#FFFFFF",
  mist: "#DCE6E1",
  charcoal: "#152E27",
  alert: "#B42318",
  info: "#1D4ED8",
  violet: "#6046B7",
  teal: "#0F766E",
  muted: "#566963",
  mint: "#E3F4EC",
  warning: "#86520A",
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
