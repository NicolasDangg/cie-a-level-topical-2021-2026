import '../theme-init'
import '@fontsource/geist-sans/400.css'
import '@fontsource/geist-sans/500.css'
import '@fontsource/geist-sans/600.css'
import '@fontsource/geist-mono/400.css'
import '@fontsource/geist-mono/500.css'
import '../owner.css'

import * as Tooltip from '@radix-ui/react-tooltip'
import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { Navigate, createBrowserRouter, RouterProvider } from 'react-router'
import { ThemeProvider } from '../../src/theme/theme'
import { AttemptPage } from './AttemptPage'
import { NewAttempt } from './NewAttempt'
import { OwnerHome } from './OwnerHome'
import { SessionProvider } from './session'

// The public set builder, reused as is: it links to /practice/set, which here starts an owner attempt.
// oxlint-disable-next-line react/only-export-components -- entry file, never hot-swapped
const Picker = lazy(() => import('../../src/practice/Picker'))

// The owner app, served only to a signed-in owner (server/owner/handler.mjs).
// The public app (src/main.tsx) never imports anything under owner/.
const router = createBrowserRouter(
  [
    { path: '/', element: <OwnerHome /> },
    { path: '/practice', element: <Suspense fallback={null}><Picker /></Suspense> },
    { path: '/practice/set', element: <NewAttempt /> },
    { path: '/attempt/:id', element: <AttemptPage /> },
    { path: '*', element: <Navigate to="/" replace /> },
  ],
  { basename: '/owner' },
)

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
