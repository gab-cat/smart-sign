import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

// The app loads one self-contained Sign.html with a strict Content-Security-Policy. sign-page: is the Mac
// app's own scheme for scanned pages it draws (source/pages.swift); nothing leaves the app through it.
// The policy goes in only for builds: the dev server needs inline scripts and a websocket.
const csp: Plugin = {
  name: "smart-sign-csp",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace(
      "<meta charset=\"UTF-8\" />",
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src data: blob: sign-page:; worker-src blob:">`
    ),
}

export default defineConfig({
  plugins: [react(), tailwindcss(), csp],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    // One script, one stylesheet and the font inside it, so build.py can inline everything.
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    target: "safari16",
    chunkSizeWarningLimit: 2000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
})
