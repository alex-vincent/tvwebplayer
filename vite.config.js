import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

// In `vite` dev, serve the Vercel functions in api/ at the same paths they have in production
const devApi = {
  name: 'dev-api',
  configureServer(server) {
    for (const name of ['shazam', 'sxm-channels', 'sxm-now-playing', 'playlist', 'mdblist', 'tmdb', 'discover']) {
      server.middlewares.use(`/api/${name}`, async (req, res) => {
        const { default: handler } = await server.ssrLoadModule(`/api/${name}.js`)
        handler(req, res)
      })
    }
  },
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // The functions read secrets (TMDB_API_KEY) from process.env, as on Vercel: in dev, take them from .env.local
  const env = loadEnv(mode, process.cwd(), '')
  if (env.TMDB_API_KEY && !process.env.TMDB_API_KEY) process.env.TMDB_API_KEY = env.TMDB_API_KEY
  return {
    base: './',
    plugins: [react(), devApi],
    // The app's version, for services that ask apps to name themselves (LRCLIB)
    define: {
      __APP_VERSION__: JSON.stringify(version),
    },
    // FFmpeg WebAssembly starts its own worker and loads its core by URL, which breaks if pre-bundled
    optimizeDeps: {
      exclude: ['@ffmpeg/ffmpeg'],
    },
  }
})
