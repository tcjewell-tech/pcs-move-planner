import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Suspense fallback={<p className="p-6 text-sm">Loading BAH rates…</p>}>
        <App />
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
)
