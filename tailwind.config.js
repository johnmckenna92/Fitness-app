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
          50: "#f0fdf4",
          100: "#dcfce7",
          400: "#34d399",
          500: "#10b981",
          600: "#16a34a",
          700: "#15803d",
          900: "#14532d",
        },
      },
    },
  },
  plugins: [],
};

