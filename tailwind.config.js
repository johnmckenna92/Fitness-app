/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{js,jsx,ts,tsx}", "./components/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: {
        sans: ["PlusJakartaSans_400Regular", "System"],
        medium: ["PlusJakartaSans_500Medium", "System"],
        semibold: ["PlusJakartaSans_600SemiBold", "System"],
        bold: ["PlusJakartaSans_700Bold", "System"],
        extrabold: ["PlusJakartaSans_800ExtraBold", "System"],
      },
      colors: {
        brand: {
          50: "#ecfdf5",
          100: "#d1fae5",
          400: "#34d399",
          500: "#10b981",
          600: "#059669",
          700: "#047857",
          900: "#064e3b",
        },
      },
    },
  },
  plugins: [],
};

