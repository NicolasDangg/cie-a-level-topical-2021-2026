import '../theme-init'
import '@fontsource/geist-sans/400.css'
import '@fontsource/geist-sans/500.css'
import '@fontsource/geist-sans/600.css'
import '@fontsource/geist-mono/400.css'
import '@fontsource/geist-mono/500.css'
import '../owner.css'

import * as Tooltip from '@radix-ui/react-tooltip'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { ThemeProvider } from '../../src/theme/theme'
import { OwnerHome } from './OwnerHome'
import { SessionProvider } from './session'

// The owner app, served only to a signed-in owner (server/owner/handler.mjs).
// The public app (src/main.tsx) never imports anything under owner/.
const router = createBrowserRouter([{ path: '/', element: <OwnerHome /> }], { basename: '/owner' })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <Tooltip.Provider delayDuration={300}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </Tooltip.Provider>
    </ThemeProvider>
  </StrictMode>,
)
