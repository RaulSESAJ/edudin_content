/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/web/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        app: "var(--app)",
        card: "var(--card)",
        "card-hover": "var(--card-hover)",
        "border-card": "var(--border-card)",
        "border-btn": "var(--border-btn)",
        "txt-primary": "var(--txt-primary)",
        "txt-secondary": "var(--txt-secondary)",
        "txt-muted": "var(--txt-muted)",
        "btn-primary": "var(--btn-primary)",
        "btn-primary-hover": "var(--btn-primary-hover)",
        "btn-primary-text": "var(--btn-primary-text)",
      },
    },
  },
  plugins: [],
};
