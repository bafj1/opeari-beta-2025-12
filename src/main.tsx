import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './ErrorBoundary'

import { HelmetProvider } from 'react-helmet-async'

console.log('Main.tsx executing...');

// PWA: register the service worker in production builds only.
// public/sw.js is network-first for documents, so a fresh deploy always
// wins over the cache; the worker exists for installability and offline
// fallback. (This replaces the old emergency unregister block — there is
// no legacy worker in the wild to clear, and unregistering on every load
// would defeat this registration.)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => console.error('SW registration failed:', err));
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <HelmetProvider>
        <App />
      </HelmetProvider>
    </ErrorBoundary>
  </StrictMode>,
)



