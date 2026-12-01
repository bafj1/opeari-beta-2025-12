import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './ErrorBoundary'
import { CHUNK_RELOAD_GUARD_MS, clearChunkReloadFlag, reloadOnceForChunkError } from './lib/chunkReload'

import { HelmetProvider } from 'react-helmet-async'

console.log('Main.tsx executing...');

// Stale-chunk self-heal: a tab still running the previous build fails to
// preload a lazy chunk once a deploy renames it, and Vite reports that
// as a 'vite:preloadError' event. Reload once — guarded in
// lib/chunkReload so a broken build cannot loop — and the fresh build
// takes over. If the guard blocks the reload, the error is left to
// throw and the route error boundary shows its screen instead.
window.addEventListener('vite:preloadError', (event) => {
  if (reloadOnceForChunkError()) {
    event.preventDefault();
  }
});

// Once this boot has stayed healthy for the guard window, clear the
// reload flag so a future deploy can self-heal again.
window.setTimeout(clearChunkReloadFlag, CHUNK_RELOAD_GUARD_MS);

// PWA: register the service worker in production builds only.
// public/sw.js is network-first for documents, so a fresh deploy always
// wins over the cache; the worker exists for installability and offline
// fallback. (This replaces the old emergency unregister block — there is
// no legacy worker in the wild to clear, and unregistering on every load
// would defeat this registration.)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // If a new worker takes control mid-session (a deploy landed), reload
  // once so the page runs the new build instead of the old bundle. The
  // hadController guard keeps a first-ever registration from reloading.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(reg => { reg.update().catch(() => { /* offline — the cached shell serves */ }); })
      .catch(err => console.error('SW registration failed:', err));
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



