import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { practiceIndexServer } from './build/practice-server.ts'
import { repoContent } from './build/repo-content.ts'
import { reviewApi } from './build/review-api.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig(({ mode }) => ({
  // The app lives under /app/; the classic static pages keep every other URL.
  base: '/app/',
  define: {
    // Dev-only pages (/dev/card) exist in `vite dev` only. Preview deployments
    // are public URLs too, so they get the production build.
    __DEV_ROUTES__: JSON.stringify(mode === 'development'),
  },
  plugins: [
    react(),
    tailwindcss(),
    practiceIndexServer(repoRoot),
    repoContent(repoRoot, ['/content/', '/9618/', '/9702/', '/9990/', '/9231/', '/9700/', '/9701/']),
    reviewApi(repoRoot),
  ],
  build: {
    // scripts/assemble-site.mjs links the rest of the site around this.
    outDir: 'site/app',
    emptyOutDir: true,
  },
}))
