import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// The two owner builds, kept out of the public site (scripts/assemble-site.mjs
// never publishes web/private). The server function serves them under /owner:
//   OWNER_BUILD=login  the neutral key box, to anyone   -> private/login
//   OWNER_BUILD=app    the owner app, signed in only    -> private/app
// They are separate builds so no chunk is shared between the public key box
// and the protected app.
const build = process.env.OWNER_BUILD
if (build !== 'login' && build !== 'app') throw new Error('set OWNER_BUILD=login or OWNER_BUILD=app')

export default defineConfig({
  root: fileURLToPath(new URL(`./owner/${build}`, import.meta.url)),
  base: '/owner/',
  define: { __DEV_ROUTES__: 'false' },
  plugins: [react(), tailwindcss()],
  build: {
    outDir: fileURLToPath(new URL(`./private/${build}`, import.meta.url)),
    emptyOutDir: true,
    assetsDir: build === 'login' ? 'login-assets' : 'assets',
    sourcemap: false,
  },
})
