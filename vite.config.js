import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In `vite` dev, serve the Vercel function in api/shazam.js at the same path it has in production
const shazamDevApi = {
  name: 'shazam-dev-api',
  configureServer(server) {
    server.middlewares.use('/api/shazam', async (req, res) => {
      const { default: handler } = await server.ssrLoadModule('/api/shazam.js')
      handler(req, res)
    })
  },
}

// https://vitejs.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), shazamDevApi],
  // FFmpeg WebAssembly starts its own worker and loads its core by URL, which breaks if pre-bundled
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg'],
  },
})
