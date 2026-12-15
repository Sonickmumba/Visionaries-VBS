/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  corePlugins: {
    preflight: false,
  },
  theme: {
    extend: {
      colors: {
        forest: "#0D3B2E",
        emerald: "#127A5A",
        gold: "#D9A227",
        cream: "#F7F4EE",
        paper: "#FFFFFF",
        mist: "#E6E8EB",
        charcoal: "#1F2933",
        alert: "#E25D5D",
        info: "#2F6FB0",
        violet: "#6D5BD0",
        teal: "#0F766E",
        brand: {
          forest: "#0D3B2E",
          emerald: "#127A5A",
          gold: "#D9A227",
          cream: "#F7F4EE",
          mist: "#E6E8EB",
          charcoal: "#1F2933",
          alert: "#E25D5D",
        },
      },
      fontFamily: {
        sans: ["Poppins", "Inter", "system-ui", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
      },
      boxShadow: {
        soft: "0 6px 18px rgba(31, 41, 51, 0.06)",
        lift: "0 16px 40px rgba(31, 41, 51, 0.13)",
      },
      borderRadius: {
        app: "8px",
        mobile: "10px",
      },
    },
  },
  plugins: [],
};
