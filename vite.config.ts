import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import { cloudflare } from "@cloudflare/vite-plugin";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // GitHub Pages (`vite build --mode gh-pages`): plain static files served
  // from /<repo>/ (PAGES_BASE_PATH, set by the deploy workflow), no Worker.
  const ghPages = mode === 'gh-pages'
  return {
    base: ghPages ? `${process.env.PAGES_BASE_PATH ?? '/cc-session-viewer'}/` : '/',
    plugins: [react(), tailwindcss(), ...(ghPages ? [] : [cloudflare()])],
    resolve: {
      alias: {
        '@': '/src',
      },
    },
  }
})
