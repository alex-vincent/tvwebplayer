import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In `vite` dev, serve the Vercel functions in api/ at the same paths they have in production
const devApi = {
  name: 'dev-api',
  configureServer(server) {
    for (const name of ['shazam', 'sxm-channels']) {
      server.middlewares.use(`/api/${name}`, async (req, res) => {
        const { default: handler } = await server.ssrLoadModule(`/api/${name}.js`)
        handler(req, res)
      })
    }
  },
}

// https://vitejs.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), devApi],
  // FFmpeg WebAssembly starts its own worker and loads its core by URL, which breaks if pre-bundled
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg'],
  },
})
