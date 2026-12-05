import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Papote web (phone, tablet, browser): `npm run build:web` → the dist-web folder,
 * ready to drop on any static host (Netlify, Cloudflare Pages…).
 */
const BUILD_ID = new Date().toISOString()

/** Writes version.json next to the page: the app compares it with its own BUILD_ID to spot updates. */
function versionFile(): Plugin {
  return {
    name: 'papote-version',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) })
    }
  }
}

export default defineConfig({
  root: resolve(__dirname, 'src/web'),
  base: './',
  publicDir: resolve(__dirname, 'src/web/public'),
  plugins: [react(), versionFile()],
  define: { __PAPOTE_BUILD__: JSON.stringify(BUILD_ID) },
  build: {
    outDir: resolve(__dirname, 'dist-web'),
    emptyOutDir: true,
    target: 'es2022'
  },
  server: { port: 5180 }
})
