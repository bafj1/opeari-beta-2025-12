import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Stamp dist/sw.js with a unique build id so every deploy ships a
// byte-different service worker under a fresh cache version. Without
// this, the worker file is identical across deploys, browsers keep the
// old worker (and its version-named cache) indefinitely, and a cold
// load can serve the previous build's shell until a manual reload.
function stampServiceWorker() {
  return {
    name: 'stamp-service-worker',
    apply: 'build' as const,
    closeBundle() {
      const swPath = resolve(process.cwd(), 'dist/sw.js')
      try {
        const buildId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        const src = readFileSync(swPath, 'utf-8')
        if (src.includes('__BUILD_VERSION__')) {
          writeFileSync(swPath, src.replaceAll('__BUILD_VERSION__', buildId))
          console.log(`[stamp-service-worker] sw.js build id: ${buildId}`)
        }
      } catch (err) {
        console.warn('[stamp-service-worker] could not stamp dist/sw.js:', err)
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig(() => {
  const plugins = [react(), stampServiceWorker()]

  // TEMPORARILY DISABLED FOR STABILITY
  // if (mode !== 'development') {
  //   plugins.push(
  //     VitePWA({
  //       registerType: 'autoUpdate',
  //       includeAssets: ['favicon.ico', 'manifest.webmanifest', 'icons/*.png', 'sitemap.xml'],
  //       manifest: false,
  //       workbox: {
  //         globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,webmanifest,xml}'],
  //         runtimeCaching: [
  //           {
  //             urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
  //             handler: 'CacheFirst',
  //             options: {
  //               cacheName: 'google-fonts-stylesheets',
  //               expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }
  //             }
  //           },
  //           {
  //             urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
  //             handler: 'CacheFirst',
  //             options: {
  //               cacheName: 'google-fonts-webfonts',
  //               expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }
  //             }
  //           }
  //         ]
  //       }
  //     })
  //   )
  // }

  return {
    plugins,
    server: {
      port: 5173,
      strictPort: true,
      host: true,
      watch: {
        ignored: [
          '**/playwright-report/**',
          '**/docs/**',
          '**/.netlify/**',
          '**/dist/**'
        ]
      }
    }
  }
})

